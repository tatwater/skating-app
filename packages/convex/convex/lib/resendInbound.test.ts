/**
 * **Fetching a received email** (`lib/resendInbound`): one `GET` by a validated id, with the inbound
 * key, bounded at a megabyte, every failure a class — and the key never in anything it answers.
 * `fetch` is stubbed; nothing reaches the provider.
 */

import { INBOUND_FETCH_MAX_BYTES } from '@skating/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { dmarcOf, fetchReceivedEmail, parseReceivedEmail } from './resendInbound';

const KEY = 're_test_inbound_key_never_leaks';
const ID = '4ef9a417-02e9-4d39-ad75-9611e0fcc33c';

let calls: { url: string; init: RequestInit | undefined }[] = [];
let respond: () => Response | Promise<Response> = () => Response.json({});
/** A 429's waits, recorded rather than slept. */
let slept: number[] = [];
const sleep = async (ms: number) => {
  slept.push(ms);
};

beforeEach(() => {
  calls = [];
  slept = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return respond();
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A body streamed in chunks, as a real answer arrives. */
const streamed = (chunks: string[], headers: Record<string, string> = {}) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    }),
    { headers },
  );

describe('fetchReceivedEmail', () => {
  test('one GET to the receiving API by id, inline images as cid references, the key as a bearer', async () => {
    respond = () =>
      Response.json({
        text: 'Hello',
        html: '<p>Hello</p>',
        // Resend's documented shape: the bare address at the top level, the name in `headers.from`.
        headers: { 'In-Reply-To': '<a@x.test>', from: 'Sam <sam@example.test>' },
        subject: 'Hi',
        from: 'sam@example.test',
        message_id: '<m@x.test>',
        authentication: { dmarc: 'pass' },
        attachments: [{ filename: 'a.png', content_type: 'image/png', size: 3 }],
      });
    const got = await fetchReceivedEmail(ID, KEY);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://api.resend.com/emails/receiving/${ID}?html_format=cid`);
    expect(calls[0]?.init?.method).toBe('GET');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(got).toEqual({
      ok: true,
      email: {
        text: 'Hello',
        html: '<p>Hello</p>',
        headers: { 'in-reply-to': '<a@x.test>', from: 'Sam <sam@example.test>' },
        subject: 'Hi',
        from: 'sam@example.test',
        messageId: '<m@x.test>',
        dmarc: 'pass',
        attachments: [
          { filename: 'a.png', contentType: 'image/png', size: 3, contentDisposition: null },
        ],
      },
    });
  });

  test('a redirect is never followed: asked for as an error, a 3xx is a class and nothing more is fetched', async () => {
    respond = () => new Response('', { status: 200 });
    await fetchReceivedEmail(ID, KEY, { sleep });
    expect(calls[0]?.init?.redirect).toBe('error');
    calls = [];
    respond = () =>
      new Response('', { status: 302, headers: { location: 'https://elsewhere.example/steal' } });
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toEqual({
      ok: false,
      error: 'http',
      status: 302,
    });
    expect(calls).toHaveLength(1);
    expect(calls.map((c) => c.url).join(' ')).not.toContain('elsewhere');
    // What a real fetch does with `redirect: 'error'`: it throws, which is a network failure.
    respond = () => Promise.reject(new TypeError('fetch failed: redirect'));
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toEqual({ ok: false, error: 'network' });
  });

  test('reads the deployment’s key when none is passed; with none set, nothing is fetched', async () => {
    vi.stubEnv('RESEND_INBOUND_API_KEY', KEY);
    await fetchReceivedEmail(ID);
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    vi.stubEnv('RESEND_INBOUND_API_KEY', '');
    calls = [];
    expect(await fetchReceivedEmail(ID)).toEqual({ ok: false, error: 'unconfigured' });
    expect(calls).toEqual([]);
  });

  test('an id that is not one is refused before any URL is built', async () => {
    for (const id of ['id/../../domains', 'a/b', 'a?x=1', '', 'x'.repeat(200)]) {
      expect(await fetchReceivedEmail(id, KEY)).toEqual({ ok: false, error: 'badId' });
    }
    expect(calls).toEqual([]);
  });

  test('each failure is a class, and none carries the key or the answer', async () => {
    const cases: [() => Response | Promise<Response>, unknown][] = [
      [() => new Response(`no ${KEY}`, { status: 404 }), { ok: false, error: 'notFound' }],
      [
        () => new Response('', { status: 429, headers: { 'retry-after': '12' } }),
        { ok: false, error: 'rateLimited', retryAfterMs: 12_000 },
      ],
      [
        () => new Response('', { status: 429 }),
        { ok: false, error: 'rateLimited', retryAfterMs: null },
      ],
      [
        () => new Response('', { status: 429, headers: { 'retry-after': 'soon' } }),
        { ok: false, error: 'rateLimited', retryAfterMs: null },
      ],
      [() => new Response(KEY, { status: 401 }), { ok: false, error: 'http', status: 401 }],
      [() => new Response('', { status: 503 }), { ok: false, error: 'http', status: 503 }],
      [() => Promise.reject(new Error(`boom ${KEY}`)), { ok: false, error: 'network' }],
      [() => new Response('not json'), { ok: false, error: 'malformed' }],
      [() => Response.json([1]), { ok: false, error: 'malformed' }],
      [() => Response.json(null), { ok: false, error: 'malformed' }],
    ];
    for (const [answer, expected] of cases) {
      respond = answer;
      const got = await fetchReceivedEmail(ID, KEY, { sleep });
      expect(got).toEqual(expected);
      expect(JSON.stringify(got)).not.toContain(KEY);
    }
  });

  test('a 429 is waited out and tried again: the provider’s wait honored up to five seconds, then rateLimited', async () => {
    const queue: (() => Response)[] = [
      () => new Response('', { status: 429, headers: { 'retry-after': '2' } }),
      () => Response.json({ text: 'Hello' }),
    ];
    respond = () => (queue.shift() as () => Response)();
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    expect(slept).toEqual([2_000]);
    // Every try limited: three tries, two waits — a long Retry-After cut, none at a second — and the
    // provider's own wait handed back for the ingest to put the email off by.
    calls = [];
    slept = [];
    const waits = ['600', null];
    respond = () => {
      const after = waits.shift();
      return new Response('', {
        status: 429,
        headers: after === undefined || after === null ? {} : { 'retry-after': after },
      });
    };
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toEqual({
      ok: false,
      error: 'rateLimited',
      retryAfterMs: null,
    });
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([5_000, 1_000]);
  });

  test('a 429’s wait sleeps on a timer by default, and the try’s timeout never runs into it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const queue: (() => Response)[] = [
      () => new Response('', { status: 429, headers: { 'retry-after': '1' } }),
      () => Response.json({ text: 'Hello' }),
    ];
    respond = () => (queue.shift() as () => Response)();
    const pending = fetchReceivedEmail(ID, KEY);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.init?.signal?.aborted).toBe(false);
  });

  test('Retry-After as an HTTP date is a wait from now, never negative', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-14T15:00:00Z'));
    respond = () =>
      new Response('', {
        status: 429,
        headers: { 'retry-after': 'Mon, 14 Dec 2026 15:00:30 GMT' },
      });
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toMatchObject({ retryAfterMs: 30_000 });
    respond = () =>
      new Response('', {
        status: 429,
        headers: { 'retry-after': 'Mon, 14 Dec 2026 14:00:00 GMT' },
      });
    slept = [];
    expect(await fetchReceivedEmail(ID, KEY, { sleep })).toMatchObject({ retryAfterMs: 0 });
    // A wait of nothing is not taken at its word: the default second, so three tries never land at once.
    expect(slept).toEqual([1_000, 1_000]);
  });

  test('past a megabyte it is tooLarge: by its declared length before reading, or by its stream', async () => {
    respond = () =>
      new Response('{}', { headers: { 'content-length': String(INBOUND_FETCH_MAX_BYTES + 1) } });
    expect(await fetchReceivedEmail(ID, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    const half = 'x'.repeat(INBOUND_FETCH_MAX_BYTES / 2);
    respond = () => streamed([half, half, 'x']);
    expect(await fetchReceivedEmail(ID, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    // At exactly the cap it is read.
    const json = JSON.stringify({ text: 'x' });
    respond = () => streamed([json, ' '.repeat(INBOUND_FETCH_MAX_BYTES - json.length)]);
    expect(await fetchReceivedEmail(ID, KEY)).toMatchObject({ ok: true });
  });

  test('a stream that breaks midway is a network failure; an empty body is malformed', async () => {
    respond = () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.error(new Error('reset'));
          },
        }),
      );
    expect(await fetchReceivedEmail(ID, KEY)).toEqual({ ok: false, error: 'network' });
    respond = () => new Response(null, { status: 200 });
    expect(await fetchReceivedEmail(ID, KEY)).toEqual({ ok: false, error: 'malformed' });
  });

  test('a fetch that hangs is abandoned after 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    respond = () =>
      new Promise((_, reject) => {
        const signal = calls.at(-1)?.init?.signal;
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const pending = fetchReceivedEmail(ID, KEY);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: false, error: 'network' });
  });
});

describe('parseReceivedEmail', () => {
  test('anything missing or mistyped reads as empty', () => {
    expect(parseReceivedEmail({})).toEqual({
      text: null,
      html: null,
      headers: {},
      subject: null,
      from: null,
      messageId: null,
      dmarc: 'unknown',
      attachments: [],
    });
    expect(
      parseReceivedEmail({ text: 7, headers: [], attachments: 'x', authentication: null }),
    ).toMatchObject({ text: null, headers: {}, attachments: [], dmarc: 'unknown' });
    expect(parseReceivedEmail('x')).toBeNull();
  });

  test('headers: names lowercased, a repeated name keeps every value, bad values and names left out', () => {
    const headers: Record<string, unknown> = {
      Received: ['a', 'b'],
      received: 'c',
      ' X-Space ': 'y',
      '': 'empty name',
      Bad: 7,
      Long: 'x'.repeat(16_385),
      Mixed: ['ok', 3],
      Once: 'a',
      ONCE: 'b',
    };
    Object.defineProperty(headers, '__proto__', { value: 'p', enumerable: true });
    expect(parseReceivedEmail({ headers })?.headers).toEqual({
      received: ['a', 'b', 'c'],
      'x-space': 'y',
      mixed: 'ok',
      once: ['a', 'b'],
    });
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`h${i}`, 'v']));
    expect(Object.keys(parseReceivedEmail({ headers: many })?.headers ?? {})).toHaveLength(400);
  });

  test('headers named like an object’s own members are the email’s values, never inherited ones', () => {
    const raw: Record<string, unknown> = {
      Constructor: 'a',
      constructor: 'b',
      toString: 'c',
      hasOwnProperty: 'd',
      valueOf: ['e', 'f'],
    };
    Object.defineProperty(raw, '__proto__', { value: 'p', enumerable: true });
    const headers = parseReceivedEmail({ headers: raw })?.headers as Record<string, unknown>;
    expect(Object.getPrototypeOf(headers)).toBeNull();
    expect(headers.constructor).toEqual(['a', 'b']);
    expect(headers.tostring).toBe('c');
    expect(headers.hasownproperty).toBe('d');
    expect(headers.valueof).toEqual(['e', 'f']);
    expect(Object.keys(headers)).toEqual(['constructor', 'tostring', 'hasownproperty', 'valueof']);
    // A name nobody sent reads as absent, inherited or not.
    for (const name of ['from', 'subject', 'tostring2', 'isPrototypeOf']) {
      expect(headers[name]).toBeUndefined();
    }
  });

  test('a References past the value limit keeps its newest ids; another long header is still left out', () => {
    const ids = Array.from({ length: 1_500 }, (_, i) => `<id${String(i).padStart(5, '0')}@x.test>`);
    const references = ids.join(' ');
    expect(references.length).toBeGreaterThan(16_384);
    const headers = parseReceivedEmail({
      headers: { References: references, Subject: 'x'.repeat(16_385) },
    })?.headers;
    const kept = headers?.references as string;
    expect(kept.length).toBe(16_384);
    expect(references.endsWith(kept)).toBe(true);
    expect(kept.endsWith(ids.at(-1) as string)).toBe(true);
    expect(headers?.subject).toBeUndefined();
  });

  test('attachments: the fields read, non-objects skipped, fifty at most', () => {
    const list = [null, 'x', { filename: 'a', size: '3', content_disposition: 'inline' }];
    expect(parseReceivedEmail({ attachments: list })?.attachments).toEqual([
      { filename: 'a', contentType: null, size: null, contentDisposition: 'inline' },
    ]);
    const many = Array.from({ length: 80 }, () => ({ filename: 'f' }));
    expect(parseReceivedEmail({ attachments: many })?.attachments).toHaveLength(50);
  });

  test('DMARC: exactly pass or fail; anything else is unknown', () => {
    expect(dmarcOf({ dmarc: 'pass' })).toBe('pass');
    expect(dmarcOf({ dmarc: 'fail' })).toBe('fail');
    for (const a of [
      { dmarc: 'gray' },
      { dmarc: 'processing_failed' },
      { dmarc: 'PASS' },
      {},
      null,
      'pass',
    ]) {
      expect(dmarcOf(a)).toBe('unknown');
    }
  });
});
