// @vitest-environment node
import http, { type RequestListener } from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { type Ask, askFor, CLIENT_NAME, isPublicIp, publicLookup, whyOf } from './request';

const seen: http.IncomingMessage[] = [];
const PICTURE = new Uint8Array(2_000).fill(7);
const JPEG = new Uint8Array(2_000).fill(7);
JPEG.set([0xff, 0xd8, 0xff]);
const jpeg = { 'content-type': 'image/jpeg' };
const routes: Record<string, RequestListener> = {
  '/cam.jpg': (_, res) => {
    res.writeHead(200, { ...jpeg, 'last-modified': 'Fri, 01 Jan 2027 17:00:00 GMT' });
    res.end(PICTURE);
  },
  '/moved.jpg': (_, res) => res.writeHead(301, { location: '/cam.jpg' }).end(),
  '/signed.jpg': (_, res) => res.writeHead(302, { location: '/moved.jpg' }).end(),
  '/slash.jpg': (_, res) => res.writeHead(308, { location: '/slash.jpg/' }).end(),
  '/slash.jpg/': (_, res) => res.writeHead(200, jpeg).end(PICTURE),
  '/timed.jpg': (_, res) => res.writeHead(301, { location: '/timed.jpg?1735800000' }).end(),
  '/timed.jpg?1735800000': (_, res) => res.writeHead(200, jpeg).end(PICTURE),
  '/loop.jpg': (_, res) => res.writeHead(302, { location: '/loop.jpg' }).end(),
  '/inside.jpg': (_, res) =>
    res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end(),
  '/file.jpg': (_, res) => res.writeHead(302, { location: 'file:///etc/passwd' }).end(),
  '/endless.jpg': (_, res) =>
    res.writeHead(301, { location: `/cam.jpg?${'x'.repeat(2_000)}` }).end(),
  '/nonsense.jpg': (_, res) => res.writeHead(302, { location: 'http://[' }).end(),
  '/page.html': (_, res) => res.writeHead(200, { 'content-type': 'text/html; x=1' }).end('hi'),
  '/packed.jpg': (_, res) => res.writeHead(200, { ...jpeg, 'content-encoding': 'gzip' }).end('x'),
  '/no.jpg': (_, res) => res.writeHead(403, { 'content-type': 'text/html' }).end('<h1>No'),
  '/proof.jpg': (_, res) => res.writeHead(202, { 'sg-captcha': 'challenge' }).end(),
  '/one-moment.html': (_, res) =>
    res
      .writeHead(200, { 'content-type': 'text/html', server: 'Apache' })
      .end(
        `<html><head><title>One moment, please...</title><style>a{}</style></head><script>go()</script>`,
      ),
  '/no-cut.jpg': (_, res) => {
    res.writeHead(403, { 'content-type': 'text/html', 'content-length': '5000' });
    res.write('<h1>No', () => res.destroy());
  },
  '/gone-hangs.html': (_, res) => {
    res.writeHead(404, { 'content-type': 'text/html' });
    res.write('<h1>Gone');
  },
  '/robot.html': (_, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Are you a robot?</title>'),
  '/emoji.html': (_, res) =>
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end(`<title>${'z'.repeat(119)}\u{1F600}</title>`),
  '/busy.jpg': (_, res) =>
    res
      .writeHead(503, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        `<style>p{}</style><script>x('<b>')</script><p>Too   busy\n\u0007now</p>${'z'.repeat(2_0000)}`,
      ),
  '/wrong-type.jpg': (_, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end(JPEG),
  '/hangs.html': (_, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<title>Half a p');
  },
  '/too-many.jpg': (_, res) => res.writeHead(429, jpeg).end(),
  '/gone.jpg': (_, res) => res.writeHead(404, jpeg).end(),
  '/says-big.jpg': (_, res) => res.writeHead(200, { ...jpeg, 'content-length': '999999' }).end(),
  '/is-big.jpg': (_, res) => {
    res.writeHead(200, jpeg);
    for (let i = 0; i < 20; i++) res.write(PICTURE);
    res.end();
  },
  '/cut.jpg': (_, res) => {
    res.writeHead(200, { ...jpeg, 'content-length': '5000' });
    res.write(PICTURE, () => res.destroy());
  },
  '/silent.jpg': () => {},
  '/slow.jpg': (_, res) => {
    res.writeHead(200, jpeg);
    res.write(PICTURE);
  },
};
const server = http.createServer((req, res) => {
  seen.push(req);
  (routes[req.url as string] as RequestListener)(req, res);
});
let port = 0;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** Sends every name to the local server, as DNS would have for a public one. */
const toLocal: LookupFunction = (_host, options, done) =>
  options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4);
const ask = (path: string, extra: Partial<Ask> = {}) =>
  askFor(`http://cams.example:${port}${path}`, {
    maxBytes: 10_000,
    timeoutMs: 5_000,
    takes: (type) => type.startsWith('image/'),
    lookup: toLocal,
    ...extra,
  });
const why = async (path: string, extra?: Partial<Ask>) => {
  const got = await ask(path, extra);
  return got.ok ? 'ok' : got.why;
};

test('a picture, its server’s time for it, and one plain client name with no address in it', async () => {
  expect(await ask('/cam.jpg')).toEqual({
    ok: true,
    bytes: PICTURE,
    lastModified: Date.UTC(2027, 0, 1, 17),
    answer: { status: 200, type: 'image/jpeg', bytes: PICTURE.length },
  });
  const headers = seen.at(-1)?.headers;
  expect(headers?.['user-agent']).toBe(CLIENT_NAME);
  expect(CLIENT_NAME).toMatch(/^GliLakeCams\/[\d.]+$/);
  expect(Object.keys(headers ?? {}).sort()).toEqual(
    ['accept', 'accept-encoding', 'connection', 'host', 'user-agent'].sort(),
  );
});

describe('an address that leads elsewhere', () => {
  test('is followed, and said to have moved only when it has for good', async () => {
    expect(await ask('/moved.jpg')).toMatchObject({
      ok: true,
      movedTo: `http://cams.example:${port}/cam.jpg`,
    });
    for (const path of ['/signed.jpg', '/slash.jpg', '/timed.jpg']) {
      const got = await ask(path);
      expect(got.ok).toBe(true);
      expect(got).not.toHaveProperty('movedTo');
    }
  });

  test('is never followed inside, to another scheme, or round and round', async () => {
    const before = seen.length;
    expect(await why('/inside.jpg')).toBe('bad_address');
    expect(await why('/file.jpg')).toBe('bad_address');
    expect(await why('/nonsense.jpg')).toBe('bad_address');
    expect(await why('/endless.jpg')).toBe('bad_address');
    expect(seen.length - before).toBe(4);
    expect(await why('/loop.jpg')).toBe('refused');
    expect(seen.length - before).toBe(8);
  });
});

describe('what an owner’s server may not do', () => {
  test.each([
    ['/page.html', 'not_a_picture'],
    ['/packed.jpg', 'not_a_picture'],
    ['/gone.jpg', 'refused'],
    ['/says-big.jpg', 'too_big'],
    ['/is-big.jpg', 'too_big'],
    ['/cut.jpg', 'cut_off'],
    ['/no.jpg', 'turned_away'],
    ['/too-many.jpg', 'turned_away'],
    ['/proof.jpg', 'turned_away'],
    ['/one-moment.html', 'turned_away'],
    ['/busy.jpg', 'refused'],
    ['/no-cut.jpg', 'turned_away'],
    ['/robot.html', 'turned_away'],
  ])('%s is %s', async (path, expected) => {
    expect(await why(path)).toBe(expected);
  });

  test.each(['/silent.jpg', '/slow.jpg'])('%s runs out of time', async (path) => {
    expect(await why(path, { timeoutMs: 200 })).toBe('timed_out');
  });

  test('a no whose page never ends is still a no when our time runs out', async () => {
    expect(await ask('/gone-hangs.html', { timeoutMs: 300 })).toMatchObject({
      why: 'refused',
      answer: { status: 404 },
    });
  });

  test('a hint never ends in half an emoji, which Convex won’t store', async () => {
    const got = await ask('/emoji.html');
    expect(got.answer?.hint).toBe('z'.repeat(119));
  });

  test('what came instead is said in one short plain line, and no longer', async () => {
    const answerTo = async (path: string) => (await ask(path)).answer;
    expect(await answerTo('/one-moment.html')).toMatchObject({
      status: 200,
      type: 'text/html',
      server: 'Apache',
      hint: 'One moment, please...',
    });
    const busy = await answerTo('/busy.jpg');
    expect(busy).toMatchObject({ status: 503, type: 'text/html' });
    expect(busy?.hint).toMatch(/^Too busy now z+$/);
    expect(busy?.hint).toHaveLength(120);
    expect(await answerTo('/packed.jpg')).toMatchObject({ hint: 'Packed as gzip' });
    expect(await answerTo('/gone.jpg')).toEqual({ status: 404, type: 'image/jpeg', bytes: 0 });
    expect(await answerTo('/cut.jpg')).toMatchObject({ status: 200, bytes: PICTURE.length });
  });

  test('a page that never ends is given up on, and said', async () => {
    const got = await ask('/hangs.html', { timeoutMs: 10_000 });
    expect(got).toMatchObject({ ok: false, why: 'not_a_picture', answer: { hint: 'Half a p' } });
  }, 10_000);

  test('a picture under the wrong type is taken by its first bytes, and a page under any isn’t', async () => {
    const sniffs = (start: Uint8Array) => start[0] === 0xff && start[1] === 0xd8;
    expect(await ask('/wrong-type.jpg')).toMatchObject({ ok: false, why: 'not_a_picture' });
    expect(await ask('/wrong-type.jpg', { sniffs })).toMatchObject({ ok: true, bytes: JPEG });
    expect(await ask('/page.html', { sniffs })).toMatchObject({
      why: 'not_a_picture',
      answer: { hint: 'hi' },
    });
    expect(await why('/wrong-type.jpg', { sniffs, maxBytes: 100 })).toBe('too_big');
  });

  test('a reader that has enough stops the rest', async () => {
    const sink = vi.fn(() => false);
    const got = await ask('/is-big.jpg', { sink, maxBytes: 100_000 });
    expect(got).toMatchObject({ ok: true, bytes: new Uint8Array() });
    expect(sink).toHaveBeenCalledTimes(1);
  });
});

describe('addresses we never ask', () => {
  test.each([
    'http://127.0.0.1/cam.jpg',
    'http://[::1]/cam.jpg',
    'http://2130706433/cam.jpg',
    'http://0x7f.1/cam.jpg',
    'http://localhost/cam.jpg',
    'http://printer.local/cam.jpg',
    'http://metadata.google.internal/',
    'http://me:pw@cams.example/cam.jpg',
    'ftp://cams.example/cam.jpg',
    'data:image/png;base64,AAAA',
    'not an address',
  ])('%s', async (address) => {
    const lookup = vi.fn(toLocal);
    const got = await askFor(address, { maxBytes: 1, timeoutMs: 100, takes: () => true, lookup });
    expect(got).toEqual({ ok: false, why: 'bad_address' });
    expect(lookup).not.toHaveBeenCalled();
  });

  test('a public name that answers with a private address, checked on the connection itself', async () => {
    const before = seen.length;
    for (const addresses of [
      ['127.0.0.1'],
      ['93.184.216.34', '10.0.0.8'],
      ['::ffff:127.0.0.1'],
      [],
    ]) {
      const resolve = ((_h: string, _o: unknown, done: (e: null, a: unknown) => void) =>
        done(
          null,
          addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
        )) as unknown as Parameters<typeof publicLookup>[0];
      expect(await why('/cam.jpg', { lookup: publicLookup(resolve) })).toBe('bad_address');
    }
    expect(seen.length).toBe(before);
  });

  test('a name DNS doesn’t know is no answer', async () => {
    const resolve = ((_h: string, _o: unknown, done: (e: Error) => void) =>
      done(Object.assign(new Error('x'), { code: 'ENOTFOUND' }))) as unknown as Parameters<
      typeof publicLookup
    >[0];
    expect(await why('/cam.jpg', { lookup: publicLookup(resolve) })).toBe('no_answer');
  });

  test('a public name’s addresses pass, one or all', () => {
    const found = [{ address: '93.184.216.34', family: 4 }];
    const resolve = ((_h: string, _o: unknown, done: (e: null, a: unknown) => void) =>
      done(null, found)) as unknown as Parameters<typeof publicLookup>[0];
    const done = vi.fn();
    publicLookup(resolve)('cams.example', { all: true }, done);
    expect(done).toHaveBeenLastCalledWith(null, found);
    publicLookup(resolve)('cams.example', {}, done);
    expect(done).toHaveBeenLastCalledWith(null, '93.184.216.34', 4);
  });

  test('every private, local and reserved range, and nothing public', () => {
    for (const ip of [
      '0.0.0.0',
      '10.1.2.3',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.31.255.255',
      '192.168.1.1',
      '198.19.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd00:ec2::254',
      'ff02::1',
      '::ffff:10.0.0.1',
      '64:ff9b::a00:1',
      '2002:a00:1::',
      '2001:db8::1',
      '2001::1',
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2607:f8b0:4006::200e', '2a00::1']) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
    const octet = fc.integer({ min: 0, max: 255 });
    fc.assert(
      fc.property(
        fc.constantFrom('10', '127', '192.168', '169.254'),
        octet,
        octet,
        octet,
        (net, ...o) => {
          expect(isPublicIp([...net.split('.'), ...o].slice(0, 4).join('.'))).toBe(false);
        },
      ),
    );
  });
});

test('a local stand-in is sent everything, by host and path', async () => {
  routes['/cams.example:81/cam.jpg?a=1'] = routes['/cam.jpg'] as RequestListener;
  const got = await askFor('https://cams.example:81/cam.jpg?a=1', {
    maxBytes: 10_000,
    timeoutMs: 5_000,
    takes: () => true,
    standIn: `http://127.0.0.1:${port}`,
  });
  expect(got.ok).toBe(true);
});

test('a certificate’s failure is told from no answer', () => {
  const error = (code: unknown) => Object.assign(new Error('x'), { code });
  for (const code of [
    'CERT_HAS_EXPIRED',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'ERR_TLS_CERT_ALTNAME_INVALID',
  ]) {
    expect(whyOf(error(code), false)).toBe('certificate');
  }
  for (const code of ['ECONNRESET', undefined]) expect(whyOf(error(code), false)).toBe('no_answer');
  expect(whyOf(null, false)).toBe('no_answer');
});
