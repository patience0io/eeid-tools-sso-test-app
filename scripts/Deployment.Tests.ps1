# Tests Deploy-TestAppToAzure.ps1 with fake Azure, npm and registration commands. Nothing is contacted.
# Works in Pester 3.4 (built into Windows) and Pester 5, so assertions throw instead of using Should.
Describe 'Azure deployment script (offline stubs)' {
    BeforeEach {
        # Run a copy, so .env.production is written outside the repository.
        $project = "$TestDrive/project"
        if (Test-Path $project) { Remove-Item $project -Recurse -Force }
        New-Item -ItemType Directory -Path "$project/scripts" -Force | Out-Null
        New-Item -ItemType Directory -Path "$project/public" -Force | Out-Null
        foreach ($file in @('scripts/Deploy-TestAppToAzure.ps1', 'scripts/Setup.Common.ps1', 'scripts/Registration.Common.ps1', 'scripts/setup-settings.mjs', 'scripts/local-https.js', 'scripts/production-config.js', 'public/staticwebapp.config.json', 'package.json')) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot "../$file") -Destination "$project/$file"
        }
        $deploy = "$project/scripts/Deploy-TestAppToAzure.ps1"
        $envFile = "$project/.env.production"
        $tenantId = '11111111-2222-3333-4444-555555555555'
        $newId = '22222222-2222-2222-2222-222222222222'

        $sim = @{ calls = @(); site = $false; plan = 'Free'; answer = 'DEPLOY'; fail = ''; page = 200; api = 400; live = 'assets/index-new.js'; replies = @{}; asked = @(); module = $true; signedIn = $true; tokenHosts = ''; output = ''; ranges = $null; registration = $null; built = $null; uploadToken = $null }

        # The script has its own $TenantId, which the fake commands would see instead of the one above.
        $sim.tenant = $tenantId

        Set-Content -LiteralPath "$project/scripts/Register-TestAppBoth.ps1" -Value @'
param([guid]$TenantId, [string]$BaseUrl, [string]$UserFlowName, [string[]]$TestUser, [string]$TestGroup, [string]$NewTestGroup, [switch]$GrantConsent, [switch]$UpdateExisting, [switch]$PassThru, [switch]$AllowWorkforce, [switch]$Apply)
$sim.calls += 'register'
$sim.registration = $PSBoundParameters
$type = if ($AllowWorkforce) { 'workforce' } else { 'ciam' }
[pscustomobject]@{ protocol = 'OIDC'; tenantType = $type; tenantName = 'contoso'; tenantId = "$TenantId"; clientId = '22222222-2222-2222-2222-222222222222'; accessAdded = [bool]($TestUser -or $TestGroup -or $NewTestGroup) }
[pscustomobject]@{ protocol = 'SAML'; tenantType = $type; tenantName = 'contoso'; tenantId = "$TenantId"; samlEntityId = 'https://contoso.onmicrosoft.com/eeid-sso-test-app'; accessAdded = [bool]($TestUser -or $TestGroup -or $NewTestGroup) }
'@

        function Complete-Call($Name) {
            $sim.calls += $Name
            $global:LASTEXITCODE = [int]($sim.fail -and $Name -like $sim.fail)
        }
        function az {
            $line = $args -join ' '
            Complete-Call "az $line"
            switch -Wildcard ($line) {
                'login*' { $sim.signedIn = $true }
                'account show*' { if ($sim.signedIn) { return '{"id":"sub-1","name":"Lab"}' } else { $global:LASTEXITCODE = 1 } }
                'group exists*' { return "$($sim.site)".ToLower() }
                'staticwebapp list*' { return '[{"name":"swa-eeid-sso-test-app","defaultHostname":"old.azurestaticapps.net","sku":{"name":"' + $sim.plan + '"}}]' }
                'deployment group create*' { return 'new.azurestaticapps.net' }
                'staticwebapp secrets list*' { return 'mock-deploy-token' }
            }
        }
        # The settings are read for real.
        $realNode = @(Get-Command node -CommandType Application)[0].Source
        function node { if ($args[0] -eq '--version') { $global:LASTEXITCODE = 0; 'v24.1.0' } else { & $realNode @args } }
        function npm {
            Complete-Call "npm $($args -join ' ')"
            if ("$args" -eq 'run build') {
                New-Item -ItemType Directory -Path "$project/build" -Force | Out-Null
                Set-Content -LiteralPath "$project/build/index.html" -Value '<script src="/assets/index-new.js"></script>'
                $sim.ranges = $env:VITE_ALLOWED_IP_RANGES
                $sim.built = "$env:VITE_DEFAULT_TENANT_TYPE $env:VITE_DEFAULT_OIDC_CLIENT_ID $env:VITE_DEFAULT_SAML_ENTITY_ID"
            }
        }
        function npx { Complete-Call "npx $($args -join ' ')"; $sim.uploadToken = $env:SWA_CLI_DEPLOYMENT_TOKEN }
        function Get-Module { if ($sim.module) { 'Microsoft.Graph.Authentication' } }
        function Install-Module { $sim.calls += 'install-module' }
        function Read-Host($Prompt) {
            if ($Prompt -like '*DEPLOY*') { return $sim.answer }
            $sim.asked += $Prompt
            foreach ($pattern in $sim.replies.Keys) {
                if ($Prompt -like $pattern) {
                    # Each answer is used once, and the last one repeats.
                    $queue = @($sim.replies[$pattern])
                    if ($queue.Count -gt 1) { $sim.replies[$pattern] = @($queue[1..($queue.Count - 1)]) }
                    return $queue[0]
                }
            }
            # The first choice needs a user.
            if ($Prompt -like 'Users, like*') { return 'maya@contoso.com' }
            return ''
        }
        function Write-Host($Text) { $sim.output += "$Text`n" }
        function Start-Sleep($Seconds) {}
        function Invoke-WebRequest($Uri, [switch]$UseBasicParsing, $TimeoutSec) {
            $sim.calls += "GET $Uri"
            if ($Uri -like '*openid-configuration') {
                if ($Uri -notlike '*/contoso.onmicrosoft.com/*') { throw 'invalid_tenant' }
                return @{ StatusCode = 200; Content = "{`"issuer`":`"https://sign-in.example/$($sim.tenant)/v2.0`"}" }
            }
            @{ StatusCode = $(if ($Uri -like '*/api/slo') { $sim.api } else { $sim.page }); Content = "<script src=`"/$($sim.live)`"></script>" }
        }

        function Get-Changes {
            ($sim.calls | Where-Object { $_ -match '^(register|install-module|npm|npx|az (login|group create|deployment|staticwebapp secrets))' } |
                ForEach-Object { ($_ -replace '^az (\S+( \S+)?).*', 'az $1') -replace '^npx .*', 'npx' -replace ' --no-audit --no-fund', '' }) -join ' > '
        }
        function Assert-Same($Actual, $Expected) {
            if ($Actual -cne $Expected) { throw "Expected '$Expected', got '$Actual'." }
        }
        function Assert-Fails([scriptblock]$Action, $Pattern) {
            $message = $null
            try { & $Action } catch { $message = $_.Exception.Message }
            if ($message -notlike $Pattern) { throw "Expected an error like '$Pattern', got '$message'." }
        }
        $build = 'npm install > npm --prefix ./api install > npm run build'
    }

    It 'preview changes nothing' {
        & $deploy -TenantId $tenantId *>$null
        Assert-Same (Get-Changes) ''
        Assert-Same (Test-Path $envFile) $false
    }

    It 'changes nothing without the typed confirmation' {
        $sim.answer = 'yes'
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } 'Confirmation failed*'
        Assert-Same (Get-Changes) ''
    }

    It 'creates the site, registers it, builds, uploads and checks it' {
        & $deploy -TenantId $tenantId -UserFlowName 'CustomerSignIn' -Apply *>$null
        Assert-Same (Get-Changes) "az group create > az deployment group > register > $build > az staticwebapp secrets > npx"
        Assert-Same $sim.registration.BaseUrl 'https://new.azurestaticapps.net'
        Assert-Same $sim.registration.UserFlowName 'CustomerSignIn'
        Assert-Same ([bool]$sim.registration.UpdateExisting) $true
        Assert-Same $sim.built "ciam $newId https://contoso.onmicrosoft.com/eeid-sso-test-app"
        Assert-Same @($sim.calls | Where-Object { $_ -eq 'GET https://new.azurestaticapps.net/api/slo' }).Count 1
        Assert-Same @(Get-Content $envFile | Where-Object { $_ -eq "VITE_DEFAULT_OIDC_CLIENT_ID=$newId" }).Count 1
    }

    It 'says why it is waiting for a new site' {
        $sim.api = 404
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } "The page works, but the API doesn't*"
        if ($sim.output -notlike '*Not ready yet (page: new version, API: HTTP 404)*') { throw 'Expected the progress.' }
    }

    It 'shows the symbols that npm and Vite print' {
        $before = [Console]::OutputEncoding
        try {
            [Console]::OutputEncoding = [Text.Encoding]::GetEncoding(437)
            . "$project/scripts/Setup.Common.ps1"
            function Out-Host { $sim.output += "$($input)" }
            Invoke-Step 'Build' { & $realNode -e "console.log(String.fromCharCode(0x2713))" }
            Assert-Same ([int]$sim.output.Trim()[-1]) 0x2713
            Assert-Same ([Console]::OutputEncoding.CodePage) 437
        } finally {
            [Console]::OutputEncoding = $before
        }
    }

    It 'keeps the deployment token off the command line and removes it afterwards' {
        & $deploy -TenantId $tenantId -Apply *>$null
        Assert-Same $sim.uploadToken 'mock-deploy-token'
        Assert-Same @($sim.calls | Where-Object { $_ -like '*mock-deploy-token*' }).Count 0
        Assert-Same "$env:SWA_CLI_DEPLOYMENT_TOKEN$env:VITE_DEFAULT_OIDC_CLIENT_ID" ''
    }

    It 'keeps an existing site and the values in .env.production' {
        $sim.site = $true
        Set-Content -LiteralPath $envFile -Value 'VITE_DEFAULT_OIDC_CLIENT_ID=old'
        $sim.replies = @{ 'Type 1, 2, 3 or 4*' = '4' }
        & $deploy -TenantId $tenantId -Apply *>$null
        Assert-Same (Get-Changes) "register > $build > az staticwebapp secrets > npx"
        Assert-Same $sim.registration.BaseUrl 'https://old.azurestaticapps.net'
        Assert-Same $sim.built "ciam $newId https://contoso.onmicrosoft.com/eeid-sso-test-app"
        # Empty and missing settings are filled in. A different one stays.
        Assert-Same @(Get-Content $envFile)[0] 'VITE_DEFAULT_OIDC_CLIENT_ID=old'
        Assert-Same @(Get-Content $envFile | Where-Object { $_ -like 'VITE_DEFAULT_OIDC_CLIENT_ID=*' }).Count 1
        # The SAML app isn't in the file, so this is still the first setup.
        Assert-Same (@($sim.asked) -join ' ') 'Type 1, 2, 3 or 4 (Enter = 1)'
        if ($sim.output -notlike "*VITE_DEFAULT_OIDC_CLIENT_ID=$newId*") { throw "Expected the new ID to be shown: $($sim.output)" }
    }

    It 'sets the tenant type for a workforce tenant' {
        & $deploy -TenantId $tenantId -AllowWorkforce -Apply *>$null
        Assert-Same ([bool]$sim.registration.AllowWorkforce) $true
        Assert-Same ($sim.built -split ' ')[0] 'workforce'
    }

    It '-UpdateOnly uploads new code without contacting Entra' {
        $sim.site = $true
        & $deploy -UpdateOnly -Apply *>$null
        Assert-Same (Get-Changes) "$build > az staticwebapp secrets > npx"
    }

    It '-UpdateOnly refuses when there is no site' {
        Assert-Fails { & $deploy -UpdateOnly -Apply *>$null } "There is no site named*"
        Assert-Same (Get-Changes) ''
    }

    It 'stops when <Name> fails' -TestCases @(
        @{ Name = 'the Azure deployment'; Fail = 'az deployment*'; Last = 'az deployment group' }
        @{ Name = 'the build'; Fail = 'npm run build'; Last = 'npm run build' }
        @{ Name = 'the upload'; Fail = 'npx*'; Last = 'npx' }
    ) {
        param($Name, $Fail, $Last)
        $sim.fail = $Fail
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } '*failed*See the message above.'
        Assert-Same ((Get-Changes) -split ' > ')[-1] $Last
        Assert-Same "$env:SWA_CLI_DEPLOYMENT_TOKEN$env:VITE_DEFAULT_OIDC_CLIENT_ID" ''
    }

    It 'reports a site whose API is missing' {
        $sim.api = 404
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } "The page works, but the API doesn't (HTTP 404)*"
    }

    It 'reports an upload that left the old version running' {
        $sim.site = $true; $sim.live = 'assets/index-old.js'
        Assert-Fails { & $deploy -UpdateOnly -Apply *>$null } "The site isn't serving this build*"
    }

    It 'accepts a site that an IP allowlist closes to this computer' {
        $sim.site = $true; $sim.plan = 'Standard'; $sim.page = 403; $sim.api = 403; $sim.live = ''
        Set-Content -LiteralPath $envFile -Value 'VITE_ALLOWED_IP_RANGES=203.0.113.42/32'
        & $deploy -UpdateOnly -Apply *>$null
        Assert-Same ((Get-Changes) -split ' > ')[-1] 'npx'
    }

    It 'shows the saved settings before it asks, and which ones the registration replaces' {
        $sim.answer = 'no'
        Set-Content -LiteralPath $envFile -Value 'VITE_DEFAULT_TENANT_ID=99999999-9999-9999-9999-999999999999', 'VITE_DEFAULT_OIDC_CLIENT_ID=old-id', 'VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com'
        $warnings = & { try { & $deploy -TenantId $tenantId -Apply } catch { } } 3>&1
        if ($sim.output -notlike '*VITE_DEFAULT_CUSTOM_DOMAIN = login.contoso.com*' -or $sim.output -like '*old-id*') { throw "Unexpected plan: $($sim.output)" }
        if ("$warnings" -notlike '*for another tenant (99999999-*') { throw "Unexpected warnings: $warnings" }
    }

    It 'asks what to do about IP restrictions on the Free plan: <Choice>' -TestCases @(
        @{ Choice = 'S'; Site = $false; Sku = 'Standard'; Ranges = '' }
        @{ Choice = 'O'; Site = $false; Sku = 'Free'; Ranges = ' ' }
        @{ Choice = 'O'; Site = $true; Sku = ''; Ranges = ' ' }
        @{ Choice = ''; Site = $false; Sku = ''; Ranges = 'stopped' }
        @{ Choice = 'S'; Site = $true; Sku = ''; Ranges = 'stopped' }
    ) {
        param($Choice, $Site, $Sku, $Ranges)
        $sim.replies = @{ '*to stop' = $Choice }; $sim.site = $Site
        Set-Content -LiteralPath $envFile -Value 'VITE_ALLOWED_IP_RANGES=203.0.113.42/32'
        if ($Ranges -eq 'stopped') {
            Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } 'Stopped. No changes made.'
            Assert-Same (Get-Changes) ''
            return
        }
        & $deploy -TenantId $tenantId -Apply *>$null
        # An empty value means that the build reads the saved ranges. A space clears them.
        Assert-Same "$($sim.ranges)" $Ranges
        if ($Sku) { Assert-Same @($sim.calls | Where-Object { $_ -like "az deployment group create*skuName=$Sku *" }).Count 1 }
        Assert-Same "$env:VITE_ALLOWED_IP_RANGES" ''
    }

    It 'preview explains the IP choices without asking' {
        Set-Content -LiteralPath $envFile -Value 'VITE_ALLOWED_IP_RANGES=203.0.113.42/32'
        & $deploy -TenantId $tenantId 3>$null
        if ($sim.output -notlike '*-SkipIpRestrictions*Preview only*') { throw "Unexpected preview: $($sim.output)" }
        Assert-Same (Get-Changes) ''
    }

    It 'asks for the settings when there is no .env.production, and needs no answers the second time' {
        $sim.replies = @{ 'Tenant name*' = 'contoso'; 'Custom sign-in domain*' = 'https://login.contoso.com/' }
        & $deploy -Apply *>$null
        Assert-Same "$($sim.registration.TenantId)" $tenantId
        Assert-Same @($sim.calls | Where-Object { $_ -like 'GET https://contoso.ciamlogin.com/*' }).Count 1
        Assert-Same @($sim.calls | Where-Object { $_ -like 'az deployment*skuName=Free allowedTokenHosts=login.contoso.com *' }).Count 1
        $written = @(Get-Content $envFile | Where-Object { $_ -notlike '#*' }) -join ' '
        Assert-Same $written "VITE_DEFAULT_TENANT_TYPE=ciam VITE_DEFAULT_TENANT_ID=$tenantId VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com VITE_DEFAULT_TENANT_NAME=contoso VITE_DEFAULT_OIDC_CLIENT_ID=$newId VITE_DEFAULT_SAML_ENTITY_ID=https://contoso.onmicrosoft.com/eeid-sso-test-app"

        $sim.asked = @(); $sim.registration = $null; $sim.site = $true
        & $deploy -Apply *>$null
        Assert-Same @($sim.asked).Count 0
        Assert-Same "$($sim.registration.TenantId)" $tenantId
    }

    It 'remembers a workforce tenant' {
        $sim.replies = @{ 'Type 1 or 2*' = '2'; 'Tenant name*' = $tenantId }
        & $deploy -Apply *>$null
        Assert-Same @($sim.asked | Where-Object { $_ -like 'Custom sign-in*' }).Count 0
        $sim.registration = $null
        & $deploy -Apply *>$null
        Assert-Same ([bool]$sim.registration.AllowWorkforce) $true
    }

    It 'asks again after a wrong answer, and uses the Standard plan for an IP limit' {
        $sim.replies = @{ 'Type 1 or 2*' = @('3', '1'); 'Tenant name*' = @('', 'fabrikam', 'contoso'); 'Custom sign-in domain*' = @('not a domain', ''); 'IP addresses*' = @('203.0.113.42/99', '203.0.113.42/32') }
        & $deploy -Apply *>$null
        Assert-Same @($sim.asked).Count 11
        Assert-Same @($sim.calls | Where-Object { $_ -like 'az deployment*skuName=Standard *' }).Count 1
        Assert-Same @(Get-Content $envFile | Where-Object { $_ -eq 'VITE_ALLOWED_IP_RANGES=203.0.113.42/32' }).Count 1
    }

    It 'saves nothing when the confirmation is refused' {
        $sim.answer = 'no'; $sim.replies = @{ 'Tenant name*' = 'contoso' }
        Assert-Fails { & $deploy -Apply *>$null } 'Confirmation failed*'
        Assert-Same (Test-Path $envFile) $false
    }

    It 'keeps the answers when a later step fails' {
        $sim.fail = 'az deployment*'; $sim.replies = @{ 'Tenant name*' = 'contoso' }
        Assert-Fails { & $deploy -Apply *>$null } '*failed*'
        Assert-Same @(Get-Content $envFile | Where-Object { $_ -eq "VITE_DEFAULT_TENANT_ID=$tenantId" }).Count 1
    }

    It 'fills in the empty lines of a copied example file' {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../.env.production.example') -Destination $envFile
        $sim.replies = @{ 'Tenant name*' = 'contoso' }
        $before = @(Get-Content $envFile).Count
        & $deploy -Apply *>$null
        Assert-Same @(Get-Content $envFile).Count $before
        Assert-Same @(Get-Content $envFile | Where-Object { $_ -eq "VITE_DEFAULT_OIDC_CLIENT_ID=$newId" }).Count 1
    }

    It 'adds the test user, without saving who it is' {
        $sim.replies = @{ 'Users, like*' = @('', 'maya', 'maya@contoso.com; sam@contoso.com') }
        & $deploy -TenantId $tenantId -Apply *>$null
        Assert-Same "$($sim.registration.TestUser)" 'maya@contoso.com, sam@contoso.com'
        if ([IO.File]::ReadAllText($envFile) -like '*maya*') { throw 'The test user must not be saved.' }
        if ($sim.output -like '*Last step*') { throw 'There is no step left when the user was added.' }

        $sim.asked = @()
        & $deploy -TestUser 'sam@contoso.com' -Apply *>$null
        Assert-Same @($sim.asked).Count 0
        Assert-Same "$($sim.registration.TestUser)" 'sam@contoso.com'
    }

    It 'offers <Name>' -TestCases @(
        @{ Name = 'an existing group'; Replies = @{ 'Type 1, 2*' = '2'; 'Name or object ID*' = 'Testers' }; Expected = 'TestGroup=Testers'; Plan = "security group 'Testers'"; LastStep = $false }
        @{ Name = 'a new group'; Replies = @{ 'Type 1, 2*' = '3'; 'Users to put in it*' = 'maya@contoso.com' }; Expected = 'NewTestGroup=EEID Tools - SSO Test App (Test users) TestUser=maya@contoso.com'; Plan = 'with maya@contoso.com'; LastStep = $false }
        @{ Name = 'an empty new group'; Replies = @{ 'Type 1, 2*' = '3'; 'Name for the new group*' = 'Testers' }; Expected = 'NewTestGroup=Testers'; Plan = 'nobody in it yet'; LastStep = $true }
        @{ Name = 'to decide later'; Replies = @{ 'Type 1, 2*' = @('5', '4') }; Expected = ''; Plan = 'Who signs in: nobody yet'; LastStep = $true }
    ) {
        param($Name, $Replies, $Expected, $Plan, $LastStep)
        $sim.replies = $Replies.Clone()
        & $deploy -TenantId $tenantId -Apply *>$null
        $given = @('NewTestGroup', 'TestGroup', 'TestUser' | Where-Object { $sim.registration.ContainsKey($_) } | ForEach-Object { "$_=$($sim.registration[$_])" }) -join ' '
        Assert-Same $given $Expected
        if ($sim.output -notlike "*$Plan*") { throw "Expected '$Plan' in: $($sim.output)" }
        Assert-Same ($sim.output -like '*Last step*') $LastStep
    }

    It 'does not accept an existing and a new group together' {
        Assert-Fails { & $deploy -TenantId $tenantId -TestGroup 'A' -NewTestGroup 'B' -Apply *>$null } '*but not both.'
        Assert-Same (Get-Changes) ''
    }

    It 'preview without settings asks nothing' {
        & $deploy *>$null
        Assert-Same @($sim.asked).Count 0
        Assert-Same (Test-Path $envFile) $false
    }

    It 'rejects a broken setting before it creates anything' {
        Set-Content -LiteralPath $envFile -Value 'VITE_DEFAULT_CUSTOM_DOMAIN=https://login.contoso.com'
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } 'Fix this setting*bare DNS hostname*'
        Assert-Same (Get-Changes) ''
    }

    It 'offers to install the Graph module and to sign in to Azure' {
        $sim.module = $false; $sim.signedIn = $false
        Assert-Fails { & $deploy -TenantId $tenantId -Apply *>$null } 'Stopped. To install it yourself*'
        Assert-Same (Get-Changes) ''
        $sim.replies = @{ '*Install it*' = 'Y' }
        & $deploy -TenantId $tenantId -Apply *>$null
        Assert-Same ((Get-Changes) -split ' > ')[0] 'install-module'
        Assert-Same ((Get-Changes) -split ' > ')[1] 'az login --output'
    }
}
