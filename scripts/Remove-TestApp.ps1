<#
.SYNOPSIS
    Remove what the setup scripts created: the Azure site and the test apps in Entra.

.DESCRIPTION
    Preview by default. It lists what it finds. With -Apply, it asks before it deletes anything.

    It deletes:
    - The Azure site, and its resource group if that has the default name and nothing else is in it.
    - The Entra apps with the exact names that the registration scripts use, on any address. Other apps stay.
    - Security groups that the setup scripts created. Their members stay, and so do groups that you chose yourself.
    - The saved IDs of those apps in .env and .env.production, so the next setup registers new ones. Other settings stay.

    Entra keeps deleted apps and groups for 30 days, so you can restore them. Until then, apps also keep their SAML
    Entity ID. Use -Permanent to delete them for good.

.PARAMETER TenantId
    Entra tenant ID GUID to delete the apps from. Defaults to the one in .env.production or .env.

.PARAMETER Permanent
    Delete the Entra apps and groups for good, including apps with these names that were deleted earlier. This
    can't be undone.

.PARAMETER SkipAzure
    Leave Azure alone. Use this if you only set the app up on your PC.

.PARAMETER SkipEntra
    Leave the Entra apps, groups and saved IDs alone.

.PARAMETER ResourceGroup
    Azure resource group of the site.

.PARAMETER SiteName
    Name of the Static Web App in Azure.

.PARAMETER Subscription
    Azure subscription name or ID. Defaults to the one the Azure CLI is using.

.PARAMETER Apply
    Delete after confirmation.

.EXAMPLE
    .\scripts\Remove-TestApp.ps1

.EXAMPLE
    .\scripts\Remove-TestApp.ps1 -Permanent -Apply
#>
[CmdletBinding()]
param(
    [guid]$TenantId,

    [switch]$Permanent,

    [switch]$SkipAzure,

    [switch]$SkipEntra,

    [ValidatePattern('^[A-Za-z0-9._()-]{1,89}[A-Za-z0-9_()-]$')]
    [string]$ResourceGroup = 'rg-eeid-sso-test-app',

    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9-]{0,38}[A-Za-z0-9]$')]
    [string]$SiteName = 'swa-eeid-sso-test-app',

    [string]$Subscription,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).ProviderPath
$base = 'https://graph.microsoft.com/v1.0'
. (Join-Path $PSScriptRoot 'Setup.Common.ps1')

if ($SkipAzure -and $SkipEntra) { throw 'Nothing to do with both -SkipAzure and -SkipEntra.' }
# Only these exact names, so that an app somebody else made is never deleted.
$appNames = @('EEID Tools - SSO Test App (OIDC Spa)', 'EEID Tools - SSO Test App (OIDC Web)', 'EEID Tools - SSO Test App (SAML 2.0)')
$envFiles = @('.env', '.env.local', '.env.production', '.env.production.local' |
    ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path -LiteralPath $_ })

function Get-SavedValue([string]$Line, [string]$Names) {
    if ($Line -match "^\s*($Names)\s*=\s*(.*?)\s*$") { return $Matches[2].Trim('"', "'") }
}

# 1. Look in Azure.
$site = $null
$removeGroup = $false
if (-not $SkipAzure) {
    if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw 'az was not found. Install it (winget install Microsoft.AzureCLI), or add -SkipAzure if you only set the app up on this PC.' }
    $account = Get-AzureAccount $Subscription $Apply
    $inSubscription = @('--subscription', $account.id)
    if ((Invoke-Az (@('group', 'exists', '--name', $ResourceGroup) + $inSubscription)) -eq 'true') {
        $listResources = @('resource', 'list', '--resource-group', $ResourceGroup, '--query', '[].{name:name,type:type}', '--output', 'json') + $inSubscription
        $isSite = { $_.type -eq 'Microsoft.Web/staticSites' -and $_.name -eq $SiteName }
        $resources = @(Invoke-Az $listResources | ConvertFrom-Json | ForEach-Object { $_ })
        $site = $resources | Where-Object $isSite | Select-Object -First 1
        $others = @($resources | Where-Object { -not (& $isSite) })
        $removeGroup = $ResourceGroup -eq 'rg-eeid-sso-test-app' -and $others.Count -eq 0
        if ($site) {
            $address = Invoke-Az (@('staticwebapp', 'show', '--name', $SiteName, '--resource-group', $ResourceGroup, '--query', 'defaultHostname', '--output', 'tsv') + $inSubscription)
        }
    }
}

# 2. Look in Entra.
$connected = $false
try {
    $live = @()
    $groups = @()
    $deleted = @()
    if (-not $SkipEntra) {
        if (-not $PSBoundParameters.ContainsKey('TenantId')) {
            $tenants = @($envFiles | ForEach-Object { [IO.File]::ReadAllLines($_) } | ForEach-Object { Get-SavedValue $_ 'VITE_DEFAULT_TENANT_ID' } | Where-Object { $_ } | Select-Object -Unique)
            if ($tenants.Count -ne 1) { throw "Your saved settings have $(if ($tenants.Count) { 'more than one tenant' } else { 'no tenant' }). Add -TenantId to choose one, or -SkipEntra." }
            $TenantId = $tenants[0]
        }
        Install-GraphModule $true
        Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
        function Connect-Tenant([string[]]$Scopes) {
            Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes $Scopes -NoWelcome | Out-Null
            if ((Get-MgContext).TenantId -ne "$TenantId") { throw "Connected tenant $((Get-MgContext).TenantId) does not match $TenantId." }
        }
        $scopes = @('Organization.Read.All', 'GroupMember.Read.All', $(if ($Apply) { 'Application.ReadWrite.All' } else { 'Application.Read.All' }))
        $connected = $true
        Connect-Tenant $scopes
        $tenant = @((Invoke-GraphWithRetry -Method GET -Path 'organization?$select=id,displayName').value)[0]

        $filter = [uri]::EscapeDataString("startswith(displayName,'EEID Tools - SSO Test App (')")
        $select = '$select=id,appId,displayName,createdDateTime,identifierUris,web,spa'
        $live = @((Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=$filter&$select").value | Where-Object { $_ -and $_.displayName -in $appNames })
        $deleted = @((Invoke-GraphWithRetry -Method GET -Path "directory/deletedItems/microsoft.graph.application?$select&`$top=999").value | Where-Object { $_ -and $_.displayName -in $appNames })
        # The description shows that a setup script created the group. Entra can't search for it, so search for the
        # mail nickname and then compare the description.
        $filter = [uri]::EscapeDataString("startswith(mailNickname,'$setupGroupNickname')")
        $groups = @((Invoke-GraphWithRetry -Method GET -Path "groups?`$filter=$filter&`$select=id,displayName,description,createdDateTime").value | Where-Object { $_ -and $_.description -ceq $setupGroupDescription })
    }
    $savedIds = @(@($live) + @($deleted) | ForEach-Object { $_.appId; $_.identifierUris } | Where-Object { $_ })
    $idNames = 'VITE_DEFAULT_OIDC_CLIENT_ID|VITE_DEFAULT_SAML_ENTITY_ID'
    $filesToClear = @($envFiles | Where-Object { [IO.File]::ReadAllLines($_) | Where-Object { (Get-SavedValue $_ $idNames) -in $savedIds } })

    # 3. Show the plan.
    function Write-App($App, [string]$Note) {
        $addresses = @(@($App.spa.redirectUris) + @($App.web.redirectUris) | Where-Object { $_ } | ForEach-Object { ([uri]$_).GetLeftPart('Authority') } | Select-Object -Unique) -join ', '
        Write-Host "  - $($App.displayName), created $(([datetimeoffset]$App.createdDateTime).UtcDateTime.ToString('yyyy-MM-dd HH:mm')) UTC, for $(if ($addresses) { $addresses } else { 'no address' })$Note"
    }
    if (-not $SkipAzure) {
        Write-Host "Azure       : $($account.name) ($($account.id))"
        if ($site) { Write-Host "  - Site $SiteName, https://$address" }
        if ($removeGroup) { Write-Host "  - Resource group $ResourceGroup, which has nothing else in it" }
        elseif ($site) { Write-Host "  The resource group $ResourceGroup stays$(if ($others.Count) { ", because it also has: $(@($others | ForEach-Object { $_.name }) -join ', ')" })." }
        if (-not $site -and -not $removeGroup) { Write-Host '  Nothing found.' }
    }
    if (-not $SkipEntra) {
        Write-Host "Entra       : $($tenant.displayName) ($TenantId)"
        foreach ($app in $live) { Write-App $app '' }
        if ($Permanent) { foreach ($app in $deleted) { Write-App $app ' (deleted earlier)' } }
        foreach ($group in $groups) { Write-Host "  - Security group $($group.displayName), created $(([datetimeoffset]$group.createdDateTime).UtcDateTime.ToString('yyyy-MM-dd HH:mm')) UTC. Its members stay." }
        if (-not $live.Count -and -not $groups.Count -and -not ($Permanent -and $deleted.Count)) { Write-Host '  Nothing found.' }
        if ($Permanent) { Write-Warning "All of these are deleted for good. This can't be undone." }
        elseif ($live.Count -or $groups.Count) { Write-Host '  You can restore these for 30 days: App registrations > Deleted applications, and Groups > Deleted groups.' }
        if (-not $Permanent -and $deleted.Count) { Write-Host "  $($deleted.Count) app(s) deleted earlier still keep their SAML Entity ID. Add -Permanent to remove them too." }
    }
    if ($filesToClear.Count) { Write-Host "Saved IDs   : cleared in $(@($filesToClear | ForEach-Object { Split-Path $_ -Leaf }) -join ' and '). Other settings stay." }

    $toPurge = @(if ($Permanent) { @($live) + @($deleted) })
    if (-not $site -and -not $removeGroup -and -not $live.Count -and -not $groups.Count -and -not $toPurge.Count -and -not $filesToClear.Count) {
        Write-Host ''
        Write-Host 'There is nothing to remove.'
        return
    }
    Write-Host ''
    if (-not $Apply) {
        Write-Host 'Preview only. Run again with -Apply to delete.'
        return
    }
    if ((Read-Prompt 'To delete all of this, type DELETE') -cne 'DELETE') { throw 'Confirmation failed. Nothing was deleted.' }

    # 4. Delete. A second run after a failure continues with what is left.
    if ($groups.Count) {
        Write-Host 'Entra may ask you to allow deleting groups.'
        Connect-Tenant ($scopes + 'Group.ReadWrite.All')
    }
    if ($site) {
        Write-Host 'Deleting the Azure site...'
        Invoke-Az (@('staticwebapp', 'delete', '--name', $SiteName, '--resource-group', $ResourceGroup, '--yes', '--output', 'none') + $inSubscription) | Out-Null
        Write-Host "Deleted $SiteName."
    }
    if ($removeGroup) {
        # Look again, because deleting a group deletes everything in it.
        $others = @(Invoke-Az $listResources | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { -not (& $isSite) })
        if ($others.Count) {
            Write-Warning "$ResourceGroup now has something else in it, so it stays."
        } else {
            Write-Host 'Deleting the resource group. This can take a few minutes...'
            Invoke-Az (@('group', 'delete', '--name', $ResourceGroup, '--yes', '--output', 'none') + $inSubscription) | Out-Null
            Write-Host "Deleted $ResourceGroup."
        }
    }

    # Deleting an app also deletes its enterprise app, but only the app itself is removed for good with it.
    $enterpriseApps = @()
    if ($Permanent) {
        $enterpriseApps += @($live | ForEach-Object { (Invoke-GraphWithRetry -Method GET -Path "servicePrincipals?`$filter=appId eq '$($_.appId)'&`$select=id,displayName").value } | Where-Object { $_ })
        $enterpriseApps += @((Invoke-GraphWithRetry -Method GET -Path 'directory/deletedItems/microsoft.graph.servicePrincipal?$select=id,appId,displayName&$top=999').value | Where-Object { $_ -and $_.appId -in @($deleted | ForEach-Object { $_.appId }) })
    }
    foreach ($app in $live) {
        Invoke-GraphWithRetry -Method DELETE -Path "applications/$($app.id)" | Out-Null
        Write-Host "Deleted $($app.displayName)."
    }
    foreach ($group in $groups) {
        Invoke-GraphWithRetry -Method DELETE -Path "groups/$($group.id)" | Out-Null
        Write-Host "Deleted the group $($group.displayName)."
    }
    foreach ($app in $toPurge) {
        Invoke-GraphWithRetry -Method DELETE -Path "directory/deletedItems/$($app.id)" | Out-Null
        Write-Host "Removed $($app.displayName) for good."
    }
    foreach ($app in $enterpriseApps) {
        try { Invoke-GraphWithRetry -Method DELETE -Path "directory/deletedItems/$($app.id)" | Out-Null }
        catch { Write-Warning "The enterprise app of $($app.displayName) was not removed for good. Entra removes it within 30 days. $($_.Exception.Message)" }
    }

    if ($Permanent) {
        foreach ($group in $groups) {
            try { Invoke-GraphWithRetry -Method DELETE -Path "directory/deletedItems/$($group.id)" | Out-Null }
            catch { Write-Warning "The group $($group.displayName) is deleted, but not for good yet. Entra removes it within 30 days. $($_.Exception.Message)" }
        }
    }

    foreach ($file in $filesToClear) {
        $lines = [IO.File]::ReadAllLines($file) | ForEach-Object { if ((Get-SavedValue $_ $idNames) -in $savedIds) { ($_ -split '=', 2)[0] + '=' } else { $_ } }
        [IO.File]::WriteAllLines($file, [string[]]@($lines))
    }
    Write-Host ''
    Write-Host 'Done. To set the app up again, run Start-TestAppLocally.ps1 or Deploy-TestAppToAzure.ps1.'
} finally {
    if ($connected) { Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null }
}
