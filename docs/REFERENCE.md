# Features and settings

To get the app running, start with the [README](../README.md).

## Features

- **Guided Home (`#/`):** Status chips showing OIDC/SAML readiness, one-click **Sign in with OIDC** and **Sign in with SAML 2.0** using saved defaults, and direct magic links (`/?signin=oidc`, `/?signin=saml`).
- **Plain-English Sign-in Results (`#/results`):** Opens with who signed in, protocol, MFA status (`amr`), custom user flow attributes (`extension_*`), group count (with automatic **group overage** detection), token lifetime, and one-click **Sign out** (OIDC logout or SAML SLO). Full validation checks, searchable claims, cryptographic verification, and raw JWT/XML expand underneath.
- **OIDC / OAuth 2.0 testing:** Public SPA (**Auth Code + PKCE `S256`**) and Confidential Web (**Client Secret**, held in memory only via stateless `/api/oidc/token`), `fragment` / `query` / `form_post`, automatic OIDC Discovery, MFA step-up presets, request inspection before redirect, JWKS/PEM signature verification, refresh token tests, and Graph `/me` probes.
- **SAML 2.0 testing:** SP-Initiated (`HTTP-Redirect` and `HTTP-POST`), IdP-Initiated, SP-Initiated and IdP-Initiated **Single Logout (SLO)**, multi-valued attribute parsing, embedded X.509 certificate inspection, Federation Metadata thumbprint matching, and downloadable SP Metadata XML (`sp-metadata.xml`). The app does not verify SAML XML signatures yet, and the results page says so.
- **Tools (`#/tools`):** Custom Sign-in Builder, **Offline Token Decoder** (JWT, SAML XML, AADSTS errors), and **Trace & Claim Diff** to compare claims side-by-side across runs and export redacted or full diagnostics.
- **Fluent 2 theme & Entra branding:** Light, Dark, and System themes built from `@fluentui/tokens`, plus drop-in [company branding](../branding/README.md).

## Settings

You can enter non-secret tenant defaults in the UI (**Setup Guide** or **Home -> Edit defaults**) or bake them into environment files so every tester gets one-click **Sign in** automatically.

- **Local development (`npm start`):** reads `.env` (copy from [`.env.example`](../.env.example)).
- **Production builds (`npm run build`):** reads `.env.production` and `.env.production.local` (copy from [`.env.production.example`](../.env.production.example)). Production builds ignore `.env` so local lab values never leak into deployed bundles.

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_DEFAULT_TENANT_TYPE` | `.env` / `.env.production` | `ciam` for Entra External ID (the default) or `workforce` for regular Entra ID |
| `VITE_DEFAULT_TENANT_NAME` | `.env` / `.env.production` | Pre-filled Entra subdomain (for example `contoso` for `contoso.ciamlogin.com`) |
| `VITE_DEFAULT_TENANT_ID` | `.env` / `.env.production` | Pre-filled tenant ID GUID |
| `VITE_DEFAULT_CUSTOM_DOMAIN` | `.env` / `.env.production` | Optional bare custom sign-in domain (for example `login.contoso.com`). Automatically added to CSP and `/api/oidc/token` allowlists. |
| `VITE_DEFAULT_OIDC_CLIENT_ID` | `.env` / `.env.production` | Pre-filled OIDC Application (client) ID — lights up **Sign in with OIDC** on Home |
| `VITE_DEFAULT_SAML_ENTITY_ID` | `.env` / `.env.production` | Pre-filled SAML Identifier (Entity ID) — defaults to `https://<tenant>.onmicrosoft.com/eeid-sso-test-app` (must use a verified tenant domain or `api://<tenant-id>/...`) |
| `VITE_ALLOWED_CONNECT_ORIGINS` | `.env.production` / standalone | Space-separated HTTPS origins allowed in CSP `connect-src` |
| `VITE_ALLOWED_FORM_ORIGINS` | `.env.production` / standalone | Space-separated HTTPS origins allowed in CSP `form-action` |
| `VITE_ALLOWED_IP_RANGES` | `.env.production` | Optional comma/space-separated CIDRs or Azure service tags (max 25) injected into `staticwebapp.config.json` `networking.allowedIpRanges` (Azure Static Web Apps Standard) |
| `ALLOWED_TOKEN_HOSTS` | Runtime (SWA / Docker / `.env`) | Comma-separated extra HTTPS hostnames allowed by `/api/oidc/token` (`*.ciamlogin.com` and `login.microsoftonline.com` are always allowed) |
| `VITE_HOST`, `VITE_PORT` | `.env` | Local dev host and port (defaults: `localhost`, `3000`) |
| `VITE_SSL_CERT`, `VITE_SSL_KEY` | `.env` | Local HTTPS certificate and key, required by `npm start` (defaults: `testapp-cert.pem`, `testapp-key.pem`) |

> [!WARNING]
> Never put an OIDC `client_secret` in `.env`, `.env.production`, or saved profiles. Confidential secrets are entered at runtime and kept strictly in browser memory.

## Security defaults

- **Locked down by default:** All registration scripts set **Assignment required = Yes** (`appRoleAssignmentRequired = $true`) on the Enterprise Applications so real customers cannot sign into a diagnostic app. Pass `-AllowAllUsers` only in disposable lab tenants.
- **Preview before write:** Registration scripts run read-only until you pass `-Apply` and type the tenant's default domain to confirm, saving before-state snapshots to `.registration-history/`.
- **Zero server-side token storage:** `/api/sso` and `/api/slo` hand off payloads directly to browser `sessionStorage` using a one-time CSP-nonce page with `Cache-Control: no-store`.
- **Redacted exports:** Use **Redacted Export** before sharing diagnostic JSON in tickets. See [SECURITY.md](../SECURITY.md).
