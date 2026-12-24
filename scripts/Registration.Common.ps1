# Shared by Register-TestAppOidc.ps1 and Register-TestAppSaml.ps1. The caller sets $base to the Graph URL.

# The <name> in <name>.onmicrosoft.com and <name>.ciamlogin.com. The default domain can be a
# custom domain such as login.contoso.com, so only the initial domain gives the right name.
function Get-TenantSubdomain($VerifiedDomains) {
    $initial = (@($VerifiedDomains) | Where-Object { $_.isInitial } | Select-Object -First 1).name
    if (-not $initial) { throw 'Cannot verify the tenant initial domain (<name>.onmicrosoft.com).' }
    return ($initial -split '\.')[0]
}

# Graph replaces the whole requiredResourceAccess list on PATCH, so keep everything already there.
function Merge-ResourceAccess($Current, [string]$ResourceAppId, $Wanted) {
    $all = @(@($Current) | Where-Object { $_ })
    $others = @($all | Where-Object { $_.resourceAppId -ne $ResourceAppId })
    $kept = @($all | Where-Object { $_.resourceAppId -eq $ResourceAppId } | ForEach-Object { $_.resourceAccess } | Where-Object { $_ })
    $keptIds = @($kept | ForEach-Object { $_.id })
    $added = @(@($Wanted) | Where-Object { $_.id -notin $keptIds })
    return $others + @{ resourceAppId = $ResourceAppId; resourceAccess = @($kept + $added) }
}

# A new app takes a few seconds to reach every Entra replica, so retry writes that cannot find it yet.
function Invoke-GraphWithRetry([string]$Method, [string]$Path, $Body = $null) {
    $delays = @(2, 4, 8, 16, 30)
    for ($attempt = 0; ; $attempt++) {
        try {
            $params = @{ Method = $Method; Uri = "$base/$Path"; ErrorAction = 'Stop' }
            if ($null -ne $Body) {
                $params.ContentType = 'application/json'
                $params.Body = ($Body | ConvertTo-Json -Depth 12 -Compress)
            }
            return Invoke-MgGraphRequest @params
        } catch {
            $detail = "$($_.ErrorDetails.Message) $($_.Exception.Message)"
            if ($Method -eq 'GET' -or $attempt -ge $delays.Count -or
                $detail -notmatch 'does not reference a valid application object|Request_ResourceNotFound|does not exist or one of its queried|The application id .* is invalid') {
                throw
            }
            Write-Host "Waiting $($delays[$attempt]) seconds for Entra replication..."
            Start-Sleep -Seconds $delays[$attempt]
        }
    }
}
