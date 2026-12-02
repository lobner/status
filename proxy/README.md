# Status API proxy

This Cloudflare Worker sends the GitHub API calls of the status page at
https://lobner.dk/status/. It adds a read-only GitHub token and caches good
answers for 60 seconds.

## Why the Worker exists

The status page asks the GitHub API for incidents from the browser of the
visitor. Without a token, GitHub allows 60 calls per hour for each IP address.
Visitors behind shared IP addresses, such as Cloudflare WARP, find that limit
used up. The page then sends them to `/status/rate-limit-exceeded`.

`.upptimerc.yml` sets `status-website.apiBaseUrl` to
`https://lobner.dk/status-api`. The page then calls this Worker, not
`api.github.com`.

## What the Worker allows

- It accepts only `GET` requests. Other methods get `405`.
- It accepts only paths under `/repos/lobner/status`. Other paths get `404`.
- It ignores the `Authorization` header of the visitor and uses its own token.

A request with a new query string skips the cache. Many such requests can use
up the 5,000 calls per hour of the token.

## Test

```sh
npm test
```

## Deploy

1. Create a fine-grained token at
   https://github.com/settings/personal-access-tokens/new. Set "Repository
   access" to "Public repositories". Do not add permissions.
2. Log in to Cloudflare: `npx wrangler login`
3. Deploy the Worker: `npx wrangler deploy`
4. Add the token: `npx wrangler secret put GITHUB_TOKEN`
5. Check the Worker. Expect HTTP 200 and a JSON list:

   ```sh
   curl -i "https://lobner.dk/status-api/repos/lobner/status/issues?state=open&labels=status"
   ```

## When the token expires

GitHub then returns `401 Bad credentials`, and the status page goes to
`/status/error`. Create a new token and do step 4 again.
