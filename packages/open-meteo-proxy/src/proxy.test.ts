import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  OPEN_METEO_ENDPOINT_PATHS,
  OPEN_METEO_ENDPOINT_URLS,
  OPEN_METEO_PROXY_KEY_HEADER,
  OPEN_METEO_PROXY_KEY_MIN,
  OPEN_METEO_PROXY_MARK_HEADER,
} from '@skating/core';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import worker, {
  type Deps,
  handle,
  KEY_HEADER,
  KEY_MIN,
  keysMatch,
  MARK_HEADER,
  MAX_QUERY_CHARS,
  ROUTES,
  USER_AGENT,
} from './proxy';

// A test key, not a secret: generated here, used only against stubs and a loopback stand-in.
const KEY = `${'k'.repeat(24)}0123456789abcdef`;
const ENV = { OPEN_METEO_PROXY_KEY: KEY };
const BASE = 'https://proxy.example.test';
const QUERY = 'latitude=44.1&longitude=-72.2&hourly=temperature_2m&past_days=3';

/** A stub upstream that records every call; anything it is asked answers 200 `{}`. */
function stubDeps(answer: () => Response | Promise<Response> = () => Response.json({})) {
  const calls: { url: string; init: RequestInit }[] = [];
  const deps: Deps = {
    routes: ROUTES,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answer();
    },
    timeoutMs: 1_000,
  };
  return { deps, calls };
}

function get(
  path: string,
  headers: Record<string, string> = { [KEY_HEADER]: KEY },
  method = 'GET',
) {
  return new Request(`${BASE}${path}`, { method, headers });
}

async function reasonOf(res: Response): Promise<string> {
  return ((await res.json()) as { reason: string }).reason;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Worker and the app agree', () => {
  test('on the two paths, their upstreams, the header names and the key length', () => {
    expect(ROUTES).toEqual({
      [OPEN_METEO_ENDPOINT_PATHS.forecast]: OPEN_METEO_ENDPOINT_URLS.forecast,
      [OPEN_METEO_ENDPOINT_PATHS.archive]: OPEN_METEO_ENDPOINT_URLS.archive,
    });
    expect(KEY_HEADER).toBe(OPEN_METEO_PROXY_KEY_HEADER);
    expect(MARK_HEADER).toBe(OPEN_METEO_PROXY_MARK_HEADER);
    expect(KEY_MIN).toBe(OPEN_METEO_PROXY_KEY_MIN);
    // Only Open-Meteo's two hosts, over https.
    for (const target of Object.values(ROUTES)) {
      expect(new URL(target).protocol).toBe('https:');
      expect(['api.open-meteo.com', 'archive-api.open-meteo.com']).toContain(new URL(target).host);
    }
  });
});

describe('refusals contact nothing', () => {
  test('a Worker with no key, or a short one, forwards nothing', async () => {
    for (const env of [
      {},
      { OPEN_METEO_PROXY_KEY: '' },
      { OPEN_METEO_PROXY_KEY: 'x'.repeat(31) },
    ]) {
      const { deps, calls } = stubDeps();
      const res = await handle(get(`/v1/forecast?${QUERY}`), env, deps);
      expect(res.status).toBe(500);
      expect(res.headers.get(MARK_HEADER)).toBe('refused');
      expect(await reasonOf(res)).toBe('proxy not configured');
      expect(calls).toHaveLength(0);
    }
  });

  test('a missing or wrong key is 401, and the body never echoes either key', async () => {
    const wrong: Record<string, string>[] = [
      {},
      { [KEY_HEADER]: '' },
      { [KEY_HEADER]: `${KEY}x` },
      { [KEY_HEADER]: KEY.slice(0, -1) },
      { [KEY_HEADER]: KEY.toUpperCase() },
      { authorization: `Bearer ${KEY}` },
      { 'x-om-proxy-key-2': KEY },
    ];
    for (const headers of wrong) {
      const { deps, calls } = stubDeps();
      const res = await handle(get(`/v1/forecast?${QUERY}`, headers), ENV, deps);
      expect(res.status).toBe(401);
      expect(res.headers.get(MARK_HEADER)).toBe('refused');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await res.text();
      expect(body).not.toContain(KEY);
      expect(body).toContain('missing or wrong key');
      expect(calls).toHaveLength(0);
    }
  });

  test('the key is checked before the method or the path, so a probe learns nothing', async () => {
    const { deps, calls } = stubDeps();
    expect((await handle(get('/nope', {}, 'POST'), ENV, deps)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  test('anything but GET is 405, with Allow: GET', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const { deps, calls } = stubDeps();
      const res = await handle(get(`/v1/forecast?${QUERY}`, undefined, method), ENV, deps);
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET');
      expect(calls).toHaveLength(0);
    }
  });

  test('every path but the two, however spelled, is 404', async () => {
    const hostile = [
      '/',
      '/v1',
      '/v1/',
      '/v1/forecast/',
      '/v1/forecast/x',
      '/v1/archive/',
      '/V1/forecast',
      '/v1/Forecast',
      '//v1/forecast',
      '/v1//forecast',
      '/v1%2Fforecast',
      '/v1%2fforecast',
      '/%2Fv1/forecast',
      '/v1/forecast%00',
      '/v1/forecast%20',
      '/v1/forecast;x',
      '/v1/air-quality',
      '/v1/elevation',
      '/v1/search',
      '/https://evil.example/v1/forecast',
      '/http:/evil.example/v1/forecast',
      '/api.open-meteo.com/v1/forecast',
      '/@evil.example/v1/forecast',
      '/v1/forecast@evil.example',
      '/v1/forecast/..%2F..%2Fx',
      '/v1/förecast',
      '/constructor',
      '/__proto__',
      '/toString',
      '/hasOwnProperty',
    ];
    for (const path of hostile) {
      const { deps, calls } = stubDeps();
      const res = await handle(get(path), ENV, deps);
      expect(res.status, path).toBe(404);
      expect(calls, path).toHaveLength(0);
    }
  });

  test('a query past the cap is 414; one at the cap goes', async () => {
    const at = `/v1/forecast?${'a'.repeat(MAX_QUERY_CHARS - 1)}`; // `?` + 4,095
    const past = `/v1/forecast?${'a'.repeat(MAX_QUERY_CHARS)}`;
    const ok = stubDeps();
    expect((await handle(get(at), ENV, ok.deps)).status).toBe(200);
    expect(ok.calls).toHaveLength(1);
    const no = stubDeps();
    expect((await handle(get(past), ENV, no.deps)).status).toBe(414);
    expect(no.calls).toHaveLength(0);
  });

  test('an unreadable request URL is 400', async () => {
    const { deps, calls } = stubDeps();
    const request = {
      headers: new Headers({ [KEY_HEADER]: KEY }),
      method: 'GET',
      url: 'not a url',
    };
    const res = await handle(request as unknown as Request, ENV, deps);
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('what is forwarded', () => {
  test('only the table’s URL and the caller’s query; none of the caller’s headers', async () => {
    const { deps, calls } = stubDeps();
    const res = await handle(
      new Request(`http://evil.example:8080/v1/archive?${QUERY}#frag`, {
        headers: {
          [KEY_HEADER]: KEY,
          host: 'evil.example',
          cookie: 'session=abc',
          authorization: 'Bearer abc',
          'x-forwarded-for': '203.0.113.9',
          'x-forwarded-host': 'evil.example',
          'user-agent': 'Gli/1.0 someone@example.com',
          'cf-connecting-ip': '203.0.113.9',
        },
      }),
      ENV,
      deps,
    );
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`https://archive-api.open-meteo.com/v1/archive?${QUERY}`);
    expect(call?.init.headers).toEqual({ accept: 'application/json', 'user-agent': USER_AGENT });
    expect(call?.init.method).toBe('GET');
    expect(call?.init.redirect).toBe('manual');
    expect(call?.init.cache).toBe('no-store');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(USER_AGENT).not.toMatch(/gli|skating|teagan|@/i);
  });

  test('property: any query on an allowed path reaches only that path’s upstream host', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('/v1/forecast', '/v1/archive'),
        fc.string({ maxLength: 300, unit: 'grapheme' }),
        async (path, raw) => {
          const { deps, calls } = stubDeps();
          const query = new URLSearchParams({ q: raw, url: `https://evil.example/${raw}` });
          const res = await handle(get(`${path}?${query.toString()}`), ENV, deps);
          expect(res.status).toBe(200);
          expect(calls).toHaveLength(1);
          const sent = new URL(calls[0]?.url ?? '');
          const target = new URL(ROUTES[path] as string);
          expect(sent.origin).toBe(target.origin);
          expect(sent.pathname).toBe(target.pathname);
          expect(sent.username + sent.password + sent.hash).toBe('');
        },
      ),
      { numRuns: 200 },
    );
  });

  test('property: a path that is not exactly one of the two contacts nothing', async () => {
    const segment = fc.string({
      maxLength: 12,
      unit: fc.constantFrom('v', '1', 'f', '/', '%', '2', 'F', '.', '@', ':', 'a', 'é'),
    });
    await fc.assert(
      fc.asyncProperty(segment, async (tail) => {
        const path = `/${tail}`;
        const { deps, calls } = stubDeps();
        const res = await handle(get(path), ENV, deps);
        const normalized = new URL(`${BASE}${path}`).pathname;
        if (Object.hasOwn(ROUTES, normalized)) {
          // Only a spelling the URL parser itself reduces to an exact key (`/v1/x/../forecast`).
          expect(calls[0]?.url.startsWith(`${ROUTES[normalized]}`)).toBe(true);
        } else {
          expect(res.status).toBe(404);
          expect(calls).toHaveLength(0);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('what is answered', () => {
  test('Open-Meteo’s status, body and rate-limit headers, unchanged; nothing else of theirs', async () => {
    const body =
      '{"error":true,"reason":"Hourly API request limit exceeded. Please try again in the next hour."}';
    const { deps } = stubDeps(
      () =>
        new Response(body, {
          status: 429,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'retry-after': '1800',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '0',
            'set-cookie': 'tracker=1',
            server: 'nginx',
          },
        }),
    );
    const res = await handle(get(`/v1/forecast?${QUERY}`), ENV, deps);
    expect(res.status).toBe(429);
    expect(await res.text()).toBe(body);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('retry-after')).toBe('1800');
    expect(res.headers.get('x-ratelimit-limit')).toBe('5000');
    expect(res.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('server')).toBeNull();
    expect(res.headers.get(MARK_HEADER)).toBe('relayed');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  test('an upstream redirect is never followed or relayed', async () => {
    const { deps } = stubDeps(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
    );
    const res = await handle(get(`/v1/forecast?${QUERY}`), ENV, deps);
    expect(res.status).toBe(502);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get(MARK_HEADER)).toBe('error');
  });

  test('an upstream that throws is 502; one that times out is 504', async () => {
    const unreachable = stubDeps(() => {
      throw new TypeError('fetch failed');
    });
    const a = await handle(get(`/v1/forecast?${QUERY}`), ENV, unreachable.deps);
    expect(a.status).toBe(502);
    expect(a.headers.get(MARK_HEADER)).toBe('error');
    const slow = stubDeps(() => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    });
    const b = await handle(get(`/v1/forecast?${QUERY}`), ENV, slow.deps);
    expect(b.status).toBe(504);
    expect(await reasonOf(b)).toMatch(/in time/);
    const aborted = stubDeps(() => {
      throw new DOMException('aborted', 'AbortError');
    });
    expect((await handle(get(`/v1/forecast?${QUERY}`), ENV, aborted.deps)).status).toBe(504);
    const odd = stubDeps(() => {
      throw null;
    });
    expect((await handle(get(`/v1/forecast?${QUERY}`), ENV, odd.deps)).status).toBe(502);
  });

  test('a real timeout: an upstream that never answers is cut off at the deadline', async () => {
    const deps: Deps = {
      routes: ROUTES,
      fetch: (_url, init) =>
        new Promise((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
      timeoutMs: 20,
    };
    const res = await handle(get(`/v1/forecast?${QUERY}`), ENV, deps);
    expect(res.status).toBe(504);
  });

  test('the deadline is for the answer to begin: once it has, a slow body is never cut off', async () => {
    const { deps, calls } = stubDeps();
    const res = await handle(get(`/v1/forecast?${QUERY}`), ENV, { ...deps, timeoutMs: 20 });
    expect(res.status).toBe(200);
    // Well past the deadline, the upstream request (and so its streaming body) is still live.
    await new Promise((r) => setTimeout(r, 60));
    expect(calls[0]?.init.signal?.aborted).toBe(false);
  });
});

describe('keysMatch', () => {
  test('every byte counts: a thousand near-miss keys, none accepted', async () => {
    // Fixed inputs, so deterministic: a check reading only part of the digest accepts ~1 in 256.
    for (let i = 0; i < 1_000; i++) {
      expect(await keysMatch(`${KEY}${i}`, KEY)).toBe(false);
      expect(await keysMatch(KEY.slice(0, -1) + String.fromCharCode(33 + (i % 90)), KEY)).toBe(
        KEY.at(-1) === String.fromCharCode(33 + (i % 90)),
      );
    }
  });

  test('property: equal exactly when the strings are equal', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.string(), async (a, b) => {
        expect(await keysMatch(a, b)).toBe(a === b);
        expect(await keysMatch(a, a)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe('the default export', () => {
  test('forwards through the global fetch to the real table', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url);
      return Response.json({ ok: 1 });
    });
    const res = await worker.fetch(get(`/v1/forecast?${QUERY}`), ENV);
    expect(res.status).toBe(200);
    expect(seen).toEqual([`https://api.open-meteo.com/v1/forecast?${QUERY}`]);
  });
});

/**
 * **Against a local stand-in origin** — a real HTTP server on loopback and the real `fetch`, with the
 * table pointed at it (a test's table: the Worker's own is fixed to Open-Meteo). Nothing leaves
 * this machine.
 */
describe('against a local stand-in origin', () => {
  let server: Server;
  let origin = '';
  const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
  let reply: { status: number; body: string; headers: Record<string, string> } = {
    status: 200,
    body: '{}',
    headers: {},
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({ url: req.url ?? '', headers: req.headers });
      res.writeHead(reply.status, reply.headers);
      res.end(reply.body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const deps = (): Deps => ({
    routes: { '/v1/forecast': `${origin}/v1/forecast`, '/v1/archive': `${origin}/v1/archive` },
    fetch: (url, init) => fetch(url, init),
    timeoutMs: 5_000,
  });

  test('an allowed request is forwarded, and its answer comes back intact', async () => {
    seen.length = 0;
    reply = {
      status: 200,
      body: '{"hourly":{"time":[1,2]}}',
      headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999' },
    };
    const res = await handle(
      get(`/v1/archive?${QUERY}`, {
        [KEY_HEADER]: KEY,
        cookie: 'a=b',
        'x-forwarded-for': '1.2.3.4',
      }),
      ENV,
      deps(),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"hourly":{"time":[1,2]}}');
    expect(res.headers.get('x-ratelimit-remaining')).toBe('4999');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(`/v1/archive?${QUERY}`);
    expect(seen[0]?.headers['user-agent']).toBe(USER_AGENT);
    expect(seen[0]?.headers[KEY_HEADER]).toBeUndefined();
    expect(seen[0]?.headers.cookie).toBeUndefined();
    expect(seen[0]?.headers['x-forwarded-for']).toBeUndefined();
    expect(JSON.stringify(seen[0]?.headers)).not.toContain(KEY);
  });

  test('a 429 with Open-Meteo’s reason and Retry-After is passed through', async () => {
    seen.length = 0;
    const body =
      '{"error":true,"reason":"Hourly API request limit exceeded. Please try again in the next hour."}';
    reply = {
      status: 429,
      body,
      headers: { 'content-type': 'application/json', 'retry-after': '1800' },
    };
    const res = await handle(get(`/v1/forecast?${QUERY}`), ENV, deps());
    expect(res.status).toBe(429);
    expect(await res.text()).toBe(body);
    expect(res.headers.get('retry-after')).toBe('1800');
    expect(seen).toHaveLength(1);
  });

  test('a wrong key, a disallowed path and a disallowed method never reach it', async () => {
    seen.length = 0;
    reply = { status: 200, body: '{}', headers: {} };
    expect((await handle(get(`/v1/forecast?${QUERY}`, {}), ENV, deps())).status).toBe(401);
    expect((await handle(get('/v1/elevation?latitude=1'), ENV, deps())).status).toBe(404);
    expect((await handle(get('/v1/forecast', undefined, 'POST'), ENV, deps())).status).toBe(405);
    expect(seen).toHaveLength(0);
  });
});
