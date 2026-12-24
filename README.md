# SSO Test App for Entra External ID

*Sign in as a test customer and see what Entra sends your app.*

SSO Test App lets you try a sign-in with OpenID Connect (OIDC) or SAML 2.0. You can see who signed in, whether the response reports MFA, and which groups, roles and custom attributes came through. Change a setting in Entra, sign in again and compare the two results side by side.

Run it on your computer or host a copy for your team in Azure or Docker. You can also decode a token or SAML response in your browser without sending it to a third-party site.

| Start a sign-in | See what came back |
| --- | --- |
| ![Home page with OIDC and SAML ready and a sign-in button for each protocol](docs/images/home.webp) | ![Sign-in results for Maya Chen showing MFA, three groups and a Gold loyalty tier](docs/images/sign-in-results.webp) |

The screenshots show a fictional customer and a simulated sign-in.

<!-- Shared with the READMEs of the other two tools. Change all three together. -->
These are independent open-source projects by Patience0, not affiliated with, sponsored by, or endorsed by Microsoft.

## Three tools for Entra External ID

Microsoft Entra External ID signs customers in to your apps. Running it is harder: some everyday jobs are missing from the admin center, and customers get no page of their own. These three tools fill those gaps. Use one, or all of them.

![Administrators run the tenant with Tools for Entra External ID. Customers manage their account in Account Portal. Developers and support check sign-in with SSO Test App.](docs/images/eeid-tools-family.svg)

Get them here: [Tools for Entra External ID](https://github.com/patience0io/eeid-tools) ("Tools" below), [Account Portal](https://github.com/patience0io/eeid-tools-account-portal) and [SSO Test App](https://github.com/patience0io/eeid-tools-sso-test-app).

| What External ID lacks today | What helps |
| --- | --- |
| [Passkeys only work](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey) for customers who have a password | **Tools** moves customers from emailed codes to a password. **Account Portal** can let them ask for it. |
| [No page to add or remove passkeys](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey). Microsoft tells you to build one | **Account Portal** is that page. |
| No profile page for customers. Microsoft offers [a tutorial](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-web-app-node-edit-profile-prepare-app) | **Account Portal** has an optional one. You choose the fields, read-only or editable. |
| No page where customers change their username or sign-in email | **Account Portal** has an optional one, with MFA and a code to the new address. |
| No dynamic groups | **Tools** keeps groups in step with attributes, once or on a schedule. |
| Custom attribute values don't show on a user in the admin center | **Tools** shows and edits them, for one customer or many. |
| [Bulk create](https://learn.microsoft.com/en-us/entra/identity/users/users-bulk-add) is made for employee accounts | **Tools** creates and updates customers from a CSV, with custom attributes. |
| MFA is easy to get wrong. The [second factors that work](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers) depend on how each customer signs in | **Tools** checks every app before you require MFA. **SSO Test App** shows if a sign-in used it. |
| [Backup and Recovery](https://learn.microsoft.com/en-us/entra/backup/overview) doesn't cover external tenants | **Tools** saves your settings, shows what changed and can put many of them back. |
| The built-in [user flow test](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-test-user-flows) doesn't support SAML apps | **SSO Test App** tests SAML and OIDC, and explains every claim. |

We last checked these in December 2026. Microsoft adds features often, so check its [feature list](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-supported-features-customers) too. The tools can't lift Microsoft's limits. For example, customers who sign in with Google still can't use passkeys. Moving customers to a password usually gives them a new account, so test it first.
<!-- End of the shared section. -->

## Pick your scenario

Download the source from [Releases](https://github.com/patience0io/eeid-tools-sso-test-app/releases) and extract it, or clone the latest source. Run the guide's commands from the project root.

```sh
git clone https://github.com/patience0io/eeid-tools-sso-test-app.git
cd eeid-tools-sso-test-app
```

The app works with both Entra External ID and Entra ID workforce tenants. Register only the protocols you want to test. To test both, create separate OIDC and SAML registrations and keep **Assignment required** set to **Yes** on both enterprise applications.

| Scenario | Works for | Setup time | Guide |
| --- | --- | --- | --- |
| **Offline token decoding** | Paste a raw JWT, SAML assertion, or AADSTS error locally. No Entra registration needed. | 5 min | Steps 1 and 2 of the [local lab guide](docs/LAB.md) |
| **Local workstation** | Full OIDC + SAML 2.0 + SLO, Graph `/me`, claim diff, and offline decoder, for you alone | 10 min | [Local lab guide](docs/LAB.md) |
| **Shared team lab on Azure Static Web Apps** *(recommended for teams)* | Full OIDC + SAML 2.0 + SLO, built-in HTTPS, mobile MFA, custom domains, 1-click team defaults | 15 min | [Cloud guide — Static Web Apps](docs/CLOUD.md#option-1-azure-static-web-apps-recommended) |
| **Self-hosted container (Docker / Container Apps / App Service)** | Full OIDC + SAML 2.0 + SLO inside your own container host or private VNet | 15 min | [Cloud guide — Docker](docs/CLOUD.md#option-2-docker-azure-container-apps-or-app-service) |

> [!TIP]
> **Why does the local app need a certificate?** Entra accepts only `https://` addresses for SAML, even on `localhost`. One script creates the certificate, and you run it once a year.

## What this implements

- **Guided Home (`#/`):** Status chips showing OIDC/SAML readiness, one-click **Sign in with OIDC** and **Sign in with SAML 2.0** using saved defaults, and direct magic links (`/?signin=oidc`, `/?signin=saml`).
- **Plain-English Sign-in Results (`#/results`):** Opens with who signed in, protocol, MFA status (`amr`), custom user flow attributes (`extension_*`), group count (with automatic **group overage** detection), token lifetime, and one-click **Sign out** (OIDC logout or SAML SLO). Full validation checks, searchable claims, cryptographic verification, and raw JWT/XML expand underneath.
- **OIDC / OAuth 2.0 testing:** Public SPA (**Auth Code + PKCE `S256`**) and Confidential Web (**Client Secret**, held in memory only via stateless `/api/oidc/token`), `fragment` / `query` / `form_post`, automatic OIDC Discovery, MFA step-up presets, request inspection before redirect, JWKS/PEM signature verification, refresh token tests, and Graph `/me` probes.
- **SAML 2.0 testing:** SP-Initiated (`HTTP-Redirect` and `HTTP-POST`), IdP-Initiated, SP-Initiated and IdP-Initiated **Single Logout (SLO)**, multi-valued attribute parsing, embedded X.509 certificate inspection, Federation Metadata thumbprint matching, and downloadable SP Metadata XML (`sp-metadata.xml`). The app does not verify SAML XML signatures yet, and the results page says so.
- **Tools (`#/tools`):** Custom Sign-in Builder, **Offline Token Decoder** (JWT, SAML XML, AADSTS errors), and **Trace & Claim Diff** to compare claims side-by-side across runs and export redacted or full diagnostics.
- **Fluent 2 theme & Entra branding:** Light, Dark, and System themes built from `@fluentui/tokens`, plus drop-in [company branding](branding/README.md).

## How it fits together

The browser UI does all token decoding, JWT signature verification, and claim diffing locally. Three tiny, stateless API routes—`/api/sso`, `/api/slo`, and `/api/oidc/token`—handle HTTP `POST` callbacks (SAML and OIDC `form_post`) and confidential token exchanges without storing or logging tokens.

The exact same code runs in all three environments: Vite dev middleware (`npm start`), standalone Node/Docker (`server/standalone.js`), and Azure Static Web Apps Functions (`api/`). [Architecture](docs/ARCHITECTURE.md) explains each route, what protects it, and where data lives.

## Guides

| Guide | Use it for |
| --- | --- |
| [Local lab guide](docs/LAB.md) | Start-to-finish workstation setup: local certificate, Entra registration, test flows, and cleanup |
| [Cloud deployment guide](docs/CLOUD.md) | Start-to-finish shared team deployment on Azure Static Web Apps or Docker / Container Apps / App Service |
| [Architecture](docs/ARCHITECTURE.md) | Components, stateless handoff, SSRF-guarded token proxy, data boundaries, and security headers |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Common startup, Entra registration, `AADSTS50105`, SAML HTTPS, custom domain, and certificate fixes |
| [Azure infrastructure](infra/README.md) | Bicep template parameters and outputs for Azure Static Web Apps |
| [Optional branding](branding/README.md) | Drop in your Entra company branding files to match your sign-in pages |

## Configuration

You can enter non-secret tenant defaults in the UI (**Setup Guide** or **Home -> Edit defaults**) or bake them into environment files so every tester gets one-click **Sign in** automatically.

- **Local development (`npm start`):** reads `.env` (copy from [`.env.example`](.env.example)).
- **Production builds (`npm run build`):** reads `.env.production` and `.env.production.local` (copy from [`.env.production.example`](.env.production.example)). Production builds ignore `.env` so local lab values never leak into deployed bundles.

| Variable | Where | Purpose |
| --- | --- | --- |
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
- **Redacted exports:** Use **Redacted Export** before sharing diagnostic JSON in tickets. See [SECURITY.md](SECURITY.md).

## Local checks

```powershell
npm run lint
npm test
Invoke-Pester ./scripts/Registration.Tests.ps1
npm run build
```

`npm test` covers OIDC/SAML parsing, claim summaries, validation rules, stateless handoff escaping, SSRF blocking, and production CSP checks. `Registration.Tests.ps1` runs the Entra registration scripts against a fake Microsoft Graph, in Pester 3.4 (built into Windows) or later. CI runs these checks on every pull request, compiles the Bicep template, tests the Docker image, and scans for secrets and real tenant details.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the ground rules and how to test a change, and [CHANGELOG.md](CHANGELOG.md) for what changed.

## Support

Questions, bug reports, and suggestions are welcome in [Issues](https://github.com/patience0io/eeid-tools-sso-test-app/issues). This project is maintained on a best-effort basis, and support is not guaranteed. Report security issues privately as described in [SECURITY.md](SECURITY.md).

You run your own copy. Watch the repository for releases and follow the [release and upgrade guide](docs/releasing.md) to pick up security fixes.

## License

SSO Test App for Entra External ID is free and open source under the [Microsoft Public License (Ms-PL)](LICENSE), including for commercial use. It is provided as-is, without warranty. Copyright Patience0 LLC; see [NOTICE.md](NOTICE.md).

Three files started from a Microsoft sample and remain under the MIT License; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The Patience0 name is covered by [TRADEMARKS.md](TRADEMARKS.md).
