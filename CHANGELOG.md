# Changelog

Notable changes to SSO Test App for Entra External ID.

## [Unreleased]

## [1.0.0] - 2026-12-28

The first public version.

### The app

- OIDC sign-in as a public client (PKCE) or a confidential client, with `fragment`, `query`, and `form_post` responses.
- SAML 2.0 sign-in started by the app or by Entra, and Single Logout. SAML signatures are not verified, and results say so.
- Sign-in Results with a plain-English summary, validation checks, ID token signature verification, and a redacted export.
- Offline Token Decoder, Custom Sign-in Builder, and Trace & Claim Diff.
- Branding from the same files as Entra's sign-in page, in light and dark mode.

### Running it

- Runs locally over HTTPS, in Docker, or on Azure Static Web Apps, with the same request handling in each.
- One script for your PC. It asks for your tenant and who may sign in (users, an existing security group or a new one), creates the certificate, registers the apps in Entra, gives access and starts the app.
- One script for the web. It asks the same questions, creates the Azure site, registers it in Entra, uploads the app and checks it.
- One script that removes the Azure site, the Entra apps and the security group again.
- Registration scripts that preview first, record the previous state, and require user assignment by default.
- The scripts support workforce tenants, but this hasn't been tested in a real one yet.
- Lab, cloud, architecture, and troubleshooting guides, and a Bicep template for Azure Static Web Apps.
