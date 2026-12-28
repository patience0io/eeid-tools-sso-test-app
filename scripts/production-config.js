import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { parseEnv } from 'node:util';

const DEFAULT_CONNECT_ORIGINS = 'https://*.ciamlogin.com https://login.microsoftonline.com https://graph.microsoft.com';
const DEFAULT_FORM_ORIGINS = 'https://*.ciamlogin.com https://login.microsoftonline.com';

// The only settings the browser bundle may contain. Everyone who can open the app can read them.
const BROWSER_KEYS = [
    'VITE_DEFAULT_TENANT_TYPE',
    'VITE_DEFAULT_TENANT_NAME',
    'VITE_DEFAULT_TENANT_ID',
    'VITE_DEFAULT_CUSTOM_DOMAIN',
    'VITE_DEFAULT_OIDC_CLIENT_ID',
    'VITE_DEFAULT_SAML_ENTITY_ID',
];

const PRODUCTION_KEYS = [
    ...BROWSER_KEYS,
    'VITE_ALLOWED_CONNECT_ORIGINS',
    'VITE_ALLOWED_FORM_ORIGINS',
    'VITE_ALLOWED_IP_RANGES',
];

const LOCAL_KEYS = [...BROWSER_KEYS, 'VITE_HOST', 'VITE_PORT', 'VITE_SSL_CERT', 'VITE_SSL_KEY'];

const SAFE_ORIGIN_TOKEN = /^(https:|https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?)$/i;
const SERVICE_TAG_TOKEN = /^[A-Za-z][A-Za-z0-9._-]{1,63}$/;
const MAX_SWA_IP_RANGES = 25;

function parseAllowedIpRanges(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return [];

    const tokens = trimmed.split(/[,\s]+/).filter(Boolean);
    const normalized = [];

    for (const token of tokens) {
        if (token.includes('/')) {
            const [addr, prefixStr, extra] = token.split('/');
            const prefix = Number(prefixStr);
            if (extra !== undefined || !/^\d+$/.test(prefixStr)) {
                throw new Error(`Invalid CIDR entry "${token}" in VITE_ALLOWED_IP_RANGES.`);
            }
            if (net.isIPv4(addr) && prefix >= 0 && prefix <= 32) {
                normalized.push(`${addr}/${prefix}`);
            } else if (net.isIPv6(addr) && prefix >= 0 && prefix <= 128) {
                normalized.push(`${addr}/${prefix}`);
            } else {
                throw new Error(`Invalid CIDR entry "${token}" in VITE_ALLOWED_IP_RANGES.`);
            }
        } else if (net.isIPv4(token)) {
            normalized.push(`${token}/32`);
        } else if (net.isIPv6(token)) {
            normalized.push(`${token}/128`);
        } else if (SERVICE_TAG_TOKEN.test(token)) {
            normalized.push(token);
        } else {
            throw new Error(`Invalid entry "${token}" in VITE_ALLOWED_IP_RANGES. Use IPv4/IPv6 CIDR (e.g. 203.0.113.42/32) or an Azure service tag (e.g. AzureFrontDoor.Backend).`);
        }
    }

    const unique = [...new Set(normalized)];
    if (unique.length > MAX_SWA_IP_RANGES) {
        throw new Error(`VITE_ALLOWED_IP_RANGES has ${unique.length} entries; Azure Static Web Apps allows at most ${MAX_SWA_IP_RANGES}.`);
    }
    return unique;
}

function pick(env, keys) {
    return Object.fromEntries(keys.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));
}

function readEnv(names, keys, directory, processEnv) {
    const files = names
        .map((name) => path.join(directory, name))
        .filter((file) => fs.existsSync(file))
        .map((file) => parseEnv(fs.readFileSync(file, 'utf8')));
    return pick(Object.assign({}, ...files, pick(processEnv, keys)), keys);
}

/**
 * Settings for a production build. Reads only .env.<mode> and .env.<mode>.local (never lab .env)
 * so local hostnames or lab settings cannot leak into production artifacts.
 */
export function buildEnv(mode, directory, processEnv = process.env) {
    return readEnv([`.env.${mode}`, `.env.${mode}.local`], PRODUCTION_KEYS, directory, processEnv);
}

/** Settings of the local server, from the same files as Vite. The setup script needs them before Vite is installed. */
export function localEnv(directory, processEnv = process.env) {
    return readEnv(['.env', '.env.local', '.env.development', '.env.development.local'], LOCAL_KEYS, directory, processEnv);
}

export function browserEnv(env) {
    return pick(env, BROWSER_KEYS);
}

function validateOriginList(raw, label, fallback) {
    const source = (raw || '').trim() || fallback;
    const tokens = source.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
        throw new Error(`${label} cannot be empty.`);
    }
    for (const token of tokens) {
        if (token === '*' || token.startsWith('http://') || !SAFE_ORIGIN_TOKEN.test(token)) {
            throw new Error(`Invalid CSP origin token "${token}" in ${label}. Use HTTPS origins (e.g. https://login.contoso.com, https://*.ciamlogin.com, or https:).`);
        }
    }
    return [...new Set(tokens)];
}

export function resolveAllowedOrigins(env) {
    const customDomain = (env.VITE_DEFAULT_CUSTOM_DOMAIN || '').trim().toLowerCase();
    let customOrigin = '';
    if (customDomain) {
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(customDomain)) {
            throw new Error(`VITE_DEFAULT_CUSTOM_DOMAIN must be a bare DNS hostname without scheme or path: "${customDomain}"`);
        }
        customOrigin = `https://${customDomain}`;
    }

    const connectList = validateOriginList(env.VITE_ALLOWED_CONNECT_ORIGINS, 'VITE_ALLOWED_CONNECT_ORIGINS', DEFAULT_CONNECT_ORIGINS);
    const formList = validateOriginList(env.VITE_ALLOWED_FORM_ORIGINS, 'VITE_ALLOWED_FORM_ORIGINS', DEFAULT_FORM_ORIGINS);

    if (customOrigin) {
        if (!connectList.includes('https:') && !connectList.includes(customOrigin)) connectList.push(customOrigin);
        if (!formList.includes('https:') && !formList.includes(customOrigin)) formList.push(customOrigin);
    }

    return {
        connectOrigins: connectList.join(' '),
        formOrigins: formList.join(' '),
    };
}

export function resolveHeaders(raw, env = {}, fontOrigins = []) {
    const { connectOrigins, formOrigins } = resolveAllowedOrigins(env);
    const updated = raw
        .replaceAll('__CONNECT_ORIGINS__', connectOrigins)
        .replaceAll('__FORM_ORIGINS__', formOrigins)
        .replace("font-src 'self'", ["font-src 'self'", ...fontOrigins].join(' '));

    const parsed = JSON.parse(updated);
    const headers = parsed.globalHeaders;
    for (const name of [
        'Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options',
        'Referrer-Policy', 'Permissions-Policy', 'Content-Security-Policy',
    ]) {
        if (!headers?.[name]) throw new Error(`Missing required security header: ${name}`);
    }

    const csp = headers['Content-Security-Policy'];
    if (csp.includes('__CONNECT_ORIGINS__') || csp.includes('__FORM_ORIGINS__')) {
        throw new Error('Unresolved CSP placeholder in staticwebapp.config.json');
    }
    if (csp.includes("connect-src 'self' *") || csp.includes("script-src 'unsafe-inline'")) {
        throw new Error('Unsafe wildcard or inline script directive in CSP.');
    }
    if (parsed.responseOverrides?.['404']?.rewrite) {
        throw new Error('Missing files must return 404, not index.html.');
    }

    const allowedIpRanges = parseAllowedIpRanges(env.VITE_ALLOWED_IP_RANGES);
    if (allowedIpRanges.length > 0) {
        parsed.networking = { allowedIpRanges };
        return `${JSON.stringify(parsed, null, 2)}\n`;
    }
    return updated;
}
