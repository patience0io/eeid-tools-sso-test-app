# SSO Test App for Entra External ID

*Sign in as a test customer and see what Entra sends your app.*

Try a sign-in with OpenID Connect (OIDC) or SAML 2.0, then see who signed in, whether MFA was used, and which groups, roles and custom attributes came through. It works with Entra External ID and with regular Entra ID (workforce) tenants.

| Start a sign-in | See what came back |
| --- | --- |
| ![Home page with OIDC and SAML ready and a sign-in button for each protocol](docs/images/home.webp) | ![Sign-in results for Maya Chen showing MFA, three groups and a Gold loyalty tier](docs/images/sign-in-results.webp) |

The screenshots show a fictional customer and a simulated sign-in.

## Choose where to run it

| | Best for | Time |
| --- | --- | --- |
| **[On my PC](#run-it-on-my-pc)** | Trying it yourself. Start here if you aren't sure. | About 15 minutes |
| **[On the web](#deploy-it-to-the-web)** | Sharing one address with your team, or testing from a phone. Needs an Azure subscription. | About 20 minutes |

## Run it on my PC

These steps are for Windows. On a Mac or Linux, follow the [local guide](docs/LAB.md).

**You need:**

- [Node.js](https://nodejs.org) (the LTS version) and [Git for Windows](https://git-scm.com/downloads/win)
- An Entra tenant where you are a **Global Administrator**, or a **Privileged Role Administrator** and **Application Administrator**
- A test user in that tenant

### 1. Set it up

Open PowerShell and run:

```powershell
git clone https://github.com/patience0io/eeid-tools-sso-test-app.git
cd eeid-tools-sso-test-app
.\scripts\Start-TestAppLocally.ps1 -Apply
```

The script asks which tenant to test and who may sign in: users you name, an existing security group, or a new one. If you're not sure, name your test user. Press **Enter** to skip the question about a custom sign-in domain if you don't have one. It then shows its plan, and after you type `Y`:

1. **Windows asks about a certificate.** Choose **Yes**. It is only for `localhost`, and Entra needs it for SAML.
2. **You sign in to Entra** and type your tenant's domain to confirm, once for each of the two apps it creates.
3. **The app opens** at https://localhost:3000. Keep the PowerShell window open.

If PowerShell says that running scripts is disabled, run `Set-ExecutionPolicy -Scope Process RemoteSigned` in that window and try again. If something fails, fix it and run the same command again. It continues with what is missing.

### 2. Sign in

Select **Sign in with OIDC** or **Sign in with SAML 2.0**, and use your test user. Only the users or group you chose can sign in.

- **Start it again later:** run the same command. It has no more questions.
- **Let someone else in:** add `-TestUser "their-sign-in-name"` to the command. If you chose a group, you can add them to it in Entra instead.

**Testing customer sign-up?** Link both apps to a user flow. In the Entra admin center, go to **External Identities > User flows**, open your flow, and select **Applications > Add application**. An app can have only one user flow.

**Something didn't work?** See [Troubleshooting](docs/TROUBLESHOOTING.md).

## Deploy it to the web

These steps use **Azure Static Web Apps**. One script creates the site, registers it in Entra, uploads the app and checks that it works. HTTPS is included, and the script uses the free plan. Already run containers, or need a private network? [Use Docker instead](docs/CLOUD.md#option-2-docker-azure-container-apps-or-app-service).

**You need:**

- [Node.js](https://nodejs.org) (the LTS version), [Git for Windows](https://git-scm.com/downloads/win) and the [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli-windows)
- An Azure subscription where you can create resources
- The same Entra access and test user as [above](#run-it-on-my-pc). The Azure and Entra accounts can be different.

### 1. Deploy it

Open PowerShell and run:

```powershell
git clone https://github.com/patience0io/eeid-tools-sso-test-app.git
cd eeid-tools-sso-test-app
.\scripts\Deploy-TestAppToAzure.ps1 -Apply
```

The script signs you in to Azure, then asks which tenant to test and who may sign in. The other questions are optional, so press **Enter** to skip them. It then shows its plan and waits for you to type `DEPLOY`. Later it asks for your tenant's domain before each of the two Entra changes.

If PowerShell says that running scripts is disabled, use [the same fix](#1-set-it-up) as for the PC setup. If something fails, fix it and run the same command again. It remembers your settings and continues with what already exists.

### 2. Sign in

Open the address that the script printed and sign in with your test user. Your tenant is already filled in, for you and for everyone you share the address with. To let someone else in, run the command again with `-TestUser "their-sign-in-name"`.

**Already set it up on your PC?** The script adds the web address to the same two Entra apps. An app can have only one SAML sign-out address, so SAML sign-out then returns to the web copy.

To update the site later, or to choose the plan, name or region, see the [cloud guide](docs/CLOUD.md#the-quick-way-one-script).

## Remove it

One script removes the Azure site, the two Entra apps, and the security group if the setup created one. This only shows what it finds:

```powershell
.\scripts\Remove-TestApp.ps1
```

Add `-Apply` to delete it, after you type `DELETE`. If you only used your PC, also add `-SkipAzure`.

You can restore the Entra apps and group for 30 days. To delete them for good, which also frees the SAML ID, add `-Permanent`. To remove the certificate too, see [clean up](docs/LAB.md#7-clean-up-the-lab).

## Use it safely

- **Use test accounts**, not real customers.
- **Share only redacted exports.** A full export contains tokens and personal details.
- **Don't treat a SAML result as proof of identity.** The app doesn't verify SAML signatures yet, and the results say so.

Tokens are decoded in your browser, and the app's server doesn't store or log them. See [SECURITY.md](SECURITY.md).

## More guides

- [Local guide](docs/LAB.md): Mac and Linux, manual registration, more tests and cleanup
- [Cloud guide](docs/CLOUD.md): Azure, Docker, custom domains and IP restrictions
- [Features and settings](docs/REFERENCE.md): everything it can test, and every setting
- [Troubleshooting](docs/TROUBLESHOOTING.md): common errors and fixes
- [Branding](branding/README.md): make it match your Entra sign-in page
- [Architecture](docs/ARCHITECTURE.md): how it works and where data goes
- [Releases and upgrades](docs/releasing.md) and the [changelog](CHANGELOG.md)

<details>
<summary><strong>See how it works with our two other Entra External ID tools</strong></summary>

<!-- Shared with the READMEs of the other two tools. Change all three together. -->
These are independent open-source projects by Patience0, not affiliated with, sponsored by, or endorsed by Microsoft.

## Three tools for Entra External ID

Microsoft Entra External ID signs customers in to your apps. Running it is harder: some everyday jobs are missing from the admin center, and customers get no page of their own. These three tools fill those gaps. Use one, or all of them.

![Administrators run the tenant with Tools for Entra External ID. Customers manage their account in Account Portal. Developers and support check sign-in with SSO Test App.](docs/images/eeid-tools-family.svg)

Get them here: [Tools for Entra External ID](https://github.com/patience0io/eeid-tools) ("Tools" below), [Account Portal](https://github.com/patience0io/eeid-tools-account-portal) and [SSO Test App](https://github.com/patience0io/eeid-tools-sso-test-app).

| What External ID lacks today | What helps |
| --- | --- |
| [Passkeys only work](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey) for customers who have a password | **Tools** moves customers from emailed codes to a password. **Account Portal** can let them ask for it. |
| [No page to add or remove passkeys](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey). Microsoft tells you to build one | **Account Portal** is that page. |
| No profile page for customers. Microsoft offers [a tutorial](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-web-app-node-edit-profile-prepare-app) | **Account Portal** has an optional one. You choose the fields, read-only or editable. |
| No page where customers change their username or sign-in email | **Account Portal** has an optional one, with MFA and a code to the new address. |
| No dynamic groups | **Tools** keeps groups in step with attributes, once or on a schedule. |
| Custom attribute values don't show on a user in the admin center | **Tools** shows and edits them, for one customer or many. |
| [Bulk create](https://learn.microsoft.com/en-us/entra/identity/users/users-bulk-add) is made for employee accounts | **Tools** creates and updates customers from a CSV, with custom attributes. |
| MFA is easy to get wrong. The [second factors that work](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers) depend on how each customer signs in | **Tools** checks every app before you require MFA. **SSO Test App** shows if a sign-in used it. |
| [Backup and Recovery](https://learn.microsoft.com/en-us/entra/backup/overview) doesn't cover external tenants | **Tools** saves your settings, shows what changed and can put many of them back. |
| The built-in [user flow test](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-test-user-flows) doesn't support SAML apps | **SSO Test App** tests SAML and OIDC, and explains every claim. |

We last checked these in December 2026. Microsoft adds features often, so check its [feature list](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-supported-features-customers) too. The tools can't lift Microsoft's limits. For example, customers who sign in with Google still can't use passkeys. Moving customers to a password usually gives them a new account, so test it first.
<!-- End of the shared section. -->

</details>

## Support and license

Ask questions and report bugs in [Issues](https://github.com/patience0io/eeid-tools-sso-test-app/issues). Support is best effort. Report security problems privately, as described in [SECURITY.md](SECURITY.md). To help out, see [CONTRIBUTING.md](CONTRIBUTING.md).

Free and open source under the [Microsoft Public License (Ms-PL)](LICENSE), including for commercial use, and provided as-is without warranty. Copyright Patience0 LLC. This is an independent project, not affiliated with, sponsored by, or endorsed by Microsoft. See [NOTICE.md](NOTICE.md), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [TRADEMARKS.md](TRADEMARKS.md).
