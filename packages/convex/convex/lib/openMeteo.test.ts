/**
 * **The one door to Open-Meteo** (D355): the route each deployment's variables pick, the meter called
 * once per request sent, the words a refusal is recorded in, and the pacer.
 */

import { fetchFailureCause } from '@skating/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  OpenMeteoPacer,
  openMeteoGet,
  openMeteoRouteFromEnv,
  REFUSAL_BODY_MAX_MS,
} from './openMeteo';
import { causedFetchFailure } from './weatherReport';

// A test key, not a secret.
const KEY = 'test-key-0123456789abcdef0123456789';
const CLOUD = 'https://agile-bee-397.convex.cloud';
const PROXY = 'https://open-meteo-proxy.example.workers.dev';
const PROXIED = { OPEN_METEO_PROXY_URL: PROXY, OPEN_METEO_PROXY_KEY: KEY, CONVEX_CLOUD_URL: CLOUD };
const HOURLY =
  '{"error":true,"reason":"Hourly API request limit exceeded. Please try again in the next hour."}';
const MINUTELY = '{"error":true,"reason":"Minutely API request limit exceeded."}';
const params = () => new URLSearchParams({ latitude: '44.1', longitude: '-72.2' });

/** A stubbed `fetch` answering each call with the next of `answers` (the last repeats). */
function stubFetch(...answers: (() => Response)[]) {
  const calls: unknown[][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      const next = answers[Math.min(calls.length - 1, answers.length - 1)];
      return (next as () => Response)();
    }),
  );
  return calls;
}

const okJson = () => Response.json({ hourly: { time: [1] } });
const refused =
  (status: number, body: string, headers: Record<string, string> = {}) =>
  () =>
    new Response(body, { status, headers });

afterEach(() => {
  // A test that switched to fake timers never leaves them on for the next, even when it fails.
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the route', () => {
  test('unset: the same call as before the Worker — one argument, the real URL — metered once', async () => {
    const calls = stubFetch(okJson);
    const meter = vi.fn(async () => {});
    const answer = await openMeteoGet('forecast', params(), {
      meter,
      env: { CONVEX_CLOUD_URL: CLOUD },
    });
    expect(answer).toMatchObject({ ok: true, asked: true, via: 'direct' });
    expect(calls).toEqual([[`https://api.open-meteo.com/v1/forecast?${params().toString()}`]]);
    expect(meter).toHaveBeenCalledTimes(1);
  });

  test('the archive endpoint goes to the archive host', async () => {
    const calls = stubFetch(okJson);
    await openMeteoGet('archive', params(), { env: {} });
    expect(String(calls[0]?.[0])).toMatch(/^https:\/\/archive-api\.open-meteo\.com\/v1\/archive\?/);
  });

  test('set: the Worker, the key in its header only, metered once (not twice)', async () => {
    const calls = stubFetch(okJson);
    const meter = vi.fn(async () => {});
    const answer = await openMeteoGet('archive', params(), { meter, env: PROXIED });
    expect(answer).toMatchObject({ ok: true, via: 'proxy' });
    expect(calls).toEqual([
      [`${PROXY}/v1/archive?${params().toString()}`, { headers: { 'x-om-proxy-key': KEY } }],
    ]);
    expect(String(calls[0]?.[0])).not.toContain(KEY);
    expect(meter).toHaveBeenCalledTimes(1);
  });

  test('set wrong: nothing sent, nothing metered, a failure that says why — and never the key', async () => {
    const calls = stubFetch(okJson);
    const meter = vi.fn(async () => {});
    const pacer = new OpenMeteoPacer();
    const answer = await openMeteoGet('forecast', params(), {
      meter,
      pacer,
      env: { ...PROXIED, OPEN_METEO_PROXY_URL: 'http://open-meteo-proxy.example.workers.dev' },
    });
    expect(calls).toHaveLength(0);
    expect(meter).not.toHaveBeenCalled();
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.asked).toBe(false);
    expect(answer.text).toBe(
      'Not sent: OPEN_METEO_PROXY_URL must be an https URL (plain http is accepted only on loopback, on a local backend)',
    );
    expect(fetchFailureCause(answer.failure)).toBe('other');
    // The run stops asking: a misconfiguration fails every request until it is fixed.
    expect(pacer.stopped).toBe(true);
    const missingKey = await openMeteoGet('forecast', params(), {
      env: { ...PROXIED, OPEN_METEO_PROXY_KEY: undefined },
    });
    expect(missingKey).toMatchObject({ ok: false, text: expect.stringMatching(/KEY is not/) });
    expect(JSON.stringify(missingKey)).not.toContain(KEY);
  });

  test('a loopback http Worker: honored on a local deployment, refused on a cloud one', async () => {
    const local = { OPEN_METEO_PROXY_URL: 'http://127.0.0.1:8787', OPEN_METEO_PROXY_KEY: KEY };
    expect(openMeteoRouteFromEnv('forecast', local)).toMatchObject({
      via: 'proxy',
      url: 'http://127.0.0.1:8787/v1/forecast',
    });
    expect(
      openMeteoRouteFromEnv('forecast', { ...local, CONVEX_CLOUD_URL: 'http://127.0.0.1:3210' })
        .via,
    ).toBe('proxy');
    expect(openMeteoRouteFromEnv('forecast', { ...local, CONVEX_CLOUD_URL: CLOUD }).via).toBe(
      'misconfigured',
    );
  });

  test('the stand-in still goes first on a local deployment, and is ignored on a cloud one', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const standIn = {
      OPEN_METEO_BASE_URL: 'http://127.0.0.1:9000',
      OPEN_METEO_PROXY_URL: PROXY,
      OPEN_METEO_PROXY_KEY: KEY,
    };
    expect(openMeteoRouteFromEnv('forecast', standIn)).toMatchObject({
      via: 'standIn',
      url: 'http://127.0.0.1:9000/v1/forecast',
    });
    expect(openMeteoRouteFromEnv('forecast', { ...standIn, CONVEX_CLOUD_URL: CLOUD }).via).toBe(
      'proxy',
    );
  });

  test('the default env is the deployment’s own', () => {
    vi.stubEnv('OPEN_METEO_PROXY_URL', PROXY);
    vi.stubEnv('OPEN_METEO_PROXY_KEY', KEY);
    vi.stubEnv('CONVEX_CLOUD_URL', CLOUD);
    expect(openMeteoRouteFromEnv('forecast').via).toBe('proxy');
    vi.unstubAllEnvs();
  });
});

describe('what a refusal records', () => {
  test('Open-Meteo’s reason and its Retry-After / X-RateLimit-* headers, under rateLimit', async () => {
    stubFetch(refused(429, HOURLY, { 'retry-after': '1800', 'x-ratelimit-remaining': '0' }));
    const answer = await openMeteoGet('forecast', params(), { env: PROXIED });
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.asked).toBe(true);
    expect(answer.failure).toEqual({ status: 429 });
    // The proxy relays it unmarked here (a stub), so it reads as the proxy's platform: see below.
    const relayed = await (async () => {
      stubFetch(
        refused(429, HOURLY, {
          'retry-after': '1800',
          'x-ratelimit-remaining': '0',
          'x-om-proxy': 'relayed',
        }),
      );
      return openMeteoGet('forecast', params(), { env: PROXIED });
    })();
    if (relayed.ok) throw new Error('expected a refusal');
    const caused = causedFetchFailure(relayed.failure, relayed.text);
    expect(caused).toEqual({
      cause: 'rateLimit',
      text: 'Open-Meteo answered HTTP 429: Hourly API request limit exceeded. Please try again in the next hour. · Retry-After 1800 · x-ratelimit-remaining 0',
    });
    expect(relayed.refusal?.scope).toBe('hourly');
  });

  test('direct, the same words', async () => {
    stubFetch(refused(429, MINUTELY));
    const answer = await openMeteoGet('forecast', params(), { env: {} });
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.text).toBe('Open-Meteo answered HTTP 429: Minutely API request limit exceeded.');
  });

  test('the Worker turning a request away is its own sentence, not an Open-Meteo failure', async () => {
    stubFetch(
      refused(401, '{"error":true,"reason":"missing or wrong key"}', { 'x-om-proxy': 'refused' }),
    );
    const pacer = new OpenMeteoPacer();
    const answer = await openMeteoGet('forecast', params(), { env: PROXIED, pacer });
    if (answer.ok) throw new Error('expected a refusal');
    expect(causedFetchFailure(answer.failure, answer.text)).toEqual({
      cause: 'refused',
      text: 'The proxy turned the request away (HTTP 401): missing or wrong key',
    });
    expect(pacer.stopped).toBe(true);
  });

  test('an answer through the Worker’s URL that the Worker didn’t mark is Cloudflare’s own', async () => {
    stubFetch(refused(429, 'error code: 1027'));
    const answer = await openMeteoGet('forecast', params(), { env: PROXIED });
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.text).toBe('The proxy’s platform answered HTTP 429 (not Open-Meteo)');
  });

  test('the key is scrubbed from anything recorded, even if an answer echoed it', async () => {
    stubFetch(
      refused(500, JSON.stringify({ reason: `bad key ${KEY}` }), { 'x-om-proxy': 'error' }),
    );
    const answer = await openMeteoGet('forecast', params(), { env: PROXIED });
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.text).not.toContain(KEY);
    expect(answer.text).toContain('bad key …');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error(`socket closed for ${KEY}`);
      }),
    );
    const thrown = await openMeteoGet('forecast', params(), { env: PROXIED });
    if (thrown.ok) throw new Error('expected a failure');
    expect(thrown.text).toBe('socket closed for …');
  });

  test('a long body is read only so far; an unreadable one still leaves the status', async () => {
    stubFetch(refused(503, `{"reason":"${'x'.repeat(100_000)}"}`));
    const long = await openMeteoGet('forecast', params(), { env: {} });
    if (long.ok) throw new Error('expected a refusal');
    expect(long.text).toBe('Open-Meteo answered HTTP 503'); // cut JSON yields no reason
    const broken = new Response(
      new ReadableStream({
        pull(c) {
          c.error(new Error('reset'));
        },
      }),
      { status: 502 },
    );
    stubFetch(() => broken);
    const unreadable = await openMeteoGet('forecast', params(), { env: {} });
    if (unreadable.ok) throw new Error('expected a refusal');
    expect(unreadable.text).toBe('Open-Meteo answered HTTP 502');
    // No body at all.
    stubFetch(() => new Response(null, { status: 404 }));
    const empty = await openMeteoGet('forecast', params(), { env: {} });
    if (empty.ok) throw new Error('expected a refusal');
    expect(empty.text).toBe('Open-Meteo answered HTTP 404');
  });

  test('a body arriving in many small pieces is joined up to the cap', async () => {
    const enc = new TextEncoder();
    const pieces = [
      enc.encode('{"reason":'),
      enc.encode('"Daily API request'),
      enc.encode(' limit exceeded."}'),
    ];
    stubFetch(
      () =>
        new Response(
          new ReadableStream({
            pull(c) {
              const p = pieces.shift();
              if (p) c.enqueue(p);
              else c.close();
            },
          }),
          { status: 429 },
        ),
    );
    const answer = await openMeteoGet('forecast', params(), { env: {} });
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.refusal?.scope).toBe('daily');
  });
});

describe('a thrown request, a throwing meter, a deadline', () => {
  test('a thrown fetch is a failure carrying the error, asked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const answer = await openMeteoGet('forecast', params(), { env: {} });
    expect(answer).toMatchObject({ ok: false, asked: true, text: 'fetch failed' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw 'plain';
      }),
    );
    expect(await openMeteoGet('forecast', params(), { env: {} })).toMatchObject({ text: 'plain' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('');
      }),
    );
    expect(await openMeteoGet('forecast', params(), { env: {} })).toMatchObject({ text: 'Error' });
  });

  test('a meter that throws: not sent', async () => {
    const calls = stubFetch(okJson);
    const answer = await openMeteoGet('forecast', params(), {
      env: {},
      meter: async () => {
        throw new Error('meter down');
      },
    });
    expect(answer).toMatchObject({ ok: false, asked: false, text: 'meter down' });
    expect(calls).toHaveLength(0);
  });

  test('the deadline is read after the meter: none left, not sent; some left, a signal goes with it', async () => {
    const calls = stubFetch(okJson);
    const meter = vi.fn(async () => {});
    // None left before the meter: not sent, and not metered either (D158: what was asked).
    const out = await openMeteoGet('forecast', params(), { env: {}, meter, timeoutMs: () => 0 });
    expect(out).toMatchObject({ ok: false, asked: false, outOfTime: true });
    expect(meter).not.toHaveBeenCalled();
    // The meter's own write used the last of it: metered, not sent.
    let reads = 0;
    const late = await openMeteoGet('forecast', params(), {
      env: {},
      meter,
      timeoutMs: () => (reads++ === 0 ? 1_000 : 0),
    });
    expect(late).toMatchObject({ ok: false, asked: false, outOfTime: true });
    expect(meter).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    await openMeteoGet('forecast', params(), { env: {}, timeoutMs: () => 1_000 });
    expect(calls[0]?.[1]).toEqual({ signal: expect.any(AbortSignal) });
    await openMeteoGet('forecast', params(), { env: PROXIED, timeoutMs: () => 1_000 });
    expect(calls[1]?.[1]).toEqual({
      headers: { 'x-om-proxy-key': KEY },
      signal: expect.any(AbortSignal),
    });
  });
});

describe('the pacer', () => {
  test('after an hourly-limit 429 the run asks nothing more: not sent, not metered', async () => {
    const calls = stubFetch(refused(429, HOURLY), okJson);
    const meter = vi.fn(async () => {});
    const pacer = new OpenMeteoPacer({ sleep: async () => {} });
    const first = await openMeteoGet('forecast', params(), { env: {}, meter, pacer });
    expect(first).toMatchObject({ ok: false, asked: true });
    expect(pacer.stopped).toBe(true);
    const second = await openMeteoGet('forecast', params(), { env: {}, meter, pacer });
    expect(second).toMatchObject({
      ok: false,
      asked: false,
      failure: { status: 429 },
      text: 'Not sent: Open-Meteo answered HTTP 429: Hourly API request limit exceeded. Please try again in the next hour.',
    });
    expect(calls).toHaveLength(1);
    expect(meter).toHaveBeenCalledTimes(1);
  });

  test('a minutely 429 waits Retry-After before the next request, then goes on', async () => {
    const calls = stubFetch(refused(429, MINUTELY, { 'retry-after': '5' }), okJson);
    const sleeps: number[] = [];
    const pacer = new OpenMeteoPacer({
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(sleeps).toEqual([]);
    expect((await openMeteoGet('forecast', params(), { env: {}, pacer })).ok).toBe(true);
    expect(sleeps).toEqual([5_000]);
    expect(pacer.waitedMs).toBe(5_000);
    // A success clears it: no wait before the next.
    await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(sleeps).toEqual([5_000]);
    expect(calls).toHaveLength(3);
  });

  test('with no Retry-After, a jittered backoff; three in a row stop the run', async () => {
    const calls = stubFetch(refused(429, 'slow down'));
    const sleeps: number[] = [];
    const pacer = new OpenMeteoPacer({
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
    });
    for (let i = 0; i < 5; i++) await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([1_000, 2_000]);
    expect(pacer.stopped).toBe(true);
    expect(pacer.stop?.text).toBe('Open-Meteo answered HTTP 429');
  });

  test('a run never refused never waits: a success, a 5xx or a throw changes nothing', async () => {
    const sleep = vi.fn(async () => {});
    const pacer = new OpenMeteoPacer({ sleep });
    stubFetch(okJson, refused(503, 'down'), okJson);
    for (let i = 0; i < 3; i++) await openMeteoGet('forecast', params(), { env: {}, pacer });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(sleep).not.toHaveBeenCalled();
    expect(pacer.stopped).toBe(false);
  });

  test('a request waiting while another stops the run is not sent', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pacer = new OpenMeteoPacer({ sleep: () => gate });
    const calls = stubFetch(refused(429, MINUTELY, { 'retry-after': '1' }), refused(429, HOURLY));
    await openMeteoGet('forecast', params(), { env: {}, pacer }); // schedules a 1 s wait
    const waiting = openMeteoGet('forecast', params(), { env: {}, pacer });
    // Meanwhile another request in flight is told the hourly limit, and stops the run.
    pacer.observe(
      429,
      {
        status: 429,
        reason: 'Hourly',
        scope: 'hourly',
        retryAfterMs: null,
        headers: [],
        answeredBy: 'openMeteo',
      },
      { status: 429 },
      'hourly',
    );
    release();
    expect(await waiting).toMatchObject({ ok: false, asked: false, text: 'Not sent: hourly' });
    expect(calls).toHaveLength(1);
    // Once stopped, it stays stopped on what stopped it first.
    pacer.halt({ status: 1 }, 'later');
    pacer.observe(200, null, {}, '');
    expect(pacer.stop?.text).toBe('hourly');
  });

  test('requests in flight together all wait out one pause — not only the first to ask', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const sleeps: number[] = [];
    const pacer = new OpenMeteoPacer({
      sleep: (ms) => {
        sleeps.push(ms);
        return gate;
      },
    });
    const calls = stubFetch(refused(429, MINUTELY, { 'retry-after': '1' }), okJson);
    await openMeteoGet('forecast', params(), { env: {}, pacer }); // schedules a 1 s wait
    // Three at once, as `lib/openMeteoHourly` sends its waves.
    const wave = [0, 1, 2].map(() => openMeteoGet('forecast', params(), { env: {}, pacer }));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1); // none of the wave went while the pause ran
    release();
    expect((await Promise.all(wave)).map((a) => a.ok)).toEqual([true, true, true]);
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([1_000]); // one pause, slept once and shared
    // Over: the next request doesn't wait again.
    await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(sleeps).toEqual([1_000]);
  });

  test('an answer after a pause says how long it waited, so a caller’s fetch time leaves it out', async () => {
    vi.useFakeTimers();
    const pacer = new OpenMeteoPacer();
    stubFetch(refused(429, MINUTELY, { 'retry-after': '3' }), okJson);
    const first = await openMeteoGet('forecast', params(), { env: {}, pacer });
    expect(first.waitedMs).toBeUndefined(); // nothing to wait for yet
    const next = openMeteoGet('forecast', params(), { env: {}, pacer });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await next).toMatchObject({ ok: true, waitedMs: 3_000 });
  });

  test('a longer Retry-After that lands mid-pause is waited out too, before the request goes', async () => {
    const gates: (() => void)[] = [];
    const sleeps: number[] = [];
    const pacer = new OpenMeteoPacer({
      sleep: (ms) => {
        sleeps.push(ms);
        return new Promise<void>((r) => gates.push(r));
      },
    });
    const calls = stubFetch(refused(429, MINUTELY, { 'retry-after': '10' }), okJson);
    await openMeteoGet('forecast', params(), { env: {}, pacer }); // queues a 10 s pause
    const waiting = openMeteoGet('forecast', params(), { env: {}, pacer });
    await Promise.resolve();
    // Another request in flight is told 30 s while the first pause runs.
    pacer.observe(
      429,
      {
        status: 429,
        reason: null,
        scope: 'minutely',
        retryAfterMs: 30_000,
        headers: [],
        answeredBy: 'openMeteo',
      },
      { status: 429 },
      'later',
    );
    gates.shift()?.();
    await vi.waitFor(() => expect(sleeps).toEqual([10_000, 30_000]));
    expect(calls).toHaveLength(1); // still held
    gates.shift()?.();
    expect((await waiting).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  test('a refusal whose body stalls after its headers still reports, after the body deadline', async () => {
    vi.useFakeTimers();
    stubFetch(
      () =>
        new Response(new ReadableStream({ pull: () => new Promise<void>(() => {}) }), {
          status: 429,
          headers: { 'retry-after': '7' },
        }),
    );
    const pending = openMeteoGet('forecast', params(), { env: {} });
    await vi.advanceTimersByTimeAsync(REFUSAL_BODY_MAX_MS);
    const answer = await pending;
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.text).toBe('Open-Meteo answered HTTP 429 · Retry-After 7');
  });

  test('the default sleep is a real timer', async () => {
    vi.useFakeTimers();
    const pacer = new OpenMeteoPacer({ random: () => 0 });
    stubFetch(refused(429, 'slow down'), okJson);
    await openMeteoGet('forecast', params(), { env: {}, pacer });
    const next = openMeteoGet('forecast', params(), { env: {}, pacer });
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await next).ok).toBe(true);
    vi.useRealTimers();
  });
});
