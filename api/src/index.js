import { app } from '@azure/functions';
import {
    MAX_HANDOFF_BODY_BYTES,
    buildHandoffResponse,
    validatePostContentType,
} from './lib/handoff.js';
import {
    MAX_TOKEN_REQUEST_BYTES,
    handleConfidentialTokenExchange,
    rejectForeignTokenRequest,
} from './lib/oidcTokenProxy.js';

async function readBoundedText(request, maxBytes) {
    const text = await request.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        const err = new Error('Payload too large.');
        err.status = 413;
        throw err;
    }
    return text;
}

app.http('sso', {
    methods: ['POST'],
    authLevel: 'anonymous',
    route: 'sso',
    handler: async (request) => {
        if (!validatePostContentType(request.headers.get('content-type') || '')) {
            return {
                status: 415,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: 'Content-Type must be application/x-www-form-urlencoded.',
            };
        }
        try {
            const raw = await readBoundedText(request, MAX_HANDOFF_BODY_BYTES);
            return buildHandoffResponse({ endpoint: 'sso', method: 'POST', params: new URLSearchParams(raw) });
        } catch (error) {
            return {
                status: error.status || 400,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: error.message || 'Invalid SSO POST payload.',
            };
        }
    },
});

app.http('slo', {
    methods: ['GET', 'POST'],
    authLevel: 'anonymous',
    route: 'slo',
    handler: async (request) => {
        if (request.method === 'GET') {
            return buildHandoffResponse({ endpoint: 'slo', method: 'GET', params: request.query });
        }
        if (!validatePostContentType(request.headers.get('content-type') || '')) {
            return {
                status: 415,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: 'Content-Type must be application/x-www-form-urlencoded.',
            };
        }
        try {
            const raw = await readBoundedText(request, MAX_HANDOFF_BODY_BYTES);
            return buildHandoffResponse({ endpoint: 'slo', method: 'POST', params: new URLSearchParams(raw) });
        } catch (error) {
            return {
                status: error.status || 400,
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
                body: error.message || 'Invalid SLO POST payload.',
            };
        }
    },
});

app.http('oidcToken', {
    methods: ['POST'],
    authLevel: 'anonymous',
    route: 'oidc/token',
    handler: async (request) => {
        const rejected = rejectForeignTokenRequest((name) => request.headers.get(name));
        if (rejected) return rejected;
        try {
            const raw = await readBoundedText(request, MAX_TOKEN_REQUEST_BYTES);
            return await handleConfidentialTokenExchange(raw, process.env);
        } catch (error) {
            return {
                status: error.status || 400,
                headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
                body: JSON.stringify({ error: 'proxy_error', error_description: error.message }),
            };
        }
    },
});
