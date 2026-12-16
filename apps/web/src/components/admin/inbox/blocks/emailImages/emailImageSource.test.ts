import { describe, expect, test, vi } from 'vitest';

import {
  fetchFromRoute,
  lazyConvertHeic,
  NO_IMAGE_SOURCE,
  SERVED_IMAGE_MAX_BYTES,
} from './emailImageSource';

const SITE = 'https://happy-otter-123.convex.site';
const PNG_BYTES = [137, 80, 78, 71];
const png = () => new Blob([new Uint8Array(PNG_BYTES)], { type: 'image/png' });
const PNG_IMAGE = { imageId: 'img_1', type: 'png' };
const signal = () => new AbortController().signal;

/** A route that answers `response`, recording what it was asked. */
function route(response: (init: RequestInit) => Promise<Response>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return response(init);
  });
  return { asked, fetcher };
}

const ask = (fetcher: (url: string, init: RequestInit) => Promise<Response>, image = PNG_IMAGE) =>
  fetchFromRoute({ site: SITE, token: async () => 't', fetcher })(image, signal());

/**
 * A body that records whether it was canceled and how much of it was pulled; its cancel can reject,
 * as a stream's may.
 */
function watched({ cancelRejects = false } = {}) {
  const state = { canceled: false, pulled: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull: (c) => {
        state.pulled += 1;
        c.enqueue(new Uint8Array(PNG_BYTES));
      },
      cancel: () => {
        state.canceled = true;
        return cancelRejects ? Promise.reject(new Error('the stream would not stop')) : undefined;
      },
    },
    // Nothing pulled until someone reads.
    { highWaterMark: 0 },
  );
  return {
    state,
    answer: (status: number, headers: Record<string, string>) =>
      new Response(stream, { status, headers }),
  };
}

describe('the live fetch', () => {
  test('asks the route by the image’s id, the token in the Authorization header and nowhere else', async () => {
    const { asked, fetcher } = route(async () => new Response(png(), { status: 200 }));
    const aborts = signal();
    const got = await fetchFromRoute({ site: SITE, token: async () => 'tok_123', fetcher })(
      { imageId: 'img/1 2', type: 'png' },
      aborts,
    );
    expect(got.ok).toBe(true);
    expect(got.ok && got.blob.type).toBe('image/png');
    expect(asked).toHaveLength(1);
    const [{ url, init }] = asked as [{ url: string; init: RequestInit }];
    expect(url).toBe(`${SITE}/email-image?id=img%2F1%202`);
    expect(url).not.toContain('tok_123');
    expect(init).toMatchObject({
      method: 'GET',
      headers: { Authorization: 'Bearer tok_123' },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
    expect(init.signal).toBe(aborts);
  });

  test('a redirect is failed, and nothing follows it', async () => {
    // A route as fetch treats one under `redirect: 'error'`: it refuses; under anything else it
    // would follow, asking the place it points to.
    const { asked, fetcher } = route(async (init) => {
      if (init.redirect === 'error') throw new TypeError('Failed to fetch: redirect');
      const next = await fetcher('https://elsewhere.example/email-image?id=landed', init);
      return next;
    });
    expect(await ask(fetcher)).toEqual({ ok: false, why: 'failed' });
    expect(asked).toHaveLength(1);
  });

  test('the route’s 404 is gone; any other answer that isn’t this image, failed', async () => {
    const typed = (type: string, body: BodyInit | null = new Uint8Array(PNG_BYTES)) =>
      new Response(body, { status: 200, headers: { 'Content-Type': type } });
    const answers: [() => Response, 'gone' | 'failed'][] = [
      [() => new Response(null, { status: 404 }), 'gone'],
      [() => new Response(null, { status: 500 }), 'failed'],
      [() => new Response(null, { status: 403 }), 'failed'],
      [() => typed('text/html', '<html>'), 'failed'],
      // An image, but not the type it was kept as: an SVG would run in the app's origin if opened.
      [() => typed('image/svg+xml', '<svg onload="alert(1)"/>'), 'failed'],
      [() => typed('image/jpeg'), 'failed'],
      [() => typed('image/png; charset=utf-8'), 'failed'],
      [() => new Response(new Uint8Array(PNG_BYTES), { status: 200 }), 'failed'],
      [() => typed('image/png', new Uint8Array(0)), 'failed'],
    ];
    for (const [answer, why] of answers) {
      const { fetcher } = route(async () => answer());
      expect(await ask(fetcher)).toEqual({ ok: false, why });
    }
  });

  test('the bytes are typed from the kept type, never the answer’s (whatever its case)', async () => {
    const { fetcher } = route(
      async () =>
        new Response(new Uint8Array(PNG_BYTES), {
          status: 200,
          headers: { 'Content-Type': ' IMAGE/PNG ' },
        }),
    );
    const got = await ask(fetcher);
    if (!got.ok) throw new Error('refused');
    expect(got.blob.type).toBe('image/png');
    expect([...new Uint8Array(await got.blob.arrayBuffer())]).toEqual(PNG_BYTES);
  });

  test('a type this build doesn’t know: any image the route answers, as plain bytes to download', async () => {
    const newer = { imageId: 'img_2', type: 'avif' };
    const avif = route(
      async () =>
        new Response(new Uint8Array(PNG_BYTES), {
          status: 200,
          headers: { 'Content-Type': 'image/avif' },
        }),
    );
    const got = await ask(avif.fetcher, newer);
    expect(got.ok && got.blob.type).toBe('application/octet-stream');
    const html = route(
      async () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    expect(await ask(html.fetcher, newer)).toEqual({ ok: false, why: 'failed' });
  });

  test('a network error, an abort or a body that won’t read is failed: a press can try again', async () => {
    const thrown = route(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await ask(thrown.fetcher)).toEqual({ ok: false, why: 'failed' });
    const unreadable = route(
      async () =>
        new Response(
          new ReadableStream({
            pull: (c) => c.error(new Error('aborted')),
          }),
          { status: 200, headers: { 'Content-Type': 'image/png' } },
        ),
    );
    expect(await ask(unreadable.fetcher)).toEqual({ ok: false, why: 'failed' });
  });

  test('an answer larger than the route ever serves is failed: by its length before a byte is read, else by what is read', async () => {
    const PNG_TYPE = { 'Content-Type': 'image/png' };
    // Declared past the cap: refused with its body never read (and let go: see the next test).
    const big = watched();
    const declared = route(async () =>
      big.answer(200, { ...PNG_TYPE, 'Content-Length': String(SERVED_IMAGE_MAX_BYTES + 1) }),
    );
    expect(await ask(declared.fetcher)).toEqual({ ok: false, why: 'failed' });
    expect(big.state.pulled).toBe(0);
    // Undeclared: read in chunks, and the read stops once past the cap.
    const chunk = 1024 * 1024;
    const streamed = (total: number) => {
      const state = { sent: 0, canceled: false };
      const stream = new ReadableStream<Uint8Array>({
        pull: (c) => {
          if (state.sent >= total) return c.close();
          const n = Math.min(chunk, total - state.sent);
          state.sent += n;
          c.enqueue(new Uint8Array(n).fill(7));
        },
        cancel: () => {
          state.canceled = true;
        },
      });
      return { state, answer: () => new Response(stream, { status: 200, headers: PNG_TYPE }) };
    };
    const over = streamed(SERVED_IMAGE_MAX_BYTES + chunk * 4);
    expect(await ask(route(async () => over.answer()).fetcher)).toEqual({
      ok: false,
      why: 'failed',
    });
    expect(over.state.canceled).toBe(true);
    expect(over.state.sent).toBeLessThan(SERVED_IMAGE_MAX_BYTES + chunk * 2);
    // At the cap exactly, and declared at it: the bytes, whole.
    const exact = streamed(SERVED_IMAGE_MAX_BYTES);
    const got = await ask(route(async () => exact.answer()).fetcher);
    expect(got.ok && got.blob.size).toBe(SERVED_IMAGE_MAX_BYTES);
    const atCap = route(
      async () =>
        new Response(png(), {
          status: 200,
          headers: { ...PNG_TYPE, 'Content-Length': String(SERVED_IMAGE_MAX_BYTES) },
        }),
    );
    expect((await ask(atCap.fetcher)).ok).toBe(true);
    // The margin over what the server stores is small: under a tenth of a megabyte.
    expect(SERVED_IMAGE_MAX_BYTES - 10 * 1024 * 1024).toBeLessThan(100 * 1024);
  });

  test('every answer refused before its body is read lets go of that body: nothing is left sending', async () => {
    const unhandled: unknown[] = [];
    const seen = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', seen);
    try {
      const refusals: [string, number, Record<string, string>, 'gone' | 'failed'][] = [
        ['the route’s 404', 404, { 'Content-Type': 'text/plain' }, 'gone'],
        ['a 5xx', 503, { 'Content-Type': 'text/html' }, 'failed'],
        ['a 403', 403, { 'Content-Type': 'image/png' }, 'failed'],
        ['the wrong type', 200, { 'Content-Type': 'text/html' }, 'failed'],
        [
          'a length past the cap',
          200,
          { 'Content-Type': 'image/png', 'Content-Length': String(SERVED_IMAGE_MAX_BYTES + 1) },
          'failed',
        ],
      ];
      for (const [name, status, headers, why] of refusals) {
        for (const rejects of [false, true]) {
          const body = watched({ cancelRejects: rejects });
          expect(await ask(route(async () => body.answer(status, headers)).fetcher), name).toEqual({
            ok: false,
            why,
          });
          expect(body.state.canceled, name).toBe(true);
          expect(body.state.pulled, name).toBe(0);
        }
      }
      // Long enough for an unhandled rejection to be reported.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', seen);
    }
  });

  test('a stream whose cancel rejects, stopped past the cap: failed, and no rejection is left unhandled', async () => {
    const unhandled: unknown[] = [];
    const seen = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', seen);
    try {
      const state = { canceled: false };
      const stream = new ReadableStream<Uint8Array>({
        pull: (c) => c.enqueue(new Uint8Array(1024 * 1024).fill(7)),
        cancel: () => {
          state.canceled = true;
          return Promise.reject(new Error('the stream would not stop'));
        },
      });
      const endless = route(
        async () => new Response(stream, { status: 200, headers: { 'Content-Type': 'image/png' } }),
      );
      expect(await ask(endless.fetcher)).toEqual({ ok: false, why: 'failed' });
      // It was the cap that stopped it: the read reached the cancel.
      expect(state.canceled).toBe(true);
      // Long enough for an unhandled rejection to be reported.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', seen);
    }
  });

  test('no site, no token: failed (never read as deleted), and nothing is asked', async () => {
    const { asked, fetcher } = route(async () => new Response(png()));
    expect(
      await fetchFromRoute({ site: null, token: async () => 't', fetcher })(PNG_IMAGE, signal()),
    ).toEqual({ ok: false, why: 'failed' });
    for (const token of [null, '']) {
      expect(
        await fetchFromRoute({ site: SITE, token: async () => token, fetcher })(
          PNG_IMAGE,
          signal(),
        ),
      ).toEqual({ ok: false, why: 'failed' });
    }
    expect(asked).toEqual([]);
  });

  test('a token that couldn’t be read is failed, and nothing is asked', async () => {
    const { asked, fetcher } = route(async () => new Response(png()));
    const token = async (): Promise<string | null> => {
      throw new Error('offline');
    };
    expect(await fetchFromRoute({ site: SITE, token, fetcher })(PNG_IMAGE, signal())).toEqual({
      ok: false,
      why: 'failed',
    });
    expect(asked).toEqual([]);
  });
});

test('with no source given, a fetch fails and nothing converts', async () => {
  expect(await NO_IMAGE_SOURCE.fetchImage(PNG_IMAGE, signal())).toEqual({
    ok: false,
    why: 'failed',
  });
  expect(await NO_IMAGE_SOURCE.convertHeic(png(), signal())).toEqual({ ok: false, why: 'failed' });
});

test('the lazy converter, where no worker can start (Node has none), says it can’t run here', async () => {
  expect(await lazyConvertHeic(png(), signal())).toEqual({ ok: false, why: 'unsupported' });
});

test('a converter whose chunk won’t load is failed, not unsupported: a press can try again', async () => {
  vi.resetModules();
  vi.doMock('./heic/convertHeic', () => {
    throw new Error('Failed to fetch dynamically imported module');
  });
  try {
    const fresh = await import('./emailImageSource');
    expect(await fresh.lazyConvertHeic(png(), signal())).toEqual({ ok: false, why: 'failed' });
  } finally {
    vi.doUnmock('./heic/convertHeic');
    vi.resetModules();
  }
});
