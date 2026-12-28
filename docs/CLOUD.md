# Cloud deployment guide

Host one shared instance of SSO Test App over HTTPS so your whole identity/QA team can test OIDC, SAML 2.0, Single Logout (SLO), mobile MFA, and custom URL domains without local certificates.

Pick one of two hosting models and follow its steps from start to finish:

| | Option 1: Azure Static Web Apps *(start here)* | Option 2: Docker / Container Apps / App Service |
| --- | --- | --- |
| **Choose it when** | You want low-cost serverless hosting with built-in HTTPS and zero server maintenance | You already run containers, need private VNet hosting, or want your own reverse proxy / TLS |
| **What runs** | Static SPA (`build/`) + Node.js Azure Functions (`api/`) | Single minimal Node.js container (`server/standalone.js`, zero runtime dependencies) |
| **Built-in HTTPS** | Yes (`*.azurestaticapps.net` + optional custom domain) | Provided by Container Apps / App Service / your ingress (or `SSL_CERT`/`SSL_KEY`) |
| **Infrastructure template** | Included ([`infra/main.bicep`](../infra/main.bicep)) | Included ([`Dockerfile`](../Dockerfile)) |

Both options run the exact same UI and stateless API code.

## Before you deploy: understand `.env.production`

Production builds (`npm run build`) read **only** `.env.production` and `.env.production.local`—they deliberately ignore `.env` so local lab values cannot leak into deployed bundles.

Copy [`.env.production.example`](../.env.production.example) to `.env.production` when you want to:

- **Bake in non-secret tenant defaults** (`VITE_DEFAULT_TENANT_NAME`, `VITE_DEFAULT_TENANT_ID`, `VITE_DEFAULT_OIDC_CLIENT_ID`, `VITE_DEFAULT_SAML_ENTITY_ID`) so any teammate opens the URL and immediately sees working **Sign in with OIDC** and **Sign in with SAML 2.0** buttons.
- **Allow a custom Entra URL domain** (for example `VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com`) or additional non-Entra IdPs (`VITE_ALLOWED_CONNECT_ORIGINS` and `VITE_ALLOWED_FORM_ORIGINS`).
- **Apply your company branding** by dropping Entra branding assets into [`branding/`](../branding/README.md) before building.

> [!WARNING]
> Never place an OIDC `client_secret` in `.env.production`. Keep all values in `.env.production` strictly non-secret.

---

## Option 1: Azure Static Web Apps (recommended)

### Prerequisites

Check what you already have, and install anything missing before starting (open a **new terminal** after installing CLI tools so `PATH` refreshes):

| Tool / Access | Verify | Install if missing |
| --- | --- | --- |
| **Node.js 22.12+** (includes `npm` & `npx`) | `node -v` | Windows: `winget install OpenJS.NodeJS.LTS` · macOS: `brew install node@22` · or [nodejs.org](https://nodejs.org) |
| **Azure CLI (`az`)** + Bicep | `az version` | Windows: `winget install Microsoft.AzureCLI` · macOS: `brew install azure-cli` · or [Install Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli). Bicep installs automatically on first deploy (or run `az bicep install`). |
| **Azure Static Web Apps CLI** | *(runs via `npx`)* | No install needed when using `npx @azure/static-web-apps-cli`, or install globally with `npm install -g @azure/static-web-apps-cli`. |
| **Microsoft Graph PowerShell module** *(for registration scripts)* | `Get-Module -ListAvailable Microsoft.Graph.Authentication` | `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser` |
| **Azure & Entra access** | `az account show` | Sign in with `az login` and pick a subscription (`az account set --subscription "<name-or-id>"`) where you can create a Resource Group and Static Web App. In Entra, you need **Application Administrator** (plus **Privileged Role Administrator** or **Global Administrator** for `-GrantConsent`). |

> [!TIP]
> **Downloaded the repo as a ZIP on Windows?** PowerShell blocks downloaded scripts. Run `Unblock-File .\scripts\*.ps1` once in the project folder. If it still says that running scripts is disabled, run `Set-ExecutionPolicy -Scope Process RemoteSigned`, which lasts until you close the window.

### The quick way: one script

```powershell
.\scripts\Deploy-TestAppToAzure.ps1 -Apply
```

The script signs you in to Azure if needed, and offers to install Microsoft's Graph module. Then:

- **No `.env.production` yet:** it asks for your tenant, and optionally a custom sign-in domain and the IP addresses that may open the site. It saves the answers in that file. It also asks who may sign in: users, an existing security group or a new one. It gives them access to both apps, but doesn't save the names.
- **`.env.production` exists:** it uses the saved settings. It fills in empty ones, but never changes a value that is already there.

Either way, it lists every setting and waits for you to type `DEPLOY`. It then creates the site, registers both Entra apps with admin consent, builds the app with their IDs, uploads it, and checks that the new build is live.

Leave out `-Apply` for a preview that changes nothing. These options are also available:

| To | Use |
| --- | --- |
| Upload a newer version, without touching Entra | `-UpdateOnly -Apply` |
| Choose the tenant without being asked | `-TenantId <tenant-id>`, plus `-AllowWorkforce` for a workforce tenant |
| Let more users sign in | `-TestUser "<sign-in name, email or object ID>"`, with commas between several |
| Let a security group sign in | `-TestGroup "<name or object ID>"`, or `-NewTestGroup "<name>"` to create one. See [who may sign in](LAB.md#4-choose-who-may-sign-in) |
| Link both apps to a user flow now, instead of later in Entra | `-UserFlowName "<flow>"` |
| Create the site on the Standard plan, which costs money | `-Sku Standard` |
| Ignore the saved IP restrictions, which the Free plan doesn't support | `-SkipIpRestrictions` |
| Choose the names, region or subscription | `-SiteName`, `-ResourceGroup`, `-Location`, `-Subscription` |

An existing site keeps its plan and settings. To remove everything, use [the cleanup script](../README.md#remove-it). If you chose other names, pass the same `-SiteName`, `-ResourceGroup` and `-Subscription`.

### The manual way

Follow these steps instead if you want to run each part yourself.

### 1. Deploy the Azure Static Web App

Edit [`infra/main.parameters.json`](../infra/main.parameters.json):

- Set `staticWebAppName` to a globally unique name (for example `swa-eeid-test-contoso`).
- Set `skuName` to `Free` for a personal lab, or keep `Standard` for SLAs, custom domains, and team use.
- If you will test **confidential OIDC clients** against a custom URL domain (like `login.contoso.com`) or non-Entra IdP, set `allowedTokenHosts` to that comma-separated hostname list. (`*.ciamlogin.com` and `login.microsoftonline.com` are always allowed.)

Create the resource group and deploy:

```powershell
az group create --name rg-eeid-sso-test-app --location eastus2
az deployment group create `
  --resource-group rg-eeid-sso-test-app `
  --template-file infra/main.bicep `
  --parameters infra/main.parameters.json
```

Record the printed `defaultHostname` (for example `icy-river-012345678.5.azurestaticapps.net`). Your app URL is:

```text
https://<defaultHostname>
```

### 2. Register both OIDC and SAML 2.0 apps in Entra

Point both registrations at your new Static Web App origin. Preview first, then apply (add `-UserFlowName "<flow>"` to link an External ID user flow, or `-AllowWorkforce` for a Workforce tenant):

```powershell
.\scripts\Register-TestAppBoth.ps1 -TenantId <tenant-id> -BaseUrl "https://<defaultHostname>"
.\scripts\Register-TestAppBoth.ps1 -TenantId <tenant-id> -BaseUrl "https://<defaultHostname>" -GrantConsent -Apply
```

Record the printed **OIDC Client ID**, **SAML Entity ID**, **Tenant ID**, and **Tenant subdomain**.

### 3. Configure `.env.production` and build

Create `.env.production` from `.env.production.example` and fill in your non-secret defaults:

```env
VITE_DEFAULT_TENANT_TYPE=ciam
VITE_DEFAULT_TENANT_NAME=contoso
VITE_DEFAULT_TENANT_ID=<tenant-id>
VITE_DEFAULT_CUSTOM_DOMAIN=
VITE_DEFAULT_OIDC_CLIENT_ID=<oidc-client-id>
VITE_DEFAULT_SAML_ENTITY_ID=https://contoso.onmicrosoft.com/eeid-sso-test-app

VITE_ALLOWED_CONNECT_ORIGINS=https://*.ciamlogin.com https://login.microsoftonline.com https://graph.microsoft.com
VITE_ALLOWED_FORM_ORIGINS=https://*.ciamlogin.com https://login.microsoftonline.com
```

*(Leave the `VITE_DEFAULT_*` fields blank if you want a general-purpose multi-tenant test app where each user enters their own tenant in the UI.)*

Install dependencies for both the SPA and the managed Azure Functions API (`api/`), then build:

```powershell
npm ci
npm --prefix ./api install
npm run build
```

> [!IMPORTANT]
> Run `npm --prefix ./api install` before deploying with SWA CLI. `swa deploy` uploads `./api` as-is without installing packages, so omitting `api/node_modules` causes `/api/sso`, `/api/slo`, and `/api/oidc/token` to return HTTP `404`.

`npm run build` outputs `build/`, generates `build/staticwebapp.config.json` with validated CSP headers and `"apiRuntime": "node:22"`, and fails early if any CSP origin is invalid.

### 4. Deploy `build/` and `api/`

Fetch the deployment token and publish both the static SPA and the Node.js Functions API:

```powershell
$token = az staticwebapp secrets list `
  --name <staticWebAppName> `
  --resource-group rg-eeid-sso-test-app `
  --query "properties.apiKey" -o tsv

npx @azure/static-web-apps-cli deploy ./build --api-location ./api --swa-config-location ./build --api-language node --api-version 22 --deployment-token $token --env production
```

### 5. Assign your admin/test accounts

Both Enterprise Applications were created with **Assignment required = Yes**.

1. In the Entra admin center, open **Enterprise applications**.
2. Assign your admin/QA test accounts (or a dedicated test security group) under **Users and groups** on both the **OIDC** and **SAML 2.0** test apps.

### 6. Verify the deployment

Open `https://<defaultHostname>` in a private browser window:

1. Confirm Home shows `OIDC: Ready`, `SAML: Ready`, and `Hosted`.
2. Click **Sign in with OIDC**, complete sign-in, and confirm Sign-in Results + **Verify Signature via JWKS** succeed.
3. Return to Home, click **Sign in with SAML 2.0**, confirm SAML attributes and X.509 cert details appear, and click **Sign out** to verify SAML Single Logout (`/api/slo`).
4. Optional: bookmark magic links `https://<defaultHostname>/?signin=oidc` or `https://<defaultHostname>/?signin=saml` for one-click launches from runbooks or `eeid-tools`.

---

## Option 2: Docker, Azure Container Apps, or App Service

Use this path to run the app inside your own container platform, Kubernetes cluster, or private VNet.

### Prerequisites

- **Docker** (`docker --version`) — Windows: `winget install Docker.DockerDesktop` (or Rancher Desktop); macOS: `brew install --cask docker`; Linux: [Install Docker Engine](https://docs.docker.com/engine/install/).
- **Microsoft Graph PowerShell module** *(for registration scripts)* — `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser`, plus **Application Administrator** (and **Privileged Role Administrator** or **Global Administrator** for `-GrantConsent`) in Entra.
- **Container registry & host** (such as Azure Container Registry + Azure Container Apps or Azure App Service) with HTTPS ingress enabled.

### 1. Prepare `.env.production` (optional)

If you want baked-in defaults or custom CSP origins in the container image, create `.env.production` from `.env.production.example` before building. (You can also pass CSP and proxy settings as runtime environment variables—see Step 3.)

### 2. Build the container image

```powershell
docker build -t eeid-tools-sso-test-app .
```

The multi-stage [`Dockerfile`](../Dockerfile) builds `build/` in stage 1 and copies only `build/`, `server/`, `api/src/lib/`, and `scripts/production-config.js` into a non-root Node.js Alpine runtime image with zero runtime npm dependencies.

### 3. Run or deploy the container

**Local Docker smoke test:**

```powershell
docker run --rm -p 3000:3000 `
  -e ALLOWED_TOKEN_HOSTS="login.contoso.com" `
  eeid-tools-sso-test-app
```

This serves plain HTTP, which is enough to check that the container starts. SAML needs the HTTPS address from your ingress, or `SSL_CERT` and `SSL_KEY`.

**Runtime environment variables supported by `server/standalone.js`:**

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `HOST` | `0.0.0.0` | Bind address |
| `ALLOWED_TOKEN_HOSTS` | *(Entra defaults only)* | Comma-separated extra HTTPS hostnames permitted by `/api/oidc/token` |
| `VITE_DEFAULT_CUSTOM_DOMAIN` | *(empty)* | Bare custom sign-in domain (auto-added to both CSP and `/api/oidc/token`) |
| `VITE_ALLOWED_CONNECT_ORIGINS` | Entra + Graph | Runtime CSP `connect-src` HTTPS origins |
| `VITE_ALLOWED_FORM_ORIGINS` | Entra | Runtime CSP `form-action` HTTPS origins |
| `SSL_CERT`, `SSL_KEY` | *(empty)* | Optional PEM paths for direct TLS termination when not behind an HTTPS ingress. Set both: the server stops at startup if either is missing. |

Push the image to your container registry (for example Azure Container Registry) and deploy to **Azure Container Apps** or **Azure App Service for Containers** with HTTPS ingress enabled on port `3000`.

### 4. Register Entra apps and verify

1. Run `Register-TestAppBoth.ps1` with `-BaseUrl "https://<your-container-hostname>"` (preview first, then `-GrantConsent -Apply`).
2. Assign your test accounts to both Enterprise Applications (**Users and groups**).
3. Open `https://<your-container-hostname>`, save defaults in **Setup Guide** (if not baked into `.env.production`), and test both **Sign in with OIDC** and **Sign in with SAML 2.0**.

---

## Custom URL domains and non-Entra IdPs

If your Entra External ID tenant uses a custom URL domain (such as `login.contoso.com`):

1. Set `VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com` in `.env.production` before `npm run build`. This automatically adds `https://login.contoso.com` to both `connect-src` and `form-action` in `staticwebapp.config.json`.
2. If you test **confidential OIDC clients** against that custom domain, also add `login.contoso.com` to `allowedTokenHosts` (Azure Static Web Apps app setting `ALLOWED_TOKEN_HOSTS`) or `-e ALLOWED_TOKEN_HOSTS="login.contoso.com"` (Docker).

To test arbitrary external HTTPS IdPs (outside Entra), set `VITE_ALLOWED_CONNECT_ORIGINS=https:` and `VITE_ALLOWED_FORM_ORIGINS=https:` in `.env.production`, and add the IdP hostname to `ALLOWED_TOKEN_HOSTS` if using confidential client exchange.

## Locking down a hosted instance

- **Keep `Assignment required = Yes`** on both Entra Enterprise Applications so real customers cannot sign into a diagnostic app.
- **Restrict inbound IPs (Azure Static Web Apps Standard):** Set `VITE_ALLOWED_IP_RANGES` in `.env.production` to your home/office/VPN CIDR(s) (for example `203.0.113.42/32,198.51.100.0/24`, up to 25 entries) and rebuild + redeploy. Because OIDC and SAML HTTP-POST run through *your browser*, Entra never connects directly to your Static Web App—so everyone outside your IP list gets HTTP `403` (even on `/api/sso`, `/api/slo`, and `/api/oidc/token`) while SSO testing keeps working normally.
  - *Want Azure Portal GUI IP controls without redeploying?* Either put **Azure Front Door** in front (set `VITE_ALLOWED_IP_RANGES=AzureFrontDoor.Backend` once and edit WAF IP rules in the Portal), or deploy Option 2 on **Azure Container Apps / App Service**, which both have native Portal IP restriction blades.
- **Use synthetic test accounts**—avoid signing in with production customer accounts or sharing unredacted exports.
- **Watch releases and redeploy** periodically to pick up dependency and security updates.
