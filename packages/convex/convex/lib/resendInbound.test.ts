/**
 * **Fetching a received email** (`lib/resendInbound`): one `GET` by a validated id, with the inbound
 * key, bounded at a megabyte, every failure a class — and the key never in anything it answers.
 * `fetch` is stubbed; nothing reaches the provider.
 */

import { INBOUND_FETCH_MAX_BYTES, MAX_IMAGE_BYTES } from '@skating/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  dmarcOf,
  fetchHeaderShapes,
  fetchImageAttachment,
  fetchReceivedEmail,
  parseReceivedEmail,
} from './resendInbound';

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
          {
            id: null,
            filename: 'a.png',
            contentType: 'image/png',
            size: 3,
            contentDisposition: null,
          },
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

describe('fetchHeaderShapes', () => {
  const SECRETS = ['pat@example.com', 'Private words', 'skaters.example.com', 'campaign'];

  test('answers names and types from the same GET, and never a value or a sender’s own keys', async () => {
    respond = () =>
      Response.json({
        text: 'Private words',
        subject: 'Private words',
        headers: {
          Sender: 'pat@example.com',
          list: '{"id":{"id":"skaters.example.com"},"unsubscribe":{"mail":"pat@example.com"}}',
          references: '["<pat@example.com>","<b@example.com>"]',
          // Its sender's own JSON: the keys are theirs, so they are only counted.
          'x-smtpapi': '{"campaign Private words":1,"text":"x"}',
          'content-type': { value: 'text/plain', params: { charset: 'pat@example.com' } },
          received: ['pat@example.com'],
          priority: null,
        },
      });
    const got = await fetchHeaderShapes(ID, KEY);
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.resend.com/emails/receiving/${ID}?html_format=cid`,
    ]);
    expect(got).toEqual({
      ok: true,
      container: 'object',
      headers: [
        { name: 'Sender', type: 'string' },
        { name: 'content-type', type: 'object', keys: ['params', 'value'] },
        { name: 'list', type: 'string', json: 'object', keys: ['id', 'unsubscribe'] },
        { name: 'priority', type: 'other' },
        { name: 'received', type: 'array' },
        { name: 'references', type: 'string', json: 'array' },
        { name: 'x-smtpapi', type: 'string', json: 'object', keys: ['text'], otherKeys: 1 },
      ],
      readsListId: true,
    });
    for (const secret of [...SECRETS, KEY]) expect(JSON.stringify(got)).not.toContain(secret);
  });

  test('says what `headers` was when it isn’t an object, and that there is no List-Id', async () => {
    for (const [headers, container] of [
      [[{ name: 'List-Id', value: '<x.example.com>' }], 'array'],
      [null, 'other'],
      ['text', 'string'],
    ] as const) {
      respond = () => Response.json({ headers });
      expect(await fetchHeaderShapes(ID, KEY)).toEqual({
        ok: true,
        container,
        headers: [],
        readsListId: false,
      });
    }
  });

  test('fails as every fetch here does, by class', async () => {
    expect(await fetchHeaderShapes(ID, undefined)).toEqual({ ok: false, error: 'unconfigured' });
    expect(await fetchHeaderShapes('../x', KEY)).toEqual({ ok: false, error: 'badId' });
    expect(calls).toHaveLength(0);
    respond = () => new Response('', { status: 404 });
    expect(await fetchHeaderShapes(ID, KEY)).toEqual({ ok: false, error: 'notFound' });
    respond = () => new Response('pat@example.com');
    expect(await fetchHeaderShapes(ID, KEY)).toEqual({ ok: false, error: 'malformed' });
    respond = () => Response.json([]);
    expect(await fetchHeaderShapes(ID, KEY)).toEqual({ ok: false, error: 'malformed' });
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

  test('the List-* headers folded into one `list`, as JSON text or an object, are each themselves again', () => {
    // mailparser's fold, which is what the provider's answer holds as text.
    const list = {
      id: { name: 'Example Skaters', id: 'skaters.example.com' },
      unsubscribe: { url: 'https://example.com/u', mail: 'leave@example.com?subject=x' },
      'unsubscribe-post': { name: 'List-Unsubscribe=One-Click' },
      Help: 'plain text',
      odd: 7,
      empty: {},
    };
    for (const value of [JSON.stringify(list), list]) {
      expect(parseReceivedEmail({ headers: { list: value, date: 'd' } })?.headers).toEqual({
        date: 'd',
        'list-id': 'Example Skaters <skaters.example.com>',
        'list-unsubscribe': '<https://example.com/u>, <mailto:leave@example.com?subject=x>',
        'list-unsubscribe-post': 'List-Unsubscribe=One-Click',
        'list-help': 'plain text',
      });
    }
    // As Google Groups writes one: an id alone.
    expect(
      parseReceivedEmail({ headers: { list: '{"id":{"id":"skaters.example.com"}}' } })?.headers,
    ).toEqual({ 'list-id': '<skaters.example.com>' });
  });

  test('a header under its own name wins over the fold; a `list` that is no fold is left as it came', () => {
    expect(
      parseReceivedEmail({
        headers: { list: '{"id":{"id":"folded.example.com"}}', 'List-Id': '<own.example.com>' },
      })?.headers,
    ).toEqual({ 'list-id': '<own.example.com>' });
    for (const list of ['just words', '{"cut short', '[1]', '{}', '{"id":{}}', '{"":{"id":"x"}}']) {
      expect(parseReceivedEmail({ headers: { list } })?.headers, list).toEqual({ list });
    }
    expect(parseReceivedEmail({ headers: { list: 7 } })?.headers).toEqual({});
    // Still bounded: in number, and in each value's length.
    const parts = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`h${i}`, 'v']));
    expect(
      Object.keys(parseReceivedEmail({ headers: { list: parts } })?.headers ?? {}),
    ).toHaveLength(400);
    expect(
      parseReceivedEmail({ headers: { list: { id: { id: 'x'.repeat(16_385) } } } })?.headers,
    ).toEqual({});
  });

  test('several values sent as one JSON list are those values; References is its line of ids', () => {
    const headers = parseReceivedEmail({
      headers: {
        references: '["<a@example.com>","<b@example.com>"]',
        received: '["from one","from two"]',
        subject: '["not","a list"]',
        'x-mixed': '["a",1]',
        'x-empty': '[]',
        'x-tag': '[EXTERNAL] mail',
        'x-json': '{"a":1}',
      },
    })?.headers;
    expect(headers).toEqual({
      references: '<a@example.com> <b@example.com>',
      received: ['from one', 'from two'],
      subject: '["not","a list"]',
      'x-mixed': '["a",1]',
      'x-empty': '[]',
      'x-tag': '[EXTERNAL] mail',
      'x-json': '{"a":1}',
    });
    // Read before the value limit cuts it, so a long chain keeps its newest ids and no JSON.
    const ids = Array.from({ length: 1_500 }, (_, i) => `<id${i}@example.com>`);
    const long = parseReceivedEmail({ headers: { references: JSON.stringify(ids) } })?.headers;
    expect(long?.references).toMatch(/ <id1498@example\.com> <id1499@example\.com>$/);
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
    const list = [
      null,
      'x',
      { id: 'att-1', filename: 'a', size: '3', content_disposition: 'inline' },
      { id: 7, filename: 'b' },
    ];
    expect(parseReceivedEmail({ attachments: list })?.attachments).toEqual([
      { id: 'att-1', filename: 'a', contentType: null, size: null, contentDisposition: 'inline' },
      { id: null, filename: 'b', contentType: null, size: null, contentDisposition: null },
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

describe('fetchImageAttachment', () => {
  const ATT = '2a0c4b15-7f7e-4b9e-9d1d-5b9a3c3f1e01';
  const DOWNLOAD = 'https://cdn.resend.app/attachments/abc?signature=xyz';
  const meta = (over: Record<string, unknown> = {}) =>
    Response.json({ object: 'attachment', id: ATT, size: 5, download_url: DOWNLOAD, ...over });
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01]);
  /** The first answer is the attachment's metadata, every later one the download. */
  const twoStep = (first: () => Response, second: () => Response | Promise<Response>) => () =>
    calls.length === 1 ? first() : second();

  test('asks for the attachment with the key, then downloads its URL without it', async () => {
    respond = twoStep(meta, () => new Response(bytes));
    const got = await fetchImageAttachment(ID, ATT, KEY, { sleep });
    expect(got).toEqual({ ok: true, bytes });
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.resend.com/emails/receiving/${ID}/attachments/${ATT}`,
      DOWNLOAD,
    ]);
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    // The download carries nothing of ours: no header at all, and never a redirect.
    expect(calls[1]?.init?.headers).toBeUndefined();
    expect(JSON.stringify(calls[1]?.init ?? {})).not.toContain(KEY);
    expect(calls[1]?.init?.redirect).toBe('error');
    expect(calls[0]?.init?.redirect).toBe('error');
  });

  test('reads the deployment’s key when none is passed; with none set, nothing is fetched', async () => {
    vi.stubEnv('RESEND_INBOUND_API_KEY', '');
    expect(await fetchImageAttachment(ID, ATT)).toEqual({ ok: false, error: 'unconfigured' });
    expect(calls).toEqual([]);
  });

  test('an id that is not one is refused before any URL is built', async () => {
    for (const [e, a] of [
      ['a/b', ATT],
      [ID, '../../domains'],
      [ID, 'x?y'],
      [ID, ''],
    ]) {
      expect(await fetchImageAttachment(e as string, a as string, KEY)).toEqual({
        ok: false,
        error: 'badId',
      });
    }
    expect(calls).toEqual([]);
  });

  test('a download URL anywhere but the provider’s CDN over https is never fetched', async () => {
    for (const url of [
      'http://cdn.resend.app/a',
      'https://cdn.resend.app.evil.test/a',
      'https://evil.test/cdn.resend.app',
      'https://user:pw@cdn.resend.app/a',
      'https://cdn.resend.app:8443/a',
      'https://cdn.resend.app:443@evil.test/a',
      'https://cdn.resend.app@evil.test/a',
      'https://cdn.resend.app%2F@evil.test/a',
      'https://evil.test#cdn.resend.app',
      'https://evil.test/?h=cdn.resend.app',
      'https://cdn.resend.app./a',
      'https://CDN.RESEND.APP.evil.test/a',
      'https://xn--cdn-resnd-app.test/a',
      'https://cdn.rеsend.app/a',
      'https://resend.app/a',
      'https://x.cdn.resend.app/a',
      'https://104.18.0.1/a',
      'https://[::1]/a',
      'https://127.0.0.1/a',
      'ws://cdn.resend.app/a',
      'ftp://cdn.resend.app/a',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'blob:https://cdn.resend.app/a',
      '//cdn.resend.app/a',
      '/a',
      '',
      ' https://evil.test/a',
      'https://api.resend.com/domains',
      'file:///etc/passwd',
      'not a url',
      7,
      null,
      ['https://cdn.resend.app/a'],
      { href: 'https://cdn.resend.app/a' },
    ]) {
      calls = [];
      respond = () => meta({ download_url: url });
      expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'badUrl' });
      expect(calls).toHaveLength(1);
    }
  });

  test('an answer about another attachment, or none at all, is malformed', async () => {
    for (const answer of [
      () => meta({ id: 'someone-else' }),
      () => Response.json([]),
      () => Response.json(null),
      () => new Response('not json'),
      () =>
        new Response('{}', { headers: { 'content-length': String(INBOUND_FETCH_MAX_BYTES + 1) } }),
    ]) {
      calls = [];
      respond = answer;
      expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'malformed' });
      expect(calls).toHaveLength(1);
    }
  });

  test('past ten megabytes it is tooLarge: by the listing, the declared length, or the stream', async () => {
    respond = () => meta({ size: MAX_IMAGE_BYTES + 1 });
    expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    expect(calls).toHaveLength(1);
    calls = [];
    respond = twoStep(
      meta,
      () => new Response('x', { headers: { 'content-length': String(MAX_IMAGE_BYTES + 1) } }),
    );
    expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    calls = [];
    const mib = new Uint8Array(1024 * 1024);
    const chunks = (n: number, extra: number) =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let i = 0; i < n; i++) c.enqueue(mib);
            if (extra > 0) c.enqueue(new Uint8Array(extra));
            c.close();
          },
        }),
      );
    // A streamed body declares no length: the cap is the bytes that come.
    expect(chunks(1, 0).headers.has('content-length')).toBe(false);
    respond = twoStep(meta, () => chunks(10, 1));
    expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    // Exactly at the cap, with no length declared, it is read whole: the buffer grows to fit
    // (1, 2, 4, 8, then 10 MiB; at most the old buffer and its successor at once, 18 MiB, plus a chunk).
    calls = [];
    respond = twoStep(meta, () => chunks(10, 0));
    const at = await fetchImageAttachment(ID, ATT, KEY);
    expect(at.ok && at.bytes.length).toBe(MAX_IMAGE_BYTES);
    // The same in uneven pieces, at the cap and one byte past it.
    const uneven = (total: number) =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let sent = 0; sent < total; ) {
              const n = Math.min(777_777, total - sent);
              c.enqueue(new Uint8Array(n).fill(sent % 251));
              sent += n;
            }
            c.close();
          },
        }),
      );
    expect(uneven(1).headers.has('content-length')).toBe(false);
    calls = [];
    respond = twoStep(meta, () => uneven(MAX_IMAGE_BYTES));
    const atUneven = await fetchImageAttachment(ID, ATT, KEY);
    expect(atUneven.ok && atUneven.bytes.length).toBe(MAX_IMAGE_BYTES);
    expect(atUneven.ok && atUneven.bytes[777_777]).toBe(777_777 % 251);
    calls = [];
    respond = twoStep(meta, () => uneven(MAX_IMAGE_BYTES + 1));
    expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'tooLarge' });
    // A declared length sizes the buffer; a short body is cut to what came.
    calls = [];
    respond = twoStep(meta, () => {
      const r = new Response(new Uint8Array(3));
      r.headers.set('content-length', '10');
      return r;
    });
    const short = await fetchImageAttachment(ID, ATT, KEY);
    expect(short.ok && short.bytes.length).toBe(3);
  });

  test('each download failure is a class; an empty body is no bytes', async () => {
    const cases: [() => Response | Promise<Response>, unknown][] = [
      [() => new Response('gone', { status: 404 }), { ok: false, error: 'notFound' }],
      [() => new Response('', { status: 403 }), { ok: false, error: 'http', status: 403 }],
      [
        () => new Response('', { status: 302, headers: { location: 'https://x.test' } }),
        { ok: false, error: 'http', status: 302 },
      ],
      [() => Promise.reject(new TypeError('redirect')), { ok: false, error: 'network' }],
      [() => new Response(null, { status: 200 }), { ok: true, bytes: new Uint8Array(0) }],
      [
        () =>
          new Response(
            new ReadableStream({
              pull(c) {
                c.error(new Error('reset'));
              },
            }),
          ),
        { ok: false, error: 'network' },
      ],
    ];
    for (const [second, want] of cases) {
      calls = [];
      respond = twoStep(meta, second);
      expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual(want);
      expect(calls).toHaveLength(2);
    }
  });

  test('the attachment’s own answer: a 429 waited out, a 404 and other statuses classes', async () => {
    let n = 0;
    respond = () => {
      n++;
      if (n === 1) return new Response('', { status: 429, headers: { 'retry-after': '2' } });
      if (n === 2) return meta();
      return new Response(bytes);
    };
    expect(await fetchImageAttachment(ID, ATT, KEY, { sleep })).toEqual({ ok: true, bytes });
    expect(slept).toEqual([2_000]);
    for (const [status, want] of [
      [404, { ok: false, error: 'notFound' }],
      [500, { ok: false, error: 'http', status: 500 }],
    ] as const) {
      calls = [];
      respond = () => new Response('', { status });
      expect(await fetchImageAttachment(ID, ATT, KEY, { sleep })).toEqual(want);
      expect(calls).toHaveLength(1);
    }
    respond = () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.error(new Error('reset'));
          },
        }),
      );
    expect(await fetchImageAttachment(ID, ATT, KEY)).toEqual({ ok: false, error: 'network' });
  });

  test('a download that hangs is abandoned after 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    respond = twoStep(
      meta,
      () =>
        new Promise((_, reject) => {
          const signal = calls.at(-1)?.init?.signal;
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const pending = fetchImageAttachment(ID, ATT, KEY);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: false, error: 'network' });
  });
});
