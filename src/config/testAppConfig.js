/* global __TESTAPP_ENV__ */

const rawEnv = typeof __TESTAPP_ENV__ !== 'undefined' ? __TESTAPP_ENV__ : {};

export const defaultSettings = {
    tenantType: (rawEnv.VITE_DEFAULT_TENANT_TYPE || '').trim().toLowerCase() === 'workforce' ? 'workforce' : 'ciam',
    tenantName: (rawEnv.VITE_DEFAULT_TENANT_NAME || '').trim(),
    tenantId: (rawEnv.VITE_DEFAULT_TENANT_ID || '').trim(),
    customDomain: (rawEnv.VITE_DEFAULT_CUSTOM_DOMAIN || '').trim(),
    oidcClientId: (rawEnv.VITE_DEFAULT_OIDC_CLIENT_ID || '').trim(),
    samlEntityId: (rawEnv.VITE_DEFAULT_SAML_ENTITY_ID || '').trim(),
};

export function resolveDefaultSamlEntityId({
    samlEntityId = '',
    tenantName = '',
    tenantId = '',
    customDomain = '',
} = {}) {
    const explicit = String(samlEntityId || '').trim();
    if (explicit) return explicit;
    if (defaultSettings.samlEntityId) return defaultSettings.samlEntityId;
    const sub = String(tenantName || '').trim().replace(/\.onmicrosoft\.com$/i, '').replace(/\.ciamlogin\.com$/i, '');
    if (sub) return `https://${sub}.onmicrosoft.com/eeid-sso-test-app`;
    const custom = String(customDomain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (custom) return `https://${custom}/eeid-sso-test-app`;
    const tid = String(tenantId || '').trim();
    if (tid) return `api://${tid}/eeid-sso-test-app`;
    return 'https://<tenant>.onmicrosoft.com/eeid-sso-test-app';
}

export function getOriginUrls(
    origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000',
    tenantConfig = defaultSettings,
) {
    const clean = origin.replace(/\/+$/, '');
    return {
        origin: clean,
        oidcRedirectUri: `${clean}/`,
        oidcFormPostUri: `${clean}/api/sso`,
        samlAcsUrl: `${clean}/api/sso`,
        samlSloUrl: `${clean}/api/slo`,
        defaultSamlEntityId: resolveDefaultSamlEntityId(tenantConfig),
    };
}
