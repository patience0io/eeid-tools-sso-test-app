<#
.SYNOPSIS
    Set up SSO Test App on this PC, register it in Entra, and start it.

.DESCRIPTION
    Preview by default. With -Apply, the first run asks a few questions, shows its plan and asks before it
    changes anything. It then creates an HTTPS certificate for localhost, installs the packages, registers the
    OIDC and SAML 2.0 test apps, saves the settings in .env, and opens the app in your browser.

    Later runs only do what is missing, so the same command starts the app again.

.PARAMETER TenantId
    Entra tenant ID GUID to register the test apps in. Defaults to the one in .env. If there is none, the script
    asks for it.

.PARAMETER TestUser
    Users who may sign in: sign-in names, emails or object IDs. The first run asks who may sign in. Use this to
    add users later. With -NewTestGroup, they become members of the group.

.PARAMETER TestGroup
    Name or object ID of an existing security group whose members may sign in.

.PARAMETER NewTestGroup
    Name of a security group to create, whose members may sign in. If this script created it before, it is used again.

.PARAMETER UserFlowName
    Optional Entra External ID user flow display name to link to both apps. You can also link them later in Entra.

.PARAMETER AllowWorkforce
    Allow a regular Entra ID (workforce) tenant instead of External ID.

.PARAMETER Apply
    Make the changes after confirmation, and start the app.

.EXAMPLE
    .\scripts\Start-TestAppLocally.ps1 -Apply

.EXAMPLE
    .\scripts\Start-TestAppLocally.ps1 -TestUser "maya@contoso.com" -Apply
#>
[CmdletBinding()]
param(
    [guid]$TenantId,

    [string[]]$TestUser,

    [string]$TestGroup,

    [string]$NewTestGroup,

    [string]$UserFlowName,

    [switch]$AllowWorkforce,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).ProviderPath
$envFile = Join-Path $root '.env'
$target = 'local'
. (Join-Path $PSScriptRoot 'Setup.Common.ps1')
if ($TestGroup -and $NewTestGroup) { throw 'Use -TestGroup for a group that exists, or -NewTestGroup to create one, but not both.' }
$access = @{ TestUser = $TestUser; TestGroup = $TestGroup; NewTestGroup = $NewTestGroup }
$hasAccess = [bool]($TestUser -or $TestGroup -or $NewTestGroup)

# 1. See what is already here.
Assert-Tools @('node', 'npm')
$read = Get-SavedSettings
if ($read.Error) { throw "Fix this setting in .env first: $($read.Error)" }
$saved = $read.Settings
$isNewFile = -not (Test-Path -LiteralPath $envFile) -and -not (Test-Path -LiteralPath "$envFile.local")

$hostName = if ($saved['VITE_HOST']) { $saved['VITE_HOST'] } else { 'localhost' }
$port = if ($saved['VITE_PORT']) { $saved['VITE_PORT'] } else { '3000' }
$address = "https://${hostName}:$port"

$needsCertificate = [bool]$read.Certificate
if ($needsCertificate -and ($saved['VITE_SSL_CERT'] -notin @($null, 'testapp-cert.pem') -or $saved['VITE_SSL_KEY'] -notin @($null, 'testapp-key.pem'))) {
    # New-LocalTestAppCert.ps1 writes only the default files.
    throw "Fix VITE_SSL_CERT and VITE_SSL_KEY in .env first. $($read.Certificate)"
}
if ($needsCertificate -and $PSVersionTable.PSVersion.Major -ge 6 -and -not $IsWindows) {
    throw "This script creates certificates only on Windows. $($read.Certificate)"
}

$savedTenant = $saved['VITE_DEFAULT_TENANT_ID']
$isFirstSetup = -not $savedTenant -or -not $saved['VITE_DEFAULT_OIDC_CLIENT_ID'] -or -not $saved['VITE_DEFAULT_SAML_ENTITY_ID']
$hasTenant = $PSBoundParameters.ContainsKey('TenantId')
$otherTenant = $hasTenant -and $savedTenant -and $savedTenant -ne "$TenantId"
$register = $isFirstSetup -or $otherTenant -or $hasAccess -or $UserFlowName
if (-not $hasTenant -and $savedTenant) {
    $TenantId = $savedTenant
    if ($saved['VITE_DEFAULT_TENANT_TYPE'] -eq 'workforce') { $AllowWorkforce = $true }
    $hasTenant = $true
}

# Install again when package-lock.json is newer, for example after a git pull.
$installed = Get-Item -LiteralPath (Join-Path $root 'node_modules/.package-lock.json') -Force -ErrorAction SilentlyContinue
$needsPackages = -not $installed -or $installed.LastWriteTimeUtc -lt (Get-Item -LiteralPath (Join-Path $root 'package-lock.json')).LastWriteTimeUtc

# 2. Ask for what is missing.
$answers = [ordered]@{}
if ($register) {
    Install-GraphModule $Apply
    if ($Apply) {
        if (-not $hasTenant) {
            if (-not $AllowWorkforce) { $AllowWorkforce = Read-TenantType }
            $TenantId = Read-Tenant $AllowWorkforce
            $hasTenant = $true
        }
        if ($isNewFile -and -not $AllowWorkforce -and -not $saved['VITE_DEFAULT_CUSTOM_DOMAIN']) {
            $answers['VITE_DEFAULT_CUSTOM_DOMAIN'] = Read-CustomDomain
        }
        if ($isFirstSetup -and -not $hasAccess) { $access = Read-TestAccess $AllowWorkforce }
        Write-Host ''
    }
}

# 3. Show the plan.
$notAsked = '(asked with -Apply)'
Write-Host "Address     : $address"
Write-Host "Certificate : $(if ($needsCertificate) { "create one for $hostName, and trust it for your Windows account" } else { 'already there' })"
if ($register) {
    Write-Host "Entra       : register OIDC and SAML 2.0 test apps in $(if ($AllowWorkforce) { 'workforce' } else { 'External ID' }) tenant $(if ($hasTenant) { $TenantId } else { $notAsked }), with admin consent"
    Write-Host "User flow   : $(if ($UserFlowName) { $UserFlowName } else { 'none' })"
    Write-Host "Who signs in: $(Get-AccessPlan $access $(if (-not $isFirstSetup) { 'not changed' } elseif ($Apply) { 'nobody yet' } else { $notAsked }))"
} else {
    Write-Host "Entra       : already registered in tenant $TenantId"
}
$domain = if ($answers['VITE_DEFAULT_CUSTOM_DOMAIN']) { $answers['VITE_DEFAULT_CUSTOM_DOMAIN'] } else { $saved['VITE_DEFAULT_CUSTOM_DOMAIN'] }
if ($domain) { Write-Host "Sign-in page: https://$domain" }
if ($otherTenant) { Write-Warning "Your .env is for another tenant ($savedTenant). Check that its settings fit tenant $TenantId." }

if (-not $Apply) {
    Write-Host ''
    Write-Host 'Preview only. Run again with -Apply to continue.'
    return
}
if (($needsCertificate -or $register) -and (Read-Prompt 'Continue? (Y/N)') -ne 'Y') { throw 'Stopped. No changes made.' }

$savedEnvironment = @{}
Push-Location $root
try {
    # 4. Set up what is missing. Save the answers first, so that a second run after a failure doesn't ask again.
    if ($register) {
        if ($isNewFile) {
            $tenantType = if ($AllowWorkforce) { 'workforce' } else { 'ciam' }
            Save-Settings ([ordered]@{ VITE_DEFAULT_TENANT_TYPE = $tenantType; VITE_DEFAULT_TENANT_ID = "$TenantId" })
        }
        Save-Settings $answers
    }
    if ($needsCertificate) {
        Write-Host ''
        Write-Host '== Create the certificate'
        Write-Host 'Choose Yes when Windows asks about it.'
        & (Join-Path $PSScriptRoot 'New-LocalTestAppCert.ps1') -HostName $hostName -TrustCertificate
    }
    if ($needsPackages) { Invoke-Step 'Install packages' { npm install --no-audit --no-fund } }
    if ($register) {
        $registered = Register-Apps $address ($access + @{ TenantId = $TenantId; UserFlowName = $UserFlowName; AllowWorkforce = [bool]$AllowWorkforce })
        Save-Registration $registered.Settings
        # Variables of this process win over .env.
        foreach ($name in $registered.Settings.Keys) {
            $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
            Set-ProcessVariable $name $registered.Settings[$name]
        }
        Write-AccessAdvice $access $registered.AccessAdded
    }

    # 5. Start. With another port, Entra would refuse the sign-ins, so don't let Vite pick one.
    Write-Host ''
    Write-Host "Starting $address. Keep this window open. Press Ctrl+C to stop, and run the same command to start again."
    & node node_modules/vite/bin/vite.js --open --strictPort
    if ($LASTEXITCODE) { throw 'The app stopped with an error. See the message above. If the app is already running in another window, use that one.' }
} finally {
    foreach ($name in $savedEnvironment.Keys) { Set-ProcessVariable $name $savedEnvironment[$name] }
    Pop-Location
}
