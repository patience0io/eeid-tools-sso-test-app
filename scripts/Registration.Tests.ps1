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
            writes = @(); apps = @(); sps = @(); grants = @(); links = @(); users = @(); groups = @(); assigned = @(); deleted = @()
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
        function Read-Host($Prompt) {
            # Each answer is used once, and the last one repeats.
            $queue = @($sim.answer)
            if ($queue.Count -gt 1) { $sim.answer = @($queue[1..($queue.Count - 1)]) }
            $queue[0]
        }
        function Start-Sleep($Seconds) {}

        function Invoke-MgGraphRequest($Method, $Uri, $ContentType, $Body) {
            if (-not $sim.session) { throw 'Not connected' }
            $path = $Uri.Substring('https://graph.microsoft.com/v1.0/'.Length)
            $plain = ($path -split '\?')[0]
            if ($Method -in @('POST', 'PATCH')) {
                if ($sim.refuse -eq $plain) { throw 'Forbidden' }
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
                    'servicePrincipals/*/appRoleAssignedTo' { $sim.assigned += $data; return @{ id = 'assignment-1' } }
                    'groups' {
                        $row = @{ id = '33333333-3333-3333-3333-333333333333'; displayName = $data.displayName; description = $data.description; securityEnabled = $data.securityEnabled }
                        $sim.groups += $row
                        return $row
                    }
                    'groups/*/members/$ref' {
                        $member = ($data.'@odata.id' -split '/')[-1]
                        if ($sim.members -contains $member) { throw 'One or more added object references already exist' }
                        $sim.members += @($member)
                        return
                    }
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
                'directory/deletedItems/microsoft.graph.application' { return @{ value = @($sim.deleted) } }
                'applications' {
                    if ($path -match 'startswith') {
                        $start = [regex]::Match([uri]::UnescapeDataString($path), "startswith\(u,'([^']*)'\)").Groups[1].Value
                        return @{ value = @($sim.apps | Where-Object { @($_.identifierUris) -like "$start*" }) }
                    }
                    if ($path -match "displayName eq '([^']*)'") {
                        $name = [uri]::UnescapeDataString($Matches[1])
                        return @{ value = @($sim.apps | Where-Object { $_.displayName -eq $name }) }
                    }
                    return @{ value = @($sim.apps) }
                }
                'users' { $sim.lookups += @([uri]::UnescapeDataString($path)); return @{ value = @($sim.users | Where-Object { $path -match $_.match }) } }
                'groups' {
                    $name = [regex]::Match([uri]::UnescapeDataString($path), "displayName eq '(.*)'&").Groups[1].Value.Replace("''", "'")
                    return @{ value = @($sim.groups | Where-Object { $_.displayName -eq $name }) }
                }
                '*/appRoleAssignments' { $id = ($plain -split '/')[1]; return @{ value = @($sim.assigned | Where-Object { $_.principalId -eq $id }) } }
                'groups/*' {
                    $found = @($sim.groups | Where-Object { $_.id -eq ($plain -split '/')[1] })
                    if (-not $found.Count -or $sim.slow -gt 0) { $sim.slow--; throw 'Request_ResourceNotFound' }
                    return $found[0]
                }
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

    It 'registers both apps with the README quick start command' {
        & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -UserFlowName 'CustomerSignIn' -GrantConsent -Apply *>$null
        $created = @($sim.writes | Where-Object { $_.path -eq 'applications' })
        Assert-Same (($created | ForEach-Object { $_.body.displayName }) -join ' | ') 'EEID Tools - SSO Test App (OIDC Spa) | EEID Tools - SSO Test App (SAML 2.0)'
        Assert-Same $created[0].body.spa.redirectUris[0] 'https://localhost:3000/'
        Assert-Same $created[1].body.web.redirectUris[0] 'https://localhost:3000/api/sso'
        Assert-Same @($sim.writes | Where-Object { $_.path -like '*/includeApplications' }).Count 2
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

    It '<Protocol> asks again after a blank or mistyped domain' -TestCases $both {
        param($Protocol)
        $sim.answer = @('', 'contoso.com', 'contoso.onmicrosoft.com')
        & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -Apply *>$null
        Assert-Same $sim.writes[0].path 'applications'
    }

    It 'creates a confidential OIDC app with consent, a secret, and a user flow' {
        & $oidcScript -TenantId $tenantId -ClientType Web -CreateSecret -GrantConsent -UserFlowName 'CustomerSignIn' -Apply *>$null
        Assert-Same (Get-WritePaths) 'POST applications > POST servicePrincipals > POST oauth2PermissionGrants > POST applications/app-obj-1/addPassword > POST identity/authenticationEventsFlows/flow-1/conditions/applications/includeApplications'
    }

    It 'creates a SAML app with SSO mode, consent, a certificate, and a user flow' {
        & $samlScript -TenantId $tenantId -UserFlowName 'CustomerSignIn' -GrantConsent -Apply *>$null
        Assert-Same (Get-WritePaths) 'POST applications > POST servicePrincipals > PATCH servicePrincipals/sp-obj-1 > POST oauth2PermissionGrants > POST servicePrincipals/sp-obj-1/addTokenSigningCertificate > POST identity/authenticationEventsFlows/flow-1/conditions/applications/includeApplications'
        Assert-Same $sim.writes[0].body.identifierUris[0] 'https://contoso.onmicrosoft.com/eeid-sso-test-app'
        $certificate = ($sim.writes | Where-Object { $_.path -like '*/addTokenSigningCertificate' }).body
        $days = ([datetimeoffset]$certificate.endDateTime - [datetimeoffset]::UtcNow).TotalDays
        Assert-Ok ($days -gt 364 -and $days -lt 367) "a signing certificate valid for one year, got $days days"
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

    It '<Protocol> stops when the app exists, and updates it with -UpdateExisting' -TestCases @(
        @{ Protocol = 'Oidc'; Name = 'EEID Tools - SSO Test App (OIDC Spa)'; Kind = 'spa'; Old = 'https://original.example/'; New = 'https://web.example/' }
        @{ Protocol = 'Saml'; Name = 'EEID Tools - SSO Test App (SAML 2.0)'; Kind = 'web'; Old = 'https://original.example/api/sso'; New = 'https://web.example/api/sso' }
    ) {
        param($Protocol, $Name, $Kind, $Old, $New)
        Add-ExistingApp $true
        $sim.apps[0].displayName = $Name
        $sim.apps[0].web.redirectUris = @('https://original.example/api/sso')
        $address = if ($Protocol -eq 'Oidc') { @{ RedirectUri = $New } } else { @{ ReplyUrl = $New; LogoutUrl = 'https://web.example/api/slo' } }
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId @address -Apply *>$null } '*already exists*Pass -UpdateExisting*'
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'

        $result = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId @address -UpdateExisting -PassThru -Apply 3>$null 6>$null
        Assert-Same $sim.writes[0].path 'applications/app-obj-1'
        Assert-Same ($sim.writes[0].body.$Kind.redirectUris -join ' ') "$Old $New"
        Assert-Same @($result).Count 1
        Assert-Same $result.tenantName 'contoso'
        if ($Protocol -eq 'Oidc') { Assert-Same $result.clientId $existingId }
    }

    It '-UpdateExisting refuses to guess between apps with the same name' {
        Add-ExistingApp $true
        $sim.apps[0].displayName = 'EEID Tools - SSO Test App (SAML 2.0)'
        $sim.apps += $sim.apps[0]
        Assert-Fails { & $samlScript -TenantId $tenantId -UpdateExisting -Apply *>$null } '*Specify -ClientId*'
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It 'SAML update finishes a run that stopped before the certificate' {
        Add-ExistingApp $true
        & $samlScript -TenantId $tenantId -ClientId $existingId -UserFlowName 'CustomerSignIn' -Apply *>$null
        Assert-Same (Get-WritePaths) 'PATCH applications/app-obj-1 > POST servicePrincipals/sp-obj-1/addTokenSigningCertificate > POST identity/authenticationEventsFlows/flow-1/conditions/applications/includeApplications'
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

    It '<Protocol> gives the test user access once' -TestCases $both {
        param($Protocol)
        $sim.users = @(@{ id = 'user-1'; displayName = 'Maya'; userPrincipalName = 'maya@contoso.com'; match = 'userPrincipalName' })
        $output = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -TestUser 'maya@contoso.com' -Apply 6>&1 | Out-String
        $write = @($sim.writes | Where-Object { $_.path -eq 'servicePrincipals/sp-obj-1/appRoleAssignedTo' })
        Assert-Same $write.Count 1
        Assert-Same "$($write[0].body.principalId) $($write[0].body.resourceId) $($write[0].body.appRoleId)" 'user-1 sp-obj-1 00000000-0000-0000-0000-000000000000'
        Assert-Ok ($sim.scopes -contains 'AppRoleAssignment.ReadWrite.All' -and $output -notmatch 'Next step') 'the permission, and no step left'

        $sim.writes = @()
        $result = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -TestUser 'maya@contoso.com' -UpdateExisting -PassThru -Apply 3>$null 6>$null
        Assert-Same @($sim.writes | Where-Object { $_.path -like '*/appRoleAssignedTo' }).Count 0
        Assert-Same $result.accessAdded $true
    }

    It 'finds an External ID customer by the email they sign in with' {
        $sim.users = @(@{ id = 'user-2'; displayName = 'Sam'; userPrincipalName = 'generated@contoso.onmicrosoft.com'; match = 'identities' })
        & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -TestUser "o'neil@example.com" -Apply *>$null
        Assert-Ok ($sim.lookups[1] -like "*issuerAssignedId eq 'o''neil@example.com' and c/issuer eq 'contoso.onmicrosoft.com'*") 'a lookup by sign-in email'
        Assert-Same @($sim.assigned).Count 1
    }

    It '<Protocol> writes nothing when the test user is <Name>' -TestCases @(
        @{ Protocol = 'Oidc'; Name = 'unknown'; Count = 0; Message = "No user*was found*" }
        @{ Protocol = 'Saml'; Name = 'unknown'; Count = 0; Message = "No user*was found*" }
        @{ Protocol = 'Oidc'; Name = 'ambiguous'; Count = 2; Message = '2 users match*' }
    ) {
        param($Protocol, $Name, $Count, $Message)
        for ($i = 0; $i -lt $Count; $i++) { $sim.users += @{ id = "user-$i"; displayName = 'Maya'; match = 'userPrincipalName' } }
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -TestUser 'maya@contoso.com' -Apply *>$null } $Message
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It '<Protocol> does not guess a role for the test user' -TestCases $both {
        param($Protocol)
        Add-ExistingApp $true
        $sim.sps[0].appRoles = @(@{ id = 'role-1'; isEnabled = $true; allowedMemberTypes = @('User') })
        $sim.users = @(@{ id = 'user-1'; displayName = 'Maya'; match = 'userPrincipalName' })
        $result = & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId -ClientId $existingId -TestUser 'maya@contoso.com' -PassThru -Apply 3>$null 6>$null
        Assert-Same $result.accessAdded $false
        Assert-Same @($sim.assigned).Count 0
    }

    It 'gives several users access' {
        $sim.users = @(@{ id = 'user-1'; displayName = 'Maya'; match = 'maya' }, @{ id = 'user-2'; displayName = 'Sam'; match = 'sam' })
        function Get-Assigned { @($sim.writes | Where-Object { $_.path -like '*/appRoleAssignedTo' } | ForEach-Object { $_.body.principalId }) -join ' ' }
        & $oidcScript -TenantId $tenantId -TestUser 'maya@contoso.com, sam@contoso.com' -Apply *>$null
        Assert-Same (Get-Assigned) 'user-1 user-2'
    }

    It 'gives an existing group access, and leaves its members alone' {
        $sim.groups = @(@{ id = '44444444-4444-4444-4444-444444444444'; displayName = "Tester's group"; description = 'Mine'; securityEnabled = $true })
        & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -TestGroup "Tester's group" -Apply *>$null
        Assert-Same @($sim.writes | Where-Object { $_.path -like 'groups*' }).Count 0
        Assert-Same $sim.assigned[0].principalId '44444444-4444-4444-4444-444444444444'
        Assert-Same (($sim.scopes | Where-Object { $_ -match 'Group|User|Role' }) -join ' ') 'GroupMember.Read.All AppRoleAssignment.ReadWrite.All'
    }

    It 'creates one group for both apps, puts the user in it, and uses it again' {
        $sim.users = @(@{ id = 'user-1'; displayName = 'Maya'; match = 'maya' })
        # The new group is not visible to the SAML script at first.
        $sim.slow = 2
        $result = @(& "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -NewTestGroup 'Testers' -TestUser 'maya@contoso.com' -PassThru -Apply 3>$null 6>$null)
        Assert-Same (($result | ForEach-Object { "$($_.protocol) $($_.accessAdded)" }) -join ' ') 'OIDC True SAML True'
        $created = @($sim.writes | Where-Object { $_.path -eq 'groups' })
        Assert-Same "$($created.Count) $($created[0].body.displayName) $($created[0].body.securityEnabled) $($created[0].body.mailEnabled)" '1 Testers True False'
        # The cleanup script finds the group by these two.
        Assert-Ok ($created[0].body.mailNickname -match '^eeid-sso-test-app-[0-9a-f]{8}$' -and $created[0].body.description -like '*Remove-TestApp.ps1 deletes this group.') 'the marks of the script'
        Assert-Same ($sim.members -join ' ') 'user-1'
        Assert-Same (($sim.assigned | ForEach-Object { $_.principalId } | Select-Object -Unique) -join ' ') $sim.groups[0].id

        $sim.writes = @()
        & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -NewTestGroup 'Testers' -TestUser 'maya@contoso.com' -UpdateExisting -Apply *>$null
        Assert-Same @($sim.writes | Where-Object { $_.path -eq 'groups' -or $_.path -like '*/appRoleAssignedTo' }).Count 0
    }

    It '<Protocol> writes nothing when the group <Name>' -TestCases @(
        @{ Protocol = 'Oidc'; Name = 'does not exist'; Option = 'TestGroup'; Groups = @(); Message = "No group 'Testers' was found*" }
        @{ Protocol = 'Saml'; Name = 'has a common name'; Option = 'TestGroup'; Groups = @('a', 'b'); Message = '2 groups are named*' }
        @{ Protocol = 'Oidc'; Name = 'is not a security group'; Option = 'TestGroup'; Groups = @('mail'); Message = '*is not a security group*' }
        @{ Protocol = 'Saml'; Name = 'to create belongs to somebody else'; Option = 'NewTestGroup'; Groups = @('a'); Message = "*this script didn't create it*" }
    ) {
        param($Protocol, $Name, $Option, $Groups, $Message)
        $sim.groups = @($Groups | ForEach-Object { @{ id = $_; displayName = 'Testers'; description = 'Mine'; securityEnabled = ($_ -ne 'mail') } })
        $choice = @{ $Option = 'Testers' }
        Assert-Fails { & "$scripts/Register-TestApp$Protocol.ps1" -TenantId $tenantId @choice -Apply *>$null } $Message
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }

    It 'explains it when Entra refuses to <Name>' -TestCases @(
        @{ Name = 'create a group'; Refuse = 'groups'; Message = '*Groups Administrator*Forbidden*' }
        @{ Name = 'give a group access'; Refuse = 'servicePrincipals/sp-obj-1/appRoleAssignedTo'; Message = '*P1 or P2*Forbidden*' }
    ) {
        param($Name, $Refuse, $Message)
        $sim.refuse = $Refuse
        Assert-Fails { & $oidcScript -TenantId $tenantId -NewTestGroup 'Testers' -Apply *>$null } $Message
    }

    It 'preview of a new group writes nothing' {
        $output = & "$scripts/Register-TestAppBoth.ps1" -TenantId $tenantId -NewTestGroup 'Testers' 6>&1 | Out-String
        Assert-Ok ($sim.writes.Count -eq 0 -and $sim.scopes -notcontains 'Group.ReadWrite.All') 'no writes, and no write permission'
        Assert-Ok ($output -like '*Testers (new)*nobody yet*') 'the plan'
    }

    It 'asks for no user permissions without a test user' {
        & $oidcScript -TenantId $tenantId -Apply *>$null
        Assert-Same @($sim.scopes | Where-Object { $_ -like 'User.*' -or $_ -like 'Group*' -or $_ -like 'AppRoleAssignment.*' }).Count 0
    }

    It 'SAML picks a free Entity ID when <Name>' -TestCases @(
        @{ Name = 'another app has the usual one'; Live = @(''); Deleted = @(); Expected = '-2' }
        @{ Name = 'a deleted app has the usual one'; Live = @(); Deleted = @(''); Expected = '-2' }
        @{ Name = 'the next one is taken too'; Live = @(''); Deleted = @('-2'); Expected = '-3' }
        @{ Name = 'only a similar one is taken'; Live = @('-old'); Deleted = @(); Expected = '' }
    ) {
        param($Name, $Live, $Deleted, $Expected)
        $usual = 'https://contoso.onmicrosoft.com/eeid-sso-test-app'
        $sim.apps = @($Live | ForEach-Object { @{ id = "other$_"; appId = 'other'; displayName = 'Other app'; identifierUris = @("$usual$_") } })
        $sim.deleted = @($Deleted | ForEach-Object { @{ id = "deleted$_"; displayName = 'Old app'; identifierUris = @("$usual$_") } })
        $result = & $samlScript -TenantId $tenantId -PassThru -Apply 3>$null 6>$null
        Assert-Same $sim.writes[0].body.identifierUris[0] "$usual$Expected"
        Assert-Same $result.samlEntityId "$usual$Expected"

        # A second run keeps it.
        $sim.apps[-1].identifierUris = @("$usual$Expected"); $sim.writes = @()
        $result = & $samlScript -TenantId $tenantId -UpdateExisting -PassThru -Apply 3>$null 6>$null
        Assert-Same $result.samlEntityId "$usual$Expected"
        Assert-Same ($sim.writes[0].body.identifierUris -join ' ') "$usual$Expected"
    }

    It 'SAML refuses a chosen Entity ID that another app has' {
        $sim.apps = @(@{ id = 'other'; appId = 'other'; displayName = 'Other app'; identifierUris = @('https://contoso.onmicrosoft.com/mine') })
        Assert-Fails { & $samlScript -TenantId $tenantId -EntityId 'https://contoso.onmicrosoft.com/mine' -Apply *>$null } "*already used by the app 'Other app'*No changes made."
        Assert-Ok ($sim.writes.Count -eq 0) 'no writes'
    }
}
