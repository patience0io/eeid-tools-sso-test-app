# Tests Start-TestAppLocally.ps1 with fake certificate, npm, server and registration commands. Nothing is contacted.
# Works in Pester 3.4 (built into Windows) and Pester 5, so assertions throw instead of using Should.
Describe 'Local setup script (offline stubs)' {
    BeforeEach {
        # Run a copy, so .env and the certificate are written outside the repository.
        $project = "$TestDrive/project"
        if (Test-Path $project) { Remove-Item $project -Recurse -Force }
        foreach ($folder in @('scripts', 'public')) { New-Item -ItemType Directory -Path "$project/$folder" -Force | Out-Null }
        foreach ($file in @('scripts/Start-TestAppLocally.ps1', 'scripts/Setup.Common.ps1', 'scripts/Registration.Common.ps1', 'scripts/setup-settings.mjs', 'scripts/production-config.js', 'scripts/local-https.js', 'public/staticwebapp.config.json', 'package.json', 'package-lock.json')) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot "../$file") -Destination "$project/$file"
        }
        $start = "$project/scripts/Start-TestAppLocally.ps1"
        $envFile = "$project/.env"
        $tenantId = '11111111-2222-3333-4444-555555555555'
        $newId = '22222222-2222-2222-2222-222222222222'
        # The scripts have their own $TenantId, which the fake commands would see instead of the one above.
        $sim = @{ calls = @(); replies = @{ 'Continue*' = 'Y' }; asked = @(); output = ''; fail = ''; module = $true; userAdded = $true; registration = $null; tenant = $tenantId; started = $null }

        $module = ([uri](Join-Path $PSScriptRoot 'test-certificate.mjs')).AbsoluteUri
        & node --input-type=module -e "import { TEST_CERT_PEM } from '$module'; import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[1], TEST_CERT_PEM);" "$project/test.pem"
        Set-Content -LiteralPath "$project/scripts/New-LocalTestAppCert.ps1" -Value @'
param([string]$HostName, [switch]$TrustCertificate)
$sim.calls += "certificate $HostName $TrustCertificate"
if ($sim.fail -eq 'certificate') { throw 'Windows did not trust the certificate' }
foreach ($name in @('testapp-cert.pem', 'testapp-key.pem')) { Copy-Item "$PSScriptRoot/../test.pem" "$PSScriptRoot/../$name" }
'@
        Set-Content -LiteralPath "$project/scripts/Register-TestAppBoth.ps1" -Value @'
param([guid]$TenantId, [string]$BaseUrl, [string]$UserFlowName, [string[]]$TestUser, [string]$TestGroup, [string]$NewTestGroup, [switch]$GrantConsent, [switch]$UpdateExisting, [switch]$PassThru, [switch]$AllowWorkforce, [switch]$Apply)
$sim.calls += 'register'
$sim.registration = $PSBoundParameters
if ($sim.fail -eq 'register') { throw 'No user was found' }
$type = if ($AllowWorkforce) { 'workforce' } else { 'ciam' }
[pscustomobject]@{ protocol = 'OIDC'; tenantType = $type; tenantName = 'contoso'; tenantId = "$TenantId"; clientId = '22222222-2222-2222-2222-222222222222'; accessAdded = ($TestUser -and $sim.userAdded) }
[pscustomobject]@{ protocol = 'SAML'; tenantType = $type; tenantName = 'contoso'; tenantId = "$TenantId"; samlEntityId = 'https://contoso.onmicrosoft.com/eeid-sso-test-app'; accessAdded = ($TestUser -and $sim.userAdded) }
'@

        # The settings are read for real.
        $realNode = @(Get-Command node -CommandType Application)[0].Source
        function node {
            if ($args[0] -eq '--version') { $global:LASTEXITCODE = 0; return 'v24.1.0' }
            if ("$($args[0])" -notlike '*vite*') { return & $realNode @args }
            $sim.calls += "start $($args[1..9] -join ' ')"
            $sim.started = "$env:VITE_DEFAULT_OIDC_CLIENT_ID"
            $global:LASTEXITCODE = [int]($sim.fail -eq 'start')
        }
        function npm {
            $sim.calls += "npm $($args[0])"
            New-Item -ItemType Directory -Path "$project/node_modules" -Force | Out-Null
            Set-Content -LiteralPath "$project/node_modules/.package-lock.json" -Value '{}'
            $global:LASTEXITCODE = 0
        }
        function Get-Module { if ($sim.module) { 'Microsoft.Graph.Authentication' } }
        function Install-Module { $sim.calls += 'install-module' }
        function Read-Host($Prompt) {
            $sim.asked += $Prompt
            foreach ($pattern in $sim.replies.Keys) { if ($Prompt -like $pattern) { return $sim.replies[$pattern] } }
            # The first choice needs a user.
            if ($Prompt -like 'Users, like*') { return 'maya@contoso.com' }
            return ''
        }
        function Write-Host($Text) { $sim.output += "$Text`n" }
        function Invoke-WebRequest($Uri, [switch]$UseBasicParsing, $TimeoutSec) {
            if ($Uri -notlike 'https://contoso.ciamlogin.com/contoso.onmicrosoft.com/*') { throw 'invalid_tenant' }
            @{ StatusCode = 200; Content = "{`"issuer`":`"https://sign-in.example/$($sim.tenant)/v2.0`"}" }
        }

        function Assert-Same($Actual, $Expected) {
            if ($Actual -cne $Expected) { throw "Expected '$Expected', got '$Actual'." }
        }
        function Assert-Fails([scriptblock]$Action, $Pattern) {
            $message = $null
            try { & $Action } catch { $message = $_.Exception.Message }
            if ($message -notlike $Pattern) { throw "Expected an error like '$Pattern', got '$message'." }
        }
        function Get-Steps { $sim.calls -join ' > ' }
        function Get-Setting($Name) { @(Get-Content $envFile | Where-Object { $_ -like "$Name=*" }) -join ' ' }
        $startStep = 'start --open --strictPort'
        $allSteps = "certificate localhost True > npm install > register > $startStep"
    }

    It 'preview asks and changes nothing, even without the Graph module' {
        $sim.module = $false
        & $start *>$null
        Assert-Same @($sim.asked).Count 0
        Assert-Same (Get-Steps) ''
        Assert-Same (Test-Path $envFile) $false
    }

    It 'sets everything up, and only starts the app the second time' {
        $sim.replies['Tenant name*'] = 'contoso'; $sim.replies['Custom sign-in domain*'] = 'https://login.contoso.com/'; $sim.replies['Users, like*'] = 'maya@contoso.com'
        & $start -Apply *>$null
        Assert-Same (Get-Steps) $allSteps
        Assert-Same $sim.registration.BaseUrl 'https://localhost:3000'
        Assert-Same "$($sim.registration.TestUser)" 'maya@contoso.com'
        Assert-Same ([bool]$sim.registration.GrantConsent) $true
        $written = @(Get-Content $envFile | Where-Object { $_ -notlike '#*' }) -join ' '
        Assert-Same $written "VITE_DEFAULT_TENANT_TYPE=ciam VITE_DEFAULT_TENANT_ID=$tenantId VITE_DEFAULT_CUSTOM_DOMAIN=login.contoso.com VITE_DEFAULT_TENANT_NAME=contoso VITE_DEFAULT_OIDC_CLIENT_ID=$newId VITE_DEFAULT_SAML_ENTITY_ID=https://contoso.onmicrosoft.com/eeid-sso-test-app"
        if ([IO.File]::ReadAllText($envFile) -like '*maya*') { throw 'The test user must not be saved.' }
        if ($sim.output -like '*Last step*') { throw 'There is no step left when the user was added.' }

        $sim.calls = @(); $sim.asked = @()
        & $start -Apply *>$null
        Assert-Same (Get-Steps) $startStep
        Assert-Same @($sim.asked).Count 0
    }

    It 'explains how to add a user when <Name>' -TestCases @(
        @{ Name = 'none was given'; User = '' }
        @{ Name = 'the apps have their own roles'; User = 'maya@contoso.com' }
    ) {
        param($Name, $User)
        if (-not $User) { $sim.replies['Type 1, 2, 3*'] = '4' }
        $sim.userAdded = $false; $sim.replies['Tenant name*'] = $tenantId; $sim.replies['Users, like*'] = $User
        & $start -Apply *>$null
        if ($sim.output -notlike '*Last step*Users and groups*') { throw 'Expected the last step.' }
    }

    It 'changes nothing without a yes' {
        $sim.replies = @{ 'Tenant name*' = 'contoso'; 'Continue*' = '' }
        Assert-Fails { & $start -Apply *>$null } 'Stopped. No changes made.'
        Assert-Same (Get-Steps) ''
        Assert-Same (Test-Path $envFile) $false
    }

    It 'asks only for the test user again when it was not found' {
        $sim.replies['Tenant name*'] = 'contoso'; $sim.replies['Users, like*'] = 'typo@contoso.com'; $sim.fail = 'register'
        Assert-Fails { & $start -Apply *>$null } 'No user was found'
        $sim.fail = ''; $sim.asked = @(); $sim.calls = @()
        & $start -Apply *>$null
        Assert-Same @($sim.asked | Where-Object { $_ -notlike 'Continue*' -and $_ -notlike 'Users, like*' -and $_ -notlike 'Type 1, 2, 3*' }).Count 0
        Assert-Same (Get-Steps) "register > $startStep"
    }

    It 'stops when Windows does not trust the certificate' {
        $sim.fail = 'certificate'
        Assert-Fails { & $start -TenantId $tenantId -Apply *>$null } 'Windows did not trust*'
        Assert-Same (Get-Steps) 'certificate localhost True'
    }

    It 'adds another user to a finished setup' {
        & $start -TenantId $tenantId -Apply *>$null
        $sim.calls = @(); $sim.asked = @()
        & $start -TestUser 'sam@contoso.com' -Apply *>$null
        Assert-Same (Get-Steps) "register > $startStep"
        Assert-Same "$($sim.registration.TestUser)" 'sam@contoso.com'
        Assert-Same "$($sim.registration.TenantId)" $tenantId
    }

    It 'remembers a workforce tenant' {
        $sim.replies['Type 1, 2, 3*'] = '4'; $sim.replies['Type 1 or 2*'] = '2'; $sim.replies['Tenant name*'] = $tenantId
        & $start -Apply *>$null
        Assert-Same @($sim.asked | Where-Object { $_ -like 'Custom sign-in*' }).Count 0
        & $start -UserFlowName 'Flow' -Apply *>$null
        Assert-Same ([bool]$sim.registration.AllowWorkforce) $true
    }

    It 'keeps saved values, and uses the new ones for this run' {
        Set-Content -LiteralPath $envFile -Value 'VITE_PORT=3100', 'VITE_DEFAULT_TENANT_ID=99999999-9999-9999-9999-999999999999', 'VITE_DEFAULT_OIDC_CLIENT_ID=old'
        & $start -TenantId $tenantId -Apply *>$null
        Assert-Same $sim.registration.BaseUrl 'https://localhost:3100'
        Assert-Same (Get-Setting 'VITE_DEFAULT_OIDC_CLIENT_ID') 'VITE_DEFAULT_OIDC_CLIENT_ID=old'
        Assert-Same $sim.started $newId
        Assert-Same "$env:VITE_DEFAULT_OIDC_CLIENT_ID" ''
        if ($sim.output -notlike "*VITE_DEFAULT_OIDC_CLIENT_ID=$newId*") { throw 'Expected the new ID to be shown.' }
    }

    It 'reports a server that does not start' {
        $sim.fail = 'start'
        Assert-Fails { & $start -TenantId $tenantId -Apply *>$null } 'The app stopped*'
    }

    It 'does not replace a custom certificate' {
        Set-Content -LiteralPath $envFile -Value 'VITE_SSL_CERT=mine.pem'
        Assert-Fails { & $start -TenantId $tenantId -Apply *>$null } 'Fix VITE_SSL_CERT*mine.pem*'
        Assert-Same (Get-Steps) ''
    }

    It 'removes a certificate that Windows was not allowed to trust' {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'New-LocalTestAppCert.ps1') -Destination "$project/scripts" -Force
        Set-Content -LiteralPath "$project/in-store" -Value 'certificate'
        function New-SelfSignedCertificate { [pscustomobject]@{ PSPath = "$project/in-store" } }
        function Export-PfxCertificate($Cert, $FilePath, $Password) { Set-Content -LiteralPath $FilePath -Value 'pfx' }
        function openssl { Set-Content -LiteralPath $args[[array]::IndexOf($args, '-out') + 1] -Value 'pem'; $global:LASTEXITCODE = 0 }
        function New-Object {
            $store = [pscustomobject]@{}
            $store | Add-Member ScriptMethod Open {}
            $store | Add-Member ScriptMethod Add { throw 'canceled by the user' }
            $store | Add-Member ScriptMethod Close {}
            $store
        }
        Assert-Fails { & "$project/scripts/New-LocalTestAppCert.ps1" -TrustCertificate *>$null } 'Windows did not trust the certificate*choose Yes*'
        Assert-Same @(Get-ChildItem -LiteralPath $project | Where-Object { $_.Name -like 'testapp-*' -or $_.Name -eq 'in-store' }).Count 0
    }
}
