/**
 * Cryptographic inspection utilities (100% in-browser / Node Web Crypto):
 * - UTF-8 safe JWT decoding
 * - JWT signature verification via `jose` (JWKS URL, raw JWKS JSON, JWK, or PEM public key)
 * - Pure-JS ASN.1/DER X.509 certificate parser for SAML signing certificates (Subject, Issuer,
 *   Serial, Validity, expiry warning, SHA-1 & SHA-256 thumbprints)
 */
import { compactVerify, createLocalJWKSet, importJWK, importSPKI } from 'jose';

function base64UrlToBytes(b64url) {
    let base64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad === 2) base64 += '==';
    else if (pad === 3) base64 += '=';
    else if (pad !== 0) throw new Error('Invalid base64url encoding.');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

export function base64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

export function bytesToBase64(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

export function decodeJwt(token) {
    const trimmed = String(token || '').trim();
    const parts = trimmed.split('.');
    if (parts.length !== 3) {
        if (parts.length === 5) {
            return {
                isJwe: true,
                raw: trimmed,
                parts,
                header: JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0]))),
                payload: null,
                signature: '',
                error: 'This token is an encrypted JWE (5 segments). Encrypted payloads cannot be decoded without the private decryption key.',
            };
        }
        throw new Error(`Invalid JWT format (expected 3 dot-separated segments, found ${parts.length}).`);
    }
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(base64UrlToBytes(parts[0])));
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(parts[1])));
    return {
        isJwe: false,
        raw: trimmed,
        parts,
        header,
        payload,
        signature: parts[2],
        claims: Object.entries(payload).map(([type, value]) => ({ type, value })),
    };
}

export async function verifyJwtSignature(token, { jwksUri = '', manualKey = '' } = {}, fetchImpl = fetch) {
    const decoded = decodeJwt(token);
    if (decoded.isJwe) {
        return { verified: false, status: 'warning', message: decoded.error };
    }
    const alg = decoded.header?.alg;
    if (!alg || alg.toLowerCase() === 'none') {
        return { verified: false, status: 'danger', message: 'Token uses unsigned algorithm "none".' };
    }

    // 1. Manual key input (PEM SPKI, single JWK, or JWKS JSON)
    if (manualKey && manualKey.trim()) {
        const trimmed = manualKey.trim();
        try {
            if (trimmed.startsWith('-----BEGIN')) {
                const key = await importSPKI(trimmed, alg);
                await compactVerify(decoded.raw, key);
                return { verified: true, status: 'success', message: `Signature verified with pasted PEM key (${alg}).`, alg };
            }
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed.keys)) {
                const jwks = createLocalJWKSet(parsed);
                await compactVerify(decoded.raw, jwks);
                return { verified: true, status: 'success', message: `Signature verified with pasted JWKS (${alg}, kid: ${decoded.header.kid || 'n/a'}).`, alg };
            }
            const key = await importJWK(parsed, alg);
            await compactVerify(decoded.raw, key);
            return { verified: true, status: 'success', message: `Signature verified with pasted JWK (${alg}).`, alg };
        } catch (error) {
            return { verified: false, status: 'danger', message: `Verification failed with pasted key: ${error.message}` };
        }
    }

    // 2. Fetch JWKS from provided URI or discover from `iss`
    let targetJwksUri = (jwksUri || '').trim();
    if (!targetJwksUri && decoded.payload?.iss) {
        const iss = String(decoded.payload.iss).replace(/\/+$/, '');
        if (iss.startsWith('https://')) {
            try {
                const discRes = await fetchImpl(`${iss}/.well-known/openid-configuration`, { headers: { Accept: 'application/json' } });
                if (discRes.ok) {
                    const disc = await discRes.json();
                    targetJwksUri = disc.jwks_uri || '';
                }
            } catch {
                // fallback below
            }
        }
    }

    if (!targetJwksUri) {
        return {
            verified: false,
            status: 'neutral',
            message: 'No JWKS URI available. Enter a JWKS URL or paste a JWK/PEM public key to verify the signature.',
        };
    }

    try {
        const parsedUrl = new URL(targetJwksUri);
        if (parsedUrl.protocol !== 'https:') {
            throw new Error('JWKS URI must use https://.');
        }
        const response = await fetchImpl(parsedUrl.href, { headers: { Accept: 'application/json' } });
        if (!response.ok) {
            throw new Error(`Failed to fetch JWKS (HTTP ${response.status}).`);
        }
        const jwksJson = await response.json();
        const jwks = createLocalJWKSet(jwksJson);
        await compactVerify(decoded.raw, jwks);
        return {
            verified: true,
            status: 'success',
            message: `Cryptographic signature valid (${alg}, kid: ${decoded.header.kid || 'n/a'}) via ${parsedUrl.hostname}.`,
            alg,
            kid: decoded.header.kid || '',
            jwksUri: parsedUrl.href,
        };
    } catch (error) {
        return {
            verified: false,
            status: 'danger',
            message: `JWKS signature verification failed: ${error.message}`,
            jwksUri: targetJwksUri,
        };
    }
}

// ---------- Pure-JS ASN.1 DER X.509 Certificate Parser ----------

const OID_NAMES = {
    '2.5.4.3': 'CN',
    '2.5.4.6': 'C',
    '2.5.4.7': 'L',
    '2.5.4.8': 'ST',
    '2.5.4.10': 'O',
    '2.5.4.11': 'OU',
    '1.2.840.113549.1.9.1': 'E',
    '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
    '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
    '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
    '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
    '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
    '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
};

// X.509 certificates nest about ten levels deep.
const MAX_DER_DEPTH = 32;

function readDerNode(bytes, offset, limit = bytes.length, depth = 1) {
    if (depth > MAX_DER_DEPTH) throw new Error('ASN.1 data is nested too deeply.');
    if (offset + 2 > limit) throw new Error('Unexpected end of ASN.1 data.');
    const tag = bytes[offset];
    let pos = offset + 1;
    let length = bytes[pos++];
    if (length & 0x80) {
        const count = length & 0x7f;
        if (count === 0 || count > 4) throw new Error('Unsupported ASN.1 length.');
        if (pos + count > limit) throw new Error('Unexpected end of ASN.1 data.');
        length = 0;
        for (let i = 0; i < count; i += 1) {
            // Multiply instead of shifting: a 32-bit shift turns large lengths negative.
            length = length * 256 + bytes[pos++];
        }
    }
    const end = pos + length;
    if (end > limit) throw new Error('Truncated ASN.1 element.');
    const constructed = (tag & 0x20) !== 0;
    const children = [];
    if (constructed) {
        let childOffset = pos;
        while (childOffset < end) {
            const child = readDerNode(bytes, childOffset, end, depth + 1);
            children.push(child);
            childOffset = child.end;
        }
    }
    return { tag, start: offset, valueStart: pos, end, value: bytes.subarray(pos, end), children };
}

function decodeOid(bytes) {
    if (!bytes.length) return '';
    const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
    let val = 0;
    for (let i = 1; i < bytes.length; i += 1) {
        val = (val << 7) | (bytes[i] & 0x7f);
        if ((bytes[i] & 0x80) === 0) {
            parts.push(val);
            val = 0;
        }
    }
    return parts.join('.');
}

function decodeAsn1String(node) {
    if (node.tag === 0x1e) {
        // BMPString (UTF-16BE)
        let str = '';
        for (let i = 0; i + 1 < node.value.length; i += 2) {
            str += String.fromCharCode((node.value[i] << 8) | node.value[i + 1]);
        }
        return str;
    }
    return new TextDecoder().decode(node.value);
}

function decodeAsn1Time(node) {
    const raw = new TextDecoder().decode(node.value);
    let year; let month; let day; let hour; let min; let sec;
    if (node.tag === 0x17) {
        // UTCTime: YYMMDDHHMMSSZ
        const yy = parseInt(raw.slice(0, 2), 10);
        year = yy >= 50 ? 1900 + yy : 2000 + yy;
        month = raw.slice(2, 4);
        day = raw.slice(4, 6);
        hour = raw.slice(6, 8);
        min = raw.slice(8, 10);
        sec = raw.slice(10, 12) || '00';
    } else if (node.tag === 0x18) {
        // GeneralizedTime: YYYYMMDDHHMMSSZ
        year = parseInt(raw.slice(0, 4), 10);
        month = raw.slice(4, 6);
        day = raw.slice(6, 8);
        hour = raw.slice(8, 10);
        min = raw.slice(10, 12);
        sec = raw.slice(12, 14) || '00';
    } else {
        return null;
    }
    const iso = `${year}-${month}-${day}T${hour}:${min}:${sec}Z`;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
}

function decodeDistinguishedName(nameNode) {
    const parts = [];
    for (const rdn of nameNode.children) {
        for (const attr of rdn.children) {
            if (attr.children.length >= 2) {
                const oid = decodeOid(attr.children[0].value);
                const key = OID_NAMES[oid] || oid;
                const val = decodeAsn1String(attr.children[1]);
                parts.push(`${key}=${val}`);
            }
        }
    }
    return parts.join(', ');
}

function toHex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function inspectX509Certificate(base64OrPem, nowMs = Date.now()) {
    const stripped = String(base64OrPem || '')
        .replace(/-----BEGIN CERTIFICATE-----/g, '')
        .replace(/-----END CERTIFICATE-----/g, '')
        .replace(/\s+/g, '');
    if (!stripped) throw new Error('Empty X.509 certificate.');

    const der = base64ToBytes(stripped);
    const [sha1Buf, sha256Buf] = await Promise.all([
        crypto.subtle.digest('SHA-1', der),
        crypto.subtle.digest('SHA-256', der),
    ]);
    const sha1 = toHex(new Uint8Array(sha1Buf));
    const sha256 = toHex(new Uint8Array(sha256Buf));

    const cert = readDerNode(der, 0);
    const tbs = cert.children[0];
    let idx = 0;
    let version = 1;
    if (tbs.children[0]?.tag === 0xa0) {
        version = (tbs.children[0].children[0]?.value?.[0] ?? 0) + 1;
        idx = 1;
    }
    const serialHex = toHex(tbs.children[idx++].value);
    const sigAlgNode = tbs.children[idx++];
    const sigAlgOid = sigAlgNode.children[0] ? decodeOid(sigAlgNode.children[0].value) : '';
    const signatureAlgorithm = OID_NAMES[sigAlgOid] || sigAlgOid;
    const issuer = decodeDistinguishedName(tbs.children[idx++]);
    const validityNode = tbs.children[idx++];
    const notBefore = decodeAsn1Time(validityNode.children[0]);
    const notAfter = decodeAsn1Time(validityNode.children[1]);
    const subject = decodeDistinguishedName(tbs.children[idx]);

    const daysRemaining = notAfter ? Math.floor((notAfter.getTime() - nowMs) / (1000 * 60 * 60 * 24)) : null;
    const isExpired = notAfter ? nowMs > notAfter.getTime() : false;
    const isNotYetValid = notBefore ? nowMs < notBefore.getTime() : false;
    const isExpiringSoon = !isExpired && daysRemaining !== null && daysRemaining <= 30;

    return {
        version,
        serialNumber: serialHex,
        signatureAlgorithm,
        issuer,
        subject,
        notBefore: notBefore?.toISOString() || '',
        notAfter: notAfter?.toISOString() || '',
        daysRemaining,
        isExpired,
        isNotYetValid,
        isExpiringSoon,
        thumbprintSha1: sha1,
        thumbprintSha256: sha256,
        pem: `-----BEGIN CERTIFICATE-----\n${stripped.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`,
    };
}
