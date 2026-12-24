/**
 * Run-to-run Claim Diff engine and Safe Diagnostic JSON Export (Redacted vs Full).
 */
import { extractAadstsInfo } from '../config/aadstsCatalog.js';

function normalizeClaimMap(claims = []) {
    const map = new Map();
    for (const claim of claims) {
        const key = String(claim.type);
        const val = Array.isArray(claim.value)
            ? claim.value.map(String)
            : (typeof claim.value === 'object' && claim.value !== null ? JSON.stringify(claim.value) : String(claim.value ?? ''));
        if (map.has(key)) {
            const existing = map.get(key);
            const arr = Array.isArray(existing) ? existing : [existing];
            map.set(key, [...arr, ...(Array.isArray(val) ? val : [val])]);
        } else {
            map.set(key, val);
        }
    }
    return map;
}

function serializedValue(val) {
    return Array.isArray(val) ? JSON.stringify([...val].sort()) : String(val ?? '');
}

function extractRunClaims(run) {
    if (!run) return [];
    if (run.protocol === 'SAML') {
        const claims = [];
        if (run.saml?.nameId) claims.push({ type: 'NameID', value: run.saml.nameId });
        if (run.saml?.authnContextClassRef) claims.push({ type: 'AuthnContextClassRef', value: run.saml.authnContextClassRef });
        for (const c of run.saml?.claims || []) claims.push(c);
        return claims;
    }
    const token = run.oidc?.idToken || run.oidc?.accessToken;
    return token?.claims || [];
}

export function diffRuns(leftRun, rightRun) {
    const leftMap = normalizeClaimMap(extractRunClaims(leftRun));
    const rightMap = normalizeClaimMap(extractRunClaims(rightRun));
    const allKeys = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort((a, b) => a.localeCompare(b));

    const rows = [];
    let added = 0;
    let removed = 0;
    let changed = 0;
    let unchanged = 0;

    for (const key of allKeys) {
        const inLeft = leftMap.has(key);
        const inRight = rightMap.has(key);
        const leftVal = inLeft ? leftMap.get(key) : null;
        const rightVal = inRight ? rightMap.get(key) : null;

        if (!inLeft && inRight) {
            added += 1;
            rows.push({ key, status: 'added', leftVal: null, rightVal });
        } else if (inLeft && !inRight) {
            removed += 1;
            rows.push({ key, status: 'removed', leftVal, rightVal: null });
        } else if (serializedValue(leftVal) !== serializedValue(rightVal)) {
            changed += 1;
            rows.push({ key, status: 'changed', leftVal, rightVal });
        } else {
            unchanged += 1;
            rows.push({ key, status: 'unchanged', leftVal, rightVal });
        }
    }

    return {
        summary: { added, removed, changed, unchanged, total: rows.length },
        rows,
    };
}

const REDACTED = '[REDACTED]';

/**
 * Claims whose values describe the protocol, the tenant, or the app rather than the person.
 * This is an allowlist on purpose: a claim we have never seen must be redacted, not exported.
 */
const SAFE_CLAIM_KEYS = new Set([
    'iss', 'aud', 'azp', 'azpacr', 'appid', 'appidacr', 'ver', 'typ', 'tid', 'idp', 'tfp',
    'exp', 'nbf', 'iat', 'auth_time', 'xms_tcdt',
    'amr', 'acr', 'acrs', 'xms_cc', 'scp', 'roles', 'hasgroups', 'acct',
    'http://schemas.microsoft.com/identity/claims/tenantid',
    'http://schemas.microsoft.com/identity/claims/identityprovider',
    'http://schemas.microsoft.com/claims/authnmethodsreferences',
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/role',
]);

const SAFE_HEADER_KEYS = ['alg', 'typ', 'kid', 'x5t', 'x5t#S256', 'enc'];

function redactClaims(claims = []) {
    return claims.map(({ type, value }) => {
        if (SAFE_CLAIM_KEYS.has(String(type).toLowerCase())) return { type, value };
        // Keep the number of values: it matters for group and role problems and identifies nobody.
        return { type, value: Array.isArray(value) ? value.map(() => REDACTED) : REDACTED };
    });
}

function redactHeader(header = {}) {
    return Object.fromEntries(SAFE_HEADER_KEYS.filter((key) => key in header).map((key) => [key, header[key]]));
}

function redactCertificate(cert) {
    if (cert.error) return { error: 'Certificate could not be parsed.' };
    const { signatureAlgorithm, notBefore, notAfter, isExpired, thumbprintSha1, thumbprintSha256 } = cert;
    return { signatureAlgorithm, notBefore, notAfter, isExpired, thumbprintSha1, thumbprintSha256 };
}

/** Error text can name the user, so only the codes needed to find the sign-in log entry are kept. */
function safeErrorReference(text) {
    const info = extractAadstsInfo(text || '');
    if (!info) return null;
    const { code, correlationId, traceId } = info;
    return { code, correlationId, traceId };
}

function exportToken(token, redact) {
    if (!token) return null;
    return {
        header: redact ? redactHeader(token.header) : token.header,
        claims: redact ? redactClaims(token.claims) : token.claims,
        raw: redact ? '[REDACTED — raw token omitted]' : token.raw,
    };
}

export function buildDiagnosticExport(run, { redact = true } = {}) {
    if (!run) return null;
    const hide = (value) => (redact && value ? REDACTED : value);
    const base = {
        exportedAt: new Date().toISOString(),
        redacted: redact,
        id: run.id,
        // The label is the signed-in user's name or NameID, and details quote request URLs and identifiers.
        label: redact ? `${run.protocol} run` : run.label,
        protocol: run.protocol,
        timestamp: run.timestamp,
        checks: (run.checks || []).map((check) => (redact
            ? { id: check.id, status: check.status }
            : check)),
        timeline: (run.timeline || []).map((entry) => (redact
            ? { at: entry.at, step: entry.step }
            : entry)),
    };

    if (run.protocol === 'OIDC') {
        base.oidc = {
            error: run.oidc?.error || null,
            errorReference: safeErrorReference(run.oidc?.errorDescription),
            errorDescription: hide(run.oidc?.errorDescription || null),
            hasRefreshToken: Boolean(run.oidc?.refreshToken),
            idToken: exportToken(run.oidc?.idToken, redact),
            accessToken: exportToken(run.oidc?.accessToken, redact),
        };
    } else if (run.protocol === 'SAML' || run.protocol === 'SAML-SLO') {
        const saml = run.saml || {};
        base.saml = {
            kind: saml.kind,
            issuer: saml.issuer,
            destination: saml.destination,
            audience: saml.audience,
            statusCode: saml.statusCode,
            errorReference: safeErrorReference(saml.statusMessage),
            inResponseTo: saml.inResponseTo,
            nameId: hide(saml.nameId),
            nameIdFormat: saml.nameIdFormat,
            sessionIndex: hide(saml.sessionIndex),
            notBefore: saml.notBefore,
            notOnOrAfter: saml.notOnOrAfter,
            authnContextClassRef: saml.authnContextClassRef,
            certificates: redact ? (saml.certificates || []).map(redactCertificate) : (saml.certificates || []),
            claims: redact ? redactClaims(saml.claims) : (saml.claims || []),
            prettyXml: redact ? '[REDACTED — raw SAML XML omitted]' : saml.prettyXml,
        };
    }

    return base;
}
