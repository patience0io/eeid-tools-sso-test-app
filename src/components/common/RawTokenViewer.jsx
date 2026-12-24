import { CopyButton } from './CopyButton.jsx';

export function RawJwtViewer({ decoded }) {
    if (!decoded) return null;
    const [h, p, s] = decoded.parts || [];
    return (
        <div className="portal-stack">
            <div>
                <div className="portal-panel-header" style={{ marginBottom: 8 }}>
                    <span className="portal-field-label">Encoded JWT (Header · Payload · Signature)</span>
                    <CopyButton value={decoded.raw} label="Copy raw JWT" />
                </div>
                <div className="code-box jwt-raw">
                    <span className="jwt-header">{h}</span>
                    <span className="jwt-dot">.</span>
                    <span className="jwt-payload">{p}</span>
                    {s !== undefined ? (
                        <>
                            <span className="jwt-dot">.</span>
                            <span className="jwt-signature">{s}</span>
                        </>
                    ) : null}
                </div>
            </div>
            <div className="portal-grid-2">
                <div>
                    <div className="portal-panel-header" style={{ marginBottom: 6 }}>
                        <span className="portal-field-label">Decoded Header</span>
                        <CopyButton value={JSON.stringify(decoded.header, null, 2)} />
                    </div>
                    <pre className="code-box">{JSON.stringify(decoded.header, null, 2)}</pre>
                </div>
                <div>
                    <div className="portal-panel-header" style={{ marginBottom: 6 }}>
                        <span className="portal-field-label">Decoded Payload</span>
                        <CopyButton value={JSON.stringify(decoded.payload, null, 2)} />
                    </div>
                    <pre className="code-box">{JSON.stringify(decoded.payload, null, 2)}</pre>
                </div>
            </div>
        </div>
    );
}

export function RawXmlViewer({ xml, title = 'Formatted XML' }) {
    if (!xml) return null;
    return (
        <div>
            <div className="portal-panel-header" style={{ marginBottom: 8 }}>
                <span className="portal-field-label">{title}</span>
                <CopyButton value={xml} label="Copy XML" />
            </div>
            <pre className="code-box">{xml}</pre>
        </div>
    );
}
