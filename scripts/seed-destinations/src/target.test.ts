/**
 * **Which deployment the seed CLIs reach** (B07-6, D473): each opens its target through run-log, so
 * the deployment is asked what it is before anything else, every call after carries the same `--prod`
 * and the same frozen choice of deployment, and a deployment that says the wrong tier is refused
 * before any write. And `--apply` with `--prod` (calls made as the operator, `--identity`) is refused
 * before any call at all: it has never been verified on production.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { convexRun, OPERATOR_ON_PRODUCTION } from '@skating/run-log';
import { Exited, provenPath, useLoaderHarness } from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seed } from './bayRequestsCli';
import { main } from './cli';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

/** A deployment that says `tier` (and production's name), and files every row it is sent. */
function deployment(tier: 'dev' | 'production') {
  call.mockImplementation(((fn: string) => {
    if (fn === 'deployment:current') {
      return tier === 'production' ? { tier, name: 'diligent-guanaco-965' } : { tier };
    }
    if (fn === 'corpusRequests:seedBayRequests')
      return [{ name: 'North Bay', status: 'would file' }];
    return undefined;
  }) as typeof convexRun);
}

function bays(): string {
  const file = join(harness.dir(), 'bays.json');
  writeFileSync(file, JSON.stringify([{ name: 'North Bay', parentName: 'Lake Fixture' }]));
  return file;
}

describe('seed-bay-requests, on production', () => {
  it('proves production first, then files the rows there, every call pinned and on --prod', () => {
    deployment('production');
    seed([bays(), '--requester=p1', '--prod']);
    expect(provenPath(call)).toEqual({ askedFirst: true, prod: true, pinned: true, after: 1 });
    expect(call.mock.calls[1]?.[0]).toBe('corpusRequests:seedBayRequests');
    expect(process.stderr.write).toHaveBeenCalledWith(
      '[bay-requests] the deployment that answered says it is production (diligent-guanaco-965).\n',
    );
  });

  it('a deployment that says dev under --prod is refused before anything is filed', () => {
    deployment('dev');
    expect(() => seed([bays(), '--requester=p1', '--prod', '--apply'])).toThrow(new Exited(1));
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });
});

describe('seed (curated boosts), as the operator', () => {
  it('--apply --prod is refused before any call: running as an operator on production is unverified', async () => {
    vi.stubEnv('CONVEX_RUN_AS', 'user_fixture');
    deployment('production');
    await expect(main(['--apply', '--prod'])).rejects.toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
    expect(process.stderr.write).toHaveBeenCalledWith(`[seed] ${OPERATOR_ON_PRODUCTION}.\n`);
  });

  it('a dry run with --prod is not refused for it: it proves production and reads there', async () => {
    deployment('production');
    // The corpus read is the first call after the proof; this stand-in answers it with nothing, so
    // the run stops there, having asked first and read on production, pinned.
    await expect(main(['--prod'])).rejects.toThrow();
    expect(call.mock.calls[0]?.[0]).toBe('deployment:current');
    expect(call.mock.calls[1]?.[0]).toBe('waterBodies:listNamedForSeeding');
    expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: true, pinned: true });
  });
});
