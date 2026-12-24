@description('Azure Static Web App name.')
param staticWebAppName string

@description('Azure region supported by Static Web Apps.')
@allowed([
  'westus2'
  'centralus'
  'eastus2'
  'westeurope'
  'eastasia'
])
param location string = 'eastus2'

@description('Static Web Apps SKU. Free works for personal labs; Standard adds SLAs and custom domains.')
@allowed([
  'Free'
  'Standard'
])
param skuName string = 'Standard'

@description('Optional comma-separated extra HTTPS hostnames allowed by /api/oidc/token confidential proxy (e.g. login.contoso.com). *.ciamlogin.com and login.microsoftonline.com are always allowed.')
param allowedTokenHosts string = ''

resource staticWebApp 'Microsoft.Web/staticSites@2023-12-01' = {
  name: staticWebAppName
  location: location
  sku: {
    name: skuName
    tier: skuName
  }
  properties: {
    stagingEnvironmentPolicy: 'Enabled'
    allowConfigFileUpdates: true
    provider: 'None'
  }
}

resource appSettings 'Microsoft.Web/staticSites/config@2023-12-01' = if (!empty(allowedTokenHosts)) {
  parent: staticWebApp
  name: 'appsettings'
  properties: {
    ALLOWED_TOKEN_HOSTS: allowedTokenHosts
  }
}

output staticWebAppId string = staticWebApp.id
output staticWebAppName string = staticWebApp.name
output defaultHostname string = staticWebApp.properties.defaultHostname
output oidcRedirectUri string = 'https://${staticWebApp.properties.defaultHostname}/'
output samlAcsUrl string = 'https://${staticWebApp.properties.defaultHostname}/api/sso'
output samlSloUrl string = 'https://${staticWebApp.properties.defaultHostname}/api/slo'
