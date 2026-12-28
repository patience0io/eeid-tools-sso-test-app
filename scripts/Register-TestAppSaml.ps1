<#
.SYNOPSIS
    Register a SAML 2.0 Enterprise Application for SSO Test App for Entra External ID (DSInternals-inspired).

.DESCRIPTION
    Automates creating a SAML 2.0 application, enterprise service principal (preferredSingleSignOnMode = saml),
    Identifier (Entity ID), Reply URL (/api/sso), Logout URL (/api/slo), SAML token signing certificate,
    and optional Entra External ID user flow linkage using Microsoft Graph.
    Preview by default; pass -Apply and confirm the tenant default domain to write.

.PARAMETER TenantId
    Target Entra tenant ID GUID.

.PARAMETER EntityId
    Optional SAML Identifier (Entity ID) URI. When omitted, defaults to
    https://<tenant-default-domain>/eeid-sso-test-app (which uses the tenant's verified domain
    and avoids Entra's HostNameNotOnVerifiedDomain error). You may also pass api://<tenant-id>/<name>
    or a URI on another verified custom domain in the tenant.

.PARAMETER ReplyUrl
    SAML Assertion Consumer Service (ACS) Reply URL. Defaults to https://localhost:3000/api/sso.

.PARAMETER LogoutUrl
    SAML Single Logout (SLO) URL. Defaults to https://localhost:3000/api/slo.

.PARAMETER DisplayName
    Application display name.

.PARAMETER ClientId
    Existing Application (client) ID GUID to update. Omit when creating a new registration.

.PARAMETER UpdateExisting
    If an app with this display name already exists, update it instead of stopping. Its current addresses are kept.

.PARAMETER UserFlowName
    Optional Entra External ID customer user flow display name to link to this SAML app.

.PARAMETER GrantConsent
    Grant tenant-wide admin consent for Microsoft Graph User.Read (prevents AADSTS650056 on Graph-created SAML apps).

.PARAMETER SkipCertificate
    Never add a signing certificate. Without this switch, a one-year certificate is added only when the app has no unexpired one.

.PARAMETER TestUser
    Users to assign to the app, so that they can sign in. Use sign-in names, emails or object IDs. With
    -NewTestGroup, they become members of the group instead.

.PARAMETER TestGroup
    Name or object ID of an existing security group to assign to the app. Its members don't change.

.PARAMETER NewTestGroup
    Name of a security group to create and assign to the app.

.PARAMETER AllowWorkforce
    Allow running against an Entra Workforce (AAD) tenant in addition to External ID (CIAM).

.PARAMETER AllowAllUsers
    Disable "Assignment required" on the Enterprise Application so any user in the directory can sign in.
    By default, Assignment required is set to Yes so only assigned admins/testers can use the test app.

.PARAMETER PassThru
    Also return the profile as an object, for use by another script.

.PARAMETER Apply
    Execute changes after typed tenant default domain confirmation.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [string]$EntityId,

    [string]$ReplyUrl = 'https://localhost:3000/api/sso',

    [string]$LogoutUrl = 'https://localhost:3000/api/slo',

    [string]$DisplayName = 'EEID Tools - SSO Test App (SAML 2.0)',

    [guid]$ClientId,

    [switch]$UpdateExisting,

    [string]$UserFlowName,

    [switch]$GrantConsent,

    [switch]$SkipCertificate,

    [string[]]$TestUser,

    [string]$TestGroup,

    [string]$NewTestGroup,

    [switch]$AllowWorkforce,

    [switch]$AllowAllUsers,

    [switch]$PassThru,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graphAppId = '00000003-0000-0000-c000-000000000000'
$base = 'https://graph.microsoft.com/v1.0'
. (Join-Path $PSScriptRoot 'Registration.Common.ps1')

foreach ($check in @(
    @{ Name = 'ReplyUrl'; Value = $ReplyUrl },
    @{ Name = 'LogoutUrl'; Value = $LogoutUrl }
)) {
    $u = $null
    if (-not [uri]::TryCreate($check.Value, [System.UriKind]::Absolute, [ref]$u) -or
        $u.Scheme -ne 'https') {
        throw "$($check.Name) must start with https://: $($check.Value)"
    }
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
$scopes = @('Organization.Read.All')
$scopes += if ($Apply) { 'Application.ReadWrite.All' } else { 'Application.Read.All' }
if ($GrantConsent -and $Apply) { $scopes += 'DelegatedPermissionGrant.ReadWrite.All' }
if ($UserFlowName) { $scopes += if ($Apply) { 'EventListener.ReadWrite.All' } else { 'EventListener.Read.All' } }
$scopes += @(Get-AccessScopes $TestUser $TestGroup $NewTestGroup $Apply)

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
    $userReadScope = @($graphSp.oauth2PermissionScopes) | Where-Object { $_.value -ceq 'User.Read' -and $_.isEnabled } | Select-Object -First 1
    if (-not $userReadScope) { throw 'Permission User.Read not found on Microsoft Graph.' }

    if (-not [string]::IsNullOrWhiteSpace($EntityId)) {
        $EntityId = $EntityId.Trim().TrimEnd('/')
        $parsedEntity = $null
        if ([uri]::TryCreate($EntityId, [System.UriKind]::Absolute, [ref]$parsedEntity) -and $parsedEntity.Scheme -in @('http', 'https')) {
            $verifiedNames = @($tenant.verifiedDomains | ForEach-Object { $_.name.ToLowerInvariant() })
            $entityHost = $parsedEntity.Host.ToLowerInvariant()
            $isVerified = $false
            foreach ($vd in $verifiedNames) {
                if ($entityHost -eq $vd -or $entityHost.EndsWith(".$vd")) {
                    $isVerified = $true
                    break
                }
            }
            if (-not $isVerified) {
                Write-Warning "EntityId host '$entityHost' is not a verified domain in this tenant ($($verifiedNames -join ', ')). Microsoft Entra usually rejects unverified https:// identifierUris with HostNameNotOnVerifiedDomain. Omit -EntityId to default to https://$defaultDomain/eeid-sso-test-app, or use api://$TenantId/eeid-sso-test-app."
            }
        }
    }

    $existing = $null
    if ($ClientId) {
        $lookup = Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=appId eq '$ClientId'&`$select=id,appId,displayName,signInAudience,identifierUris,web,requiredResourceAccess"
        $existing = @($lookup.value)[0]
        if (@($lookup.value).Count -ne 1 -or $existing.signInAudience -ne 'AzureADMyOrg') {
            throw "Expected one single-tenant application matching ClientId $ClientId."
        }
    } else {
        $escapedName = [uri]::EscapeDataString($DisplayName.Replace("'", "''"))
        $dups = Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=displayName eq '$escapedName'&`$select=id,appId,displayName,signInAudience,identifierUris,web,requiredResourceAccess"
        $matching = @($dups.value)
        if ($matching.Count -gt 1 -and $UpdateExisting) {
            throw "$($matching.Count) applications are named '$DisplayName'. Specify -ClientId to choose one: $(($matching | ForEach-Object { $_.appId }) -join ', ')"
        }
        if ($matching.Count -gt 0 -and -not $UpdateExisting) {
            throw "An application named '$DisplayName' already exists ($($matching[0].appId)). Pass -UpdateExisting to update it, or pick a new -DisplayName."
        }
        if ($matching.Count -eq 1) {
            $existing = $matching[0]
            if ($existing.signInAudience -ne 'AzureADMyOrg') { throw "The existing application '$DisplayName' is not single-tenant." }
        }
    }

    $EntityId = Select-EntityId $EntityId.Trim() "https://$defaultDomain/eeid-sso-test-app" $existing

    # Look now, so that a wrong name stops the script before it changes anything.
    $access = Find-TestAccess $TestUser $TestGroup $NewTestGroup $tenant.verifiedDomains

    $assignmentRequired = -not $AllowAllUsers
    Write-Host "Action      : $(if ($existing) { "Update existing app $($existing.appId)" } else { 'Create new app' })"
    Write-Host "Tenant      : $($tenant.displayName) ($TenantId | $($tenant.tenantType) | $defaultDomain)"
    Write-Host "Application : $DisplayName (SAML 2.0)"
    Write-Host "Entity ID   : $EntityId"
    Write-Host "Reply (ACS) : $ReplyUrl"
    Write-Host "Logout (SLO): $LogoutUrl"
    if ($existing.web.logoutUrl -and $existing.web.logoutUrl -ne $LogoutUrl) {
        Write-Warning "An app can have only one logout URL. This replaces $($existing.web.logoutUrl)."
    }
    Write-Host "Assignment  : $(if ($assignmentRequired) { 'Required (restricted to assigned users/groups)' } else { 'Open (-AllowAllUsers)' })"
    if ($UserFlowName) { Write-Host "User flow   : $UserFlowName" }
    Write-AccessPlan $access

    if (-not $Apply) {
        Write-Host ''
        Write-Host 'Preview only. Run again with -Apply to create or update the SAML 2.0 test app.'
        return
    }

    Confirm-Domain $defaultDomain

    $historyDir = Join-Path $PSScriptRoot '../.registration-history'
    New-Item -ItemType Directory -Force -Path $historyDir | Out-Null
    $logBase = Join-Path $historyDir "saml-$([guid]::NewGuid())"
    @{ tenant = "$TenantId"; entityId = $EntityId; replyUrl = $ReplyUrl; logoutUrl = $LogoutUrl; before = $existing } |
        ConvertTo-Json -Depth 15 | Set-Content -LiteralPath "$logBase.json" -Encoding utf8

    $requiredResourceAccess = @(Merge-ResourceAccess $existing.requiredResourceAccess $graphAppId @{ id = $userReadScope.id; type = 'Scope' })
    if (-not $existing) {
        $existing = Invoke-GraphWithRetry -Method POST -Path 'applications' -Body @{
            displayName = $DisplayName
            signInAudience = 'AzureADMyOrg'
            identifierUris = @($EntityId)
            requiredResourceAccess = $requiredResourceAccess
            web = @{
                redirectUris = @($ReplyUrl)
                logoutUrl = $LogoutUrl
            }
        }
        Write-Host "Created SAML application: $($existing.appId)"
    } else {
        $uris = @($existing.identifierUris) + @($EntityId) | Select-Object -Unique
        $replies = @($existing.web.redirectUris) + @($ReplyUrl) | Select-Object -Unique
        Invoke-GraphWithRetry -Method PATCH -Path "applications/$($existing.id)" -Body @{
            identifierUris = @($uris)
            requiredResourceAccess = $requiredResourceAccess
            web = @{
                redirectUris = @($replies)
                logoutUrl = $LogoutUrl
            }
        } | Out-Null
        Write-Host "Updated SAML application: $($existing.appId)"
    }

    $spLookup = Invoke-GraphWithRetry -Method GET -Path "servicePrincipals?`$filter=appId eq '$($existing.appId)'&`$select=id,appId,preferredSingleSignOnMode,appRoleAssignmentRequired,keyCredentials,appRoles"
    $sp = @($spLookup.value)[0]
    if (-not $sp) {
        $sp = Invoke-GraphWithRetry -Method POST -Path 'servicePrincipals' -Body @{
            appId = $existing.appId
            accountEnabled = $true
            appRoleAssignmentRequired = $assignmentRequired
            tags = @('WindowsAzureActiveDirectoryCustomSingleSignOnApplication')
        }
        Write-Host "Created enterprise app (service principal): $($sp.id) (Assignment required: $assignmentRequired)"
    } elseif ($sp.appRoleAssignmentRequired -ne $assignmentRequired) {
        Invoke-GraphWithRetry -Method PATCH -Path "servicePrincipals/$($sp.id)" -Body @{
            appRoleAssignmentRequired = $assignmentRequired
        } | Out-Null
        Write-Host "Updated enterprise app (service principal): $($sp.id) (Assignment required: $assignmentRequired)"
    }

    if ($sp.preferredSingleSignOnMode -ne 'saml') {
        Invoke-GraphWithRetry -Method PATCH -Path "servicePrincipals/$($sp.id)" -Body @{
            preferredSingleSignOnMode = 'saml'
        } | Out-Null
        Write-Host 'Set preferredSingleSignOnMode = saml.'
    }

    if ($GrantConsent) {
        $existingGrant = Invoke-GraphWithRetry -Method GET -Path "oauth2PermissionGrants?`$filter=clientId eq '$($sp.id)' and resourceId eq '$($graphSp.id)' and consentType eq 'AllPrincipals'"
        $grant = @($existingGrant.value)[0]
        if ($grant) {
            $merged = ((@($grant.scope -split '\s+') + @('User.Read')) | Where-Object { $_ } | Select-Object -Unique) -join ' '
            Invoke-GraphWithRetry -Method PATCH -Path "oauth2PermissionGrants/$($grant.id)" -Body @{ scope = $merged } | Out-Null
        } else {
            Invoke-GraphWithRetry -Method POST -Path 'oauth2PermissionGrants' -Body @{
                clientId = $sp.id
                consentType = 'AllPrincipals'
                resourceId = $graphSp.id
                scope = 'User.Read'
            } | Out-Null
        }
        Write-Host 'Granted admin consent: User.Read'
    }

    $signingCerts = @(@($sp.keyCredentials) | Where-Object { $_ -and $_.usage -eq 'Sign' })
    $validCerts = @($signingCerts | Where-Object { [datetimeoffset]$_.endDateTime -gt [datetimeoffset]::UtcNow })
    if ($validCerts.Count -gt 0) {
        Write-Host 'Kept the existing SAML token signing certificate.'
    } elseif (-not $SkipCertificate) {
        # Graph rejects anything over three years by its own clock, so stay well under that limit.
        $cert = Invoke-GraphWithRetry -Method POST -Path "servicePrincipals/$($sp.id)/addTokenSigningCertificate" -Body @{
            displayName = "CN=$DisplayName"
            endDateTime = (Get-Date).ToUniversalTime().AddYears(1).ToString('o')
        }
        Write-Host "Created SAML token signing certificate (Thumbprint: $($cert.thumbprint))."
        if ($signingCerts.Count -gt 0) {
            # Entra can keep using the expired certificate until the new one is made active.
            Invoke-GraphWithRetry -Method PATCH -Path "servicePrincipals/$($sp.id)" -Body @{
                preferredTokenSigningKeyThumbprint = $cert.thumbprint
            } | Out-Null
            Write-Host 'Made the new certificate active.'
        }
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
            Write-Host "Linked SAML app to user flow '$UserFlowName'."
        }
    }

    $granted = Grant-TestAccess $access $sp

    $isCiam = $tenant.tenantType -eq 'CIAM'
    $samlBase = if ($isCiam) { "https://$sub.ciamlogin.com/$TenantId" } else { "https://login.microsoftonline.com/$TenantId" }
    $testAppProfile = [ordered]@{
        name = $DisplayName
        protocol = 'SAML'
        tenantType = if ($isCiam) { 'ciam' } else { 'workforce' }
        tenantName = $sub
        tenantId = "$TenantId"
        samlEntityId = $EntityId
        samlLoginUrl = "$samlBase/saml2"
        samlLogoutUrl = "$samlBase/saml2"
        samlMetadataUrl = "$samlBase/federationmetadata/2007-06/federationmetadata.xml?appid=$($existing.appId)"
        samlBinding = 'redirect'
    }

    Write-Host ''
    if ($assignmentRequired -and -not $granted.Added) {
        Write-Host 'Next step: Assign your admin/test account(s) under Enterprise Applications -> Users and groups before signing in.'
    }
    if ($PassThru) {
        $testAppProfile.accessAdded = $granted.Added
        $testAppProfile.testGroupId = $granted.GroupId
        [pscustomobject]$testAppProfile
    } else {
        Write-Host 'Ready-to-import Test App profile JSON (save as .json and import under Tools -> Custom Sign-in Builder):'
        Write-Host ($testAppProfile | ConvertTo-Json -Depth 5)
    }
} finally {
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
