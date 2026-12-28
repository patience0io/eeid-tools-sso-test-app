# Shared by Start-TestAppLocally.ps1, Deploy-TestAppToAzure.ps1 and Remove-TestApp.ps1.
# The caller sets $envFile to its settings file, and $target to 'local' or 'production'.
. (Join-Path $PSScriptRoot 'Registration.Common.ps1')
$defaultGroupName = 'EEID Tools - SSO Test App (Test users)'

# Runs the Azure CLI and returns its output as one string.
function Invoke-Az([string[]]$Arguments) {
    $output = & az @Arguments --only-show-errors
    if ($LASTEXITCODE) { throw "The Azure CLI command failed: az $($Arguments[0..2] -join ' '). See the message above." }
    return ($output -join "`n").Trim()
}

# The Azure subscription to use. Signs in first if needed and allowed.
function Get-AzureAccount([string]$Subscription, [bool]$SignIn) {
    $json = & az account show --output json --only-show-errors
    if ($LASTEXITCODE -or -not $json) {
        if (-not $SignIn) { throw 'You are not signed in to Azure. Run: az login' }
        Write-Host 'Sign in with the account that has your Azure subscription. It can differ from your Entra admin account.'
        & az login --output none
        if ($LASTEXITCODE) { throw 'The Azure sign-in failed. See the message above.' }
        $json = Invoke-Az @('account', 'show', '--output', 'json')
    }
    if ($Subscription) { $json = Invoke-Az @('account', 'show', '--subscription', $Subscription, '--output', 'json') }
    return $json | Out-String | ConvertFrom-Json
}

function Invoke-Step([string]$Title, [scriptblock]$Command) {
    Write-Host ''
    Write-Host "== $Title"
    # npm and Vite write UTF-8. PowerShell would read it with the older Windows character set and garble symbols.
    $encoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
        & $Command | Out-Host
    } finally {
        [Console]::OutputEncoding = $encoding
    }
    if ($LASTEXITCODE) { throw "$Title failed. See the message above." }
}

function Set-ProcessVariable([string]$Name, $Value) {
    if ($null -eq $Value) { Remove-Item -LiteralPath "Env:$Name" -ErrorAction SilentlyContinue }
    else { Set-Item -LiteralPath "Env:$Name" -Value $Value }
}

# Status and content of a GET. The status is 0 when there is no answer yet.
function Get-Url([string]$Uri) {
    try {
        $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 20
        return @{ Status = [int]$response.StatusCode; Content = "$($response.Content)" }
    } catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        return @{ Status = $status; Content = '' }
    }
}

# The settings that the build or the local server would use, with any NAME=value arguments tried in place of the saved ones.
function Get-SavedSettings([string[]]$Trial = @()) {
    $json = & node (Join-Path $PSScriptRoot 'setup-settings.mjs') $target @Trial
    if ($LASTEXITCODE) { throw 'Could not read the saved settings. See the message above.' }
    $result = $json | Out-String | ConvertFrom-Json
    $settings = [ordered]@{}
    foreach ($property in $result.settings.PSObject.Properties) {
        if ("$($property.Value)".Trim()) { $settings[$property.Name] = "$($property.Value)".Trim() }
    }
    return @{ Settings = $settings; Error = $result.error; Certificate = $result.certificate }
}

# Asks until the check accepts the answer. The check returns the value to use, or throws to explain a problem.
function Read-Answer([string]$Question, [scriptblock]$Check) {
    for ($attempt = 1; ; $attempt++) {
        $answer = Read-Prompt $Question
        try { return & $Check $answer }
        catch {
            if ($attempt -ge 5) { throw 'Stopped after five tries. No changes made.' }
            Write-Host "  $($_.Exception.Message)"
        }
    }
}

# Turns "contoso" or "contoso.onmicrosoft.com" into a tenant ID with Microsoft's public sign-in information.
function Resolve-Tenant([string]$Answer, [bool]$Workforce) {
    $id = [guid]::Empty
    if ([guid]::TryParse($Answer, [ref]$id)) { return "$id" }
    $name = $Answer.ToLowerInvariant() -replace '^https?://', '' -replace '/.*$', '' -replace '\.(onmicrosoft|ciamlogin)\.com$', ''
    if ($name -notmatch '^[a-z0-9-]+$') { throw 'Enter a name like contoso, or the tenant ID from the Entra admin center.' }
    $signIn = if ($Workforce) { 'login.microsoftonline.com' } else { "$name.ciamlogin.com" }
    $found = Get-Url "https://$signIn/$name.onmicrosoft.com/v2.0/.well-known/openid-configuration"
    if ($found.Content -match '"issuer"\s*:\s*"https://[^/"]+/([0-9a-fA-F-]{36})/') { return $Matches[1] }
    throw "No $(if ($Workforce) { 'workforce' } else { 'External ID' }) tenant named '$name' was found. Check the name, or enter the tenant ID."
}

# Fills in empty or missing settings in the settings file. Values that are already there stay.
function Save-Settings($Values) {
    [string[]]$lines = if (Test-Path -LiteralPath $envFile) { [IO.File]::ReadAllLines($envFile) } else { '# Written by the setup script, and used by later runs. None of these settings is secret.' }
    $changed = $false
    foreach ($name in $Values.Keys) {
        if (-not $Values[$name]) { continue }
        $line = "$name=$($Values[$name])"
        $at = -1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match "^\s*$name\s*=") { $at = $i } }
        if ($at -lt 0) { $lines += $line }
        elseif ($lines[$at] -match '=\s*(""|\x27\x27)?\s*$') { $lines[$at] = $line }
        else { continue }
        $changed = $true
    }
    if ($changed) { [IO.File]::WriteAllLines($envFile, [string[]]$lines) }
}

# Saves the IDs of the registered apps. Warns if the file has other IDs, because later runs would use those.
function Save-Registration($Values) {
    Save-Settings $Values
    $later = (Get-SavedSettings).Settings
    $different = @($Values.Keys | Where-Object { $_ -ne 'VITE_DEFAULT_TENANT_TYPE' -and $later[$_] -ne $Values[$_] })
    if (-not $different.Count) {
        Write-Host "The IDs are saved in $(Split-Path $envFile -Leaf) for later runs."
        return
    }
    Write-Warning "This run uses the new IDs, but your saved settings have others, which later runs could use. To keep the new ones, change these lines in $(Split-Path $envFile -Leaf):"
    foreach ($name in $different) { Write-Host "  $name=$($Values[$name])" }
}

# Stops if a program is missing or too old.
function Assert-Tools([string[]]$Names) {
    $install = @{ node = 'OpenJS.NodeJS.LTS'; npm = 'OpenJS.NodeJS.LTS'; az = 'Microsoft.AzureCLI' }
    foreach ($name in $Names) {
        if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
            throw "$name was not found. Install it (winget install $($install[$name])), then open a new PowerShell window."
        }
    }
    $nodeVersion = [version]((& node --version) -replace '^v', '' -replace '-.*$', '')
    if ($nodeVersion -lt [version]'22.12') { throw "Node.js 22.12 or later is required. This is $nodeVersion." }
}

# Offers to install Microsoft's Graph module, which the registration scripts need.
function Install-GraphModule([bool]$Ask) {
    if (Get-Module -ListAvailable Microsoft.Graph.Authentication) { return }
    $install = 'Install-Module Microsoft.Graph.Authentication -Scope CurrentUser'
    if (-not $Ask) {
        Write-Host "Microsoft's Graph module isn't installed yet. With -Apply, the script offers to install it."
        Write-Host ''
        return
    }
    if ((Read-Prompt "Microsoft's Graph module is needed to register the apps. Install it for your account now? (Y/N)") -ne 'Y') { throw "Stopped. To install it yourself, run: $install" }
    Install-Module Microsoft.Graph.Authentication -Scope CurrentUser -Force
}

function Read-TenantType {
    Write-Host 'Which Entra tenant do you want to test?'
    Write-Host '  1 = External ID, for customers'
    Write-Host '  2 = Workforce, for employees'
    return Read-Answer 'Type 1 or 2 (Enter = 1)' {
        param($Answer)
        if ($Answer -notin @('', '1', '2')) { throw 'Type 1 or 2.' }
        $Answer -eq '2'
    }
}

function Read-Tenant([bool]$Workforce) {
    return Read-Answer 'Tenant name, like contoso in contoso.onmicrosoft.com, or tenant ID' { param($Answer) Resolve-Tenant $Answer $Workforce }
}

function Read-CustomDomain {
    return Read-Answer 'Custom sign-in domain, like login.contoso.com (Enter = none)' {
        param($Answer)
        $domain = $Answer.ToLowerInvariant() -replace '^https?://', '' -replace '/.*$', ''
        $problem = (Get-SavedSettings "VITE_DEFAULT_CUSTOM_DOMAIN=$domain").Error
        if ($problem) { throw $problem }
        $domain
    }
}

function Read-TestUsers([string]$Question, [bool]$Required) {
    return Read-Answer $Question {
        param($Answer)
        $names = @($Answer -split '[,;]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        if ($Required -and -not $names.Count) { throw 'Enter at least one user.' }
        $id = [guid]::Empty
        foreach ($name in $names) {
            if ($name -notmatch '^\S+@\S+$' -and -not [guid]::TryParse($name, [ref]$id)) { throw "'$name' is not a full sign-in name or an object ID from Entra." }
        }
        $names -join ', '
    }
}

# Asks who may sign in. The answers have the names of the registration options.
function Read-TestAccess([bool]$Workforce) {
    Write-Host 'Who may sign in to the test apps?'
    Write-Host '  1 = Users you name'
    Write-Host '  2 = An existing security group'
    Write-Host '  3 = A new security group'
    Write-Host '  4 = Decide later, in Entra'
    if ($Workforce) { Write-Host '  In a workforce tenant, groups need Entra ID P1 or P2.' }
    $choice = Read-Answer 'Type 1, 2, 3 or 4 (Enter = 1)' {
        param($Answer)
        if ($Answer -notin @('', '1', '2', '3', '4')) { throw 'Type 1, 2, 3 or 4.' }
        if ($Answer) { $Answer } else { '1' }
    }
    if ($choice -eq '1') { return @{ TestUser = Read-TestUsers 'Users, like maya@contoso.com. Put commas between several' $true } }
    if ($choice -eq '2') {
        return @{ TestGroup = Read-Answer 'Name or object ID of the group' { param($Answer) if (-not $Answer) { throw 'Enter the name or object ID.' } $Answer } }
    }
    if ($choice -eq '3') {
        $name = Read-Answer "Name for the new group (Enter = $defaultGroupName)" { param($Answer) if ($Answer) { $Answer } else { $defaultGroupName } }
        return @{ NewTestGroup = $name; TestUser = Read-TestUsers 'Users to put in it, like maya@contoso.com. Put commas between several (Enter = add them later in Entra)' $false }
    }
    return @{}
}

# One line for the plan. Without a choice, the caller says what happens instead.
function Get-AccessPlan($Access, [string]$Otherwise) {
    $users = @($Access.TestUser | Where-Object { $_ }) -join ', '
    if ($Access.NewTestGroup) { return "new security group '$($Access.NewTestGroup)', with $(if ($users) { $users } else { 'nobody in it yet' })" }
    $parts = @($(if ($Access.TestGroup) { "security group '$($Access.TestGroup)'" }), $users | Where-Object { $_ })
    if ($parts.Count) { return $parts -join ', and ' }
    return $Otherwise
}

# Registers both apps for the address, and returns the settings for them and whether the chosen users or group got access.
function Register-Apps([string]$BaseUrl, $Options) {
    $registration = @{ BaseUrl = $BaseUrl; GrantConsent = $true; UpdateExisting = $true; PassThru = $true; Apply = $true }
    foreach ($name in $Options.Keys) { if ($Options[$name]) { $registration[$name] = $Options[$name] } }
    Write-Host ''
    $profiles = @(& (Join-Path $PSScriptRoot 'Register-TestAppBoth.ps1') @registration)
    $oidc = $profiles | Where-Object { $_.protocol -eq 'OIDC' } | Select-Object -First 1
    $saml = $profiles | Where-Object { $_.protocol -eq 'SAML' } | Select-Object -First 1
    if (-not $oidc.clientId -or -not $saml.samlEntityId) { throw 'The registration scripts did not return the app IDs.' }
    return @{
        AccessAdded = $oidc.accessAdded -and $saml.accessAdded
        Settings = [ordered]@{
            VITE_DEFAULT_TENANT_TYPE = $oidc.tenantType
            VITE_DEFAULT_TENANT_NAME = $oidc.tenantName
            VITE_DEFAULT_TENANT_ID = $oidc.tenantId
            VITE_DEFAULT_OIDC_CLIENT_ID = $oidc.clientId
            VITE_DEFAULT_SAML_ENTITY_ID = $saml.samlEntityId
        }
    }
}

# Says what is left to do before somebody can sign in, if anything.
function Write-AccessAdvice($Access, [bool]$Added) {
    if ($Added -and -not ($Access.NewTestGroup -and -not $Access.TestUser)) { return }
    Write-Host ''
    if ($Added) {
        Write-Host "Last step: in the Entra admin center, open Groups > All groups > $($Access.NewTestGroup) > Members, and add your test users if they aren't there yet."
    } else {
        Write-Host 'Last step: in the Entra admin center, open Enterprise applications. For each of the two "EEID Tools - SSO Test App" entries, add your test users or a security group under Users and groups.'
    }
}
