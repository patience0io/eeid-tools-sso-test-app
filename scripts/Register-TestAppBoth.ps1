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

.PARAMETER UpdateExisting
    Update apps that already exist instead of stopping. Use it to add an address, or to finish a run that failed.

.PARAMETER PassThru
    Also return both profiles as objects, for use by another script.

.PARAMETER TestUser
    Users to assign to both apps, so that they can sign in. Use sign-in names, emails or object IDs. With
    -NewTestGroup, they become members of the group instead.

.PARAMETER TestGroup
    Name or object ID of an existing security group to assign to both apps. Its members don't change.

.PARAMETER NewTestGroup
    Name of a security group to create and assign to both apps.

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

    [switch]$UpdateExisting,

    [switch]$PassThru,

    [string[]]$TestUser,

    [string]$TestGroup,

    [string]$NewTestGroup,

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
if ($TestUser) { $shared.TestUser = $TestUser }
if ($TestGroup) { $shared.TestGroup = $TestGroup }
if ($NewTestGroup) { $shared.NewTestGroup = $NewTestGroup }
if ($AllowWorkforce) { $shared.AllowWorkforce = $true }
if ($AllowAllUsers) { $shared.AllowAllUsers = $true }
if ($UpdateExisting) { $shared.UpdateExisting = $true }
if ($PassThru) { $shared.PassThru = $true }
if ($Apply) { $shared.Apply = $true }

Write-Host '=== 1/2: OIDC / OAuth 2.0 Test App ==='
$oidcParams = @{} + $shared + @{
    ClientType = $OidcClientType
    RedirectUri = $oidcRedirect
}
if ($GrantConsent) { $oidcParams.GrantConsent = $true }
if ($NewTestGroup -and $Apply) {
    # The OIDC script creates the group, and the SAML script uses it by ID. A search by name could miss a new group.
    $oidcParams.PassThru = $true
    $oidcProfile = & (Join-Path $PSScriptRoot 'Register-TestAppOidc.ps1') @oidcParams
    if (-not $oidcProfile.testGroupId) { throw 'The OIDC script did not return the group.' }
    foreach ($name in @('NewTestGroup', 'TestUser')) { $shared.Remove($name) }
    $shared.TestGroup = $oidcProfile.testGroupId
    if ($PassThru) { $oidcProfile } else {
        Write-Host 'Ready-to-import Test App profile JSON (save as .json and import under Tools -> Custom Sign-in Builder):'
        Write-Host ($oidcProfile | Select-Object * -ExcludeProperty accessAdded, testGroupId | ConvertTo-Json -Depth 5)
    }
} else {
    & (Join-Path $PSScriptRoot 'Register-TestAppOidc.ps1') @oidcParams
}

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
Write-Host "SAML Entity ID  : $(if ($SamlEntityId) { $SamlEntityId } else { 'see "Entity ID" under 2/2 above' })"
Write-Host "SAML Reply/ACS  : $samlReplyUrl"
Write-Host "SAML Logout/SLO : $samlLogoutUrl"
if (-not $UserFlowName -and -not $AllowWorkforce) {
    Write-Host 'Optional        : To test customer sign-up, link both apps to a user flow in Entra: External Identities > User flows > your flow > Applications.'
}
if (-not $AllowAllUsers -and -not $TestUser -and -not $TestGroup -and -not $NewTestGroup) {
    Write-Host 'Reminder        : Both Enterprise Apps have Assignment required = Yes. Assign your test account(s) in Entra before signing in.'
}
