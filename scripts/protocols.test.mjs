import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom';
import {
    buildEntraEndpoints,
    buildOidcAuthRequest,
    buildOidcLogoutUrl,
    generatePkcePair,
} from '../src/services/oidcService.js';
import {
    decodeJwt,
    inspectX509Certificate,
    verifyJwtSignature,
} from '../src/services/cryptoService.js';
import {
    buildSamlAuthnRequest,
    buildSamlLogoutRequest,
    buildSamlLogoutResponse,
    buildSpMetadataXml,
    decodeSamlPayloadToXml,
    deflateRawToBase64,
    inflateRawFromBase64,
    parseSamlMessage,
    resolveIdpLogoutUrl,
} from '../src/services/samlService.js';
import { findChild, parseXml } from '../src/services/xmlParser.js';
import {
    findStateProblem,
    samlSignatureCheck,
    summarizeChecks,
    validateOidcRun,
    validateSamlRun,
} from '../src/services/validatorService.js';
import { buildDiagnosticExport, diffRuns } from '../src/services/diffService.js';
import { extractAadstsInfo } from '../src/config/aadstsCatalog.js';
import { describeClaim, isEssentialClaim, isMfaValue } from '../src/config/claimsDictionary.js';
import { TEST_CERT } from './test-certificate.mjs';
import { buildEnvSnippet, evaluateReadiness, extractKeyClaimsSummary } from '../src/services/summaryService.js';
import { resolveDefaultSamlEntityId } from '../src/config/testAppConfig.js';

// Browsers provide DOMParser. Node does not, so the tests use a development-only implementation,
// set to stop at the first error as browsers do.
globalThis.DOMParser ??= class extends DOMParser {
    constructor() {
        super({ onError: onErrorStopParsing });
    }
};

test('buildEntraEndpoints generates CIAM, custom domain, and Workforce URLs', () => {
    const tid = '11111111-2222-3333-4444-555555555555';
    const ciam = buildEntraEndpoints({ tenantType: 'ciam', tenantName: 'contoso', tenantId: tid });
    assert.equal(ciam.authorizationEndpoint, `https://contoso.ciamlogin.com/${tid}/oauth2/v2.0/authorize`);
    assert.equal(ciam.samlLoginUrl, `https://contoso.ciamlogin.com/${tid}/saml2`);

    const custom = buildEntraEndpoints({ tenantType: 'ciam', tenantName: 'contoso', tenantId: tid, customDomain: 'login.contoso.com' });
    assert.equal(custom.tokenEndpoint, `https://login.contoso.com/${tid}/oauth2/v2.0/token`);
    assert.equal(custom.samlLogoutUrl, `https://login.contoso.com/${tid}/saml2`);

    const wf = buildEntraEndpoints({ tenantType: 'workforce', tenantId: tid });
    assert.equal(wf.authorizationEndpoint, `https://login.microsoftonline.com/${tid}/oauth2/v2.0/authorize`);

    // SAML must target the same tenant as OIDC when only the tenant name is known.
    const wfName = buildEntraEndpoints({ tenantType: 'workforce', tenantName: 'contoso' });
    const wfBase = 'https://login.microsoftonline.com/contoso.onmicrosoft.com';
    assert.equal(wfName.authorizationEndpoint, `${wfBase}/oauth2/v2.0/authorize`);
    assert.equal(wfName.samlLoginUrl, `${wfBase}/saml2`);
    assert.equal(wfName.samlLogoutUrl, `${wfBase}/saml2`);
    assert.ok(wfName.samlMetadataUrl.startsWith(`${wfBase}/federationmetadata/`));
});

test('PKCE and OIDC authorization request include S256 challenge and debugging parameters', async () => {
    const pkce = await generatePkcePair();
    assert.equal(pkce.method, 'S256');
    assert.ok(pkce.verifier.length >= 43);
    assert.ok(pkce.challenge.length >= 43);

    const req = await buildOidcAuthRequest({
        authorizationEndpoint: 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/authorize',
        clientId: 'client-123',
        redirectUri: 'http://localhost:3000/',
        scope: 'openid profile email offline_access',
        responseMode: 'fragment',
        prompt: 'login',
        domainHint: 'contoso.com',
        claimsJson: '{"id_token":{"amr":{"essential":true}}}',
    });
    const parsed = new URL(req.url);
    assert.equal(parsed.searchParams.get('client_id'), 'client-123');
    assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(parsed.searchParams.get('prompt'), 'login');
    assert.equal(parsed.searchParams.get('domain_hint'), 'contoso.com');
    assert.ok(req.codeVerifier);

    const logoutUrl = buildOidcLogoutUrl({
        endSessionEndpoint: 'https://contoso.ciamlogin.com/tid/oauth2/v2.0/logout',
        idTokenHint: 'eyJ.eyJ.sig',
        postLogoutRedirectUri: 'http://localhost:3000/',
    });
    assert.ok(logoutUrl.includes('id_token_hint=eyJ.eyJ.sig'));
});

test('JWT decoding and cryptographic signature verification succeed for valid key and reject tampered tokens', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key-1';
    jwk.use = 'sig';
    jwk.alg = 'RS256';

    const jwt = await new SignJWT({
        oid: 'user-oid-1',
        tid: 'tenant-1',
        ver: '2.0',
        nonce: 'nonce-abc',
        amr: ['pwd', 'mfa'],
        extension_0123456789abcdef0123456789abcdef_loyaltyTier: 'Gold',
    })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' })
        .setIssuer('https://contoso.ciamlogin.com/tenant-1/v2.0')
        .setAudience('client-123')
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(privateKey);

    const decoded = decodeJwt(jwt);
    assert.equal(decoded.payload.oid, 'user-oid-1');
    assert.equal(describeClaim('extension_0123456789abcdef0123456789abcdef_loyaltyTier').category, 'extension');
    assert.equal(isEssentialClaim('oid'), true);
    assert.equal(isEssentialClaim('email'), true);
    assert.equal(isEssentialClaim('amr'), true);
    assert.equal(isEssentialClaim('extension_0123456789abcdef0123456789abcdef_loyaltyTier'), true);
    assert.equal(isEssentialClaim('aio'), false);
    assert.equal(isEssentialClaim('rh'), false);
    assert.equal(isEssentialClaim('uti'), false);
    assert.equal(isEssentialClaim('nbf'), false);
    assert.equal(isEssentialClaim('nonce'), false);

    const ok = await verifyJwtSignature(jwt, { manualKey: JSON.stringify({ keys: [jwk] }) });
    assert.equal(ok.verified, true);
    assert.equal(ok.status, 'success');

    // Tamper payload cleanly (valid JSON, invalid signature)
    const parts = jwt.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ ...decoded.payload, oid: 'attacker-oid' })).toString('base64url');
    const badJwt = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    const bad = await verifyJwtSignature(badJwt, { manualKey: JSON.stringify({ keys: [jwk] }) });
    assert.equal(bad.verified, false);
    assert.equal(bad.status, 'danger');

    // Validation checks
    const checks = validateOidcRun({
        idToken: decoded,
        pendingRequest: { clientId: 'client-123', state: 'st1', nonce: 'nonce-abc', codeVerifier: 'v', clientType: 'public' },
        receivedState: 'st1',
    });
    assert.equal(checks.some((c) => c.status === 'danger'), false);
    assert.ok(checks.find((c) => c.id === 'oidc-mfa' && c.status === 'success'));
});

test('SAML 2.0 AuthnRequest, SP Metadata, SLO, and namespace-agnostic Response parsing work end-to-end', async () => {
    const authn = await buildSamlAuthnRequest({
        entityId: 'https://contoso.onmicrosoft.com/eeid-sso-test-app',
        acsUrl: 'https://localhost:3000/api/sso',
        loginUrl: 'https://contoso.ciamlogin.com/tid/saml2',
        binding: 'redirect',
        forceAuthn: true,
        relayState: 'state-42',
    });
    assert.ok(authn.redirectUrl.includes('SAMLRequest='));
    assert.ok(authn.redirectUrl.includes('RelayState=state-42'));

    // Round-trip inflate from Redirect URL
    const inflatedXml = await decodeSamlPayloadToXml(authn.redirectUrl);
    const parsedReq = await parseSamlMessage(inflatedXml);
    assert.equal(parsedReq.kind, 'AuthnRequest');
    assert.equal(parsedReq.id, authn.id);
    assert.equal(parsedReq.forceAuthn, 'true');

    // SP Metadata includes both ACS and SLO endpoints
    const meta = buildSpMetadataXml({
        entityId: 'https://contoso.onmicrosoft.com/eeid-sso-test-app',
        acsUrl: 'https://localhost:3000/api/sso',
        sloUrl: 'https://localhost:3000/api/slo',
    });
    assert.ok(meta.includes('/api/sso'));
    assert.ok(meta.includes('/api/slo'));

    // SLO LogoutRequest & LogoutResponse round-trip
    const sloReq = await buildSamlLogoutRequest({
        entityId: 'https://contoso.onmicrosoft.com/eeid-sso-test-app',
        logoutUrl: 'https://contoso.ciamlogin.com/tid/saml2',
        nameId: 'ada@example.com',
        sessionIndex: '_sess_1',
        binding: 'redirect',
    });
    const parsedSloReq = await parseSamlMessage(sloReq.redirectUrl);
    assert.equal(parsedSloReq.kind, 'LogoutRequest');
    assert.equal(parsedSloReq.nameId, 'ada@example.com');
    assert.equal(parsedSloReq.sessionIndex, '_sess_1');

    const sloRes = await buildSamlLogoutResponse({
        entityId: 'https://sts.windows.net/tid/',
        destination: 'https://contoso.ciamlogin.com/tid/saml2',
        inResponseTo: sloReq.id,
        binding: 'post',
    });
    const parsedSloRes = await parseSamlMessage(sloRes.samlResponse);
    assert.equal(parsedSloRes.kind, 'LogoutResponse');
    assert.equal(parsedSloRes.inResponseTo, sloReq.id);
    assert.equal(parsedSloRes.isSuccess, true);

    // Multi-valued SAML Response with saml2p/saml2 namespace prefixes
    const nowIso = new Date().toISOString();
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    const samlXml = `<saml2p:Response xmlns:saml2p="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml2="urn:oasis:names:tc:SAML:2.0:assertion" ID="_resp1" InResponseTo="${authn.id}" Version="2.0" IssueInstant="${nowIso}" Destination="http://localhost:3000/api/sso">
        <saml2:Issuer>https://sts.windows.net/tid/</saml2:Issuer>
        <saml2p:Status><saml2p:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success" /></saml2p:Status>
        <saml2:Assertion ID="_assert1" IssueInstant="${nowIso}" Version="2.0">
            <saml2:Issuer>https://sts.windows.net/tid/</saml2:Issuer>
            <saml2:Subject>
                <saml2:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">ada@example.com</saml2:NameID>
                <saml2:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
                    <saml2:SubjectConfirmationData InResponseTo="${authn.id}" Recipient="http://localhost:3000/api/sso" NotOnOrAfter="${futureIso}" />
                </saml2:SubjectConfirmation>
            </saml2:Subject>
            <saml2:Conditions NotBefore="${nowIso}" NotOnOrAfter="${futureIso}">
                <saml2:AudienceRestriction><saml2:Audience>https://contoso.onmicrosoft.com/eeid-sso-test-app</saml2:Audience></saml2:AudienceRestriction>
            </saml2:Conditions>
            <saml2:AuthnStatement AuthnInstant="${nowIso}" SessionIndex="_sess_99">
                <saml2:AuthnContext><saml2:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml2:AuthnContextClassRef></saml2:AuthnContext>
            </saml2:AuthnStatement>
            <saml2:AttributeStatement>
                <saml2:Attribute Name="http://schemas.microsoft.com/ws/2008/06/identity/claims/groups">
                    <saml2:AttributeValue>group-1</saml2:AttributeValue>
                    <saml2:AttributeValue>group-2</saml2:AttributeValue>
                </saml2:Attribute>
            </saml2:AttributeStatement>
        </saml2:Assertion>
    </saml2p:Response>`;

    const parsed = await parseSamlMessage(Buffer.from(samlXml).toString('base64'));
    assert.equal(parsed.isSuccess, true);
    assert.equal(parsed.nameId, 'ada@example.com');
    assert.equal(parsed.sessionIndex, '_sess_99');
    assert.deepEqual(parsed.claims[0].value, ['group-1', 'group-2']);

    const checks = validateSamlRun({
        parsed,
        pendingRequest: { id: authn.id, entityId: 'https://contoso.onmicrosoft.com/eeid-sso-test-app', relayState: 'state-42' },
        receivedRelayState: 'state-42',
        expectedAcsUrl: 'http://localhost:3000/api/sso',
    });
    assert.ok(checks.find((c) => c.id === 'saml-irt' && c.status === 'success'));
    assert.ok(checks.find((c) => c.id === 'saml-audience' && c.status === 'success'));
    // No certificate in synthetic unsigned test -> danger check
    assert.ok(checks.find((c) => c.id === 'saml-cert' && c.status === 'danger'));
});

test('SAML EncryptedAssertion and AADSTS errors are diagnosed cleanly', async () => {
    const encXml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_r2" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success" /></samlp:Status>
        <saml:EncryptedAssertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" /></saml:EncryptedAssertion>
    </samlp:Response>`;
    const parsed = await parseSamlMessage(encXml);
    assert.equal(parsed.isEncrypted, true);
    const checks = validateSamlRun({ parsed });
    assert.ok(checks.find((c) => c.id === 'saml-encrypted' && c.status === 'warning'));

    const aadsts = extractAadstsInfo('AADSTS50011: The reply URL does not match. Trace ID: 11111111-1111-1111-1111-111111111111 Correlation ID: 22222222-2222-2222-2222-222222222222');
    assert.equal(aadsts.code, 'AADSTS50011');
    assert.equal(aadsts.correlationId, '22222222-2222-2222-2222-222222222222');
});

test('Claim diff and redacted diagnostic export operate accurately', () => {
    const runA = {
        id: '1', protocol: 'OIDC', label: 'A', timestamp: '2026-01-01T00:00:00Z',
        oidc: {
            idToken: {
                raw: 'hdr.pay.sig',
                header: { alg: 'RS256' },
                claims: [
                    { type: 'oid', value: 'u1' },
                    { type: 'email', value: 'ada@example.com' },
                    { type: 'roles', value: ['Reader'] },
                ],
            },
        },
    };
    const runB = {
        id: '2', protocol: 'OIDC', label: 'B', timestamp: '2026-01-01T00:05:00Z',
        oidc: {
            idToken: {
                raw: 'hdr.pay.sig2',
                header: { alg: 'RS256' },
                claims: [
                    { type: 'oid', value: 'u1' },
                    { type: 'roles', value: ['Reader', 'Admin'] },
                    { type: 'extension_abc_tier', value: 'Gold' },
                ],
            },
        },
    };
    const diff = diffRuns(runA, runB);
    assert.equal(diff.summary.added, 1);
    assert.equal(diff.summary.removed, 1);
    assert.equal(diff.summary.changed, 1);
    assert.equal(diff.summary.unchanged, 1);

    const redacted = buildDiagnosticExport(runA, { redact: true });
    assert.equal(redacted.oidc.idToken.claims.find((c) => c.type === 'email').value, '[REDACTED]');
    assert.ok(redacted.oidc.idToken.raw.includes('REDACTED'));
});

test('X.509 ASN.1 DER parser computes SHA-1 and SHA-256 thumbprints accurately', async () => {
    const expected = new crypto.X509Certificate(Buffer.from(TEST_CERT, 'base64'));
    const plain = (thumbprint) => thumbprint.replaceAll(':', '').toUpperCase();
    const cert = await inspectX509Certificate(TEST_CERT);
    assert.equal(plain(cert.thumbprintSha1), plain(expected.fingerprint));
    assert.equal(plain(cert.thumbprintSha256), plain(expected.fingerprint256));
    assert.match(cert.subject, /test\.example/);
    assert.equal(cert.isExpired, false);
    await assert.rejects(() => inspectX509Certificate(''));
});

test('evaluateReadiness, extractKeyClaimsSummary, and buildEnvSnippet power the guided Home and Results views', () => {
    assert.equal(resolveDefaultSamlEntityId({ tenantName: 'contoso' }), 'https://contoso.onmicrosoft.com/eeid-sso-test-app');
    assert.equal(resolveDefaultSamlEntityId({ tenantId: 'tid-1' }), 'api://tid-1/eeid-sso-test-app');

    const localHttp = evaluateReadiness({
        tenantType: 'ciam',
        tenantName: 'contoso',
        clientId: 'cid-1',
        authorizationEndpoint: 'https://contoso.ciamlogin.com/t/oauth2/v2.0/authorize',
        tokenEndpoint: 'https://contoso.ciamlogin.com/t/oauth2/v2.0/token',
        samlEntityId: 'https://contoso.onmicrosoft.com/eeid-sso-test-app',
        samlLoginUrl: 'https://contoso.ciamlogin.com/t/saml2',
    }, 'http://localhost:3000');
    assert.equal(localHttp.oidcReady, true);
    assert.equal(localHttp.samlReady, true);
    assert.equal(localHttp.isHttps, false);
    assert.equal(localHttp.tenantDisplay, 'contoso.ciamlogin.com');

    const hosted = evaluateReadiness({
        tenantType: 'ciam',
        customDomain: 'login.contoso.com',
        samlLoginUrl: 'https://login.contoso.com/t/saml2',
    }, 'https://swa.azurestaticapps.net');
    assert.equal(hosted.oidcReady, false);
    assert.equal(hosted.samlReady, true);
    assert.equal(hosted.isHttps, true);

    const oidcSummary = extractKeyClaimsSummary({
        protocol: 'OIDC',
        oidc: {
            idToken: {
                payload: {
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    oid: 'oid-1',
                    tid: 'tid-1',
                    amr: ['pwd', 'mfa'],
                    hasgroups: true,
                    exp: Math.floor(Date.now() / 1000) + 600,
                },
                claims: [
                    { type: 'extension_0123456789abcdef0123456789abcdef_memberTier', value: 'Gold' },
                ],
            },
        },
    });
    assert.equal(oidcSummary.displayName, 'Ada Lovelace');
    assert.equal(oidcSummary.initials, 'AL');
    assert.equal(oidcSummary.mfa.verified, true);
    assert.equal(oidcSummary.groups.hasOverage, true);
    assert.equal(oidcSummary.customAttributes[0].name, 'memberTier');

    const prodSnippet = buildEnvSnippet({
        tenantName: 'contoso',
        tenantId: 'tid-1',
        customDomain: 'login.contoso.com',
        clientId: 'cid-1',
    }, { production: true });
    assert.ok(prodSnippet.includes('VITE_DEFAULT_OIDC_CLIENT_ID=cid-1'));
    assert.ok(prodSnippet.includes('VITE_DEFAULT_SAML_ENTITY_ID=https://contoso.onmicrosoft.com/eeid-sso-test-app'));
    assert.ok(prodSnippet.includes('https://login.contoso.com'));
    assert.ok(!prodSnippet.includes('TENANT_TYPE'));
    assert.ok(buildEnvSnippet({ tenantType: 'workforce' }, { production: true }).includes('VITE_DEFAULT_TENANT_TYPE=workforce'));
});

test('redacted export contains nothing that identifies the user, in any field', () => {
    const PII = 'ada.private';
    const errorText = `AADSTS50105: The signed in user '${PII}@example.com' is not assigned. Trace ID: 11111111-1111-1111-1111-111111111111 Correlation ID: 22222222-2222-2222-2222-222222222222`;
    const personalClaims = [
        'name', 'email', 'preferred_username', 'upn', 'unique_name', 'oid', 'sub', 'sid', 'ipaddr',
        'extension_0123456789abcdef0123456789abcdef_phone', 'a_claim_nobody_has_seen_before',
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier',
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn',
    ].map((type) => ({ type, value: `${PII}-${type}` }));
    const claims = [...personalClaims, { type: 'groups', value: [PII, PII] }, { type: 'tid', value: 'tenant-1' }];
    const common = {
        id: 'run-1',
        label: PII,
        timestamp: '2026-01-01T00:00:00Z',
        checks: [{ id: 'check-1', title: PII, status: 'success', detail: `NameID ${PII}` }],
        timeline: [{ at: '2026-01-01T00:00:00Z', step: 'Initiated', detail: `https://idp.example/?login_hint=${PII}` }],
        meta: { relayState: PII },
    };
    const token = { raw: PII, header: { alg: 'RS256', kid: 'key-1', custom: PII }, payload: { name: PII }, claims };
    const oidcRun = {
        ...common,
        protocol: 'OIDC',
        oidc: { error: 'access_denied', errorDescription: errorText, refreshToken: PII, idToken: token, accessToken: token },
    };
    const samlRun = {
        ...common,
        protocol: 'SAML',
        saml: {
            kind: 'Response', issuer: 'https://sts.windows.net/tenant-1/', statusMessage: errorText,
            nameId: PII, sessionIndex: PII, claims, prettyXml: PII, rawXml: PII,
            certificates: [{ subject: `CN=${PII}`, issuer: `CN=${PII}`, serialNumber: PII, thumbprintSha1: 'AA' }, { error: PII }],
        },
    };

    for (const run of [oidcRun, samlRun, { ...samlRun, protocol: 'SAML-SLO' }]) {
        const redacted = buildDiagnosticExport(run);
        assert.ok(!JSON.stringify(redacted).includes(PII), `${run.protocol} export leaks personal data`);
        // It must stay useful for support: codes, IDs, and claims that describe the tenant or app.
        const body = redacted.oidc || redacted.saml;
        const exportedClaims = body.idToken?.claims || body.claims;
        assert.equal(body.errorReference.code, 'AADSTS50105');
        assert.equal(body.errorReference.correlationId, '22222222-2222-2222-2222-222222222222');
        assert.equal(exportedClaims.find((claim) => claim.type === 'tid').value, 'tenant-1');
        assert.deepEqual(exportedClaims.find((claim) => claim.type === 'groups').value, ['[REDACTED]', '[REDACTED]']);
        assert.deepEqual(redacted.checks, [{ id: 'check-1', status: 'success' }]);
    }

    const full = buildDiagnosticExport(samlRun, { redact: false });
    assert.equal(full.label, PII);
    assert.equal(full.saml.nameId, PII);
});

test('MFA is reported only when the token says MFA happened, not for a single method', () => {
    for (const value of ['mfa', 'MFA', 'ngcmfa', 'http://schemas.microsoft.com/claims/multipleauthn', 'http://schemas.microsoft.com/ws/2012/12/authmethod/mfa']) {
        assert.equal(isMfaValue(value), true, value);
    }
    for (const value of ['otp', 'sms', 'fido', 'hwk', 'swk', 'pwd', 'not-mfa', '', undefined, 'urn:oasis:names:tc:SAML:2.0:ac:classes:Password']) {
        assert.equal(isMfaValue(value), false, String(value));
    }

    for (const [amr, verified] of [[['otp'], false], [['sms'], false], [['fido'], false], [['pwd', 'otp'], false], [['pwd', 'mfa'], true]]) {
        const summary = extractKeyClaimsSummary({ protocol: 'OIDC', oidc: { idToken: { payload: { amr }, claims: [] } } });
        assert.equal(summary.mfa.verified, verified, amr.join());
        assert.equal(summary.mfa.label.startsWith('MFA verified'), verified);
        const check = validateOidcRun({ idToken: { payload: { amr } } }).find((c) => c.id === 'oidc-mfa');
        assert.equal(check.status, verified ? 'success' : 'neutral');
    }

    const samlMfa = (value) => extractKeyClaimsSummary({
        protocol: 'SAML',
        saml: { claims: [{ type: 'http://schemas.microsoft.com/claims/authnmethodsreferences', value }] },
    }).mfa.verified;
    assert.equal(samlMfa('http://schemas.microsoft.com/ws/2012/12/authmethod/otp'), false);
    assert.equal(samlMfa(['http://schemas.microsoft.com/ws/2008/06/identity/authenticationmethod/password', 'http://schemas.microsoft.com/claims/multipleauthn']), true);
});

test('SAML results never claim that everything passed, because signatures are not verified', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const response = (signature) => `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="_r" InResponseTo="_req" Destination="https://app.example/api/sso">
        <samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>
        <saml:Assertion ID="_a">${signature}
            <saml:Subject><saml:NameID>ada@example.com</saml:NameID></saml:Subject>
            <saml:Conditions NotBefore="2026-01-01T00:00:00Z" NotOnOrAfter="${future}"><saml:AudienceRestriction><saml:Audience>https://app.example</saml:Audience></saml:AudienceRestriction></saml:Conditions>
        </saml:Assertion>
    </samlp:Response>`;
    const keyInfo = `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${TEST_CERT}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`;
    const check = async (signature) => {
        const parsed = await parseSamlMessage(response(signature));
        const checks = validateSamlRun({
            parsed,
            pendingRequest: { id: '_req', entityId: 'https://app.example' },
            expectedAcsUrl: 'https://app.example/api/sso',
        });
        return { checks, summary: summarizeChecks(checks) };
    };

    // Forged: a signature element with a real certificate but a made-up signature value.
    const forged = await check(`<ds:Signature><ds:SignedInfo/><ds:SignatureValue>AAAA</ds:SignatureValue>${keyInfo}</ds:Signature>`);
    assert.equal(forged.checks.find((c) => c.id === 'saml-signature').title, 'XML signature not verified');
    assert.equal(forged.summary.unverified, true);
    assert.equal(forged.summary.status, 'neutral');
    assert.match(forged.summary.label, /signature not verified/);

    // Unsigned: a certificate on its own is not a signature.
    const unsigned = await check(keyInfo);
    assert.equal(unsigned.checks.find((c) => c.id === 'saml-signature').status, 'danger');
    assert.equal(unsigned.summary.status, 'danger');

    // Logout messages are not verified either. Runs with nothing unverified are unaffected.
    const passed = { id: 'x', status: 'success' };
    assert.equal(summarizeChecks([passed, samlSignatureCheck('')]).status, 'neutral');
    assert.equal(summarizeChecks([passed, passed]).label, 'All 2 checks passed');
});

test('XML parser rejects hostile input quickly and reads valid XML correctly', { timeout: 20_000 }, async () => {
    const started = Date.now();
    for (const hostile of [
        `<a ${' '.repeat(100_000)}`,
        `<a ${'b '.repeat(50_000)}<`,
        `${'<a>'.repeat(50_000)}`,
        `${'<a>'.repeat(200)}${'</a>'.repeat(200)}`,
        '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>',
        '<a><b></a></b>',
        '<a/><b/>',
        'plain text',
    ]) {
        assert.throws(() => parseXml(hostile), Error, hostile.slice(0, 40));
        await assert.rejects(() => parseSamlMessage(Buffer.from(hostile).toString('base64')));
    }
    assert.ok(Date.now() - started < 10_000, 'hostile XML must not hang the parser');

    const root = parseXml('\uFEFF<?xml version="1.0"?><p:a xmlns:p="urn:p" x="1 &gt; 0 > -1"><!-- skipped --><p:b>R&amp;D &#233;<![CDATA[ <raw> ]]></p:b><c/></p:a>');
    assert.equal(root.tag, 'p:a');
    assert.equal(root.localName, 'a');
    assert.equal(root.attrs.x, '1 > 0 > -1');
    assert.equal(findChild(root, 'b').text, 'R&D \u00e9 <raw> ');
    assert.equal(root.children.length, 2);

    const bomb = await deflateRawToBase64(`<a>${'0'.repeat(6 * 1024 * 1024)}</a>`);
    assert.ok(bomb.length < 20_000);
    await assert.rejects(() => inflateRawFromBase64(bomb), /too large/);
});

test('certificate parser rejects lengths that point outside the data', { timeout: 20_000 }, async () => {
    const toBase64 = (hex) => Buffer.from(hex.replaceAll(' ', ''), 'hex').toString('base64');
    for (const hex of [
        '30 08 30 84 FF FF FF FA 00 00', // Length that was read as -6 and looped forever.
        '30 84 7F FF FF FF',
        '30 82 01',
        '30 04 30 7F 00 00',
        '30',
    ]) {
        await assert.rejects(() => inspectX509Certificate(toBase64(hex)), Error, hex);
    }
    const nested = Buffer.concat(Array.from({ length: 60 }, (_, i) => Buffer.from([0x30, (59 - i) * 2])));
    await assert.rejects(() => inspectX509Certificate(nested.toString('base64')), /nested too deeply/);
});

test('SAML logout replies go only to the configured HTTPS identity provider URL', async () => {
    const idp = 'https://contoso.ciamlogin.com/tid/saml2';
    assert.equal(resolveIdpLogoutUrl({ samlLogoutUrl: ` ${idp} `, samlLoginUrl: 'https://other.example' }), idp);
    assert.equal(resolveIdpLogoutUrl({ samlLoginUrl: idp }), idp);
    assert.equal(resolveIdpLogoutUrl({ destination: 'https://evil.example' }), '');
    assert.equal(resolveIdpLogoutUrl(), '');

    const ok = await buildSamlLogoutResponse({ entityId: 'https://app.example', destination: idp, inResponseTo: '_1' });
    assert.ok(ok.redirectUrl.startsWith(`${idp}?SAMLResponse=`));
    for (const binding of ['redirect', 'post']) {
        for (const destination of ['javascript:alert(1)', 'http://contoso.ciamlogin.com/tid/saml2', 'data:text/html,x']) {
            await assert.rejects(() => buildSamlLogoutResponse({ entityId: 'https://app.example', destination, inResponseTo: '_1', binding }), /https/);
        }
    }
});

test('an OIDC code is accepted only when it answers this tab\'s sign-in', () => {
    assert.equal(findStateProblem({ state: 'st1' }, 'st1'), null);
    for (const [tx, received] of [[{ state: 'st1' }, 'other'], [{ state: 'st1' }, null], [{ id: 'saml-tx' }, undefined], [null, 'st1'], [{ state: '' }, '']]) {
        assert.equal(findStateProblem(tx, received).status, 'danger');
    }
});
