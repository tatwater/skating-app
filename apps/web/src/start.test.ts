import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `start.ts`'s wiring (B07 §5): the page-header middleware runs after Clerk's, asks the backend's
 * tier with this deployment's Convex URL, and sets `pageResponseHeaders`' answer on a page response
 * and only a page's. TanStack Start's builders are stood in for, so what runs is this file's own
 * handler; the headers themselves are `securityHeaders.test.ts`'s. `router` and `serverFn` are
 * Start's own handler types. What this can't reach is Start applying the headers to a real
 * response; that is checked on a local production build (`curl -I`), not here.
 */

const m = vi.hoisted(() => ({
  serverTier: vi.fn(async (_url: string) => 'production' as 'production' | 'dev' | 'unknown'),
  setResponseHeader: vi.fn(),
}));

vi.mock('@tanstack/react-start', () => ({
  createMiddleware: () => ({ server: (handler: unknown) => ({ handler }) }),
  createStart: (make: () => unknown) => make,
}));
vi.mock('@tanstack/react-start/server', () => ({ setResponseHeader: m.setResponseHeader }));
vi.mock('@clerk/tanstack-react-start/server', () => ({ clerkMiddleware: () => 'clerk' }));
vi.mock('@sentry/tanstackstart-react', () => ({
  sentryGlobalRequestMiddleware: 'sentry request',
  sentryGlobalFunctionMiddleware: 'sentry function',
}));
vi.mock('./lib/deploymentTier', async (actual) => ({
  ...(await actual<typeof import('./lib/deploymentTier')>()),
  serverTier: m.serverTier,
}));
vi.mock('./lib/env', () => ({
  env: {
    convexUrl: 'https://diligent-guanaco-965.convex.cloud',
    sentryDsn: '',
    posthogHost: '',
    pmtilesUrl: '',
    worldPmtilesUrl: '',
    bathymetryPmtilesUrl: '',
    imageryArchiveUrl: '',
    naipPmtilesUrl: '',
  },
}));

import { startInstance } from './start';

type Handler = (ctx: { handlerType: string; next: () => Promise<string> }) => Promise<string>;

function wiring() {
  const options = (
    startInstance as unknown as () => {
      requestMiddleware: unknown[];
      functionMiddleware: unknown[];
    }
  )();
  const pageHeaders = options.requestMiddleware[2] as { handler: Handler };
  return { options, run: pageHeaders.handler };
}

const headersSet = () => Object.fromEntries(m.setResponseHeader.mock.calls);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the server’s middleware', () => {
  it('runs Sentry, then Clerk, then the page headers', () => {
    const { options } = wiring();
    expect(options.requestMiddleware.slice(0, 2)).toEqual(['sentry request', 'clerk']);
    expect(options.functionMiddleware).toEqual(['sentry function']);
  });

  it('asks this deployment’s backend for its tier, and lets production be indexed', async () => {
    const next = vi.fn(async () => 'response');
    expect(await wiring().run({ handlerType: 'router', next })).toBe('response');
    expect(m.serverTier).toHaveBeenCalledWith('https://diligent-guanaco-965.convex.cloud');
    expect(headersSet()).not.toHaveProperty('X-Robots-Tag');
    expect(headersSet()['Content-Security-Policy-Report-Only']).toContain(
      'diligent-guanaco-965.convex.cloud',
    );
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(['dev', 'unknown'] as const)('sends noindex on a %s page', async (tier) => {
    m.serverTier.mockResolvedValueOnce(tier);
    await wiring().run({ handlerType: 'router', next: async () => 'response' });
    expect(headersSet()['X-Robots-Tag']).toBe('noindex, nofollow');
  });

  it('leaves a server function’s response alone, without asking', async () => {
    const next = vi.fn(async () => 'response');
    expect(await wiring().run({ handlerType: 'serverFn', next })).toBe('response');
    expect(m.serverTier).not.toHaveBeenCalled();
    expect(m.setResponseHeader).not.toHaveBeenCalled();
  });
});
