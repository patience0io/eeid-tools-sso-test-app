# Releases and upgrades

Releases of SSO Test App for Entra External ID contain **source code**. GitHub provides ZIP and tar.gz downloads for each published tag. Build the app with your own settings. There is no prebuilt image, signed installer or hosted service in a release.

## Get a version

Choose a published version in [Releases](https://github.com/patience0io/eeid-tools-sso-test-app/releases). Review its changes and open the linked tag to see the public commit. Download and extract the source, or check out that tag in a clean clone. Replace the example tag with the version you selected.

```sh
git clone https://github.com/patience0io/eeid-tools-sso-test-app.git
cd eeid-tools-sso-test-app
git switch --detach v1.0.0
git rev-parse HEAD
```

Compare the full commit ID with the one on GitHub and check the successful CI run for that commit. Keep the license and notices with the source.

## Upgrade your installation

1. Read the [changelog](../CHANGELOG.md) for changes since your installed version. Keep a copy of your existing configuration and record the current version for rollback.
2. Start in a fresh source directory. Compare the example environment files with your settings before carrying over any local values. Reapply your branding if needed. Never commit tenant settings, keys or registration history.
3. Follow the [local lab guide](LAB.md) for local HTTPS, or rebuild and redeploy using the [cloud and Docker guide](CLOUD.md). Keep the registered URLs consistent with your deployment. Review the preview before applying registration changes.
4. Test sign-in and sign-out with a synthetic user before switching others over. If needed, redeploy the previous version with its matching settings.

## How maintainers release

Patience0 promotes reviewed source snapshots from private development. The initial snapshot starts public history. Subsequent snapshots pass through pull requests on this repository. We rebase promotion PRs to preserve their source and version trailers. We squash accepted contributions and carry them back into development.

Merging a snapshot runs CI. Releasing a version is a separate decision.

1. Set the root `package.json` version to a stable `major.minor.patch` and keep the lockfile in sync. Move release notes from Unreleased into a single `## [1.0.0] - YYYY-MM-DD` heading with the actual version and date. Keep notes self-contained for readers on GitHub.
2. Wait for the CI **push** run on public `main` to succeed. Check the commit ID. Under **Actions → Release → Run workflow**, select `main` and enter the version with or without the leading `v`.
3. Review the selected commit and notes, then approve the `release` environment. The workflow checks the version, notes, CI, current branch tip and existing tags and releases again before requesting a draft for that exact commit. If main moved, review the new commit and start again.
4. Inspect the draft. Test the selected source in a clean checkout and confirm the tag target before publishing manually. Check the published tag and source downloads. Use a new version for subsequent fixes.
