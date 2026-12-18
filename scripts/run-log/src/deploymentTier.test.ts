import type { ConvexCaller } from './runLogger';

import { describe, expect, it, vi } from 'vitest';
import { callerFor, confirmTier, prodTarget, tierRefusal } from './deploymentTier';

describe('a --prod that chooses production', () => {
  it('passes --prod on to every call, the run logger’s among them; without it, nothing added', () => {
    const call = vi.fn(() => 'ok') as unknown as Parameters<typeof callerFor>[0];
    callerFor(call, true)('waterBodies:backfillCells', { batchSize: 1 }, { timeoutMs: 5 });
    expect(call).toHaveBeenLastCalledWith(
      'waterBodies:backfillCells',
      { batchSize: 1 },
      { timeoutMs: 5, prod: true },
    );
    callerFor(call, true)('importRuns:start', {});
    expect(call).toHaveBeenLastCalledWith('importRuns:start', {}, { prod: true });
    callerFor(call, false)('importRuns:start', {}, { shielded: true });
    expect(call).toHaveBeenLastCalledWith('importRuns:start', {}, { shielded: true });
  });

  it('with --prod, only a deployment that says production; without it, never production', () => {
    expect(tierRefusal(true, { tier: 'production' })).toBeNull();
    for (const answered of [{ tier: 'dev' as const }, { tier: null }, null]) {
      expect(tierRefusal(true, answered)).toMatch(/^refusing: --prod was given/);
    }
    expect(tierRefusal(false, { tier: 'production' })).toMatch(/re-run with --prod/);
    for (const answered of [{ tier: 'dev' as const }, { tier: null }, null]) {
      expect(tierRefusal(false, answered)).toBeNull();
    }
  });

  it('asks deployment:current through the same caller, and a deployment that can’t answer can’t be production', () => {
    const answers = (value: unknown): ConvexCaller =>
      (<T>(fn: string) => {
        expect(fn).toBe('deployment:current');
        return value as T;
      }) as ConvexCaller;
    expect(confirmTier(answers({ tier: 'production' }), true)).toBeNull();
    expect(confirmTier(answers({ tier: 'dev' }), true)).toContain('not production');
    expect(confirmTier(answers({ tier: 'production' }), false)).toContain('is production');
    const failing = (() => {
      throw new Error('no such function');
    }) as ConvexCaller;
    expect(confirmTier(failing, true)).toContain('unset');
    expect(confirmTier(failing, false)).toBeNull();
  });

  it('labels the run row as production, not as .env.local’s deployment', () => {
    expect(prodTarget()).toEqual({ label: 'prod (convex run --prod)', isDev: false, isProd: true });
  });
});
