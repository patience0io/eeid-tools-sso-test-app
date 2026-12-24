/**
 * Loads the certificate for the local server, which always uses HTTPS because Entra requires it for SAML.
 */
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HOW_TO_CREATE = [
    'Create and trust one, then start again:',
    '  Windows:      .\\scripts\\New-LocalTestAppCert.ps1 -TrustCertificate',
    '  macOS, Linux: mkcert -install && mkcert -cert-file testapp-cert.pem -key-file testapp-key.pem localhost',
].join('\n');

export function loadLocalCertificate(certPath, keyPath, now = Date.now()) {
    const missing = [certPath, keyPath].filter((file) => !fs.existsSync(file)).map((file) => path.basename(file));
    if (missing.length) {
        throw new Error(`The local server needs an HTTPS certificate. Not found: ${missing.join(', ')}.\n${HOW_TO_CREATE}`);
    }
    const cert = fs.readFileSync(certPath);
    const { validTo } = new X509Certificate(cert);
    if (Date.parse(validTo) <= now) {
        throw new Error(`The local HTTPS certificate expired on ${validTo}.\n${HOW_TO_CREATE}`);
    }
    return { cert, key: fs.readFileSync(keyPath) };
}
