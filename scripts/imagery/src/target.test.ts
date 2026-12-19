/**
 * **Which deployment the imagery CLIs read** (B07-6, D473): `ingest-window` (and `bake-masks`, the
 * same `openTarget` line) asks the deployment what it is before its first read; with `--prod` only
 * production passes, every call after carries `--prod` and the frozen choice of deployment, and a
 * deployment that says dev is refused before anything is read.
 */

import { convexRun } from '@skating/run-log';
import { Exited, provenPath, useLoaderHarness } from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from './ingestWindowCli';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
useLoaderHarness(call, { beforeEach, afterEach, vi });

const STATUS = {
  config: {
    version: 3,
    settings: { startMonthDay: '11-01', freezeC: -2, sentinelNights: 2, imageryNudgeC: -5 },
    sentinels: [],
  },
  record: null,
};

function deployment(tier: 'dev' | 'production') {
  call.mockImplementation(((fn: string) => {
    if (fn === 'deployment:current')
      return { tier, name: tier === 'dev' ? 'agile-bee-397' : 'diligent-guanaco-965' };
    if (fn === 'seasonWatch:cliStatus') return STATUS;
    return undefined;
  }) as typeof convexRun);
}

describe('ingest-window, on production', () => {
  it('proves production first and reads the watch there, pinned and on --prod', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    deployment('production');
    main(['--season=winter-2026-27', '--prod']);
    expect(provenPath(call)).toEqual({ askedFirst: true, prod: true, pinned: true, after: 1 });
    expect(call.mock.calls[1]?.slice(0, 2)).toEqual([
      'seasonWatch:cliStatus',
      { season: 'winter-2026-27' },
    ]);
  });

  it('a deployment that says dev under --prod is refused before anything is read', () => {
    deployment('dev');
    expect(() => main(['--prod'])).toThrow(new Exited(1));
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('without --prod, dev is proven and read, never production', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    deployment('dev');
    main(['--season=winter-2026-27']);
    expect(provenPath(call)).toEqual({ askedFirst: true, prod: false, pinned: true, after: 1 });
    deployment('production');
    expect(() => main([])).toThrow(new Exited(1));
  });
});
