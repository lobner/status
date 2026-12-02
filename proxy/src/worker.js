// Read-only proxy from https://lobner.dk/status-api/* to the GitHub REST API.
//
// The Upptime status page calls the GitHub API from the browser of the visitor.
// Without a token, GitHub allows 60 calls per hour for each IP address. Visitors
// behind shared IP addresses (for example Cloudflare WARP) find that limit used
// up, and the page sends them to /status/rate-limit-exceeded. This Worker sends
// the calls with its own read-only token and caches good answers for a short time.

const PREFIX = '/status-api';
const UPSTREAM = 'https://api.github.com';
const ALLOWED_PATH = /^\/repos\/lobner\/status(\/|$)/;
const CACHE_SECONDS = 60;

export async function handle(request, env, { fetch, cache }) {
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
  }

  const url = new URL(request.url);
  const path = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : '';
  if (!ALLOWED_PATH.test(path)) {
    return new Response('Not found', { status: 404 });
  }

  if (!env.GITHUB_TOKEN) {
    return new Response('GITHUB_TOKEN is not set', { status: 500 });
  }

  // The cache key has no headers, so all visitors share one cached answer.
  const cacheKey = new Request(url.toString());
  const cached = await cache.match(cacheKey);
  if (cached) {
    // Cloudflare can give the cached copy the Browser Cache TTL of the zone
    // (4 hours by default). Set the short max-age again on a new Response,
    // because the headers of a cached Response cannot change.
    const response = new Response(cached.body, cached);
    response.headers.set('cache-control', `public, max-age=${CACHE_SECONDS}`);
    return response;
  }

  const upstream = await fetch(
    new Request(UPSTREAM + path + url.search, {
      headers: {
        accept: request.headers.get('accept') || 'application/vnd.github+json',
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'user-agent': 'lobner-status-proxy',
      },
    }),
  );

  const response = new Response(upstream.body, upstream);
  if (response.ok) {
    response.headers.set('cache-control', `public, max-age=${CACHE_SECONDS}`);
    await cache.put(cacheKey, response.clone());
  }
  return response;
}

export default {
  fetch(request, env) {
    // Workers fail with "Illegal invocation" when fetch is called as a method
    // of another object, so it is wrapped in an arrow function.
    return handle(request, env, { fetch: (r) => fetch(r), cache: caches.default });
  },
};
