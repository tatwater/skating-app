import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askTier,
  forgetServerTier,
  isProductionHost,
  isProductionTier,
  PRODUCTION_CONVEX_HOST,
  readTier,
  serverTier,
  TIER_QUERY,
  TIER_RETRY_MS,
  tierFrom,
} from './deploymentTier';

const PROD_URL = `https://${PRODUCTION_CONVEX_HOST}`;
const DEV_URL = 'https://agile-bee-397.convex.cloud';

/** A `fetch` that answers with `body` (or `status`), and records what it was asked. */
function answering(body: unknown, status = 200) {
  return vi.fn(
    async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify(body), { status }),
  );
}

const success = (tier: unknown) =>
  answering({ status: 'success', value: { tier, writesSharedData: false } });

/** A `fetch` that never answers until it's aborted. */
const hanging = () =>
  vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      ),
  ) as unknown as typeof fetch;

/** Every way of not answering. */
const NO_ANSWER: ReadonlyArray<[string, () => typeof fetch]> = [
  [
    'a backend without the query',
    () => answering({ status: 'error', errorMessage: 'Could not find public function' }),
  ],
  ['a query error', () => answering({ status: 'error', errorMessage: 'Server Error' })],
  ['a non-200', () => answering({}, 500)],
  ['a 404', () => answering({}, 404)],
  ['a network error', () => vi.fn(() => Promise.reject(new TypeError('fetch failed')))],
  ['a body that isn’t JSON', () => vi.fn(async () => new Response('<html>'))],
];

afterEach(() => {
  forgetServerTier();
  vi.restoreAllMocks();
});

describe('readTier', () => {
  it.each([
    ['production', 'production'],
    ['dev', 'dev'],
    [{ tier: 'production', writesSharedData: true }, 'production'],
    [{ tier: null, writesSharedData: false }, 'unknown'],
    [{ tier: 'dev' }, 'dev'],
    ['prod', 'unknown'],
    ['Production', 'unknown'],
    [null, 'unknown'],
    [undefined, 'unknown'],
    [{ tier: 5 }, 'unknown'],
    [{}, 'unknown'],
  ])('reads %j as %s', (value, tier) => expect(readTier(value)).toBe(tier));

  it('counts only an explicit production as production', () => {
    expect(isProductionTier('production')).toBe(true);
    expect(isProductionTier('dev')).toBe(false);
    expect(isProductionTier('unknown')).toBe(false);
  });
});

describe('isProductionHost', () => {
  it.each([
    [PROD_URL, true],
    [`${PROD_URL}/`, true],
    // A URL's host is case-blind, and the default port is no port.
    [`https://${PRODUCTION_CONVEX_HOST.toUpperCase()}`, true],
    ['https://diligent-guanaco-965.convex.cloud:443', true],
    [DEV_URL, false],
    ['http://diligent-guanaco-965.convex.cloud', false],
    ['https://diligent-guanaco-965.convex.cloud:8443', false],
    ['https://diligent-guanaco-9650.convex.cloud', false],
    ['https://xdiligent-guanaco-965.convex.cloud', false],
    ['https://diligent-guanaco-965.convex.site', false],
    ['https://diligent-guanaco-965.convex.cloud.evil.example', false],
    ['https://evil.example/diligent-guanaco-965.convex.cloud', false],
    ['https://evil.example/?u=https://diligent-guanaco-965.convex.cloud', false],
    ['https://diligent-guanaco-965.convex.cloud@evil.example', false],
    ['diligent-guanaco-965.convex.cloud', false],
    ['http://127.0.0.1:3210', false],
    ['', false],
    [undefined, false],
    ['not a url', false],
  ])('%s → %s', (url, own) => expect(isProductionHost(url)).toBe(own));
});

describe('askTier', () => {
  it('asks the deployment’s public query over HTTP, and takes its tier', async () => {
    const fetchImpl = success('production');
    expect(await askTier(DEV_URL, fetchImpl)).toEqual({ answered: true, tier: 'production' });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${DEV_URL}/api/query`);
    expect(JSON.parse(String(init?.body))).toEqual({ path: TIER_QUERY, args: {}, format: 'json' });
    expect(TIER_QUERY).toBe('deployment:current');
  });

  it.each([
    [null, 'unknown'],
    ['dev', 'dev'],
    ['staging', 'unknown'],
  ])('counts a %j tier as an answer (%s)', async (tier, shown) => {
    expect(await askTier(DEV_URL, success(tier))).toEqual({ answered: true, tier: shown });
  });

  it.each(NO_ANSWER)('has no answer from %s', async (_, make) => {
    expect(await askTier(DEV_URL, make())).toEqual({ answered: false });
  });

  it('has no answer from a backend slower than its timeout', async () => {
    expect(await askTier(DEV_URL, hanging(), 5)).toEqual({ answered: false });
  });

  it('has no answer from an address that doesn’t parse, without asking', async () => {
    const fetchImpl = success('production');
    expect(await askTier('', fetchImpl)).toEqual({ answered: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('tierFrom', () => {
  it('takes an answer as it is, wherever the backend lives', () => {
    expect(tierFrom({ answered: true, tier: 'production' }, DEV_URL)).toBe('production');
    expect(tierFrom({ answered: true, tier: 'dev' }, PROD_URL)).toBe('dev');
    // A null tier on production is a misconfiguration: it stays marked.
    expect(tierFrom({ answered: true, tier: 'unknown' }, PROD_URL)).toBe('unknown');
  });

  it('without an answer, leaves only production’s own host unmarked', () => {
    expect(tierFrom({ answered: false }, PROD_URL)).toBe('production');
    expect(tierFrom({ answered: false }, DEV_URL)).toBe('unknown');
    expect(tierFrom({ answered: false }, 'https://diligent-guanaco-9650.convex.cloud')).toBe(
      'unknown',
    );
    expect(tierFrom({ answered: false }, 'not a url')).toBe('unknown');
  });
});

describe('serverTier', () => {
  it.each(NO_ANSWER)(
    'keeps production unmarked when production’s backend gives %s',
    async (_, make) => {
      expect(await serverTier(PROD_URL, 0, make())).toBe('production');
    },
  );

  it.each(NO_ANSWER)('marks dev when dev’s backend gives %s', async (_, make) => {
    expect(await serverTier(DEV_URL, 0, make())).toBe('unknown');
  });

  it('marks production that answers with no tier, and says so loudly', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await serverTier(PROD_URL, 0, success(null))).toBe('unknown');
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/Production's backend answered/));
  });

  it('says nothing when dev answers dev', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await serverTier(DEV_URL, 0, success('dev'))).toBe('dev');
    expect(error).not.toHaveBeenCalled();
  });

  it.each(['dev', 'production'])('asks once and keeps a stated %s for good', async (tier) => {
    const fetchImpl = success(tier);
    expect(await serverTier(DEV_URL, 0, fetchImpl)).toBe(tier);
    expect(await serverTier(DEV_URL, 1, fetchImpl)).toBe(tier);
    expect(await serverTier(DEV_URL, TIER_RETRY_MS * 100, fetchImpl)).toBe(tier);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([null, 'staging'])(
    'asks again after a while when production answered a %j tier, and sees it put right',
    async (tier) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const fetchImpl = success(tier);
      expect(await serverTier(PROD_URL, 0, fetchImpl)).toBe('unknown');
      expect(await serverTier(PROD_URL, TIER_RETRY_MS, fetchImpl)).toBe('unknown');
      expect(fetchImpl).toHaveBeenCalledOnce();
      fetchImpl.mockImplementation(
        async () =>
          new Response(JSON.stringify({ status: 'success', value: { tier: 'production' } })),
      );
      expect(await serverTier(PROD_URL, TIER_RETRY_MS + 1, fetchImpl)).toBe('production');
      expect(await serverTier(PROD_URL, TIER_RETRY_MS * 100, fetchImpl)).toBe('production');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );

  it('shares one question between requests that arrive together', async () => {
    const fetchImpl = success('production');
    const [a, b] = await Promise.all([
      serverTier(DEV_URL, 0, fetchImpl),
      serverTier(DEV_URL, 0, fetchImpl),
    ]);
    expect([a, b]).toEqual(['production', 'production']);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('asks again after a while when it had no answer', async () => {
    const fetchImpl = answering({}, 503);
    expect(await serverTier(PROD_URL, 0, fetchImpl)).toBe('production');
    expect(await serverTier(DEV_URL, TIER_RETRY_MS, fetchImpl)).toBe('unknown');
    expect(fetchImpl).toHaveBeenCalledOnce();
    fetchImpl.mockImplementation(
      async () => new Response(JSON.stringify({ status: 'success', value: { tier: 'dev' } })),
    );
    expect(await serverTier(DEV_URL, TIER_RETRY_MS + 1, fetchImpl)).toBe('dev');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
