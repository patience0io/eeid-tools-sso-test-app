/**
 * Stateless same-origin handoff builder for SAML 2.0 (SSO & SLO) and OIDC form_post.
 *
 * Why this exists:
 * - SAML HTTP-POST and OIDC form_post send tokens in an HTTP POST body, which a pure static SPA
 *   cannot read directly.
 * - Redirecting via HTTP 302 with tokens in a URL fragment can hit header/URL length limits on large
 *   SAML assertions (100+ groups) and leaves tokens in browser history.
 * - Instead, this endpoint returns a stateless 200 OK HTML page on the SAME ORIGIN with:
 *     - Cache-Control: no-store, Referrer-Policy: no-referrer, X-Frame-Options: DENY
 *     - Per-response CSP nonce
 *     - Payload embedded inside a safely escaped <script type="application/json"> element
 *     - Tiny bootstrap script that writes the payload into window.sessionStorage under a one-time
 *       key and immediately calls window.location.replace('/#/results?handoff=<id>').
 * - Zero server-side storage, zero database, zero token logging.
 */
import crypto from 'node:crypto';

export const MAX_HANDOFF_BODY_BYTES = 512 * 1024; // 512 KB cap for large SAML assertions
const HANDOFF_STORAGE_PREFIX = 'eeid_testapp_handoff_';

const ALLOWED_SSO_KEYS = new Set([
    'SAMLResponse', 'RelayState',
    'code', 'id_token', 'access_token', 'token_type', 'expires_in',
    'scope', 'state', 'session_state',
    'error', 'error_description', 'error_uri', 'correlation_id', 'trace_id',
]);

const ALLOWED_SLO_KEYS = new Set([
    'SAMLRequest', 'SAMLResponse', 'RelayState', 'SigAlg', 'Signature',
]);

export function safeJsonForHtml(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function extractAllowedParams(params, allowedKeys) {
    const out = {};
    for (const [key, value] of params.entries()) {
        if (!allowedKeys.has(key)) continue;
        if (typeof value !== 'string') continue;
        // Preserve first occurrence for single-valued protocol fields
        if (!(key in out)) {
            out[key] = value;
        }
    }
    return out;
}

export function buildHandoffResponse({ endpoint, method, params }) {
    const allowed = endpoint === 'slo' ? ALLOWED_SLO_KEYS : ALLOWED_SSO_KEYS;
    const filtered = extractAllowedParams(params, allowed);
    const hasKnownField = Object.keys(filtered).length > 0;

    if (!hasKnownField) {
        return {
            status: 400,
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store, max-age=0',
                'X-Content-Type-Options': 'nosniff',
            },
            body: endpoint === 'slo'
                ? 'Expected SAMLRequest or SAMLResponse parameter.'
                : 'Expected SAMLResponse or OIDC form_post parameters (code, id_token, or error).',
        };
    }

    const handoffId = crypto.randomUUID();
    const nonce = crypto.randomBytes(16).toString('base64');
    const storageKey = `${HANDOFF_STORAGE_PREFIX}${handoffId}`;
    const targetRoute = endpoint === 'slo'
        ? `/#/results?sloHandoff=${encodeURIComponent(handoffId)}`
        : `/#/results?handoff=${encodeURIComponent(handoffId)}`;

    const payload = {
        id: handoffId,
        endpoint,
        method,
        receivedAt: new Date().toISOString(),
        params: filtered,
    };

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="referrer" content="no-referrer" />
  <title>Completing SSO handoff…</title>
</head>
<body>
  <noscript>JavaScript is required to hand off the SSO response to this app.</noscript>
  <script type="application/json" id="handoff-payload">${safeJsonForHtml(payload)}</script>
  <script nonce="${nonce}">
    (function () {
      try {
        var el = document.getElementById('handoff-payload');
        if (el && el.textContent) {
          window.sessionStorage.setItem(${JSON.stringify(storageKey)}, el.textContent);
        }
        window.location.replace(${JSON.stringify(targetRoute)});
      } catch (e) {
        document.body.textContent = 'Unable to store SSO handoff in sessionStorage. Check browser storage settings.';
      }
    })();
  </script>
</body>
</html>`;

    return {
        status: 200,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
            'Pragma': 'no-cache',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
        },
        body: html,
    };
}

export function validatePostContentType(contentType = '') {
    const base = String(contentType).split(';')[0].trim().toLowerCase();
    return base === 'application/x-www-form-urlencoded';
}

export async function readBoundedBody(stream, maxBytes = MAX_HANDOFF_BODY_BYTES) {
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > maxBytes) {
            const error = new Error('Payload too large');
            error.status = 413;
            throw error;
        }
        chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
}
