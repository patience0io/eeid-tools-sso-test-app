import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { brandingPlugin } from './scripts/branding.js';
import { loadLocalCertificate } from './scripts/local-https.js';
import { browserEnv, buildEnv, resolveHeaders } from './scripts/production-config.js';
import { testAppApiPlugin } from './server/acsMiddleware.js';

const LICENSES = 'licenses.txt';

function licensesPlugin() {
    return {
        name: 'testapp-licenses',
        writeBundle(options) {
            const outFile = path.resolve(options.dir, LICENSES);
            const own = ['NOTICE.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']
                .map((file) => path.resolve(import.meta.dirname, file))
                .filter((file) => fs.existsSync(file))
                .map((file) => fs.readFileSync(file, 'utf8'));
            const bundled = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
            fs.writeFileSync(outFile, [...own, bundled].filter(Boolean).join('\n---\n\n'), 'utf8');
        },
    };
}

function staticWebAppCspPlugin(env, branding) {
    return {
        name: 'static-web-app-csp',
        writeBundle(options) {
            const outFile = path.resolve(options.dir, 'staticwebapp.config.json');
            if (!fs.existsSync(outFile)) {
                throw new Error('Missing public/staticwebapp.config.json in build output.');
            }
            const updated = resolveHeaders(fs.readFileSync(outFile, 'utf8'), env, branding.api.branding.fontOrigins);
            fs.writeFileSync(outFile, updated, 'utf8');
        },
    };
}

export default defineConfig(({ mode, command }) => {
    const isBuild = command === 'build';
    const env = isBuild ? buildEnv(mode, import.meta.dirname) : loadEnv(mode, import.meta.dirname, '');
    const host = env.VITE_HOST || 'localhost';

    const branding = brandingPlugin({
        directory: path.resolve(import.meta.dirname, 'branding'),
        themeMode: 'auto',
        name: (organization) => (organization ? `${organization} SSO Test App` : 'SSO Test App for Entra External ID'),
    });

    const plugins = [
        react(),
        branding,
        testAppApiPlugin({ ...process.env, ...env }),
    ];
    if (isBuild) {
        plugins.push(licensesPlugin(), staticWebAppCspPlugin(env, branding));
    }

    return {
        plugins,
        // Keep Vite from exposing VITE_* values by itself. browserEnv lists what the bundle may contain.
        envPrefix: 'TESTAPP_UNUSED_',
        define: {
            __TESTAPP_ENV__: JSON.stringify(browserEnv(env)),
        },
        server: {
            host,
            port: Number(env.VITE_PORT) || 3000,
            https: isBuild ? undefined : loadLocalCertificate(
                path.resolve(import.meta.dirname, env.VITE_SSL_CERT || 'testapp-cert.pem'),
                path.resolve(import.meta.dirname, env.VITE_SSL_KEY || 'testapp-key.pem'),
            ),
            hmr: { protocol: 'wss', host },
        },
        build: {
            outDir: 'build',
            license: { fileName: LICENSES },
        },
    };
});
