# @skating/open-meteo-proxy

A Cloudflare Worker that the app reaches Open-Meteo through, when it is configured (D355).

## Why

Open-Meteo's free tier is keyless, and its limits are counted **per IP address**. Convex sends every
deployment's outbound requests from shared addresses. From 2026-11-28 every Open-Meteo call from the
dev deployment was refused with HTTP 429, while the same request from a laptop succeeded and the
app's own volume was about 2.5% of the daily limit. Open-Meteo's terms suggest Cloudflare Workers
for shared platforms, where requests are counted against the Cloudflare account. That this is the
cause is inferred, not proven.

## What it forwards, and what it refuses

- **GET only.** Any other method gets 405.
- **Exactly two paths**, each mapped to one upstream URL by a fixed table:
  - `/v1/forecast` → `https://api.open-meteo.com/v1/forecast`
  - `/v1/archive` → `https://archive-api.open-meteo.com/v1/archive`

  Any other path gets 404, however it is spelled (an encoded or doubled slash, a trailing slash,
  an absolute URL in the path). The caller's URL and `Host` header never pick the upstream.
- **A shared key is required on every request.** It goes in the `x-om-proxy-key` header and is
  compared in constant time against the Worker secret `OPEN_METEO_PROXY_KEY`. A missing or wrong
  key gets 401. A Worker whose key is shorter than 32 characters forwards nothing (500).
- **Query strings over 4,096 characters** get 414.

Every check runs before anything is fetched, so a refused request contacts nothing.

What travels upstream: the table's URL, the caller's query string, and a generic `User-Agent`. None
of the caller's headers are forwarded, the key included.

What comes back:

- Open-Meteo's status and body, unchanged, with its `Content-Type`, `Retry-After` and
  `X-RateLimit-*` headers. Each answer is marked `x-om-proxy: relayed`.
- The Worker's own refusals are JSON `{"error":true,"reason":"…"}`, marked
  `x-om-proxy: refused`.
- If Open-Meteo doesn't begin to answer within 30 s, can't be reached, or answers with a redirect,
  the Worker returns a 502 or 504 marked `x-om-proxy: error`. A redirect is never followed. Once
  an answer has begun, its body streams under the app's own deadline, not the Worker's.

The app reads these marks, so a Worker refusal is recorded as the proxy's, not as Open-Meteo's.

**Nothing is cached** (`no-store` in both directions). The app keeps its own caches, and a cached
refusal would be served as an answer. Short edge caching of identical requests would rarely hit,
because the app's requests are keyed by hour and weather cell. **Nothing is logged** (Workers Logs
is off) and nothing is stored.

## Deploy

Run from this directory. Wrangler is run pinned with `pnpm dlx`; it is not a dependency:

```sh
pnpm dlx wrangler@4.162.0 login
openssl rand -hex 32          # the key: paste it into the next prompt; keep it for Convex
pnpm dlx wrangler@4.162.0 secret put OPEN_METEO_PROXY_KEY
pnpm dlx wrangler@4.162.0 deploy
```

Then set the same key on the Convex deployment **first**, and the address **second**. The key on
its own routes nothing.

```sh
pnpm convex-dev env set OPEN_METEO_PROXY_KEY <the same key>
pnpm convex-dev env set OPEN_METEO_PROXY_URL https://open-meteo-proxy.<subdomain>.workers.dev
```

On production both go on the Convex dashboard, in the same order (the key is a secret), and the
preflight fails while either is unset (D504).

The key never goes in `wrangler.toml`, the repo or a log.

## Roll back

Unset `OPEN_METEO_PROXY_URL` on the Convex deployment. The app goes straight back to Open-Meteo.
The Worker can stay deployed.

## Limits and terms

- **Cloudflare Workers free plan:** 100,000 requests a day. The app makes about 1,000–2,100
  Open-Meteo requests a day in season, roughly 2% of that.
- **Open-Meteo's free tier is non-commercial.** Going through this Worker doesn't change that: the
  requests are still the app's (L13, D158). Whether launch needs the paid key is an open question.

## Tests

`pnpm --filter @skating/open-meteo-proxy test` runs Vitest in Node against stubs and a loopback
stand-in origin, with 100% coverage. Nothing leaves the machine.
