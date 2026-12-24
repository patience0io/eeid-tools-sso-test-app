# Troubleshooting

Start with the failing hop: local startup, app registration, sign-in callback, token exchange, then browser headers.

## Local startup or build fails

- **"Found another Vite dev process for this project at https://localhost:3000/"**: Another `npm start` process is still running. Stop that terminal (or the existing Node process) and run `npm start` again.
- **"The local server needs an HTTPS certificate" or "The local HTTPS certificate expired"**: Run `.\scripts\New-LocalTestAppCert.ps1 -TrustCertificate` (or the `mkcert` command from the message), then `npm start` again.
- **`npm run build` rejects a CSP origin**: `scripts/production-config.js` rejects `http://` origins and `*` wildcards in `VITE_ALLOWED_CONNECT_ORIGINS` and `VITE_ALLOWED_FORM_ORIGINS`. Use `https://` origins (for example `https://login.contoso.com`) or `https:`.
- **`VITE_DEFAULT_CUSTOM_DOMAIN` error**: Pass a bare hostname only (for example `login.contoso.com`), without `https://` or a trailing slash.
- **Settings from `.env` didn't show up in a cloud deploy**: Production builds (`npm run build`) intentionally ignore `.env`. Put deployment defaults in `.env.production` (or `.env.production.local`) and rebuild.

## Sign-in fails with `AADSTS50105` (user is not assigned)

The registration scripts set **Assignment required = Yes** by default so real customers cannot sign into a test app.

> [!NOTE]
> When signing in with a passkey, Entra's hosted UI may show a generic *"We couldn't sign you in with your passkey."* screen even when the passkey succeeded and the real cause is `AADSTS50105`. Expand **Help -> Troubleshooting details** on the Entra error page to confirm.

1. In the Entra admin center, open **Enterprise applications**.
2. Open your OIDC or SAML test app -> **Users and groups** -> **Add user/group**.
3. Assign your admin/test account (or a test group) and try again.

*(Only pass `-AllowAllUsers` to registration scripts in disposable lab tenants.)*

## OIDC sign-in or token exchange fails

- **`AADSTS50011` (redirect URI mismatch)**:
  - Public SPA (`fragment` or `query`) requires `<origin>/` registered under the **Single-page application** platform (note the trailing slash).
  - Confidential Web (`form_post`) requires `<origin>/api/sso` registered under the **Web** platform.
- **Cross-origin / CORS error at `/oauth2/v2.0/token`**:
  - For a **Public SPA**, confirm the redirect URI is under **Single-page application** (not **Web**). Entra only returns CORS headers on `/token` for SPA registrations.
  - For a **Confidential Web** client, switch **Client Type** to `Confidential` in **Tools -> Custom Sign-in Builder** so the token exchange routes through `/api/oidc/token`.
- **`/api/oidc/token` returns HTTP 403 ("not in the allowed token endpoint list")**:
  - Add your custom Entra domain or external IdP hostname to `ALLOWED_TOKEN_HOSTS` (in `.env`, Azure Static Web Apps app settings / `infra/main.parameters.json`, or Docker `-e ALLOWED_TOKEN_HOSTS=...`).
  - Raw IP addresses, `localhost`, `.local`, `.internal`, and `http://` URLs are always blocked by the SSRF guard.
- **Access token shows as "Opaque / non-JWT token"**:
  - Expected when requesting Microsoft Graph scopes like `openid profile email User.Read`. Graph access tokens use a compact opaque format; inspect the **ID token** tab for claims, or request a custom API scope to see a JWT access token.
- **PowerShell script fails with "Tenant type is 'AAD', not CIAM"**:
  - Pass `-AllowWorkforce` when intentionally registering against an Entra ID Workforce tenant.

## SAML 2.0 or Single Logout (SLO) fails

- **Home shows `SAML: Needs HTTPS`**:
  - The page is open over `http://`, which happens when you open the container directly. Entra accepts only `https://` Reply and Logout URLs, so open the app through its HTTPS address, or set `SSL_CERT` and `SSL_KEY`.
- **`HostNameNotOnVerifiedDomain` when registering the SAML app**:
  - Microsoft Entra requires `https://` SAML Entity IDs (`identifierUris`) to use a verified domain in the tenant (such as `https://<tenant>.onmicrosoft.com/eeid-sso-test-app`) or `api://<tenant-id>/...`—unverified hosts like `*.azurestaticapps.net` or `localhost` are rejected. Omit `-EntityId` in `Register-TestAppSaml.ps1` to default to your tenant's verified default domain automatically; only **Reply URL** and **Logout URL** need to point to your app's host.
- **`AADSTS700016` (Application with identifier was not found)**:
  - Confirm **SAML Identifier (Entity ID)** in the app matches the Identifier URI on the Entra Enterprise Application exactly (default: `https://<tenant-default-domain>/eeid-sso-test-app`).
- **`AADSTS750054` or `AADSTS50107` / missing signing certificate**:
  - Confirm a SAML token signing certificate is active under **Enterprise applications -> Single sign-on -> SAML Certificates** (or re-run `Register-TestAppSaml.ps1` with `-ClientId`, which adds one only if the app has no unexpired signing certificate).
- **SAML assertion says "Encrypted assertion detected"**:
  - Entra token encryption is enabled on the Enterprise Application. Disable token encryption for diagnostic testing, or inspect the outer `<Response>` metadata.
- **SAML Single Logout (`Sign out`) does not return to `/api/slo`**:
  - Verify the **Logout URL** on the Entra SAML Enterprise Application is `<origin>/api/slo` (HTTPS).
- **`AADSTS650056` (Misconfigured application) on SAML sign-in**:
  - Add delegated Microsoft Graph `User.Read` under **App registrations -> your SAML app -> API permissions** and click **Grant admin consent** (or pass `-GrantConsent` to `Register-TestAppSaml.ps1` / `Register-TestAppBoth.ps1`).
- **HTTP 404 on `/api/sso` or `/api/slo` after deploying to Azure Static Web Apps**:
  - Run `npm --prefix ./api install` before `swa deploy` so `api/node_modules/@azure/functions` is uploaded with `./api`.
  - Pass `--swa-config-location ./build --api-language node --api-version 22` to `swa deploy` so SWA CLI uploads `build/staticwebapp.config.json` (which sets `"apiRuntime": "node:22"`).
- **HTTP 405 on `/api/sso`**:
  - `/api/sso` accepts `POST` only (`SAMLResponse` or OIDC `form_post`). Do not navigate to `/api/sso` directly in the browser address bar. (Receiving `405` on a `GET /api/sso` confirms the API function is running.)

## Custom URL domain or CSP blocks requests

- If browser DevTools reports a Content Security Policy violation on `connect-src` or `form-action` after deploying:
  - Set `VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com` (or add the `https://` origin to `VITE_ALLOWED_CONNECT_ORIGINS` and `VITE_ALLOWED_FORM_ORIGINS`) in `.env.production`.
  - Rebuild (`npm run build`) and redeploy so `build/staticwebapp.config.json` includes the origin.
  - For Docker (`server/standalone.js`), pass `VITE_DEFAULT_CUSTOM_DOMAIN` or `VITE_ALLOWED_*_ORIGINS` as container environment variables.

## Local HTTPS certificate issues

- **`OpenSSL was not found` when running `New-LocalTestAppCert.ps1`**:
  - Install Git for Windows (the script checks `C:\Program Files\Git\usr\bin\openssl.exe`) or OpenSSL on `PATH`.
- **Browser shows a certificate warning on `https://localhost:3000`**:
  - Re-run `.\scripts\New-LocalTestAppCert.ps1 -TrustCertificate`, choose **Yes** when Windows asks, then restart `npm start` and your browser.
