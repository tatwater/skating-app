import type { ConvexRunner } from './deploymentTier';
import type { ConvexCaller } from './runLogger';

import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { confirmFromCommandLine } from './confirmTarget';
import {
  askTier,
  callerFor,
  confirmTier,
  openTarget,
  prodTarget,
  resolveTarget,
  TARGET_TIER_VARIABLE,
  tierRefusal,
} from './deploymentTier';

/** A stand-in for `convexRun`: answers `deployment:current` with `tier`, records every call. */
function deployment(tier: unknown, calls: unknown[][] = []): ConvexRunner {
  return (<T>(fn: string, args: unknown, options?: unknown) => {
    calls.push([fn, args, options]);
    if (fn === 'deployment:current') {
      if (tier instanceof Error) throw tier;
      return tier as T;
    }
    return 'wrote' as T;
  }) as ConvexRunner;
}
const DEV = { label: 'dev:agile-bee-397', isDev: true, isProd: false };
const quiet = { env: {}, resolve: () => DEV };

describe('a --prod that chooses production', () => {
  it('passes --prod on to every call, the run logger’s among them; without it, nothing added', () => {
    const call = vi.fn(() => 'ok') as unknown as ConvexRunner;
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

  it('with --prod, only production; without it, only dev; no tier and no answer refused both ways', () => {
    expect(tierRefusal(true, { answered: { tier: 'production' } })).toBeNull();
    expect(tierRefusal(false, { answered: { tier: 'dev' } })).toBeNull();
    expect(tierRefusal(true, { answered: { tier: 'dev' } })).toMatch(
      /--prod was given, but .* says it is dev.*CONVEX_DEPLOY_KEY/,
    );
    expect(tierRefusal(false, { answered: { tier: 'production' } })).toMatch(/re-run with --prod/);
    expect(tierRefusal(false, { answered: { tier: null } })).toContain(
      'convex env set DEPLOYMENT_TIER dev)',
    );
    expect(tierRefusal(true, { answered: { tier: null } })).toContain(
      'convex env set DEPLOYMENT_TIER production --prod)',
    );
    expect(tierRefusal(false, { unanswered: 'no such function' })).toMatch(
      /didn't answer deployment:current \(no such function\).*pnpm convex-dev --once/,
    );
    expect(tierRefusal(true, { unanswered: 'x' })).toContain('Deploy production workflow');
  });

  it('asks through the caller it is given, and a failure or an empty answer is no answer', () => {
    const answers =
      (value: unknown): ConvexCaller =>
      <T>(fn: string) => {
        expect(fn).toBe('deployment:current');
        return value as T;
      };
    expect(askTier(answers({ tier: 'dev' }))).toEqual({ answered: { tier: 'dev' } });
    expect(askTier(answers(null))).toEqual({ unanswered: 'it answered nothing' });
    expect(askTier(answers(undefined))).toEqual({ unanswered: 'it answered nothing' });
    const failing = (message: unknown): ConvexCaller =>
      (() => {
        throw message;
      }) as ConvexCaller;
    expect(
      askTier(failing(new Error('\nCould not find function deployment:current\nmore'))),
    ).toEqual({ unanswered: 'Could not find function deployment:current' });
    expect(askTier(failing(new Error('x'.repeat(400))))).toEqual({
      unanswered: `${'x'.repeat(157)}...`,
    });
    expect(askTier(failing(new Error('')))).toEqual({ unanswered: 'no reason given' });
    expect(askTier(failing('a string'))).toEqual({ unanswered: 'a string' });
    expect(confirmTier(answers({ tier: 'production' }), true)).toBeNull();
    expect(confirmTier(answers({ tier: 'dev' }), true)).toContain('says it is dev');
  });

  it('labels the run row as production, not as .env.local’s deployment', () => {
    expect(prodTarget()).toEqual({ label: 'prod (convex run --prod)', isDev: false, isProd: true });
  });
});

describe('opening a target', () => {
  it('asks before anything else, through the same flag every later call carries', () => {
    const calls: unknown[][] = [];
    const result = resolveTarget(deployment({ tier: 'production' }, calls), true, quiet);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.opened.target).toEqual({
      label: 'prod (convex run --prod)',
      isDev: false,
      isProd: true,
    });
    result.opened.call('waterBodies:importCanonical', { bodies: [] });
    expect(calls).toEqual([
      ['deployment:current', {}, { prod: true }],
      ['waterBodies:importCanonical', { bodies: [] }, { prod: true }],
    ]);
  });

  it('without --prod, names the key’s or .env.local’s deployment and proves it is dev', () => {
    const calls: unknown[][] = [];
    const result = resolveTarget(deployment({ tier: 'dev' }, calls), false, quiet);
    expect(result).toMatchObject({ ok: true, opened: { tier: 'dev', target: DEV, prod: false } });
    expect(calls).toEqual([['deployment:current', {}, undefined]]);
  });

  it('a deployment the key names as production is refused without --prod, before any call', () => {
    const calls: unknown[][] = [];
    const result = resolveTarget(deployment({ tier: 'dev' }, calls), false, {
      env: {},
      resolve: () => ({ label: 'prod:diligent-guanaco-965', isDev: false, isProd: true }),
    });
    expect(result).toEqual({
      ok: false,
      why: 'refusing: prod:diligent-guanaco-965 names production; re-run with --prod if that is meant',
    });
    expect(calls).toEqual([]);
  });

  it('a local backend that states dev is dev: the tier decides, not the label', () => {
    const result = resolveTarget(deployment({ tier: 'dev' }), false, {
      env: {},
      resolve: () => ({ label: 'local:local-teagan', isDev: false, isProd: false }),
    });
    expect(result).toMatchObject({ ok: true, opened: { target: { isDev: true } } });
  });

  it('refuses no tier, no answer, and the wrong tier', () => {
    for (const [answer, prod] of [
      [{ tier: null }, false],
      [new Error('Could not find function'), false],
      [{ tier: 'production' }, false],
      [{ tier: 'dev' }, true],
      [{ tier: null }, true],
    ] as const) {
      expect(resolveTarget(deployment(answer), prod, quiet).ok).toBe(false);
    }
  });

  it('holds a pass to the tier its campaign proved', () => {
    const env = { [TARGET_TIER_VARIABLE]: 'production' };
    expect(resolveTarget(deployment({ tier: 'dev' }), false, { ...quiet, env })).toEqual({
      ok: false,
      why: 'refusing: this campaign confirmed production (RUN_TARGET_TIER), but this pass reached dev; nothing was written',
    });
    for (const campaign of ['dev', '']) {
      expect(
        resolveTarget(deployment({ tier: 'dev' }), false, {
          ...quiet,
          env: { [TARGET_TIER_VARIABLE]: campaign },
        }).ok,
      ).toBe(true);
    }
  });

  it('openTarget says which deployment answered, or why not and exits 1', () => {
    const said: string[] = [];
    const exit = ((code: number) => {
      throw new Error(`exit ${code}`);
    }) as (code: number) => never;
    const world = { ...quiet, say: (l: string) => said.push(l), exit };
    expect(openTarget(deployment({ tier: 'dev' }), { prod: false, tag: 'etl' }, world).tier).toBe(
      'dev',
    );
    expect(said).toEqual([
      '[etl] the deployment that answered says it is dev (dev:agile-bee-397).',
    ]);
    expect(() =>
      openTarget(deployment({ tier: null }), { prod: false, tag: 'etl' }, world),
    ).toThrow('exit 1');
    expect(said[1]).toMatch(/^\[etl\] refusing: the deployment that answered states no tier/);
  });

  it('openTarget defaults to stderr, process.exit and the real environment', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exited');
    }) as typeof process.exit);
    vi.stubEnv('CONVEX_DEPLOY_KEY', undefined);
    vi.stubEnv('CONVEX_DEPLOYMENT', 'dev:agile-bee-397');
    vi.stubEnv(TARGET_TIER_VARIABLE, undefined);
    try {
      expect(openTarget(deployment({ tier: 'dev' }), { prod: false, tag: 't' }).tier).toBe('dev');
      expect(() =>
        openTarget(deployment({ tier: 'production' }), { prod: false, tag: 't' }),
      ).toThrow('exited');
      expect(write).toHaveBeenCalledWith(expect.stringMatching(/^\[t\] refusing/));
    } finally {
      vi.unstubAllEnvs();
      write.mockRestore();
      exit.mockRestore();
    }
  });
});

describe('confirm-target, for a shell script', () => {
  it('prints the tier alone on stdout, or says why not and exits 1', () => {
    vi.stubEnv('CONVEX_DEPLOY_KEY', undefined);
    vi.stubEnv('CONVEX_DEPLOYMENT', 'dev:agile-bee-397');
    vi.stubEnv(TARGET_TIER_VARIABLE, undefined);
    try {
      const out: string[] = [];
      const err: string[] = [];
      const calls: unknown[][] = [];
      const run = (args: string[], answer: unknown) =>
        confirmFromCommandLine(
          args,
          deployment(answer, calls),
          (t) => out.push(t),
          (t) => err.push(t),
        );
      expect(run(['--prod'], { tier: 'production' })).toBe(0);
      expect(out).toEqual(['production\n']);
      expect(calls).toEqual([['deployment:current', {}, { prod: true }]]);
      expect(run([], { tier: 'production' })).toBe(1);
      expect(out).toHaveLength(1);
      expect(err.at(-1)).toMatch(/^\[confirm-target\] refusing: .* re-run with --prod/);
      expect(run(['--apply'], { tier: 'dev' })).toBe(1);
      expect(err.at(-1)).toContain('usage: confirm-target [--prod]');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
