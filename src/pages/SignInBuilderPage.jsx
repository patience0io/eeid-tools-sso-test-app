import { useState } from 'react';
import {
    FaCloudDownloadAlt,
    FaEye,
    FaFileImport,
    FaKey,
    FaPlay,
    FaSave,
    FaShieldAlt,
    FaTrash,
} from 'react-icons/fa';
import {
    MFA_CLAIM_PRESETS,
    buildEntraEndpoints,
    fetchOidcDiscovery,
} from '../services/oidcService.js';
import {
    SAML_AUTHN_CONTEXTS,
    SAML_NAMEID_FORMATS,
} from '../services/samlService.js';
import { getOriginUrls, resolveDefaultSamlEntityId } from '../config/testAppConfig.js';
import { prepareSignIn, resolveOidcRedirectUri, sendSignIn } from '../services/signInService.js';
import { CollapsibleSection } from '../components/common/CollapsibleSection.jsx';
import { CopyButton } from '../components/common/CopyButton.jsx';
import { StatusChip } from '../components/common/StatusChip.jsx';

export function SignInBuilderPage({
    config,
    onChangeConfig,
    profiles,
    onSaveProfile,
    onLoadProfile,
    onDeleteProfile,
    onImportProfiles,
}) {
    const urls = getOriginUrls();
    const [protocol, setProtocol] = useState(config.protocol || 'OIDC');
    const [profileName, setProfileName] = useState(config.name || '');
    const [busyDiscovery, setBusyDiscovery] = useState(false);
    const [notice, setNotice] = useState(null);
    const [preview, setPreview] = useState(null);

    const update = (patch) => onChangeConfig({ ...config, ...patch });

    const handleApplyEntraPresets = () => {
        const computed = buildEntraEndpoints({
            tenantType: config.tenantType || 'ciam',
            tenantName: config.tenantName || '',
            tenantId: config.tenantId || '',
            customDomain: config.customDomain || '',
        });
        if (!computed.authority) {
            setNotice({ type: 'warning', text: 'Enter a Tenant Subdomain, Tenant ID, or Custom Domain first.' });
            return;
        }
        update({
            discoveryUrl: computed.discoveryUrl,
            authorizationEndpoint: computed.authorizationEndpoint,
            tokenEndpoint: computed.tokenEndpoint,
            jwksUri: computed.jwksUri,
            endSessionEndpoint: computed.endSessionEndpoint,
            userinfoEndpoint: computed.userinfoEndpoint,
            samlEntityId: config.samlEntityId?.trim() || resolveDefaultSamlEntityId(config),
            samlLoginUrl: computed.samlLoginUrl,
            samlLogoutUrl: computed.samlLogoutUrl,
            samlMetadataUrl: computed.samlMetadataUrl,
        });
        setNotice({ type: 'success', text: `Populated endpoints for ${computed.authority}.` });
    };

    const handleFetchDiscovery = async () => {
        setBusyDiscovery(true);
        setNotice(null);
        try {
            const target = config.discoveryUrl || buildEntraEndpoints(config).discoveryUrl;
            const doc = await fetchOidcDiscovery(target);
            update({
                discoveryUrl: doc.discoveryUrl,
                issuer: doc.issuer,
                authorizationEndpoint: doc.authorizationEndpoint,
                tokenEndpoint: doc.tokenEndpoint,
                jwksUri: doc.jwksUri,
                endSessionEndpoint: doc.endSessionEndpoint,
                userinfoEndpoint: doc.userinfoEndpoint || config.userinfoEndpoint,
            });
            setNotice({ type: 'success', text: `Loaded OIDC metadata from ${doc.issuer || doc.discoveryUrl}.` });
        } catch (error) {
            setNotice({ type: 'danger', text: `OIDC discovery failed: ${error.message}` });
        } finally {
            setBusyDiscovery(false);
        }
    };

    const effectiveOidcRedirect = resolveOidcRedirectUri(config);

    const prepareRequest = async (inspectOnly) => {
        setNotice(null);
        try {
            const prepared = await prepareSignIn(protocol, { ...config, name: profileName });
            if (inspectOnly) setPreview(prepared);
            else sendSignIn(prepared);
        } catch (error) {
            setNotice({ type: 'danger', text: error.message });
        }
    };

    const handleConfirmSendPreview = () => {
        sendSignIn(preview);
        setPreview(null);
    };

    const handleSaveCurrentProfile = () => {
        const name = profileName.trim() || `${config.tenantName || 'Custom'} · ${protocol}`;
        onSaveProfile({ ...config, protocol, name });
        setProfileName(name);
        setNotice({ type: 'success', text: `Saved profile "${name}" locally (secrets are never stored).` });
    };

    const handleExportProfiles = () => {
        const blob = new Blob([JSON.stringify(profiles, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'eeid-sso-test-app-profiles.json';
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleImportFile = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            onImportProfiles(list);
            setNotice({ type: 'success', text: `Imported ${list.length} profile(s).` });
        } catch (error) {
            setNotice({ type: 'danger', text: `Could not import JSON profile: ${error.message}` });
        }
        event.target.value = '';
    };

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">Single Sign-On Workbench</p>
                    <h1>Custom Sign-in Builder</h1>
                    <p className="portal-muted">
                        Launch OIDC or SAML 2.0 sign-ins against Entra External ID (or Entra Workforce / custom IdPs) and inspect tokens right here in the same browser.
                    </p>
                </div>
                <div className="portal-actions">
                    <button type="button" className="portal-button secondary" onClick={() => prepareRequest(true)}>
                        <FaEye aria-hidden="true" size={13} />
                        Inspect request
                    </button>
                    <button type="button" className="portal-button" onClick={() => prepareRequest(false)}>
                        <FaPlay aria-hidden="true" size={12} />
                        Launch {protocol} sign-in
                    </button>
                </div>
            </header>

            {notice ? (
                <div className={`portal-notice ${notice.type}`} role="status">
                    <div className="portal-notice-body">{notice.text}</div>
                </div>
            ) : null}

            {/* Saved Profiles Bar */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Saved Profiles (Local, Non-Secret)</h2>
                    <div className="portal-actions">
                        <label className="portal-button secondary small" style={{ cursor: 'pointer' }}>
                            <FaFileImport aria-hidden="true" size={11} />
                            Import JSON
                            <input type="file" accept=".json,application/json" onChange={handleImportFile} hidden />
                        </label>
                        {profiles.length > 0 ? (
                            <button type="button" className="portal-button secondary small" onClick={handleExportProfiles}>
                                Export JSON
                            </button>
                        ) : null}
                    </div>
                </div>
                <div className="portal-grid-2">
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="saved-profile-select">Load saved profile</label>
                        <div className="portal-actions">
                            <select
                                id="saved-profile-select"
                                style={{ flex: 1 }}
                                value=""
                                onChange={(e) => {
                                    const found = profiles.find((p) => p.id === e.target.value);
                                    if (found) {
                                        onLoadProfile(found);
                                        setProtocol(found.protocol || 'OIDC');
                                        setProfileName(found.name || '');
                                        setNotice({ type: 'success', text: `Loaded profile "${found.name}".` });
                                    }
                                }}
                            >
                                <option value="">
                                    {profiles.length ? `Choose from ${profiles.length} saved profile(s)…` : 'No saved profiles yet'}
                                </option>
                                {profiles.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name} ({p.protocol || 'OIDC'})
                                    </option>
                                ))}
                            </select>
                            {profiles.length > 0 && config.id ? (
                                <button
                                    type="button"
                                    className="portal-button secondary small"
                                    title="Delete currently loaded profile"
                                    onClick={() => onDeleteProfile(config.id)}
                                >
                                    <FaTrash aria-hidden="true" size={11} />
                                </button>
                            ) : null}
                        </div>
                    </div>
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="profile-name-input">Profile name</label>
                        <div className="portal-actions">
                            <input
                                id="profile-name-input"
                                type="text"
                                style={{ flex: 1 }}
                                placeholder="e.g., Dev CIAM — OIDC PKCE"
                                value={profileName}
                                onChange={(e) => setProfileName(e.target.value)}
                            />
                            <button type="button" className="portal-button secondary" onClick={handleSaveCurrentProfile}>
                                <FaSave aria-hidden="true" size={12} />
                                Save
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            {/* Quick-fill Entra / Tenant panel */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Tenant Quick-Fill</h2>
                    <div className="portal-actions">
                        <button type="button" className="portal-button secondary small" onClick={handleApplyEntraPresets}>
                            Fill Entra URLs
                        </button>
                        <button
                            type="button"
                            className="portal-button secondary small"
                            onClick={handleFetchDiscovery}
                            disabled={busyDiscovery}
                        >
                            <FaCloudDownloadAlt aria-hidden="true" size={12} />
                            {busyDiscovery ? 'Loading…' : 'Fetch OIDC Discovery'}
                        </button>
                    </div>
                </div>
                <div className="portal-grid-3">
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="tenant-type">Identity Provider Preset</label>
                        <select
                            id="tenant-type"
                            value={config.tenantType || 'ciam'}
                            onChange={(e) => update({ tenantType: e.target.value })}
                        >
                            <option value="ciam">Entra External ID (CIAM)</option>
                            <option value="workforce">Entra ID Workforce</option>
                            <option value="custom">Other / Custom IdP</option>
                        </select>
                    </div>
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="tenant-name">Tenant subdomain</label>
                        <input
                            id="tenant-name"
                            type="text"
                            placeholder="contoso (before .ciamlogin.com)"
                            value={config.tenantName || ''}
                            onChange={(e) => update({ tenantName: e.target.value })}
                        />
                    </div>
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="tenant-id">Tenant ID (GUID)</label>
                        <input
                            id="tenant-id"
                            type="text"
                            placeholder="00000000-0000-0000-0000-000000000000"
                            value={config.tenantId || ''}
                            onChange={(e) => update({ tenantId: e.target.value })}
                        />
                    </div>
                </div>
                <div className="portal-grid-2" style={{ marginTop: 12 }}>
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="custom-domain">
                            Custom URL domain (optional, EEID Front Door)
                        </label>
                        <input
                            id="custom-domain"
                            type="text"
                            placeholder="login.contoso.com"
                            value={config.customDomain || ''}
                            onChange={(e) => update({ customDomain: e.target.value })}
                        />
                    </div>
                    <div className="portal-field">
                        <label className="portal-field-label" htmlFor="discovery-url">OIDC Discovery URL</label>
                        <input
                            id="discovery-url"
                            type="url"
                            placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/v2.0/.well-known/openid-configuration"
                            value={config.discoveryUrl || ''}
                            onChange={(e) => update({ discoveryUrl: e.target.value })}
                        />
                    </div>
                </div>
            </section>

            {/* Protocol Tabs */}
            <div className="portal-tabs" role="tablist" aria-label="Authentication protocol">
                <button
                    type="button"
                    role="tab"
                    aria-selected={protocol === 'OIDC'}
                    className={`portal-tab${protocol === 'OIDC' ? ' active' : ''}`}
                    onClick={() => { setProtocol('OIDC'); update({ protocol: 'OIDC' }); }}
                >
                    <FaKey aria-hidden="true" size={13} />
                    OIDC / OAuth 2.0
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={protocol === 'SAML'}
                    className={`portal-tab${protocol === 'SAML' ? ' active' : ''}`}
                    onClick={() => { setProtocol('SAML'); update({ protocol: 'SAML' }); }}
                >
                    <FaShieldAlt aria-hidden="true" size={13} />
                    SAML 2.0 (SSO & SLO)
                </button>
            </div>

            {protocol === 'OIDC' ? (
                <div className="portal-stack">
                    <section className="portal-panel" style={{ marginBottom: 0 }}>
                        <div className="portal-panel-header">
                            <h2>OIDC Configuration</h2>
                            <div className="chip-row">
                                <StatusChip status="brand" showIcon={false}>
                                    Redirect URI: {effectiveOidcRedirect}
                                </StatusChip>
                                <CopyButton value={effectiveOidcRedirect} label="Copy URI" />
                            </div>
                        </div>

                        <div className="portal-grid-2">
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-client-type">Client Type</label>
                                <select
                                    id="oidc-client-type"
                                    value={config.clientType || 'public'}
                                    onChange={(e) => update({ clientType: e.target.value })}
                                >
                                    <option value="public">Public (SPA — Auth Code + PKCE S256)</option>
                                    <option value="confidential">Confidential (Web — Client Secret via /api/oidc/token)</option>
                                </select>
                                <span className="portal-field-hint">
                                    {config.clientType === 'confidential'
                                        ? 'Uses the stateless /api/oidc/token server proxy so Entra Web apps work without CORS errors. You will be prompted for the secret in memory upon callback.'
                                        : 'Exchanges the authorization code directly from your browser using PKCE S256 (no client secret needed).'}
                                </span>
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-response-mode">Response Mode</label>
                                <select
                                    id="oidc-response-mode"
                                    value={config.responseMode || 'fragment'}
                                    onChange={(e) => update({ responseMode: e.target.value })}
                                >
                                    <option value="fragment">fragment (SPA default — #code=...)</option>
                                    <option value="query">query (?code=...)</option>
                                    <option value="form_post">form_post (HTTP POST to /api/sso)</option>
                                </select>
                                <span className="portal-field-hint">
                                    {config.responseMode === 'form_post'
                                        ? `Register ${urls.oidcFormPostUri} as a Web redirect URI in Entra.`
                                        : `Register ${urls.oidcRedirectUri} as a ${config.clientType === 'confidential' ? 'Web' : 'Single-page application'} redirect URI.`}
                                </span>
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-client-id">Application (Client) ID</label>
                                <input
                                    id="oidc-client-id"
                                    type="text"
                                    placeholder="11111111-2222-3333-4444-555555555555"
                                    value={config.clientId || ''}
                                    onChange={(e) => update({ clientId: e.target.value })}
                                />
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-scope">
                                    <span>Scopes</span>
                                    <span className="portal-actions">
                                        {['openid profile email', 'openid profile email offline_access', 'openid profile email User.Read'].map((preset) => (
                                            <button
                                                key={preset}
                                                type="button"
                                                className="portal-button subtle small"
                                                onClick={() => update({ scope: preset })}
                                            >
                                                {preset === 'openid profile email' ? 'Basic' : preset.includes('offline') ? '+Refresh' : '+Graph'}
                                            </button>
                                        ))}
                                    </span>
                                </label>
                                <input
                                    id="oidc-scope"
                                    type="text"
                                    value={config.scope || 'openid profile email'}
                                    onChange={(e) => update({ scope: e.target.value })}
                                />
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-auth-url">Authorization Endpoint</label>
                                <input
                                    id="oidc-auth-url"
                                    type="url"
                                    placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/oauth2/v2.0/authorize"
                                    value={config.authorizationEndpoint || ''}
                                    onChange={(e) => update({ authorizationEndpoint: e.target.value })}
                                />
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-token-url">Token Endpoint</label>
                                <input
                                    id="oidc-token-url"
                                    type="url"
                                    placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/oauth2/v2.0/token"
                                    value={config.tokenEndpoint || ''}
                                    onChange={(e) => update({ tokenEndpoint: e.target.value })}
                                />
                            </div>
                        </div>
                    </section>

                    <CollapsibleSection
                        title="Advanced OIDC Debugging Parameters"
                        summary="prompt, MFA claims, login_hint, domain_hint, PKCE, JWKS"
                    >
                        <div className="portal-grid-3">
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-prompt">prompt</label>
                                <select
                                    id="oidc-prompt"
                                    value={config.prompt || ''}
                                    onChange={(e) => update({ prompt: e.target.value })}
                                >
                                    <option value="">(Default)</option>
                                    <option value="login">login (force fresh sign-in)</option>
                                    <option value="create">create (jump directly to sign-up)</option>
                                    <option value="select_account">select_account</option>
                                    <option value="consent">consent</option>
                                    <option value="none">none (silent SSO test)</option>
                                </select>
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-login-hint">login_hint</label>
                                <input
                                    id="oidc-login-hint"
                                    type="text"
                                    placeholder="testuser@example.com"
                                    value={config.loginHint || ''}
                                    onChange={(e) => update({ loginHint: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-domain-hint">domain_hint</label>
                                <input
                                    id="oidc-domain-hint"
                                    type="text"
                                    placeholder="e.g. contoso.com or federated IdP domain"
                                    value={config.domainHint || ''}
                                    onChange={(e) => update({ domainHint: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-acr">acr_values</label>
                                <input
                                    id="oidc-acr"
                                    type="text"
                                    placeholder="Optional auth context class"
                                    value={config.acrValues || ''}
                                    onChange={(e) => update({ acrValues: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-max-age">max_age (seconds)</label>
                                <input
                                    id="oidc-max-age"
                                    type="number"
                                    min="0"
                                    placeholder="e.g. 0 or 300"
                                    value={config.maxAge ?? ''}
                                    onChange={(e) => update({ maxAge: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-locales">ui_locales</label>
                                <input
                                    id="oidc-locales"
                                    type="text"
                                    placeholder="e.g. en-US or fr-CA"
                                    value={config.uiLocales || ''}
                                    onChange={(e) => update({ uiLocales: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="portal-grid-2" style={{ marginTop: 12 }}>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="oidc-claims-json">
                                    <span>claims parameter (JSON)</span>
                                    <select
                                        aria-label="Insert MFA claim preset"
                                        style={{ width: 'auto', minHeight: 26, fontSize: 12 }}
                                        value=""
                                        onChange={(e) => {
                                            const preset = MFA_CLAIM_PRESETS[e.target.value];
                                            if (preset) update({ claimsJson: preset.value });
                                        }}
                                    >
                                        <option value="">Insert preset…</option>
                                        {Object.entries(MFA_CLAIM_PRESETS).map(([key, item]) => (
                                            <option key={key} value={key}>{item.label}</option>
                                        ))}
                                    </select>
                                </label>
                                <textarea
                                    id="oidc-claims-json"
                                    placeholder='{"id_token":{"amr":{"essential":true,"values":["mfa"]}}}'
                                    value={config.claimsJson || ''}
                                    onChange={(e) => update({ claimsJson: e.target.value })}
                                />
                            </div>
                            <div className="portal-stack" style={{ gap: 10 }}>
                                <div className="portal-field">
                                    <label className="portal-field-label" htmlFor="oidc-jwks">JWKS URI (for signature verification)</label>
                                    <input
                                        id="oidc-jwks"
                                        type="url"
                                        placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/discovery/v2.0/keys"
                                        value={config.jwksUri || ''}
                                        onChange={(e) => update({ jwksUri: e.target.value })}
                                    />
                                </div>
                                <div className="portal-field">
                                    <label className="portal-field-label" htmlFor="oidc-logout-url">End-Session (Logout) Endpoint</label>
                                    <input
                                        id="oidc-logout-url"
                                        type="url"
                                        placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/oauth2/v2.0/logout"
                                        value={config.endSessionEndpoint || ''}
                                        onChange={(e) => update({ endSessionEndpoint: e.target.value })}
                                    />
                                </div>
                                <div className="portal-field">
                                    <label className="portal-field-label" htmlFor="oidc-extra">Extra query parameters</label>
                                    <input
                                        id="oidc-extra"
                                        type="text"
                                        placeholder="key1=value1&key2=value2"
                                        value={config.extraParams || ''}
                                        onChange={(e) => update({ extraParams: e.target.value })}
                                    />
                                </div>
                                <label className="portal-checkbox-row">
                                    <input
                                        type="checkbox"
                                        checked={config.usePkce !== false}
                                        onChange={(e) => update({ usePkce: e.target.checked })}
                                    />
                                    Include PKCE S256 (recommended for both SPA and confidential clients)
                                </label>
                            </div>
                        </div>
                    </CollapsibleSection>
                </div>
            ) : (
                <div className="portal-stack">
                    <section className="portal-panel" style={{ marginBottom: 0 }}>
                        <div className="portal-panel-header">
                            <h2>SAML 2.0 Configuration</h2>
                            <div className="chip-row">
                                <StatusChip status="brand" showIcon={false}>ACS: {urls.samlAcsUrl}</StatusChip>
                                <CopyButton value={urls.samlAcsUrl} label="Copy ACS" />
                                <StatusChip status="neutral" showIcon={false}>SLO: {urls.samlSloUrl}</StatusChip>
                                <CopyButton value={urls.samlSloUrl} label="Copy SLO" />
                            </div>
                        </div>

                        <div className="portal-grid-2">
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-entity-id">
                                    Identifier (Entity ID)
                                </label>
                                <input
                                    id="saml-entity-id"
                                    type="text"
                                    placeholder={resolveDefaultSamlEntityId({ ...config, samlEntityId: '' })}
                                    value={config.samlEntityId || ''}
                                    onChange={(e) => update({ samlEntityId: e.target.value })}
                                />
                                <span className="portal-field-hint">
                                    Must match the Identifier (Entity ID) on the Entra Enterprise Application and use a verified tenant domain (defaults to {resolveDefaultSamlEntityId({ ...config, samlEntityId: '' })}).
                                </span>
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-binding">AuthnRequest Binding</label>
                                <select
                                    id="saml-binding"
                                    value={config.samlBinding || 'redirect'}
                                    onChange={(e) => update({ samlBinding: e.target.value })}
                                >
                                    <option value="redirect">HTTP-Redirect (Deflate + Base64 query string — standard)</option>
                                    <option value="post">HTTP-POST (Base64 HTML form submission)</option>
                                </select>
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-login-url">IdP SAML Login URL</label>
                                <input
                                    id="saml-login-url"
                                    type="url"
                                    placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/saml2"
                                    value={config.samlLoginUrl || ''}
                                    onChange={(e) => update({ samlLoginUrl: e.target.value })}
                                />
                            </div>

                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-logout-url">IdP SAML Logout URL (SLO)</label>
                                <input
                                    id="saml-logout-url"
                                    type="url"
                                    placeholder="https://<tenant>.ciamlogin.com/<tenant-id>/saml2"
                                    value={config.samlLogoutUrl || ''}
                                    onChange={(e) => update({ samlLogoutUrl: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="portal-notice" style={{ marginTop: 14, marginBottom: 0 }}>
                            <div className="portal-notice-body">
                                <strong>Testing IdP-Initiated SAML or SAML Single Logout?</strong>
                                Configure Reply URL (ACS) to <code className="mono">{urls.samlAcsUrl}</code> and Logout URL to <code className="mono">{urls.samlSloUrl}</code> in Entra (or upload our generated SP Metadata XML from the <a href="#/setup">Setup Guide</a>). Clicking <em>Test this application</em> in Entra will POST directly here and open Sign-in Results automatically.
                            </div>
                        </div>
                    </section>

                    <CollapsibleSection
                        title="Advanced SAML AuthnRequest Parameters"
                        summary="NameIDPolicy, ForceAuthn, IsPassive, AuthnContext, RelayState"
                    >
                        <div className="portal-grid-2">
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-nameid">NameIDPolicy Format</label>
                                <select
                                    id="saml-nameid"
                                    value={config.samlNameIdFormat || ''}
                                    onChange={(e) => update({ samlNameIdFormat: e.target.value })}
                                >
                                    {SAML_NAMEID_FORMATS.map((f) => (
                                        <option key={f.value} value={f.value}>{f.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-authn-ctx">RequestedAuthnContext</label>
                                <select
                                    id="saml-authn-ctx"
                                    value={config.samlAuthnContext || ''}
                                    onChange={(e) => update({ samlAuthnContext: e.target.value })}
                                >
                                    {SAML_AUTHN_CONTEXTS.map((c) => (
                                        <option key={c.value} value={c.value}>{c.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="saml-relay-state">RelayState (optional)</label>
                                <input
                                    id="saml-relay-state"
                                    type="text"
                                    placeholder="e.g. test-run-42"
                                    value={config.samlRelayState || ''}
                                    onChange={(e) => update({ samlRelayState: e.target.value })}
                                />
                            </div>
                            <div className="portal-stack" style={{ gap: 8, alignContent: 'center' }}>
                                <label className="portal-checkbox-row">
                                    <input
                                        type="checkbox"
                                        checked={Boolean(config.samlForceAuthn)}
                                        onChange={(e) => update({ samlForceAuthn: e.target.checked })}
                                    />
                                    ForceAuthn="true" (force fresh authentication)
                                </label>
                                <label className="portal-checkbox-row">
                                    <input
                                        type="checkbox"
                                        checked={Boolean(config.samlIsPassive)}
                                        onChange={(e) => update({ samlIsPassive: e.target.checked })}
                                    />
                                    IsPassive="true" (do not prompt user interactively)
                                </label>
                            </div>
                        </div>
                    </CollapsibleSection>
                </div>
            )}

            {/* Inspect Before Redirect Modal */}
            {preview ? (
                <div className="portal-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="preview-modal-title">
                    <div className="portal-modal">
                        <div className="portal-modal-header">
                            <h2 id="preview-modal-title">Inspect {preview.protocol} Request Before Redirect</h2>
                            <CopyButton
                                value={preview.protocol === 'OIDC' ? preview.req.url : preview.req.xml}
                                label={preview.protocol === 'OIDC' ? 'Copy URL' : 'Copy XML'}
                            />
                        </div>

                        {preview.protocol === 'OIDC' ? (
                            <div className="portal-stack">
                                <div>
                                    <div className="portal-field-label" style={{ marginBottom: 6 }}>Authorization URL</div>
                                    <pre className="code-box">{preview.req.url}</pre>
                                </div>
                                <div className="portal-table-wrap">
                                    <table className="portal-table">
                                        <thead>
                                            <tr><th>Parameter</th><th>Value</th></tr>
                                        </thead>
                                        <tbody>
                                            {Object.entries(preview.req.params).map(([k, v]) => (
                                                <tr key={k}>
                                                    <td className="mono">{k}</td>
                                                    <td className="mono">{v}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        ) : (
                            <div className="portal-stack">
                                <div className="chip-row">
                                    <StatusChip status="brand" showIcon={false}>Binding: HTTP-{preview.req.binding.toUpperCase()}</StatusChip>
                                    <StatusChip status="neutral" showIcon={false}>ID: {preview.req.id}</StatusChip>
                                </div>
                                <div>
                                    <div className="portal-field-label" style={{ marginBottom: 6 }}>Generated SAML AuthnRequest XML</div>
                                    <pre className="code-box">{preview.req.xml}</pre>
                                </div>
                                {preview.req.redirectUrl ? (
                                    <div>
                                        <div className="portal-field-label" style={{ marginBottom: 6 }}>Encoded Redirect URL</div>
                                        <pre className="code-box" style={{ maxHeight: 140 }}>{preview.req.redirectUrl}</pre>
                                    </div>
                                ) : null}
                            </div>
                        )}

                        <div className="portal-modal-footer">
                            <button type="button" className="portal-button secondary" onClick={() => setPreview(null)}>
                                Cancel
                            </button>
                            <button type="button" className="portal-button" onClick={handleConfirmSendPreview}>
                                <FaPlay aria-hidden="true" size={11} />
                                Send to IdP now
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
