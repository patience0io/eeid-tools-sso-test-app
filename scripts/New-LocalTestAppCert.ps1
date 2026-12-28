<#
.SYNOPSIS
    Create the self-signed HTTPS certificate that the local SSO Test App server needs.

.DESCRIPTION
    Creates a one-year self-signed certificate for localhost (or a custom local lab hostname) in the
    CurrentUser store (no admin elevation required), exports testapp-cert.pem and testapp-key.pem
    to the repository root. With -TrustCertificate, it also adds the certificate to CurrentUser\Root so that
    your browser trusts it. Windows asks you to confirm that step.
#>
[CmdletBinding()]
param(
    [string]$HostName = 'localhost',
    [string]$PfxPassword = 'local-testapp-only',
    [switch]$TrustCertificate
)

$ErrorActionPreference = 'Stop'
$rootDir = Resolve-Path (Join-Path $PSScriptRoot '..')
$pfxPath = Join-Path $rootDir 'testapp-cert.pfx'
$certPem = Join-Path $rootDir 'testapp-cert.pem'
$keyPem = Join-Path $rootDir 'testapp-key.pem'

$openssl = Get-Command openssl -ErrorAction SilentlyContinue
if (-not $openssl) {
    $gitOpenSsl = 'C:\Program Files\Git\usr\bin\openssl.exe'
    if (Test-Path $gitOpenSsl) { $openssl = $gitOpenSsl }
    else { throw 'OpenSSL was not found. Install Git for Windows or OpenSSL first.' }
}

$cert = New-SelfSignedCertificate `
    -DnsName $HostName `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -NotAfter (Get-Date).AddYears(1) `
    -KeyExportPolicy Exportable `
    -FriendlyName "EEID SSO Test App Lab ($HostName)"

$secPwd = ConvertTo-SecureString -String $PfxPassword -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $secPwd | Out-Null

& $openssl pkcs12 -in $pfxPath -clcerts -nokeys -out $certPem -passin "pass:$PfxPassword"
if ($LASTEXITCODE) { throw "OpenSSL could not write $certPem." }
& $openssl pkcs12 -in $pfxPath -nocerts -nodes -out $keyPem -passin "pass:$PfxPassword"
if ($LASTEXITCODE) { throw "OpenSSL could not write $keyPem." }

if ($TrustCertificate) {
    $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'CurrentUser')
    $store.Open('ReadWrite')
    try {
        $store.Add($cert)
    } catch {
        # Remove the files, so that the next run asks again.
        Remove-Item -LiteralPath $pfxPath, $certPem, $keyPem, $cert.PSPath
        throw 'Windows did not trust the certificate, so it was removed. Run the same command again, and choose Yes when Windows asks.'
    } finally {
        $store.Close()
    }
    Write-Host "Trusted certificate in Cert:\CurrentUser\Root for $HostName."
}

Write-Host "Created $certPem and $keyPem. Start the lab with: npm start"
