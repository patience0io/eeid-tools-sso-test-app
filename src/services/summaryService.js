/**
 * Plain-English readiness and sign-in summary helpers so non-specialist testers immediately see:
 * - Whether OIDC and/or SAML are ready on this instance (SAML also needs HTTPS)
 * - Who signed in, whether MFA was satisfied, custom EEID attributes, groups/overage, and token lifetime
 * - Ready-to-paste .env / .env.production snippets from Quick Connect settings
 */
import { formatEpochTimestamp, isMfaValue } from '../config/claimsDictionary.js';
import { resolveDefaultSamlEntityId } from '../config/testAppConfig.js';

export function evaluateReadiness(config = {}, origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000') {
    let parsedOrigin;
    try {
        parsedOrigin = new URL(origin);
    } catch {
        parsedOrigin = new URL('https://localhost:3000');
    }

    const isHttps = parsedOrigin.protocol === 'https:';
    const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(parsedOrigin.hostname.toLowerCase());

    const oidcReady = Boolean(
        config.clientId?.trim()
        && config.authorizationEndpoint?.trim()
        && config.tokenEndpoint?.trim()
    );
    const resolvedEntityId = resolveDefaultSamlEntityId(config);
    const samlReady = Boolean(
        resolvedEntityId
        && !resolvedEntityId.includes('<tenant>')
        && config.samlLoginUrl?.trim()
    );

    const tenantDisplay = config.customDomain?.trim()
        || (config.tenantName?.trim()
            ? (config.tenantType === 'workforce' ? `${config.tenantName.trim()}.onmicrosoft.com` : `${config.tenantName.trim()}.ciamlogin.com`)
            : (config.tenantId?.trim() || 'Not configured yet'));

    return {
        origin: parsedOrigin.origin,
        isHttps,
        isLocalhost,
        oidcReady,
        samlReady,
        anyReady: oidcReady || samlReady,
        tenantDisplay,
    };
}

function initialsFor(name = '') {
    const parts = String(name || '').trim().split(/[\s@._-]+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getClaimCI(claims, keys) {
    const targets = keys.map((k) => k.toLowerCase());
    for (const claim of claims) {
        const type = String(claim.type || '').toLowerCase();
        if (targets.includes(type)) return claim.value;
    }
    return '';
}

function asArray(val) {
    if (val === undefined || val === null || val === '') return [];
    return Array.isArray(val) ? val.map(String) : [String(val)];
}

export function extractKeyClaimsSummary(run, nowMs = Date.now()) {
    if (!run) return null;

    if (run.protocol === 'OIDC') {
        const p = run.oidc?.idToken?.payload || run.oidc?.accessToken?.payload || {};
        const claims = run.oidc?.idToken?.claims || run.oidc?.accessToken?.claims || [];
        const email = p.email || (Array.isArray(p.emails) ? p.emails[0] : '') || p.preferred_username || p.upn || '';
        const fullName = p.name || [p.given_name, p.family_name].filter(Boolean).join(' ') || email || p.sub || 'Signed-in user';

        const amr = asArray(p.amr);
        const mfaVerified = amr.some(isMfaValue);
        const customAttributes = claims
            .filter((c) => /^extension_[0-9a-f]{32}_/i.test(c.type))
            .map((c) => ({
                rawKey: c.type,
                name: c.type.replace(/^extension_[0-9a-f]{32}_/i, ''),
                value: Array.isArray(c.value) ? c.value.join(', ') : String(c.value ?? ''),
            }));

        const groups = asArray(p.groups);
        const hasOverage = Boolean(p.hasgroups || p._claim_names?.groups);
        const roles = asArray(p.roles);
        const expInfo = p.exp ? formatEpochTimestamp(p.exp, nowMs) : null;
        const iatInfo = p.iat ? formatEpochTimestamp(p.iat, nowMs) : null;

        return {
            displayName: fullName,
            emailOrUsername: email,
            initials: initialsFor(fullName),
            objectId: p.oid || p.sub || '',
            tenantId: p.tid || '',
            identityProvider: p.idp || 'Local Entra directory',
            issuer: p.iss || '',
            audience: Array.isArray(p.aud) ? p.aud.join(', ') : (p.aud || ''),
            mfa: {
                verified: mfaVerified,
                label: mfaVerified ? `MFA verified (${amr.join(', ')})` : (amr.length ? `MFA not confirmed (${amr.join(', ')})` : 'MFA not reported in token'),
                status: mfaVerified ? 'success' : 'neutral',
                methods: amr,
            },
            customAttributes,
            groups: { count: groups.length, items: groups, hasOverage },
            roles,
            lifetime: {
                issuedAt: iatInfo?.local || '',
                expiresAt: expInfo?.local || '',
                remainingLabel: expInfo ? (expInfo.isPast ? `Expired (${expInfo.relative})` : `Valid (${expInfo.relative})`) : '',
                isExpired: Boolean(expInfo?.isPast),
            },
        };
    }

    // SAML 2.0 (Response / SLO)
    const saml = run.saml || {};
    const claims = saml.claims || [];
    const email = getClaimCI(claims, [
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn',
        'email',
        'mail',
    ]) || saml.nameId || '';
    const given = getClaimCI(claims, ['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname', 'given_name']);
    const surname = getClaimCI(claims, ['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname', 'family_name']);
    const displayName = getClaimCI(claims, [
        'http://schemas.microsoft.com/identity/claims/displayname',
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name',
        'name',
    ]) || [given, surname].filter(Boolean).join(' ') || email || 'Signed-in user';

    const oid = getClaimCI(claims, ['http://schemas.microsoft.com/identity/claims/objectidentifier', 'oid']);
    const tid = getClaimCI(claims, ['http://schemas.microsoft.com/identity/claims/tenantid', 'tid']);
    const idp = getClaimCI(claims, ['http://schemas.microsoft.com/identity/claims/identityprovider', 'idp']) || 'Local Entra directory';

    const amr = asArray(getClaimCI(claims, ['http://schemas.microsoft.com/claims/authnmethodsreferences', 'amr']));
    const ctxRef = saml.authnContextClassRef || '';
    const mfaVerified = amr.some(isMfaValue) || isMfaValue(ctxRef);

    const customAttributes = claims
        .filter((c) => /extension_[0-9a-f]{32}_/i.test(c.type))
        .map((c) => ({
            rawKey: c.type,
            name: c.type.replace(/^.*extension_[0-9a-f]{32}_/i, ''),
            value: Array.isArray(c.value) ? c.value.join(', ') : String(c.value ?? ''),
        }));

    const groups = asArray(getClaimCI(claims, ['http://schemas.microsoft.com/ws/2008/06/identity/claims/groups', 'groups']));
    const hasOverage = claims.some((c) => String(c.type).toLowerCase().includes('groups.link'));
    const roles = asArray(getClaimCI(claims, ['http://schemas.microsoft.com/ws/2008/06/identity/claims/role', 'roles']));

    const expMs = saml.notOnOrAfter ? Date.parse(saml.notOnOrAfter) : NaN;
    const expInfo = Number.isFinite(expMs) ? formatEpochTimestamp(Math.floor(expMs / 1000), nowMs) : null;

    return {
        displayName: Array.isArray(displayName) ? displayName[0] : String(displayName),
        emailOrUsername: Array.isArray(email) ? email[0] : String(email),
        initials: initialsFor(Array.isArray(displayName) ? displayName[0] : String(displayName)),
        objectId: Array.isArray(oid) ? oid[0] : String(oid),
        tenantId: Array.isArray(tid) ? tid[0] : String(tid),
        identityProvider: Array.isArray(idp) ? idp[0] : String(idp),
        issuer: saml.issuer || '',
        audience: saml.audience || '',
        mfa: {
            verified: mfaVerified,
            label: mfaVerified
                ? `MFA verified (${amr.length ? amr.join(', ') : ctxRef})`
                : (amr.length ? `MFA not confirmed (${amr.join(', ')})` : (ctxRef ? ctxRef.split(':').pop() : 'MFA not reported')),
            status: mfaVerified ? 'success' : 'neutral',
            methods: amr,
        },
        customAttributes,
        groups: { count: groups.length, items: groups, hasOverage },
        roles,
        lifetime: {
            issuedAt: saml.issueInstant ? new Date(saml.issueInstant).toLocaleString() : '',
            expiresAt: expInfo?.local || '',
            remainingLabel: expInfo ? (expInfo.isPast ? `Expired (${expInfo.relative})` : `Valid (${expInfo.relative})`) : '',
            isExpired: Boolean(expInfo?.isPast),
        },
    };
}

export function buildEnvSnippet(config = {}, { production = false } = {}) {
    const customDomain = (config.customDomain || '').trim().toLowerCase();
    const lines = [
        production
            ? '# Save as .env.production before running npm run build for Azure / Docker'
            : '# Save as .env for local npm start defaults',
    ];
    if (!production) {
        lines.push('VITE_HOST=localhost');
        lines.push('VITE_PORT=3000');
    }
    if (config.tenantType === 'workforce') lines.push('VITE_DEFAULT_TENANT_TYPE=workforce');
    lines.push(`VITE_DEFAULT_TENANT_NAME=${(config.tenantName || '').trim()}`);
    lines.push(`VITE_DEFAULT_TENANT_ID=${(config.tenantId || '').trim()}`);
    lines.push(`VITE_DEFAULT_CUSTOM_DOMAIN=${customDomain}`);
    const resolvedEntityId = resolveDefaultSamlEntityId(config);
    lines.push(`VITE_DEFAULT_OIDC_CLIENT_ID=${(config.clientId || '').trim()}`);
    lines.push(`VITE_DEFAULT_SAML_ENTITY_ID=${resolvedEntityId.includes('<tenant>') ? '' : resolvedEntityId}`);

    if (production) {
        const extra = customDomain ? ` https://${customDomain}` : '';
        lines.push(`VITE_ALLOWED_CONNECT_ORIGINS=https://*.ciamlogin.com https://login.microsoftonline.com https://graph.microsoft.com${extra}`);
        lines.push(`VITE_ALLOWED_FORM_ORIGINS=https://*.ciamlogin.com https://login.microsoftonline.com${extra}`);
    } else if (customDomain) {
        lines.push(`ALLOWED_TOKEN_HOSTS=${customDomain}`);
    }

    return lines.join('\n');
}
