/**
 * Standalone Node.js HTTP/HTTPS server for Docker, Azure Container Apps, Azure App Service,
 * or running the production build locally without Azure Static Web Apps.
 * Zero external runtime dependencies.
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { createApiMiddleware } from './acsMiddleware.js';
import { resolveAllowedOrigins } from '../scripts/production-config.js';

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2',
};

export function createStandaloneServer({
    distDir = path.resolve(import.meta.dirname, '..', 'build'),
    env = process.env,
    sslCert = '',
    sslKey = '',
} = {}) {
    const useTls = Boolean(sslCert || sslKey);
    if (useTls) {
        // Falling back to HTTP here would send tokens and client secrets unencrypted.
        for (const [name, file] of [['SSL_CERT', sslCert], ['SSL_KEY', sslKey]]) {
            if (!file) throw new Error(`Set both SSL_CERT and SSL_KEY to use HTTPS. ${name} is empty.`);
            if (!fs.existsSync(file)) throw new Error(`${name} file not found: ${file}`);
        }
    }

    const apiMiddleware = createApiMiddleware(env);
    const { connectOrigins, formOrigins } = resolveAllowedOrigins(env);
    const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${connectOrigins}; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' ${formOrigins}`;

    const handler = (req, res) => {
        apiMiddleware(req, res, () => {
            if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { 'Allow': 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Method Not Allowed');
                return;
            }

            const parsedUrl = new URL(req.url || '/', 'http://localhost');
            let pathname;
            try {
                pathname = decodeURIComponent(parsedUrl.pathname);
            } catch {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Bad Request');
                return;
            }

            if (pathname === '/') pathname = '/index.html';
            const resolved = path.resolve(distDir, '.' + pathname);
            if (!resolved.startsWith(path.resolve(distDir) + path.sep) && resolved !== path.resolve(distDir, 'index.html')) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Forbidden');
                return;
            }

            // Hosting settings for Azure Static Web Apps. They can list the allowed IP ranges.
            const isHostingConfig = path.basename(resolved).toLowerCase().startsWith('staticwebapp.config');
            if (isHostingConfig || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
                res.end('Not Found');
                return;
            }

            const ext = path.extname(resolved).toLowerCase();
            const isImmutableAsset = pathname.startsWith('/assets/');
            const headers = {
                'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
                'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'X-Frame-Options': 'DENY',
                'Referrer-Policy': 'no-referrer',
                'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
                'Content-Security-Policy': csp,
            };
            if (useTls) {
                headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
            }

            res.writeHead(200, headers);
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            fs.createReadStream(resolved).on('error', () => res.destroy()).pipe(res);
        }).catch((error) => {
            // One failed request must never stop the server for everyone else.
            console.error(`Request failed: ${error.message}`);
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end();
        });
    };

    if (useTls) {
        return https.createServer({ cert: fs.readFileSync(sslCert), key: fs.readFileSync(sslKey) }, handler);
    }
    return http.createServer(handler);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
    const port = Number(process.env.PORT || process.env.VITE_PORT || 3000);
    const host = process.env.HOST || '0.0.0.0';
    const server = createStandaloneServer({
        sslCert: process.env.SSL_CERT || '',
        sslKey: process.env.SSL_KEY || '',
    });
    server.listen(port, host, () => {
        const scheme = server instanceof https.Server ? 'https' : 'http';
        console.log(`SSO Test App listening at ${scheme}://${host}:${port}`);
    });
}
