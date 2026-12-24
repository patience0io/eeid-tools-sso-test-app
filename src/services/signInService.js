/**
 * Builds and sends sign-in requests. Used by the Home page, magic links, and the Custom Sign-in Builder.
 */
import { getOriginUrls, resolveDefaultSamlEntityId } from '../config/testAppConfig.js';
import { buildOidcAuthRequest } from './oidcService.js';
import { buildSamlAuthnRequest } from './samlService.js';
import { savePendingTransaction } from './storageService.js';

export function resolveOidcRedirectUri(config) {
    const urls = getOriginUrls();
    return config.responseMode === 'form_post'
        ? urls.oidcFormPostUri
        : (config.redirectUri || urls.oidcRedirectUri);
}

/** Returns the request, and the transaction to check the response against. Sends and stores nothing. */
export async function prepareSignIn(protocol, config) {
    if (protocol === 'OIDC') {
        const redirectUri = resolveOidcRedirectUri(config);
        const req = await buildOidcAuthRequest({ ...config, redirectUri });
        return {
            protocol,
            req,
            tx: {
                protocol,
                label: config.name || `OIDC (${config.clientType === 'confidential' ? 'Confidential' : 'PKCE'})`,
                clientId: config.clientId,
                clientType: config.clientType || 'public',
                redirectUri,
                responseMode: config.responseMode || 'fragment',
                scope: config.scope || 'openid profile email',
                tokenEndpoint: config.tokenEndpoint,
                jwksUri: config.jwksUri,
                endSessionEndpoint: config.endSessionEndpoint,
                userinfoEndpoint: config.userinfoEndpoint,
                issuer: config.issuer || '',
                state: req.state,
                nonce: req.nonce,
                codeVerifier: req.codeVerifier,
                requestUrl: req.url,
                requestParams: req.params,
                startedAt: new Date().toISOString(),
            },
        };
    }

    const entityId = resolveDefaultSamlEntityId(config);
    const acsUrl = getOriginUrls().samlAcsUrl;
    const req = await buildSamlAuthnRequest({
        entityId,
        acsUrl,
        loginUrl: config.samlLoginUrl,
        binding: config.samlBinding || 'redirect',
        nameIdFormat: config.samlNameIdFormat || '',
        forceAuthn: Boolean(config.samlForceAuthn),
        isPassive: Boolean(config.samlIsPassive),
        authnContextClassRef: config.samlAuthnContext || '',
        relayState: config.samlRelayState || '',
    });
    return {
        protocol: 'SAML',
        req,
        tx: {
            protocol: 'SAML',
            label: config.name || 'SAML 2.0 (SP-Initiated)',
            id: req.id,
            entityId,
            acsUrl,
            samlLoginUrl: config.samlLoginUrl,
            samlLogoutUrl: config.samlLogoutUrl || config.samlLoginUrl,
            samlMetadataUrl: config.samlMetadataUrl || '',
            binding: req.binding,
            relayState: req.relayState,
            requestXml: req.xml,
            startedAt: new Date().toISOString(),
        },
    };
}

function submitPostForm(actionUrl, fields) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = actionUrl;
    form.style.display = 'none';
    for (const [name, value] of Object.entries(fields)) {
        if (value === undefined || value === null || value === '') continue;
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = String(value);
        form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
}

/** Leaves the page with a sign-in or logout request. */
export function sendSamlRequest(req) {
    if (req.binding === 'post') {
        submitPostForm(req.destination, { SAMLRequest: req.samlRequest, RelayState: req.relayState });
    } else {
        window.location.assign(req.redirectUrl);
    }
}

export function sendSignIn({ protocol, req, tx }) {
    savePendingTransaction(tx);
    if (protocol === 'OIDC') window.location.assign(req.url);
    else sendSamlRequest(req);
}
