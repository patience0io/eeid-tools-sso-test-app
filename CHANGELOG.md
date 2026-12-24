# Changelog

Notable changes to SSO Test App for Entra External ID.

## [Unreleased]

The first public version.

### The app

- OIDC sign-in as a public client (PKCE) or a confidential client, with `fragment`, `query`, and `form_post` responses.
- SAML 2.0 sign-in started by the app or by Entra, and Single Logout. SAML signatures are not verified, and results say so.
- Sign-in Results with a plain-English summary, validation checks, ID token signature verification, and a redacted export.
- Offline Token Decoder, Custom Sign-in Builder, and Trace & Claim Diff.
- Branding from the same files as Entra's sign-in page, in light and dark mode.

### Running it

- Runs locally over HTTPS, in Docker, or on Azure Static Web Apps, with the same request handling in each.
- Registration scripts that preview first, record the previous state, and require user assignment by default.
- Lab, cloud, architecture, and troubleshooting guides, and a Bicep template for Azure Static Web Apps.
