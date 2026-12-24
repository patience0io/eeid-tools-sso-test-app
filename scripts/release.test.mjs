import test from 'node:test';
import assert from 'node:assert/strict';
import { getRelease, prepareRelease } from './release.mjs';

const sha = 'a'.repeat(40);
const env = {
    GITHUB_SHA: sha, GITHUB_REPOSITORY: 'patience0io/eeid-tools-sso-test-app',
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GH_TOKEN: 'fixture',
};
const heading = '## [1.0.0] - 2026-01-01';
const changelog = ['# Changes', '## [Unreleased]', 'Later', heading, '### Added', 'Details', '## [0.9.0]', 'Earlier'].join('\r\n');
const release = getRelease('v1.0.0', '1.0.0', changelog);

test('release selects a single dated section with real notes', () => {
    assert.equal(release.body, '### Added\nDetails');
    assert.deepEqual(getRelease('1.0.0', '1.0.0', changelog), release);
    for (const input of ['1.0.1', 'vv1.0.0', '1.0.0\nextra', '']) {
        assert.throws(() => getRelease(input, '1.0.0', changelog));
    }
    for (const notes of [heading, '## [Unreleased]', changelog + '\n' + heading, changelog.replace('01-01', '02-31')]) {
        assert.throws(() => getRelease('1.0.0', '1.0.0', notes));
    }
});

function fixture({ run = {}, releases = [], refs = [], main = sha, ok = true } = {}) {
    const writes = [];
    const request = async (url, { method, body }) => {
        const path = new URL(url).pathname.split('/eeid-tools-sso-test-app/')[1];
        let data;
        if (method === 'POST') {
            assert.equal(path, 'releases');
            writes.push(JSON.parse(body));
        } else if (path === 'actions/workflows/ci.yml/runs') {
            data = { workflow_runs: [{ head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', ...run }] };
        } else if (path === 'git/matching-refs/tags/v1.0.0') data = refs;
        else if (path === 'git/ref/heads/main') data = { object: { sha: main } };
        else if (path === 'releases') data = releases;
        else assert.fail('Unexpected path ' + path);
        return { ok, status: ok ? 200 : 403, json: () => data };
    };
    return { request, writes };
}

test('validation is read-only and approval creates only a draft pinned to the CI SHA', async () => {
    const { request, writes } = fixture({ refs: [{ ref: 'refs/tags/v1.0.01' }] });
    await prepareRelease(env, release, false, request);
    assert.deepEqual(writes, []);
    await prepareRelease(env, release, true, request);
    assert.deepEqual(writes, [{ ...release, draft: true, target_commitish: sha }]);
});

test('reject incorrect dispatch, stale or failed CI, duplicate releases and API errors before any writes', async () => {
    for (const changes of [
        { GITHUB_REF: 'refs/heads/other' }, { GITHUB_REPOSITORY: 'another/repo' }, { GITHUB_EVENT_NAME: 'push' },
    ]) {
        const { request, writes } = fixture();
        await assert.rejects(prepareRelease({ ...env, ...changes }, release, true, request), /manual dispatch/);
        assert.deepEqual(writes, []);
    }
    for (const changes of [
        { run: { head_sha: 'wrong' } }, { run: { conclusion: 'failure' } }, { run: { event: 'pull_request' } },
        { main: 'moved' }, { refs: [{ ref: 'refs/tags/v1.0.0' }] }, { ok: false },
        { releases: [{ tag_name: 'v1.0.0', draft: true }] }, { releases: [{ tag_name: 'v1.0.0' }] },
    ]) {
        const { request, writes } = fixture(changes);
        await assert.rejects(prepareRelease(env, release, true, request));
        assert.deepEqual(writes, []);
    }
});
