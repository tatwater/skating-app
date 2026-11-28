/**
 * **Where an Open-Meteo request goes, and what a refusal said** (D355): the one rule every Open-Meteo
 * request in the app is built by, and the words a refused one is recorded in.
 *
 * Three routes, in this order:
 *
 * 1. **A local stand-in** (`OPEN_METEO_BASE_URL`, B01-8c): honored only for a plain `http:` loopback
 *    URL on a local deployment ({@link standInBase}). A proof's knob; never set on dev or prod.
 * 2. **Our own Cloudflare Worker** (`OPEN_METEO_PROXY_URL` + `OPEN_METEO_PROXY_KEY`): Open-Meteo
 *    counts its free limits per IP address, and Convex sends every deployment's requests from shared
 *    addresses, so a busy neighbor can use up "our" limit (dev, 2026-11-28). The Worker's requests
 *    are counted against its own Cloudflare account instead. The URL must be `https:` — a plain
 *    `http:` loopback URL is accepted only on a local deployment, by the stand-in's own guard — and
 *    carry no credentials, query or fragment; the key must be at least
 *    {@link OPEN_METEO_PROXY_KEY_MIN} visible ASCII characters. A URL set wrong is a
 *    **misconfiguration**, reported as one on every request and never quietly sent direct; only a
 *    URL that is simply absent (unset or blank) means direct.
 * 3. **Direct** to Open-Meteo, exactly as before the Worker existed.
 *
 * The path under a stand-in or the Worker is the provider's own (`/v1/forecast`, `/v1/archive`): the
 * Worker maps each of those two paths to its one upstream host, and nothing else.
 *
 * Every word here is a pipeline fact — who answered, with what — never a statement about the
 * weather or the ice (D3).
 */

/** The two Open-Meteo endpoints the app asks. */
export type OpenMeteoEndpoint = 'forecast' | 'archive';

/** Each endpoint's real URL — the only two Open-Meteo hosts the app calls. */
export const OPEN_METEO_ENDPOINT_URLS: Readonly<Record<OpenMeteoEndpoint, string>> = {
  forecast: 'https://api.open-meteo.com/v1/forecast',
  archive: 'https://archive-api.open-meteo.com/v1/archive',
};

/** Each endpoint's path, the same under a stand-in, the Worker and the provider. */
export const OPEN_METEO_ENDPOINT_PATHS: Readonly<Record<OpenMeteoEndpoint, string>> = {
  forecast: '/v1/forecast',
  archive: '/v1/archive',
};

/** The request header the Worker's shared key rides in. Never sent anywhere but the Worker. */
export const OPEN_METEO_PROXY_KEY_HEADER = 'x-om-proxy-key';

/**
 * The response header the Worker marks its answers with: `relayed` (Open-Meteo's answer, passed
 * through), `refused` (the Worker turned the request away itself) or `error` (the Worker couldn't
 * get an answer from Open-Meteo). Absent on an answer through the Worker's URL: Cloudflare's own.
 */
export const OPEN_METEO_PROXY_MARK_HEADER = 'x-om-proxy';

/** The shortest key the Worker and the app accept, in characters. */
export const OPEN_METEO_PROXY_KEY_MIN = 32;

/** What the route reads: each value as the deployment has it (`undefined` when unset). */
export interface OpenMeteoRouteConfig {
  /** `OPEN_METEO_BASE_URL`. */
  standIn?: string | undefined;
  /** `OPEN_METEO_PROXY_URL`. */
  proxyUrl?: string | undefined;
  /** `OPEN_METEO_PROXY_KEY`. */
  proxyKey?: string | undefined;
  /** `CONVEX_CLOUD_URL`: unset (a test) or loopback (an anonymous local backend) is local. */
  deployment?: string | undefined;
}

/** Where one request goes. `misconfigured` is sent nowhere: `problem` says why, never the key. */
export type OpenMeteoRoute =
  | { via: 'direct'; url: string; headers: Record<string, never> }
  | { via: 'standIn'; url: string; headers: Record<string, never> }
  | { via: 'proxy'; url: string; headers: { [OPEN_METEO_PROXY_KEY_HEADER]: string } }
  | { via: 'misconfigured'; problem: string };

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A plain `http:` URL on this machine's loopback (`127.0.0.1`, `localhost`, `::1`). */
export function isLoopbackHttp(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
}

/** A local deployment: `CONVEX_CLOUD_URL` unset or blank (a test), or itself loopback `http:`. */
export function isLocalDeployment(deployment: string | undefined): boolean {
  return deployment === undefined || deployment === '' || isLoopbackHttp(deployment);
}

/**
 * **A provider's stand-in for a proof on a throwaway local backend** (B01-8c): the base URL `raw`
 * names, or `null` for the real provider. Honored only when it is a plain `http:` loopback URL
 * **and** the deployment is local; on a cloud deployment a value is ignored and logged by `name`, so
 * a stray `convex env set` can never send real traffic anywhere but the real provider. Rebuilt from
 * its parts, never the raw string: no userinfo, query or fragment rides along.
 */
export function standInBase(
  raw: string | undefined,
  deployment: string | undefined,
  name: string,
): string | null {
  if (raw === undefined || raw === '') return null;
  if (!isLoopbackHttp(raw) || !isLocalDeployment(deployment)) {
    console.warn(`${name} is set but ignored: a stand-in is honored only on a local backend`);
    return null;
  }
  const parsed = new URL(raw);
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

/** Visible ASCII only: what an HTTP header value can carry without encoding. */
const KEY_CHARS = /^[\x21-\x7e]+$/;

/**
 * **The route one Open-Meteo request takes** — see the module docblock for the order. Total: every
 * config maps to exactly one route, and it never throws.
 */
export function openMeteoRoute(
  endpoint: OpenMeteoEndpoint,
  config: OpenMeteoRouteConfig,
): OpenMeteoRoute {
  const path = OPEN_METEO_ENDPOINT_PATHS[endpoint];
  const standIn = standInBase(config.standIn, config.deployment, 'OPEN_METEO_BASE_URL');
  if (standIn !== null) return { via: 'standIn', url: `${standIn}${path}`, headers: {} };

  const raw = (config.proxyUrl ?? '').trim();
  if (raw === '') return { via: 'direct', url: OPEN_METEO_ENDPOINT_URLS[endpoint], headers: {} };

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { via: 'misconfigured', problem: 'OPEN_METEO_PROXY_URL is not a URL' };
  }
  const secure =
    parsed.protocol === 'https:' || (isLoopbackHttp(raw) && isLocalDeployment(config.deployment));
  if (!secure) {
    return {
      via: 'misconfigured',
      problem:
        'OPEN_METEO_PROXY_URL must be an https URL (plain http is accepted only on loopback, on a local backend)',
    };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return {
      via: 'misconfigured',
      problem: 'OPEN_METEO_PROXY_URL must not carry a user or password',
    };
  }
  if (raw.includes('?') || raw.includes('#')) {
    return {
      via: 'misconfigured',
      problem: 'OPEN_METEO_PROXY_URL must not carry a query or fragment',
    };
  }
  // The Worker serves exactly `/v1/forecast` and `/v1/archive` at its root: a path would make every
  // request a 404, so it is a misconfiguration, said once, not a run of refusals.
  if (parsed.pathname.replace(/\/+$/, '') !== '') {
    return {
      via: 'misconfigured',
      problem: 'OPEN_METEO_PROXY_URL must be the Worker’s bare address, with no path',
    };
  }
  const key = config.proxyKey ?? '';
  if (key === '') {
    return {
      via: 'misconfigured',
      problem: 'OPEN_METEO_PROXY_URL is set but OPEN_METEO_PROXY_KEY is not',
    };
  }
  if (key.length < OPEN_METEO_PROXY_KEY_MIN || !KEY_CHARS.test(key)) {
    return {
      via: 'misconfigured',
      problem: `OPEN_METEO_PROXY_KEY must be at least ${OPEN_METEO_PROXY_KEY_MIN} visible ASCII characters`,
    };
  }
  return {
    via: 'proxy',
    url: `${parsed.origin}${path}`,
    headers: { [OPEN_METEO_PROXY_KEY_HEADER]: key },
  };
}

// ─── What a refusal said ────────────────────────────────────────────────────────────────────────

/** The longest reason kept from an answer's body, in characters. */
export const OPEN_METEO_REFUSAL_CHARS = 160;
/** The longest header value kept, in characters. */
const HEADER_VALUE_MAX = 40;
/** The most rate-limit headers kept. */
const RATE_HEADERS_MAX = 4;

/** Which of Open-Meteo's limits a refusal named, when its reason says. */
export type OpenMeteoLimitScope = 'minutely' | 'hourly' | 'daily' | 'monthly';

/** A string with its control characters gone, its whitespace collapsed, and cut to `max`. */
function tidy(text: string, max: number): string {
  // Each C0/C1 control character becomes a space (a loop, not a regex of control characters).
  let spaced = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) as number;
    spaced += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : ch;
  }
  const flat = spaced.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

/**
 * **Open-Meteo's own reason** from an error body: its JSON `reason` (`{"error":true,"reason":"Hourly
 * API request limit exceeded. Please try again in the next hour."}`), tidied and cut to
 * {@link OPEN_METEO_REFUSAL_CHARS}; `null` when the body isn't that shape. Never the body itself.
 */
export function openMeteoReason(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const reason = (parsed as Record<string, unknown>).reason;
  if (typeof reason !== 'string') return null;
  const text = tidy(reason, OPEN_METEO_REFUSAL_CHARS);
  return text === '' ? null : text;
}

/** The limit a reason names (`Minutely API request limit exceeded…`), or `null`. */
export function openMeteoLimitScope(reason: string | null): OpenMeteoLimitScope | null {
  if (reason === null) return null;
  const m = /\b(minutely|hourly|daily|monthly)\b/i.exec(reason);
  return m ? (m[1]?.toLowerCase() as OpenMeteoLimitScope) : null;
}

/**
 * A `Retry-After` value in milliseconds from `nowMs`: delta-seconds (digits only) or an HTTP date
 * (a past date reads 0); `null` when absent or unreadable.
 */
export function parseRetryAfter(value: string | null | undefined, nowMs: number): number | null {
  if (value === null || value === undefined) return null;
  const v = value.trim();
  if (/^\d{1,9}$/.test(v)) return Number(v) * 1000;
  // A date, never a bare number Date.parse would read as a year.
  if (!/[a-z]/i.test(v)) return null;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : null;
}

/** What one non-2xx answer said, read from its headers and body. */
export interface OpenMeteoRefusal {
  status: number;
  /** Open-Meteo's (or the Worker's) reason, tidied; `null` when the body gave none. */
  reason: string | null;
  scope: OpenMeteoLimitScope | null;
  retryAfterMs: number | null;
  /** `Retry-After` and `X-RateLimit-*`, as `Name value`, each tidied — at most four. */
  headers: string[];
  /** Who answered: Open-Meteo, the Worker itself, or (through the Worker's URL, unmarked) Cloudflare. */
  answeredBy: 'openMeteo' | 'proxy' | 'proxyError' | 'platform';
}

/**
 * **Read a refusal** — `status`, the answer's `headers` (any `Headers`-like `get`/`forEach`), its
 * `body` text (already cut by the reader), and the route it came by. The body yields only its JSON
 * `reason`; the headers only `Retry-After` and `X-RateLimit-*`.
 */
export function readOpenMeteoRefusal(
  status: number,
  headers: {
    get(name: string): string | null;
    forEach(cb: (value: string, name: string) => void): void;
  },
  body: string,
  via: OpenMeteoRoute['via'],
  nowMs: number,
): OpenMeteoRefusal {
  const reason = openMeteoReason(body);
  const kept: string[] = [];
  const retryAfter = headers.get('retry-after');
  if (retryAfter !== null) kept.push(`Retry-After ${tidy(retryAfter, HEADER_VALUE_MAX)}`);
  const rate: string[] = [];
  headers.forEach((value, name) => {
    if (/^x-ratelimit-[a-z0-9-]{1,40}$/i.test(name)) {
      rate.push(`${name.toLowerCase()} ${tidy(value, HEADER_VALUE_MAX)}`);
    }
  });
  rate.sort();
  kept.push(...rate.slice(0, RATE_HEADERS_MAX - kept.length));
  let answeredBy: OpenMeteoRefusal['answeredBy'] = 'openMeteo';
  if (via === 'proxy') {
    const mark = headers.get(OPEN_METEO_PROXY_MARK_HEADER);
    answeredBy =
      mark === 'refused'
        ? 'proxy'
        : mark === 'error'
          ? 'proxyError'
          : mark === 'relayed'
            ? 'openMeteo'
            : 'platform';
  }
  return {
    status,
    reason,
    scope: openMeteoLimitScope(reason),
    retryAfterMs: parseRetryAfter(retryAfter, nowMs),
    headers: kept,
    answeredBy,
  };
}

/**
 * **A refusal in a sample's words** — who answered, the status, the reason, the headers:
 *
 * - `Open-Meteo answered HTTP 429: Hourly API request limit exceeded… · Retry-After 1800`
 * - `The proxy turned the request away (HTTP 401): missing or wrong key`
 * - `The proxy couldn't get an answer from Open-Meteo (HTTP 504): …`
 * - `The proxy's platform answered HTTP 429 (not Open-Meteo)`
 *
 * The recorder still redacts and trims it (`redactSample`, `CRON_CAUSE_SAMPLE_MAX`).
 */
export function openMeteoRefusalText(r: OpenMeteoRefusal): string {
  const why = r.reason === null ? '' : `: ${r.reason}`;
  const tail = r.headers.length === 0 ? '' : ` · ${r.headers.join(' · ')}`;
  switch (r.answeredBy) {
    case 'proxy':
      return `The proxy turned the request away (HTTP ${r.status})${why}`;
    case 'proxyError':
      return `The proxy couldn’t get an answer from Open-Meteo (HTTP ${r.status})${why}`;
    case 'platform':
      return `The proxy’s platform answered HTTP ${r.status} (not Open-Meteo)${why}${tail}`;
    default:
      return `Open-Meteo answered HTTP ${r.status}${why}${tail}`;
  }
}
