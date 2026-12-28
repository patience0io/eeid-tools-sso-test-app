import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultSettings, getOriginUrls, resolveDefaultSamlEntityId } from './config/testAppConfig.js';
import { decodeJwt } from './services/cryptoService.js';
import {
    buildEntraEndpoints,
    exchangeOidcCode,
    refreshOidcTokens,
} from './services/oidcService.js';
import { parseSamlMessage } from './services/samlService.js';
import { prepareSignIn, sendSignIn } from './services/signInService.js';
import { findStateProblem, samlSignatureCheck, validateOidcRun, validateSamlRun } from './services/validatorService.js';
import {
    appendSessionRun,
    clearSessionState,
    consumeHandoffPayload,
    consumePendingTransaction,
    deleteSavedProfile,
    loadActiveConfig,
    loadSavedProfiles,
    loadSessionRuns,
    loadThemePreference,
    saveActiveConfig,
    saveProfile,
    saveThemePreference,
} from './services/storageService.js';
import { PageLayout } from './components/PageLayout.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { ResultsPage } from './pages/ResultsPage.jsx';
import { SetupPage } from './pages/SetupPage.jsx';
import { ToolsPage } from './pages/ToolsPage.jsx';

function buildInitialConfig() {
    const urls = getOriginUrls();
    const envComputed = buildEntraEndpoints({
        tenantType: defaultSettings.tenantType,
        tenantName: defaultSettings.tenantName,
        tenantId: defaultSettings.tenantId,
        customDomain: defaultSettings.customDomain,
    });
    const base = {
        protocol: 'OIDC',
        tenantType: defaultSettings.tenantType,
        tenantName: defaultSettings.tenantName,
        tenantId: defaultSettings.tenantId,
        customDomain: defaultSettings.customDomain,
        clientType: 'public',
        clientId: defaultSettings.oidcClientId,
        scope: 'openid profile email',
        responseMode: 'fragment',
        usePkce: true,
        redirectUri: urls.oidcRedirectUri,
        discoveryUrl: envComputed.discoveryUrl,
        authorizationEndpoint: envComputed.authorizationEndpoint,
        tokenEndpoint: envComputed.tokenEndpoint,
        jwksUri: envComputed.jwksUri,
        endSessionEndpoint: envComputed.endSessionEndpoint,
        userinfoEndpoint: envComputed.userinfoEndpoint,
        samlEntityId: (defaultSettings.samlEntityId || defaultSettings.tenantName || defaultSettings.customDomain || defaultSettings.tenantId)
            ? resolveDefaultSamlEntityId(defaultSettings)
            : '',
        samlLoginUrl: envComputed.samlLoginUrl,
        samlLogoutUrl: envComputed.samlLogoutUrl,
        samlMetadataUrl: envComputed.samlMetadataUrl,
        samlBinding: 'redirect',
    };
    const saved = loadActiveConfig();
    return saved ? { ...base, ...saved } : base;
}

const ROUTES = ['/', '/results', '/setup', '/tools'];

function parseHashRoute() {
    const raw = window.location.hash || '#/';
    const stripped = raw.startsWith('#') ? raw.slice(1) : raw;
    const [pathPart, queryPart] = stripped.split('?');
    const path = ROUTES.includes(pathPart) ? pathPart : '/';
    return { path, params: new URLSearchParams(queryPart || '') };
}

function tryDecodeJwt(raw) {
    if (!raw) return null;
    try {
        return decodeJwt(raw);
    } catch {
        return {
            isOpaque: true,
            raw,
            header: { note: 'Opaque / non-JWT token' },
            payload: { note: 'Access token is opaque (not a JWT). This is normal for Microsoft Graph access tokens unless requesting a custom API scope.' },
            claims: [],
            parts: [raw],
        };
    }
}

export default function App() {
    const [route, setRoute] = useState(() => parseHashRoute());
    const [theme, setTheme] = useState(() => loadThemePreference());
    const [config, setConfig] = useState(() => buildInitialConfig());
    const [profiles, setProfiles] = useState(() => loadSavedProfiles());
    const [runs, setRuns] = useState(() => loadSessionRuns());
    const [activeRunId, setActiveRunId] = useState(() => loadSessionRuns()[0]?.id || null);
    const [pendingConfidential, setPendingConfidential] = useState(null);
    const [busyAction, setBusyAction] = useState(false);
    const [actionError, setActionError] = useState('');
    const [launchError, setLaunchError] = useState('');
    const handledRef = useRef(false);

    useEffect(() => {
        saveThemePreference(theme);
    }, [theme]);

    useEffect(() => {
        const onHash = () => setRoute(parseHashRoute());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const navigateTo = useCallback((hash) => {
        const normalized = hash.startsWith('#') ? hash : `#${hash}`;
        if (window.location.hash !== normalized) {
            window.location.hash = normalized;
        }
        setRoute(parseHashRoute());
    }, []);

    const recordRun = useCallback((run) => {
        const next = appendSessionRun(run);
        setRuns(next);
        setActiveRunId(run.id);
        navigateTo('#/results');
    }, [navigateTo]);

    const handleQuickSignIn = useCallback(async (protocol, cfg = config) => {
        setLaunchError('');
        try {
            sendSignIn(await prepareSignIn(protocol, cfg));
        } catch (error) {
            setLaunchError(error.message);
            navigateTo('#/');
        }
    }, [config, navigateTo]);

    const completeOidcPayload = useCallback(async ({
        tx,
        code,
        idTokenRaw,
        accessTokenRaw,
        receivedState,
        errorCode,
        errorDescription,
        clientSecret = '',
        timeline = [],
    }) => {
        setActionError('');
        const nowIso = new Date().toISOString();

        if (errorCode) {
            const checks = validateOidcRun({ pendingRequest: tx, receivedState, errorCode, errorDescription });
            recordRun({
                id: crypto.randomUUID(),
                protocol: 'OIDC',
                label: tx?.label || `OIDC Error (${errorCode})`,
                timestamp: nowIso,
                checks,
                meta: { jwksUri: tx?.jwksUri, endSessionEndpoint: tx?.endSessionEndpoint },
                oidc: { error: errorCode, errorDescription },
                timeline: [...timeline, { at: nowIso, step: 'Error received from IdP', detail: `${errorCode}: ${errorDescription || ''}` }],
            });
            return;
        }

        if (code) {
            const stateProblem = findStateProblem(tx, receivedState);
            if (stateProblem) {
                recordRun({
                    id: crypto.randomUUID(),
                    protocol: 'OIDC',
                    label: 'OIDC response rejected',
                    timestamp: nowIso,
                    checks: [stateProblem],
                    meta: {},
                    oidc: { error: 'state_mismatch', errorDescription: stateProblem.detail },
                    timeline: [...timeline, { at: nowIso, step: 'Rejected before token exchange', detail: stateProblem.detail }],
                });
                return;
            }
            if (tx?.clientType === 'confidential' && !clientSecret) {
                setPendingConfidential({ tx, code, receivedState, timeline });
                navigateTo('#/results');
                return;
            }
            setBusyAction(true);
            try {
                const exchange = await exchangeOidcCode({
                    tokenEndpoint: tx?.tokenEndpoint,
                    clientId: tx?.clientId,
                    clientType: tx?.clientType || 'public',
                    clientSecret,
                    code,
                    redirectUri: tx?.redirectUri,
                    codeVerifier: tx?.codeVerifier || '',
                    scope: tx?.scope || '',
                });
                if (!exchange.ok) {
                    const errCode = exchange.data?.error || `HTTP ${exchange.status}`;
                    const errDesc = exchange.data?.error_description || JSON.stringify(exchange.data);
                    const checks = validateOidcRun({ pendingRequest: tx, receivedState, errorCode: errCode, errorDescription: errDesc });
                    recordRun({
                        id: crypto.randomUUID(),
                        protocol: 'OIDC',
                        label: tx?.label || 'OIDC Token Exchange Failed',
                        timestamp: new Date().toISOString(),
                        checks,
                        meta: { viaProxy: exchange.viaProxy, jwksUri: tx?.jwksUri },
                        oidc: { error: errCode, errorDescription: errDesc },
                        timeline: [...timeline, { at: new Date().toISOString(), step: 'Token exchange failed', detail: `${errCode}: ${errDesc}` }],
                    });
                    setPendingConfidential(null);
                    return;
                }

                const idToken = tryDecodeJwt(exchange.data.id_token);
                const accessToken = tryDecodeJwt(exchange.data.access_token);
                const checks = validateOidcRun({ idToken, accessToken, pendingRequest: tx, receivedState });
                const userLabel = idToken?.payload?.name || idToken?.payload?.preferred_username || idToken?.payload?.email || tx?.label || 'OIDC Sign-In';
                recordRun({
                    id: crypto.randomUUID(),
                    protocol: 'OIDC',
                    label: userLabel,
                    timestamp: new Date().toISOString(),
                    checks,
                    meta: {
                        viaProxy: exchange.viaProxy,
                        clientType: tx?.clientType || 'public',
                        clientId: tx?.clientId,
                        tokenEndpoint: tx?.tokenEndpoint,
                        jwksUri: tx?.jwksUri,
                        endSessionEndpoint: tx?.endSessionEndpoint,
                        userinfoEndpoint: tx?.userinfoEndpoint,
                        scope: tx?.scope,
                    },
                    oidc: {
                        idToken,
                        accessToken,
                        refreshToken: exchange.data.refresh_token || '',
                        tokenType: exchange.data.token_type || 'Bearer',
                        expiresIn: exchange.data.expires_in,
                    },
                    timeline: [
                        ...timeline,
                        {
                            at: new Date().toISOString(),
                            step: exchange.viaProxy ? 'Redeemed code via /api/oidc/token (Confidential)' : 'Redeemed code via PKCE (Direct Browser)',
                            detail: `Received ${[idToken && 'ID token', accessToken && 'Access token', exchange.data.refresh_token && 'Refresh token'].filter(Boolean).join(', ')}.`,
                        },
                    ],
                });
                setPendingConfidential(null);
            } catch (error) {
                setActionError(error.message);
            } finally {
                setBusyAction(false);
            }
            return;
        }

        const idToken = tryDecodeJwt(idTokenRaw);
        const accessToken = tryDecodeJwt(accessTokenRaw);
        const checks = validateOidcRun({ idToken, accessToken, pendingRequest: tx, receivedState });
        recordRun({
            id: crypto.randomUUID(),
            protocol: 'OIDC',
            label: idToken?.payload?.name || idToken?.payload?.preferred_username || 'OIDC Token',
            timestamp: nowIso,
            checks,
            meta: { jwksUri: tx?.jwksUri, endSessionEndpoint: tx?.endSessionEndpoint },
            oidc: { idToken, accessToken },
            timeline: [...timeline, { at: nowIso, step: 'Tokens decoded directly from callback', detail: '' }],
        });
    }, [navigateTo, recordRun]);

    const handleSamlHandoff = useCallback(async (handoff, tx) => {
        const nowIso = new Date().toISOString();
        const rawPayload = handoff.params.SAMLResponse || handoff.params.SAMLRequest;
        const relayState = handoff.params.RelayState || '';
        const urls = getOriginUrls();

        const timeline = [];
        if (tx?.startedAt) {
            timeline.push({ at: tx.startedAt, step: `Sent ${tx.protocol} request`, detail: `ID: ${tx.id || 'n/a'} · Binding: ${tx.binding || 'redirect'}` });
        }
        timeline.push({ at: handoff.receivedAt || nowIso, step: `Received ${handoff.method} at /api/${handoff.endpoint}`, detail: `RelayState: ${relayState || '(none)'}` });

        try {
            const parsed = await parseSamlMessage(rawPayload);
            const isSlo = handoff.endpoint === 'slo' || parsed.kind === 'LogoutRequest' || parsed.kind === 'LogoutResponse';
            const checks = isSlo
                ? [{
                    id: 'saml-slo-status',
                    title: `SAML ${parsed.kind}`,
                    status: parsed.isSuccess ? 'success' : 'danger',
                    detail: parsed.kind === 'LogoutResponse'
                        ? `Status: ${parsed.statusCode || 'Success'}${tx?.id ? ` · InResponseTo match: ${parsed.inResponseTo === tx.id ? 'Yes' : 'No'}` : ''}`
                        : `IdP-initiated LogoutRequest for NameID "${parsed.nameId || '(unknown)'}". Local test session cleared.`,
                }, samlSignatureCheck('This app does not verify the signature on logout messages.')]
                : validateSamlRun({
                    parsed,
                    pendingRequest: tx,
                    receivedRelayState: relayState,
                    expectedAcsUrl: urls.samlAcsUrl,
                    expectedEntityId: tx?.entityId || config.samlEntityId,
                });

            if (parsed.kind === 'LogoutRequest') {
                clearSessionState();
            }

            recordRun({
                id: crypto.randomUUID(),
                protocol: isSlo ? 'SAML-SLO' : 'SAML',
                label: isSlo
                    ? `SAML ${parsed.kind}`
                    : (parsed.nameId || tx?.label || 'SAML 2.0 Assertion'),
                timestamp: nowIso,
                checks,
                meta: {
                    pendingRequestId: tx?.id || '',
                    entityId: tx?.entityId || parsed.audience || config.samlEntityId,
                    samlLoginUrl: tx?.samlLoginUrl || config.samlLoginUrl,
                    samlLogoutUrl: tx?.samlLogoutUrl || config.samlLogoutUrl,
                    relayState,
                },
                saml: parsed,
                timeline: [...timeline, { at: nowIso, step: `Parsed SAML ${parsed.kind}`, detail: `Issuer: ${parsed.issuer || 'n/a'} · ${parsed.claims?.length || 0} attributes` }],
            });
        } catch (error) {
            setActionError(`Failed to parse SAML payload: ${error.message}`);
            navigateTo('#/results');
        }
    }, [config.samlEntityId, config.samlLoginUrl, config.samlLogoutUrl, navigateTo, recordRun]);

    // Detect callbacks & magic-link sign-ins (?signin=oidc or ?signin=saml) on initial mount
    useEffect(() => {
        if (handledRef.current) return;

        // 1. Check /api/sso or /api/slo handoff in hash query
        const currentRoute = parseHashRoute();
        const handoffId = currentRoute.params.get('handoff') || currentRoute.params.get('sloHandoff');
        if (handoffId) {
            const handoff = consumeHandoffPayload(handoffId);
            if (handoff) {
                handledRef.current = true;
                const tx = consumePendingTransaction();
                if (handoff.params.SAMLResponse || handoff.params.SAMLRequest) {
                    handleSamlHandoff(handoff, tx);
                } else {
                    const timeline = tx?.startedAt
                        ? [{ at: tx.startedAt, step: 'Initiated OIDC form_post request', detail: tx.requestUrl || '' }]
                        : [];
                    timeline.push({ at: handoff.receivedAt, step: 'Received HTTP POST at /api/sso', detail: 'OIDC response_mode=form_post' });
                    completeOidcPayload({
                        tx,
                        code: handoff.params.code,
                        idTokenRaw: handoff.params.id_token,
                        accessTokenRaw: handoff.params.access_token,
                        receivedState: handoff.params.state,
                        errorCode: handoff.params.error,
                        errorDescription: handoff.params.error_description,
                        timeline,
                    });
                }
                return;
            }
        }

        // 2. Check OIDC fragment or query callback
        const rawHash = window.location.hash || '';
        const isOidcFragment = rawHash.startsWith('#') && !rawHash.startsWith('#/') && /(code|id_token|access_token|error)=/.test(rawHash);
        const queryParams = new URLSearchParams(window.location.search || '');
        const isOidcQuery = queryParams.has('code') || queryParams.has('error') || queryParams.has('id_token');

        if (isOidcFragment || isOidcQuery) {
            handledRef.current = true;
            const source = isOidcFragment ? new URLSearchParams(rawHash.slice(1)) : queryParams;
            const tx = consumePendingTransaction();
            const modeLabel = isOidcFragment ? 'fragment' : 'query';
            window.history.replaceState({}, document.title, `${window.location.pathname}#/results`);
            setRoute({ path: '/results', params: new URLSearchParams() });
            const timeline = tx?.startedAt
                ? [{ at: tx.startedAt, step: 'Redirected to OIDC Authorize Endpoint', detail: `client_id=${tx.clientId} · response_mode=${tx.responseMode}` }]
                : [];
            timeline.push({ at: new Date().toISOString(), step: `Received OIDC ${modeLabel} callback`, detail: source.has('code') ? 'Authorization code captured' : 'Direct response captured' });

            completeOidcPayload({
                tx,
                code: source.get('code'),
                idTokenRaw: source.get('id_token'),
                accessTokenRaw: source.get('access_token'),
                receivedState: source.get('state'),
                errorCode: source.get('error'),
                errorDescription: source.get('error_description'),
                timeline,
            });
            return;
        }

        // 3. Check magic link (?signin=oidc or ?signin=saml)
        const magic = (queryParams.get('signin') || '').toLowerCase();
        if (magic === 'oidc' || magic === 'saml') {
            handledRef.current = true;
            window.history.replaceState({}, document.title, `${window.location.pathname}#/`);
            setRoute({ path: '/', params: new URLSearchParams() });
            handleQuickSignIn(magic === 'saml' ? 'SAML' : 'OIDC', config);
        }
    }, [completeOidcPayload, config, handleQuickSignIn, handleSamlHandoff]);

    const handleRedeemConfidential = async (secret) => {
        if (!pendingConfidential) return;
        await completeOidcPayload({
            tx: pendingConfidential.tx,
            code: pendingConfidential.code,
            receivedState: pendingConfidential.receivedState,
            clientSecret: secret,
            timeline: pendingConfidential.timeline,
        });
    };

    const handleRefreshTokens = async (run, clientSecret = '') => {
        if (!run?.oidc?.refreshToken) return;
        setBusyAction(true);
        setActionError('');
        try {
            const res = await refreshOidcTokens({
                tokenEndpoint: run.meta?.tokenEndpoint,
                clientId: run.meta?.clientId,
                clientType: run.meta?.clientType || 'public',
                clientSecret,
                refreshToken: run.oidc.refreshToken,
                scope: run.meta?.scope || '',
            });
            if (!res.ok) {
                setActionError(res.data?.error_description || res.data?.error || `Refresh failed (HTTP ${res.status}).`);
                return;
            }
            const idToken = tryDecodeJwt(res.data.id_token) || run.oidc.idToken;
            const accessToken = tryDecodeJwt(res.data.access_token);
            const checks = validateOidcRun({ idToken, accessToken });
            recordRun({
                id: crypto.randomUUID(),
                protocol: 'OIDC',
                label: `${run.label} (Refreshed)`,
                timestamp: new Date().toISOString(),
                checks,
                meta: run.meta,
                oidc: {
                    idToken,
                    accessToken,
                    refreshToken: res.data.refresh_token || run.oidc.refreshToken,
                },
                timeline: [
                    ...(run.timeline || []),
                    { at: new Date().toISOString(), step: 'Refreshed tokens via refresh_token grant', detail: res.viaProxy ? 'Via /api/oidc/token' : 'Direct browser PKCE refresh' },
                ],
            });
        } catch (error) {
            setActionError(error.message);
        } finally {
            setBusyAction(false);
        }
    };

    const handleSaveQuickConfig = (nextConfig) => {
        const clean = saveActiveConfig(nextConfig);
        setConfig(clean);
    };

    const activeRun = runs.find((r) => r.id === activeRunId) || runs[0] || null;

    const handleClearSession = () => {
        clearSessionState();
        setRuns([]);
        setActiveRunId(null);
        setPendingConfidential(null);
        setActionError('');
    };

    return (
        <PageLayout
            currentPath={route.path}
            theme={theme}
            onCycleTheme={setTheme}
            runs={runs}
            activeRun={activeRun}
            onClearSession={handleClearSession}
        >
            {route.path === '/' ? (
                <HomePage
                    config={config}
                    activeRun={activeRun}
                    onQuickSignIn={(proto) => handleQuickSignIn(proto, config)}
                    onSaveQuickConfig={handleSaveQuickConfig}
                    launchError={launchError}
                />
            ) : null}

            {route.path === '/results' ? (
                <ResultsPage
                    run={activeRun}
                    runsCount={runs.length}
                    pendingConfidential={pendingConfidential}
                    onRedeemConfidential={handleRedeemConfidential}
                    onRefreshTokens={handleRefreshTokens}
                    onQuickSignIn={(proto) => handleQuickSignIn(proto, config)}
                    busyAction={busyAction}
                    actionError={actionError}
                />
            ) : null}

            {route.path === '/setup' ? (
                <SetupPage config={config} onSaveQuickConfig={handleSaveQuickConfig} />
            ) : null}

            {route.path === '/tools' ? (
                <ToolsPage
                    activeTab={route.params.get('tab') || 'decoder'}
                    onSelectTab={(nextTab) => { window.location.hash = `#/tools?tab=${nextTab}`; }}
                    config={config}
                    onChangeConfig={(next) => { setConfig(next); saveActiveConfig(next); }}
                    profiles={profiles}
                    onSaveProfile={(p) => {
                        const next = saveProfile(p);
                        const saved = next.find((item) => item.name === p.name);
                        setProfiles(next);
                        // The saved copy is now the loaded profile, so Delete must act on it.
                        setConfig(saved);
                        saveActiveConfig(saved);
                    }}
                    onLoadProfile={(p) => {
                        const merged = { ...buildInitialConfig(), ...p };
                        setConfig(merged);
                        saveActiveConfig(merged);
                    }}
                    onDeleteProfile={(id) => setProfiles(deleteSavedProfile(id))}
                    onImportProfiles={(list) => {
                        let updated = profiles;
                        for (const item of list) updated = saveProfile(item);
                        setProfiles(updated);
                    }}
                    runs={runs}
                    activeRun={activeRun}
                    onSelectRun={(id) => {
                        setActiveRunId(id);
                        navigateTo('#/results');
                    }}
                />
            ) : null}
        </PageLayout>
    );
}
