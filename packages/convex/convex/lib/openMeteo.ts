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
/**
 * How long a refusal's body may take to arrive: past it, the status and headers say what they can.
 * A body that stalls after its headers must not hold a run until Convex kills the action.
 */
export const REFUSAL_BODY_MAX_MS = 5_000;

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

/**
 * **When a run stops asking a provider that isn't answering** (Ma35): {@link UNANSWERED_TO_STOP}
 * items in a row with no usable answer, once those misses span {@link UNANSWERED_SPAN_MS} — a
 * provider that hangs (two deadlines an item) is stopped at the third — or
 * {@link UNANSWERED_HARD_STOP} in a row however fast they came, for one that refuses connections at
 * once. A blip of a second or two fails its few items and the run goes on.
 */
export const UNANSWERED_TO_STOP = 3;
/** How long the misses in a row must span before {@link UNANSWERED_TO_STOP} of them stop a run. */
export const UNANSWERED_SPAN_MS = 60_000;
/** Misses in a row that stop a run however quickly they came. */
export const UNANSWERED_HARD_STOP = 20;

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
  /** The pause in progress, shared by every request that reaches the pacer while it runs. */
  private waiting: Promise<void> | null = null;
  private stoppedBy: PacerStop | null = null;
  /** Items in a row whose requests went unanswered (`unansweredItem`), and when the first was. */
  private unanswered = 0;
  private firstUnansweredAt = 0;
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

  /**
   * Wait out what the last answer asked for before the next request goes. The pause is slept once
   * and **shared**: every request that reaches the pacer while it runs waits for the same end, so
   * requests in flight together (`lib/openMeteoHourly`'s waves of three) are all paced — not only
   * the first to ask, with the rest sent at once into the same limit.
   */
  async beforeRequest(): Promise<void> {
    // A loop, not one wait: an answer that lands mid-pause (a longer `Retry-After` from a request
    // in flight) queues another pause, and a request woken by the first must wait that one out too.
    // A pause already running is joined; what is queued meanwhile starts when it ends.
    for (;;) {
      if (this.waiting === null) {
        const ms = this.pendingMs;
        this.pendingMs = 0;
        if (ms <= 0) return;
        const pause: Promise<void> = this.sleep(ms).finally(() => {
          if (this.waiting === pause) this.waiting = null;
        });
        this.waiting = pause;
      }
      await this.waiting;
    }
  }

  /** Stop the run now, filed under `failure` (a misconfiguration: nothing later can be sent). */
  halt(failure: FetchFailure, text: string): void {
    if (this.stoppedBy === null) this.stoppedBy = { failure, text };
  }

  /**
   * **One item with no usable answer** — timed out, unreachable or a 5xx, after its retry (Ma35).
   * Enough in a row ({@link UNANSWERED_TO_STOP} over {@link UNANSWERED_SPAN_MS}, or
   * {@link UNANSWERED_HARD_STOP}) stop the run, filed under the last: a provider that has stopped
   * answering would otherwise cost every later item two requests (and, hung, two deadlines), until
   * the action's limit killed the batch unrecorded. An answer of any kind ({@link answered}) resets
   * the count.
   */
  unansweredItem(failure: FetchFailure, text: string, now: number = Date.now()): void {
    if (this.unanswered === 0) this.firstUnansweredAt = now;
    this.unanswered++;
    const spanned = now - this.firstUnansweredAt >= UNANSWERED_SPAN_MS;
    if (
      (this.unanswered >= UNANSWERED_TO_STOP && spanned) ||
      this.unanswered >= UNANSWERED_HARD_STOP
    ) {
      this.halt(failure, text);
    }
  }

  /** An item that got an answer (good or a refusal): the provider is there. */
  answered(): void {
    this.unanswered = 0;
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

/**
 * One request's outcome. `asked` says whether it was sent (and metered). `waitedMs`, set only when
 * the request waited on its pacer before it went (or was refused), is that pause: a caller timing
 * its fetch takes it off, so a pause is never read as Open-Meteo's latency.
 */
export type OpenMeteoAnswer =
  | { ok: true; asked: true; res: Response; via: OpenMeteoRoute['via']; waitedMs?: number }
  | {
      ok: false;
      asked: boolean;
      failure: FetchFailure;
      /** A sample's text: who answered and why, never the URL's query or the key. */
      text: string;
      /** Set when the answer was a non-2xx: what it said. */
      refusal?: OpenMeteoRefusal;
      /**
       * Set when `timeoutMs` left no time to send it: not sent, and not metered — unless the meter's
       * own write used the last of the time.
       */
      outOfTime?: true;
      waitedMs?: number;
    };

/** The first `max` bytes of a body as text; the rest is never read. */
async function readCapped(res: Response, max: number, maxMs: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), maxMs);
  });
  try {
    while (size < max) {
      const next = await Promise.race([reader.read(), late]);
      if (next === 'late') break;
      const { done, value } = next;
      if (done || value === undefined) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    clearTimeout(timer);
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
     * so neither eats it). ≤ 0: no time left — not sent (`outOfTime`). Read before the meter too,
     * so a request a pacer wait has already run out of time is not metered (D158: what was asked).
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
  // The pause this request waited on its pacer, if any: on every answer from here, so a caller
  // timing its fetch can take it off.
  const waited: { waitedMs?: number } = {};
  if (pacer) {
    const waitStart = Date.now();
    await pacer.beforeRequest();
    const waitedMs = Date.now() - waitStart;
    if (waitedMs > 0) waited.waitedMs = waitedMs;
    // Another request in flight may have stopped it while this one waited.
    if (pacer.stopped) {
      const why = pacer.stop as PacerStop;
      return {
        ok: false,
        asked: false,
        failure: why.failure,
        text: `Not sent: ${why.text}`,
        ...waited,
      };
    }
  }
  const outOfTime = (): OpenMeteoAnswer => ({
    ok: false,
    asked: false,
    failure: { error: new Error('out of time') },
    text: 'out of time',
    outOfTime: true,
    ...waited,
  });
  if (opts.timeoutMs && opts.timeoutMs() <= 0) return outOfTime();
  const key = keyOf(route);
  try {
    await opts.meter?.();
  } catch (err) {
    return {
      ok: false,
      asked: false,
      failure: { error: err },
      text: scrub(thrownMessage(err), key),
      ...waited,
    };
  }

  let signal: AbortSignal | undefined;
  if (opts.timeoutMs) {
    // Read again: the meter's write shares the budget, and may have used the last of it.
    const ms = opts.timeoutMs();
    if (ms <= 0) return outOfTime();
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
    return { ok: false, asked: true, failure, text, ...waited };
  }
  if (res.ok) {
    pacer?.observe(res.status, null, { status: res.status }, '');
    return { ok: true, asked: true, res, via: route.via, ...waited };
  }
  let body = '';
  try {
    body = await readCapped(res, REFUSAL_BODY_MAX_BYTES, REFUSAL_BODY_MAX_MS);
  } catch {
    // A body that won't read still leaves the status and the headers.
  }
  const refusal = readOpenMeteoRefusal(res.status, res.headers, body, route.via, Date.now());
  const failure: FetchFailure = { status: res.status };
  const text = scrub(openMeteoRefusalText(refusal), key);
  pacer?.observe(res.status, refusal, failure, text);
  return { ok: false, asked: true, failure, text, refusal, ...waited };
}
