// Run from the repository root in the manual Release workflow. No npm install needed.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'patience0io/eeid-tools-sso-test-app';

export function getRelease(requested, version, changelog) {
    const number = '(?:0|[1-9][0-9]*)';
    if (!new RegExp('^' + number + '\\.' + number + '\\.' + number + '$').test(version)
        || (requested !== version && requested !== 'v' + version)) {
        throw new Error('Request the stable major.minor.patch version in package.json.');
    }
    const headings = changelog.replaceAll('\r\n', '\n').split(/^## /m).slice(1);
    const matches = headings.filter(section => section.startsWith('[' + version + ']'));
    const [heading, ...lines] = matches[0]?.split('\n') ?? [];
    const date = heading?.match(/^\[[\d.]+\] - (\d{4}-\d{2}-\d{2})$/)?.[1];
    const body = lines.join('\n').trim();
    if (matches.length !== 1 || !body || !date || !Number.isFinite(Date.parse(date))
        || new Date(date).toISOString().slice(0, 10) !== date) {
        throw new Error('Expected one dated CHANGELOG.md section with notes for ' + version);
    }
    return { tag_name: 'v' + version, name: 'SSO Test App for Entra External ID ' + version, body };
}

export async function prepareRelease(env, release, draft, request = fetch) {
    const { GITHUB_SHA: sha, GH_TOKEN: token } = env;
    if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main'
        || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !/^[0-9a-f]{40}$/.test(sha) || !token) {
        throw new Error('Use manual dispatch on public main.');
    }
    async function api(path, payload) {
        const response = await request('https://api.github.com/repos/' + repository + path, {
            method: payload ? 'POST' : 'GET',
            redirect: 'error',
            headers: {
                Authorization: 'Bearer ' + token,
                Accept: 'application/vnd.github+json',
                'Content-Type': 'application/json',
            },
            body: payload && JSON.stringify(payload),
        });
        if (!response.ok) throw new Error('GitHub returned ' + response.status + ' for ' + path);
        return response.json();
    }

    const runs = await api('/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=' + sha);
    const run = runs.workflow_runs[0];
    if (run?.head_sha !== sha || run.head_branch !== 'main' || run.event !== 'push'
        || run.status !== 'completed' || run.conclusion !== 'success') {
        throw new Error('Wait for successful push CI on the selected main commit.');
    }

    const tag = release.tag_name;
    // The write-enabled job repeats this check because read-only tokens may not see drafts.
    for (let page = 1; ; page++) {
        const releases = await api('/releases?per_page=100&page=' + page);
        if (releases.some(item => item.tag_name === tag)) throw new Error('Release or draft exists for ' + tag);
        if (releases.length < 100) break;
    }
    const refs = await api('/git/matching-refs/tags/' + tag);
    if (refs.some(item => item.ref === 'refs/tags/' + tag)) throw new Error('Tag exists for ' + tag);
    const main = await api('/git/ref/heads/main');
    if (main.object.sha !== sha) throw new Error('Public main moved. Dispatch again after CI.');

    if (draft) {
        return api('/releases', { ...release, target_commitish: sha, draft: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
    const release = getRelease(process.env.REQUESTED_VERSION, version, readFileSync('CHANGELOG.md', 'utf8'));
    const result = await prepareRelease(process.env, release, process.argv[2] === '--draft');
    console.log(result ? result.html_url : 'Validated ' + release.tag_name + ' at ' + process.env.GITHUB_SHA);
}
