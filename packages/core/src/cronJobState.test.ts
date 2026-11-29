import { describe, expect, it } from 'vitest';
import { CHAIN_QUIET_MS, type ChainState } from './cronChain';
import { cronOpenRunAt } from './cronJobState';
import { CRON_KILLED_AFTER_MS } from './cronLiveness';

const T = 1_764_201_600_000;

describe('cronOpenRunAt (the open run the rule reads)', () => {
  const chain = (over: Partial<ChainState> = {}): ChainState => ({
    open: 1,
    steps: 3,
    progressAt: T,
    lines: 4,
    ...over,
  });
  it('is none for no run, an unchained run, or a closed chain', () => {
    expect(cronOpenRunAt(null, T)).toBeNull();
    expect(cronOpenRunAt(undefined, T)).toBeNull();
    expect(cronOpenRunAt({ startedAt: T, chain: null }, T)).toBeNull();
    expect(cronOpenRunAt({ startedAt: T, chain: chain({ open: 0 }) }, T)).toBeNull();
  });
  it('reads the chain by core’s chainLiveness at now', () => {
    const r = { startedAt: T - 5, chain: chain() };
    expect(cronOpenRunAt(r, T)).toEqual({ liveness: 'running', startedAt: T - 5, progressAt: T });
    expect(cronOpenRunAt(r, T + CHAIN_QUIET_MS + 1)?.liveness).toBe('quiet');
    expect(cronOpenRunAt(r, T + CRON_KILLED_AFTER_MS + 1)?.liveness).toBe('stopped');
  });
});
