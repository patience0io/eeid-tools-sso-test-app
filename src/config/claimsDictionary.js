/**
 * Claim dictionary covering RFC 7519 JWT, OpenID Connect Core, Microsoft Entra External ID (CIAM),
 * Entra Workforce, and SAML 2.0 URI claim types.
 */

const JWT_CLAIM_INFO = {
    // JWT Header
    alg: { label: 'Algorithm', category: 'header', desc: 'Cryptographic algorithm used to sign the token (e.g., RS256).' },
    typ: { label: 'Token Type', category: 'header', desc: 'Media type of the token (typically JWT).' },
    kid: { label: 'Key ID', category: 'header', desc: 'Key identifier matching a public key in the IdP JWKS endpoint.' },
    x5t: { label: 'X.509 Thumbprint (SHA-1)', category: 'header', desc: 'Base64url SHA-1 thumbprint of the signing certificate.' },
    'x5t#S256': { label: 'X.509 Thumbprint (SHA-256)', category: 'header', desc: 'Base64url SHA-256 thumbprint of the signing certificate.' },
    nonce: { label: 'Nonce', category: 'security', desc: 'Binds the ID token to the initiating client authentication request to prevent replay.' },

    // Standard JWT / OIDC Core
    iss: { label: 'Issuer', category: 'identity', tier: 'detailed', desc: 'Security token service (STS) that issued and signed the token. In EEID this is https://<tenant-id>.ciamlogin.com/<tenant-id>/v2.0 or your custom domain.' },
    sub: { label: 'Subject', category: 'identity', tier: 'detailed', desc: 'Pairwise, application-scoped unique identifier for the user. Differs across client IDs; use oid for cross-app correlation.' },
    aud: { label: 'Audience', category: 'security', tier: 'detailed', desc: 'Intended recipient of the token (your application client ID for ID tokens, or target API resource ID for access tokens).' },
    exp: { label: 'Expires At', category: 'timestamp', tier: 'detailed', desc: 'Unix epoch timestamp after which the token MUST NOT be accepted.' },
    nbf: { label: 'Not Before', category: 'timestamp', tier: 'detailed', desc: 'Unix epoch timestamp before which the token MUST NOT be accepted.' },
    iat: { label: 'Issued At', category: 'timestamp', tier: 'detailed', desc: 'Unix epoch timestamp when the token was issued.' },
    auth_time: { label: 'Authentication Time', category: 'timestamp', tier: 'detailed', desc: 'Unix epoch timestamp when the user actively authenticated (used for MFA freshness / max_age checks).' },
    jti: { label: 'JWT ID', category: 'security', tier: 'detailed', desc: 'Unique identifier for this JWT instance.' },
    azp: { label: 'Authorized Party', category: 'security', tier: 'detailed', desc: 'Client application ID to which the token was issued.' },
    azpacr: { label: 'Client Auth Method', category: 'security', tier: 'detailed', desc: 'How the client authenticated at the token endpoint (0 = public/PKCE, 1 = client secret, 2 = client certificate).' },
    ver: { label: 'Token Version', category: 'identity', tier: 'detailed', desc: 'Microsoft identity platform token version (2.0 for Entra External ID / modern v2 endpoints).' },
    sid: { label: 'Session ID', category: 'identity', tier: 'detailed', desc: 'Session identifier used for single sign-out correlation.' },

    // Entra ID / Entra External ID (CIAM) Identity & Federation
    oid: { label: 'Object ID', category: 'identity', tier: 'essential', desc: 'Immutable Microsoft Entra directory object GUID for the user across all applications in the tenant.' },
    tid: { label: 'Tenant ID', category: 'identity', tier: 'essential', desc: 'Directory (tenant) GUID in which the user authenticated.' },
    idp: { label: 'Identity Provider', category: 'federation', tier: 'essential', desc: 'Upstream identity provider that authenticated the user (e.g., local directory, google.com, facebook.com, or federated OIDC/SAML IdP).' },
    uti: { label: 'Unique Token Identifier', category: 'security', tier: 'detailed', desc: 'Entra-generated unique token identifier for diagnostics and token replay prevention.' },
    rh: { label: 'Refresh Metadata (rh)', category: 'security', tier: 'detailed', desc: 'Internal Entra token validation/refresh marker.' },
    aio: { label: 'Internal Entra Marker (aio)', category: 'identity', tier: 'detailed', desc: 'Opaque internal Entra claim; applications should ignore this value.' },
    name: { label: 'Display Name', category: 'profile', tier: 'essential', desc: 'User display name.' },
    given_name: { label: 'Given Name', category: 'profile', tier: 'essential', desc: 'User first/given name.' },
    family_name: { label: 'Family Name', category: 'profile', tier: 'essential', desc: 'User last/surname.' },
    preferred_username: { label: 'Preferred Username', category: 'profile', tier: 'essential', desc: 'Primary sign-in username or email presented to the application.' },
    email: { label: 'Email', category: 'profile', tier: 'essential', desc: 'User email address claim.' },
    emails: { label: 'Emails', category: 'profile', tier: 'essential', desc: 'Array of email addresses associated with the external customer account.' },
    upn: { label: 'User Principal Name', category: 'profile', tier: 'essential', desc: 'Directory User Principal Name (more common in Workforce tenants).' },
    unique_name: { label: 'Unique Name', category: 'profile', tier: 'detailed', desc: 'Human-readable identifier (v1 tokens / legacy apps).' },

    // Authentication Strength / MFA
    amr: { label: 'Auth Methods Reference (amr)', category: 'mfa', tier: 'essential', desc: 'Methods used during authentication (e.g., pwd, mfa, fido, otp, sms, ngcmfa, rsa).' },
    acr: { label: 'Auth Context Class (acr)', category: 'mfa', tier: 'essential', desc: 'Authentication context class reference (e.g., Conditional Access authentication context IDs like c1, or 0/1).' },
    acrs: { label: 'Auth Contexts (acrs)', category: 'mfa', tier: 'essential', desc: 'List of Conditional Access authentication context references satisfied by this session.' },
    tfp: { label: 'Trust Framework Policy', category: 'identity', tier: 'detailed', desc: 'User flow / policy name (commonly seen in B2C migrations).' },
    xms_cc: { label: 'Client Capabilities', category: 'security', tier: 'detailed', desc: 'Client capabilities asserted during token issuance (e.g., CP1 for Continuous Access Evaluation).' },
    xms_tcdt: { label: 'Tenant Created Timestamp', category: 'timestamp', tier: 'detailed', desc: 'Unix timestamp of tenant creation.' },

    // Authorization, Scopes, Roles & Groups
    scp: { label: 'Delegated Scopes (scp)', category: 'authz', tier: 'essential', desc: 'Space-delimited delegated permissions granted in this access token.' },
    roles: { label: 'App Roles', category: 'authz', tier: 'essential', desc: 'Application roles assigned to the user or service principal.' },
    wids: { label: 'Directory Role Template IDs', category: 'authz', tier: 'detailed', desc: 'Entra built-in directory role template GUIDs held by the user.' },
    groups: { label: 'Groups', category: 'authz', tier: 'essential', desc: 'Security group object IDs (capped at 150 in SAML / 200 in JWT before group overage occurs).' },
    hasgroups: { label: 'Group Overage Flag', category: 'warning', tier: 'essential', desc: 'Present when the user belongs to more groups than fit in the token. Call Microsoft Graph /me/memberOf instead.' },
    _claim_names: { label: 'Distributed Claim Names (Overage)', category: 'warning', tier: 'essential', desc: 'Indicates claim overage (typically groups). Fetch full membership via Graph rather than trusting token claims.' },
    _claim_sources: { label: 'Distributed Claim Sources', category: 'warning', tier: 'detailed', desc: 'Endpoint pointer for overage claims.' },
    acct: { label: 'Account Status', category: 'identity', tier: 'detailed', desc: '0 = member of this tenant, 1 = guest user.' },
    in_corp: { label: 'Corporate Network', category: 'security', tier: 'detailed', desc: 'Indicates whether sign-in occurred from a trusted corporate network.' },
    ipaddr: { label: 'Client IP Address', category: 'security', tier: 'detailed', desc: 'IP address observed by Entra during sign-in.' },
    ctry: { label: 'Country/Region', category: 'profile', tier: 'detailed', desc: 'User country or region code.' },
};

const SAML_URI_FRIENDLY = {
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': { short: 'name', label: 'Name', category: 'profile' },
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier': { short: 'nameidentifier', label: 'Name Identifier', category: 'identity' },
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': { short: 'emailaddress', label: 'Email Address', category: 'profile' },
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname': { short: 'givenname', label: 'Given Name', category: 'profile' },
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname': { short: 'surname', label: 'Surname', category: 'profile' },
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn': { short: 'upn', label: 'User Principal Name', category: 'identity' },
    'http://schemas.microsoft.com/identity/claims/objectidentifier': { short: 'objectidentifier (oid)', label: 'Entra Object ID', category: 'identity' },
    'http://schemas.microsoft.com/identity/claims/tenantid': { short: 'tenantid (tid)', label: 'Entra Tenant ID', category: 'identity' },
    'http://schemas.microsoft.com/identity/claims/displayname': { short: 'displayname', label: 'Display Name', category: 'profile' },
    'http://schemas.microsoft.com/identity/claims/identityprovider': { short: 'identityprovider (idp)', label: 'Identity Provider', category: 'federation' },
    'http://schemas.microsoft.com/claims/authnmethodsreferences': { short: 'authnmethodsreferences (amr)', label: 'Authentication Methods', category: 'mfa' },
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups': { short: 'groups', label: 'Groups', category: 'authz' },
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/role': { short: 'role', label: 'App Roles', category: 'authz' },
    'http://schemas.microsoft.com/claims/groups.link': { short: 'groups.link (overage)', label: 'Group Overage Link', category: 'warning' },
};

export function describeClaim(claimType) {
    if (!claimType) return { label: '', category: 'other', desc: '' };

    if (JWT_CLAIM_INFO[claimType]) {
        return JWT_CLAIM_INFO[claimType];
    }

    const lower = claimType.toLowerCase();
    if (SAML_URI_FRIENDLY[lower]) {
        const entry = SAML_URI_FRIENDLY[lower];
        return {
            label: `${entry.label} (${entry.short})`,
            category: entry.category,
            desc: `Standard SAML claim URI: ${claimType}`,
        };
    }

    // Entra External ID / B2C custom directory extension attributes
    if (/^extension_[0-9a-f]{32}_/i.test(claimType) || lower.includes('/extension_')) {
        const attrName = claimType.replace(/^.*extension_[0-9a-f]{32}_/i, '');
        return {
            label: `Custom Extension: ${attrName}`,
            category: 'extension',
            desc: 'Microsoft Entra custom directory extension attribute (defined on the b2c-extensions-app or custom user attribute).',
        };
    }

    // Generic URI claim shortening
    if (claimType.startsWith('http://') || claimType.startsWith('https://')) {
        const shortName = claimType.split('/').filter(Boolean).pop() || claimType;
        return {
            label: shortName,
            category: 'other',
            desc: `URI-namespaced claim (${claimType})`,
        };
    }

    return { label: claimType, category: 'other', desc: '' };
}

export function isEssentialClaim(claimType, info = describeClaim(claimType)) {
    if (!claimType) return false;
    if (info?.tier === 'essential') return true;
    if (info?.tier === 'detailed') return false;
    if (info?.category === 'header' || info?.category === 'security' || info?.category === 'timestamp') {
        return false;
    }
    // Custom extensions, warnings, profile, MFA, federation, authz, and unknown/custom claims stay visible in Essentials
    return true;
}

/**
 * True only for values that state MFA happened: `mfa` (RFC 8176), `ngcmfa`, or a URI ending in
 * /mfa or /multipleauthn. A method such as otp, sms or fido names one factor and is not proof of MFA.
 */
export function isMfaValue(value) {
    const name = String(value || '').toLowerCase().split(/[/:]/).pop();
    return ['mfa', 'ngcmfa', 'multipleauthn'].includes(name);
}

export function isEpochTimestampClaim(claimType, value) {
    if (JWT_CLAIM_INFO[claimType]?.category !== 'timestamp') return false;
    const num = Number(value);
    return Number.isFinite(num) && num > 1_000_000_000 && num < 4_102_444_800;
}

export function formatEpochTimestamp(epochSeconds, nowMs = Date.now()) {
    const ms = Number(epochSeconds) * 1000;
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;
    const deltaSec = Math.round((ms - nowMs) / 1000);
    const abs = Math.abs(deltaSec);
    let rel;
    if (abs < 60) rel = `${abs}s`;
    else if (abs < 3600) rel = `${Math.floor(abs / 60)}m ${abs % 60}s`;
    else if (abs < 86400) rel = `${Math.floor(abs / 3600)}h ${Math.floor((abs % 3600) / 60)}m`;
    else rel = `${Math.floor(abs / 86400)}d`;

    const relativeLabel = deltaSec >= 0 ? `in ${rel}` : `${rel} ago`;
    return {
        iso: date.toISOString(),
        local: date.toLocaleString(),
        relative: relativeLabel,
        isPast: deltaSec < 0,
    };
}
