import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const entry = new URL('../api/src/index.js', import.meta.url);
const installed = existsSync(new URL('../api/node_modules/@azure/functions', import.meta.url));

// CI always installs the API packages, so there a missing package is a failure, not a skip.
test('Azure Functions routes apply the same request checks as the Node server', {
    skip: !installed && !process.env.CI && 'run "npm --prefix ./api ci" first',
}, async (t) => {
    const { app } = createRequire(entry)('@azure/functions');
    const routes = {};
    t.mock.method(app, 'http', (name, options) => { routes[name] = options; });
    await import(entry.href);
    assert.deepEqual(Object.keys(routes).sort(), ['oidcToken', 'slo', 'sso']);

    const post = async (name, type, body, headers = {}) => {
        const request = new Request('https://app.example/', { method: 'POST', headers: { 'content-type': type, ...headers }, body });
        return (await routes[name].handler(request)).status;
    };
    const form = 'application/x-www-form-urlencoded';
    for (const name of ['sso', 'slo']) {
        assert.equal(await post(name, form, 'SAMLResponse=abc'), 200, name);
        assert.equal(await post(name, 'application/json', '{}'), 415, name);
        assert.equal(await post(name, form, `SAMLResponse=${'a'.repeat(513 * 1024)}`), 413, name);
    }
    // Deploy-TestAppToAzure.ps1 expects this answer from a running API.
    assert.equal((await routes.slo.handler({ method: 'GET', query: new URLSearchParams() })).status, 400);
    assert.ok(routes.slo.methods.includes('GET'));
    assert.equal(await post('oidcToken', 'text/plain', '{}'), 415);
    assert.equal(await post('oidcToken', 'application/json', '{}', { 'sec-fetch-site': 'cross-site' }), 403);
    assert.equal(await post('oidcToken', 'application/json', '{}'), 400);
});
