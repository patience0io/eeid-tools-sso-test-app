# Shared by Register-TestAppOidc.ps1 and Register-TestAppSaml.ps1. The caller sets $base to the Graph URL.
# Setup.Common.ps1 uses Read-Prompt too.

# Asks a question. Keys pressed earlier, such as Enter during a sign-in, would answer it at once, so drop them.
function Read-Prompt([string]$Question) {
    try { while ([Console]::KeyAvailable) { [void][Console]::ReadKey($true) } }
    catch [InvalidOperationException] { Write-Verbose 'The input is not a console, so there are no earlier keys to drop.' }
    return "$(Read-Host $Question)".Trim()
}

function Confirm-Domain([string]$Domain) {
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        if ((Read-Prompt "To apply these changes, type the tenant default domain exactly [$Domain]") -ceq $Domain) { return }
        if ($attempt -lt 3) { Write-Host "  That doesn't match. Type $Domain, or press Ctrl+C to stop." }
    }
    throw 'Confirmation failed. This app was not changed.'
}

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
                $detail -notmatch 'does not reference a valid application object|Request_ResourceNotFound|does not exist or one of its queried|Not a valid reference update|The application id .* is invalid') {
                throw
            }
            Write-Host "Waiting $($delays[$attempt]) seconds for Entra replication..."
            Start-Sleep -Seconds $delays[$attempt]
        }
    }
}

# Returns the SAML Entity ID to use. No two apps in a tenant can have the same one, and a deleted app keeps
# its own until it is removed for good. Without a wanted ID, this picks a free one: <default>, <default>-2, ...
function Select-EntityId([string]$Wanted, [string]$Default, $App) {
    $own = @(@($App.identifierUris) | Where-Object { $_ })
    if (-not $Wanted) {
        $kept = @($own | Where-Object { $_ -eq $Default }) + @($own | Where-Object { $_ -like "$Default-*" }) | Select-Object -First 1
        if ($kept) { return $kept }
    }
    $first = if ($Wanted) { $Wanted } else { $Default }
    $filter = [uri]::EscapeDataString("identifierUris/any(u:startswith(u,'$($first.Replace("'", "''"))'))")
    $live = Invoke-GraphWithRetry -Method GET -Path "applications?`$filter=$filter&`$select=id,displayName,identifierUris"
    $deleted = Invoke-GraphWithRetry -Method GET -Path "directory/deletedItems/microsoft.graph.application?`$select=id,displayName,identifierUris&`$top=999"
    $owners = @{}
    foreach ($other in @($deleted.value)) { foreach ($uri in @($other.identifierUris)) { if ($uri) { $owners[$uri] = "the deleted app '$($other.displayName)'" } } }
    foreach ($other in @($live.value)) {
        if ($other.id -eq $App.id) { continue }
        foreach ($uri in @($other.identifierUris)) { if ($uri) { $owners[$uri] = "the app '$($other.displayName)'" } }
    }
    if (-not $owners.ContainsKey($first)) { return $first }
    if ($Wanted) { throw "The Entity ID $Wanted is already used by $($owners[$first]). Choose another one. No changes made." }
    for ($number = 2; $owners.ContainsKey("$Default-$number"); $number++) {}
    Write-Host "$Default is already used by $($owners[$first]), so this app gets its own Entity ID."
    return "$Default-$number"
}

# Finds one user by sign-in name, email or object ID. External ID customers have a generated user name, so
# this also looks for the email address that they sign in with.
function Find-TestUser([string]$Name, $VerifiedDomains) {
    $text = $Name.Trim()
    $value = $text.Replace("'", "''")
    $issuer = "$(Get-TenantSubdomain $VerifiedDomains).onmicrosoft.com"
    $id = [guid]::Empty
    $filters = if ([guid]::TryParse($text, [ref]$id)) { @("id eq '$id'") } else {
        @(
            "userPrincipalName eq '$value' or mail eq '$value'"
            "identities/any(c:c/issuerAssignedId eq '$value' and c/issuer eq '$issuer')"
        )
    }
    foreach ($filter in $filters) {
        $result = Invoke-GraphWithRetry -Method GET -Path "users?`$filter=$([uri]::EscapeDataString($filter))&`$select=id,displayName,userPrincipalName"
        $users = @(@($result.value) | Where-Object { $_ })
        if ($users.Count -eq 1) { return $users[0] }
        if ($users.Count -gt 1) { throw "$($users.Count) users match '$text'. Use the object ID of the one you want. No changes made." }
    }
    throw "No user '$text' was found in this tenant. Check the name, then run the same command again. No changes made."
}

# Remove-TestApp.ps1 finds groups by this start of their mail nickname, and deletes only those with this description.
$setupGroupNickname = 'eeid-sso-test-app-'
$setupGroupDescription = 'Created by the SSO Test App setup script. Remove-TestApp.ps1 deletes this group.'

# Finds one group by object ID or exact name. Returns nothing if no group has the name.
function Find-TestGroup([string]$Name) {
    $select = '$select=id,displayName,description,securityEnabled'
    $id = [guid]::Empty
    if ([guid]::TryParse($Name, [ref]$id)) {
        for ($attempt = 1; ; $attempt++) {
            try { return Invoke-GraphWithRetry -Method GET -Path "groups/${id}?$select" }
            catch {
                # The group can be a few seconds old, because the SAML script gets it from the OIDC script.
                if ($attempt -ge 4 -or "$($_.ErrorDetails.Message) $($_.Exception.Message)" -notmatch 'ResourceNotFound') { throw }
                Start-Sleep -Seconds 3
            }
        }
    }
    $filter = [uri]::EscapeDataString("displayName eq '$($Name.Replace("'", "''"))'")
    $groups = @(@((Invoke-GraphWithRetry -Method GET -Path "groups?`$filter=$filter&$select").value) | Where-Object { $_ })
    if ($groups.Count -gt 1) { throw "$($groups.Count) groups are named '$Name'. Use the object ID of the one you want. No changes made." }
    if ($groups.Count) { return $groups[0] }
}

# Microsoft Graph permissions for the options about who may sign in.
function Get-AccessScopes([string[]]$TestUser, [string]$TestGroup, [string]$NewTestGroup, [bool]$Write) {
    if ($TestUser) { 'User.Read.All' }
    # The SAML script only reads the new group, so ask for both at once instead of twice.
    if ($TestGroup -or $NewTestGroup) { 'GroupMember.Read.All' }
    if ($NewTestGroup -and $Write) { 'Group.ReadWrite.All' }
    if ($Write -and ($TestUser -or $TestGroup -or $NewTestGroup)) { 'AppRoleAssignment.ReadWrite.All' }
}

# Looks up the users and the group, so that a wrong name stops the script before it changes anything.
function Find-TestAccess([string[]]$TestUser, [string]$TestGroup, [string]$NewTestGroup, $VerifiedDomains) {
    if ($TestGroup -and $NewTestGroup) { throw 'Use -TestGroup for a group that exists, or -NewTestGroup to create one, but not both.' }
    $names = @($TestUser | ForEach-Object { $_ -split '[,;]' } | ForEach-Object { $_.Trim() } | Where-Object { $_ } | Select-Object -Unique)
    $access = @{ Users = @($names | ForEach-Object { Find-TestUser $_ $VerifiedDomains }); Group = $null; NewGroup = $NewTestGroup }
    if ($TestGroup) {
        $access.Group = Find-TestGroup $TestGroup
        if (-not $access.Group) { throw "No group '$TestGroup' was found in this tenant. Check the name, then run the same command again. No changes made." }
        if (-not $access.Group.securityEnabled) { throw "'$($access.Group.displayName)' is not a security group. No changes made." }
    } elseif ($NewTestGroup) {
        # A rerun uses the group that it created before. Never add users to a group that somebody else made.
        $access.Group = Find-TestGroup $NewTestGroup
        if ($access.Group -and $access.Group.description -ne $setupGroupDescription) {
            throw "A group named '$NewTestGroup' already exists, and this script didn't create it. Choose another name, or use it as an existing group. No changes made."
        }
    }
    return $access
}

function Write-AccessPlan($Access) {
    $users = @($Access.Users | ForEach-Object { "$($_.displayName) ($($_.userPrincipalName))" }) -join ', '
    if ($Access.NewGroup) {
        Write-Host "Test group  : $($Access.NewGroup) ($(if ($Access.Group) { 'already created by this script' } else { 'new' }))"
        Write-Host "Add to group: $(if ($users) { $users } else { 'nobody yet' })"
        return
    }
    if ($Access.Group) { Write-Host "Test group  : $($Access.Group.displayName). Members of groups inside it don't get access." }
    if ($users) { Write-Host "Test users  : $users" }
}

# Lets a user or a group sign in to an app that requires assignment. Returns whether it has access.
function Add-AppAccess($Principal, [string]$Kind, $ServicePrincipal) {
    $current = Invoke-GraphWithRetry -Method GET -Path "$Kind/$($Principal.id)/appRoleAssignments?`$filter=resourceId eq $($ServicePrincipal.id)"
    if (@(@($current.value) | Where-Object { $_ -and $_.resourceId -eq $ServicePrincipal.id }).Count) {
        Write-Host "$($Principal.displayName) already has access."
        return $true
    }
    if (@(@($ServicePrincipal.appRoles) | Where-Object { $_ -and $_.isEnabled -and @($_.allowedMemberTypes) -contains 'User' }).Count) {
        Write-Warning "This app has its own roles, so $($Principal.displayName) was not added. Choose a role in Entra: Enterprise applications > this app > Users and groups."
        return $false
    }
    try {
        Invoke-GraphWithRetry -Method POST -Path "servicePrincipals/$($ServicePrincipal.id)/appRoleAssignedTo" -Body @{
            principalId = $Principal.id
            resourceId = $ServicePrincipal.id
            # The ID for access without a specific role.
            appRoleId = '00000000-0000-0000-0000-000000000000'
        } | Out-Null
    } catch {
        if ($Kind -ne 'groups') { throw }
        throw "Entra did not give the group $($Principal.displayName) access. Workforce tenants need Entra ID P1 or P2 for this. Run the same command again and choose users instead. Entra's answer: $($_.ErrorDetails.Message) $($_.Exception.Message)"
    }
    Write-Host "Gave $($Principal.displayName) access."
    return $true
}

# Creates the group if needed, and gives access. Returns whether that worked, and the ID of the group.
function Grant-TestAccess($Access, $ServicePrincipal) {
    $group = $Access.Group
    if ($Access.NewGroup) {
        if (-not $group) {
            try {
                $group = Invoke-GraphWithRetry -Method POST -Path 'groups' -Body @{
                    displayName = $Access.NewGroup
                    description = $setupGroupDescription
                    securityEnabled = $true
                    mailEnabled = $false
                    mailNickname = "$setupGroupNickname$([guid]::NewGuid().ToString('N').Substring(0, 8))"
                }
            } catch {
                throw "Entra did not create the group. Your account may need the Groups Administrator role. Run the same command again with that role, or choose users instead. Entra's answer: $($_.ErrorDetails.Message) $($_.Exception.Message)"
            }
            Write-Host "Created the security group $($group.displayName)."
        }
        foreach ($user in $Access.Users) {
            try {
                Invoke-GraphWithRetry -Method POST -Path "groups/$($group.id)/members/`$ref" -Body @{ '@odata.id' = "$base/directoryObjects/$($user.id)" } | Out-Null
                Write-Host "Added $($user.displayName) to the group."
            } catch {
                if ("$($_.ErrorDetails.Message) $($_.Exception.Message)" -notmatch 'references already exist') { throw }
                Write-Host "$($user.displayName) is already in the group."
            }
        }
    }
    $results = @(
        if ($group) { Add-AppAccess $group 'groups' $ServicePrincipal }
        if (-not $Access.NewGroup) { foreach ($user in $Access.Users) { Add-AppAccess $user 'users' $ServicePrincipal } }
    )
    return @{ Added = ($results.Count -gt 0 -and $results -notcontains $false); GroupId = "$($group.id)" }
}
