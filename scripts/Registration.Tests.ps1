# Tests the registration scripts against a fake Graph. Nothing is contacted.
# Works in Pester 3.4 (built into Windows) and Pester 5, so assertions throw instead of using Should.
Describe 'Entra registration scripts (offline Graph stub)' {
    $both = @(@{ Protocol = 'Oidc' }, @{ Protocol = 'Saml' })

    BeforeEach {
        # Run copies, so the before-state snapshots stay out of the repository.
        $scripts = "$TestDrive/scripts"
        New-Item -ItemType Directory -Path $scripts -Force | Out-Null
        foreach ($file in @('Register-TestAppOidc.ps1', 'Register-TestAppSaml.ps1', 'Register-TestAppBoth.ps1', 'Registration.Common.ps1')) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $scripts -Force
        }
        $oidcScript = "$scripts/Register-TestAppOidc.ps1"
        $samlScript = "$scripts/Register-TestAppSaml.ps1"
        $tenantId = [guid]'11111111-2222-3333-4444-555555555555'
        $graphId = '00000003-0000-0000-c000-000000000000'
        $existingId = '22222222-2222-2222-2222-222222222222'

        $sim = @{
            writes = @(); apps = @(); sps = @(); grants = @(); links = @()
            tenantType = 'CIAM'
            domain = 'contoso.onmicrosoft.com'
            initialDomain = 'contoso.onmicrosoft.com'
            answer = 'contoso.onmicrosoft.com'
            session = $null
        }

        function Import-Module($Name) {}
        function Connect-MgGraph($TenantId, $Scopes, $ContextScope, [switch]$NoWelcome) {
            $sim.scopes = $Scopes
            $sim.session = @{ TenantId = "$TenantId"; AuthType = 'Delegated' }
        }
        function Disconnect-MgGraph { $sim.session = $null }
        function Get-MgContext { $sim.session }
        function Read-Host($Prompt) { $sim.answer }
        function Start-Sleep($Seconds) {}

        function Invoke-MgGraphRequest($Method, $Uri, $ContentType, $Body) {
            if (-not $sim.session) { throw 'Not connected' }
            $path = $Uri.Substring('https://graph.microsoft.com/v1.0/'.Length)
            $plain = ($path -split '\?')[0]
            if ($Method -in @('POST', 'PATCH')) {
                if ($sim.failOnce -eq $plain) { $sim.failOnce = $null; throw 'Request_ResourceNotFound' }
                $data = if ($Body) { $Body | ConvertFrom-Json } else { @{} }
                $sim.writes += @(@{ method = $Method; path = $plain; body = $data })
                switch -Wildcard ($plain) {
                    'applications' {
                        $row = @{ id = 'app-obj-1'; appId = '22222222-2222-2222-2222-222222222222'; displayName = $data.displayName; signInAudience = $data.signInAudience }
                        $sim.apps += $row
                        return $row
                    }
                    'applications/*/addPassword' { return @{ secretText = 'mock-secret-value' } }
                    'servicePrincipals' {
                        $row = @{ id = 'sp-obj-1'; appId = $data.appId; preferredSingleSignOnMode = '' }
                        $sim.sps += $row
                        return $row
                    }
                    'servicePrincipals/*/addTokenSigningCertificate' { return @{ thumbprint = 'AABBCCDD' } }
                    'oauth2PermissionGrants' { $sim.grants += $data; return @{ id = 'grant-1' } }
                    default { return @{} }
                }
            }
            switch -Wildcard ($plain) {
                'organization' {
                    $domains = @(@{ isDefault = $true; isInitial = ($sim.domain -eq $sim.initialDomain); name = $sim.domain })
                    if ($sim.domain -ne $sim.initialDomain) { $domains += @{ isDefault = $false; isInitial = $true; name = $sim.initialDomain } }
                    return @{ value = @(@{ id = "$tenantId"; displayName = 'Contoso'; tenantType = $sim.tenantType; verifiedDomains = $domains }) }
                }
                'servicePrincipals' {
                    if ($path -match '00000003-0000-0000-c000-000000000000') {
                        return @{
                            value = @(@{
                                id = 'graph-sp-1'
                                oauth2PermissionScopes = @(
                                    @{ id = 's1'; value = 'openid'; isEnabled = $true }
                                    @{ id = 's2'; value = 'profile'; isEnabled = $true }
                                    @{ id = 's3'; value = 'email'; isEnabled = $true }
                                    @{ id = 's4'; value = 'offline_access'; isEnabled = $true }
                                    @{ id = 's5'; value = 'User.Read'; isEnabled = $true }
                                )
                            })
                        }
                    }
                    return @{ value = @($sim.sps) }
                }
                'applications' { return @{ value = @($sim.apps) } }
                'oauth2PermissionGrants' { return @{ value = @($sim.grants) } }
                'identity/authenticationEventsFlows' { return @{ value = @(@{ id = 'flow-1'; displayName = 'CustomerSignIn' }) } }
                'identity/authenticationEventsFlows/*/includeApplications' { return @{ value = @($sim.links) } }
                default { return @{ value = @() } }
            }
        }

        function Add-ExistingApp([bool]$AssignmentRequired) {
            $sim.apps = @(@{
                id = 'app-obj-1'; appId = $existingId; displayName = 'Existing'; signInAudience = 'AzureADMyOrg'
                identifierUris = @('https://contoso.onmicrosoft.com/original')
                web = @{ redirectUris = @() }
                spa = @{ redirectUris = @('https://original.example/') }
                requiredResourceAccess = @(
                    @{ resourceAppId = 'other-api'; resourceAccess = @(@{ id = 'other-scope'; type = 'Scope' }) }
                    @{ resourceAppId = $graphId; resourceAccess = @(@{ id = 'mail-role'; type = 'Role' }, @{ id = 's5'; type = 'Scope' }) }
                )
                optionalClaims = @{
                    idToken = @(@{ name = 'amr'; essential = $true }, @{ name = 'groups'; essential = $false })
                    accessToken = @(@{ name = 'ipaddr'; essential = $false })
                }
            })
            $sim.sps = @(@{ id = 'sp-obj-1'; appId = $existingId; preferredSingleSignOnMode = 'saml'; appRoleAssignmentRequired = $AssignmentRequired })
        }
        function Get-AssignmentWrites { @($sim.writes | Where-Object { $_.path -eq 'servicePrincipals/sp-obj-1' -and $null -ne $_.body.appRoleAssignmentRequired }) }
        function Get-Permissions($Body) {
            (@($Body.requiredResourceAccess | ForEach-Object { $api = $_.resourceAppId; $_.resourceAccess | ForEach-Object { "$api/$($_.id)" } }) | Sort-Object) -join ' '
        }
        function Get-WritePaths { ($sim.writes | ForEach-Object { "$($_.method) $($_.path)" }) -join ' > ' }
        function Assert-Ok($Condition, $Because) {
            if (-not $Condition) { throw "Expected: $Because. Writes: $(Get-WritePaths)" }
        }
        function Assert-Same($Actual, $Expected) {
            if ($Actual -cne $Expected) { throw "Expected '$Expected', got '$Actual'." }
        }
        function Assert-Fails([scriptblock]$Action, $Pattern) {
            $message = $null
            try { & $Action } catch { $message = $_.Exception.Message }
            Assert-Ok ($message -like $Pattern) "an error like '$Pattern', got '$message'"
        }
    }

    It '<Protocol> preview writes nothing and disconnects' -TestCases $both {
        param($Protocol)
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId *>$null
        Assert-Ok ($sim.scopes -and $sim.writes.Count -eq 0 -and -not $sim.session) 'a connection, no writes, and no open session'
    }

    It '<Protocol> refuses an http:// address' -TestCases @(
        @{ Protocol = 'Oidc'; Url = @{ RedirectUri = 'http://localhost:3000/' } }
        @{ Protocol = 'Saml'; Url = @{ ReplyUrl = 'http://localhost:3000/api/sso' } }
    ) {
        param($Protocol, $Url)
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId @Url *>$null } '*must start with https://*'
    }

    It 'previews both registrations without writes' {
        & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -BaseUrl 'https://swa-eeid-test.azurestaticapps.net' *>$null
        Assert-Ok ($sim.scopes -and $sim.writes.Count -eq 0 -and -not $sim.session) 'a connection, no writes, and no open session'
    }

    It '<Protocol> refuses a Workforce tenant without -AllowWorkforce' -TestCases $both {
        param($Protocol)
        $sim.tenantType = 'AAD'
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply *>$null } '*AllowWorkforce*'
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It '<Protocol> accepts a Workforce tenant with -AllowWorkforce' -TestCases $both {
        param($Protocol)
        $sim.tenantType = 'AAD'
        $output = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -AllowWorkforce -Apply 6>&1 | Out-String
        Assert-Ok ($output -match 'https://login\.microsoftonline\.com/' -and $output -notmatch 'ciamlogin') 'Workforce URLs in the profile'
    }

    It '<Protocol> writes nothing when the typed domain is wrong' -TestCases $both {
        param($Protocol)
        $sim.answer = 'fabrikam.onmicrosoft.com'
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply *>$null } '*Confirmation failed*'
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It 'creates a confidential OIDC app with consent, a secret, and a user flow' {
        & $oidcScript -TenantId $tenantId -ClientType Web -CreateSecret -GrantConsent -UserFlowName 'CustomerSignIn' -Apply *>$null
        Assert-Same (Get-WritePaths) 'POST applications > POST servicePrincipals > POST oauth2PermissionGrants > POST applications/app-obj-1/addPassword > POST identity/authenticationEventsFlows/flow-1/conditions/applications/includeApplications'
    }

    It 'creates a SAML app with SSO mode, consent, a certificate, and a user flow' {
        & $samlScript -TenantId $tenantId -UserFlowName 'CustomerSignIn' -GrantConsent -Apply *>$null
        Assert-Same (Get-WritePaths) 'POST applications > POST servicePrincipals > PATCH servicePrincipals/sp-obj-1 > POST oauth2PermissionGrants > POST servicePrincipals/sp-obj-1/addTokenSigningCertificate > POST identity/authenticationEventsFlows/flow-1/conditions/applications/includeApplications'
        Assert-Same $sim.writes[0].body.identifierUris[0] 'https://contoso.onmicrosoft.com/eeid-sso-test-app'
    }

    It '<Protocol> retries while a new app replicates' -TestCases $both {
        param($Protocol)
        $sim.failOnce = 'servicePrincipals'
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply *>$null
        Assert-Ok ($null -eq $sim.failOnce -and $sim.sps.Count -eq 1) 'one enterprise app after a failed first try'
    }

    It '<Protocol> creates an app with assignment required = <Required>' -TestCases @(
        @{ Protocol = 'Oidc'; Required = $true }
        @{ Protocol = 'Oidc'; Required = $false }
        @{ Protocol = 'Saml'; Required = $true }
        @{ Protocol = 'Saml'; Required = $false }
    ) {
        param($Protocol, $Required)
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -AllowAllUsers:(-not $Required) -Apply *>$null
        Assert-Same $sim.writes[1].path 'servicePrincipals'
        Assert-Same $sim.writes[1].body.appRoleAssignmentRequired $Required
    }

    It '<Protocol> update changes assignment from <Before> to <After>' -TestCases @(
        @{ Protocol = 'Oidc'; Before = $false; After = $true; Writes = 1 }
        @{ Protocol = 'Oidc'; Before = $true; After = $true; Writes = 0 }
        @{ Protocol = 'Oidc'; Before = $true; After = $false; Writes = 1 }
        @{ Protocol = 'Saml'; Before = $false; After = $true; Writes = 1 }
        @{ Protocol = 'Saml'; Before = $true; After = $true; Writes = 0 }
        @{ Protocol = 'Saml'; Before = $true; After = $false; Writes = 1 }
    ) {
        param($Protocol, $Before, $After, $Writes)
        Add-ExistingApp $Before
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -ClientId $existingId -AllowAllUsers:(-not $After) -Apply *>$null
        $set = @(Get-AssignmentWrites)
        Assert-Same $set.Count $Writes
        if ($Writes) { Assert-Same $set[0].body.appRoleAssignmentRequired $After }
    }

    It '<Protocol> update keeps existing API permissions' -TestCases @(
        @{ Protocol = 'Oidc'; Added = @('s1', 's2', 's3', 's4') }
        @{ Protocol = 'Saml'; Added = @() }
    ) {
        param($Protocol, $Added)
        Add-ExistingApp $true
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -ClientId $existingId -Apply *>$null
        $patch = @($sim.writes | Where-Object { $_.path -eq 'applications/app-obj-1' })[0].body
        $expected = @(@('mail-role', 's5') + $Added | ForEach-Object { "$graphId/$_" }) + 'other-api/other-scope' | Sort-Object
        Assert-Same (Get-Permissions $patch) ($expected -join ' ')
    }

    It 'OIDC update keeps existing optional claims' {
        Add-ExistingApp $true
        & $oidcScript -TenantId $tenantId -ClientId $existingId -Apply *>$null
        $claims = @($sim.writes | Where-Object { $_.path -eq 'applications/app-obj-1' })[0].body.optionalClaims
        Assert-Same ((@($claims.idToken) | ForEach-Object { $_.name }) -join ' ') 'amr groups auth_time'
        Assert-Same $claims.idToken[0].essential $true
        Assert-Same $claims.accessToken[0].name 'ipaddr'
    }

    It '<Protocol> uses the initial domain when the default domain is custom' -TestCases $both {
        param($Protocol)
        $sim.domain = 'login.contoso.com'
        $sim.answer = 'login.contoso.com'
        $output = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply 6>&1 | Out-String
        Assert-Ok ($output -match 'https://contoso\.ciamlogin\.com/' -and $output -match '"tenantName":\s*"contoso"') 'the initial domain in the profile'
    }

    It '<Protocol> writes nothing when the initial domain is unknown' -TestCases $both {
        param($Protocol)
        $sim.initialDomain = ''
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply *>$null } '*initial domain*'
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It 'SAML update <Name>' -TestCases @(
        @{ Name = 'keeps a valid certificate'; Days = 90; Skip = $false; Added = 0 }
        @{ Name = 'replaces and activates an expired certificate'; Days = -1; Skip = $false; Added = 1 }
        @{ Name = 'adds no certificate with -SkipCertificate'; Days = -1; Skip = $true; Added = 0 }
    ) {
        param($Name, $Days, $Skip, $Added)
        Add-ExistingApp $true
        $end = [datetime]::UtcNow.AddDays($Days).ToString('o')
        $sim.sps[0].keyCredentials = @(@{ usage = 'Verify'; endDateTime = $end }, @{ usage = 'Sign'; endDateTime = $end })
        & $samlScript -TenantId $tenantId -ClientId $existingId -SkipCertificate:$Skip -Apply *>$null
        Assert-Same @($sim.writes | Where-Object { $_.path -like '*/addTokenSigningCertificate' }).Count $Added
        Assert-Same @($sim.writes | Where-Object { $_.body.preferredTokenSigningKeyThumbprint -eq 'AABBCCDD' }).Count $Added
    }
}
