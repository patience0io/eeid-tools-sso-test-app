import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import {
    buildHandoffResponse,
    safeJsonForHtml,
    validatePostContentType,
} from '../api/src/lib/handoff.js';
import {
    handleConfidentialTokenExchange,
    parseAllowedTokenHosts,
    rejectForeignTokenRequest,
    validateTokenEndpoint,
} from '../api/src/lib/oidcTokenProxy.js';
import { temporaryCertificate } from './test-certificate.mjs';
import { loadEnv } from 'vite';
import viteConfig from '../vite.config.js';
import { browserEnv, buildEnv, localEnv, resolveHeaders } from './production-config.js';
import { loadSavedProfiles, saveProfile, stripSecrets } from '../src/services/storageService.js';
import { createStandaloneServer } from '../server/standalone.js';

test('stateless /api/sso and /api/slo handoff neutralizes XSS and sets strict no-store + nonce CSP headers', () => {
    const xssPayload = '</script><img src=x onerror=alert(1)>';
    const escaped = safeJsonForHtml({ RelayState: xssPayload });
    assert.ok(!escaped.includes('</script>'));
    assert.ok(escaped.includes('\\u003c/script\\u003e'));

    const res = buildHandoffResponse({
        endpoint: 'sso',
        method: 'POST',
        params: new URLSearchParams({ SAMLResponse: 'PHNhbWw+PC9zYW1sPg==', RelayState: xssPayload, unexpected: 'drop-me' }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers['Cache-Control'], /no-store/);
    assert.equal(res.headers['X-Frame-Options'], 'DENY');
    assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
    assert.match(res.headers['Content-Security-Policy'], /script-src 'nonce-[A-Za-z0-9+/=]+'/);
    assert.ok(!res.body.includes('drop-me'));
    assert.ok(!res.body.includes('<img src=x'));

    const empty = buildHandoffResponse({ endpoint: 'sso', method: 'POST', params: new URLSearchParams({ foo: 'bar' }) });
    assert.equal(empty.status, 400);

    const slo = buildHandoffResponse({
        endpoint: 'slo',
        method: 'GET',
        params: new URLSearchParams({ SAMLResponse: 'abc', RelayState: 'slo-1' }),
    });
    assert.equal(slo.status, 200);
    assert.ok(slo.body.includes('sloHandoff='));

    assert.equal(validatePostContentType('application/x-www-form-urlencoded; charset=utf-8'), true);
    assert.equal(validatePostContentType('application/json'), false);
});

test('confidential OIDC token proxy enforces SSRF allowlist and forwards clean requests', async () => {
    const allowed = parseAllowedTokenHosts({ ALLOWED_TOKEN_HOSTS: 'login.contoso.com' });
    assert.equal(validateTokenEndpoint('https://contoso.ciamlogin.com/tid/oauth2/v2.0/token', allowed), 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/token');
    assert.equal(validateTokenEndpoint('https://login.microsoftonline.com/tid/oauth2/v2.0/token', allowed), 'https://login.microsoftonline.com/tid/oauth2/v2.0/token');
    assert.equal(validateTokenEndpoint('https://login.contoso.com/tid/oauth2/v2.0/token', allowed), 'https://login.contoso.com/tid/oauth2/v2.0/token');

    for (const blocked of [
        'http://contoso.ciamlogin.com/tid/oauth2/v2.0/token',
        'https://localhost/token',
        'https://127.0.0.1/token',
        'https://169.254.169.254/metadata/instance',
        'https://10.0.0.5/token',
        'https://[::1]/token',
        'https://evil.example.org/token',
        'https://a.contoso.ciamlogin.com/token',
        'https://contoso.ciamlogin.com/tid/oauth2/v2.0/authorize',
        'https://contoso.ciamlogin.com/token/saml2',
        'https://contoso.ciamlogin.com/',
    ]) {
        assert.throws(() => validateTokenEndpoint(blocked, allowed));
    }

    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ id_token: 'a.b.c', access_token: 'd.e.f' }), { status: 200 });
    };

    const okRes = await handleConfidentialTokenExchange({
        tokenEndpoint: 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/token',
        grant_type: 'authorization_code',
        client_id: 'cid-1',
        client_secret: 'secret1',
        code: 'code-1',
        redirect_uri: 'http://localhost:3000/api/sso',
    }, {}, mockFetch);

    assert.equal(okRes.status, 200);
    assert.match(okRes.headers['Cache-Control'], /no-store/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.headers.Cookie, undefined);
    assert.ok(calls[0].init.body.includes('client_secret=secret1'));

    // Reject disallowed grant_type
    const badGrant = await handleConfidentialTokenExchange({
        tokenEndpoint: 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/token',
        grant_type: 'client_credentials',
        client_id: 'cid-1',
        client_secret: 's',
    }, {}, mockFetch);
    assert.equal(badGrant.status, 400);
});

test('production builds never read lab .env and enforce strict SWA CSP headers', () => {
    const folder = mkdtempSync(join(tmpdir(), 'testapp-env-'));
    try {
        writeFileSync(join(folder, '.env'), 'VITE_DEFAULT_TENANT_NAME=labonly\nVITE_HOST=localhost\n');
        writeFileSync(join(folder, '.env.production'), 'VITE_DEFAULT_TENANT_NAME=prodtenant\nVITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com\n');
        const prod = buildEnv('production', folder, {});
        assert.equal(prod.VITE_DEFAULT_TENANT_NAME, 'prodtenant');
        assert.equal(prod.VITE_HOST, undefined);
        assert.equal(localEnv(folder, {}).VITE_DEFAULT_TENANT_NAME, loadEnv('development', folder, 'VITE_').VITE_DEFAULT_TENANT_NAME);
        assert.notEqual(localEnv(folder, {}).VITE_DEFAULT_TENANT_NAME, 'prodtenant');
        // Deploy-TestAppToAzure.ps1 passes a space to clear the saved ranges for one build.
        const open = resolveHeaders(readFileSync('public/staticwebapp.config.json', 'utf8'), { VITE_ALLOWED_IP_RANGES: ' ' });
        assert.equal(JSON.parse(open).networking, undefined);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }

    assert.equal(browserEnv({ VITE_HOST: 'localhost', SECRET_KEY: 'hidden' }).SECRET_KEY, undefined);

    const raw = readFileSync(new URL('../public/staticwebapp.config.json', import.meta.url), 'utf8');
    const resolved = resolveHeaders(raw, { VITE_DEFAULT_CUSTOM_DOMAIN: 'login.contoso.com' });
    assert.ok(resolved.includes('https://login.contoso.com'));
    assert.ok(!resolved.includes('__CONNECT_ORIGINS__'));
    assert.throws(() => resolveHeaders(raw, { VITE_ALLOWED_CONNECT_ORIGINS: '*' }));
    assert.throws(() => resolveHeaders(raw, { VITE_ALLOWED_CONNECT_ORIGINS: 'http://insecure.example' }));
    const with404 = JSON.stringify({ ...JSON.parse(raw), responseOverrides: { 404: { rewrite: '/index.html' } } });
    assert.throws(() => resolveHeaders(with404, {}), /404/);

    // Optional SWA Standard IP allowlist: omitted when empty, normalized & validated when set
    assert.equal(JSON.parse(resolved).networking, undefined);
    const withIps = JSON.parse(resolveHeaders(raw, {
        VITE_ALLOWED_IP_RANGES: '203.0.113.42, 198.51.100.0/24 AzureFrontDoor.Backend',
    }));
    assert.deepEqual(withIps.networking.allowedIpRanges, [
        '203.0.113.42/32',
        '198.51.100.0/24',
        'AzureFrontDoor.Backend',
    ]);
    assert.throws(() => resolveHeaders(raw, { VITE_ALLOWED_IP_RANGES: '203.0.113.1/99' }));
    assert.throws(() => resolveHeaders(raw, { VITE_ALLOWED_IP_RANGES: 'not valid!!' }));
    const tooMany = Array.from({ length: 26 }, (_, i) => `198.51.100.${i}/32`).join(',');
    assert.throws(() => resolveHeaders(raw, { VITE_ALLOWED_IP_RANGES: tooMany }), /25/);
});

test('stripSecrets removes confidential secrets and tokens from saved profiles', () => {
    const cleaned = stripSecrets({
        name: 'My Profile',
        clientId: 'cid',
        clientSecret: 'never-save',
        refreshToken: 'never-save',
    });
    assert.equal(cleaned.clientId, 'cid');
    assert.equal('clientSecret' in cleaned, false);
    assert.equal('refreshToken' in cleaned, false);
});

test('standalone server serves static files with security headers and handles /api/sso, /api/slo, and /api/oidc/token', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'testapp-dist-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>OK</body></html>');
    const server = createStandaloneServer({ distDir: dir, env: {} });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');

    const missing = await fetch(`${base}/does-not-exist.js`);
    assert.equal(missing.status, 404);

    const sso = await fetch(`${base}/api/sso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'SAMLResponse=PHNhbWw+PC9zYW1sPg==&RelayState=rs1',
    });
    assert.equal(sso.status, 200);
    assert.match(await sso.text(), /handoff-payload/);

    const slo = await fetch(`${base}/api/slo?SAMLResponse=abc`);
    assert.equal(slo.status, 200);
    assert.match(await slo.text(), /sloHandoff=/);

    const ssrf = await fetch(`${base}/api/oidc/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            tokenEndpoint: 'https://169.254.169.254/latest/meta-data',
            grant_type: 'authorization_code',
            client_id: 'c',
            client_secret: 's',
            code: 'x',
            redirect_uri: 'http://localhost:3000/',
        }),
    });
    assert.equal(ssrf.status, 403);
});

test('browser bundle contains only the settings the page needs, never the IP allowlist', (t) => {
    const { cert, key } = temporaryCertificate(t);
    const settings = {
        VITE_SSL_CERT: cert,
        VITE_SSL_KEY: key,
        VITE_DEFAULT_TENANT_NAME: 'bundle-tenant',
        VITE_DEFAULT_TENANT_TYPE: 'workforce',
        VITE_ALLOWED_IP_RANGES: '203.0.113.77/32',
        VITE_ALLOWED_CONNECT_ORIGINS: 'https://connect.example',
        VITE_ALLOWED_FORM_ORIGINS: 'https://form.example',
    };
    const before = { ...process.env };
    t.after(() => { process.env = before; });
    Object.assign(process.env, settings);

    // `serve` reads the same settings through a different path, so check both.
    for (const command of ['build', 'serve']) {
        const { define } = viteConfig({ command, mode: 'bundle-regression' });
        const bundled = JSON.stringify(define);
        assert.ok(bundled.includes('bundle-tenant'), command);
        assert.ok(bundled.includes('workforce'), command);
        assert.ok(!bundled.includes('203.0.113.77'), command);
        assert.ok(!bundled.includes('.example'), command);
    }
});

test('standalone server answers malformed request paths and keeps running', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'testapp-dist-'));
    writeFileSync(join(dir, 'index.html'), 'OK');
    const server = createStandaloneServer({ distDir: dir, env: {} });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    });

    // fetch() normalizes the path, so send it exactly as written.
    const statusOf = (path) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject);
    });
    for (const path of ['//', '//[', 'http://', '/%']) {
        assert.equal(await statusOf(path), 400, path);
    }
    assert.equal(await statusOf('/'), 200);
});

test('token proxy accepts only same-origin JSON requests', async (t) => {
    const check = (headers) => rejectForeignTokenRequest((name) => headers[name])?.status;
    const json = { 'content-type': 'application/json; charset=utf-8' };
    assert.equal(check(json), undefined);
    assert.equal(check({ ...json, 'sec-fetch-site': 'same-origin' }), undefined);
    for (const site of ['cross-site', 'same-site', 'none']) assert.equal(check({ ...json, 'sec-fetch-site': site }), 403);
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json']) {
        assert.equal(check({ 'content-type': type }), 415);
    }

    // The check must be wired into the server, not only exported.
    const server = createStandaloneServer({ distDir: tmpdir(), env: {} });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const post = await fetch(`http://127.0.0.1:${server.address().port}/api/oidc/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '{}',
    });
    assert.equal(post.status, 415);
});

test('token proxy gives up on an unresponsive token endpoint', async (t) => {
    // The proxy's timer does not keep Node running on its own.
    const keepAlive = setTimeout(() => {}, 5_000);
    t.after(() => clearTimeout(keepAlive));
    const hangingFetch = (url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
    });
    const result = await handleConfidentialTokenExchange({
        tokenEndpoint: 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/token',
        grant_type: 'refresh_token',
        client_id: 'c',
        client_secret: 's',
        refresh_token: 'r',
    }, {}, hangingFetch, 20);
    assert.equal(result.status, 504);
});

test('standalone server hides hosting settings and never falls back to HTTP', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'testapp-dist-'));
    writeFileSync(join(dir, 'index.html'), 'OK');
    writeFileSync(join(dir, 'staticwebapp.config.json'), '{"networking":{}}');
    const server = createStandaloneServer({ distDir: dir, env: {} });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/staticwebapp.config.json', '/StaticWebApp.config.json', '/staticwebapp%2Econfig.json', '/x/..%2Fstaticwebapp.config.json']) {
        assert.equal((await fetch(base + path)).status, 404, path);
    }

    const present = join(dir, 'index.html');
    const missing = join(dir, 'missing.pem');
    for (const [sslCert, sslKey] of [[missing, missing], [present, missing], [present, ''], ['', present]]) {
        assert.throws(() => createStandaloneServer({ distDir: dir, env: {}, sslCert, sslKey }), /SSL_(CERT|KEY)/);
    }
});

test('saving a loaded profile under a new name keeps the original', (t) => {
    const items = new Map();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'localStorage', original);
        else delete globalThis.localStorage;
    });

    const [first] = saveProfile({ name: 'Lab', clientId: 'one' });
    saveProfile({ ...first, name: 'Staging', clientId: 'two' });
    assert.deepEqual(loadSavedProfiles().map((p) => [p.name, p.clientId]).sort(), [['Lab', 'one'], ['Staging', 'two']]);
    assert.equal(new Set(loadSavedProfiles().map((p) => p.id)).size, 2);

    // The same name still updates in place, and keeps its id.
    saveProfile({ name: 'Lab', clientId: 'three' });
    assert.equal(loadSavedProfiles().length, 2);
    assert.equal(loadSavedProfiles().find((p) => p.name === 'Lab').clientId, 'three');
    assert.equal(loadSavedProfiles().find((p) => p.name === 'Lab').id, first.id);
});
