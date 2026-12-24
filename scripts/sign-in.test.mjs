import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSignIn, sendSignIn } from '../src/services/signInService.js';
import { consumePendingTransaction } from '../src/services/storageService.js';

const oidc = {
    clientId: '00000000-2222-3333-4444-555555555555',
    scope: 'openid profile email',
    authorizationEndpoint: 'https://contoso.ciamlogin.com/contoso/oauth2/v2.0/authorize',
    tokenEndpoint: 'https://contoso.ciamlogin.com/contoso/oauth2/v2.0/token',
};
const saml = { tenantName: 'contoso', samlLoginUrl: 'https://contoso.ciamlogin.com/contoso/saml2', samlRelayState: 'state-1' };

test('the stored transaction matches the OIDC request that is sent', async () => {
    const { req, tx } = await prepareSignIn('OIDC', oidc);
    const sent = new URL(req.url).searchParams;
    assert.equal(tx.state, sent.get('state'));
    assert.equal(tx.nonce, sent.get('nonce'));
    assert.equal(tx.redirectUri, sent.get('redirect_uri'));
    assert.equal(tx.redirectUri, 'https://localhost:3000/');
    assert.ok(tx.codeVerifier);
    assert.equal(tx.label, 'OIDC (PKCE)');

    const formPost = await prepareSignIn('OIDC', { ...oidc, name: 'My profile', responseMode: 'form_post', redirectUri: 'https://ignored.example/' });
    assert.equal(formPost.tx.redirectUri, 'https://localhost:3000/api/sso');
    assert.equal(new URL(formPost.req.url).searchParams.get('redirect_uri'), 'https://localhost:3000/api/sso');
    assert.equal(formPost.tx.label, 'My profile');
});

test('SAML sign-in stores the request ID and leaves by the chosen binding', async (t) => {
    const stored = new Map();
    const visited = [];
    const forms = [];
    const globals = {
        sessionStorage: {
            getItem: (key) => stored.get(key) ?? null,
            setItem: (key, value) => stored.set(key, value),
            removeItem: (key) => stored.delete(key),
        },
        window: { location: { origin: 'https://app.example', assign: (url) => visited.push(url) } },
        document: {
            createElement: () => ({ style: {}, fields: {}, appendChild(input) { this.fields[input.name] = input.value; }, submit() { forms.push(this); } }),
            body: { appendChild() {} },
        },
    };
    for (const [name, value] of Object.entries(globals)) {
        const before = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        t.after(() => (before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name]));
    }

    const redirect = await prepareSignIn('SAML', saml);
    assert.equal(stored.size, 0, 'preparing a request stores nothing');
    sendSignIn(redirect);
    assert.equal(visited.length, 1);
    assert.equal(new URL(visited[0]).searchParams.get('RelayState'), 'state-1');
    const tx = consumePendingTransaction();
    assert.match(redirect.req.xml, new RegExp(`ID="${tx.id}"`));
    assert.equal(tx.acsUrl, 'https://app.example/api/sso');
    assert.equal(tx.entityId, 'https://contoso.onmicrosoft.com/eeid-sso-test-app');

    sendSignIn(await prepareSignIn('SAML', { ...saml, samlBinding: 'post' }));
    assert.equal(visited.length, 1);
    assert.equal(forms[0].action, saml.samlLoginUrl);
    assert.deepEqual(Object.keys(forms[0].fields), ['SAMLRequest', 'RelayState']);
});
