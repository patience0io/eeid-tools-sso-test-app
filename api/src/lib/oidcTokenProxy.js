/**
 * Stateless SSRF-guarded OIDC confidential client token exchange proxy (/api/oidc/token).
 *
 * Entra ID Web / confidential app registrations reject cross-origin browser requests to
 * /oauth2/v2.0/token when a client_secret is used. This endpoint performs the server-side
 * application/x-www-form-urlencoded exchange without ever logging or persisting client_secret
 * or token responses.
 */
import net from 'node:net';

export const MAX_TOKEN_REQUEST_BYTES = 32 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;
const ALLOWED_GRANTS = new Set(['authorization_code', 'refresh_token']);
const DEFAULT_ALLOWED_HOST_PATTERNS = [
    '*.ciamlogin.com',
    'login.microsoftonline.com',
    'login.microsoftonline.us',
    'login.chinacloudapi.cn',
];

function isPrivateOrBlockedHostname(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return true;
    }
    const ipVersion = net.isIP(host);
    if (ipVersion !== 0) {
        // Reject all raw IP addresses (IPv4/IPv6 including loopback, RFC1918, link-local 169.254.169.254)
        return true;
    }
    return false;
}

export function parseAllowedTokenHosts(env = process.env) {
    const patterns = [...DEFAULT_ALLOWED_HOST_PATTERNS];
    const extras = [
        env.ALLOWED_TOKEN_HOSTS || '',
        env.VITE_DEFAULT_CUSTOM_DOMAIN || '',
    ].join(',');

    for (const raw of extras.split(/[,\s]+/)) {
        const entry = raw.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/.*$/, '');
        if (entry) patterns.push(entry);
    }
    return [...new Set(patterns)];
}

function hostMatchesPattern(hostname, pattern) {
    const host = hostname.toLowerCase();
    const pat = pattern.toLowerCase();
    if (pat === '*') return true;
    if (pat.startsWith('*.')) {
        const suffix = pat.slice(1); // '.ciamlogin.com'
        return host.endsWith(suffix) && host.length > suffix.length && !host.slice(0, -suffix.length).includes('.');
    }
    return host === pat;
}

/**
 * Only this app's own page may use the proxy. Returns an error response, or null when allowed.
 * JSON makes browsers send a CORS preflight for cross-site calls, and no preflight is approved.
 * Sec-Fetch-Site is used instead of comparing Origin with Host because Azure Static Web Apps does
 * not give the API the public host name.
 */
export function rejectForeignTokenRequest(getHeader) {
    const contentType = String(getHeader('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
        return jsonError(415, 'Content-Type must be application/json.');
    }
    const fetchSite = getHeader('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin') {
        return jsonError(403, 'Cross-site requests are not allowed.');
    }
    return null;
}

export function validateTokenEndpoint(rawUrl, allowedPatterns = DEFAULT_ALLOWED_HOST_PATTERNS) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('tokenEndpoint must be a valid HTTPS URL.');
    }
    if (parsed.protocol !== 'https:') {
        throw new Error('tokenEndpoint must use https://.');
    }
    if (parsed.username || parsed.password) {
        throw new Error('tokenEndpoint must not include credentials.');
    }
    if (isPrivateOrBlockedHostname(parsed.hostname)) {
        throw new Error(`Blocked tokenEndpoint host: ${parsed.hostname}`);
    }
    const allowed = allowedPatterns.some((pattern) => hostMatchesPattern(parsed.hostname, pattern));
    if (!allowed) {
        throw new Error(
            `Host "${parsed.hostname}" is not in the allowed token endpoint list. Add it to ALLOWED_TOKEN_HOSTS to allow confidential token exchange with this IdP.`
        );
    }
    // Matches /oauth2/v2.0/token and other providers' /access_token or /token.oauth2.
    if (!/token/i.test(parsed.pathname.replace(/\/+$/, '').split('/').pop())) {
        throw new Error('tokenEndpoint must be an OAuth token endpoint, such as /oauth2/v2.0/token.');
    }
    return parsed.href;
}

export async function handleConfidentialTokenExchange(rawJsonBody, env = process.env, fetchImpl = fetch, timeoutMs = UPSTREAM_TIMEOUT_MS) {
    let payload;
    try {
        payload = typeof rawJsonBody === 'string' ? JSON.parse(rawJsonBody) : rawJsonBody;
    } catch {
        return jsonError(400, 'Invalid JSON body.');
    }

    if (!payload || typeof payload !== 'object') {
        return jsonError(400, 'Request body must be a JSON object.');
    }

    const { tokenEndpoint, grant_type: grantType, client_id: clientId, client_secret: clientSecret } = payload;
    if (!ALLOWED_GRANTS.has(grantType)) {
        return jsonError(400, 'grant_type must be authorization_code or refresh_token.');
    }
    if (!clientId || typeof clientId !== 'string') {
        return jsonError(400, 'client_id is required.');
    }
    if (!clientSecret || typeof clientSecret !== 'string') {
        return jsonError(400, 'client_secret is required for confidential token exchange.');
    }

    let validatedEndpoint;
    try {
        validatedEndpoint = validateTokenEndpoint(tokenEndpoint, parseAllowedTokenHosts(env));
    } catch (error) {
        return jsonError(403, error.message);
    }

    const form = new URLSearchParams();
    form.set('grant_type', grantType);
    form.set('client_id', clientId);
    form.set('client_secret', clientSecret);

    if (grantType === 'authorization_code') {
        if (!payload.code || !payload.redirect_uri) {
            return jsonError(400, 'code and redirect_uri are required for authorization_code grant.');
        }
        form.set('code', String(payload.code));
        form.set('redirect_uri', String(payload.redirect_uri));
        if (payload.code_verifier) form.set('code_verifier', String(payload.code_verifier));
        if (payload.scope) form.set('scope', String(payload.scope));
    } else if (grantType === 'refresh_token') {
        if (!payload.refresh_token) {
            return jsonError(400, 'refresh_token is required for refresh_token grant.');
        }
        form.set('refresh_token', String(payload.refresh_token));
        if (payload.scope) form.set('scope', String(payload.scope));
    }

    try {
        const upstream = await fetchImpl(validatedEndpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json',
            },
            body: form.toString(),
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
        });

        const text = await upstream.text();
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            data = { error: 'invalid_upstream_response', error_description: text.slice(0, 500) };
        }

        return {
            status: upstream.status,
            headers: noStoreJsonHeaders(),
            body: JSON.stringify(data),
        };
    } catch (error) {
        if (error.name === 'TimeoutError') {
            return jsonError(504, 'The token endpoint did not respond in time.');
        }
        return jsonError(502, `Upstream token exchange failed: ${error.message}`);
    }
}

function noStoreJsonHeaders() {
    return {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
        'Pragma': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
    };
}

function jsonError(status, message) {
    return {
        status,
        headers: noStoreJsonHeaders(),
        body: JSON.stringify({ error: 'proxy_error', error_description: message }),
    };
}
