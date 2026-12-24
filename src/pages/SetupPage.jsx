import { useMemo, useState } from 'react';
import { FaCheck, FaDownload, FaLock, FaSave } from 'react-icons/fa';
import { getOriginUrls, resolveDefaultSamlEntityId } from '../config/testAppConfig.js';
import { buildEntraEndpoints } from '../services/oidcService.js';
import { buildSpMetadataXml } from '../services/samlService.js';
import { buildEnvSnippet, evaluateReadiness } from '../services/summaryService.js';
import { CopyButton } from '../components/common/CopyButton.jsx';
import { CollapsibleSection } from '../components/common/CollapsibleSection.jsx';
import { StatusChip } from '../components/common/StatusChip.jsx';

export function SetupPage({ config, onSaveQuickConfig }) {
    const urls = getOriginUrls();
    const readiness = evaluateReadiness(config, urls.origin);
    const [regTab, setRegTab] = useState('powershell');
    const [allowWorkforce, setAllowWorkforce] = useState(config.tenantType === 'workforce');
    const [oidcMode, setOidcMode] = useState(config.clientType === 'confidential' ? 'Web' : 'Spa');
    const [envTarget, setEnvTarget] = useState(readiness.isLocalhost ? 'local' : 'production');
    const [savedMsg, setSavedMsg] = useState('');

    const [draft, setDraft] = useState({
        tenantType: config.tenantType || 'ciam',
        tenantName: config.tenantName || '',
        tenantId: config.tenantId || '',
        customDomain: config.customDomain || '',
        clientId: config.clientId || '',
        samlEntityId: config.samlEntityId || '',
    });

    const suggestedEntityId = resolveDefaultSamlEntityId({ ...draft, samlEntityId: '' });
    const effectiveEntityId = resolveDefaultSamlEntityId(draft);
    const hasCustomEntityId = Boolean(draft.samlEntityId?.trim());
    const samlOrigin = urls.origin.replace(/^http:/, 'https:');
    const samlAcsForEntra = `${samlOrigin}/api/sso`;
    const samlSloForEntra = `${samlOrigin}/api/slo`;

    const spMetadata = useMemo(
        () => buildSpMetadataXml({
            entityId: effectiveEntityId,
            acsUrl: samlAcsForEntra,
            sloUrl: samlSloForEntra,
        }),
        [effectiveEntityId, samlAcsForEntra, samlSloForEntra],
    );

    const tenantArg = draft.tenantId?.trim() || '<tenant-id-guid>';
    const workforceFlag = allowWorkforce ? ' -AllowWorkforce' : '';
    const customEntityFlag = hasCustomEntityId ? ` -SamlEntityId "${draft.samlEntityId.trim()}"` : '';
    const bothPreviewCmd = `.\\scripts\\Register-TestAppBoth.ps1 -TenantId ${tenantArg} -BaseUrl "${samlOrigin}"${customEntityFlag}${workforceFlag}`;
    const bothApplyCmd = `${bothPreviewCmd} -GrantConsent -Apply`;

    const oidcRedirectForCmd = oidcMode === 'Web' ? urls.oidcFormPostUri : urls.oidcRedirectUri;
    const oidcApplyCmd = `.\\scripts\\Register-TestAppOidc.ps1 -TenantId ${tenantArg} -ClientType ${oidcMode} -RedirectUri "${oidcRedirectForCmd}"${workforceFlag} -GrantConsent -Apply`;
    const samlEntityFlag = hasCustomEntityId ? ` -EntityId "${draft.samlEntityId.trim()}"` : '';
    const samlApplyCmd = `.\\scripts\\Register-TestAppSaml.ps1 -TenantId ${tenantArg}${samlEntityFlag} -ReplyUrl "${samlAcsForEntra}" -LogoutUrl "${samlSloForEntra}"${workforceFlag} -GrantConsent -Apply`;

    const envSnippet = useMemo(
        () => buildEnvSnippet({ ...draft, samlEntityId: effectiveEntityId.includes('<tenant>') ? '' : effectiveEntityId }, { production: envTarget === 'production' }),
        [draft, effectiveEntityId, envTarget],
    );

    const handleSaveDefaults = (e) => {
        e.preventDefault();
        const computed = buildEntraEndpoints({
            tenantType: draft.tenantType,
            tenantName: draft.tenantName,
            tenantId: draft.tenantId,
            customDomain: draft.customDomain,
        });
        onSaveQuickConfig({
            ...config,
            ...draft,
            samlEntityId: effectiveEntityId.includes('<tenant>') ? '' : effectiveEntityId,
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
        setSavedMsg('Defaults saved to this browser. Go to Home to test 1-click Sign in!');
    };

    const handleDownloadMetadata = () => {
        const blob = new Blob([spMetadata], { type: 'application/samlmetadata+xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'eeid-sso-test-app-sp-metadata.xml';
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">First-Time Setup & Testing Guide</p>
                    <h1>Setup Guide</h1>
                    <p className="portal-muted">
                        Follow these four plain-English steps to connect this Test App to your Entra External ID (or Workforce) tenant so anyone on your team can click <strong>Sign in</strong> and inspect claims safely.
                    </p>
                </div>
            </header>

            {/* STEP 1: Local vs Hosted */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Step 1 · Local vs. Hosted — What Can You Test?</h2>
                    <StatusChip status={readiness.isHttps ? 'success' : 'warning'}>
                        {readiness.isLocalhost ? 'Running locally' : 'Running hosted'}{readiness.isHttps ? '' : ' without HTTPS'}
                    </StatusChip>
                </div>

                <p className="portal-muted" style={{ marginBottom: 12 }}>
                    You are currently viewing this app at <code className="mono">{urls.origin}</code>. You can run it right on your laptop or deploy it to Azure Static Web Apps / Docker—here is what works in each:
                </p>

                <div className="portal-table-wrap">
                    <table className="portal-table">
                        <thead>
                            <tr>
                                <th>What you want to test</th>
                                <th>Local (<code>https://localhost:3000</code>)</th>
                                <th>Hosted (Azure or Docker)</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td><strong>OIDC sign-in</strong> (SPA PKCE & Confidential)</td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                            </tr>
                            <tr>
                                <td><strong>SAML 2.0 sign-in & Single Logout (SLO)</strong></td>
                                <td><StatusChip status="success">Works*</StatusChip></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                            </tr>
                            <tr>
                                <td><strong>Share with QA, teammates & mobile MFA</strong></td>
                                <td><StatusChip status="neutral" showIcon={false}>Your PC only</StatusChip></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                            </tr>
                            <tr>
                                <td><strong>Custom URL Domain & Passkeys</strong></td>
                                <td><StatusChip status="warning">Needs hosts alias</StatusChip></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                            </tr>
                            <tr>
                                <td><strong>Offline Token Decoder & Claim Diff</strong></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                                <td><StatusChip status="success">Works</StatusChip></td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div className="portal-notice" style={{ marginTop: 14, marginBottom: 0 }}>
                    <div className="portal-notice-body">
                        <strong>*Why does SAML work on localhost?</strong>
                        Entra sends the SAML response through <em>your own browser</em> and never connects to your machine. It only requires the address to start with <code className="mono">https://</code>, which is why the local server uses a certificate.
                    </div>
                </div>
            </section>

            {/* STEP 2: Register Twice in Entra */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Step 2 · Register This App Twice in Entra (OIDC + SAML)</h2>
                    <StatusChip status="brand" showIcon={false}>
                        <FaLock aria-hidden="true" size={10} /> Assignment required = Yes by default
                    </StatusChip>
                </div>

                <p className="portal-muted" style={{ marginBottom: 12 }}>
                    Microsoft Entra manages <strong>OIDC apps</strong> and <strong>SAML 2.0 apps</strong> separately. Register two test apps—both pointing back to this same URL—and leave <strong>Assignment required = Yes</strong> so only assigned admins and test accounts can sign in.
                </p>

                <div className="portal-tabs" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={regTab === 'powershell'}
                        className={`portal-tab${regTab === 'powershell' ? ' active' : ''}`}
                        onClick={() => setRegTab('powershell')}
                    >
                        Automated · PowerShell (Recommended)
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={regTab === 'manual'}
                        className={`portal-tab${regTab === 'manual' ? ' active' : ''}`}
                        onClick={() => setRegTab('manual')}
                    >
                        Manual · Entra Admin Center & SP Metadata
                    </button>
                </div>

                {regTab === 'powershell' ? (
                    <div className="portal-stack">
                        <div className="portal-actions">
                            <label className="portal-checkbox-row" style={{ fontSize: 13 }}>
                                <input
                                    type="checkbox"
                                    checked={allowWorkforce}
                                    onChange={(e) => setAllowWorkforce(e.target.checked)}
                                />
                                Target Entra Workforce tenant (<code>-AllowWorkforce</code>)
                            </label>
                        </div>

                        <div className="portal-notice success" style={{ marginBottom: 0 }}>
                            <div className="portal-notice-body">
                                <strong>Option A · Register BOTH OIDC and SAML in one run (Recommended)</strong>
                                <p style={{ margin: '4px 0 8px' }}>
                                    Preview-only by default; pass <code>-Apply</code> to create both locked-down apps, generate the SAML signing cert, and print the settings of each as a profile you can import under <a href="#/tools?tab=builder">Tools → Custom Sign-in Builder</a>. Add <code>-UserFlowName "&lt;flow&gt;"</code> to link an EEID customer user flow.
                                </p>
                                <div className="portal-stack" style={{ gap: 8 }}>
                                    <div>
                                        <div className="portal-panel-header" style={{ marginBottom: 4 }}>
                                            <span className="portal-field-hint">1. Preview (read-only)</span>
                                            <CopyButton value={bothPreviewCmd} />
                                        </div>
                                        <pre className="code-box">{bothPreviewCmd}</pre>
                                    </div>
                                    <div>
                                        <div className="portal-panel-header" style={{ marginBottom: 4 }}>
                                            <span className="portal-field-hint">2. Apply (creates both OIDC + SAML apps with Assignment required = Yes)</span>
                                            <CopyButton value={bothApplyCmd} />
                                        </div>
                                        <pre className="code-box">{bothApplyCmd}</pre>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <CollapsibleSection title="Option B · Register OIDC or SAML individually">
                            <div className="portal-stack">
                                <div className="portal-actions">
                                    <span className="portal-field-label">OIDC Client Type:</span>
                                    <button
                                        type="button"
                                        className={`portal-button small ${oidcMode === 'Spa' ? '' : 'secondary'}`}
                                        onClick={() => setOidcMode('Spa')}
                                    >
                                        Spa (PKCE)
                                    </button>
                                    <button
                                        type="button"
                                        className={`portal-button small ${oidcMode === 'Web' ? '' : 'secondary'}`}
                                        onClick={() => setOidcMode('Web')}
                                    >
                                        Web (Client Secret)
                                    </button>
                                </div>
                                <div>
                                    <div className="portal-panel-header" style={{ marginBottom: 4 }}>
                                        <span className="portal-field-hint">OIDC only (omit -Apply to preview first)</span>
                                        <CopyButton value={oidcApplyCmd} />
                                    </div>
                                    <pre className="code-box">{oidcApplyCmd}</pre>
                                </div>
                                <div>
                                    <div className="portal-panel-header" style={{ marginBottom: 4 }}>
                                        <span className="portal-field-hint">SAML 2.0 only (omit -Apply to preview first)</span>
                                        <CopyButton value={samlApplyCmd} />
                                    </div>
                                    <pre className="code-box">{samlApplyCmd}</pre>
                                </div>
                            </div>
                        </CollapsibleSection>

                        <p className="portal-field-hint" style={{ margin: 0 }}>
                            <strong>Important:</strong> After running <code>-Apply</code>, open each Enterprise Application in Entra (<strong>Users and groups</strong>) and assign your test account(s)—or pass <code>-AllowAllUsers</code> only in a disposable lab tenant.
                        </p>
                    </div>
                ) : (
                    <div className="portal-stack">
                        <div className="portal-table-wrap">
                            <table className="portal-table">
                                <thead>
                                    <tr>
                                        <th>Entra Setting</th>
                                        <th>Value for this instance</th>
                                        <th style={{ width: 90 }}></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr>
                                        <td><strong>OIDC</strong> · Single-page application Redirect URI</td>
                                        <td className="mono">{urls.oidcRedirectUri}</td>
                                        <td><CopyButton value={urls.oidcRedirectUri} /></td>
                                    </tr>
                                    <tr>
                                        <td><strong>OIDC</strong> · Web / <code>form_post</code> Redirect URI</td>
                                        <td className="mono">{urls.oidcFormPostUri}</td>
                                        <td><CopyButton value={urls.oidcFormPostUri} /></td>
                                    </tr>
                                    <tr>
                                        <td><strong>SAML 2.0</strong> · Identifier (Entity ID)</td>
                                        <td className="mono">{effectiveEntityId}</td>
                                        <td><CopyButton value={effectiveEntityId} /></td>
                                    </tr>
                                    <tr>
                                        <td><strong>SAML 2.0</strong> · Reply URL (ACS)</td>
                                        <td className="mono">{samlAcsForEntra}</td>
                                        <td><CopyButton value={samlAcsForEntra} /></td>
                                    </tr>
                                    <tr>
                                        <td><strong>SAML 2.0</strong> · Logout URL (SLO)</td>
                                        <td className="mono">{samlSloForEntra}</td>
                                        <td><CopyButton value={samlSloForEntra} /></td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <div className="portal-actions">
                            <button type="button" className="portal-button secondary small" onClick={handleDownloadMetadata}>
                                <FaDownload aria-hidden="true" size={11} />
                                Download SAML sp-metadata.xml
                            </button>
                            <CopyButton value={spMetadata} label="Copy SP Metadata XML" />
                        </div>
                    </div>
                )}
            </section>

            {/* STEP 3: Connect This Instance */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Step 3 · Save Your Defaults</h2>
                    <StatusChip status={readiness.anyReady ? 'success' : 'neutral'}>
                        {readiness.anyReady ? 'Defaults active' : 'Waiting for IDs'}
                    </StatusChip>
                </div>
                <p className="portal-muted" style={{ marginBottom: 14 }}>
                    Save these non-secret IDs to your browser to enable 1-click <strong>Sign in</strong> on the Home page right now—or copy the generated <code>.env</code> snippet to pre-configure a hosted deployment for your whole team.
                </p>

                {savedMsg ? (
                    <div className="portal-notice success" role="status">
                        <div className="portal-notice-body">
                            <FaCheck aria-hidden="true" style={{ marginRight: 6 }} />
                            {savedMsg} <a href="#/">Go to Home →</a>
                        </div>
                    </div>
                ) : null}

                <form onSubmit={handleSaveDefaults}>
                    <div className="portal-grid-3">
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-type">Tenant type</label>
                            <select
                                id="setup-type"
                                value={draft.tenantType}
                                onChange={(e) => setDraft({ ...draft, tenantType: e.target.value })}
                            >
                                <option value="ciam">Entra External ID (CIAM)</option>
                                <option value="workforce">Entra ID Workforce</option>
                            </select>
                        </div>
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-sub">Tenant subdomain</label>
                            <input
                                id="setup-sub"
                                type="text"
                                placeholder="contoso (before .ciamlogin.com)"
                                value={draft.tenantName}
                                onChange={(e) => setDraft({ ...draft, tenantName: e.target.value })}
                            />
                        </div>
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-tid">Tenant ID (GUID)</label>
                            <input
                                id="setup-tid"
                                type="text"
                                placeholder="00000000-0000-0000-0000-000000000000"
                                value={draft.tenantId}
                                onChange={(e) => setDraft({ ...draft, tenantId: e.target.value })}
                            />
                        </div>
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-oidc-id">OIDC Application (Client) ID</label>
                            <input
                                id="setup-oidc-id"
                                type="text"
                                placeholder="Paste from Step 2 (optional)"
                                value={draft.clientId}
                                onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}
                            />
                        </div>
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-saml-id">SAML Identifier (Entity ID)</label>
                            <input
                                id="setup-saml-id"
                                type="text"
                                placeholder={suggestedEntityId}
                                value={draft.samlEntityId}
                                onChange={(e) => setDraft({ ...draft, samlEntityId: e.target.value })}
                            />
                            <span className="portal-field-hint">
                                Must use a verified domain in your tenant (defaults to <code>{suggestedEntityId}</code>) or <code>api://&lt;tenant-id&gt;/...</code>.
                            </span>
                        </div>
                        <div className="portal-field">
                            <label className="portal-field-label" htmlFor="setup-custom">Custom URL Domain (optional)</label>
                            <input
                                id="setup-custom"
                                type="text"
                                placeholder="login.contoso.com"
                                value={draft.customDomain}
                                onChange={(e) => setDraft({ ...draft, customDomain: e.target.value })}
                            />
                        </div>
                    </div>
                    <div className="portal-actions" style={{ marginTop: 14 }}>
                        <button type="submit" className="portal-button">
                            <FaSave aria-hidden="true" size={12} />
                            Save defaults to this browser
                        </button>
                    </div>
                </form>

                <div style={{ marginTop: 18 }}>
                    <div className="portal-panel-header" style={{ marginBottom: 8 }}>
                        <div className="portal-actions">
                            <span className="portal-field-label">Bake into deployment config:</span>
                            <button
                                type="button"
                                className={`portal-button small ${envTarget === 'local' ? '' : 'secondary'}`}
                                onClick={() => setEnvTarget('local')}
                            >
                                Local (.env)
                            </button>
                            <button
                                type="button"
                                className={`portal-button small ${envTarget === 'production' ? '' : 'secondary'}`}
                                onClick={() => setEnvTarget('production')}
                            >
                                Hosted (.env.production)
                            </button>
                        </div>
                        <CopyButton value={envSnippet} label="Copy snippet" />
                    </div>
                    <pre className="code-box">{envSnippet}</pre>
                </div>
            </section>

            {/* STEP 4: Quick EEID Test Recipes */}
            <section className="portal-panel">
                <div className="portal-panel-header">
                    <h2>Step 4 · Quick EEID Testing Recipes</h2>
                </div>
                <CollapsibleSection title="1. Verify a user flow & custom attributes (extension_*)">
                    <ol style={{ margin: 0, paddingLeft: 20 }}>
                        <li>Link your OIDC or SAML test app to your External ID user flow in Entra (or via <code>-UserFlowName</code>).</li>
                        <li>Add your custom user attributes to the app's Token Configuration (OIDC) or Attributes &amp; Claims (SAML).</li>
                        <li>Return to <a href="#/">Home</a> and click <strong>Sign in</strong>.</li>
                        <li>Confirm your attributes appear under <strong>Custom User Attributes</strong> on the Sign-in Results screen.</li>
                    </ol>
                </CollapsibleSection>
                <CollapsibleSection title="2. Verify Conditional Access MFA is really triggering">
                    <ol style={{ margin: 0, paddingLeft: 20 }}>
                        <li>Sign in from <a href="#/">Home</a> and complete your second factor (SMS, Authenticator, Passkey, or Email OTP).</li>
                        <li>Check the <strong>MFA verified</strong> green chip on Sign-in Results (driven by the <code>amr</code> claim).</li>
                        <li>Want to force an MFA step-up prompt? Open <a href="#/tools?tab=builder">Tools → Custom Sign-in Builder</a>, expand <em>Advanced OIDC Parameters</em>, and pick the <strong>Require MFA</strong> preset.</li>
                    </ol>
                </CollapsibleSection>
                <CollapsibleSection title="3. Verify group claims & check for group overage">
                    <ol style={{ margin: 0, paddingLeft: 20 }}>
                        <li>Enable security group claims on your test app in Entra.</li>
                        <li>Sign in with a test user in a few groups and verify the count under <strong>Groups &amp; Roles</strong>.</li>
                        <li>If the user exceeds Entra's token limit (150 groups in SAML / 200 in JWT), Sign-in Results automatically highlights an amber <strong>Group overage</strong> warning reminding you to query Microsoft Graph instead.</li>
                    </ol>
                </CollapsibleSection>
                <CollapsibleSection title="4. Compare OIDC vs. SAML (or before/after a claim mapping edit)">
                    <ol style={{ margin: 0, paddingLeft: 20 }}>
                        <li>Sign in once (for example, before editing a Claims Mapping Policy or via OIDC).</li>
                        <li>Sign in a second time (after your change, or via SAML).</li>
                        <li>Open <a href="#/tools?tab=diff">Tools → Trace &amp; Claim Diff</a> to see every added, removed, and changed claim side-by-side.</li>
                    </ol>
                </CollapsibleSection>
            </section>
        </div>
    );
}
