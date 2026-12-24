/**
 * Shared Node HTTP middleware for /api/sso, /api/slo, and /api/oidc/token.
 * Mounted by Vite (dev & preview) and by server/standalone.js so local and
 * containerized deployments behave identically to Azure Static Web Apps Functions.
 */
import {
    MAX_HANDOFF_BODY_BYTES,
    buildHandoffResponse,
    readBoundedBody,
    validatePostContentType,
} from '../api/src/lib/handoff.js';
import {
    MAX_TOKEN_REQUEST_BYTES,
    handleConfidentialTokenExchange,
    rejectForeignTokenRequest,
} from '../api/src/lib/oidcTokenProxy.js';

function send(res, result) {
    res.statusCode = result.status;
    for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
    }
    res.end(result.body);
}

export function createApiMiddleware(env = process.env) {
    return async function apiMiddleware(req, res, next) {
        let parsedUrl;
        try {
            parsedUrl = new URL(req.url || '/', 'http://localhost');
        } catch {
            // For example `GET //`. Without this, the rejected promise would end the Node process.
            return send(res, {
                status: 400,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: 'Bad Request',
            });
        }
        const pathname = parsedUrl.pathname;

        if (pathname === '/api/sso') {
            if (req.method !== 'POST') {
                return send(res, {
                    status: 405,
                    headers: { 'Allow': 'POST', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                    body: 'Method Not Allowed. /api/sso accepts HTTP POST (SAMLResponse or OIDC form_post).',
                });
            }
            if (!validatePostContentType(req.headers['content-type'])) {
                return send(res, {
                    status: 415,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                    body: 'Content-Type must be application/x-www-form-urlencoded.',
                });
            }
            try {
                const body = await readBoundedBody(req, MAX_HANDOFF_BODY_BYTES);
                const params = new URLSearchParams(body);
                return send(res, buildHandoffResponse({ endpoint: 'sso', method: 'POST', params }));
            } catch (error) {
                return send(res, {
                    status: error.status || 400,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                    body: error.message || 'Unable to process SSO POST payload.',
                });
            }
        }

        if (pathname === '/api/slo') {
            if (req.method === 'GET') {
                return send(res, buildHandoffResponse({ endpoint: 'slo', method: 'GET', params: parsedUrl.searchParams }));
            }
            if (req.method === 'POST') {
                if (!validatePostContentType(req.headers['content-type'])) {
                    return send(res, {
                        status: 415,
                        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                        body: 'Content-Type must be application/x-www-form-urlencoded.',
                    });
                }
                try {
                    const body = await readBoundedBody(req, MAX_HANDOFF_BODY_BYTES);
                    const params = new URLSearchParams(body);
                    return send(res, buildHandoffResponse({ endpoint: 'slo', method: 'POST', params }));
                } catch (error) {
                    return send(res, {
                        status: error.status || 400,
                        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                        body: error.message || 'Unable to process SLO POST payload.',
                    });
                }
            }
            return send(res, {
                status: 405,
                headers: { 'Allow': 'GET, POST', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: 'Method Not Allowed. /api/slo accepts GET (HTTP-Redirect) or POST (HTTP-POST).',
            });
        }

        if (pathname === '/api/oidc/token') {
            if (req.method !== 'POST') {
                return send(res, {
                    status: 405,
                    headers: { 'Allow': 'POST', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
                    body: JSON.stringify({ error: 'method_not_allowed', error_description: 'Use POST with JSON body.' }),
                });
            }
            const rejected = rejectForeignTokenRequest((name) => req.headers[name]);
            if (rejected) return send(res, rejected);
            try {
                const body = await readBoundedBody(req, MAX_TOKEN_REQUEST_BYTES);
                const result = await handleConfidentialTokenExchange(body, env);
                return send(res, result);
            } catch (error) {
                return send(res, {
                    status: error.status || 400,
                    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
                    body: JSON.stringify({ error: 'proxy_error', error_description: error.message }),
                });
            }
        }

        return next();
    };
}

export function testAppApiPlugin(env = process.env) {
    const middleware = createApiMiddleware(env);
    return {
        name: 'testapp-api-middleware',
        configureServer(server) {
            server.middlewares.use(middleware);
        },
        configurePreviewServer(server) {
            server.middlewares.use(middleware);
        },
    };
}
