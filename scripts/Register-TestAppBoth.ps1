<#
.SYNOPSIS
    Register BOTH the OIDC and SAML 2.0 Entra test apps for one SSO Test App instance.

.DESCRIPTION
    Convenience wrapper around Register-TestAppOidc.ps1 and Register-TestAppSaml.ps1.
    Points both Entra registrations at the same -BaseUrl (for example https://swa-eeid-test.azurestaticapps.net
    or https://localhost:3000) and enforces Assignment required = Yes by default.
    Preview by default; pass -Apply to write.

.PARAMETER TenantId
    Target Entra tenant ID GUID.

.PARAMETER BaseUrl
    Base HTTPS origin of your SSO Test App instance (no trailing slash). Defaults to https://localhost:3000.

.PARAMETER OidcClientType
    Spa (Public PKCE — default) or Web (Confidential client).

.PARAMETER SamlEntityId
    Optional custom SAML Identifier (Entity ID). Omit to default to
    https://<tenant-default-domain>/eeid-sso-test-app (always on a verified tenant domain).

.PARAMETER UserFlowName
    Optional Entra External ID customer user flow display name to link to both apps.

.PARAMETER GrantConsent
    Grant tenant-wide admin consent on the OIDC app.

.PARAMETER AllowWorkforce
    Allow running against an Entra Workforce (AAD) tenant in addition to External ID (CIAM).

.PARAMETER AllowAllUsers
    Disable "Assignment required" on both Enterprise Applications (leave off for real/staging tenants).

.PARAMETER Apply
    Execute changes after confirmation.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [string]$BaseUrl = 'https://localhost:3000',

    [ValidateSet('Spa', 'Web')]
    [string]$OidcClientType = 'Spa',

    [string]$SamlEntityId,

    [string]$UserFlowName,

    [switch]$GrantConsent,

    [switch]$AllowWorkforce,

    [switch]$AllowAllUsers,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$cleanBase = $BaseUrl.Trim().TrimEnd('/')
$parsed = $null
if (-not [uri]::TryCreate($cleanBase, [System.UriKind]::Absolute, [ref]$parsed) -or $parsed.Scheme -ne 'https') {
    throw "BaseUrl must be an HTTPS origin (e.g. https://localhost:3000 or https://swa-eeid-test.azurestaticapps.net): $BaseUrl"
}

$oidcRedirect = if ($OidcClientType -eq 'Web') { "$cleanBase/api/sso" } else { "$cleanBase/" }
$samlReplyUrl = "$cleanBase/api/sso"
$samlLogoutUrl = "$cleanBase/api/slo"

$shared = @{ TenantId = $TenantId }
if ($UserFlowName) { $shared.UserFlowName = $UserFlowName }
if ($AllowWorkforce) { $shared.AllowWorkforce = $true }
if ($AllowAllUsers) { $shared.AllowAllUsers = $true }
if ($Apply) { $shared.Apply = $true }

Write-Host '=== 1/2: OIDC / OAuth 2.0 Test App ==='
$oidcParams = @{} + $shared + @{
    ClientType = $OidcClientType
    RedirectUri = $oidcRedirect
}
if ($GrantConsent) { $oidcParams.GrantConsent = $true }
& (Join-Path $PSScriptRoot 'Register-TestAppOidc.ps1') @oidcParams

Write-Host ''
Write-Host '=== 2/2: SAML 2.0 Test App ==='
$samlParams = @{} + $shared + @{
    ReplyUrl = $samlReplyUrl
    LogoutUrl = $samlLogoutUrl
}
if ($GrantConsent) { $samlParams.GrantConsent = $true }
if (-not [string]::IsNullOrWhiteSpace($SamlEntityId)) {
    $samlParams.EntityId = $SamlEntityId
}
& (Join-Path $PSScriptRoot 'Register-TestAppSaml.ps1') @samlParams

Write-Host ''
Write-Host '=== Summary ==='
Write-Host "Base URL        : $cleanBase"
Write-Host "OIDC Redirect   : $oidcRedirect"
Write-Host "SAML Entity ID  : $(if ($SamlEntityId) { $SamlEntityId } else { 'https://<tenant-default-domain>/eeid-sso-test-app (printed above)' })"
Write-Host "SAML Reply/ACS  : $samlReplyUrl"
Write-Host "SAML Logout/SLO : $samlLogoutUrl"
if (-not $AllowAllUsers) {
    Write-Host 'Reminder        : Both Enterprise Apps have Assignment required = Yes. Assign your test account(s) in Entra before signing in.'
}
