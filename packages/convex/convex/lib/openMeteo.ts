/**
 * **The one door every Open-Meteo request goes through** (D355): the archive, the weather-since
 * strip and forecast, the hazard refresh, a report's conditions, the season watch and the imagery
 * gate all ask Open-Meteo here, so the route (direct, a local stand-in, or our own Cloudflare Worker
 * — core's `openMeteoRoute`), the meter, the pacer and the words a refusal is recorded in are one
 * rule each.
 *
 * - **Unset → exactly as before.** With `OPEN_METEO_PROXY_URL` absent the request is the same
 *   `fetch(url)` it always was, to the same URL.
 * - **Set → the Worker**, with `OPEN_METEO_PROXY_KEY` in the `x-om-proxy-key` header (sent only
 *   there; never logged, never in a sample). Set wrong → nothing is sent, and the request fails as
 *   a misconfiguration, every time, until it is fixed.
 * - **Metered once** for every request actually sent, just before it is sent (D158: what we asked
 *   for, answered or not). A request not sent — misconfigured, or after its pacer stopped — is not.
 * - **A refusal says why**: Open-Meteo's own reason from the body, and its `Retry-After` and
 *   `X-RateLimit-*` headers; or that the Worker turned it away.
 */

import {
  type FetchFailure,
  type OpenMeteoEndpoint,
  type OpenMeteoRefusal,
  type OpenMeteoRoute,
  openMeteoRefusalText,
  openMeteoRoute,
  PACER_START,
  type PacerState,
  pacerStep,
  readOpenMeteoRefusal,
} from '@skating/core';

/** The most of a refusal's body read, in bytes: Open-Meteo's error bodies are a line of JSON. */
const REFUSAL_BODY_MAX_BYTES = 4_096;

/** Where an Open-Meteo request goes on this deployment — core's rule over its variables. */
export function openMeteoRouteFromEnv(
  endpoint: OpenMeteoEndpoint,
  env: Record<string, string | undefined> = process.env,
): OpenMeteoRoute {
  return openMeteoRoute(endpoint, {
    standIn: env.OPEN_METEO_BASE_URL,
    proxyUrl: env.OPEN_METEO_PROXY_URL,
    proxyKey: env.OPEN_METEO_PROXY_KEY,
    deployment: env.CONVEX_CLOUD_URL,
  });
}

/** Why a pacer stopped: the failure and text every later request in its run is filed under. */
interface PacerStop {
  failure: FetchFailure;
  text: string;
}

/**
 * **A run's pacer** (core's `pacerStep`): waits between requests after a 429, and stops the run's
 * asking when waiting wouldn't help. One per batch or action; shared by requests in flight together.
 * The sleep and the dice are injectable for tests.
 */
export class OpenMeteoPacer {
  private state: PacerState = PACER_START;
  private pendingMs = 0;
  private stoppedBy: PacerStop | null = null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {}) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = opts.random ?? Math.random;
  }

  /** Whether the run should ask nothing more. */
  get stopped(): boolean {
    return this.stoppedBy !== null;
  }

  /** What stopped it, or `null`. */
  get stop(): PacerStop | null {
    return this.stoppedBy;
  }

  /** Total milliseconds waited so far. */
  get waitedMs(): number {
    return this.state.waitedMs;
  }

  /** Wait out what the last answer asked for, once, before the next request goes. */
  async beforeRequest(): Promise<void> {
    const ms = this.pendingMs;
    this.pendingMs = 0;
    if (ms > 0) await this.sleep(ms);
  }

  /** Stop the run now, filed under `failure` (a misconfiguration: nothing later can be sent). */
  halt(failure: FetchFailure, text: string): void {
    if (this.stoppedBy === null) this.stoppedBy = { failure, text };
  }

  /** Learn from one answer: a status (or `null` for a thrown request) and, if refused, what it said. */
  observe(
    status: number | null,
    refusal: OpenMeteoRefusal | null,
    failure: FetchFailure,
    text: string,
  ): void {
    if (this.stoppedBy !== null) return;
    const step = pacerStep(
      this.state,
      {
        status,
        retryAfterMs: refusal?.retryAfterMs ?? null,
        scope: refusal?.scope ?? null,
        proxyRefused: refusal?.answeredBy === 'proxy',
      },
      this.random(),
    );
    this.state = step.state;
    if (step.stop) {
      this.stoppedBy = { failure, text };
      return;
    }
    this.pendingMs = Math.max(this.pendingMs, step.waitMs);
  }
}

/** One request's outcome. `asked` says whether it was sent (and metered). */
export type OpenMeteoAnswer =
  | { ok: true; asked: true; res: Response; via: OpenMeteoRoute['via'] }
  | {
      ok: false;
      asked: boolean;
      failure: FetchFailure;
      /** A sample's text: who answered and why, never the URL's query or the key. */
      text: string;
      /** Set when the answer was a non-2xx: what it said. */
      refusal?: OpenMeteoRefusal;
      /** Set when `timeoutMs` left no time to send it (metered, not sent). */
      outOfTime?: true;
    };

/** The first `max` bytes of a body as text; the rest is never read. */
async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done || value === undefined) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, all.byteLength - at);
    all.set(c.subarray(0, take), at);
    at += take;
    if (at >= all.byteLength) break;
  }
  return new TextDecoder().decode(all);
}

/** A thrown value's message, for a sample. */
function thrownMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

/** The key, if this route carries one — to scrub from anything recorded. */
function keyOf(route: OpenMeteoRoute): string | null {
  return route.via === 'proxy' ? route.headers['x-om-proxy-key'] : null;
}

/** `text` with every occurrence of `key` replaced — a belt to the Worker's braces. */
function scrub(text: string, key: string | null): string {
  return key === null || key === '' ? text : text.split(key).join('…');
}

/**
 * **Ask Open-Meteo** — `endpoint` with `params`, by this deployment's route. `meter` is called once,
 * just before the request is sent; `pacer`, when given, may wait first or refuse to send at all;
 * `timeoutMs` bounds the request. A thrown `fetch` comes back as a failure (`{ error }`), as does a
 * throwing meter; a non-2xx comes back with what it said. The caller reads a 2xx's body.
 */
export async function openMeteoGet(
  endpoint: OpenMeteoEndpoint,
  params: URLSearchParams,
  opts: {
    meter?: () => Promise<void>;
    pacer?: OpenMeteoPacer;
    /**
     * The request's own deadline, read just before it is sent (after the meter and any pacer wait,
     * so neither eats it). ≤ 0: no time left — not sent (`outOfTime`).
     */
    timeoutMs?: () => number;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<OpenMeteoAnswer> {
  const route = openMeteoRouteFromEnv(endpoint, opts.env);
  if (route.via === 'misconfigured') {
    const failure: FetchFailure = { error: new Error(route.problem) };
    const text = `Not sent: ${route.problem}`;
    opts.pacer?.halt(failure, text);
    return { ok: false, asked: false, failure, text };
  }
  const pacer = opts.pacer;
  if (pacer?.stopped) {
    const why = pacer.stop as PacerStop;
    return { ok: false, asked: false, failure: why.failure, text: `Not sent: ${why.text}` };
  }
  if (pacer) {
    await pacer.beforeRequest();
    // Another request in flight may have stopped it while this one waited.
    if (pacer.stopped) {
      const why = pacer.stop as PacerStop;
      return { ok: false, asked: false, failure: why.failure, text: `Not sent: ${why.text}` };
    }
  }
  const key = keyOf(route);
  try {
    await opts.meter?.();
  } catch (err) {
    return {
      ok: false,
      asked: false,
      failure: { error: err },
      text: scrub(thrownMessage(err), key),
    };
  }

  let signal: AbortSignal | undefined;
  if (opts.timeoutMs) {
    const ms = opts.timeoutMs();
    if (ms <= 0) {
      return {
        ok: false,
        asked: false,
        failure: { error: new Error('out of time') },
        text: 'out of time',
        outOfTime: true,
      };
    }
    signal = AbortSignal.timeout(ms);
  }
  const url = `${route.url}?${params.toString()}`;
  let res: Response;
  try {
    // Direct (and a stand-in) is the same call it always was; only the Worker gets a header.
    res =
      route.via === 'proxy'
        ? await fetch(url, {
            headers: route.headers,
            ...(signal ? { signal } : {}),
          })
        : signal
          ? await fetch(url, { signal })
          : await fetch(url);
  } catch (err) {
    const failure: FetchFailure = { error: err };
    const text = scrub(thrownMessage(err), key);
    pacer?.observe(null, null, failure, text);
    return { ok: false, asked: true, failure, text };
  }
  if (res.ok) {
    pacer?.observe(res.status, null, { status: res.status }, '');
    return { ok: true, asked: true, res, via: route.via };
  }
  let body = '';
  try {
    body = await readCapped(res, REFUSAL_BODY_MAX_BYTES);
  } catch {
    // A body that won't read still leaves the status and the headers.
  }
  const refusal = readOpenMeteoRefusal(res.status, res.headers, body, route.via, Date.now());
  const failure: FetchFailure = { status: res.status };
  const text = scrub(openMeteoRefusalText(refusal), key);
  pacer?.observe(res.status, refusal, failure, text);
  return { ok: false, asked: true, failure, text, refusal };
}
