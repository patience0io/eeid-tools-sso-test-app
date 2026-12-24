import { useEffect, useState } from 'react';
import {
    FaCheckCircle,
    FaDownload,
    FaExchangeAlt,
    FaKey,
    FaLock,
    FaRedo,
    FaShieldAlt,
    FaSignOutAlt,
    FaSyncAlt,
    FaUserCheck,
} from 'react-icons/fa';
import { extractAadstsInfo } from '../config/aadstsCatalog.js';
import { verifyJwtSignature } from '../services/cryptoService.js';
import {
    buildOidcLogoutUrl,
    probeUserEndpoint,
} from '../services/oidcService.js';
import {
    buildSamlLogoutRequest,
    buildSamlLogoutResponse,
    extractFederationMetadataCerts,
    resolveIdpLogoutUrl,
} from '../services/samlService.js';
import { buildDiagnosticExport } from '../services/diffService.js';
import { extractKeyClaimsSummary } from '../services/summaryService.js';
import { sendSamlRequest } from '../services/signInService.js';
import { savePendingTransaction } from '../services/storageService.js';
import { summarizeChecks } from '../services/validatorService.js';
import { getOriginUrls } from '../config/testAppConfig.js';
import { ClaimsTable } from '../components/common/ClaimsTable.jsx';
import { CollapsibleSection } from '../components/common/CollapsibleSection.jsx';
import { RawJwtViewer, RawXmlViewer } from '../components/common/RawTokenViewer.jsx';
import { StatusChip } from '../components/common/StatusChip.jsx';

export function ResultsPage({
    run,
    runsCount = 0,
    pendingConfidential,
    onRedeemConfidential,
    onRefreshTokens,
    onQuickSignIn,
    busyAction,
    actionError,
}) {
    const [activeJwtTab, setActiveJwtTab] = useState('id');
    const [clientSecretInput, setClientSecretInput] = useState('');
    const [refreshSecret, setRefreshSecret] = useState(null); // null while the form is closed
    const [verifyResult, setVerifyResult] = useState(null);
    const [verifying, setVerifying] = useState(false);
    const [manualJwks, setManualJwks] = useState('');
    const [probeResult, setProbeResult] = useState(null);
    const [probing, setProbing] = useState(false);
    const [metadataInput, setMetadataInput] = useState('');
    const [metadataCompare, setMetadataCompare] = useState(null);
    const [redactExport, setRedactExport] = useState(true);
    const [sloBinding, setSloBinding] = useState('redirect');
    const [sloError, setSloError] = useState('');

    useEffect(() => {
        setRefreshSecret(null);
        setVerifyResult(null);
        setProbeResult(null);
        setMetadataCompare(null);
        setSloError('');
        if (run?.protocol === 'OIDC') {
            setActiveJwtTab(run.oidc?.idToken ? 'id' : 'access');
        }
    }, [run]);

    const handleDownloadExport = () => {
        const payload = buildDiagnosticExport(run, { redact: redactExport });
        if (!payload) return;
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `eeid-diagnostic-${run.protocol.toLowerCase()}-${redactExport ? 'redacted' : 'full'}.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    // Pending Confidential Client Secret handoff screen
    if (pendingConfidential) {
        return (
            <div>
                <header className="portal-page-header">
                    <div>
                        <p className="portal-kicker">OIDC Confidential Client Callback</p>
                        <h1>Redeem Authorization Code</h1>
                        <p className="portal-muted">
                            Entra returned an authorization code. Because client secrets are never written to browser storage, enter the secret below (in memory only) to complete the token exchange via <code className="mono">/api/oidc/token</code>.
                        </p>
                    </div>
                </header>

                {actionError ? (
                    <div className="portal-notice danger" role="alert">
                        <div className="portal-notice-body">{actionError}</div>
                    </div>
                ) : null}

                <section className="portal-panel">
                    <div className="summary-kv" style={{ marginBottom: 16 }}>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Client ID</div>
                            <div className="summary-kv-value mono">{pendingConfidential.tx.clientId}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Token Endpoint</div>
                            <div className="summary-kv-value mono">{pendingConfidential.tx.tokenEndpoint}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Authorization Code</div>
                            <div className="summary-kv-value mono">{pendingConfidential.code.slice(0, 24)}…</div>
                        </div>
                    </div>

                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            onRedeemConfidential(clientSecretInput);
                            setClientSecretInput('');
                        }}
                    >
                        <div className="portal-field" style={{ maxWidth: 520, marginBottom: 14 }}>
                            <label className="portal-field-label" htmlFor="confidential-secret-input">
                                Client Secret Value (kept in memory only)
                            </label>
                            <input
                                id="confidential-secret-input"
                                type="password"
                                autoComplete="off"
                                required
                                placeholder="Paste Entra client secret value"
                                value={clientSecretInput}
                                onChange={(e) => setClientSecretInput(e.target.value)}
                            />
                        </div>
                        <button type="submit" className="portal-button" disabled={busyAction || !clientSecretInput}>
                            <FaLock aria-hidden="true" size={12} />
                            {busyAction ? 'Exchanging code…' : 'Exchange code via /api/oidc/token'}
                        </button>
                    </form>
                </section>
            </div>
        );
    }

    if (busyAction && !run) {
        return (
            <div>
                <header className="portal-page-header">
                    <div>
                        <p className="portal-kicker">Sign-in Results</p>
                        <h1>Completing sign-in…</h1>
                        <p className="portal-muted">
                            Redeeming your authorization code and decoding claims locally in your browser.
                        </p>
                    </div>
                </header>
            </div>
        );
    }

    if (!run) {
        return (
            <div>
                <header className="portal-page-header">
                    <div>
                        <p className="portal-kicker">Sign-in Results</p>
                        <h1>No sign-in captured yet</h1>
                        <p className="portal-muted">
                            Start a test sign-in from the Home page, click <em>Test this application</em> on a SAML app in Entra, or paste a token into the Offline Token Decoder.
                        </p>
                    </div>
                </header>
                {actionError ? (
                    <div className="portal-notice danger" role="alert">
                        <div className="portal-notice-body">{actionError}</div>
                    </div>
                ) : null}
                <div className="portal-actions">
                    <a href="#/" className="portal-button">Go to Home</a>
                    <a href="#/tools?tab=decoder" className="portal-button secondary">Open Offline Token Decoder</a>
                    <a href="#/setup" className="portal-button secondary">Open Setup Guide</a>
                </div>
            </div>
        );
    }

    const checks = run.checks || [];
    const summary = summarizeChecks(checks);

    const isErrorRun = (run.protocol === 'OIDC' && Boolean(run.oidc?.error))
        || (run.protocol === 'SAML' && run.saml && !run.saml.isSuccess);
    const keySummary = !isErrorRun && run.protocol !== 'SAML-SLO' ? extractKeyClaimsSummary(run) : null;

    const currentJwt = run.protocol === 'OIDC'
        ? (activeJwtTab === 'access' ? run.oidc?.accessToken : run.oidc?.idToken)
        : null;

    const handleVerifyJwt = async () => {
        if (!currentJwt?.raw) return;
        setVerifying(true);
        try {
            const res = await verifyJwtSignature(currentJwt.raw, {
                jwksUri: run.meta?.jwksUri || '',
                manualKey: manualJwks,
            });
            setVerifyResult(res);
        } finally {
            setVerifying(false);
        }
    };

    const handleProbe = async (targetUrl) => {
        if (!run.oidc?.accessToken?.raw) return;
        setProbing(true);
        try {
            const res = await probeUserEndpoint(targetUrl, run.oidc.accessToken.raw);
            setProbeResult({ url: targetUrl, ...res });
        } catch (error) {
            setProbeResult({ url: targetUrl, ok: false, status: 0, rawText: error.message });
        } finally {
            setProbing(false);
        }
    };

    const handleOidcSignOut = () => {
        try {
            const logoutUrl = buildOidcLogoutUrl({
                endSessionEndpoint: run.meta?.endSessionEndpoint,
                idTokenHint: run.oidc?.idToken?.raw || '',
                postLogoutRedirectUri: getOriginUrls().origin + '/',
            });
            window.location.assign(logoutUrl);
        } catch (error) {
            setSloError(error.message);
        }
    };

    const handleInitiateSamlSlo = async () => {
        setSloError('');
        try {
            const saml = run.saml;
            const req = await buildSamlLogoutRequest({
                entityId: run.meta?.entityId || saml?.audience || getOriginUrls().defaultSamlEntityId,
                logoutUrl: resolveIdpLogoutUrl(run.meta),
                nameId: saml?.nameId,
                nameIdFormat: saml?.nameIdFormat,
                sessionIndex: saml?.sessionIndex,
                binding: sloBinding,
                relayState: `slo-${Date.now()}`,
            });
            savePendingTransaction({
                protocol: 'SAML-SLO',
                label: 'SAML 2.0 Single Logout (SP-Initiated)',
                id: req.id,
                entityId: run.meta?.entityId || saml?.audience,
                relayState: req.relayState,
                requestXml: req.xml,
                startedAt: new Date().toISOString(),
            });
            sendSamlRequest(req);
        } catch (error) {
            setSloError(error.message);
        }
    };

    const handleSendIdpSloResponse = async () => {
        setSloError('');
        try {
            const saml = run.saml;
            const res = await buildSamlLogoutResponse({
                entityId: run.meta?.entityId || getOriginUrls().defaultSamlEntityId,
                destination: resolveIdpLogoutUrl(run.meta),
                inResponseTo: saml?.id || '',
                binding: 'redirect',
                relayState: run.meta?.relayState || '',
            });
            if (res.redirectUrl) {
                window.location.assign(res.redirectUrl);
            } else {
                setSloError('No IdP SAML Logout URL is configured. Set it under Tools, Custom Sign-in Builder, SAML 2.0.');
            }
        } catch (error) {
            setSloError(error.message);
        }
    };

    const handleCompareMetadata = async () => {
        try {
            const parsedMeta = await extractFederationMetadataCerts(metadataInput);
            const responseThumbprints = (run.saml?.certificates || [])
                .map((c) => c.thumbprintSha1)
                .filter(Boolean);
            const metaThumbprints = parsedMeta.certificates.map((c) => c.thumbprintSha1);
            const matched = responseThumbprints.some((t) => metaThumbprints.includes(t));
            setMetadataCompare({
                matched,
                detail: matched
                    ? `The embedded certificate matches the metadata (${parsedMeta.entityId || 'no entityID'}). This compares certificates only; the response signature is still not verified.`
                    : `No match found. Embedded SHA-1 (${responseThumbprints.join(', ') || 'none'}) was not found among ${metaThumbprints.length} certificate(s) in the pasted metadata.`,
            });
        } catch (error) {
            setMetadataCompare({ matched: false, detail: `Could not parse Federation Metadata XML: ${error.message}` });
        }
    };

    const aadstsError = run.protocol === 'OIDC' && run.oidc?.error
        ? extractAadstsInfo(`${run.oidc.error} ${run.oidc.errorDescription || ''}`)
        : (run.protocol === 'SAML' && run.saml && !run.saml.isSuccess ? extractAadstsInfo(run.saml.statusMessage) : null);

    const canSignOut = (run.protocol === 'OIDC' && Boolean(run.meta?.endSessionEndpoint))
        || (run.protocol === 'SAML' && Boolean(run.saml?.nameId) && Boolean(run.meta?.samlLogoutUrl || run.meta?.samlLoginUrl));

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">Sign-in Results · {new Date(run.timestamp).toLocaleTimeString()}</p>
                    <h1>
                        {isErrorRun
                            ? 'Sign-in did not complete'
                            : run.protocol === 'SAML-SLO'
                                ? `SAML Single Logout (${run.saml?.kind || 'SLO'})`
                                : run.protocol === 'SAML'
                                    ? 'SAML response received'
                                    : 'You are signed in'}
                    </h1>
                </div>
                <div className="portal-actions">
                    {onQuickSignIn && (run.protocol === 'OIDC' || run.protocol === 'SAML') ? (
                        <button
                            type="button"
                            className="portal-button secondary small"
                            onClick={() => onQuickSignIn(run.protocol)}
                        >
                            <FaRedo aria-hidden="true" size={11} />
                            Sign in again
                        </button>
                    ) : null}
                    {runsCount >= 2 ? (
                        <a href="#/tools?tab=diff" className="portal-button secondary small">
                            <FaExchangeAlt aria-hidden="true" size={11} />
                            Compare runs
                        </a>
                    ) : null}
                    {canSignOut ? (
                        <button
                            type="button"
                            className="portal-button secondary small"
                            onClick={run.protocol === 'OIDC' ? handleOidcSignOut : handleInitiateSamlSlo}
                        >
                            <FaSignOutAlt aria-hidden="true" size={11} />
                            Sign out ({run.protocol === 'OIDC' ? 'OIDC' : 'SAML SLO'})
                        </button>
                    ) : null}
                </div>
            </header>

            {actionError || sloError ? (
                <div className="portal-notice danger" role="alert">
                    <div className="portal-notice-body">{actionError || sloError}</div>
                </div>
            ) : null}

            {aadstsError ? (
                <div className="portal-notice danger" role="alert">
                    <div className="portal-notice-body">
                        <strong>{aadstsError.code}: {aadstsError.title}</strong>
                        <p style={{ margin: '4px 0' }}>{aadstsError.summary}</p>
                        <p style={{ margin: '4px 0' }}><strong>What to fix:</strong> {aadstsError.fix}</p>
                        {aadstsError.correlationId ? (
                            <div className="mono" style={{ marginTop: 6 }}>
                                Correlation ID: {aadstsError.correlationId}
                                {aadstsError.traceId ? ` · Trace ID: ${aadstsError.traceId}` : ''}
                            </div>
                        ) : null}
                    </div>
                </div>
            ) : null}

            {/* Plain-English "Who signed in" Hero Card */}
            {keySummary ? (
                <section className="portal-panel result-hero">
                    <div className="result-avatar" aria-hidden="true">{keySummary.initials}</div>
                    <div className="result-hero-body">
                        <h2>{keySummary.displayName}</h2>
                        {keySummary.emailOrUsername && keySummary.emailOrUsername !== keySummary.displayName ? (
                            <p className="portal-muted" style={{ marginBottom: 10 }}>{keySummary.emailOrUsername}</p>
                        ) : null}
                        <div className="chip-row">
                            <StatusChip status="brand" showIcon={false}>
                                {run.protocol === 'SAML'
                                    ? `SAML 2.0 · ${run.meta?.pendingRequestId ? 'SP-Initiated' : 'IdP-Initiated'}`
                                    : (run.meta?.viaProxy ? 'OIDC · Confidential' : 'OIDC · PKCE')}
                            </StatusChip>
                            <StatusChip status={keySummary.mfa.status}>
                                {keySummary.mfa.label}
                            </StatusChip>
                            <StatusChip status={summary.status}>
                                {summary.label}
                            </StatusChip>
                            {summary.unverified && summary.status !== 'neutral' ? (
                                <StatusChip status="neutral" showIcon={false}>Signature not verified</StatusChip>
                            ) : null}
                            {keySummary.lifetime.remainingLabel ? (
                                <StatusChip status={keySummary.lifetime.isExpired ? 'danger' : 'neutral'} showIcon={false}>
                                    {keySummary.lifetime.remainingLabel}
                                </StatusChip>
                            ) : null}
                        </div>
                    </div>
                </section>
            ) : null}

            {/* Plain-English "Key Claims at a Glance" */}
            {keySummary ? (
                <section className="portal-panel">
                    <div className="portal-panel-header">
                        <h2>Key Claims at a Glance</h2>
                        <div className="portal-actions">
                            <label className="portal-checkbox-row" style={{ fontSize: 12 }}>
                                <input
                                    type="checkbox"
                                    checked={redactExport}
                                    onChange={(e) => setRedactExport(e.target.checked)}
                                />
                                Redact PII on export
                            </label>
                            <button type="button" className="portal-button secondary small" onClick={handleDownloadExport}>
                                <FaDownload aria-hidden="true" size={11} />
                                Export JSON
                            </button>
                        </div>
                    </div>

                    <div className="summary-kv">
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">User Object ID (oid)</div>
                            <div className="summary-kv-value mono">{keySummary.objectId || 'Not included'}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Identity Provider</div>
                            <div className="summary-kv-value mono">{keySummary.identityProvider}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Tenant ID (tid)</div>
                            <div className="summary-kv-value mono">{keySummary.tenantId || 'Not included'}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">App Audience / Client</div>
                            <div className="summary-kv-value mono">{keySummary.audience || '—'}</div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Groups & Roles</div>
                            <div className="summary-kv-value">
                                {keySummary.groups.hasOverage ? (
                                    <StatusChip status="warning">Group overage — query Graph instead</StatusChip>
                                ) : (
                                    <span>
                                        {keySummary.groups.count} group{keySummary.groups.count === 1 ? '' : 's'}
                                        {keySummary.roles.length ? ` · ${keySummary.roles.length} role(s)` : ''}
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="summary-kv-item">
                            <div className="summary-kv-label">Custom User Attributes (extension_*)</div>
                            <div className="summary-kv-value">
                                {keySummary.customAttributes.length > 0 ? (
                                    <div className="chip-row" style={{ marginTop: 2 }}>
                                        {keySummary.customAttributes.map((attr) => (
                                            <StatusChip key={attr.rawKey} status="brand" showIcon={false}>
                                                {attr.name}: {attr.value}
                                            </StatusChip>
                                        ))}
                                    </div>
                                ) : (
                                    <span className="portal-muted" style={{ fontWeight: 400 }}>None sent in this token</span>
                                )}
                            </div>
                        </div>
                    </div>
                </section>
            ) : null}

            {/* Validation Checklist (auto-opens unless every check passed) */}
            <CollapsibleSection
                title="Validation Checks & Security Diagnostics"
                badge={summary.label}
                badgeStatus={summary.status}
                defaultOpen={summary.status !== 'success'}
            >
                <div className="check-list">
                    {checks.map((chk) => (
                        <div className="check-row" key={chk.id}>
                            <div className="check-row-main">
                                <div className="check-row-title">{chk.title}</div>
                                <div className="check-row-detail">{chk.detail}</div>
                            </div>
                            <StatusChip status={chk.status}>
                                {chk.status === 'success' ? 'Pass' : chk.status === 'danger' ? 'Fail' : chk.status === 'warning' ? 'Warn' : 'Info'}
                            </StatusChip>
                        </div>
                    ))}
                </div>
            </CollapsibleSection>

            {/* OIDC details */}
            {run.protocol === 'OIDC' && !run.oidc?.error ? (
                <>
                    <div className="portal-tabs" role="tablist">
                        {run.oidc?.idToken ? (
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeJwtTab === 'id'}
                                className={`portal-tab${activeJwtTab === 'id' ? ' active' : ''}`}
                                onClick={() => { setActiveJwtTab('id'); setVerifyResult(null); }}
                            >
                                <FaKey aria-hidden="true" size={12} />
                                ID Token ({run.oidc.idToken.claims?.length || 0} claims)
                            </button>
                        ) : null}
                        {run.oidc?.accessToken ? (
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeJwtTab === 'access'}
                                className={`portal-tab${activeJwtTab === 'access' ? ' active' : ''}`}
                                onClick={() => { setActiveJwtTab('access'); setVerifyResult(null); }}
                            >
                                <FaShieldAlt aria-hidden="true" size={12} />
                                Access Token ({run.oidc.accessToken.claims?.length || 0} claims)
                            </button>
                        ) : null}
                    </div>

                    {currentJwt ? (
                        <>
                            <CollapsibleSection
                                title="Token Claims"
                                summary="Essential user, MFA, group, and custom claims first; protocol internals collapsed"
                                badge={`${currentJwt.claims?.length || 0} claims`}
                                defaultOpen
                            >
                                <ClaimsTable claims={currentJwt.claims || []} />
                            </CollapsibleSection>

                            <CollapsibleSection
                                title="Technical Actions: Signature Verify, Refresh & API Probes"
                                badge={verifyResult ? (verifyResult.verified ? 'Signature valid' : 'Verify failed') : 'Optional'}
                                badgeStatus={verifyResult?.status || 'neutral'}
                            >
                                <div className="portal-stack">
                                    <div className="portal-actions">
                                        <button
                                            type="button"
                                            className="portal-button small"
                                            onClick={handleVerifyJwt}
                                            disabled={verifying}
                                        >
                                            <FaCheckCircle aria-hidden="true" size={11} />
                                            {verifying ? 'Verifying…' : 'Verify Signature via JWKS'}
                                        </button>
                                        {run.oidc?.refreshToken ? (
                                            <button
                                                type="button"
                                                className="portal-button secondary small"
                                                disabled={busyAction}
                                                onClick={() => (run.meta?.clientType === 'confidential'
                                                    ? setRefreshSecret((open) => (open === null ? '' : null))
                                                    : onRefreshTokens(run))}
                                            >
                                                <FaSyncAlt aria-hidden="true" size={11} />
                                                Test Refresh Token
                                            </button>
                                        ) : null}
                                        {run.oidc?.accessToken?.raw ? (
                                            <button
                                                type="button"
                                                className="portal-button secondary small"
                                                disabled={probing}
                                                onClick={() => handleProbe('https://graph.microsoft.com/v1.0/me')}
                                            >
                                                <FaUserCheck aria-hidden="true" size={11} />
                                                Probe Graph /me
                                            </button>
                                        ) : null}
                                        {run.oidc?.accessToken?.raw && run.meta?.userinfoEndpoint ? (
                                            <button
                                                type="button"
                                                className="portal-button secondary small"
                                                disabled={probing}
                                                onClick={() => handleProbe(run.meta.userinfoEndpoint)}
                                            >
                                                Probe /userinfo
                                            </button>
                                        ) : null}
                                    </div>

                                    {refreshSecret !== null ? (
                                        <form
                                            onSubmit={(e) => {
                                                e.preventDefault();
                                                onRefreshTokens(run, refreshSecret);
                                                setRefreshSecret(null);
                                            }}
                                        >
                                            <div className="portal-field" style={{ maxWidth: 520, marginBottom: 14 }}>
                                                <label className="portal-field-label" htmlFor="refresh-secret-input">
                                                    Client Secret Value (kept in memory only)
                                                </label>
                                                <input
                                                    id="refresh-secret-input"
                                                    type="password"
                                                    autoComplete="off"
                                                    autoFocus
                                                    required
                                                    placeholder="Paste Entra client secret value"
                                                    value={refreshSecret}
                                                    onChange={(e) => setRefreshSecret(e.target.value)}
                                                />
                                            </div>
                                            <button type="submit" className="portal-button small" disabled={busyAction || !refreshSecret}>
                                                Refresh tokens
                                            </button>
                                        </form>
                                    ) : null}

                                    {verifyResult ? (
                                        <div className={`portal-notice ${verifyResult.status}`} style={{ marginBottom: 0 }}>
                                            <div className="portal-notice-body">{verifyResult.message}</div>
                                        </div>
                                    ) : null}

                                    <div className="portal-field">
                                        <label className="portal-field-label" htmlFor="manual-jwks">
                                            Optional manual PEM public key, JWK, or JWKS JSON
                                        </label>
                                        <textarea
                                            id="manual-jwks"
                                            placeholder="Leave blank to auto-discover JWKS from the issuer…"
                                            value={manualJwks}
                                            onChange={(e) => setManualJwks(e.target.value)}
                                        />
                                    </div>

                                    {probeResult ? (
                                        <div>
                                            <div className="portal-panel-header" style={{ marginBottom: 6 }}>
                                                <span className="portal-field-label">
                                                    Probe: <span className="mono">{probeResult.url}</span> (HTTP {probeResult.status})
                                                </span>
                                                <StatusChip status={probeResult.ok ? 'success' : 'danger'}>
                                                    {probeResult.ok ? 'OK' : 'Error'}
                                                </StatusChip>
                                            </div>
                                            <pre className="code-box" style={{ maxHeight: 220 }}>
                                                {probeResult.json ? JSON.stringify(probeResult.json, null, 2) : probeResult.rawText}
                                            </pre>
                                        </div>
                                    ) : null}
                                </div>
                            </CollapsibleSection>

                            <CollapsibleSection title="Raw JWT & Decoded JSON" badge={currentJwt.header?.alg || 'JWT'}>
                                <RawJwtViewer decoded={currentJwt} />
                            </CollapsibleSection>
                        </>
                    ) : null}
                </>
            ) : null}

            {/* SAML details */}
            {(run.protocol === 'SAML' || run.protocol === 'SAML-SLO') && run.saml ? (
                <>
                    {run.saml.kind === 'LogoutRequest' ? (
                        <section className="portal-panel">
                            <div className="portal-panel-header">
                                <h2>IdP-Initiated SAML Single Logout Request</h2>
                                <button type="button" className="portal-button small" onClick={handleSendIdpSloResponse}>
                                    Send LogoutResponse back to IdP
                                </button>
                            </div>
                            <p className="portal-muted">
                                Entra sent a SAML LogoutRequest for <code className="mono">{run.saml.nameId || '(unknown)'}</code>. Your local test session has been cleared.
                            </p>
                        </section>
                    ) : null}

                    {run.saml.kind === 'Response' ? (
                        <CollapsibleSection
                            title="All SAML Attribute Claims"
                            badge={`${run.saml.claims?.length || 0} attributes`}
                            defaultOpen
                        >
                            <ClaimsTable claims={run.saml.claims || []} />
                        </CollapsibleSection>
                    ) : null}

                    <CollapsibleSection
                        title="X.509 Signing Certificate, SLO Options & Metadata Match"
                        badge={`${run.saml.certificates?.length || 0} cert${run.saml.certificates?.length === 1 ? '' : 's'}, signature not verified`}
                        badgeStatus={
                            run.saml.certificates?.[0]?.isExpired
                                ? 'danger'
                                : run.saml.certificates?.[0]?.isExpiringSoon
                                    ? 'warning'
                                    : run.saml.certificates?.length ? 'neutral' : 'danger'
                        }
                    >
                        <div className="portal-stack">
                            {run.saml.kind === 'Response' && run.saml.nameId ? (
                                <div className="portal-actions">
                                    <select
                                        aria-label="SAML SLO binding"
                                        style={{ minHeight: 28, fontSize: 12 }}
                                        value={sloBinding}
                                        onChange={(e) => setSloBinding(e.target.value)}
                                    >
                                        <option value="redirect">SLO Binding: HTTP-Redirect</option>
                                        <option value="post">SLO Binding: HTTP-POST</option>
                                    </select>
                                    <button
                                        type="button"
                                        className="portal-button secondary small"
                                        onClick={handleInitiateSamlSlo}
                                    >
                                        <FaSignOutAlt aria-hidden="true" size={11} />
                                        Test SAML Single Logout (SLO)
                                    </button>
                                </div>
                            ) : null}

                            {(run.saml.certificates || []).map((cert, i) => (
                                <div className="summary-kv" key={i}>
                                    <div className="summary-kv-item">
                                        <div className="summary-kv-label">Subject</div>
                                        <div className="summary-kv-value mono">{cert.subject || cert.error || '—'}</div>
                                    </div>
                                    <div className="summary-kv-item">
                                        <div className="summary-kv-label">SHA-1 Thumbprint</div>
                                        <div className="summary-kv-value mono">{cert.thumbprintSha1 || '—'}</div>
                                    </div>
                                    <div className="summary-kv-item">
                                        <div className="summary-kv-label">SHA-256 Thumbprint</div>
                                        <div className="summary-kv-value mono">{cert.thumbprintSha256 || '—'}</div>
                                    </div>
                                    <div className="summary-kv-item">
                                        <div className="summary-kv-label">Validity</div>
                                        <div className="summary-kv-value mono">
                                            {cert.notBefore} → {cert.notAfter} ({cert.daysRemaining}d)
                                        </div>
                                    </div>
                                </div>
                            ))}

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="fed-meta-xml">
                                    Compare against Entra Federation Metadata XML
                                </label>
                                <textarea
                                    id="fed-meta-xml"
                                    placeholder="Paste federationmetadata.xml to verify the signing certificate thumbprint…"
                                    value={metadataInput}
                                    onChange={(e) => setMetadataInput(e.target.value)}
                                />
                            </div>
                            <div className="portal-actions">
                                <button
                                    type="button"
                                    className="portal-button secondary small"
                                    disabled={!metadataInput.trim()}
                                    onClick={handleCompareMetadata}
                                >
                                    Compare Certificate Thumbprint
                                </button>
                            </div>
                            {metadataCompare ? (
                                <div className={`portal-notice ${metadataCompare.matched ? 'success' : 'danger'}`} style={{ marginBottom: 0 }}>
                                    <div className="portal-notice-body">{metadataCompare.detail}</div>
                                </div>
                            ) : null}
                        </div>
                    </CollapsibleSection>

                    <CollapsibleSection title="Raw SAML XML" badge={run.saml.kind}>
                        <RawXmlViewer xml={run.saml.prettyXml} title={`SAML ${run.saml.kind} XML`} />
                    </CollapsibleSection>
                </>
            ) : null}
        </div>
    );
}
