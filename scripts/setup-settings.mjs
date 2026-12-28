// Prints the saved settings as { settings, error, certificate } for the setup scripts.
// Usage: node setup-settings.mjs production|local [NAME=value ...], where the pairs are tried in place of the saved values.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalCertificate } from './local-https.js';
import { buildEnv, localEnv, resolveHeaders } from './production-config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const [target, ...pairs] = process.argv.slice(2);
const trial = Object.fromEntries(pairs.map((pair) => {
    const at = pair.indexOf('=');
    return [pair.slice(0, at), pair.slice(at + 1)];
}));
const processEnv = { ...process.env, ...trial };

let settings = {};
let error = '';
let certificate = '';
try {
    settings = target === 'local' ? localEnv(root, processEnv) : buildEnv('production', root, processEnv);
    // A build makes the same check, but only after the site exists.
    resolveHeaders(readFileSync(new URL('../public/staticwebapp.config.json', import.meta.url), 'utf8'), settings);
} catch (e) {
    error = e.message;
}
if (target === 'local') {
    try {
        loadLocalCertificate(
            path.resolve(root, settings.VITE_SSL_CERT || 'testapp-cert.pem'),
            path.resolve(root, settings.VITE_SSL_KEY || 'testapp-key.pem'),
        );
    } catch (e) {
        certificate = e.message;
    }
}
console.log(JSON.stringify({ settings, error, certificate }));
