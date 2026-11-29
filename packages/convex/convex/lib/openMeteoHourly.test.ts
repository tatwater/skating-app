import { afterEach, describe, expect, test, vi } from 'vitest';
import { OpenMeteoPacer } from './openMeteo';
import { fetchHourlyRows } from './openMeteoHourly';

/** One site's hourly row: 24 UTC hours a day from `start`, each at that day's low. */
function hourlyRow(start: string, lows: number[]) {
  const base = Date.parse(`${start}T00:00:00Z`) / 1000;
  return {
    timezone: 'UTC',
    utc_offset_seconds: 0,
    hourly: {
      time: lows.flatMap((_, d) =>
        Array.from({ length: 24 }, (_, h) => base + (d * 24 + h) * 3600),
      ),
      temperature_2m: lows.flatMap((low) => new Array<number>(24).fill(low)),
    },
  };
}

const answer = (url: string) => {
  const lats = (new URL(url).searchParams.get('latitude') ?? '').split(',');
  return new Response(JSON.stringify(lats.map(() => hourlyRow('2026-10-01', [1]))));
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fetchHourlyRows', () => {
  test('sizes each request by site-days, and retries an answer cut off once', async () => {
    const sites = Array.from({ length: 7 }, (_, i) => ({ lat: 44 + i / 100, lng: -71.65 }));
    let calls = 0;
    const sizes: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls++;
        sizes.push((new URL(url).searchParams.get('latitude') ?? '').split(',').length);
        // The second request's first answer arrives cut off mid-array, as one did from Convex.
        if (calls === 2) return new Response('[{"hourly":{"time":[1,2');
        return answer(url);
      }),
    );
    const metered: number[] = [];
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams({ hourly: 'temperature_2m' }),
      sites,
      93, // three sites a request at 300 site-days
      async (n) => {
        metered.push(n);
      },
    );
    expect(out).toMatchObject({ failed: 0, requests: 3, lastError: null, lastErrorClass: null });
    expect(out.rows.every((r) => r?.hourly?.time?.length === 24)).toBe(true);
    // Each attempt is metered by its sites — the retry included.
    expect(metered.reduce((a, b) => a + b, 0)).toBe(10);
    expect(Math.max(...sizes)).toBe(3);
  });

  test('an archive season is one site a request', async () => {
    const sizes: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        sizes.push((new URL(url).searchParams.get('latitude') ?? '').split(',').length);
        return answer(url);
      }),
    );
    const sites = [0, 1, 2].map((i) => ({ lat: 44 + i, lng: -71.65 }));
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      sites,
      303,
      async () => {},
    );
    expect(out.requests).toBe(3);
    expect(sizes).toEqual([1, 1, 1]);
  });

  test('a refusal is not retried; a server error and a stall are, once — and the rest still come', async () => {
    const sites = [0, 1, 2].map((i) => ({ lat: 44 + i, lng: -71.65 }));
    const tries = new Map<string, number>();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const lat = new URL(url).searchParams.get('latitude') as string;
        tries.set(lat, (tries.get(lat) ?? 0) + 1);
        if (lat === '44.0000') return new Response('', { status: 429, statusText: 'Too Many' });
        if (lat === '45.0000') return new Response('', { status: 502, statusText: 'Bad Gateway' });
        if (lat === '46.0000' && tries.get(lat) === 1) {
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        return answer(url);
      }),
    );
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      sites,
      303,
      async () => {},
    );
    expect(tries.get('44.0000')).toBe(1);
    expect(tries.get('45.0000')).toBe(2);
    expect(tries.get('46.0000')).toBe(2);
    expect(out.failed).toBe(2);
    expect(out.rows[0]).toBeUndefined();
    expect(out.rows[1]).toBeUndefined();
    expect(out.rows[2]?.hourly?.time?.length).toBe(24);
    expect(out.lastError).toMatch(/Open-Meteo answered HTTP (429|502)/);
    // The class the tick's failure record keeps, since it keeps no message.
    expect(out.lastErrorClass).toMatch(/^HTTP (429|502)$/);
  });

  test('a stalled API runs out the budget, not the action: no attempt starts past it', async () => {
    // Every answer stalls until its timeout — at most what is left of the budget.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );
    const sites = Array.from({ length: 9 }, (_, i) => ({ lat: 44 + i, lng: -71.65 }));
    const started = Date.now();
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      sites,
      303, // nine requests: three waves of three
      async () => {},
      200,
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(out.failed).toBe(9);
    expect(out.rows.every((r) => r === undefined)).toBe(true);
    expect(out.lastError).toMatch(/out of time after 0 s/);
    expect(out.lastErrorClass).toBe('out of time');
  });

  test.each([1, 2])('skips attempt %i if metering exhausts the budget', async (n) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetchImpl = vi
      .fn(async (url: string) => answer(url))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchImpl);
    const meter = vi.fn(async () => {
      if (meter.mock.calls.length === n) vi.setSystemTime(Date.now() + 5_000);
    });

    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      [{ lat: 44, lng: -71 }],
      1,
      meter,
      5_000,
    );

    expect(meter).toHaveBeenCalledTimes(n);
    expect(fetchImpl).toHaveBeenCalledTimes(n - 1);
    expect(out).toEqual({
      failed: 1,
      requests: 1,
      rows: [undefined],
      lastError: 'Open-Meteo: out of time after 5 s',
      lastErrorClass: 'out of time',
    });
  });

  test('caps the fetch timeout at the time remaining after metering', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => answer(url)),
    );

    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      [{ lat: 44, lng: -71 }],
      1,
      async () => {
        vi.setSystemTime(Date.now() + 3_000);
      },
      5_000,
    );

    expect(timeout).toHaveBeenCalledExactlyOnceWith(2_000);
    expect(out).toMatchObject({ failed: 0, requests: 1, lastError: null });
  });

  test.each([
    ['unreachable', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'timed out',
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    ],
    ['cut off', async () => new Response('[{"hourly":{"time":[1,')],
  ])('names a %s failure for the record', async (kind, impl) => {
    vi.stubGlobal('fetch', vi.fn(impl));
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      [{ lat: 44, lng: -71 }],
      1,
      async () => {},
    );
    expect(out.failed).toBe(1);
    expect(out.lastErrorClass).toBe(kind);
  });

  test('an answer missing a requested site is a failed request, retried once', async () => {
    const sites = [0, 1, 2].map((i) => ({ lat: 44 + i, lng: -71.65 }));
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls++;
        const lats = (new URL(url).searchParams.get('latitude') ?? '').split(',');
        // Always one site short.
        return new Response(JSON.stringify(lats.slice(1).map(() => hourlyRow('2026-10-01', [1]))));
      }),
    );
    const out = await fetchHourlyRows('forecast', new URLSearchParams(), sites, 93, async () => {});
    expect(calls).toBe(2);
    expect(out.failed).toBe(1);
    expect(out.rows.every((r) => r === undefined)).toBe(true);
    expect(out.lastError).toBe('Open-Meteo answered for 2 of 3 sites');
    expect(out.lastErrorClass).toBe('short answer');
  });

  test('told the hourly limit, the requests left are not sent, and each counts as failed (D355)', async () => {
    const sites = Array.from({ length: 9 }, (_, i) => ({ lat: 44 + i, lng: -71.65 }));
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response('{"reason":"Hourly API request limit exceeded."}', { status: 429 });
      }),
    );
    const metered: number[] = [];
    const out = await fetchHourlyRows('archive', new URLSearchParams(), sites, 303, async (n) => {
      metered.push(n);
    });
    // The first wave of three was already in flight; nothing after it went.
    expect(calls).toBe(3);
    expect(metered).toEqual([1, 1, 1]);
    expect(out).toMatchObject({ failed: 9, requests: 9, lastErrorClass: 'HTTP 429' });
    expect(out.lastError).toBe(
      'Not sent: Open-Meteo answered HTTP 429: Hourly API request limit exceeded.',
    );
  });

  test('a pacer shared by two fetches: a stop in the first leaves the second unsent', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response('{"reason":"Daily API request limit exceeded."}', { status: 429 });
      }),
    );
    const pacer = new OpenMeteoPacer();
    const site = [{ lat: 44, lng: -71 }];
    await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      site,
      93,
      async () => {},
      undefined,
      pacer,
    );
    const second = await fetchHourlyRows(
      'archive',
      new URLSearchParams(),
      site,
      303,
      async () => {},
      undefined,
      pacer,
    );
    expect(calls).toBe(1);
    expect(second).toMatchObject({ failed: 1, lastErrorClass: 'HTTP 429' });
  });

  test('a misconfigured Worker URL sends nothing at all', async () => {
    vi.stubEnv('OPEN_METEO_PROXY_URL', 'http://proxy.example');
    vi.stubEnv('OPEN_METEO_PROXY_KEY', 'test-key-0123456789abcdef0123456789');
    vi.stubEnv('CONVEX_CLOUD_URL', 'https://agile-bee-397.convex.cloud');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const out = await fetchHourlyRows(
      'forecast',
      new URLSearchParams(),
      [{ lat: 44, lng: -71 }],
      93,
      async () => {},
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(out).toMatchObject({ failed: 1, lastErrorClass: 'not sent' });
    vi.unstubAllEnvs();
  });
});
