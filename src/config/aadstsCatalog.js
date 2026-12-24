/**
 * Microsoft Entra ID & Entra External ID (CIAM) AADSTS error code catalog.
 * Surfaces plain-language diagnostics and concrete remediation steps directly inside the Test App.
 */

const AADSTS_CATALOG = {
    AADSTS50011: {
        title: 'Reply URL / Redirect URI mismatch',
        summary: 'The redirect_uri or SAML AssertionConsumerServiceURL sent in the request does not match any URL configured on the app registration in Entra.',
        fix: 'Copy the exact Redirect URI (OIDC) or Reply URL /api/sso (SAML) from the Setup Guide and add it to the app registration in Entra (matching scheme, host, port, and trailing slash).',
    },
    AADSTS500113: {
        title: 'No reply address is registered for the application',
        summary: 'The Entra application has no Redirect URI / Reply URL configured for the requested platform.',
        fix: 'Add a Single-page application (PKCE), Web (confidential), or SAML Reply URL (/api/sso) in Entra.',
    },
    AADSTS50105: {
        title: 'User is not assigned to a role for the application',
        summary: 'Assignment required is enabled on the Enterprise Application, and this test user (or their group) is not assigned.',
        fix: 'Assign the test user/group under Enterprise Applications -> Users and groups, or disable "Assignment required" for open customer self-service apps.',
    },
    AADSTS50020: {
        title: 'User account from identity provider does not exist in tenant',
        summary: 'The account is not recognized in this external tenant or the wrong authority/user flow was targeted.',
        fix: 'Verify you are targeting https://<tenant>.ciamlogin.com/<tenant-id> (not login.microsoftonline.com for external customers) and that the app is linked to an active customer sign-up/sign-in user flow.',
    },
    AADSTS500207: {
        title: 'Account type cannot be used with this application',
        summary: 'The sign-in audience or external user flow does not match the account being used.',
        fix: 'Confirm the app registration is single-tenant (AzureADMyOrg) inside the external tenant and linked to a customer user flow.',
    },
    AADSTS50076: {
        title: 'Multi-factor authentication (MFA) is required',
        summary: 'Conditional Access requires MFA for this user/app, and interactive authentication is needed (often occurs with prompt=none).',
        fix: 'Retry without prompt=none, or verify the customer has a supported MFA method enrolled (SMS, TOTP, Passkey, or Email OTP when not already first factor).',
    },
    AADSTS50079: {
        title: 'User must enroll in MFA',
        summary: 'Conditional Access requires MFA, but the test account has no second factor registered yet.',
        fix: 'Complete interactive MFA enrollment or check that an MFA method is enabled under Authentication methods -> Policies.',
    },
    AADSTS53003: {
        title: 'Access blocked by Conditional Access',
        summary: 'A Conditional Access policy blocked this sign-in.',
        fix: 'Inspect Sign-in logs -> Conditional Access in Entra admin center (or Policy review in EEID Tools) using the Correlation ID below.',
    },
    AADSTS65001: {
        title: 'User or administrator has not consented to requested scopes',
        summary: 'One or more OAuth scopes requested by the test app have not been granted consent.',
        fix: 'Grant admin consent for the requested scopes on the app registration (or run Register-TestAppOidc.ps1 -GrantConsent -Apply), or reduce requested scopes to openid profile email.',
    },
    AADSTS650052: {
        title: 'App needs access to a service principal not provisioned in tenant',
        summary: 'The requested API resource has no service principal in the external tenant.',
        fix: 'Provision the target API service principal in the tenant or remove the extra scope.',
    },
    AADSTS700016: {
        title: 'Application (Client ID) not found in directory',
        summary: 'No application with this client_id or SAML Identifier (Entity ID) exists in the targeted tenant.',
        fix: 'Double-check the Client ID / Entity ID and Tenant ID, or run the setup script to register the app in this tenant.',
    },
    AADSTS7000215: {
        title: 'Invalid client secret provided',
        summary: 'Ensure you pasted the client secret VALUE (not the Secret ID GUID) from Certificates & secrets.',
        fix: 'Copy the secret Value (shown only once at creation time) into the Confidential Client secret field.',
    },
    AADSTS7000218: {
        title: 'Request body must contain client_assertion or client_secret',
        summary: 'The app is registered as a Web (confidential) client in Entra, so the token endpoint requires a client_secret.',
        fix: 'Either switch Client Type to Confidential (Web + Client Secret) in the Custom Sign-in Builder, or add the redirect URI under the Single-page application (SPA) platform in Entra.',
    },
    AADSTS700054: {
        title: 'response_type id_token is not enabled for the application',
        summary: 'Implicit grant is disabled (which is recommended).',
        fix: 'Use Authorization Code + PKCE (response_type=code), which does not require enabling implicit grant.',
    },
    AADSTS750054: {
        title: 'SAMLRequest or SAMLResponse must be present as query string parameters',
        summary: 'The SAML Login URL was visited without a valid SAMLRequest, or the Enterprise App is not configured for SAML SSO.',
        fix: 'Confirm the Entra Enterprise Application has Single Sign-On mode set to SAML and use SP-Initiated SAML from this app.',
    },
    AADSTS75011: {
        title: 'Authentication method by which user authenticated does not match RequestedAuthnContext',
        summary: 'The SAML AuthnRequest asked for a specific AuthnContextClassRef (for example PasswordProtectedTransport) that does not match how the user actually signed in (e.g., Passkey/FIDO2 or Email OTP).',
        fix: 'Set RequestedAuthnContext to "(None — let Entra decide)" under Tools, Custom Sign-in Builder. Entra recommends omitting RequestedAuthnContext unless strictly required.',
    },
    AADSTS9002325: {
        title: 'Proof Key for Code Exchange (PKCE) is required for cross-origin authorization code redemption',
        summary: 'Entra requires PKCE S256 for SPA browser token redemptions.',
        fix: 'Keep PKCE enabled (the default in this test app).',
    },
    AADSTS9002326: {
        title: 'Cross-origin token redemption is permitted only for the Single-Page Application client-type',
        summary: 'The redirect URI is registered under Web instead of Single-page application (SPA) in Entra.',
        fix: 'Either switch Client Type in the Custom Sign-in Builder to Confidential (Web + Client Secret) so the token exchange uses /api/oidc/token, or move the Redirect URI to the SPA platform in Entra.',
    },
    AADSTS9002327: {
        title: 'Tokens issued for the Single-Page Application client-type may only be redeemed via cross-origin requests',
        summary: 'A server-side (/api/oidc/token) exchange was attempted for an SPA redirect URI.',
        fix: 'Switch Client Type in the Custom Sign-in Builder to Public (SPA + PKCE) so the browser redeems the code directly.',
    },
    AADSTS901002: {
        title: 'Invalid request parameter in Entra External ID user flow',
        summary: 'A query parameter (such as prompt, domain_hint, or scope) is unsupported or malformed for this CIAM user flow.',
        fix: 'Use Inspect request in the Custom Sign-in Builder to see the authorize URL, and test with minimal parameters (openid profile email).',
    },
};

export function extractAadstsInfo(text = '') {
    if (!text) return null;
    const match = /\b(AADSTS\d{5,6})\b/i.exec(String(text));
    if (!match) return null;
    const code = match[1].toUpperCase();
    const traceMatch = /Trace ID:\s*([0-9a-f-]{36})/i.exec(text);
    const corrMatch = /Correlation ID:\s*([0-9a-f-]{36})/i.exec(text);
    const tsMatch = /Timestamp:\s*([^\r\n]+)/i.exec(text);
    const entry = AADSTS_CATALOG[code];
    return {
        code,
        title: entry?.title || `Microsoft Entra error ${code}`,
        summary: entry?.summary || 'Entra returned an error during authentication. Review the full error description and Entra Sign-in logs.',
        fix: entry?.fix || `Look up ${code} in Microsoft Entra documentation and search Sign-in logs with the Correlation ID.`,
        traceId: traceMatch?.[1] || '',
        correlationId: corrMatch?.[1] || '',
        timestamp: tsMatch?.[1]?.trim() || '',
    };
}
