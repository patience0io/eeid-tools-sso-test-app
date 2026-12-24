# Optional Company Branding

Drop your Microsoft Entra External ID branding files into this folder to automatically theme the SSO Test App at build/dev time:

- `styling.json` — Entra custom CSS / Fluent design tokens (`lightTheme`, `darkTheme`, or a 16-step `themeColorRamp`)
- `brand.txt` — Optional `organization`, `help_page`, `privacy_page`, `terms_page`
- `banner-logo-light.{svg,png,webp}` / `banner-logo-dark.{svg,png,webp}`
- `square-logo.{svg,png,webp}`

When this folder contains only this README, the app uses Microsoft's official Fluent 2 web light and dark themes automatically.
