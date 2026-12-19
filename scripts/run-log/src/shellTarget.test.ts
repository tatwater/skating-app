/**
 * The CLIs a shell script reaches a deployment through (B07-6, D473): `call` (one call, proven again
 * and held to the campaign's deployment) and `campaign` (its own `--prod`, and a refusal that is said
 * and fails unless the campaign has already proven its target).
 */

import type { ConvexRunner } from './deploymentTier';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callFromCommandLine } from './callCli';
import { campaignMain, ownProd } from './campaign';
import { CONVEX_RUN_TIMEOUT_MS, ConvexRunTimeout } from './convexRun';
import { chooseDeployment } from './loaderTesting';
import { RUN_LOG_CALL_TIMEOUT_MS } from './runLogger';

/** A deployment that says `answer` when asked, and answers each other call with `result`. */
function deployment(answer: unknown, result: unknown = { ok: 1 }, calls: unknown[][] = []) {
  return (<T>(fn: string, args: unknown, options?: unknown) => {
    calls.push([fn, args, options]);
    if (fn === 'deployment:current') return answer as T;
    if (fn === 'boom:now') throw new Error('Server Error: it broke');
    return result as T;
  }) as ConvexRunner;
}

beforeEach(() => chooseDeployment(vi.stubEnv, 'dev:agile-bee-397'));
afterEach(() => vi.unstubAllEnvs());

describe('call: one call from a shell, through the pinned route', () => {
  const run = (args: string[], run: ConvexRunner) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = callFromCommandLine(
      args,
      run,
      (t) => out.push(t),
      (t) => err.push(t),
    );
    return { code, out: out.join(''), err: err.join('') };
  };

  it('proves the deployment, then makes the call on it and prints the result as JSON', () => {
    const calls: unknown[][] = [];
    const answer = { tier: 'production', name: 'diligent-guanaco-965' };
    const r = run(
      ['--prod', 'waterBodies:pruneNotInCampaign', '{"campaignId":"c","apply":false}'],
      deployment(answer, { isDone: true, sample: [] }, calls),
    );
    expect(r).toEqual({
      code: 0,
      out: '{"isDone":true,"sample":[]}\n',
      err: '[call] the deployment that answered says it is production (diligent-guanaco-965).\n',
    });
    expect(calls.map(([fn, args]) => [fn, args])).toEqual([
      ['deployment:current', {}],
      ['waterBodies:pruneNotInCampaign', { campaignId: 'c', apply: false }],
    ]);
    for (const [, , options] of calls) {
      expect(options).toMatchObject({
        prod: true,
        env: { CONVEX_DEPLOYMENT: 'dev:agile-bee-397' },
      });
    }
  });

  it('a function with no arguments is called with none, and a null result prints null', () => {
    const calls: unknown[][] = [];
    expect(
      run(
        ['basemap:generateUploadUrl'],
        deployment({ tier: 'dev', name: 'agile-bee-397' }, null, calls),
      ),
    ).toMatchObject({
      code: 0,
      out: 'null\n',
    });
    expect(calls[1]?.slice(0, 2)).toEqual(['basemap:generateUploadUrl', {}]);
  });

  it('held to the campaign: another deployment is refused before the call is made', () => {
    vi.stubEnv('RUN_TARGET_TIER', 'dev');
    vi.stubEnv('RUN_TARGET_NAME', 'agile-bee-397');
    const calls: unknown[][] = [];
    const r = run(['x:y'], deployment({ tier: 'dev', name: 'other-dev-5' }, {}, calls));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toMatch(
      /^\[call\] refusing: dev:agile-bee-397 names agile-bee-397, but other-dev-5 answered/,
    );
    expect(calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('a failed call says why and fails; a bad command line is a usage error, before any call', () => {
    expect(run(['boom:now'], deployment({ tier: 'dev', name: 'agile-bee-397' }))).toMatchObject({
      code: 1,
      err: expect.stringContaining('[call] boom:now failed: Server Error: it broke'),
    });
    const calls: unknown[][] = [];
    for (const args of [[], ['not a function'], ['a:b', '{}', 'extra'], ['a:b', '{nope']]) {
      // 1, as confirm-target's usage error is: through pnpm every failure is 1 anyway.
      expect(run(args, deployment({ tier: 'dev', name: 'agile-bee-397' }, {}, calls)).code).toBe(1);
    }
    expect(calls).toEqual([]);
  });
});

describe('campaign: its own --prod, and a refusal that is never silent', () => {
  it('reads --prod only before --: the campaign’s own flags keep theirs', () => {
    expect(ownProd(['--prod', 'open', 'c1', '--plan=load', '--', '--prod', '--refresh'])).toEqual({
      prod: true,
      rest: ['open', 'c1', '--plan=load', '--', '--prod', '--refresh'],
    });
    expect(ownProd(['open', 'c1', '--', '--prod'])).toEqual({
      prod: false,
      rest: ['open', 'c1', '--', '--prod'],
    });
    expect(ownProd(['pass', 'r1', 'load', '--prod'])).toEqual({
      prod: true,
      rest: ['pass', 'r1', 'load'],
    });
  });

  const main = (argv: string[], run: ConvexRunner, env: Record<string, string | undefined>) => {
    const out: string[] = [];
    const warn: string[] = [];
    const code = campaignMain(
      argv,
      run,
      env,
      (t) => out.push(t),
      (t) => warn.push(t),
    );
    return { code, out: out.join(''), warn: warn.join('') };
  };

  it('with --prod, proves production and opens the row there, every call pinned and on --prod', () => {
    const calls: unknown[][] = [];
    const run = (<T>(fn: string, args: unknown, options?: unknown): T => {
      calls.push([fn, args, options]);
      if (fn === 'deployment:current')
        return { tier: 'production', name: 'diligent-guanaco-965' } as T;
      if (fn === 'importRuns:start') return 'camp_1' as T;
      return { stop: false, markedFailed: false, stored: 1, dropped: 0 } as T;
    }) as ConvexRunner;
    const r = main(['--prod', 'open', 'c-prod', '--plan=load', '--', '--prod'], run, {});
    expect(r).toMatchObject({ code: 0, out: 'camp_1\n' });
    expect(calls.find(([fn]) => fn === 'importRuns:start')?.[1]).toMatchObject({
      deployment: 'prod:diligent-guanaco-965',
      isProd: true,
      campaign: { flags: ['--prod'] },
    });
    for (const [, , options] of calls) expect(options).toMatchObject({ prod: true });
  });

  it('a stalled proof at close is cut at the bookkeeping limit, and the verb still exits as designed', () => {
    const calls: unknown[][] = [];
    // The proof never answers: the CLI gives it up at the bound it was handed, as `convexRun` does.
    const stalled = (<T>(fn: string, args: unknown, options?: { timeoutMs?: number }): T => {
      calls.push([fn, args, options]);
      throw new ConvexRunTimeout(fn, options?.timeoutMs ?? CONVEX_RUN_TIMEOUT_MS);
    }) as ConvexRunner;
    const close = ['close', 'camp_1', '--exit=0', '--last-pass=load'];
    const underCampaign = main(close, stalled, { RUN_TARGET_TIER: 'dev' });
    expect(underCampaign.code).toBe(0);
    expect(underCampaign.warn).toMatch(
      /the campaign's own row was not written: refusing: .*didn't answer within 60 s/,
    );
    const byHand = main(close, stalled, {});
    expect(byHand.code).toBe(1);
    // One call each, the proof, bounded to one beat: never the ten-minute default.
    expect(calls).toEqual([
      ['deployment:current', {}, expect.objectContaining({ timeoutMs: RUN_LOG_CALL_TIMEOUT_MS })],
      ['deployment:current', {}, expect.objectContaining({ timeoutMs: RUN_LOG_CALL_TIMEOUT_MS })],
    ]);
  });

  it('a refusal by hand is said and fails; under a campaign that proved its target it is said and goes on', () => {
    const calls: unknown[][] = [];
    const byHand = main(['open', 'c1', '--plan=load'], deployment({ tier: null }, {}, calls), {});
    expect(byHand.code).toBe(1);
    expect(byHand.warn).toMatch(
      /^\[run-log\] campaign: refusing: the deployment that answered states no tier/,
    );
    const underCampaign = main(['open', 'c1', '--plan=load'], deployment({ tier: 'production' }), {
      RUN_TARGET_TIER: 'dev',
    });
    expect(underCampaign.code).toBe(0);
    expect(underCampaign.out).toBe('');
    expect(underCampaign.warn).toMatch(
      /^\[run-log\] campaign: the campaign's own row was not written: refusing: .*Its passes prove their own target/,
    );
    expect(calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });
});
