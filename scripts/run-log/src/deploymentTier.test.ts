import type { DeploymentSelection } from './deployment';
import type { ConvexRunner } from './deploymentTier';
import type { ConvexCaller } from './runLogger';

import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { CONFIRMED_ANSWER, confirmFromCommandLine } from './confirmTarget';
import {
  answeredName,
  askTier,
  callerFor,
  DEV_DEPLOYMENT_NAME,
  describeAnswer,
  mainCodeRoute,
  OPERATOR_ON_PRODUCTION,
  openTarget,
  PRODUCTION_DEPLOYMENT_NAME,
  resolveTarget,
  TARGET_NAME_VARIABLE,
  TARGET_TIER_VARIABLE,
  tierRefusal,
  tryOpenTarget,
} from './deploymentTier';
import { chooseDeployment } from './loaderTesting';
import { serverSentence } from './serverSentence';

/** A stand-in for `convexRun`: answers `deployment:current` with `answer`, records every call. */
function deployment(answer: unknown, calls: unknown[][] = []): ConvexRunner {
  return (<T>(fn: string, args: unknown, options?: unknown) => {
    calls.push([fn, args, options]);
    if (fn === 'deployment:current') {
      if (answer instanceof Error) throw answer;
      return answer as T;
    }
    return 'wrote' as T;
  }) as ConvexRunner;
}

/** The frozen choice a selection hands every call. */
const PIN = {
  CONVEX_DEPLOY_KEY: '',
  CONVEX_DEPLOYMENT_TOKEN: '',
  CONVEX_SELF_HOSTED_URL: '',
  CONVEX_SELF_HOSTED_ADMIN_KEY: '',
  CONVEX_DEPLOYMENT: 'dev:agile-bee-397',
};
const selection = (label: string, isDev: boolean, isProd: boolean): DeploymentSelection => ({
  label,
  isDev,
  isProd,
  env: { ...PIN, CONVEX_DEPLOYMENT: label },
});
const DEV = selection('dev:agile-bee-397', true, false);
const quiet = { env: {}, select: () => DEV };
/** Dev as it answers since it gives its name. */
const DEV_ANSWER = { tier: 'dev', name: 'agile-bee-397' };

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
    callerFor(call, false)('importRuns:start', {});
    expect(call).toHaveBeenLastCalledWith('importRuns:start', {});
  });

  it('pins every call to the frozen choice, with or without --prod', () => {
    const call = vi.fn(() => 'ok') as unknown as ConvexRunner;
    callerFor(call, false, PIN)('importRuns:start', {});
    expect(call).toHaveBeenLastCalledWith('importRuns:start', {}, { env: PIN });
    callerFor(call, true, PIN)('importRuns:start', {}, { shielded: true });
    expect(call).toHaveBeenLastCalledWith(
      'importRuns:start',
      {},
      { shielded: true, env: PIN, prod: true },
    );
  });

  it('a call as a person under --prod is refused before it is made; on dev it goes', () => {
    const call = vi.fn(() => 'ok') as unknown as ConvexRunner;
    const runAs = { as: 'user_1', via: 'seed-destinations' };
    expect(() => callerFor(call, true)('waterBodies:setCuratedBoost', {}, { runAs })).toThrow(
      OPERATOR_ON_PRODUCTION,
    );
    expect(call).not.toHaveBeenCalled();
    callerFor(call, false)('waterBodies:setCuratedBoost', {}, { runAs });
    expect(call).toHaveBeenLastCalledWith('waterBodies:setCuratedBoost', {}, { runAs });
  });

  it('with --prod, only production; without it, only dev; no tier and no answer refused both ways', () => {
    expect(tierRefusal(true, { answered: { tier: 'production' } })).toBeNull();
    expect(tierRefusal(false, { answered: { tier: 'dev' } })).toBeNull();
    expect(tierRefusal(true, { answered: { tier: 'dev' } })).toMatch(
      /--prod was given, but .* says it is dev.*CONVEX_DEPLOY_KEY.*until this command has finished/,
    );
    expect(tierRefusal(false, { answered: { tier: 'production' } })).toMatch(/re-run with --prod/);
  });

  it('every hint names a route this repository uses: never convex env set --prod, never a hand deploy mid-campaign', () => {
    const hints = [
      tierRefusal(false, { answered: { tier: null } }),
      tierRefusal(true, { answered: { tier: null } }),
      tierRefusal(false, { unanswered: 'no such function' }),
      tierRefusal(true, { unanswered: 'x' }),
      tierRefusal(true, { answered: { tier: 'dev' } }),
    ];
    for (const hint of hints) {
      expect(hint).not.toMatch(/convex env set/);
      expect(hint).not.toMatch(/convex-dev --once/);
      expect(hint).not.toMatch(/convex deploy/);
    }
    expect(hints[0]).toContain('set-variables -- --tier dev --deployment agile-bee-397');
    expect(hints[0]).toContain('DEPLOYMENT_TIER=dev on that backend');
    expect(hints[1]).toContain(
      'set-variables -- --tier production --deployment diligent-guanaco-965',
    );
    expect(hints[2]).toMatch(/didn't answer deployment:current \(no such function\)/);
    expect(hints[2]).toContain('Deploy dev workflow');
    expect(hints[2]).toContain('never while a campaign runs');
    expect(hints[3]).toContain('Deploy production workflow');
  });

  it('with no deployment chosen, says so and how to choose one, never that one needs newer code', () => {
    // The founder's first run (2026-12-19) in a checkout with no packages/convex/.env.local: what
    // convex run's failure throws (`serverSentence` of its stderr), through the proof to the line.
    const stderr = [
      '✖ No CONVEX_DEPLOYMENT set, run `npx convex dev` to configure a Convex project',
      'Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL',
      '',
      '  × "pnpm recursive exec" failed in /Users/someone/Code/skating/.claude/worktrees/',
      '  │ packages/convex',
      '',
    ].join('\n');
    for (const prod of [false, true]) {
      const result = resolveTarget(deployment(new Error(serverSentence(stderr))), prod, {
        env: {},
        select: () => selection('unknown', false, false),
      });
      if (result.ok) throw new Error('opened');
      expect(result.reason).toEqual({ kind: 'unanswered' });
      expect(result.why).toMatch(/^refusing: no deployment is chosen/);
      expect(result.why).toContain('packages/convex/.env.local');
      expect(result.why).toContain(DEV_DEPLOYMENT_NAME);
      expect(result.why).not.toMatch(/│|ERR_PNPM|needs main's|Deploy (dev|production) workflow/);
      expect(result.why.includes('--prod finds production')).toBe(prod);
    }
    // Matched loosely: a reworded line from a later CLI still reads as none chosen.
    expect(tierRefusal(false, { unanswered: '✖ no CONVEX_DEPLOYMENT is set.' })).toMatch(
      /no deployment is chosen/,
    );
    // A production with no functions still gets the CLI's own sentence and the route to main's code.
    const missing = tierRefusal(true, {
      unanswered:
        "Could not find function for 'deployment:current'. Did you forget to run `npx convex dev`?",
    });
    expect(missing).toContain(
      "(Could not find function for 'deployment:current'. Did you forget to run `npx convex dev`?)",
    );
    expect(missing).toContain('Deploy production workflow');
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
    expect(askTier(answers('dev'))).toEqual({ unanswered: 'it answered nothing' });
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
    expect(tierRefusal(true, askTier(answers({ tier: 'production' })))).toBeNull();
    expect(tierRefusal(true, askTier(answers({ tier: 'dev' })))).toContain('says it is dev');
  });

  it('reads a name only when it is one a deployment could have', () => {
    expect(answeredName({ tier: 'dev', name: 'agile-bee-397' })).toBe('agile-bee-397');
    for (const name of [undefined, null, '', 'Agile-Bee-397', 'agile-bee', 'a b-1', 7]) {
      expect(answeredName({ tier: 'dev', name } as never)).toBeNull();
    }
    expect(describeAnswer('production', 'diligent-guanaco-965')).toBe(
      'production (diligent-guanaco-965)',
    );
    expect(describeAnswer('dev', null)).toMatch(/^dev \(its name is unknown/);
  });
});

describe('opening a target', () => {
  it('asks before anything else, through the same flag and pin every later call carries', () => {
    const calls: unknown[][] = [];
    const answer = { tier: 'production', name: 'diligent-guanaco-965' };
    const result = resolveTarget(deployment(answer, calls), true, quiet);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.opened).toMatchObject({
      tier: 'production',
      name: 'diligent-guanaco-965',
      target: { label: 'prod:diligent-guanaco-965', isDev: false, isProd: true },
    });
    result.opened.call('waterBodies:importCanonical', { bodies: [] });
    expect(calls).toEqual([
      ['deployment:current', {}, { env: DEV.env, prod: true }],
      ['waterBodies:importCanonical', { bodies: [] }, { env: DEV.env, prod: true }],
    ]);
  });

  it('--prod reaches only this project’s production, by its name: none, or another, is refused', () => {
    const nameless = resolveTarget(deployment({ tier: 'production' }), true, quiet);
    expect(nameless).toMatchObject({ ok: false });
    expect(nameless.ok ? '' : nameless.why).toBe(
      `refusing: --prod was given and the deployment that answered says it is production, but it gives no name, so it can't be confirmed as this project's production (diligent-guanaco-965). It needs main's code: ${mainCodeRoute(true)}. Then run this again; nothing was written`,
    );
    const other = resolveTarget(
      deployment({ tier: 'production', name: 'other-project-12' }),
      true,
      quiet,
    );
    expect(other.ok ? '' : other.why).toBe(
      "refusing: --prod was given, but the production that answered is other-project-12, not this project's (diligent-guanaco-965): the key or packages/convex/.env.local names another project; nothing was written",
    );
    expect(PRODUCTION_DEPLOYMENT_NAME).toBe('diligent-guanaco-965');
  });

  it('backfill-cells’ open line under --prod starts with the words the runbook’s step 4.5 checks', () => {
    const said: string[] = [];
    const answer = { tier: 'production', name: 'diligent-guanaco-965' };
    expect(
      tryOpenTarget(
        deployment(answer),
        { prod: true, tag: 'cells' },
        { ...quiet, say: (l) => said.push(l) },
      ),
    ).not.toBeNull();
    expect(said).toEqual([
      '[cells] the deployment that answered says it is production (diligent-guanaco-965).',
    ]);
    expect(said[0]).toMatch(/^\[cells\] the deployment that answered says it is production/);
  });

  it('a choice naming this project’s dev must be answered by that name; a local backend by its tier', () => {
    const nameless = resolveTarget(deployment({ tier: 'dev' }), false, quiet);
    expect(nameless.ok ? '' : nameless.why).toBe(
      `refusing: dev:agile-bee-397 names this project's dev, but the deployment that answered gives no name, so it can't be confirmed as it. It needs main's code: ${mainCodeRoute(false)}. Then run this again; nothing was written`,
    );
    expect(DEV_DEPLOYMENT_NAME).toBe('agile-bee-397');
    const local = { env: {}, select: () => selection('local:local-fixture', false, false) };
    expect(resolveTarget(deployment({ tier: 'dev' }), false, local)).toMatchObject({
      ok: true,
      opened: { name: null, target: { label: 'local:local-fixture', isDev: true } },
    });
  });

  it('without --prod, names the key’s or .env.local’s deployment and proves it is dev', () => {
    const calls: unknown[][] = [];
    const result = resolveTarget(deployment(DEV_ANSWER, calls), false, quiet);
    expect(result).toMatchObject({
      ok: true,
      opened: {
        tier: 'dev',
        target: { label: DEV.label, isDev: true },
        chosen: { label: DEV.label, isDev: true, isProd: false },
        prod: false,
      },
    });
    expect(calls).toEqual([['deployment:current', {}, { env: DEV.env }]]);
  });

  it('a deployment the key names as production is refused without --prod, before any call', () => {
    const calls: unknown[][] = [];
    const result = resolveTarget(deployment(DEV_ANSWER, calls), false, {
      env: {},
      select: () => selection('prod:diligent-guanaco-965', false, true),
    });
    expect(result).toEqual({
      ok: false,
      why: 'refusing: prod:diligent-guanaco-965 names production; re-run with --prod if that is meant',
      reason: { kind: 'namesProduction' },
      chosen: { label: 'prod:diligent-guanaco-965', isDev: false, isProd: true },
    });
    expect(calls).toEqual([]);
  });

  it('a name that disagrees with the one the choice was made by is refused', () => {
    const result = resolveTarget(deployment({ tier: 'dev', name: 'other-dev-5' }), false, quiet);
    expect(result).toMatchObject({
      ok: false,
      why: 'refusing: dev:agile-bee-397 names agile-bee-397, but other-dev-5 answered; nothing was written',
      reason: { kind: 'name' },
    });
  });

  it('a local backend that states dev is dev: the tier decides, not the label', () => {
    const result = resolveTarget(deployment({ tier: 'dev', name: null }), false, {
      env: {},
      select: () => selection('local:local-fixture', false, false),
    });
    expect(result).toMatchObject({
      ok: true,
      opened: { name: null, target: { label: 'local:local-fixture', isDev: true } },
    });
  });

  it('refuses no tier, no answer, and the wrong tier, each by its own kind', () => {
    for (const [answer, prod, reason] of [
      [{ tier: null }, false, { kind: 'noTier' }],
      [new Error('Could not find function'), false, { kind: 'unanswered' }],
      [{ tier: 'production' }, false, { kind: 'wrongTier', answered: 'production' }],
      [{ tier: 'dev' }, true, { kind: 'wrongTier', answered: 'dev' }],
      [{ tier: null }, true, { kind: 'noTier' }],
    ] as const) {
      expect(resolveTarget(deployment(answer), prod, quiet)).toMatchObject({ ok: false, reason });
    }
  });

  it('a run that makes calls as a person is refused on production before any call', () => {
    const calls: unknown[][] = [];
    expect(
      resolveTarget(deployment({ tier: 'production' }, calls), true, {
        ...quiet,
        asOperator: true,
      }),
    ).toEqual({ ok: false, why: OPERATOR_ON_PRODUCTION, reason: { kind: 'operator' } });
    expect(calls).toEqual([]);
    expect(OPERATOR_ON_PRODUCTION).toContain(
      'running as an operator on production has not been verified yet',
    );
    // On dev it opens as any other.
    expect(resolveTarget(deployment(DEV_ANSWER), false, { ...quiet, asOperator: true }).ok).toBe(
      true,
    );
  });

  it('holds a pass to the tier its campaign proved', () => {
    const env = { [TARGET_TIER_VARIABLE]: 'production' };
    expect(resolveTarget(deployment(DEV_ANSWER), false, { ...quiet, env })).toMatchObject({
      ok: false,
      why: 'refusing: this campaign confirmed production (RUN_TARGET_TIER), but this pass reached dev; nothing was written',
      reason: { kind: 'campaign' },
    });
    for (const campaign of ['dev', '']) {
      expect(
        resolveTarget(deployment(DEV_ANSWER), false, {
          ...quiet,
          env: { [TARGET_TIER_VARIABLE]: campaign },
        }).ok,
      ).toBe(true);
    }
  });

  it('holds a pass to the name its campaign proved, and one that gives none is not it', () => {
    const env = { [TARGET_TIER_VARIABLE]: 'dev', [TARGET_NAME_VARIABLE]: 'agile-bee-397' };
    expect(
      resolveTarget(deployment({ tier: 'dev', name: 'agile-bee-397' }), false, { ...quiet, env })
        .ok,
    ).toBe(true);
    const local = { env, select: () => selection('local:local-fixture', false, false) };
    expect(
      resolveTarget(deployment({ tier: 'dev', name: 'other-dev-5' }), false, local),
    ).toMatchObject({
      ok: false,
      why: 'refusing: this campaign confirmed agile-bee-397 (RUN_TARGET_NAME), but this pass reached other-dev-5; nothing was written',
      reason: { kind: 'campaign' },
    });
    expect(resolveTarget(deployment({ tier: 'dev' }), false, local)).toMatchObject({
      ok: false,
      why: expect.stringContaining('reached a deployment that gives no name'),
      reason: { kind: 'campaign' },
    });
  });

  it('carries whether the deployment writes the shared data, and null when its answer doesn’t say', () => {
    const opened = (answer: unknown) => {
      const result = resolveTarget(deployment(answer), false, quiet);
      if (!result.ok) throw new Error(result.why);
      return result.opened.writesSharedData;
    };
    expect(opened({ ...DEV_ANSWER, writesSharedData: true })).toBe(true);
    expect(opened({ ...DEV_ANSWER, writesSharedData: false })).toBe(false);
    // An older backend's answer, or a field that isn't a boolean: not said, never guessed.
    expect(opened(DEV_ANSWER)).toBeNull();
    expect(opened({ ...DEV_ANSWER, writesSharedData: 'yes' })).toBeNull();
  });

  it('openTarget says which deployment answered, or why not and exits 1', () => {
    const said: string[] = [];
    const exit = ((code: number) => {
      throw new Error(`exit ${code}`);
    }) as (code: number) => never;
    const world = { ...quiet, say: (l: string) => said.push(l), exit };
    expect(
      openTarget(
        deployment({ tier: 'dev', name: 'agile-bee-397' }),
        { prod: false, tag: 'etl' },
        world,
      ).tier,
    ).toBe('dev');
    expect(said).toEqual(['[etl] the deployment that answered says it is dev (agile-bee-397).']);
    expect(() =>
      openTarget(deployment({ tier: null }), { prod: false, tag: 'etl' }, world),
    ).toThrow('exit 1');
    expect(said[1]).toMatch(/^\[etl\] refusing: the deployment that answered states no tier/);
  });

  it('the cells line keeps the exact words the cutover runbook quotes, the name after them', () => {
    const said: string[] = [];
    openTarget(
      deployment({ tier: 'production', name: 'diligent-guanaco-965' }),
      { prod: true, tag: 'cells' },
      { ...quiet, say: (l) => said.push(l) },
    );
    expect(said[0]).toMatch(/^\[cells\] the deployment that answered says it is production/);
    expect(said[0]).toBe(
      '[cells] the deployment that answered says it is production (diligent-guanaco-965).',
    );
  });

  it('tryOpenTarget answers null on a refusal (and says why) rather than exiting', () => {
    const said: string[] = [];
    const say = (l: string) => said.push(l);
    expect(
      tryOpenTarget(
        deployment(DEV_ANSWER),
        { prod: true, tag: 'seed-inbox' },
        {
          ...quiet,
          say,
        },
      ),
    ).toBeNull();
    expect(said[0]).toMatch(/^\[seed-inbox\] refusing: --prod was given/);
    expect(
      tryOpenTarget(
        deployment({ tier: 'production' }),
        { prod: true, tag: 'x', asOperator: true },
        { ...quiet, say },
      ),
    ).toBeNull();
    expect(said[1]).toBe(`[x] ${OPERATOR_ON_PRODUCTION}.`);
    const opened = tryOpenTarget(
      deployment(DEV_ANSWER),
      { prod: false, tag: 'x' },
      {
        ...quiet,
        say,
      },
    );
    expect(opened?.tier).toBe('dev');
    expect(said[2]).toBe('[x] the deployment that answered says it is dev (agile-bee-397).');
  });

  it('openTarget defaults to stderr, process.exit and the real environment', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exited');
    }) as typeof process.exit);
    chooseDeployment(vi.stubEnv, 'dev:agile-bee-397');
    try {
      expect(openTarget(deployment(DEV_ANSWER), { prod: false, tag: 't' }).tier).toBe('dev');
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
  it('prints the tier and name on one line on stdout, or says why not and exits 1', () => {
    chooseDeployment(vi.stubEnv, 'dev:agile-bee-397');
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
      expect(run(['--prod'], { tier: 'production', name: 'diligent-guanaco-965' })).toBe(0);
      expect(out).toEqual(['production diligent-guanaco-965\n']);
      expect(err.at(-1)).toBe(
        '[confirm-target] the deployment that answered says it is production (diligent-guanaco-965).\n',
      );
      expect(calls[0]).toEqual([
        'deployment:current',
        {},
        { env: expect.objectContaining({ CONVEX_DEPLOYMENT: 'dev:agile-bee-397' }), prod: true },
      ]);
      expect(run([], DEV_ANSWER)).toBe(0);
      expect(out.at(-1)).toBe('dev agile-bee-397\n');
      // A dev that gives no name is a local or older backend, judged by its tier: `-` for its name.
      vi.stubEnv('CONVEX_DEPLOYMENT', 'local:local-fixture');
      expect(run([], { tier: 'dev' })).toBe(0);
      expect(out.at(-1)).toBe('dev -\n');
      vi.stubEnv('CONVEX_DEPLOYMENT', 'dev:agile-bee-397');
      // Every line it prints is one the shells accept.
      for (const line of out) expect(line.trimEnd()).toMatch(new RegExp(CONFIRMED_ANSWER));
      expect(run([], { tier: 'production' })).toBe(1);
      expect(out).toHaveLength(3);
      expect(err.at(-1)).toMatch(/^\[confirm-target\] refusing: .* re-run with --prod/);
      expect(run(['--apply'], DEV_ANSWER)).toBe(1);
      expect(err.at(-1)).toContain('usage: confirm-target [--prod]');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('the route that gives a deployment main’s code', () => {
  it('names production’s only workflow, and dev’s without a hand deploy mid-campaign', () => {
    expect(mainCodeRoute(true)).toBe(
      'production gets it only from the Deploy production workflow (docs/deployment-and-release.md)',
    );
    expect(mainCodeRoute(false)).toMatch(/Deploy dev workflow.*never while a campaign runs/);
    for (const prod of [true, false]) expect(mainCodeRoute(prod)).not.toMatch(/convex-dev|--once/);
  });
});
