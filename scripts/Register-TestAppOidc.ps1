<#
.SYNOPSIS
    Register or update an OIDC/OAuth 2.0 test app for SSO Test App for Entra External ID.

.DESCRIPTION
    Creates or updates a single-tenant OIDC application (Spa with PKCE or Web confidential client)
    in a Microsoft Entra External ID (CIAM) tenant (or Entra Workforce when -AllowWorkforce is set).
    Preview by default; pass -Apply and confirm the tenant default domain to write.

.PARAMETER TenantId
    Target Entra tenant ID GUID.

.PARAMETER ClientType
    Spa (Public PKCE — default) or Web (Confidential client with optional client secret).

.PARAMETER RedirectUri
    Redirect URI for the test app. Defaults to https://localhost:3000/ (Spa) or https://localhost:3000/api/sso (Web form_post).

.PARAMETER DisplayName
    Application display name.

.PARAMETER ClientId
    Existing Application (client) ID GUID to update. Omit when creating a new registration.

.PARAMETER UserFlowName
    Optional Entra External ID customer user flow display name to link to this app.

.PARAMETER GrantConsent
    Grant tenant-wide admin consent for openid, profile, email, and offline_access (plus User.Read if -IncludeGraphRead).

.PARAMETER IncludeGraphRead
    Also request Microsoft Graph User.Read for testing the Graph /me probe in Sign-in Results.

.PARAMETER CreateSecret
    For -ClientType Web only: create a short-lived (30-day) client secret and display it once.

.PARAMETER AllowWorkforce
    Allow running against an Entra Workforce (AAD) tenant in addition to External ID (CIAM).

.PARAMETER AllowAllUsers
    Disable "Assignment required" on the Enterprise Application so any user in the directory can sign in.
    By default, Assignment required is set to Yes so only assigned admins/testers can use the test app.

.PARAMETER Apply
    Execute changes after typed tenant default domain confirmation.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [ValidateSet('Spa', 'Web')]
    [string]$ClientType = 'Spa',

    [string]$RedirectUri,

    [string]$DisplayName,

    [guid]$ClientId,

    [string]$UserFlowName,

    [switch]$GrantConsent,

    [switch]$IncludeGraphRead,

    [switch]$CreateSecret,

    [switch]$AllowWorkforce,

    [switch]$AllowAllUsers,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graphAppId = '00000003-0000-0000-c000-000000000000'
$base = 'https://graph.microsoft.com/v1.0'
. (Join-Path $PSScriptRoot 'Registration.Common.ps1')

if ($CreateSecret -and $ClientType -ne 'Web') {
    throw '-CreateSecret is only valid with -ClientType Web.'
}
if (-not $DisplayName) {
    $DisplayName = "EEID Tools - SSO Test App (OIDC $ClientType)"
}
if (-not $RedirectUri) {
    $RedirectUri = if ($ClientType -eq 'Web') { 'https://localhost:3000/api/sso' } else { 'https://localhost:3000/' }
}

$parsedRedirect = $null
if (-not [uri]::TryCreate($RedirectUri, [System.UriKind]::Absolute, [ref]$parsedRedirect) -or
    $parsedRedirect.Scheme -ne 'https') {
    throw "RedirectUri must start with https://: $RedirectUri"
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
$scopes = @('Organization.Read.All')
$scopes += if ($Apply) { 'Application.ReadWrite.All' } else { 'Application.Read.All' }
if ($GrantConsent -and $Apply) { $scopes += 'DelegatedPermissionGrant.ReadWrite.All' }
if ($UserFlowName) { $scopes += if ($Apply) { 'EventListener.ReadWrite.All' } else { 'EventListener.Read.All' } }

Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes $scopes -NoWelcome | Out-Null
try {
    $context = Get-MgContext
    if ($context.TenantId -ne $TenantId.ToString()) {
        throw "Connected tenant $($context.TenantId) does not match $TenantId."
    }

    $orgResponse = Invoke-GraphWithRetry -Method GET -Path 'organization?$select=id,displayName,tenantType,verifiedDomains'
    $tenant = @($orgResponse.value)[0]
    if (-not $tenant -or $tenant.id -ne $TenantId.ToString()) {
        throw 'Unable to verify target tenant.'
    }
    if ($tenant.tenantType -ne 'CIAM' -and -not $AllowWorkforce) {
        throw "Tenant type is '$($tenant.tenantType)', not CIAM. Pass -AllowWorkforce to register in a Workforce tenant."
    }
    $defaultDomain = (@($tenant.verifiedDomains) | Where-Object { $_.isDefault } | Select-Object -First 1).name
    if (-not $defaultDomain) { throw 'Cannot verify tenant default domain.' }
    $sub = Get-TenantSubdomain $tenant.verifiedDomains

    $graphSpResult = Invoke-GraphWithRetry -Method GET -Path "servicePrincipals?`$filter=appId eq '$graphAppId'&`$select=id,oauth2PermissionScopes"
    $graphSp = @($graphSpResult.value)[0]
    if (-not $graphSp) { throw 'Microsoft Graph service principal was not found.' }

    $wantedScopes = @('openid', 'profile', 'email', 'offline_access')
    if ($IncludeGraphRead) { $wantedScopes += 'User.Read' }
    $resourceAccess = @(
        foreach ($s in $wantedScopes) {
            $match = @($graphSp.oauth2PermissionScopes) | Where-Object { $_.value -ceq $s -and $_.isEnabled } | Select-Object -First 1
            if (-not $match) { throw "Permission $s not found on Microsoft Graph." }
            @{ id = $match.id; type = 'Scope' }
        }
    )

    $existing = $null
    if ($ClientId) {
        $lookup = Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=appId eq '$ClientId'&`$select=id,appId,displayName,signInAudience,spa,web,requiredResourceAccess,optionalClaims"
        $existing = @($lookup.value)[0]
        if (@($lookup.value).Count -ne 1 -or $existing.signInAudience -ne 'AzureADMyOrg') {
            throw "Expected one single-tenant application matching ClientId $ClientId."
        }
    } else {
        $escapedName = [uri]::EscapeDataString($DisplayName.Replace("'", "''"))
        $dups = Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=displayName eq '$escapedName'&`$select=id,appId,displayName"
        if (@($dups.value).Count -gt 0) {
            throw "An application named '$DisplayName' already exists ($($dups.value[0].appId)). Specify -ClientId to update it or pick a new -DisplayName."
        }
    }

    $assignmentRequired = -not $AllowAllUsers
    Write-Host "Tenant      : $($tenant.displayName) ($TenantId | $($tenant.tenantType) | $defaultDomain)"
    Write-Host "Application : $DisplayName (Type: $ClientType)"
    Write-Host "Redirect URI: $RedirectUri"
    Write-Host "Assignment  : $(if ($assignmentRequired) { 'Required (restricted to assigned users/groups)' } else { 'Open (-AllowAllUsers)' })"
    Write-Host "Scopes      : $($wantedScopes -join ', ')"
    if ($UserFlowName) { Write-Host "User flow   : $UserFlowName" }

    if (-not $Apply) {
        Write-Host ''
        Write-Host 'Preview only. Run again with -Apply to create or update the OIDC test app.'
        return
    }

    $answer = Read-Host "To apply these changes, type the tenant default domain exactly [$defaultDomain]"
    if ($answer.Trim() -cne $defaultDomain) {
        throw 'Confirmation failed. No changes made.'
    }

    $historyDir = Join-Path $PSScriptRoot '../.registration-history'
    New-Item -ItemType Directory -Force -Path $historyDir | Out-Null
    $logBase = Join-Path $historyDir "oidc-$([guid]::NewGuid())"
    @{ tenant = "$TenantId"; type = $ClientType; redirectUri = $RedirectUri; before = $existing } |
        ConvertTo-Json -Depth 15 | Set-Content -LiteralPath "$logBase.json" -Encoding utf8

    # Graph replaces these lists on PATCH, so keep what an existing app already has.
    $idTokenClaims = @(@($existing.optionalClaims.idToken) | Where-Object { $_ })
    foreach ($name in @('auth_time', 'amr')) {
        if ($name -notin @($idTokenClaims | ForEach-Object { $_.name })) {
            $idTokenClaims += @{ name = $name; essential = $false }
        }
    }
    $optionalClaims = @{ idToken = $idTokenClaims }
    foreach ($token in @('accessToken', 'saml2Token')) {
        $current = @(@($existing.optionalClaims.$token) | Where-Object { $_ })
        if ($current.Count -gt 0) { $optionalClaims[$token] = $current }
    }

    $appPayload = @{
        displayName = $DisplayName
        signInAudience = 'AzureADMyOrg'
        api = @{ requestedAccessTokenVersion = 2 }
        optionalClaims = $optionalClaims
        requiredResourceAccess = @(Merge-ResourceAccess $existing.requiredResourceAccess $graphAppId $resourceAccess)
    }
    if ($ClientType -eq 'Spa') {
        $appPayload.spa = @{ redirectUris = @($RedirectUri) }
    } else {
        $appPayload.web = @{ redirectUris = @($RedirectUri) }
    }

    if (-not $existing) {
        $existing = Invoke-GraphWithRetry -Method POST -Path 'applications' -Body $appPayload
        Write-Host "Created application: $($existing.appId)"
    } else {
        $patch = @{ optionalClaims = $optionalClaims; requiredResourceAccess = $appPayload.requiredResourceAccess }
        if ($ClientType -eq 'Spa') {
            $uris = @($existing.spa.redirectUris) + @($RedirectUri) | Select-Object -Unique
            $patch.spa = @{ redirectUris = @($uris) }
        } else {
            $uris = @($existing.web.redirectUris) + @($RedirectUri) | Select-Object -Unique
            $patch.web = @{ redirectUris = @($uris) }
        }
        Invoke-GraphWithRetry -Method PATCH -Path "applications/$($existing.id)" -Body $patch | Out-Null
        Write-Host "Updated application: $($existing.appId)"
    }

    $spLookup = Invoke-GraphWithRetry -Method GET -Path "servicePrincipals?`$filter=appId eq '$($existing.appId)'&`$select=id,appId,appRoleAssignmentRequired"
    $sp = @($spLookup.value)[0]
    if (-not $sp) {
        $sp = Invoke-GraphWithRetry -Method POST -Path 'servicePrincipals' -Body @{
            appId = $existing.appId
            accountEnabled = $true
            appRoleAssignmentRequired = $assignmentRequired
        }
        Write-Host "Created enterprise app (service principal): $($sp.id) (Assignment required: $assignmentRequired)"
    } elseif ($sp.appRoleAssignmentRequired -ne $assignmentRequired) {
        Invoke-GraphWithRetry -Method PATCH -Path "servicePrincipals/$($sp.id)" -Body @{
            appRoleAssignmentRequired = $assignmentRequired
        } | Out-Null
        Write-Host "Updated enterprise app (service principal): $($sp.id) (Assignment required: $assignmentRequired)"
    }

    if ($GrantConsent) {
        $existingGrant = Invoke-GraphWithRetry -Method GET -Path "oauth2PermissionGrants?`$filter=clientId eq '$($sp.id)' and resourceId eq '$($graphSp.id)' and consentType eq 'AllPrincipals'"
        $grant = @($existingGrant.value)[0]
        if ($grant) {
            $merged = ((@($grant.scope -split '\s+') + $wantedScopes) | Where-Object { $_ } | Select-Object -Unique) -join ' '
            Invoke-GraphWithRetry -Method PATCH -Path "oauth2PermissionGrants/$($grant.id)" -Body @{ scope = $merged } | Out-Null
        } else {
            Invoke-GraphWithRetry -Method POST -Path 'oauth2PermissionGrants' -Body @{
                clientId = $sp.id
                consentType = 'AllPrincipals'
                resourceId = $graphSp.id
                scope = ($wantedScopes -join ' ')
            } | Out-Null
        }
        Write-Host "Granted admin consent: $($wantedScopes -join ' ')"
    }

    if ($CreateSecret) {
        $secretRes = Invoke-GraphWithRetry -Method POST -Path "applications/$($existing.id)/addPassword" -Body @{
            passwordCredential = @{
                displayName = 'EEID Test App (30-day lab secret)'
                endDateTime = (Get-Date).ToUniversalTime().AddDays(30).ToString('o')
            }
        }
        Write-Warning "Client secret VALUE (shown once — never commit or store in profiles): $($secretRes.secretText)"
    }

    if ($UserFlowName) {
        $escapedFlow = [uri]::EscapeDataString($UserFlowName.Replace("'", "''"))
        $flows = Invoke-GraphWithRetry -Method GET -Path "identity/authenticationEventsFlows?`$filter=displayName eq '$escapedFlow'"
        $flow = @($flows.value)[0]
        if (@($flows.value).Count -ne 1) { throw "User flow '$UserFlowName' was not found." }
        $linked = Invoke-GraphWithRetry -Method GET -Path "identity/authenticationEventsFlows/$($flow.id)/conditions/applications/includeApplications"
        if (-not (@($linked.value) | Where-Object { $_.appId -eq $existing.appId })) {
            Invoke-GraphWithRetry -Method POST -Path "identity/authenticationEventsFlows/$($flow.id)/conditions/applications/includeApplications" -Body @{
                '@odata.type' = '#microsoft.graph.authenticationConditionApplication'
                appId = $existing.appId
            } | Out-Null
            Write-Host "Linked app to user flow '$UserFlowName'."
        }
    }

    $isCiam = $tenant.tenantType -eq 'CIAM'
    $authority = if ($isCiam) { "https://$sub.ciamlogin.com/$TenantId" } else { "https://login.microsoftonline.com/$TenantId" }
    $profileJson = [ordered]@{
        name = $DisplayName
        protocol = 'OIDC'
        tenantType = if ($isCiam) { 'ciam' } else { 'workforce' }
        tenantName = $sub
        tenantId = "$TenantId"
        clientType = if ($ClientType -eq 'Web') { 'confidential' } else { 'public' }
        clientId = $existing.appId
        scope = ($wantedScopes -join ' ')
        responseMode = if ($ClientType -eq 'Web' -and $RedirectUri.EndsWith('/api/sso')) { 'form_post' } else { 'fragment' }
        authorizationEndpoint = "$authority/oauth2/v2.0/authorize"
        tokenEndpoint = "$authority/oauth2/v2.0/token"
        jwksUri = "$authority/discovery/v2.0/keys"
        endSessionEndpoint = "$authority/oauth2/v2.0/logout"
    } | ConvertTo-Json -Depth 5

    Write-Host ''
    if ($assignmentRequired) {
        Write-Host 'Next step: Assign your admin/test account(s) under Enterprise Applications -> Users and groups before signing in.'
    }
    Write-Host 'Ready-to-import Test App profile JSON (save as .json and import under Tools -> Custom Sign-in Builder):'
    Write-Host $profileJson
} finally {
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
