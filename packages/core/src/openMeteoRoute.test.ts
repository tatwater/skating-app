import fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import {
  isLocalDeployment,
  isLoopbackHttp,
  OPEN_METEO_ENDPOINT_URLS,
  OPEN_METEO_PROXY_KEY_HEADER,
  OPEN_METEO_REFUSAL_CHARS,
  type OpenMeteoEndpoint,
  openMeteoLimitScope,
  openMeteoReason,
  openMeteoRefusalText,
  openMeteoRoute,
  parseRetryAfter,
  readOpenMeteoRefusal,
  standInBase,
} from './openMeteoRoute';

// A test key, not a secret.
const KEY = 'test-key-0123456789abcdef0123456789';
const CLOUD = 'https://agile-bee-397.convex.cloud';
const PROXY = 'https://open-meteo-proxy.example.workers.dev';

describe('openMeteoRoute', () => {
  test('unset (or blank) is direct, to the real URL, with no headers — as before the Worker', () => {
    for (const proxyUrl of [undefined, '', '   ']) {
      for (const endpoint of ['forecast', 'archive'] as const) {
        expect(openMeteoRoute(endpoint, { proxyUrl, deployment: CLOUD })).toEqual({
          via: 'direct',
          url: OPEN_METEO_ENDPOINT_URLS[endpoint],
          headers: {},
        });
      }
    }
    // A key alone routes nothing: the URL is what turns the Worker on.
    expect(openMeteoRoute('forecast', { proxyKey: KEY, deployment: CLOUD }).via).toBe('direct');
  });

  test('set, it is the Worker, at the provider’s own path, with the key in its header', () => {
    expect(
      openMeteoRoute('forecast', { proxyUrl: PROXY, proxyKey: KEY, deployment: CLOUD }),
    ).toEqual({
      via: 'proxy',
      url: `${PROXY}/v1/forecast`,
      headers: { [OPEN_METEO_PROXY_KEY_HEADER]: KEY },
    });
    // Trailing slashes are fine; a path is not (the Worker serves its two paths at its root).
    expect(
      openMeteoRoute('archive', { proxyUrl: `${PROXY}//`, proxyKey: KEY, deployment: CLOUD }),
    ).toMatchObject({ via: 'proxy', url: `${PROXY}/v1/archive` });
    expect(
      openMeteoRoute('archive', { proxyUrl: `${PROXY}/om`, proxyKey: KEY, deployment: CLOUD }),
    ).toEqual({
      via: 'misconfigured',
      problem: 'OPEN_METEO_PROXY_URL must be the Worker’s bare address, with no path',
    });
    expect(
      openMeteoRoute('archive', { proxyUrl: ` ${PROXY} `, proxyKey: KEY, deployment: CLOUD }),
    ).toMatchObject({ via: 'proxy', url: `${PROXY}/v1/archive` });
  });

  test('set wrong is a misconfiguration — never quietly direct — and never names the key', () => {
    const cases: [string, string | undefined, RegExp][] = [
      ['not a url', KEY, /is not a URL/],
      ['http://open-meteo-proxy.example.workers.dev', KEY, /must be an https URL/],
      ['ftp://example.com', KEY, /must be an https URL/],
      ['http://127.0.0.1:8787', KEY, /must be an https URL/], // loopback, but a cloud deployment
      ['https://user:pw@proxy.example', KEY, /user or password/],
      ['https://user@proxy.example', KEY, /user or password/],
      ['https://proxy.example/?a=1', KEY, /query or fragment/],
      ['https://proxy.example/?', KEY, /query or fragment/],
      ['https://proxy.example/#x', KEY, /query or fragment/],
      [PROXY, undefined, /OPEN_METEO_PROXY_KEY is not/],
      [PROXY, '', /OPEN_METEO_PROXY_KEY is not/],
      [PROXY, 'short', /at least 32/],
      [PROXY, `${KEY} with spaces`, /visible ASCII/],
      [PROXY, `${KEY}é`, /visible ASCII/],
    ];
    for (const [proxyUrl, proxyKey, problem] of cases) {
      const route = openMeteoRoute('forecast', { proxyUrl, proxyKey, deployment: CLOUD });
      expect(route.via, proxyUrl).toBe('misconfigured');
      if (route.via === 'misconfigured') {
        expect(route.problem).toMatch(problem);
        expect(route.problem).not.toContain(KEY);
      }
    }
  });

  test('a loopback http Worker is accepted only on a local deployment (the stand-in’s guard)', () => {
    for (const deployment of [undefined, '', 'http://127.0.0.1:3210']) {
      expect(
        openMeteoRoute('forecast', {
          proxyUrl: 'http://127.0.0.1:8787',
          proxyKey: KEY,
          deployment,
        }),
      ).toMatchObject({ via: 'proxy', url: 'http://127.0.0.1:8787/v1/forecast' });
    }
    for (const deployment of [CLOUD, 'https://127.0.0.1:3210', 'http://example.com']) {
      expect(
        openMeteoRoute('forecast', { proxyUrl: 'http://127.0.0.1:8787', proxyKey: KEY, deployment })
          .via,
      ).toBe('misconfigured');
    }
    // Not loopback: refused even locally.
    expect(
      openMeteoRoute('forecast', { proxyUrl: 'http://192.168.1.2:8787', proxyKey: KEY }).via,
    ).toBe('misconfigured');
  });

  test('a local stand-in goes first, on a local deployment only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      openMeteoRoute('archive', {
        standIn: 'http://127.0.0.1:9000/',
        proxyUrl: PROXY,
        proxyKey: KEY,
      }),
    ).toEqual({ via: 'standIn', url: 'http://127.0.0.1:9000/v1/archive', headers: {} });
    // On a cloud deployment the stand-in is ignored (and named), and the Worker takes over.
    expect(
      openMeteoRoute('forecast', {
        standIn: 'http://127.0.0.1:9000',
        proxyUrl: PROXY,
        proxyKey: KEY,
        deployment: CLOUD,
      }).via,
    ).toBe('proxy');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('OPEN_METEO_BASE_URL'));
    warn.mockRestore();
  });

  test('property: on a cloud deployment a request goes only to Open-Meteo or an https Worker', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hostile = fc.oneof(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.string(),
      fc.constantFrom(
        'http://127.0.0.1:8787',
        'http://localhost',
        'http://[::1]:1',
        'HTTP://127.0.0.1',
        'https://u:p@x.example',
        'https://x.example\\@evil.example',
        'javascript:alert(1)',
        'data:text/plain,hi',
        'file:///etc/passwd',
        'https://xn--nxasmq6b.example',
        'https://ä.example',
        'https://x.example:8443',
        '//evil.example',
      ),
    );
    fc.assert(
      fc.property(
        fc.constantFrom<OpenMeteoEndpoint>('forecast', 'archive'),
        fc.option(hostile, { nil: undefined }),
        fc.option(fc.oneof(fc.constant(KEY), fc.string()), { nil: undefined }),
        fc.option(hostile, { nil: undefined }),
        (endpoint, proxyUrl, proxyKey, standIn) => {
          const route = openMeteoRoute(endpoint, {
            proxyUrl,
            proxyKey,
            standIn,
            deployment: CLOUD,
          });
          if (route.via === 'misconfigured') return;
          expect(route.via).not.toBe('standIn');
          const url = new URL(route.url);
          expect(url.protocol).toBe('https:');
          expect(url.username + url.password + url.search + url.hash).toBe('');
          if (route.via === 'direct') {
            expect(route.url).toBe(OPEN_METEO_ENDPOINT_URLS[endpoint]);
            expect(route.headers).toEqual({});
          } else {
            expect(
              route.url.endsWith(endpoint === 'forecast' ? '/v1/forecast' : '/v1/archive'),
            ).toBe(true);
            expect(route.headers[OPEN_METEO_PROXY_KEY_HEADER]).toBe(proxyKey);
          }
        },
      ),
      { numRuns: 500 },
    );
    warn.mockRestore();
  });
});

describe('the loopback guard', () => {
  test('isLoopbackHttp: plain http on 127.0.0.1, localhost or ::1, nothing else', () => {
    for (const ok of [
      'http://127.0.0.1:1',
      'http://localhost',
      'http://[::1]:9',
      'HTTP://LOCALHOST',
    ]) {
      expect(isLoopbackHttp(ok), ok).toBe(true);
    }
    for (const no of [
      'https://127.0.0.1',
      'http://localhost.evil.example',
      'http://127.0.0.1.nip.io',
      'http://127.0.0.1@evil.example',
      'http://evil.example#@127.0.0.1',
      'nope',
    ]) {
      expect(isLoopbackHttp(no), no).toBe(false);
    }
  });

  test('isLocalDeployment: unset, blank or a loopback URL', () => {
    expect(isLocalDeployment(undefined)).toBe(true);
    expect(isLocalDeployment('')).toBe(true);
    expect(isLocalDeployment('http://127.0.0.1:3210')).toBe(true);
    expect(isLocalDeployment(CLOUD)).toBe(false);
  });

  test('standInBase rebuilds the base from its parts', () => {
    expect(standInBase(undefined, undefined, 'X')).toBeNull();
    expect(standInBase('', undefined, 'X')).toBeNull();
    expect(standInBase('http://127.0.0.1:9/a/?q=1#f', undefined, 'X')).toBe('http://127.0.0.1:9/a');
  });
});

describe('what a refusal said', () => {
  const headers = (h: Record<string, string>) => new Headers(h);
  const hourly =
    '{"error":true,"reason":"Hourly API request limit exceeded. Please try again in the next hour."}';

  test('Open-Meteo’s reason, its scope, and its Retry-After and X-RateLimit-* headers', () => {
    const r = readOpenMeteoRefusal(
      429,
      headers({
        'retry-after': '1800',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '0',
        'set-cookie': 'nope=1',
      }),
      hourly,
      'direct',
      0,
    );
    expect(r).toEqual({
      status: 429,
      reason: 'Hourly API request limit exceeded. Please try again in the next hour.',
      scope: 'hourly',
      retryAfterMs: 1_800_000,
      headers: ['Retry-After 1800', 'x-ratelimit-limit 5000', 'x-ratelimit-remaining 0'],
      answeredBy: 'openMeteo',
    });
    expect(openMeteoRefusalText(r)).toBe(
      'Open-Meteo answered HTTP 429: Hourly API request limit exceeded. Please try again in the next hour. · Retry-After 1800 · x-ratelimit-limit 5000 · x-ratelimit-remaining 0',
    );
  });

  test('at most four headers, each value tidied and cut', () => {
    const r = readOpenMeteoRefusal(
      429,
      headers({
        'retry-after': '1',
        'x-ratelimit-a': 'x'.repeat(100),
        'x-ratelimit-b': '2',
        'x-ratelimit-c': '3',
        'x-ratelimit-d': '4',
      }),
      '',
      'direct',
      0,
    );
    expect(r.headers).toHaveLength(4);
    expect(r.headers[1]).toBe(`x-ratelimit-a ${'x'.repeat(40)}…`);
    expect(r.reason).toBeNull();
    expect(openMeteoRefusalText(r)).toMatch(/^Open-Meteo answered HTTP 429 · Retry-After 1/);
  });

  test('who answered, through the Worker: relayed, refused, its error, or Cloudflare itself', () => {
    const through = (mark: string | null, status: number, body = '') =>
      readOpenMeteoRefusal(
        status,
        headers(mark === null ? {} : { 'x-om-proxy': mark }),
        body,
        'proxy',
        0,
      );
    const refused = through('refused', 401, '{"error":true,"reason":"missing or wrong key"}');
    expect(refused.answeredBy).toBe('proxy');
    expect(openMeteoRefusalText(refused)).toBe(
      'The proxy turned the request away (HTTP 401): missing or wrong key',
    );
    const err = through(
      'error',
      504,
      '{"error":true,"reason":"Open-Meteo did not answer in time"}',
    );
    expect(openMeteoRefusalText(err)).toBe(
      'The proxy couldn’t get an answer from Open-Meteo (HTTP 504): Open-Meteo did not answer in time',
    );
    expect(openMeteoRefusalText(through('relayed', 429, hourly))).toMatch(
      /^Open-Meteo answered HTTP 429: Hourly/,
    );
    expect(openMeteoRefusalText(through(null, 429))).toBe(
      'The proxy’s platform answered HTTP 429 (not Open-Meteo)',
    );
    // Direct, a Worker's mark means nothing: it can't be the Worker.
    expect(
      readOpenMeteoRefusal(401, headers({ 'x-om-proxy': 'refused' }), '', 'direct', 0).answeredBy,
    ).toBe('openMeteo');
  });

  test('openMeteoReason reads only a JSON reason, tidied and bounded', () => {
    expect(openMeteoReason(hourly)).toMatch(/^Hourly API/);
    expect(openMeteoReason('<html>502</html>')).toBeNull();
    expect(openMeteoReason('null')).toBeNull();
    expect(openMeteoReason('"x"')).toBeNull();
    expect(openMeteoReason('{"reason":5}')).toBeNull();
    expect(openMeteoReason('{"reason":"  \\u0000 "}')).toBeNull();
    expect(openMeteoReason('{"reason":"a\\nb\\u0007c\\u0085d"}')).toBe('a b c d');
    expect(openMeteoReason(JSON.stringify({ reason: 'x'.repeat(500) }))?.length).toBe(
      OPEN_METEO_REFUSAL_CHARS + 1,
    );
    // Never cut through a surrogate pair.
    const emoji = JSON.stringify({ reason: `${'x'.repeat(OPEN_METEO_REFUSAL_CHARS - 1)}😀😀` });
    expect(openMeteoReason(emoji)).toBe(`${'x'.repeat(OPEN_METEO_REFUSAL_CHARS - 1)}…`);
  });

  test('property: a reason is never longer than the cap (plus its ellipsis) and holds no control character', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 1000, unit: 'binary' }), (raw) => {
        const r = openMeteoReason(JSON.stringify({ reason: raw }));
        if (r === null) return;
        expect(r.length).toBeLessThanOrEqual(OPEN_METEO_REFUSAL_CHARS + 1);
        // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting there are none.
        expect(r).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
      }),
    );
  });

  test('openMeteoLimitScope names the limit a reason says', () => {
    expect(openMeteoLimitScope('Minutely API request limit exceeded')).toBe('minutely');
    expect(openMeteoLimitScope('Daily API request limit exceeded')).toBe('daily');
    expect(openMeteoLimitScope('MONTHLY limit')).toBe('monthly');
    expect(openMeteoLimitScope('Too many')).toBeNull();
    expect(openMeteoLimitScope(null)).toBeNull();
  });

  test('parseRetryAfter: seconds, an HTTP date, or nothing', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    expect(parseRetryAfter('30', now)).toBe(30_000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Sat, 28 Nov 2026 12:01:00 GMT', now)).toBe(60_000);
    expect(parseRetryAfter('Sat, 28 Nov 2026 11:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeNull();
    expect(parseRetryAfter('-5', now)).toBeNull();
    expect(parseRetryAfter('1.5', now)).toBeNull();
    expect(parseRetryAfter('2027', now)).toBe(2_027_000); // digits are seconds, never a year
    expect(parseRetryAfter('2027-01-01', now)).toBeNull(); // no letters: not read as a date
    expect(parseRetryAfter('', now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter(undefined, now)).toBeNull();
  });
});
