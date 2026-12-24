# Local lab guide

Complete these steps in order to run SSO Test App on your workstation. Use a disposable external tenant (or synthetic test accounts) and never share unredacted token exports.

The app runs at `https://localhost:3000` with everything available: OIDC, SAML 2.0, Single Logout, and the offline tools. Entra accepts only `https://` addresses for SAML, so you create a local certificate once.

Want a shared URL for QA, teammates, mobile MFA, or no local certificate? Follow the [Cloud deployment guide](CLOUD.md) instead.

## Prerequisites

- **Node.js 22.12 or later**
- **A Microsoft Entra External ID tenant** (or Entra ID Workforce tenant — pass `-AllowWorkforce` to scripts)
- **A synthetic test user** in that tenant
- **For automated PowerShell registration (optional):** Windows PowerShell with `Microsoft.Graph.Authentication` (`Install-Module Microsoft.Graph.Authentication -Scope CurrentUser`), and **Application Administrator** (plus **Privileged Role Administrator** or **Global Administrator** when using `-GrantConsent`)
- **On Windows:** Git for Windows or OpenSSL, which the certificate script uses. You don't need administrator rights.
- **On macOS or Linux:** [mkcert](https://github.com/FiloSottile/mkcert)

## 1. Create the local certificate

You do this once a year. On Windows:

```powershell
npm install
.\scripts\New-LocalTestAppCert.ps1 -TrustCertificate
```

Windows asks you to confirm that you trust the new certificate. Choose **Yes**. It is only for `localhost`, is valid for one year, and is stored for your user account only.

On macOS or Linux:

```bash
npm install
mkcert -install
mkcert -cert-file testapp-cert.pem -key-file testapp-key.pem localhost
```

Both create `testapp-cert.pem` and `testapp-key.pem` in the repository root. Git ignores them. Keep the key private.

## 2. Start the app

```powershell
npm start
```

Open `https://localhost:3000`. If the certificate is missing or expired, `npm start` stops and prints the command to create one.

The three API routes (`/api/sso`, `/api/slo`, and `/api/oidc/token`) run in the same process, so you don't need a second terminal or Azure Functions Core Tools.

> [!TIP]
> **Only decoding a token offline?** Stop here. Open **Tools -> Offline Token Decoder** (`https://localhost:3000/#/tools?tab=decoder`) and paste any JWT, SAML XML, or Entra error URL.

## 3. Register your test app(s) in Entra

Entra manages OIDC and SAML 2.0 as separate applications. Every PowerShell script below:

- Runs **read-only (preview)** until you pass `-Apply` and type the tenant's default domain
- Sets **Assignment required = Yes** by default so only assigned test accounts can sign in (pass `-AllowAllUsers` only in a disposable lab)
- Verifies the tenant is External ID (`CIAM`) by default (pass `-AllowWorkforce` for Workforce tenants)
- Saves before-state snapshots to `.registration-history/`

### Option A: Automated (PowerShell — recommended)

**Register both OIDC and SAML 2.0 in one run:**

```powershell
# 1. Preview
.\scripts\Register-TestAppBoth.ps1 -TenantId <tenant-id> -BaseUrl "https://localhost:3000"

# 2. Apply (add -UserFlowName "<flow>" to link an External ID user flow)
.\scripts\Register-TestAppBoth.ps1 -TenantId <tenant-id> -BaseUrl "https://localhost:3000" -GrantConsent -Apply
```

**Or register OIDC only:**

```powershell
# Public SPA (PKCE) — preview, then add -Apply
.\scripts\Register-TestAppOidc.ps1 -TenantId <tenant-id> -ClientType Spa -RedirectUri "https://localhost:3000/" -GrantConsent
.\scripts\Register-TestAppOidc.ps1 -TenantId <tenant-id> -ClientType Spa -RedirectUri "https://localhost:3000/" -GrantConsent -Apply
```

Add `-IncludeGraphRead` if you want to test the Graph `/me` probe from Sign-in Results, or use `-ClientType Web -RedirectUri "https://localhost:3000/api/sso" -CreateSecret` to test a confidential OIDC app with a 30-day client secret (printed once; never saved to disk).

**Or register SAML 2.0 only** *(omits `-EntityId` to default to `https://<tenant-default-domain>/eeid-sso-test-app` and grants `User.Read` consent to prevent `AADSTS650056`)*:

```powershell
.\scripts\Register-TestAppSaml.ps1 -TenantId <tenant-id> -ReplyUrl "https://localhost:3000/api/sso" -LogoutUrl "https://localhost:3000/api/slo" -GrantConsent
.\scripts\Register-TestAppSaml.ps1 -TenantId <tenant-id> -ReplyUrl "https://localhost:3000/api/sso" -LogoutUrl "https://localhost:3000/api/slo" -GrantConsent -Apply
```

Record the printed **Application (client) ID** (OIDC), **Entity ID** (SAML), **Tenant ID**, and **Tenant subdomain**.

### Option B: Manual (Entra admin center)

Open **Setup Guide -> Step 2 -> Manual** inside the running app to copy exact URLs for your current host or download `eeid-sso-test-app-sp-metadata.xml`:

- **OIDC (Public SPA):** Create a single-tenant app registration -> **Single-page application** redirect URI `https://localhost:3000/`. Add delegated `openid`, `profile`, `email`, `offline_access` (and `User.Read` optionally), grant admin consent, and link to your user flow.
- **OIDC (Confidential Web):** Add **Web** redirect URI `https://localhost:3000/api/sso` and create a short-lived client secret.
- **SAML 2.0:** Create a non-gallery **Enterprise Application** -> **Single sign-on -> SAML** -> upload the downloaded SP Metadata XML (or enter Identifier `https://<tenant>.onmicrosoft.com/eeid-sso-test-app`, Reply URL `https://localhost:3000/api/sso`, Logout URL `https://localhost:3000/api/slo`), generate a token signing certificate, add delegated Microsoft Graph `User.Read` with admin consent under **App registrations -> API permissions**, and link to your user flow.
- On both Enterprise Applications, verify **Properties -> Assignment required?** is set to **Yes**.

## 4. Assign your test account

Because **Assignment required = Yes** is enabled by default, sign-in will fail with `AADSTS50105` until you assign your test user:

1. In the Entra admin center, open **Enterprise applications**.
2. Open your **OIDC** test app -> **Users and groups** -> **Add user/group** -> select your test user.
3. Repeat for your **SAML 2.0** test app (if registered).

## 5. Connect the app

Choose either method:

**Quickest (in the browser):**

1. Open **Setup Guide** (`#/setup`) -> **Step 3 · Save Your Defaults** (or click **I already have my IDs — connect now** on Home).
2. Enter your Tenant type, Tenant subdomain (for example `contoso`), Tenant ID, OIDC Client ID, and SAML Entity ID.
3. Click **Save defaults to this browser**.

**Persist across browsers via `.env`:**

1. Copy `.env.example` to `.env`:
   ```powershell
   copy .env.example .env
   ```
2. Fill in the non-secret `VITE_DEFAULT_*` values (or copy the generated snippet from **Setup Guide -> Step 3 -> Local (.env)**).
3. Restart `npm start`.

Return to **Home** (`#/`). Your readiness chips should turn green (`OIDC: Ready` and `SAML: Ready`).

## 6. Exercise the test flows

Use a private browser window with your assigned test account:

1. **One-click OIDC sign-in:** On **Home**, click **Sign in with OIDC**. Complete sign-in and MFA.
2. **Review plain-English results:** On **Sign-in Results** (`#/results`), confirm the user banner, protocol chip, MFA status (`amr`), custom `extension_*` attributes, and group count.
3. **Verify cryptography:** Expand **Technical Actions: Signature Verify, Refresh & API Probes** and click **Verify Signature via JWKS** to verify the ID token signature in-browser.
4. **Optional — Confidential Web OIDC:** Open **Tools -> Custom Sign-in Builder**, switch to Confidential client, launch sign-in, and enter your client secret when prompted on the Results page (kept strictly in memory).
5. **SAML 2.0 & SLO:** Return to **Home** and click **Sign in with SAML 2.0**. Confirm the parsed SAML attributes and embedded X.509 certificate details, then click **Sign out** to exercise SAML Single Logout (`LogoutRequest` -> `/api/slo` `LogoutResponse`).
6. **Optional — Compare runs:** Sign in a second time (for example, OIDC vs. SAML, or before/after editing a claim mapping) and open **Tools -> Trace & Claim Diff** to see every added, removed, and changed claim side-by-side.

## 7. Clean up the lab

When you finish with a local lab:

1. Delete the test app registration(s) and Enterprise Application(s) in Entra.
2. Remove local config and history files: `.env` and `.registration-history/`.
3. Remove the local certificate:
   - Delete `testapp-cert.pem`, `testapp-key.pem`, and `testapp-cert.pfx`.
   - Remove the certificate named `EEID SSO Test App Lab (localhost)` from `Cert:\CurrentUser\My` and `Cert:\CurrentUser\Root`. On macOS or Linux, run `mkcert -uninstall` if you use mkcert for nothing else.
