/**
 * Automated protocol & EEID diagnostic validation checks for OIDC tokens and SAML 2.0 responses.
 * Returns structured { id, title, status: 'success'|'warning'|'danger'|'neutral', detail } items.
 */
import { extractAadstsInfo } from '../config/aadstsCatalog.js';
import { isMfaValue } from '../config/claimsDictionary.js';

const CLOCK_SKEW_SECONDS = 300; // 5-minute standard tolerance

function fmtIso(ms) {
    return new Date(ms).toISOString();
}

/**
 * Null when a callback answers the sign-in this tab started. Otherwise the failed check to show.
 * Call this before redeeming a code: a code from someone else's sign-in must never be used.
 */
export function findStateProblem(pendingRequest, receivedState) {
    if (pendingRequest?.state && receivedState === pendingRequest.state) return null;
    return {
        id: 'oidc-state',
        title: 'State correlation (CSRF protection)',
        status: 'danger',
        detail: pendingRequest?.state
            ? `State mismatch. Expected "${pendingRequest.state}", received "${receivedState || '(missing)'}". The authorization code was not redeemed.`
            : 'This tab has no pending OIDC sign-in for this response (it may have expired after 10 minutes). The authorization code was not redeemed.',
    };
}

export function validateOidcRun({
    idToken,
    accessToken,
    pendingRequest,
    receivedState,
    errorCode,
    errorDescription,
    nowMs = Date.now(),
}) {
    const checks = [];

    if (errorCode) {
        const aadsts = extractAadstsInfo(`${errorCode} ${errorDescription || ''}`);
        checks.push({
            id: 'oidc-error',
            title: `Identity provider returned error: ${errorCode}`,
            status: 'danger',
            detail: aadsts
                ? `${aadsts.code} — ${aadsts.title}. ${aadsts.fix}`
                : (errorDescription || 'No error_description returned.'),
        });
        return checks;
    }

    // 1. State correlation
    if (pendingRequest?.state) {
        const match = receivedState === pendingRequest.state;
        checks.push({
            id: 'oidc-state',
            title: 'State correlation (CSRF protection)',
            status: match ? 'success' : 'danger',
            detail: match
                ? 'Returned state matches the initiating request.'
                : `State mismatch. Expected "${pendingRequest.state}", received "${receivedState || '(missing)'}".`,
        });
    }

    // 2. PKCE / Client auth mode
    if (pendingRequest) {
        checks.push({
            id: 'oidc-client-mode',
            title: pendingRequest.clientType === 'confidential' ? 'Confidential client (Web + Secret)' : 'Public client (SPA + PKCE S256)',
            status: 'success',
            detail: pendingRequest.codeVerifier
                ? 'PKCE S256 code_verifier was generated and sent during token exchange.'
                : 'Completed without PKCE (confidential client secret flow).',
        });
    }

    const primary = idToken?.payload || accessToken?.payload;
    if (!primary) {
        checks.push({
            id: 'oidc-no-jwt',
            title: 'No decodable JWT payload',
            status: 'warning',
            detail: 'Neither an ID token nor a decodable JWT access token was returned.',
        });
        return checks;
    }

    // 3. Nonce check (on ID token)
    if (pendingRequest?.nonce && idToken?.payload) {
        const match = idToken.payload.nonce === pendingRequest.nonce;
        checks.push({
            id: 'oidc-nonce',
            title: 'ID token nonce correlation',
            status: match ? 'success' : 'danger',
            detail: match
                ? 'ID token nonce matches the initiating request.'
                : `Nonce mismatch. Expected "${pendingRequest.nonce}", got "${idToken.payload.nonce || '(missing)'}".`,
        });
    }

    // 4. Audience check (on ID token)
    if (pendingRequest?.clientId && idToken?.payload?.aud) {
        const auds = Array.isArray(idToken.payload.aud) ? idToken.payload.aud : [idToken.payload.aud];
        const match = auds.includes(pendingRequest.clientId);
        checks.push({
            id: 'oidc-aud',
            title: 'ID token audience (aud)',
            status: match ? 'success' : 'danger',
            detail: match
                ? `Audience matches configured Client ID (${pendingRequest.clientId}).`
                : `Audience "${auds.join(', ')}" does not match Client ID "${pendingRequest.clientId}".`,
        });
    }

    // 5. Issuer / Tenant check
    if (primary.iss) {
        const isCiam = /\.ciamlogin\.com\//i.test(primary.iss);
        const isWorkforce = /login\.microsoftonline\.com\//i.test(primary.iss);
        checks.push({
            id: 'oidc-iss',
            title: 'Issuer (iss)',
            status: 'success',
            detail: `${primary.iss}${isCiam ? ' (Entra External ID CIAM)' : isWorkforce ? ' (Entra Workforce)' : ''}`,
        });
    }

    // 6. Token version
    if (primary.ver) {
        checks.push({
            id: 'oidc-ver',
            title: 'Microsoft token version (ver)',
            status: primary.ver === '2.0' ? 'success' : 'warning',
            detail: primary.ver === '2.0'
                ? 'Token is v2.0 (expected for Entra External ID and modern OIDC).'
                : `Token version is "${primary.ver}". Check app registration accessTokenAcceptedVersion if v2.0 is expected.`,
        });
    }

    // 7. Time window (nbf / exp)
    const nowSec = Math.floor(nowMs / 1000);
    if (primary.exp) {
        const remaining = primary.exp - nowSec;
        if (remaining < -CLOCK_SKEW_SECONDS) {
            checks.push({
                id: 'oidc-exp',
                title: 'Token expiration (exp)',
                status: 'danger',
                detail: `Token expired at ${fmtIso(primary.exp * 1000)}.`,
            });
        } else if (remaining <= 0) {
            checks.push({
                id: 'oidc-exp',
                title: 'Token expiration (exp)',
                status: 'warning',
                detail: `Token recently expired at ${fmtIso(primary.exp * 1000)} (within 5-minute clock-skew window).`,
            });
        } else {
            checks.push({
                id: 'oidc-exp',
                title: 'Token expiration (exp)',
                status: 'success',
                detail: `Valid until ${fmtIso(primary.exp * 1000)} (${Math.floor(remaining / 60)}m ${remaining % 60}s remaining).`,
            });
        }
    }
    if (primary.nbf && primary.nbf - nowSec > CLOCK_SKEW_SECONDS) {
        checks.push({
            id: 'oidc-nbf',
            title: 'Not-before (nbf)',
            status: 'warning',
            detail: `Token is not valid until ${fmtIso(primary.nbf * 1000)} — check clock skew.`,
        });
    }

    // 8. MFA / Authentication Methods (amr)
    const amr = Array.isArray(primary.amr) ? primary.amr : [];
    const hasMfa = amr.some(isMfaValue);
    checks.push({
        id: 'oidc-mfa',
        title: 'Authentication methods (amr)',
        status: hasMfa ? 'success' : 'neutral',
        detail: amr.length
            ? `Reported methods: ${amr.join(', ')}${hasMfa ? ' (MFA reported)' : ' (no MFA value, so MFA is not confirmed)'}.`
            : 'No amr claim in token. Add optional claim "amr" in Entra Token Configuration if your app requires MFA visibility.',
    });

    // 9. Group overage warning
    if (primary.hasgroups || primary._claim_names?.groups) {
        checks.push({
            id: 'oidc-group-overage',
            title: 'Group claim overage detected',
            status: 'warning',
            detail: 'This user belongs to more groups than fit inside a JWT (200-group limit). Applications must query Microsoft Graph /me/memberOf instead of relying on the groups claim.',
        });
    }

    return checks;
}

/**
 * This app reads SAML messages but does not verify XML signatures, so every SAML run must say so.
 * `unverified` stops summarizeChecks from reporting that everything passed.
 */
export function samlSignatureCheck(detail) {
    return {
        id: 'saml-signature',
        title: 'XML signature not verified',
        status: 'neutral',
        unverified: true,
        detail,
    };
}

/** One status and label for a list of checks, shared by the results page and the run history. */
export function summarizeChecks(checks = []) {
    const count = (status) => checks.filter((check) => check.status === status).length;
    const danger = count('danger');
    const warning = count('warning');
    const passed = count('success');
    const unverified = checks.some((check) => check.unverified);
    if (danger) return { status: 'danger', danger, warning, unverified, label: `${danger} issue${danger > 1 ? 's' : ''}` };
    if (warning) return { status: 'warning', danger, warning, unverified, label: `${warning} warning${warning > 1 ? 's' : ''}` };
    if (unverified) return { status: 'neutral', danger, warning, unverified, label: `${passed} check${passed === 1 ? '' : 's'} passed, signature not verified` };
    return { status: 'success', danger, warning, unverified, label: `All ${passed} checks passed` };
}

export function validateSamlRun({
    parsed,
    pendingRequest,
    receivedRelayState,
    expectedAcsUrl,
    expectedEntityId,
    nowMs = Date.now(),
}) {
    const checks = [];
    if (!parsed) return checks;

    // 1. SAML Status
    const aadsts = extractAadstsInfo(parsed.statusMessage || '');
    checks.push({
        id: 'saml-status',
        title: 'SAML StatusCode',
        status: parsed.isSuccess ? 'success' : 'danger',
        detail: parsed.isSuccess
            ? parsed.statusCode || 'Success'
            : `${parsed.statusCode || 'Error'}${parsed.subStatusCode ? ` (${parsed.subStatusCode})` : ''}${parsed.statusMessage ? ` — ${parsed.statusMessage}` : ''}${aadsts ? ` | ${aadsts.fix}` : ''}`,
    });

    // Signature: presence only. Nothing here proves who issued the response.
    if (parsed.signatureMethods?.length) {
        checks.push(samlSignatureCheck('The response contains an XML signature, but this app does not verify it. Do not treat these claims as proof of identity.'));
    } else if (parsed.isEncrypted) {
        checks.push(samlSignatureCheck('No signature is visible. The encrypted assertion may contain one.'));
    } else {
        checks.push({
            ...samlSignatureCheck('No XML signature was found in this response, so anyone could have created it.'),
            title: 'Response is not signed',
            status: 'danger',
        });
    }

    if (parsed.isEncrypted) {
        checks.push({
            id: 'saml-encrypted',
            title: 'Encrypted SAML Assertion detected',
            status: 'warning',
            detail: 'This assertion is wrapped in <EncryptedAssertion>. Disable SAML Token Encryption on the test Enterprise App in Entra to inspect plaintext claims.',
        });
        return checks;
    }

    // 2. SP-Initiated vs IdP-Initiated & InResponseTo
    if (pendingRequest?.id) {
        const match = parsed.inResponseTo === pendingRequest.id;
        checks.push({
            id: 'saml-irt',
            title: 'SP-Initiated InResponseTo correlation',
            status: match ? 'success' : 'warning',
            detail: match
                ? `InResponseTo matches AuthnRequest ID (${pendingRequest.id}).`
                : `Expected InResponseTo "${pendingRequest.id}", received "${parsed.inResponseTo || '(none — may be IdP-initiated)'}".`,
        });
    } else {
        checks.push({
            id: 'saml-flow-mode',
            title: 'SAML Initiation Mode',
            status: 'neutral',
            detail: parsed.inResponseTo
                ? `Response references InResponseTo="${parsed.inResponseTo}" (no local pending request found).`
                : 'IdP-Initiated SAML response (unsolicited assertion — e.g. Entra "Test this application" or My Apps).',
        });
    }

    // 3. RelayState check
    if (pendingRequest?.relayState) {
        const match = receivedRelayState === pendingRequest.relayState;
        checks.push({
            id: 'saml-relaystate',
            title: 'RelayState round-trip',
            status: match ? 'success' : 'warning',
            detail: match
                ? `RelayState echoed back intact ("${receivedRelayState}").`
                : `Expected RelayState "${pendingRequest.relayState}", got "${receivedRelayState || '(empty)'}".`,
        });
    }

    // 4. Destination & Recipient vs ACS URL
    if (expectedAcsUrl) {
        const destOk = !parsed.destination || parsed.destination === expectedAcsUrl;
        const recOk = !parsed.recipient || parsed.recipient === expectedAcsUrl;
        checks.push({
            id: 'saml-acs',
            title: 'Destination & Recipient (ACS URL)',
            status: destOk && recOk ? 'success' : 'warning',
            detail: destOk && recOk
                ? `Matches ACS URL (${expectedAcsUrl}).`
                : `Expected "${expectedAcsUrl}". Destination="${parsed.destination || '(none)'}", Recipient="${parsed.recipient || '(none)'}".`,
        });
    }

    // 5. Audience Restriction vs Entity ID
    const targetEntity = expectedEntityId || pendingRequest?.entityId || '';
    if (targetEntity && parsed.audiences?.length) {
        const match = parsed.audiences.includes(targetEntity);
        checks.push({
            id: 'saml-audience',
            title: 'AudienceRestriction (Entity ID)',
            status: match ? 'success' : 'danger',
            detail: match
                ? `Audience matches configured Entity ID (${targetEntity}).`
                : `Expected "${targetEntity}", assertion contains "${parsed.audiences.join(', ')}".`,
        });
    }

    // 6. Conditions NotBefore / NotOnOrAfter
    if (parsed.notOnOrAfter) {
        const expMs = Date.parse(parsed.notOnOrAfter);
        const nbMs = parsed.notBefore ? Date.parse(parsed.notBefore) : null;
        if (Number.isFinite(expMs)) {
            const expired = nowMs > expMs + CLOCK_SKEW_SECONDS * 1000;
            const notYet = Number.isFinite(nbMs) && nowMs < nbMs - CLOCK_SKEW_SECONDS * 1000;
            checks.push({
                id: 'saml-validity',
                title: 'Assertion Conditions window',
                status: expired || notYet ? 'danger' : 'success',
                detail: `${parsed.notBefore || '?'} → ${parsed.notOnOrAfter}${expired ? ' (EXPIRED)' : notYet ? ' (NOT YET VALID)' : ' (Valid)'}`,
            });
        }
    }

    // 7. Embedded X.509 certificate (dates only)
    if (!parsed.certificates?.length) {
        checks.push({
            id: 'saml-cert',
            title: 'Embedded X.509 certificate',
            status: 'danger',
            detail: 'No <X509Certificate> found in this SAML response.',
        });
    } else {
        const cert = parsed.certificates[0];
        if (cert.error) {
            checks.push({ id: 'saml-cert', title: 'X.509 Certificate', status: 'warning', detail: `Could not parse certificate: ${cert.error}` });
        } else {
            const certStatus = cert.isExpired ? 'danger' : cert.isExpiringSoon ? 'warning' : 'success';
            checks.push({
                id: 'saml-cert',
                title: 'Embedded X.509 certificate dates',
                status: certStatus,
                detail: `${cert.subject || 'Certificate'} | SHA-1: ${cert.thumbprintSha1} | Expires ${cert.notAfter} (${cert.daysRemaining}d remaining).`,
            });
        }
    }

    // 8. SAML Group Overage Check
    const hasOverage = parsed.claims.some((c) => c.type.toLowerCase().includes('groups.link'));
    if (hasOverage) {
        checks.push({
            id: 'saml-group-overage',
            title: 'SAML group overage detected (150-group cap)',
            status: 'warning',
            detail: 'Entra emitted a groups.link claim instead of inline groups because the user exceeds the 150-group SAML limit.',
        });
    }

    return checks;
}
