/**
 * **The app's own door to Open-Meteo** (D355): a Cloudflare Worker that forwards the app's Open-Meteo
 * requests, so Open-Meteo counts them against this Worker's Cloudflare account rather than against
 * the shared addresses Convex sends every deployment's requests from.
 *
 * What it forwards, and nothing else:
 *
 * - **GET only.** Any other method is 405.
 * - **Exactly two paths**, each mapped to its one upstream: `/v1/forecast` →
 *   `https://api.open-meteo.com/v1/forecast` and `/v1/archive` →
 *   `https://archive-api.open-meteo.com/v1/archive` — the only Open-Meteo hosts the app calls. The
 *   upstream is chosen by this fixed table, never by anything the caller sends (its URL, its `Host`
 *   header): the request's path must equal a key exactly, so an encoded slash, a doubled slash, a
 *   trailing slash or any other spelling is 404.
 * - **With the shared key** in `x-om-proxy-key`, compared in constant time against the Worker
 *   secret `OPEN_METEO_PROXY_KEY` (`wrangler secret put`, never in the config or the repo). Missing
 *   or wrong → 401. The key is never logged, never echoed, never sent upstream. A Worker without a
 *   key of at least 32 characters forwards nothing (500).
 * - **The query string, at most {@link MAX_QUERY_CHARS} characters** (414 past it), copied onto the
 *   fixed upstream URL. Nothing else of the caller's request travels: no header of theirs is
 *   forwarded, and the upstream request carries a plain generic `User-Agent`.
 *
 * Every check runs before anything is fetched: a refused request contacts nothing.
 *
 * What it answers: Open-Meteo's status and body unchanged, with its `Content-Type`, `Retry-After`
 * and `X-RateLimit-*` headers, marked `x-om-proxy: relayed`. Its own refusals are JSON
 * `{"error":true,"reason":"…"}` marked `x-om-proxy: refused`; an upstream that didn't begin to
 * answer in {@link UPSTREAM_TIMEOUT_MS} (once it has, the body streams under the caller's own
 * deadline), or one that answered with a redirect (never followed, never relayed:
 * a redirect would carry the caller to a host this table doesn't name), is a 502/504 marked
 * `x-om-proxy: error`. Nothing is cached (`no-store` both ways): the app keeps its own caches, and
 * a cached refusal would be served as an answer. Nothing is logged and nothing is stored.
 */

/** The fixed table: a request path, and the one upstream URL it may reach. */
export const ROUTES: Readonly<Record<string, string>> = {
  '/v1/forecast': 'https://api.open-meteo.com/v1/forecast',
  '/v1/archive': 'https://archive-api.open-meteo.com/v1/archive',
};

/** The request header the key rides in. */
export const KEY_HEADER = 'x-om-proxy-key';
/** The response header that says who answered. */
export const MARK_HEADER = 'x-om-proxy';
/** The shortest key the Worker accepts. */
export const KEY_MIN = 32;
/** The longest query string forwarded, in characters (the app's longest is ~400). */
export const MAX_QUERY_CHARS = 4_096;
/** How long the Worker waits for Open-Meteo's answer to begin (its headers); not the body's. */
export const UPSTREAM_TIMEOUT_MS = 30_000;
/** The upstream request's `User-Agent`: generic, naming nobody. */
export const USER_AGENT = 'open-meteo-proxy (Cloudflare Worker)';

/** The Worker's bindings: one secret. */
export interface Env {
  OPEN_METEO_PROXY_KEY?: string;
}

/** What the handler is given beyond the request: the table, the fetch, the timeout. Code only. */
export interface Deps {
  routes: Readonly<Record<string, string>>;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs: number;
}

/** The response headers relayed from Open-Meteo, besides `X-RateLimit-*`. */
const RELAYED = ['content-type', 'retry-after'];

function refuse(
  status: number,
  reason: string,
  mark: 'refused' | 'error' = 'refused',
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ error: true, reason }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      [MARK_HEADER]: mark,
      ...extra,
    },
  });
}

/** SHA-256 of a string's UTF-8 bytes. */
async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/**
 * **Constant-time key check**: both sides hashed (so their lengths can't differ), then every byte
 * compared without an early exit.
 */
export async function keysMatch(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** **Handle one request** — see the module docblock for the rules, in the order they run. */
export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  const secret = env.OPEN_METEO_PROXY_KEY ?? '';
  if (secret.length < KEY_MIN) return refuse(500, 'proxy not configured');

  const given = request.headers.get(KEY_HEADER);
  if (given === null || !(await keysMatch(given, secret))) {
    return refuse(401, 'missing or wrong key');
  }
  if (request.method !== 'GET') return refuse(405, 'GET only', 'refused', { allow: 'GET' });

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return refuse(400, 'unreadable request URL');
  }
  const target = Object.hasOwn(deps.routes, url.pathname) ? deps.routes[url.pathname] : undefined;
  if (target === undefined) return refuse(404, 'not a forwarded path');
  if (url.search.length > MAX_QUERY_CHARS) return refuse(414, 'query too long');

  // Rebuilt on the table's URL: only its scheme, host and path, and the caller's query.
  const upstream = new URL(target);
  upstream.search = url.search;

  // ⚠ **The deadline is for the answer to begin, and is cleared once it has.** A signal still armed
  // while the body streams would cut a slow transfer mid-body — the body streams at the caller's
  // pace, and the app gives an attempt longer than this (60 s) — and the caller would get a 200 cut
  // off mid-array. Once the headers are in, the caller's own deadline bounds the rest.
  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new DOMException('Open-Meteo did not answer in time', 'TimeoutError')),
    deps.timeoutMs,
  );
  let answer: Response;
  try {
    answer = await deps.fetch(upstream.toString(), {
      method: 'GET',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      redirect: 'manual',
      // Never answered from, or written to, Cloudflare's cache (needs a compatibility date on or
      // after 2024-11-11; `wrangler.toml` sets one).
      cache: 'no-store',
      signal: deadline.signal,
    });
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    return name === 'TimeoutError' || name === 'AbortError'
      ? refuse(504, 'Open-Meteo did not answer in time', 'error')
      : refuse(502, 'Open-Meteo could not be reached', 'error');
  } finally {
    clearTimeout(timer);
  }
  if (answer.status >= 300 && answer.status < 400) {
    await answer.body?.cancel();
    return refuse(502, 'Open-Meteo answered with a redirect, not relayed', 'error');
  }

  const headers = new Headers({ 'cache-control': 'no-store', [MARK_HEADER]: 'relayed' });
  for (const name of RELAYED) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  answer.headers.forEach((value, name) => {
    if (/^x-ratelimit-/i.test(name)) headers.set(name, value);
  });
  return new Response(answer.body, { status: answer.status, headers });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env, {
      routes: ROUTES,
      // Bound to the global: a detached `fetch` throws "Illegal invocation" in Workers.
      fetch: (input, init) => fetch(input, init),
      timeoutMs: UPSTREAM_TIMEOUT_MS,
    });
  },
};
