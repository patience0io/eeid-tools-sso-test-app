# Azure Static Web Apps Infrastructure (`infra/`)

Deploys an Azure Static Web App ready to host the compiled Fluent SPA (`build/`) and its stateless Node.js Azure Functions API (`api/`). For the full start-to-finish walkthrough (including Entra registration and `.env.production`), see the [Cloud deployment guide](../docs/CLOUD.md#option-1-azure-static-web-apps-recommended).

## Parameters (`infra/main.parameters.json`)

| Parameter | Default | Purpose |
| --- | --- | --- |
| `staticWebAppName` | `swa-eeid-sso-test-app-lab` | Globally unique Azure Static Web App name |
| `location` | `eastus2` | Supported SWA region (`westus2`, `centralus`, `eastus2`, `westeurope`, `eastasia`) |
| `skuName` | `Standard` | `Free` for personal labs, or `Standard` for SLAs, custom domains, and IP/Private Endpoint restrictions |
| `allowedTokenHosts` | `""` | Optional comma-separated extra HTTPS hostnames permitted by `/api/oidc/token` (for example `login.contoso.com`). `*.ciamlogin.com` and `login.microsoftonline.com` are always allowed. |

## Deploy

`.\scripts\Deploy-TestAppToAzure.ps1` does everything on this page in one command. See the [cloud guide](../docs/CLOUD.md#the-quick-way-one-script). To run each step yourself:

```powershell
az group create --name rg-eeid-sso-test-app --location eastus2
az deployment group create `
  --resource-group rg-eeid-sso-test-app `
  --template-file infra/main.bicep `
  --parameters infra/main.parameters.json
```

Outputs printed by the deployment:

- `defaultHostname` — generated `*.azurestaticapps.net` hostname
- `oidcRedirectUri` — `https://<defaultHostname>/`
- `samlAcsUrl` — `https://<defaultHostname>/api/sso`
- `samlSloUrl` — `https://<defaultHostname>/api/slo`

## Publish `build/` and `api/`

Install dependencies for both the SPA and `./api` (SWA CLI uploads `./api` as-is without running `npm install`), build, and deploy:

```powershell
npm ci
npm --prefix ./api install
npm run build

$token = az staticwebapp secrets list `
  --name <staticWebAppName> `
  --resource-group rg-eeid-sso-test-app `
  --query "properties.apiKey" -o tsv

npx @azure/static-web-apps-cli deploy ./build --api-location ./api --swa-config-location ./build --api-language node --api-version 22 --deployment-token $token --env production
```

Then register your OIDC and SAML 2.0 apps against `https://<defaultHostname>` using `.\scripts\Register-TestAppBoth.ps1` and assign your admin/test accounts in Entra.
