# Architecture

SSO Test App for Entra External ID runs almost entirely in the browser. A minimal, stateless same-origin API layer handles HTTP `POST` callbacks (SAML and OIDC `form_post`) and confidential OIDC token exchanges—with zero database, zero server-side sessions, and zero token logging.

- [Components](#components): how the browser, API routes, and Entra connect
- [One codebase, three runtimes](#one-codebase-three-runtimes): local Vite, Docker/Node, and Azure Static Web Apps
- [How each flow works](#how-each-flow-works): OIDC PKCE, OIDC Confidential, SAML SSO/SLO, and Offline Token Decoder
- [Where data lives](#where-data-lives): browser storage vs. memory vs. server
- [Security controls](#security-controls): CSP, SSRF guard, and build-time hardening

## Components

```mermaid
flowchart LR
    Browser["Browser SPA (React + Fluent 2)"]
    Api["Same-Origin Stateless API (/api/sso, /api/slo, /api/oidc/token)"]
    Entra["Microsoft Entra External ID / Workforce"]
    Graph["Microsoft Graph (/me)"]

    Browser -->|"1. Sign in / PKCE token / JWKS / Logout"| Entra
    Browser -->|"2. Optional /me probe"| Graph
    Entra -->|"3. SAML POST / OIDC form_post / SLO"| Api
    Api -->|"4. CSP-nonce HTML handoff -> sessionStorage"| Browser
    Browser -->|"5. Confidential code/refresh exchange (secret in memory)"| Api
    Api -->|"6. SSRF-checked HTTPS POST"| Entra
```

| Path | Route | Protected by | Used for |
| --- | --- | --- | --- |
| 1. Open the app | Static SPA (`/` -> `index.html`) | Strict CSP, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `HSTS` | Home, Sign-in Results, Setup Guide, Tools |
| 2. Public OIDC sign-in | Browser <-> Entra directly | PKCE (`S256`), `state`, `nonce`, in-browser JWKS verification | SPA public clients (`fragment` or `query`) |
| 3. SAML SSO & OIDC `form_post` | Entra -> `POST /api/sso` -> Browser | `application/x-www-form-urlencoded` check, 512 KB cap, field allowlist, per-response CSP nonce, `Cache-Control: no-store` | SAML `SAMLResponse` and OIDC `response_mode=form_post` |
| 4. SAML Single Logout | Entra -> `GET` or `POST /api/slo` -> Browser | Same allowlist, 512 KB cap, CSP nonce, `Cache-Control: no-store` | SP-Initiated `LogoutResponse` and IdP-Initiated `LogoutRequest` |
| 5. Confidential OIDC exchange | Browser -> `POST /api/oidc/token` -> Entra | Same-origin JSON only, 32 KB cap, 15-second timeout, HTTPS-only, blocks all raw IPs/loopback/private hosts, hostname allowlist, `redirect: manual`, `Cache-Control: no-store` | Confidential Web clients with a `client_secret` |
| 6. Graph `/me` probe | Browser -> Microsoft Graph directly | Delegated access token held in browser memory/session | Optional Graph check from Sign-in Results |

### Why register the app twice in Entra

Microsoft Entra separates OIDC/OAuth 2.0 applications from SAML 2.0 Enterprise Applications. You deploy **one** instance of this Test App and register it twice in Entra—both pointing back to the same origin:

- **OIDC registration:** Redirect URI `<origin>/` (SPA) or `<origin>/api/sso` (`form_post`).
- **SAML 2.0 registration:** Identifier (Entity ID) `https://<tenant-default-domain>/eeid-sso-test-app` (must use a verified tenant domain or `api://<tenant-id>/...`), Reply URL (ACS) `<origin>/api/sso`, Logout URL (SLO) `<origin>/api/slo`.

Both registrations default to **Assignment required = Yes** so only assigned admins and test accounts can sign into the diagnostic app.

## One codebase, three runtimes

Every hosting mode executes the exact same UI bundle and the exact same stateless API handlers in `api/src/lib/`:

| Runtime | Serves static SPA | Mounts `/api/*` | Best for |
| --- | --- | --- | --- |
| **Local dev (`npm start`)** | Vite dev server | `server/acsMiddleware.js` via Vite plugin | Single-developer workstation testing |
| **Docker / Standalone (`npm run serve`)** | `server/standalone.js` (zero runtime dependencies) | `server/acsMiddleware.js` | Containers, private VNets, App Service, Container Apps |
| **Azure Static Web Apps (`infra/main.bicep`)** | Azure Static Web Apps CDN | `api/src/index.js` (Node.js Azure Functions v4) | Shared team labs with built-in HTTPS and custom domains |

All three call `api/src/lib/handoff.js` for `/api/sso` and `/api/slo`, and `api/src/lib/oidcTokenProxy.js` for `/api/oidc/token`.

## How each flow works

### OIDC Public SPA (PKCE)

1. The browser generates PKCE (`code_verifier` + `S256` `code_challenge`), `state`, and `nonce`, saves the pending transaction in `sessionStorage`, and redirects to Entra's `/oauth2/v2.0/authorize` endpoint.
2. Entra redirects back to `<origin>/` with an authorization `code` in the URL fragment (or query).
3. The browser strips the callback parameters from the URL (`history.replaceState`), exchanges the code directly at Entra's `/oauth2/v2.0/token` endpoint using PKCE, decodes the JWTs locally, runs automated validation checks, and opens `#/results`.

### OIDC Confidential Web (Client Secret)

Entra rejects cross-origin browser requests to `/oauth2/v2.0/token` when a `client_secret` is sent.

1. After Entra redirects back with a `code` (via `fragment`, `query`, or `form_post` at `/api/sso`), the Results page prompts for the `client_secret` in memory—it is never written to `localStorage` or `sessionStorage`.
2. The browser calls same-origin `POST /api/oidc/token` with the token endpoint, `code`, `client_id`, and `client_secret`.
3. `/api/oidc/token` checks the SSRF guard and hostname allowlist, forwards the form-encoded exchange to Entra, and returns the token JSON with `Cache-Control: no-store`.

### SAML 2.0 (SSO and Single Logout) & OIDC `form_post`

SAML HTTP-POST assertions and OIDC `form_post` callbacks arrive as `application/x-www-form-urlencoded` HTTP `POST` bodies. A static SPA cannot read `POST` bodies directly, and a `302 Location` redirect with tokens in a URL fragment breaks on large assertions (100+ groups) and leaves assertions in browser history.

Instead, `/api/sso` and `/api/slo` perform a **stateless same-origin handoff**:

1. Validate HTTP method, `Content-Type`, and body size (512 KB cap).
2. Extract only allowlisted protocol fields (`SAMLResponse`, `SAMLRequest`, `RelayState`, `code`, `id_token`, `state`, `error`, etc.).
3. Return `200 OK` HTML on the same origin with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a fresh cryptographic CSP nonce (`script-src 'nonce-...'`).
4. Embed the JSON payload inside `<script type="application/json">` (with `<`, `>`, `&`, `\u2028`, and `\u2029` escaped).
5. Run a tiny nonce-authorized script that writes the payload to `window.sessionStorage` under a random one-time key and immediately calls `window.location.replace('/#/results?handoff=<id>')`.
6. The SPA reads and immediately deletes that one-time key, parses the XML or redeems the OIDC code locally, and displays `#/results`.

Nothing is stored on disk, in memory across requests, or in server logs.

### Offline Token Decoder & Claim Diff

Everything under **Tools -> Offline Token Decoder** and **Tools -> Trace & Claim Diff** executes 100% locally in the browser using standard Web APIs (`SubtleCrypto`, `DecompressionStream`, `DOMParser`, and `jose`). Pasted JWTs, SAML XML, and certificates never leave your machine.

## Where data lives

| Data | Location | Persists across restarts? | Notes |
| --- | --- | --- | --- |
| Non-secret tenant defaults & saved profiles | Browser `localStorage` (or baked into `.env` / `.env.production`) | Yes | Contains only tenant IDs, subdomains, client IDs, Entity IDs, and URLs |
| Pending sign-in transaction (`state`, `nonce`, PKCE verifier) | Browser `sessionStorage` | Tab only | Consumed and deleted on callback |
| One-time `/api/sso` and `/api/slo` handoff payload | Browser `sessionStorage` | Seconds | Deleted immediately once the SPA reads it |
| Sign-in run history (tokens, claims, checks, timeline) | Browser `sessionStorage` | Tab only | Cleared on tab close, **Clear session**, or IdP-initiated SAML `LogoutRequest` |
| Confidential OIDC `client_secret` | React component memory only | No | Never written to `localStorage`, `sessionStorage`, URLs, or server logs |
| Server-side tokens or user data | **None** | No | All API routes are completely stateless |

## Security controls

- **SSRF guard on `/api/oidc/token` (`api/src/lib/oidcTokenProxy.js`):** Requires `https://`, rejects URLs with embedded credentials, blocks all raw IPv4/IPv6 addresses (including loopback, RFC 1918, and cloud metadata `169.254.169.254`), blocks `localhost` / `.local` / `.internal`, disables redirects (`redirect: 'manual'`), requires a token path, and permits only `*.ciamlogin.com`, `login.microsoftonline.com`, `login.microsoftonline.us`, `login.chinacloudapi.cn`, `VITE_DEFAULT_CUSTOM_DOMAIN`, and explicit `ALLOWED_TOKEN_HOSTS`.
- **Production environment isolation (`scripts/production-config.js`):** `npm run build` reads only `.env.production` and `.env.production.local` (never lab `.env`). It validates every CSP origin token, blocks `http://` and `*` wildcards, verifies required security headers in `build/staticwebapp.config.json`, and ensures missing files return `404` instead of rewriting to `index.html`.
- **Build-time Fluent tokens (`scripts/branding.js`):** Converts `@fluentui/tokens` and optional `branding/` files into CSS custom properties at build time—`@fluentui/tokens` never ships in the browser bundle.
- **No-cache on HTML and APIs:** `/`, `/index.html`, `/api/sso`, `/api/slo`, and `/api/oidc/token` all send `Cache-Control: no-store`. Only content-hashed files under `/assets/*` are cached.
