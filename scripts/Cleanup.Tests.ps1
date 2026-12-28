# Tests Remove-TestApp.ps1 with a fake Azure and a fake Graph. Nothing is contacted or deleted.
# Works in Pester 3.4 (built into Windows) and Pester 5, so assertions throw instead of using Should.
Describe 'Cleanup script (offline stubs)' {
    BeforeEach {
        # Run a copy, so the saved settings are outside the repository.
        $project = "$TestDrive/project"
        if (Test-Path $project) { Remove-Item $project -Recurse -Force }
        New-Item -ItemType Directory -Path "$project/scripts" -Force | Out-Null
        foreach ($file in @('Remove-TestApp.ps1', 'Setup.Common.ps1', 'Registration.Common.ps1')) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination "$project/scripts"
        }
        $remove = "$project/scripts/Remove-TestApp.ps1"
        $tenantId = '11111111-2222-3333-4444-555555555555'
        function New-App($Id, $Name, $Uri) {
            @{ id = "app-$Id"; appId = "client-$Id"; displayName = $Name; createdDateTime = '2026-12-28T20:00:00Z'; identifierUris = @($Uri | Where-Object { $_ }); web = @{ redirectUris = @() }; spa = @{ redirectUris = @("https://$Id.example/") } }
        }
        $sim = @{
            deletes = @(); output = ''; answer = 'DELETE'; session = $null; scopes = @(); fail = ''
            group = $true; resources = @('Microsoft.Web/staticSites swa-eeid-sso-test-app'); late = ''
            apps = @(
                (New-App 'oidc' 'EEID Tools - SSO Test App (OIDC Spa)')
                (New-App 'saml' 'EEID Tools - SSO Test App (SAML 2.0)' 'https://contoso.onmicrosoft.com/eeid-sso-test-app-2')
                (New-App 'similar' 'EEID Tools - SSO Test App (OIDC Spa) of somebody else')
            )
            groups = @(
                @{ id = 'group-ours'; displayName = 'Testers'; createdDateTime = '2026-12-28T20:00:00Z'; description = 'Created by the SSO Test App setup script. Remove-TestApp.ps1 deletes this group.' }
                @{ id = 'group-other'; displayName = 'EEID Tools - SSO Test App (Test users)'; createdDateTime = '2026-12-28T20:00:00Z'; description = 'Mine' }
            )
            deleted = @((New-App 'old' 'EEID Tools - SSO Test App (SAML 2.0)' 'https://contoso.onmicrosoft.com/eeid-sso-test-app'), (New-App 'unrelated' 'Payroll'))
        }
        [IO.File]::WriteAllLines("$project/.env.production", [string[]]@('# Mine', "VITE_DEFAULT_TENANT_ID=$tenantId", 'VITE_DEFAULT_OIDC_CLIENT_ID=client-oidc', 'VITE_DEFAULT_SAML_ENTITY_ID="https://contoso.onmicrosoft.com/eeid-sso-test-app-2"'))
        [IO.File]::WriteAllLines("$project/.env", [string[]]@('VITE_PORT=3100', 'VITE_DEFAULT_OIDC_CLIENT_ID=my-own-app', 'VITE_DEFAULT_SAML_ENTITY_ID=https://contoso.onmicrosoft.com/eeid-sso-test-app'))

        function az {
            $line = $args -join ' '
            $global:LASTEXITCODE = [int]($sim.fail -and $line -like $sim.fail)
            if ($global:LASTEXITCODE) { return }
            switch -Wildcard ($line) {
                'account show*' { return '{"id":"sub-1","name":"Lab"}' }
                'group exists*' { return "$($sim.group)".ToLower() }
                'resource list*' {
                    $items = @($sim.resources | Where-Object { $_ } | ForEach-Object { $type, $name = $_ -split ' '; "{`"name`":`"$name`",`"type`":`"$type`"}" })
                    return "[$($items -join ',')]"
                }
                'staticwebapp show*' { return 'old.azurestaticapps.net' }
                'staticwebapp delete*' { $sim.deletes += "site $($args[3])"; $sim.resources = @($sim.resources | Where-Object { $_ -notlike '*swa-eeid*' }) + @($sim.late | Where-Object { $_ }) }
                'group delete*' { $sim.deletes += "group $($args[3])" }
            }
        }
        function Get-Module { 'Microsoft.Graph.Authentication' }
        function Import-Module($Name) {}
        function Connect-MgGraph($TenantId, $Scopes, $ContextScope, [switch]$NoWelcome) { $sim.scopes = $Scopes; $sim.session = @{ TenantId = "$TenantId" } }
        function Disconnect-MgGraph { $sim.session = $null }
        function Get-MgContext { $sim.session }
        function Read-Host($Prompt) { $sim.answer }
        function Write-Host($Text) { $sim.output += "$Text`n" }
        function Start-Sleep($Seconds) {}
        function Invoke-MgGraphRequest($Method, $Uri, $ContentType, $Body) {
            $path = ([uri]::UnescapeDataString($Uri) -replace '^https://graph.microsoft.com/v1.0/', '')
            if ($Method -ne 'GET') {
                if ($sim.fail -eq $path) { throw 'Forbidden' }
                $sim.deletes += "$Method $path"
                return
            }
            switch -Wildcard ($path) {
                'organization*' { return @{ value = @(@{ id = 'tenant'; displayName = 'Contoso' }) } }
                'applications*' { return @{ value = $sim.apps } }
                'groups*' {
                    # Like Entra, refuse to search in descriptions.
                    if ($path -notlike "groups?`$filter=startswith(mailNickname,'eeid-sso-test-app-')&*") { throw 'Request_UnsupportedQuery' }
                    return @{ value = $sim.groups }
                }
                'servicePrincipals*' { return @{ value = @(@{ id = ([regex]::Match($path, "client-(\w+)").Groups[1].Value + '-enterprise'); displayName = 'x' }) } }
                'directory/deletedItems/microsoft.graph.application*' { return @{ value = $sim.deleted } }
                'directory/deletedItems/microsoft.graph.servicePrincipal*' { return @{ value = @(@{ id = 'old-enterprise'; appId = 'client-old' }, @{ id = 'unrelated-enterprise'; appId = 'client-unrelated' }) } }
            }
        }

        function Assert-Same($Actual, $Expected) {
            if ($Actual -cne $Expected) { throw "Expected '$Expected', got '$Actual'." }
        }
        function Assert-Fails([scriptblock]$Action, $Pattern) {
            $message = $null
            try { & $Action } catch { $message = $_.Exception.Message }
            if ($message -notlike $Pattern) { throw "Expected an error like '$Pattern', got '$message'." }
        }
        function Get-Deletes { $sim.deletes -join ' > ' }
        function Get-File($Name) { [IO.File]::ReadAllLines("$project/$Name") -join ' | ' }
        $azure = 'site swa-eeid-sso-test-app > group rg-eeid-sso-test-app'
        $entra = 'DELETE applications/app-oidc > DELETE applications/app-saml > DELETE groups/group-ours'
    }

    It 'preview deletes nothing and only reads' {
        $before = Get-File '.env.production'
        & $remove *>$null
        Assert-Same (Get-Deletes) ''
        Assert-Same (Get-File '.env.production') $before
        Assert-Same ($sim.scopes -join ' ') 'Organization.Read.All GroupMember.Read.All Application.Read.All'
        Assert-Same ([bool]$sim.session) $false
        foreach ($text in @('https://old.azurestaticapps.net', 'created 2026-12-28 20:00 UTC, for https://saml.example', '1 app(s) deleted earlier', 'Security group Testers')) {
            if ($sim.output -notlike "*$text*") { throw "Expected '$text' in: $($sim.output)" }
        }
        if ($sim.output -like '*somebody else*' -or $sim.output -like '*Payroll*') { throw 'Other apps must not be listed.' }
    }

    It 'deletes nothing without the typed confirmation' {
        $sim.answer = 'delete'
        Assert-Fails { & $remove -Apply *>$null } 'Confirmation failed*'
        Assert-Same (Get-Deletes) ''
    }

    It 'deletes the site and both apps, and clears only their saved IDs' {
        & $remove -Apply *>$null
        Assert-Same (Get-Deletes) "$azure > $entra"
        Assert-Same (Get-File '.env.production') "# Mine | VITE_DEFAULT_TENANT_ID=$tenantId | VITE_DEFAULT_OIDC_CLIENT_ID= | VITE_DEFAULT_SAML_ENTITY_ID="
        Assert-Same (Get-File '.env') 'VITE_PORT=3100 | VITE_DEFAULT_OIDC_CLIENT_ID=my-own-app | VITE_DEFAULT_SAML_ENTITY_ID='
        Assert-Same ([bool]$sim.session) $false
    }

    It '-Permanent also removes the deleted apps for good, but not unrelated ones' {
        & $remove -Permanent -Apply *>$null
        $purged = @('app-oidc', 'app-saml', 'app-old', 'oidc-enterprise', 'saml-enterprise', 'old-enterprise', 'group-ours') | ForEach-Object { "DELETE directory/deletedItems/$_" }
        Assert-Same (Get-Deletes) "$azure > $entra > $($purged -join ' > ')"
    }

    It 'keeps a resource group when <Name>' -TestCases @(
        @{ Name = 'something else is in it'; Resources = @('Microsoft.Web/staticSites swa-eeid-sso-test-app', 'Microsoft.Storage/storageAccounts mine'); Late = '' }
        @{ Name = 'something is added meanwhile'; Resources = @('Microsoft.Web/staticSites swa-eeid-sso-test-app'); Late = 'Microsoft.Storage/storageAccounts mine' }
        @{ Name = 'another site is in it'; Resources = @('Microsoft.Web/staticSites swa-eeid-sso-test-app', 'Microsoft.Web/staticSites portal'); Late = '' }
    ) {
        param($Name, $Resources, $Late)
        $sim.resources = $Resources; $sim.late = $Late
        & $remove -SkipEntra -Apply *>$null
        Assert-Same (Get-Deletes) 'site swa-eeid-sso-test-app'
    }

    It 'keeps a resource group with a name that you chose' {
        & $remove -SkipEntra -ResourceGroup 'rg-shared' -Apply *>$null
        Assert-Same (Get-Deletes) 'site swa-eeid-sso-test-app'
    }

    It '<Skip> leaves that part alone' -TestCases @(
        @{ Skip = 'SkipAzure'; Expected = 'DELETE applications/app-oidc > DELETE applications/app-saml > DELETE groups/group-ours' }
        @{ Skip = 'SkipEntra'; Expected = 'site swa-eeid-sso-test-app > group rg-eeid-sso-test-app' }
    ) {
        param($Skip, $Expected)
        $option = @{ $Skip = $true }
        & $remove @option -Apply *>$null
        Assert-Same (Get-Deletes) $Expected
    }

    It 'stops when a deletion fails, and keeps the saved IDs' {
        $sim.fail = 'staticwebapp delete*'
        Assert-Fails { & $remove -Apply *>$null } 'The Azure CLI command failed*'
        Assert-Same (Get-Deletes) ''
        $sim.fail = 'applications/app-saml'
        Assert-Fails { & $remove -Apply *>$null } 'Forbidden'
        if ((Get-File '.env.production') -notlike '*client-oidc*') { throw 'Expected the saved IDs to stay.' }
    }

    It 'asks to delete groups only when a setup script created one' {
        & $remove -SkipAzure -Apply *>$null
        Assert-Same ($sim.scopes -contains 'Group.ReadWrite.All') $true
        $sim.groups = @($sim.groups[1]); $sim.deletes = @()
        & $remove -SkipAzure -Apply *>$null
        Assert-Same ($sim.scopes -contains 'Group.ReadWrite.All') $false
        Assert-Same @($sim.deletes | Where-Object { $_ -like '*group*' }).Count 0
    }

    It 'does not guess between two saved tenants' {
        Add-Content -LiteralPath "$project/.env" -Value 'VITE_DEFAULT_TENANT_ID=99999999-9999-9999-9999-999999999999'
        Assert-Fails { & $remove -Apply *>$null } '*more than one tenant*'
        Assert-Same (Get-Deletes) ''
    }

    It 'says so when there is nothing left' {
        $sim.group = $false; $sim.apps = @(); $sim.deleted = @(); $sim.groups = @()
        & $remove -Apply *>$null
        Assert-Same (Get-Deletes) ''
        if ($sim.output -notlike '*There is nothing to remove.*') { throw 'Expected that nothing is left.' }
    }
}
