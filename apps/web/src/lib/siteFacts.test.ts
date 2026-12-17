import { describe, expect, it, vi } from 'vitest';

/** The root loader's server function, with TanStack Start's builder stood in for. */

const m = vi.hoisted(() => ({
  serverTier: vi.fn(async (_url: string) => 'dev' as const),
  getRequestUrl: vi.fn((_opts: unknown) => new URL('https://dev.skate.report/water/abc?x=1')),
}));

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: (fn: unknown) => fn }),
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequestUrl: m.getRequestUrl }));
vi.mock('./deploymentTier', () => ({ serverTier: m.serverTier }));
vi.mock('./env', () => ({ env: { convexUrl: 'https://agile-bee-397.convex.cloud' } }));

import { loadSiteFacts } from './siteFacts';

describe('loadSiteFacts', () => {
  it('is the backend’s tier and the address the page is served at, behind the proxy', async () => {
    const facts = await (loadSiteFacts as unknown as () => Promise<unknown>)();
    expect(facts).toEqual({ tier: 'dev', origin: 'https://dev.skate.report' });
    expect(m.serverTier).toHaveBeenCalledWith('https://agile-bee-397.convex.cloud');
    expect(m.getRequestUrl).toHaveBeenCalledWith({ xForwardedHost: true, xForwardedProto: true });
  });
});
