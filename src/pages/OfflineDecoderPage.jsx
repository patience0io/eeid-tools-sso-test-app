import { useState } from 'react';
import { FaCheckCircle, FaCode, FaTrash } from 'react-icons/fa';
import { extractAadstsInfo } from '../config/aadstsCatalog.js';
import { decodeJwt, verifyJwtSignature } from '../services/cryptoService.js';
import { parseSamlMessage } from '../services/samlService.js';
import { validateOidcRun, validateSamlRun } from '../services/validatorService.js';
import { ClaimsTable } from '../components/common/ClaimsTable.jsx';
import { CollapsibleSection } from '../components/common/CollapsibleSection.jsx';
import { RawJwtViewer, RawXmlViewer } from '../components/common/RawTokenViewer.jsx';
import { StatusChip } from '../components/common/StatusChip.jsx';

export function OfflineDecoderPage() {
    const [input, setInput] = useState('');
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [manualKey, setManualKey] = useState('');
    const [verifyResult, setVerifyResult] = useState(null);
    const [verifying, setVerifying] = useState(false);

    const handleDecode = async (rawValue = input) => {
        setError('');
        setResult(null);
        setVerifyResult(null);
        const text = rawValue.trim();
        if (!text) return;

        try {
            // 1. Check if it's an Entra error redirect URL (?error=... or #error=...)
            if ((text.startsWith('http://') || text.startsWith('https://')) && !text.includes('SAMLRequest=') && !text.includes('SAMLResponse=')) {
                const url = new URL(text);
                const combined = new URLSearchParams(url.search.slice(1) || url.hash.slice(1));
                if (combined.get('id_token') || combined.get('access_token')) {
                    const tok = combined.get('id_token') || combined.get('access_token');
                    const decoded = decodeJwt(tok);
                    const checks = validateOidcRun({ idToken: decoded });
                    setResult({ kind: 'JWT', decoded, checks });
                    return;
                }
                if (combined.get('error') || combined.get('error_description')) {
                    const errCode = combined.get('error') || 'error';
                    const errDesc = combined.get('error_description') || '';
                    const aadsts = extractAadstsInfo(`${errCode} ${errDesc}`);
                    setResult({
                        kind: 'ERROR',
                        errorCode: errCode,
                        errorDescription: errDesc,
                        aadsts,
                        params: Object.fromEntries(combined.entries()),
                    });
                    return;
                }
            }

            // 2. Check for bare AADSTS text
            if (/^AADSTS\d{5,6}/i.test(text) && !text.includes('.') && !text.startsWith('<')) {
                setResult({
                    kind: 'ERROR',
                    errorCode: 'AADSTS',
                    errorDescription: text,
                    aadsts: extractAadstsInfo(text),
                    params: {},
                });
                return;
            }

            // 3. JWT (3 or 5 dot-separated Base64URL segments)
            const withoutBearer = text.replace(/^Bearer\s+/i, '').trim();
            if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(withoutBearer) || withoutBearer.split('.').length === 5) {
                const decoded = decodeJwt(withoutBearer);
                const checks = decoded.isJwe ? [] : validateOidcRun({ idToken: decoded });
                setResult({ kind: 'JWT', decoded, checks });
                return;
            }

            // 4. SAML (raw XML, Base64 XML, deflated Redirect SAMLRequest/SAMLResponse, or full SAML URL)
            const saml = await parseSamlMessage(text);
            const checks = saml.kind === 'Response' ? validateSamlRun({ parsed: saml }) : [];
            setResult({ kind: 'SAML', saml, checks });
        } catch (err) {
            setError(err.message || 'Unable to recognize or decode this payload.');
        }
    };

    const handleVerify = async () => {
        if (result?.kind !== 'JWT' || !result.decoded?.raw) return;
        setVerifying(true);
        try {
            const res = await verifyJwtSignature(result.decoded.raw, { manualKey });
            setVerifyResult(res);
        } finally {
            setVerifying(false);
        }
    };

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">Runs Only in Your Browser</p>
                    <h1>Offline Token Decoder</h1>
                    <p className="portal-muted">
                        Paste any raw JWT (ID or Access token), SAMLResponse (Base64 or XML), SAMLRequest (Redirect URL or deflated Base64), LogoutRequest, or Entra AADSTS error URL. Everything decodes locally in your browser.
                    </p>
                </div>
            </header>

            <section className="portal-panel">
                <div className="portal-field" style={{ marginBottom: 12 }}>
                    <label className="portal-field-label" htmlFor="offline-paste">
                        Paste token, SAML XML/Base64, or Entra redirect URL
                    </label>
                    <textarea
                        id="offline-paste"
                        style={{ minHeight: 130 }}
                        placeholder="eyJhbGciOiJSUzI1NiIs...  OR  PHNhbWxwOlJlc3BvbnNl...  OR  https://contoso.ciamlogin.com/.../?SAMLRequest=...  OR  AADSTS50011..."
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                    />
                </div>
                <div className="portal-actions">
                    <button type="button" className="portal-button" onClick={() => handleDecode()} disabled={!input.trim()}>
                        <FaCode aria-hidden="true" size={12} />
                        Decode Locally
                    </button>
                    <button
                        type="button"
                        className="portal-button secondary"
                        onClick={() => { setInput(''); setResult(null); setError(''); setVerifyResult(null); }}
                    >
                        <FaTrash aria-hidden="true" size={11} />
                        Clear
                    </button>
                </div>
            </section>

            {error ? (
                <div className="portal-notice danger" role="alert">
                    <div className="portal-notice-body">{error}</div>
                </div>
            ) : null}

            {result?.kind === 'ERROR' ? (
                <section className="portal-panel">
                    <div className="portal-panel-header">
                        <h2>Decoded Entra Error</h2>
                        <StatusChip status="danger">{result.aadsts?.code || result.errorCode}</StatusChip>
                    </div>
                    {result.aadsts ? (
                        <div className="portal-notice danger">
                            <div className="portal-notice-body">
                                <strong>{result.aadsts.code}: {result.aadsts.title}</strong>
                                <p style={{ margin: '4px 0' }}>{result.aadsts.summary}</p>
                                <p style={{ margin: '4px 0' }}><strong>Recommended fix:</strong> {result.aadsts.fix}</p>
                            </div>
                        </div>
                    ) : null}
                    <pre className="code-box">{result.errorDescription}</pre>
                </section>
            ) : null}

            {result?.kind === 'JWT' ? (
                <>
                    {result.decoded.isJwe ? (
                        <div className="portal-notice warning">
                            <div className="portal-notice-body">{result.decoded.error}</div>
                        </div>
                    ) : (
                        <>
                            <CollapsibleSection title="Validation Summary" badge={`${result.checks.length} checks`} defaultOpen>
                                <div className="check-list">
                                    {result.checks.map((chk) => (
                                        <div className="check-row" key={chk.id}>
                                            <div className="check-row-main">
                                                <div className="check-row-title">{chk.title}</div>
                                                <div className="check-row-detail">{chk.detail}</div>
                                            </div>
                                            <StatusChip status={chk.status}>{chk.status}</StatusChip>
                                        </div>
                                    ))}
                                </div>
                            </CollapsibleSection>

                            <CollapsibleSection title="Decoded Claims" badge={`${result.decoded.claims.length} claims`} defaultOpen>
                                <ClaimsTable claims={result.decoded.claims} />
                            </CollapsibleSection>

                            <CollapsibleSection
                                title="Signature Verification (JWKS / PEM / JWK)"
                                badge={verifyResult ? (verifyResult.verified ? 'Verified' : 'Failed') : 'Optional'}
                                badgeStatus={verifyResult?.status || 'neutral'}
                            >
                                <div className="portal-stack">
                                    <div className="portal-field">
                                        <label className="portal-field-label" htmlFor="offline-manual-key">
                                            Optional PEM public key, JWK, or JWKS JSON (leave blank to auto-discover from iss)
                                        </label>
                                        <textarea
                                            id="offline-manual-key"
                                            value={manualKey}
                                            onChange={(e) => setManualKey(e.target.value)}
                                            placeholder="-----BEGIN PUBLIC KEY----- or JWKS JSON…"
                                        />
                                    </div>
                                    <div className="portal-actions">
                                        <button type="button" className="portal-button" onClick={handleVerify} disabled={verifying}>
                                            <FaCheckCircle aria-hidden="true" size={12} />
                                            {verifying ? 'Verifying…' : 'Verify Signature'}
                                        </button>
                                    </div>
                                    {verifyResult ? (
                                        <div className={`portal-notice ${verifyResult.status}`} style={{ marginBottom: 0 }}>
                                            <div className="portal-notice-body">{verifyResult.message}</div>
                                        </div>
                                    ) : null}
                                </div>
                            </CollapsibleSection>
                        </>
                    )}
                    <CollapsibleSection title="Raw JWT & JSON" badge={result.decoded.header?.alg || 'JWT'} defaultOpen>
                        <RawJwtViewer decoded={result.decoded} />
                    </CollapsibleSection>
                </>
            ) : null}

            {result?.kind === 'SAML' ? (
                <>
                    <section className="portal-panel">
                        <div className="portal-panel-header">
                            <h2>Decoded SAML {result.saml.kind}</h2>
                            <StatusChip status="brand" showIcon={false}>SAML 2.0 · {result.saml.kind}</StatusChip>
                        </div>
                        <div className="summary-kv">
                            <div className="summary-kv-item">
                                <div className="summary-kv-label">ID</div>
                                <div className="summary-kv-value mono">{result.saml.id || '—'}</div>
                            </div>
                            <div className="summary-kv-item">
                                <div className="summary-kv-label">Issuer</div>
                                <div className="summary-kv-value mono">{result.saml.issuer || '—'}</div>
                            </div>
                            <div className="summary-kv-item">
                                <div className="summary-kv-label">Destination</div>
                                <div className="summary-kv-value mono">{result.saml.destination || '—'}</div>
                            </div>
                            <div className="summary-kv-item">
                                <div className="summary-kv-label">NameID / ACS</div>
                                <div className="summary-kv-value mono">{result.saml.nameId || result.saml.acsUrl || '—'}</div>
                            </div>
                        </div>
                    </section>

                    {result.saml.claims?.length > 0 ? (
                        <CollapsibleSection title="SAML Attributes" badge={`${result.saml.claims.length} attributes`} defaultOpen>
                            <ClaimsTable claims={result.saml.claims} />
                        </CollapsibleSection>
                    ) : null}

                    {result.saml.certificates?.length > 0 ? (
                        <CollapsibleSection title="Embedded X.509 Certificate" badge={`${result.saml.certificates.length} cert, signature not verified`}>
                            <div className="summary-kv">
                                <div className="summary-kv-item">
                                    <div className="summary-kv-label">Subject</div>
                                    <div className="summary-kv-value mono">{result.saml.certificates[0].subject}</div>
                                </div>
                                <div className="summary-kv-item">
                                    <div className="summary-kv-label">SHA-1 Thumbprint</div>
                                    <div className="summary-kv-value mono">{result.saml.certificates[0].thumbprintSha1}</div>
                                </div>
                                <div className="summary-kv-item">
                                    <div className="summary-kv-label">Validity</div>
                                    <div className="summary-kv-value mono">
                                        {result.saml.certificates[0].notBefore} → {result.saml.certificates[0].notAfter}
                                    </div>
                                </div>
                            </div>
                        </CollapsibleSection>
                    ) : null}

                    <CollapsibleSection title="Formatted SAML XML" badge="XML" defaultOpen>
                        <RawXmlViewer xml={result.saml.prettyXml} title={`SAML ${result.saml.kind} XML`} />
                    </CollapsibleSection>
                </>
            ) : null}
        </div>
    );
}
