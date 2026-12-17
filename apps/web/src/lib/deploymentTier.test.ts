import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchTier,
  forgetServerTier,
  isProductionTier,
  readTier,
  serverTier,
  TIER_QUERY,
  TIER_RETRY_MS,
} from './deploymentTier';

const URL_ = 'https://dev-deployment.convex.cloud';

/** A `fetch` that answers with `body` (or `status`), and records what it was asked. */
function answering(body: unknown, status = 200) {
  return vi.fn(
    async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify(body), { status }),
  );
}

afterEach(() => forgetServerTier());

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

describe('fetchTier', () => {
  it('asks the deployment’s public query over HTTP', async () => {
    const fetchImpl = answering({
      status: 'success',
      value: { tier: 'production', writesSharedData: true },
    });
    expect(await fetchTier(URL_, fetchImpl)).toBe('production');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${URL_}/api/query`);
    expect(JSON.parse(String(init?.body))).toEqual({ path: TIER_QUERY, args: {}, format: 'json' });
    expect(TIER_QUERY).toBe('deployment:current');
  });

  it.each([
    ['the query is missing', answering({ status: 'error', errorMessage: 'Could not find' })],
    ['the backend errs', answering({}, 500)],
    ['the answer is a stranger', answering({ status: 'success', value: 'staging' })],
    ['the network fails', vi.fn(() => Promise.reject(new TypeError('fetch failed')))],
    ['the body isn’t JSON', vi.fn(async () => new Response('<html>'))],
  ])('fails toward dev when %s', async (_, fetchImpl) => {
    expect(await fetchTier(URL_, fetchImpl as typeof fetch)).toBe('unknown');
  });

  it('fails toward dev on a bad address, without asking', async () => {
    const fetchImpl = answering({ status: 'success', value: 'production' });
    expect(await fetchTier('', fetchImpl)).toBe('unknown');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives up after its timeout', async () => {
    const fetchImpl = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        ),
    );
    expect(await fetchTier(URL_, fetchImpl as typeof fetch, 5)).toBe('unknown');
  });
});

describe('serverTier', () => {
  it('asks once and keeps a known answer for good', async () => {
    const fetchImpl = answering({ status: 'success', value: 'dev' });
    expect(await serverTier(URL_, 0, fetchImpl)).toBe('dev');
    expect(await serverTier(URL_, 1, fetchImpl)).toBe('dev');
    expect(await serverTier(URL_, TIER_RETRY_MS * 100, fetchImpl)).toBe('dev');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('shares one question between requests that arrive together', async () => {
    const fetchImpl = answering({ status: 'success', value: 'production' });
    const [a, b] = await Promise.all([
      serverTier(URL_, 0, fetchImpl),
      serverTier(URL_, 0, fetchImpl),
    ]);
    expect([a, b]).toEqual(['production', 'production']);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('asks again after a while when it had no answer', async () => {
    const fetchImpl = answering({}, 503);
    expect(await serverTier(URL_, 0, fetchImpl)).toBe('unknown');
    expect(await serverTier(URL_, TIER_RETRY_MS, fetchImpl)).toBe('unknown');
    expect(fetchImpl).toHaveBeenCalledOnce();
    fetchImpl.mockImplementation(
      async () => new Response(JSON.stringify({ status: 'success', value: 'production' })),
    );
    expect(await serverTier(URL_, TIER_RETRY_MS + 1, fetchImpl)).toBe('production');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
