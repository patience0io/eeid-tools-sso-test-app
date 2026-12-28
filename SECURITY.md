# Security Policy

## Scope & Security Model

SSO Test App for Entra External ID is a diagnostic utility intended for identity administrators testing SAML 2.0 and OIDC/OAuth 2.0 configurations in lab, staging, or controlled environments.

- **No token persistence on the server**: `/api/sso` and `/api/slo` are completely stateless and pass received assertions/codes into the browser's `sessionStorage` via a one-time same-origin CSP-nonce HTML handoff. No token payloads are written to disk, databases, or logs.
- **No persisted client secrets**: Confidential OIDC client secrets stay strictly in ephemeral in-memory React state and are never written to `localStorage`, `sessionStorage`, or server logs.
- **Same-origin only on `/api/oidc/token`**: The proxy accepts only JSON requests and rejects any that the browser marks as cross-site.
- **SSRF protection on `/api/oidc/token`**: The confidential OIDC token exchange proxy rejects non-HTTPS URLs, loopback/private/link-local IP addresses, and hostnames outside the configured allowlist (`*.ciamlogin.com`, `login.microsoftonline.com`, and explicitly configured `ALLOWED_TOKEN_HOSTS`).
- **SAML signatures are not verified**: The app reads SAML responses and logout messages but does not check their XML signatures. Results are labeled "signature not verified". Never use them as proof of who signed in.
- **Use synthetic test accounts**: Never share unredacted token exports containing real customer data or active access tokens. Use the built-in **Redacted Export** option when attaching diagnostics to support tickets.

## Reporting a Vulnerability

Please [report security issues privately](https://github.com/patience0io/eeid-tools-sso-test-app/security/advisories/new) through GitHub Security Advisories rather than opening a public issue.

Fixes go into the latest release. Older versions are not patched, so update your copy to get them.
