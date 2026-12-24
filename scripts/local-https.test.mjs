import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import viteConfig from '../vite.config.js';
import { loadLocalCertificate } from './local-https.js';
import { TEST_CERT_PEM, temporaryCertificate } from './test-certificate.mjs';

test('the local server uses HTTPS or does not start', (t) => {
    const { cert, key } = temporaryCertificate(t, { write: false });
    const before = { ...process.env };
    t.after(() => { process.env = before; });
    Object.assign(process.env, { VITE_SSL_CERT: cert, VITE_SSL_KEY: key });
    const start = () => viteConfig({ command: 'serve', mode: 'https-test' }).server;

    assert.throws(start, /Not found: cert\.pem, key\.pem\.[^]*New-LocalTestAppCert\.ps1 -TrustCertificate/);
    writeFileSync(cert, TEST_CERT_PEM);
    assert.throws(start, /Not found: key\.pem\./);
    writeFileSync(key, 'test key');
    assert.equal(String(start().https.cert), TEST_CERT_PEM);
    assert.equal(String(start().https.key), 'test key');

    assert.throws(() => loadLocalCertificate(cert, key, Date.parse('2130-01-01')), /expired on .*2126/);
});

test('a production build needs no local certificate', () => {
    assert.equal(viteConfig({ command: 'build', mode: 'https-test' }).server.https, undefined);
});
