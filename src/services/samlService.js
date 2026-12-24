/**
 * SAML 2.0 protocol engine:
 * - SP-Initiated AuthnRequest (HTTP-Redirect deflated+base64 & HTTP-POST base64)
 * - IdP-Initiated SAMLResponse detection
 * - SAML 2.0 Single Logout (SP-Initiated LogoutRequest & IdP-Initiated LogoutRequest/LogoutResponse)
 * - SP Metadata XML generator (ACS + SLO HTTP-Redirect & HTTP-POST)
 * - Namespace-agnostic SAML Response / Request / Logout parser
 * - Federation Metadata XML certificate extractor
 */
import { base64ToBytes, bytesToBase64, inspectX509Certificate } from './cryptoService.js';
import {
    escapeXml,
    findChild,
    findChildren,
    findDescendants,
    getAttr,
    getText,
    parseXml,
    prettifyXml,
} from './xmlParser.js';

export const SAML_NAMEID_FORMATS = [
    { value: '', label: '(Omit NameIDPolicy — let Entra decide)' },
    { value: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', label: 'Email Address (emailAddress)' },
    { value: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified', label: 'Unspecified' },
    { value: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', label: 'Persistent' },
    { value: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient', label: 'Transient' },
];

export const SAML_AUTHN_CONTEXTS = [
    { value: '', label: '(None — recommended for Entra External ID / Passkeys / OTP)' },
    { value: 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport', label: 'PasswordProtectedTransport' },
    { value: 'http://schemas.microsoft.com/claims/multipleauthn', label: 'MultipleAuthn (MFA)' },
    { value: 'urn:oasis:names:tc:SAML:2.0:ac:classes:unspecified', label: 'Unspecified' },
];

// The API accepts 512 KB. Real messages inflate to far less than this.
const MAX_INFLATED_BYTES = 5 * 1024 * 1024;

async function readStreamToBytes(stream, maxBytes = Infinity) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error('The compressed SAML payload is too large.');
        }
        chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
    }
    return merged;
}

export async function deflateRawToBase64(text) {
    const input = new TextEncoder().encode(text);
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(input);
    writer.close();
    const compressed = await readStreamToBytes(cs.readable);
    return bytesToBase64(compressed);
}

export async function inflateRawFromBase64(b64) {
    const bytes = base64ToBytes(b64);
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    // Bad input also rejects these promises. The reader below reports the failure.
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const inflated = await readStreamToBytes(ds.readable, MAX_INFLATED_BYTES);
    return new TextDecoder().decode(inflated);
}

function generateSamlId(prefix = '_eeid_') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildSamlAuthnRequest({
    entityId,
    acsUrl,
    loginUrl,
    binding = 'redirect',
    nameIdFormat = '',
    forceAuthn = false,
    isPassive = false,
    authnContextClassRef = '',
    authnContextComparison = 'exact',
    relayState = '',
}) {
    if (!entityId?.trim()) throw new Error('Identifier (Entity ID) is required.');
    if (!acsUrl?.trim()) throw new Error('Assertion Consumer Service (ACS) URL is required.');
    if (!loginUrl?.trim()) throw new Error('IdP SAML Login URL is required.');

    let destUrl;
    try {
        destUrl = new URL(loginUrl.trim());
    } catch {
        throw new Error('IdP SAML Login URL must be a valid URL.');
    }
    if (destUrl.protocol !== 'https:') {
        throw new Error('IdP SAML Login URL must use https://.');
    }

    const id = generateSamlId('_req_');
    const issueInstant = new Date().toISOString();
    const attrs = [
        'xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
        'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"',
        `ID="${escapeXml(id)}"`,
        'Version="2.0"',
        `IssueInstant="${escapeXml(issueInstant)}"`,
        `Destination="${escapeXml(destUrl.href)}"`,
        `AssertionConsumerServiceURL="${escapeXml(acsUrl.trim())}"`,
        'ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"',
    ];
    if (forceAuthn) attrs.push('ForceAuthn="true"');
    if (isPassive) attrs.push('IsPassive="true"');

    const parts = [
        `<samlp:AuthnRequest ${attrs.join(' ')}>`,
        `  <saml:Issuer>${escapeXml(entityId.trim())}</saml:Issuer>`,
    ];
    if (nameIdFormat) {
        parts.push(`  <samlp:NameIDPolicy Format="${escapeXml(nameIdFormat)}" AllowCreate="true" />`);
    }
    if (authnContextClassRef) {
        parts.push(`  <samlp:RequestedAuthnContext Comparison="${escapeXml(authnContextComparison)}">`);
        parts.push(`    <saml:AuthnContextClassRef>${escapeXml(authnContextClassRef)}</saml:AuthnContextClassRef>`);
        parts.push('  </samlp:RequestedAuthnContext>');
    }
    parts.push('</samlp:AuthnRequest>');

    const xml = parts.join('\n');

    if (binding === 'post') {
        const samlRequest = bytesToBase64(new TextEncoder().encode(xml));
        return {
            id,
            issueInstant,
            binding: 'post',
            destination: destUrl.href,
            xml,
            samlRequest,
            relayState: relayState || '',
            redirectUrl: '',
        };
    }

    const deflated = await deflateRawToBase64(xml);
    const redirectUrl = new URL(destUrl.href);
    redirectUrl.searchParams.set('SAMLRequest', deflated);
    if (relayState) redirectUrl.searchParams.set('RelayState', relayState);

    return {
        id,
        issueInstant,
        binding: 'redirect',
        destination: destUrl.href,
        xml,
        samlRequest: deflated,
        relayState: relayState || '',
        redirectUrl: redirectUrl.href,
    };
}

/**
 * Where logout messages go: always the identity provider URL from this app's own settings.
 * A received LogoutRequest names this app in its Destination, and anyone can send one, so its
 * contents must never choose the address.
 */
export function resolveIdpLogoutUrl(meta = {}) {
    return (meta.samlLogoutUrl || meta.samlLoginUrl || '').trim();
}

export async function buildSamlLogoutRequest({
    entityId,
    logoutUrl,
    nameId,
    nameIdFormat = '',
    sessionIndex = '',
    binding = 'redirect',
    relayState = '',
}) {
    if (!entityId?.trim()) throw new Error('Entity ID is required for SAML Single Logout.');
    if (!logoutUrl?.trim()) throw new Error('IdP SAML Logout URL is required for SAML Single Logout.');
    if (!nameId?.trim()) throw new Error('NameID from an active SAML assertion is required for SAML Single Logout.');

    const destUrl = new URL(logoutUrl.trim());
    if (destUrl.protocol !== 'https:') throw new Error('IdP SAML Logout URL must use https://.');

    const id = generateSamlId('_slo_');
    const issueInstant = new Date().toISOString();
    const formatAttr = nameIdFormat ? ` Format="${escapeXml(nameIdFormat)}"` : '';

    const parts = [
        `<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${escapeXml(id)}" Version="2.0" IssueInstant="${escapeXml(issueInstant)}" Destination="${escapeXml(destUrl.href)}">`,
        `  <saml:Issuer>${escapeXml(entityId.trim())}</saml:Issuer>`,
        `  <saml:NameID${formatAttr}>${escapeXml(nameId.trim())}</saml:NameID>`,
    ];
    if (sessionIndex?.trim()) {
        parts.push(`  <samlp:SessionIndex>${escapeXml(sessionIndex.trim())}</samlp:SessionIndex>`);
    }
    parts.push('</samlp:LogoutRequest>');

    const xml = parts.join('\n');
    if (binding === 'post') {
        const samlRequest = bytesToBase64(new TextEncoder().encode(xml));
        return { id, issueInstant, binding: 'post', destination: destUrl.href, xml, samlRequest, relayState: relayState || '', redirectUrl: '' };
    }

    const deflated = await deflateRawToBase64(xml);
    const redirectUrl = new URL(destUrl.href);
    redirectUrl.searchParams.set('SAMLRequest', deflated);
    if (relayState) redirectUrl.searchParams.set('RelayState', relayState);
    return { id, issueInstant, binding: 'redirect', destination: destUrl.href, xml, samlRequest: deflated, relayState: relayState || '', redirectUrl: redirectUrl.href };
}

export async function buildSamlLogoutResponse({
    entityId,
    destination,
    inResponseTo,
    statusCode = 'urn:oasis:names:tc:SAML:2.0:status:Success',
    binding = 'redirect',
    relayState = '',
}) {
    if (destination && new URL(destination).protocol !== 'https:') {
        throw new Error('IdP SAML Logout URL must use https://.');
    }

    const id = generateSamlId('_slores_');
    const issueInstant = new Date().toISOString();
    const destAttr = destination ? ` Destination="${escapeXml(destination)}"` : '';
    const irtAttr = inResponseTo ? ` InResponseTo="${escapeXml(inResponseTo)}"` : '';
    const xml = [
        `<samlp:LogoutResponse xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${escapeXml(id)}" Version="2.0" IssueInstant="${escapeXml(issueInstant)}"${destAttr}${irtAttr}>`,
        `  <saml:Issuer>${escapeXml(entityId)}</saml:Issuer>`,
        '  <samlp:Status>',
        `    <samlp:StatusCode Value="${escapeXml(statusCode)}" />`,
        '  </samlp:Status>',
        '</samlp:LogoutResponse>',
    ].join('\n');

    if (binding === 'post' || !destination) {
        return {
            id,
            issueInstant,
            xml,
            samlResponse: bytesToBase64(new TextEncoder().encode(xml)),
            redirectUrl: '',
            relayState,
        };
    }

    const redirectUrl = new URL(destination);
    const deflated = await deflateRawToBase64(xml);
    redirectUrl.searchParams.set('SAMLResponse', deflated);
    if (relayState) redirectUrl.searchParams.set('RelayState', relayState);
    return { id, issueInstant, xml, samlResponse: deflated, redirectUrl: redirectUrl.href, relayState };
}

export function buildSpMetadataXml({ entityId, acsUrl, sloUrl }) {
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeXml(entityId)}">`,
        '  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
        '    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>',
        '    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified</md:NameIDFormat>',
        `    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${escapeXml(sloUrl)}" />`,
        `    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(sloUrl)}" />`,
        `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(acsUrl)}" index="0" isDefault="true" />`,
        '  </md:SPSSODescriptor>',
        '</md:EntityDescriptor>',
    ].join('\n');
}

/**
 * Accepts raw XML, Base64-encoded XML (HTTP-POST), or URL-encoded deflated+Base64 XML (HTTP-Redirect).
 */
export async function decodeSamlPayloadToXml(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) throw new Error('Empty SAML payload.');
    if (trimmed.startsWith('<')) return trimmed;

    // Handle full URL containing SAMLRequest=... or SAMLResponse=...
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const url = new URL(trimmed);
        const param = url.searchParams.get('SAMLRequest') || url.searchParams.get('SAMLResponse');
        if (!param) throw new Error('URL does not contain a SAMLRequest or SAMLResponse query parameter.');
        return decodeSamlPayloadToXml(param);
    }

    // Try URL-decoding first if percent-encoded
    const candidate = trimmed.includes('%') ? decodeURIComponent(trimmed) : trimmed;

    // Try plain Base64 (HTTP-POST binding)
    try {
        const plain = new TextDecoder().decode(base64ToBytes(candidate)).trim();
        if (plain.startsWith('<')) return plain;
    } catch {
        // try inflate below
    }

    // Try raw DEFLATE + Base64 (HTTP-Redirect binding)
    try {
        const inflated = (await inflateRawFromBase64(candidate)).trim();
        if (inflated.startsWith('<')) return inflated;
    } catch {
        // fall through
    }

    throw new Error('Could not decode SAML payload as raw XML, Base64 XML (POST), or deflated Base64 XML (Redirect).');
}

export async function parseSamlMessage(rawInput, nowMs = Date.now()) {
    const rawXml = await decodeSamlPayloadToXml(rawInput);
    // Parse first: only well-formed XML may reach the formatter.
    const root = parseXml(rawXml);
    const prettyXml = prettifyXml(rawXml);
    const kind = root.localName; // Response, AuthnRequest, LogoutRequest, LogoutResponse

    const issuerNode = findChild(root, 'Issuer');
    const responseIssuer = getText(issuerNode);

    const statusNode = findChild(root, 'Status');
    const statusCodeNode = findChild(statusNode, 'StatusCode');
    const subStatusNode = findChild(statusCodeNode, 'StatusCode');
    const statusMessageNode = findChild(statusNode, 'StatusMessage');
    const statusCode = getAttr(statusCodeNode, 'Value');
    const subStatusCode = getAttr(subStatusNode, 'Value');
    const statusMessage = getText(statusMessageNode);

    // Certificates from all <Signature> blocks
    const certNodes = findDescendants(root, 'X509Certificate');
    const certificates = [];
    for (const certNode of certNodes) {
        const b64 = getText(certNode).replace(/\s+/g, '');
        if (!b64) continue;
        try {
            certificates.push(await inspectX509Certificate(b64, nowMs));
        } catch (error) {
            certificates.push({ error: error.message });
        }
    }

    const signatureNodes = findDescendants(root, 'Signature');
    const signatureMethods = signatureNodes.map((sig) => {
        const signedInfo = findChild(sig, 'SignedInfo');
        const sigMethod = findChild(signedInfo, 'SignatureMethod');
        const ref = findChild(signedInfo, 'Reference');
        const digestMethod = findChild(ref, 'DigestMethod');
        return {
            signatureAlgorithm: getAttr(sigMethod, 'Algorithm'),
            digestAlgorithm: getAttr(digestMethod, 'Algorithm'),
            referenceUri: getAttr(ref, 'URI'),
        };
    });

    if (kind === 'LogoutRequest' || kind === 'LogoutResponse') {
        const nameIdNode = findChild(root, 'NameID');
        const sessionIndexNode = findChild(root, 'SessionIndex');
        return {
            kind,
            id: getAttr(root, 'ID'),
            inResponseTo: getAttr(root, 'InResponseTo'),
            issueInstant: getAttr(root, 'IssueInstant'),
            destination: getAttr(root, 'Destination'),
            issuer: responseIssuer,
            nameId: getText(nameIdNode),
            nameIdFormat: getAttr(nameIdNode, 'Format'),
            sessionIndex: getText(sessionIndexNode),
            statusCode,
            subStatusCode,
            statusMessage,
            isSuccess: !statusCode || statusCode.endsWith(':Success'),
            certificates,
            signatureMethods,
            prettyXml,
            rawXml,
            claims: [],
        };
    }

    if (kind === 'AuthnRequest') {
        const nameIdPolicy = findChild(root, 'NameIDPolicy');
        const reqAuthnCtx = findChild(root, 'RequestedAuthnContext');
        const ctxRefs = findChildren(reqAuthnCtx, 'AuthnContextClassRef').map(getText);
        return {
            kind,
            id: getAttr(root, 'ID'),
            issueInstant: getAttr(root, 'IssueInstant'),
            destination: getAttr(root, 'Destination'),
            acsUrl: getAttr(root, 'AssertionConsumerServiceURL'),
            protocolBinding: getAttr(root, 'ProtocolBinding'),
            forceAuthn: getAttr(root, 'ForceAuthn'),
            isPassive: getAttr(root, 'IsPassive'),
            issuer: responseIssuer,
            nameIdPolicyFormat: getAttr(nameIdPolicy, 'Format'),
            requestedAuthnContexts: ctxRefs,
            certificates,
            signatureMethods,
            prettyXml,
            rawXml,
            claims: [],
        };
    }

    // SAML Response (SSO Assertion)
    const encryptedAssertion = findChild(root, 'EncryptedAssertion');
    const assertion = findChild(root, 'Assertion');
    const assertionIssuer = getText(findChild(assertion, 'Issuer')) || responseIssuer;

    const subject = findChild(assertion, 'Subject');
    const nameIdNode = findChild(subject, 'NameID');
    const subjectConfirmation = findChild(subject, 'SubjectConfirmation');
    const subjectConfData = findChild(subjectConfirmation, 'SubjectConfirmationData');

    const conditions = findChild(assertion, 'Conditions');
    const audienceRestrictions = findChildren(conditions, 'AudienceRestriction');
    const audiences = audienceRestrictions.flatMap((ar) => findChildren(ar, 'Audience').map(getText)).filter(Boolean);

    const authnStatement = findChild(assertion, 'AuthnStatement');
    const authnContext = findChild(authnStatement, 'AuthnContext');
    const authnContextClassRef = getText(findChild(authnContext, 'AuthnContextClassRef'));

    // Preserve ALL attribute values (including multi-valued groups/roles!)
    const attributeStatements = findChildren(assertion, 'AttributeStatement');
    const claims = [];
    for (const stmt of attributeStatements) {
        for (const attr of findChildren(stmt, 'Attribute')) {
            const name = getAttr(attr, 'Name') || getAttr(attr, 'FriendlyName') || '(unnamed)';
            const values = findChildren(attr, 'AttributeValue').map((v) => getText(v));
            claims.push({
                type: name,
                friendlyName: getAttr(attr, 'FriendlyName'),
                value: values.length <= 1 ? (values[0] ?? '') : values,
            });
        }
    }

    return {
        kind: 'Response',
        id: getAttr(root, 'ID'),
        inResponseTo: getAttr(root, 'InResponseTo') || getAttr(subjectConfData, 'InResponseTo'),
        issueInstant: getAttr(root, 'IssueInstant'),
        destination: getAttr(root, 'Destination'),
        issuer: assertionIssuer,
        responseIssuer,
        statusCode,
        subStatusCode,
        statusMessage,
        isSuccess: statusCode.endsWith(':Success'),
        isEncrypted: Boolean(encryptedAssertion) && !assertion,
        assertionId: getAttr(assertion, 'ID'),
        nameId: getText(nameIdNode),
        nameIdFormat: getAttr(nameIdNode, 'Format'),
        recipient: getAttr(subjectConfData, 'Recipient'),
        subjectNotOnOrAfter: getAttr(subjectConfData, 'NotOnOrAfter'),
        audiences,
        audience: audiences[0] || '',
        notBefore: getAttr(conditions, 'NotBefore'),
        notOnOrAfter: getAttr(conditions, 'NotOnOrAfter'),
        authnInstant: getAttr(authnStatement, 'AuthnInstant'),
        sessionIndex: getAttr(authnStatement, 'SessionIndex'),
        sessionNotOnOrAfter: getAttr(authnStatement, 'SessionNotOnOrAfter'),
        authnContextClassRef,
        claims,
        certificates,
        signatureMethods,
        prettyXml,
        rawXml,
    };
}

/**
 * Extract signing certificate thumbprints from an Entra Federation Metadata XML document
 * so admins can verify whether the SAML response certificate matches Entra's published metadata.
 */
export async function extractFederationMetadataCerts(metadataXml) {
    const root = parseXml(metadataXml);
    const certNodes = findDescendants(root, 'X509Certificate');
    const certs = [];
    const seen = new Set();
    for (const node of certNodes) {
        const b64 = getText(node).replace(/\s+/g, '');
        if (!b64 || seen.has(b64)) continue;
        seen.add(b64);
        certs.push(await inspectX509Certificate(b64));
    }
    return {
        entityId: getAttr(root, 'entityID'),
        certificates: certs,
    };
}
