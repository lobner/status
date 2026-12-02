import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';

const env = { GITHUB_TOKEN: 'test-token' };
const ISSUES_URL =
  'https://lobner.dk/status-api/repos/lobner/status/issues?state=open&labels=status';

// GitHub is outside the test, so it is replaced by a recorder.
function fakeGitHub(status = 200, body = '[]') {
  const calls = [];
  const fetch = async (request) => {
    calls.push(request);
    return new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls };
}

function memoryCache() {
  const store = new Map();
  return {
    async match(request) {
      return store.get(request.url)?.clone();
    },
    async put(request, response) {
      store.set(request.url, response);
    },
  };
}

test('forwards an allowed GET to api.github.com without the /status-api prefix', async () => {
  const github = fakeGitHub(200, '[{"number":1}]');

  const response = await handle(new Request(ISSUES_URL), env, {
    fetch: github.fetch,
    cache: memoryCache(),
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), '[{"number":1}]');
  assert.equal(github.calls.length, 1);
  assert.equal(
    github.calls[0].url,
    'https://api.github.com/repos/lobner/status/issues?state=open&labels=status',
  );
});

test('sends the worker token and a User-Agent to GitHub', async () => {
  const github = fakeGitHub();

  await handle(new Request(ISSUES_URL), env, { fetch: github.fetch, cache: memoryCache() });

  assert.equal(github.calls[0].headers.get('authorization'), 'Bearer test-token');
  assert.equal(github.calls[0].headers.get('user-agent'), 'lobner-status-proxy');
});

test('replaces the Authorization header of the visitor with the worker token', async () => {
  const github = fakeGitHub();
  const request = new Request(ISSUES_URL, { headers: { authorization: 'token visitor-token' } });

  await handle(request, env, { fetch: github.fetch, cache: memoryCache() });

  assert.equal(github.calls[0].headers.get('authorization'), 'Bearer test-token');
});

test('rejects methods other than GET', async () => {
  const github = fakeGitHub();

  const response = await handle(new Request(ISSUES_URL, { method: 'POST', body: '{}' }), env, {
    fetch: github.fetch,
    cache: memoryCache(),
  });

  assert.equal(response.status, 405);
  assert.equal(github.calls.length, 0);
});

test('rejects paths outside the lobner/status repository', async () => {
  const github = fakeGitHub();
  const paths = [
    '/status-api',
    '/status-api/user',
    '/status-api/graphql',
    '/status-api/repos/other/repo/issues',
    '/status-api/repos/lobner/statusx/issues',
    '/status-api/repos/lobner/status/../../other/repo',
    '/status-apix/repos/lobner/status/issues',
  ];

  for (const path of paths) {
    const response = await handle(new Request(`https://lobner.dk${path}`), env, {
      fetch: github.fetch,
      cache: memoryCache(),
    });
    assert.equal(response.status, 404, path);
  }
  assert.equal(github.calls.length, 0);
});

test('serves a repeated request from the cache', async () => {
  const github = fakeGitHub(200, '[]');
  const cache = memoryCache();

  await handle(new Request(ISSUES_URL), env, { fetch: github.fetch, cache });
  const second = await handle(new Request(ISSUES_URL), env, { fetch: github.fetch, cache });

  assert.equal(second.status, 200);
  assert.equal(await second.text(), '[]');
  assert.equal(github.calls.length, 1);
});

test('limits browser caching of a cached answer to 60 seconds', async () => {
  // Cloudflare can give a cached answer the Browser Cache TTL of the zone
  // (4 hours by default) in place of the max-age that the Worker stored.
  const cache = {
    async match() {
      return new Response('[]', { headers: { 'cache-control': 'public, max-age=14400' } });
    },
    async put() {},
  };

  const response = await handle(new Request(ISSUES_URL), env, {
    fetch: fakeGitHub().fetch,
    cache,
  });

  assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(await response.text(), '[]');
});

test('does not cache error responses from GitHub', async () => {
  const github = fakeGitHub(403, '{"message":"API rate limit exceeded"}');
  const cache = memoryCache();

  await handle(new Request(ISSUES_URL), env, { fetch: github.fetch, cache });
  const second = await handle(new Request(ISSUES_URL), env, { fetch: github.fetch, cache });

  assert.equal(second.status, 403);
  assert.equal(github.calls.length, 2);
});

test('returns 500 and does not call GitHub when GITHUB_TOKEN is missing', async () => {
  const github = fakeGitHub();

  const response = await handle(new Request(ISSUES_URL), {}, {
    fetch: github.fetch,
    cache: memoryCache(),
  });

  assert.equal(response.status, 500);
  assert.equal(github.calls.length, 0);
});
