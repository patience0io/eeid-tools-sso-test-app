/**
 * OIDC / OAuth 2.0 protocol engine supporting:
 * - Entra External ID (CIAM: <tenant>.ciamlogin.com and Custom URL Domains)
 * - Entra Workforce (login.microsoftonline.com) & arbitrary OIDC IdPs
 * - Public SPA (Auth Code + PKCE S256) and Confidential Web (client_secret via /api/oidc/token)
 * - response_mode: fragment, query, and form_post (via /api/sso)
 * - Discovery auto-fill, refresh token exchange, OIDC end_session sign-out, and /userinfo or Graph /me probes
 */
import { bytesToBase64 } from './cryptoService.js';

export const MFA_CLAIM_PRESETS = {
    none: { label: 'None', value: '' },
    ngcmfa: {
        label: 'Require MFA (amr / ngcmfa)',
        value: JSON.stringify({ id_token: { amr: { essential: true, values: ['mfa'] } } }),
    },
    authContextC1: {
        label: 'Conditional Access Auth Context (c1)',
        value: JSON.stringify({ id_token: { acrs: { essential: true, values: ['c1'] } } }),
    },
    authTime: {
        label: 'Require auth_time claim',
        value: JSON.stringify({ id_token: { auth_time: { essential: true } } }),
    },
    cae: {
        label: 'Continuous Access Evaluation (CP1)',
        value: JSON.stringify({ access_token: { xms_cc: { values: ['CP1'] } } }),
    },
};

function base64UrlEncode(bytes) {
    return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(byteLength = 32) {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    return base64UrlEncode(bytes);
}

export async function generatePkcePair() {
    const verifier = randomToken(32);
    const encoded = new TextEncoder().encode(verifier);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    const challenge = base64UrlEncode(new Uint8Array(digest));
    return { verifier, challenge, method: 'S256' };
}

/**
 * Compute standard Entra External ID (CIAM) or Workforce authority URLs from tenant inputs.
 */
export function buildEntraEndpoints({
    tenantType = 'ciam',
    tenantName = '',
    tenantId = '',
    customDomain = '',
}) {
    const cleanSub = tenantName.trim().toLowerCase().replace(/\.onmicrosoft\.com$/i, '').replace(/\.ciamlogin\.com$/i, '');
    const cleanId = tenantId.trim();
    const cleanCustom = customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

    let authority = '';
    if (tenantType === 'ciam') {
        const segment = cleanId || (cleanSub ? `${cleanSub}.onmicrosoft.com` : '');
        if (cleanCustom && segment) {
            authority = `https://${cleanCustom}/${segment}`;
        } else if (cleanSub) {
            authority = `https://${cleanSub}.ciamlogin.com/${segment || `${cleanSub}.onmicrosoft.com`}`;
        }
    } else {
        const segment = cleanId || (cleanSub ? `${cleanSub}.onmicrosoft.com` : 'common');
        authority = `https://login.microsoftonline.com/${segment}`;
    }

    if (!authority) {
        return {
            authority: '',
            discoveryUrl: '',
            authorizationEndpoint: '',
            tokenEndpoint: '',
            jwksUri: '',
            endSessionEndpoint: '',
            userinfoEndpoint: '',
            samlLoginUrl: '',
            samlLogoutUrl: '',
            samlMetadataUrl: '',
        };
    }

    return {
        authority,
        discoveryUrl: `${authority}/v2.0/.well-known/openid-configuration`,
        authorizationEndpoint: `${authority}/oauth2/v2.0/authorize`,
        tokenEndpoint: `${authority}/oauth2/v2.0/token`,
        jwksUri: `${authority}/discovery/v2.0/keys`,
        endSessionEndpoint: `${authority}/oauth2/v2.0/logout`,
        userinfoEndpoint: 'https://graph.microsoft.com/oidc/userinfo',
        samlLoginUrl: `${authority}/saml2`,
        samlLogoutUrl: `${authority}/saml2`,
        samlMetadataUrl: `${authority}/federationmetadata/2007-06/federationmetadata.xml`,
    };
}

export async function fetchOidcDiscovery(discoveryUrl, fetchImpl = fetch) {
    const clean = (discoveryUrl || '').trim();
    if (!clean) throw new Error('Enter a discovery URL or tenant details first.');
    let url;
    try {
        url = new URL(clean);
    } catch {
        throw new Error('Discovery URL is not a valid URL.');
    }
    if (url.protocol !== 'https:') {
        throw new Error('Discovery URL must use https://.');
    }
    const finalUrl = url.pathname.includes('.well-known/openid-configuration')
        ? url.href
        : `${url.href.replace(/\/+$/, '')}/.well-known/openid-configuration`;

    const response = await fetchImpl(finalUrl, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
        throw new Error(`Discovery request failed (HTTP ${response.status}).`);
    }
    const doc = await response.json();
    return {
        discoveryUrl: finalUrl,
        issuer: doc.issuer || '',
        authorizationEndpoint: doc.authorization_endpoint || '',
        tokenEndpoint: doc.token_endpoint || '',
        jwksUri: doc.jwks_uri || '',
        endSessionEndpoint: doc.end_session_endpoint || '',
        userinfoEndpoint: doc.userinfo_endpoint || '',
        scopesSupported: Array.isArray(doc.scopes_supported) ? doc.scopes_supported : [],
        responseModesSupported: Array.isArray(doc.response_modes_supported) ? doc.response_modes_supported : [],
        raw: doc,
    };
}

export async function buildOidcAuthRequest(config) {
    const authorizationEndpoint = (config.authorizationEndpoint || '').trim();
    const clientId = (config.clientId || '').trim();
    const redirectUri = (config.redirectUri || '').trim();
    const scope = (config.scope || 'openid profile email').trim();
    const responseMode = config.responseMode || 'fragment';
    const responseType = config.responseType || 'code';
    const usePkce = config.usePkce !== false;

    if (!authorizationEndpoint) throw new Error('Authorization Endpoint is required.');
    if (!clientId) throw new Error('Client ID is required.');
    if (!redirectUri) throw new Error('Redirect URI is required.');

    let authUrl;
    try {
        authUrl = new URL(authorizationEndpoint);
    } catch {
        throw new Error('Authorization Endpoint must be a valid URL.');
    }
    if (authUrl.protocol !== 'https:') {
        throw new Error('Authorization Endpoint must use https://.');
    }

    const state = (config.state || '').trim() || randomToken(16);
    const nonce = (config.nonce || '').trim() || randomToken(16);

    const params = new URLSearchParams();
    params.set('client_id', clientId);
    params.set('response_type', responseType);
    params.set('redirect_uri', redirectUri);
    params.set('response_mode', responseMode);
    params.set('scope', scope);
    params.set('state', state);
    params.set('nonce', nonce);

    let pkce = null;
    if (usePkce && responseType.split(/\s+/).includes('code')) {
        pkce = await generatePkcePair();
        params.set('code_challenge', pkce.challenge);
        params.set('code_challenge_method', pkce.method);
    }

    if (config.prompt) params.set('prompt', config.prompt.trim());
    if (config.loginHint) params.set('login_hint', config.loginHint.trim());
    if (config.domainHint) params.set('domain_hint', config.domainHint.trim());
    if (config.acrValues) params.set('acr_values', config.acrValues.trim());
    if (config.maxAge !== '' && config.maxAge !== undefined && config.maxAge !== null) {
        params.set('max_age', String(config.maxAge).trim());
    }
    if (config.uiLocales) params.set('ui_locales', config.uiLocales.trim());
    if (config.claimsJson && config.claimsJson.trim()) {
        // Validate JSON syntax before sending
        JSON.parse(config.claimsJson);
        params.set('claims', config.claimsJson.trim());
    }
    if (config.extraParams && config.extraParams.trim()) {
        const extra = new URLSearchParams(config.extraParams.trim());
        for (const [k, v] of extra.entries()) {
            if (k) params.set(k, v);
        }
    }

    for (const [k, v] of params.entries()) {
        authUrl.searchParams.set(k, v);
    }

    return {
        url: authUrl.href,
        state,
        nonce,
        codeVerifier: pkce?.verifier || '',
        codeChallenge: pkce?.challenge || '',
        params: Object.fromEntries(params.entries()),
    };
}

export async function exchangeOidcCode({
    tokenEndpoint,
    clientId,
    clientType = 'public',
    clientSecret = '',
    code,
    redirectUri,
    codeVerifier = '',
    scope = '',
}, fetchImpl = fetch) {
    if (!tokenEndpoint) throw new Error('Token Endpoint is required to exchange the authorization code.');
    if (!code) throw new Error('Authorization code is missing.');

    if (clientType === 'confidential') {
        if (!clientSecret) {
            throw new Error('Client secret is required for confidential (Web) client token exchange. Enter it on the Sign-in Results page (it is kept in memory only).');
        }
        const response = await fetchImpl('/api/oidc/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                tokenEndpoint,
                grant_type: 'authorization_code',
                client_id: clientId,
                client_secret: clientSecret,
                code,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier || undefined,
                scope: scope || undefined,
            }),
        });
        const data = await response.json();
        return { ok: response.ok && !data.error, status: response.status, data, viaProxy: true };
    }

    // Public SPA direct browser exchange (CORS + PKCE)
    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
    });
    if (codeVerifier) body.set('code_verifier', codeVerifier);
    if (scope) body.set('scope', scope);

    const response = await fetchImpl(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
    });
    const data = await response.json();
    return { ok: response.ok && !data.error, status: response.status, data, viaProxy: false };
}

export async function refreshOidcTokens({
    tokenEndpoint,
    clientId,
    clientType = 'public',
    clientSecret = '',
    refreshToken,
    scope = '',
}, fetchImpl = fetch) {
    if (!tokenEndpoint) throw new Error('Token Endpoint is required.');
    if (!refreshToken) throw new Error('No refresh token is available in this session.');

    if (clientType === 'confidential') {
        if (!clientSecret) {
            throw new Error('Client secret is required for confidential refresh token exchange.');
        }
        const response = await fetchImpl('/api/oidc/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                tokenEndpoint,
                grant_type: 'refresh_token',
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                scope: scope || undefined,
            }),
        });
        const data = await response.json();
        return { ok: response.ok && !data.error, status: response.status, data, viaProxy: true };
    }

    const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
    });
    if (scope) body.set('scope', scope);

    const response = await fetchImpl(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
    });
    const data = await response.json();
    return { ok: response.ok && !data.error, status: response.status, data, viaProxy: false };
}

export function buildOidcLogoutUrl({ endSessionEndpoint, idTokenHint = '', postLogoutRedirectUri = '' }) {
    if (!endSessionEndpoint) throw new Error('End-Session (Logout) Endpoint is required.');
    const url = new URL(endSessionEndpoint);
    if (url.protocol !== 'https:') throw new Error('Logout endpoint must use https://.');
    if (idTokenHint) url.searchParams.set('id_token_hint', idTokenHint);
    if (postLogoutRedirectUri) url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
    return url.href;
}

export async function probeUserEndpoint(endpointUrl, accessToken, fetchImpl = fetch) {
    if (!accessToken) throw new Error('No access token available to call this endpoint.');
    const url = new URL(endpointUrl);
    if (url.protocol !== 'https:') throw new Error('Probe endpoint must use https://.');
    const response = await fetchImpl(url.href, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
        },
    });
    const text = await response.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        // non-JSON response
    }
    return { ok: response.ok, status: response.status, json, rawText: text };
}
