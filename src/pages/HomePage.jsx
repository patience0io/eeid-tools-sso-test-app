import { useState } from 'react';
import {
    FaArrowRight,
    FaBookOpen,
    FaKey,
    FaShieldAlt,
    FaSignInAlt,
    FaWrench,
} from 'react-icons/fa';
import { evaluateReadiness } from '../services/summaryService.js';
import { buildEntraEndpoints } from '../services/oidcService.js';
import { getOriginUrls, resolveDefaultSamlEntityId } from '../config/testAppConfig.js';
import { StatusChip } from '../components/common/StatusChip.jsx';

export function HomePage({
    config,
    activeRun,
    onQuickSignIn,
    onSaveQuickConfig,
    launchError,
}) {
    const urls = getOriginUrls();
    const readiness = evaluateReadiness(config, urls.origin);
    const [showQuickConnect, setShowQuickConnect] = useState(false);
    const [draft, setDraft] = useState({
        tenantType: config.tenantType || 'ciam',
        tenantName: config.tenantName || '',
        tenantId: config.tenantId || '',
        customDomain: config.customDomain || '',
        clientId: config.clientId || '',
        samlEntityId: config.samlEntityId || '',
    });
    const [savedBanner, setSavedBanner] = useState('');
    const suggestedEntityId = resolveDefaultSamlEntityId({ ...draft, samlEntityId: '' });

    const handleQuickSave = (e) => {
        e.preventDefault();
        const computed = buildEntraEndpoints({
            tenantType: draft.tenantType,
            tenantName: draft.tenantName,
            tenantId: draft.tenantId,
            customDomain: draft.customDomain,
        });
        const resolvedEntity = resolveDefaultSamlEntityId(draft);
        onSaveQuickConfig({
            ...config,
            ...draft,
            samlEntityId: resolvedEntity.includes('<tenant>') ? '' : resolvedEntity,
            discoveryUrl: computed.discoveryUrl,
            authorizationEndpoint: computed.authorizationEndpoint,
            tokenEndpoint: computed.tokenEndpoint,
            jwksUri: computed.jwksUri,
            endSessionEndpoint: computed.endSessionEndpoint,
            userinfoEndpoint: computed.userinfoEndpoint,
            samlLoginUrl: computed.samlLoginUrl,
            samlLogoutUrl: computed.samlLogoutUrl,
            samlMetadataUrl: computed.samlMetadataUrl,
        });
        setSavedBanner('Saved! Your Sign in buttons above are ready to use.');
        setShowQuickConnect(false);
    };

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">Microsoft Entra External ID · SSO Testing</p>
                    <h1>Test your sign-in, safely in one place</h1>
                    <p className="portal-muted">
                        Sign in to see who Entra authenticated and which claims came across—without pasting tokens into third-party websites or switching browsers.
                    </p>
                </div>
            </header>

            {/* Readiness status bar */}
            <section className="portal-panel home-status-bar">
                <div className="home-status-left">
                    <strong>Current Tenant:</strong>
                    <span className="mono">{readiness.tenantDisplay}</span>
                </div>
                <div className="chip-row">
                    <StatusChip status={readiness.oidcReady ? 'success' : 'neutral'}>
                        OIDC: {readiness.oidcReady ? 'Ready' : 'Not set up'}
                    </StatusChip>
                    <StatusChip
                        status={
                            readiness.samlReady
                                ? (!readiness.isHttps ? 'warning' : 'success')
                                : 'neutral'
                        }
                    >
                        SAML: {readiness.samlReady ? (!readiness.isHttps ? 'Needs HTTPS' : 'Ready') : 'Not set up'}
                    </StatusChip>
                    <StatusChip status="brand" showIcon={false}>
                        {readiness.isLocalhost ? 'Local' : 'Hosted'}
                    </StatusChip>
                </div>
            </section>

            {launchError ? (
                <div className="portal-notice danger" role="alert">
                    <div className="portal-notice-body">{launchError}</div>
                </div>
            ) : null}

            {savedBanner ? (
                <div className="portal-notice success" role="status">
                    <div className="portal-notice-body">{savedBanner}</div>
                </div>
            ) : null}

            {/* Three Big Friendly Cards */}
            <div className="home-cards">
                {/* Card 1: Sign in */}
                <article className="portal-panel home-card home-card-primary">
                    <div className="home-card-icon brand">
                        <FaSignInAlt aria-hidden="true" size={20} />
                    </div>
                    <h2>Sign in</h2>
                    <p className="portal-muted">
                        Start a one-click test sign-in using your saved tenant defaults and view a plain-English summary of who signed in, MFA status, custom attributes, and groups.
                    </p>

                    <div className="home-card-actions">
                        {readiness.anyReady ? (
                            <div className="portal-stack" style={{ gap: 8, width: '100%' }}>
                                <button
                                    type="button"
                                    className="portal-button"
                                    style={{ width: '100%' }}
                                    disabled={!readiness.oidcReady}
                                    onClick={() => onQuickSignIn('OIDC')}
                                >
                                    <FaKey aria-hidden="true" size={13} />
                                    {readiness.oidcReady ? 'Sign in with OIDC' : 'OIDC not configured yet'}
                                </button>
                                <button
                                    type="button"
                                    className={`portal-button ${readiness.oidcReady ? 'secondary' : ''}`}
                                    style={{ width: '100%' }}
                                    disabled={!readiness.samlReady}
                                    onClick={() => onQuickSignIn('SAML')}
                                >
                                    <FaShieldAlt aria-hidden="true" size={13} />
                                    {readiness.samlReady ? 'Sign in with SAML 2.0' : 'SAML not configured yet'}
                                </button>
                                {readiness.samlReady && !readiness.isHttps ? (
                                    <span className="portal-field-hint">
                                        This page is open over HTTP, and Entra accepts only HTTPS addresses for SAML. Open the app over HTTPS to test SAML.
                                    </span>
                                ) : null}
                                <div className="home-card-sublinks">
                                    <button
                                        type="button"
                                        className="portal-button subtle small"
                                        onClick={() => setShowQuickConnect((prev) => !prev)}
                                    >
                                        Edit defaults
                                    </button>
                                    {activeRun ? (
                                        <a href="#/results" className="portal-link" style={{ fontSize: 12 }}>
                                            View latest results <FaArrowRight aria-hidden="true" size={10} />
                                        </a>
                                    ) : null}
                                </div>
                            </div>
                        ) : (
                            <div className="portal-stack" style={{ gap: 8, width: '100%' }}>
                                <a href="#/setup" className="portal-button" style={{ width: '100%' }}>
                                    Set up your tenant first
                                    <FaArrowRight aria-hidden="true" size={12} />
                                </a>
                                <button
                                    type="button"
                                    className="portal-button secondary"
                                    style={{ width: '100%' }}
                                    onClick={() => setShowQuickConnect((prev) => !prev)}
                                >
                                    I already have my IDs — connect now
                                </button>
                            </div>
                        )}
                    </div>
                </article>

                {/* Card 2: Open Tools */}
                <article className="portal-panel home-card">
                    <div className="home-card-icon">
                        <FaWrench aria-hidden="true" size={20} />
                    </div>
                    <h2>Open Tools</h2>
                    <p className="portal-muted">
                        Need more control? Customize OIDC or SAML request parameters, paste a raw JWT or SAML response to decode offline, or compare claims side-by-side across runs.
                    </p>
                    <div className="home-card-actions">
                        <a href="#/tools" className="portal-button secondary" style={{ width: '100%' }}>
                            Open Tools
                            <FaArrowRight aria-hidden="true" size={12} />
                        </a>
                        <div className="home-card-sublinks">
                            <a href="#/tools?tab=decoder">Offline Token Decoder</a>
                            <span>·</span>
                            <a href="#/tools?tab=builder">Custom Sign-in Builder</a>
                            <span>·</span>
                            <a href="#/tools?tab=diff">Trace &amp; Claim Diff</a>
                        </div>
                    </div>
                </article>

                {/* Card 3: Setup Guide */}
                <article className="portal-panel home-card">
                    <div className="home-card-icon">
                        <FaBookOpen aria-hidden="true" size={20} />
                    </div>
                    <h2>Setup Guide</h2>
                    <p className="portal-muted">
                        Step-by-step walkthrough: see what works locally vs. hosted in Azure, register locked-down OIDC & SAML apps in Entra, and follow simple EEID test checklists.
                    </p>
                    <div className="home-card-actions">
                        <a href="#/setup" className="portal-button secondary" style={{ width: '100%' }}>
                            Open Setup Guide
                            <FaArrowRight aria-hidden="true" size={12} />
                        </a>
                        <div className="home-card-sublinks">
                            <span>Local vs. Hosted</span>
                            <span>·</span>
                            <span>PowerShell Scripts</span>
                            <span>·</span>
                            <span>Test Recipes</span>
                        </div>
                    </div>
                </article>
            </div>

            {/* Optional inline Quick Connect drawer */}
            {showQuickConnect ? (
                <section className="portal-panel" style={{ marginTop: 16 }}>
                    <div className="portal-panel-header">
                        <h2>Quick Connect — Save Tenant Defaults to This Browser</h2>
                        <button
                            type="button"
                            className="portal-button subtle small"
                            onClick={() => setShowQuickConnect(false)}
                        >
                            Close
                        </button>
                    </div>
                    <p className="portal-muted" style={{ marginBottom: 14 }}>
                        Enter your non-secret tenant details and Client ID / Entity ID below. These stay in your browser (or export a <code>.env</code> snippet from the <a href="#/setup">Setup Guide</a> to share defaults with your team).
                    </p>
                    <form onSubmit={handleQuickSave}>
                        <div className="portal-grid-3">
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-type">Tenant type</label>
                                <select
                                    id="qc-type"
                                    value={draft.tenantType}
                                    onChange={(e) => setDraft({ ...draft, tenantType: e.target.value })}
                                >
                                    <option value="ciam">Entra External ID (CIAM)</option>
                                    <option value="workforce">Entra ID Workforce</option>
                                </select>
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-sub">Tenant subdomain</label>
                                <input
                                    id="qc-sub"
                                    type="text"
                                    placeholder="contoso (before .ciamlogin.com)"
                                    value={draft.tenantName}
                                    onChange={(e) => setDraft({ ...draft, tenantName: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-tid">Tenant ID (GUID)</label>
                                <input
                                    id="qc-tid"
                                    type="text"
                                    placeholder="00000000-0000-0000-0000-000000000000"
                                    value={draft.tenantId}
                                    onChange={(e) => setDraft({ ...draft, tenantId: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-oidc">OIDC Client ID (optional)</label>
                                <input
                                    id="qc-oidc"
                                    type="text"
                                    placeholder="Enables Sign in with OIDC"
                                    value={draft.clientId}
                                    onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-saml">SAML Entity ID (optional)</label>
                                <input
                                    id="qc-saml"
                                    type="text"
                                    placeholder={suggestedEntityId}
                                    value={draft.samlEntityId}
                                    onChange={(e) => setDraft({ ...draft, samlEntityId: e.target.value })}
                                />
                            </div>
                            <div className="portal-field">
                                <label className="portal-field-label" htmlFor="qc-custom">Custom domain (optional)</label>
                                <input
                                    id="qc-custom"
                                    type="text"
                                    placeholder="login.contoso.com"
                                    value={draft.customDomain}
                                    onChange={(e) => setDraft({ ...draft, customDomain: e.target.value })}
                                />
                            </div>
                        </div>
                        <div className="portal-actions" style={{ marginTop: 14 }}>
                            <button type="submit" className="portal-button">
                                Save defaults
                            </button>
                            <a href="#/setup" className="portal-button secondary">
                                Need help finding these IDs? Open Setup Guide
                            </a>
                        </div>
                    </form>
                </section>
            ) : null}
        </div>
    );
}
