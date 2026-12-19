import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bucketUrl,
  deleteObject,
  exists,
  getJson,
  getPublicJson,
  getText,
  imageryBucketOf,
  listObjects,
  parseListObjects,
  publicExists,
  putJson,
  r2ConfigFromEnv,
} from './r2';

afterEach(() => vi.unstubAllGlobals());

const env = {
  // Production: the one deployment that may name production's bucket (B07 §2.3).
  DEPLOYMENT_TIER: 'production',
  CONVEX_CLOUD_URL: 'https://diligent-guanaco-965.convex.cloud',
  IMAGERY_ARCHIVE_URL: 'https://imagery.example.com/',
  R2_ACCESS_KEY_ID: 'id',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com/',
};

function config() {
  const result = r2ConfigFromEnv(env);
  if (!result.ok) throw new Error('unconfigured');
  return result.config;
}

describe('imageryBucketOf', () => {
  const dev = { DEPLOYMENT_TIER: 'dev', CONVEX_CLOUD_URL: 'https://agile-bee-397.convex.cloud' };
  const devWriting = { ...dev, DEV_WRITES_SHARED_DATA: 'until-cutover' };
  const prod = { DEPLOYMENT_TIER: 'production', CONVEX_CLOUD_URL: env.CONVEX_CLOUD_URL };

  it('names the bucket each tier’s imagery is in, production’s only where production’s may be used', () => {
    // Production, on its own host: its bucket, set or unset.
    expect(imageryBucketOf(prod)).toBe('skating-imagery');
    expect(imageryBucketOf({ ...prod, R2_BUCKET: 'skating-imagery' })).toBe('skating-imagery');
    // Dev until the handover still writes the shared bucket, as its config does.
    expect(imageryBucketOf(devWriting)).toBe('skating-imagery');
    // Dev after the handover: its own bucket, and never a fallback to production's.
    expect(imageryBucketOf({ ...dev, R2_BUCKET: 'gli-imagery-dev' })).toBe('gli-imagery-dev');
    expect(imageryBucketOf(dev)).toBeNull();
    expect(imageryBucketOf({ ...dev, R2_BUCKET: 'skating-imagery' })).toBeNull();
    // No tier, or a rehearsal stating production off production's host: production's never.
    expect(imageryBucketOf({})).toBeNull();
    expect(
      imageryBucketOf({ ...prod, CONVEX_CLOUD_URL: 'https://happy-otter-123.convex.cloud' }),
    ).toBeNull();
    // A name that isn't plain, on any tier.
    for (const R2_BUCKET of ['skating-imagery/dev', 'dev/../skating-imagery', 'Bucket', 'ab']) {
      expect(imageryBucketOf({ ...prod, R2_BUCKET }), R2_BUCKET).toBeNull();
      expect(imageryBucketOf({ ...devWriting, R2_BUCKET }), R2_BUCKET).toBeNull();
    }
  });

  it('is the bucket the config writes to, and none where the config refuses the bucket', () => {
    const tiers = fc.constantFrom<Record<string, string>>(
      dev,
      devWriting,
      prod,
      {},
      {
        DEPLOYMENT_TIER: 'production',
        CONVEX_CLOUD_URL: 'https://happy-otter-123.convex.cloud',
      },
    );
    const bucket = fc.oneof(
      fc.constantFrom(undefined, '', 'skating-imagery', 'gli-imagery-dev', 'skating-imagery/dev'),
      fc.stringMatching(/^[a-z0-9./A-Z-]{0,12}$/),
    );
    fc.assert(
      fc.property(tiers, bucket, (tier, R2_BUCKET) => {
        const e = { ...env, ...tier, DEPLOYMENT_TIER: tier.DEPLOYMENT_TIER, R2_BUCKET };
        if (tier.CONVEX_CLOUD_URL === undefined)
          delete (e as Record<string, unknown>).CONVEX_CLOUD_URL;
        const config = r2ConfigFromEnv(e);
        const named = imageryBucketOf(e);
        if (config.ok) expect(named).toBe(config.config.bucket);
        else expect(named).toBeNull();
      }),
      { numRuns: 1000 },
    );
  });
});

describe('r2ConfigFromEnv', () => {
  it('refuses a bucket or endpoint that would reshape the URL it is spliced into, by name (B07 §2.3)', () => {
    const invalid = (names: string[]) => ({ ok: false, missing: [], invalid: names });
    // A path inside production's bucket passes a names-only guard; not this one, on any tier.
    for (const R2_BUCKET of [
      'skating-imagery/dev',
      'other/../skating-imagery',
      'a?x=1',
      'Bucket',
      'ab',
      '-bucket',
      'bucket-',
      'b'.repeat(64),
    ]) {
      expect(r2ConfigFromEnv({ ...env, R2_BUCKET })).toEqual(invalid(['R2_BUCKET']));
    }
    for (const R2_ENDPOINT of [
      'https://acct.r2.cloudflarestorage.com/skating-imagery',
      'https://acct.r2.cloudflarestorage.com//',
      'https://acct.r2.cloudflarestorage.com?x=1',
      'https://acct.r2.cloudflarestorage.com/#x',
      'https://user:pw@acct.r2.cloudflarestorage.com',
      'ftp://acct.r2.cloudflarestorage.com',
      'acct.r2.cloudflarestorage.com',
      ' https://acct.r2.cloudflarestorage.com',
      // What the parser rewrites or drops: a backslash is a path separator to it, tabs and newlines
      // are stripped, a capital is lowered, an escape decoded, a default port dropped.
      'https://acct.r2.cloudflarestorage.com\\skating-imagery',
      'https://acct.r2.cloudflarestorage.com\\',
      'https://acct.r2.cloudflarestorage.com\t/skating-imagery',
      'https://acct.r2.cloudflarestorage.com\n',
      'https://acct.r2.cloudflarestorage.com\u0000',
      'https://ACCT.r2.cloudflarestorage.com',
      'https://acct.r2.cloudflarestorage.com%2Fskating-imagery',
      'https://acct.r2.cloudflarestorage.com:443',
      // A bucket-first host puts every request in that bucket, whatever the path says.
      'https://skating-imagery.acct.r2.cloudflarestorage.com',
      'https://other.acct.r2.cloudflarestorage.com',
      // Not R2's: any other host, or R2's over http or on another port.
      'https://r2.example',
      'https://acct.r2.cloudflarestorage.com.evil.example',
      'http://acct.r2.cloudflarestorage.com',
      'https://acct.r2.cloudflarestorage.com:8443',
      'https://acct.xx.r2.cloudflarestorage.com',
      'http://127.0.0.1.nip.io:9000',
    ]) {
      expect(r2ConfigFromEnv({ ...env, R2_ENDPOINT })).toEqual(invalid(['R2_ENDPOINT']));
    }
    expect(r2ConfigFromEnv({ ...env, R2_ENDPOINT: 'x', R2_BUCKET: 'A' })).toEqual(
      invalid(['R2_ENDPOINT', 'R2_BUCKET']),
    );
    // A bare trailing slash, a port, and plain names are fine.
    for (const R2_ENDPOINT of [
      'https://acct.r2.cloudflarestorage.com',
      'https://acct.r2.cloudflarestorage.com/',
      'https://acct.eu.r2.cloudflarestorage.com',
      'https://acct.fedramp.r2.cloudflarestorage.com/',
      // A local stand-in, for a test or a proof.
      'http://127.0.0.1:9000',
      'http://localhost:9000/',
      'http://[::1]:9000',
    ]) {
      expect(r2ConfigFromEnv({ ...env, R2_ENDPOINT }).ok).toBe(true);
    }
    expect(r2ConfigFromEnv({ ...env, R2_BUCKET: 'skating-imagery-dev' }).ok).toBe(true);
    // Never a value in the answer.
    const answer = JSON.stringify(r2ConfigFromEnv({ ...env, R2_BUCKET: 'skating-imagery/dev' }));
    expect(answer).not.toContain('skating-imagery/dev');
  });

  it('names what is missing', () => {
    expect(r2ConfigFromEnv({})).toEqual({
      ok: false,
      missing: ['IMAGERY_ARCHIVE_URL', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'],
    });
  });
  it('for any endpoint and bucket it accepts where shared data isn’t written, no request ever reaches production’s bucket, by path or by host (B07 §2.3)', async () => {
    const dev = {
      ...env,
      DEPLOYMENT_TIER: 'dev',
      CONVEX_CLOUD_URL: 'https://agile-bee-397.convex.cloud',
    };
    const PROD = 'skating-imagery';
    const endpointArb = fc.oneof(
      // Accepted shapes, so the property meets configs it takes, and the near misses beside them.
      fc.constantFrom(
        'https://acct.r2.cloudflarestorage.com',
        'https://acct.eu.r2.cloudflarestorage.com/',
        'http://127.0.0.1:9000',
        `https://${PROD}.acct.r2.cloudflarestorage.com`,
        `https://acct.r2.cloudflarestorage.com\\${PROD}`,
        `https://acct.r2.cloudflarestorage.com\t/${PROD}`,
        `https://acct.r2.cloudflarestorage.com%2F${PROD}`,
        `http://${PROD}.localhost:9000`,
      ),
      fc
        .tuple(
          fc.constantFrom('https://', 'http://', 'HTTPS://', 'https:/', ''),
          fc.constantFrom(
            'acct',
            'skating-imagery.acct',
            PROD,
            'Skating-Imagery.acct',
            'acct.eu',
            'acct.fedramp',
            '127.0.0.1:9000',
            'localhost',
            '[::1]:9',
            `${PROD}.localhost`,
          ),
          fc.constantFrom('.r2.cloudflarestorage.com', ''),
          fc.constantFrom(
            '',
            '/',
            `\\${PROD}`,
            `/${PROD}`,
            `%2F${PROD}`,
            '\t',
            `\n/${PROD}`,
            '?x',
            '#x',
            ':443',
            `@${PROD}.acct.r2.cloudflarestorage.com`,
            '//',
          ),
        )
        .map((parts) => parts.join('')),
      fc.string(),
    );
    const bucketArb = fc.oneof(
      fc.constantFrom('dev-bucket', `${PROD}-dev`),
      fc.constantFrom(
        undefined,
        PROD,
        `${PROD}-dev`,
        'dev',
        `${PROD}/x`,
        'SKATING-IMAGERY',
        `${PROD}.dev`,
        '',
      ),
      fc.stringMatching(/^[a-z0-9.-]{0,20}$/),
      fc.string(),
    );
    const keyArb = fc.oneof(
      fc.constantFrom(
        'frames/a.json',
        `../${PROD}/x`,
        `x/../../${PROD}/y`,
        'a?b',
        'a#b',
        '..',
        `%2e%2e/${PROD}/x`,
        `\\..\\${PROD}\\x`,
      ),
      fc.string(),
    );
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request | string) => {
        seen.push(typeof input === 'string' ? input : input.url);
        return new Response(null, { status: 404 });
      }),
    );
    let accepted = 0;
    await fc.assert(
      fc.asyncProperty(endpointArb, bucketArb, keyArb, async (R2_ENDPOINT, R2_BUCKET, key) => {
        const result = r2ConfigFromEnv({ ...dev, R2_ENDPOINT, R2_BUCKET });
        if (!result.ok) return;
        accepted++;
        seen.length = 0;
        try {
          await getJson(result.config, key);
        } catch {
          // A key that would leave its bucket is refused before anything is sent.
        }
        for (const sent of seen) {
          const url = new URL(sent);
          expect(url.hostname.split('.')).not.toContain(PROD);
          const first = decodeURIComponent(url.pathname.split('/')[1] ?? '');
          expect(first).not.toBe(PROD);
          expect(first).toBe(result.config.bucket);
          // And the object is the one asked for: nothing folded into another key.
          expect(url.pathname.split('/').length).toBe(2 + key.split('/').length);
        }
      }),
      { numRuns: 1000 },
    );
    // The property met configs it accepted, not only refusals.
    expect(accepted).toBeGreaterThan(0);
  });

  it('builds every request inside its bucket, or refuses', () => {
    const c = { endpoint: 'https://acct.r2.cloudflarestorage.com', bucket: 'dev-bucket' };
    expect(bucketUrl(c).toString()).toBe('https://acct.r2.cloudflarestorage.com/dev-bucket');
    expect(bucketUrl(c, 'frames/a b.json').pathname).toBe('/dev-bucket/frames/a%20b.json');
    for (const key of [
      '../skating-imagery/x',
      'x/../../skating-imagery/y',
      '..',
      'a?b',
      'a#b',
      '\\..\\x',
      'a/./b',
      '%2e%2e/x',
      'a\tb',
    ]) {
      expect(() => bucketUrl(c, key)).toThrow('R2: a request would leave its bucket');
    }
  });

  it('trims trailing slashes and defaults the bucket', () => {
    const c = config();
    expect(c.endpoint).toBe('https://acct.r2.cloudflarestorage.com');
    expect(c.publicBase).toBe('https://imagery.example.com');
    expect(c.bucket).toBe('skating-imagery');
    const named = r2ConfigFromEnv({ ...env, R2_BUCKET: 'other' });
    expect(named.ok && named.config.bucket).toBe('other');
  });
  it('refuses production’s bucket, named or defaulted, where shared data isn’t written (B07 §2.3)', () => {
    const dev = {
      ...env,
      DEPLOYMENT_TIER: 'dev',
      CONVEX_CLOUD_URL: 'https://agile-bee-397.convex.cloud',
    };
    const refused = { ok: false, missing: [], productionNames: ['R2_BUCKET'] };
    expect(r2ConfigFromEnv(dev)).toEqual(refused);
    expect(r2ConfigFromEnv({ ...dev, R2_BUCKET: 'skating-imagery' })).toEqual(refused);
    // Cased or padded, it isn't a bucket name at all: refused as that, by the variable's name.
    expect(r2ConfigFromEnv({ ...dev, R2_BUCKET: ' Skating-Imagery ' })).toEqual({
      ok: false,
      missing: [],
      invalid: ['R2_BUCKET'],
    });
    // No tier, or an unknown one, is not a writer either.
    expect(r2ConfigFromEnv({ ...env, DEPLOYMENT_TIER: undefined })).toEqual(refused);
    expect(r2ConfigFromEnv({ ...env, DEPLOYMENT_TIER: 'staging' })).toEqual(refused);
    // A rehearsal or local backend stating production runs production's crons on its own tables,
    // never against production's bucket: the name needs production's own host.
    expect(
      r2ConfigFromEnv({ ...env, CONVEX_CLOUD_URL: 'https://happy-otter-123.convex.cloud' }),
    ).toEqual(refused);
    expect(r2ConfigFromEnv({ ...env, CONVEX_CLOUD_URL: undefined })).toEqual(refused);
    // Its own bucket is fine anywhere.
    const own = r2ConfigFromEnv({ ...dev, R2_BUCKET: 'skating-imagery-dev' });
    expect(own.ok && own.config.bucket).toBe('skating-imagery-dev');
    // Dev until the cutover still writes the shared data, so production's name passes there.
    const writer = r2ConfigFromEnv({ ...dev, DEV_WRITES_SHARED_DATA: 'until-cutover' });
    expect(writer.ok && writer.config.bucket).toBe('skating-imagery');
    // What's missing is said first, and never with a value.
    expect(r2ConfigFromEnv({ DEPLOYMENT_TIER: 'dev' })).toMatchObject({
      ok: false,
      missing: expect.arrayContaining(['R2_ENDPOINT']),
    });
  });
});

describe('listing', () => {
  it('parses keys, truncation and the continuation token, unescaping entities', () => {
    expect(
      parseListObjects(
        '<ListBucketResult><Contents><Key>frames/a&amp;b.json</Key><ETag>&quot;abc123&quot;</ETag></Contents><Contents><Key>frames/c.json</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>t&lt;1</NextContinuationToken></ListBucketResult>',
      ),
    ).toEqual({
      objects: [{ key: 'frames/a&b.json', etag: 'abc123' }, { key: 'frames/c.json' }],
      truncated: true,
      next: 't<1',
    });
    expect(parseListObjects('<IsTruncated>false</IsTruncated>')).toEqual({
      objects: [],
      truncated: false,
      next: null,
    });
  });

  it('follows continuation tokens to the end, signed', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request | string) => {
        const req = input instanceof Request ? input : new Request(input);
        urls.push(req.url);
        expect(req.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256/);
        return new Response(
          req.url.includes('continuation-token')
            ? '<Contents><Key>b.json</Key><ETag>"2"</ETag></Contents><IsTruncated>false</IsTruncated>'
            : '<Contents><Key>a.json</Key><ETag>"1"</ETag></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>n</NextContinuationToken>',
        );
      }),
    );
    expect(await listObjects(config(), 'frames/winter-2026-27/')).toEqual([
      { key: 'a.json', etag: '1' },
      { key: 'b.json', etag: '2' },
    ]);
    expect(urls[0]).toContain('https://acct.r2.cloudflarestorage.com/skating-imagery?list-type=2');
    expect(urls[0]).toContain('prefix=frames%2Fwinter-2026-27%2F');
  });

  it('reads one object signed, straight from the bucket: JSON, null on a 404, a throw otherwise', async () => {
    const seen: Request[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request | string) => {
        const req = input instanceof Request ? input : new Request(input);
        seen.push(req);
        if (req.url.endsWith('/missing.json')) return new Response('', { status: 404 });
        if (req.url.endsWith('/broken.json')) return new Response('', { status: 500 });
        return new Response('{"a":1}');
      }),
    );
    expect(await getJson(config(), 'frames/x.json')).toEqual({ a: 1 });
    expect(seen[0]?.url).toBe(
      'https://acct.r2.cloudflarestorage.com/skating-imagery/frames/x.json',
    );
    expect(seen[0]?.headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
    expect(await getJson(config(), 'missing.json')).toBeNull();
    await expect(getJson(config(), 'broken.json')).rejects.toThrow(/R2 get broken.json: 500/);
    // Sent once: no retry of its own.
    expect(seen).toHaveLength(3);
  });

  it('reads a cut log as text, signed, keeping its ends past the cap; deletes signed', async () => {
    const seen: Request[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request | string) => {
        const req = input instanceof Request ? input : new Request(input);
        seen.push(req);
        if (req.url.endsWith('/gone.log')) return new Response('', { status: 404 });
        if (req.url.endsWith('/broken.log')) return new Response('', { status: 503 });
        if (req.url.endsWith('/big.log')) return new Response(`HEAD${'x'.repeat(100)}TAIL`);
        return new Response(req.method === 'DELETE' ? null : '1 a\n2 b\n', {
          status: req.method === 'DELETE' ? 204 : 200,
        });
      }),
    );
    expect(await getText(config(), 'logs/cuts/s/g/a1.log')).toBe('1 a\n2 b\n');
    expect(seen[0]?.headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
    expect(await getText(config(), 'gone.log')).toBeNull();
    await expect(getText(config(), 'broken.log')).rejects.toThrow(/R2 get broken.log: 503/);
    const cut = (await getText(config(), 'big.log', 40)) as string;
    expect(cut.startsWith('HEAD')).toBe(true);
    expect(cut.endsWith('TAIL')).toBe(true);
    expect(cut).toContain('68 characters of this log were cut');
    await deleteObject(config(), 'logs/cuts/s/g/a1.log');
    await deleteObject(config(), 'gone.log');
    expect(seen.at(-2)?.method).toBe('DELETE');
    await expect(deleteObject(config(), 'broken.log')).rejects.toThrow(/R2 delete broken.log: 503/);
  });

  it('asks the bucket itself whether an object exists — a signed HEAD, sent once', async () => {
    const seen: Request[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request | string) => {
        const req = input instanceof Request ? input : new Request(input);
        seen.push(req);
        if (req.url.endsWith('/there.json')) return new Response(null);
        if (req.url.endsWith('/broken.json')) return new Response(null, { status: 500 });
        return new Response(null, { status: 404 });
      }),
    );
    expect(await exists(config(), 'there.json')).toBe(true);
    expect(seen[0]?.method).toBe('HEAD');
    expect(seen[0]?.headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
    expect(await exists(config(), 'gone.json')).toBe(false);
    await expect(exists(config(), 'broken.json')).rejects.toThrow(/R2 head broken.json: 500/);
    expect(seen).toHaveLength(3);
  });

  it('refuses a listing that never ends, and reports a failed one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            '<IsTruncated>true</IsTruncated><NextContinuationToken>same</NextContinuationToken>',
          ),
      ),
    );
    await expect(listObjects(config(), 'p/')).rejects.toThrow(/still truncated/);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 403, statusText: 'Forbidden' })),
    );
    await expect(listObjects(config(), 'p/')).rejects.toThrow(/R2 list p\/: 403/);
  });
});

describe('reads and writes', () => {
  it('puts JSON with a trailing newline, signed', async () => {
    const seen: { method?: string; url?: string; body?: string; length?: string | null } = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request) => {
        Object.assign(seen, {
          method: input.method,
          url: input.url,
          body: await input.text(),
          length: input.headers.get('content-length'),
        });
        return new Response('');
      }),
    );
    await putJson(config(), 'index/latest.json', { season: 'winter-2026-27' });
    expect(seen).toEqual({
      method: 'PUT',
      url: 'https://acct.r2.cloudflarestorage.com/skating-imagery/index/latest.json',
      body: '{"season":"winter-2026-27"}\n',
      length: '28',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 500, statusText: 'No' })),
    );
    await expect(putJson(config(), 'k', {})).rejects.toThrow(/R2 put k: 500/);
  });

  it('states the byte length, not the character count, for multi-byte JSON', async () => {
    const seen: { body?: string; length?: string | null } = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request) => {
        Object.assign(seen, {
          body: await input.text(),
          length: input.headers.get('content-length'),
        });
        return new Response('');
      }),
    );
    await putJson(config(), 'index/latest.json', { body: 'Lac Mégantic ❄' });
    // 26 characters, 29 bytes (é is two, ❄ three) — a `.length` Content-Length would say 26.
    const expected = '{"body":"Lac Mégantic ❄"}\n';
    expect(expected.length).toBe(26);
    expect(seen).toEqual({ body: expected, length: '29' });
  });

  it('reads public JSON, a 404 as null, and anything else as an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/missing')) return new Response('', { status: 404 });
        if (url.endsWith('/broken')) return new Response('', { status: 500, statusText: 'Err' });
        if (init?.method === 'HEAD') return new Response(null, { status: 200 });
        return new Response('{"a":1}');
      }),
    );
    const c = config();
    expect(await getPublicJson(c, 'ok')).toEqual({ a: 1 });
    expect(await getPublicJson(c, 'missing')).toBeNull();
    await expect(getPublicJson(c, 'broken')).rejects.toThrow(/archive broken: 500/);
    expect(await publicExists(c, 'ok')).toBe(true);
    expect(await publicExists(c, 'missing')).toBe(false);
    await expect(publicExists(c, 'broken')).rejects.toThrow(/archive HEAD broken: 500/);
  });
});
