import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-signed EC certificate for CN=test.example, valid until 2126. Its private key was discarded.
export const TEST_CERT = 'MIIBZDCCAQqgAwIBAgIUC5JTSNX+LqZhkJUf0Fjpygk3uPwwCgYIKoZIzj0EAwIwFzEVMBMGA1UEAwwMdGVzdC5leGFtcGxlMCAXDTI2MTIyNDA4MTIxNFoYDzIxMjYxMTMwMDgxMjE0WjAXMRUwEwYDVQQDDAx0ZXN0LmV4YW1wbGUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR2WZG8E+oIMV3vGQ45AIj9/G5ypLpNxVMwn+dCzfrhc7ujy2SiPxGIAJbzrz0rXH9VQbVB2obzpo1ph/tNU9avozIwMDAdBgNVHQ4EFgQUDDyHPtKy1QBb4UAxHdTqggY0fzswDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiBK53tMt4NI028AOOTakctb5tUOCPRjquP1dfpzbWXbdgIhAP3C/hVLfOSAww+UCQTEFD837CjQqjNcqx2gXbCwOrCk';
export const TEST_CERT_PEM = `-----BEGIN CERTIFICATE-----\n${TEST_CERT}\n-----END CERTIFICATE-----\n`;

/** Paths for a certificate and key in a temporary folder, which is removed after the test. */
export function temporaryCertificate(t, { write = true } = {}) {
    const folder = mkdtempSync(join(tmpdir(), 'testapp-cert-'));
    t.after(() => rmSync(folder, { recursive: true }));
    const files = { cert: join(folder, 'cert.pem'), key: join(folder, 'key.pem') };
    if (write) {
        writeFileSync(files.cert, TEST_CERT_PEM);
        writeFileSync(files.key, 'test key');
    }
    return files;
}
