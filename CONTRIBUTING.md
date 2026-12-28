# Contributing

Thanks for your interest in SSO Test App for Entra External ID. Bug reports, corrections, and focused pull requests are welcome.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and set up a disposable tenant with [docs/LAB.md](docs/LAB.md).
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Ground rules

- **Tokens stay in the browser.** The API routes store nothing and log no tokens, codes, or secrets.
- **Client secrets stay in memory.** Never write one to browser storage, a saved profile, or an export.
- **Say what was checked.** A result the app did not verify, such as a SAML signature, must be labeled that way.
- **All three runtimes behave the same.** Request handling belongs in `api/src/lib/`, which the Vite dev server, `server/standalone.js`, and Azure Functions share.
- **Scripts preview first.** A script that changes a tenant shows what it would do and writes only with `-Apply`. It must work in Windows PowerShell 5.1 and PowerShell 7.
- **The security headers stay strict.** No inline scripts and no new hosts in the Content Security Policy without a reason in the pull request.
- **No real tenants.** Use `contoso` names, `.example` addresses, and the placeholder IDs already in the tests. CI checks for keys, tokens, personal paths, and unknown addresses, tenants, and IDs:

  ```powershell
  .\.github\scripts\Test-PublicContent.ps1 -Path .
  ```

## Test your change

You need Node.js 22.13 or later for the linter (the app itself runs on 22.12), and Pester for the PowerShell tests.

```powershell
npm ci
npm --prefix ./api ci
npm run lint
npm test
Invoke-Pester ./scripts/Registration.Tests.ps1
Invoke-Pester ./scripts/Deployment.Tests.ps1
Invoke-Pester ./scripts/LocalSetup.Tests.ps1
Invoke-Pester ./scripts/Cleanup.Tests.ps1
npm run build
```

`npm test` covers OIDC/SAML parsing, claim summaries, validation rules, stateless handoff escaping, SSRF blocking, and production CSP checks. `Registration.Tests.ps1` runs the Entra registration scripts against a fake Microsoft Graph, and `Deployment.Tests.ps1`, `LocalSetup.Tests.ps1` and `Cleanup.Tests.ps1` run the setup and cleanup scripts against fake commands, all in Pester 3.4 (built into Windows) or later. On pushes to `main` and pull requests targeting `main`, CI runs these checks, compiles the Bicep template, tests the Docker image, and scans for secrets and real tenant details.

The tests don't contact a tenant. If you change sign-in, sign-out, or registration, also try it in a lab tenant and say so in the pull request.

## License

Contributions are accepted under the same license as the project, the [Microsoft Public License](LICENSE). By opening a pull request, you confirm that you wrote the change or otherwise have the right to submit it under that license.
