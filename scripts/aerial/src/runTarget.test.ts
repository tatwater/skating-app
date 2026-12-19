import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  checkRunTarget,
  confirmedOpen,
  confirmedTarget,
  type DeploymentTarget,
  isLocalTarget,
  openedOnce,
  RunTargetRefusal,
  refusalIdOf,
} from './runTarget';

/** A target as `resolveDeployment` labels it. */
const target = (label: string): DeploymentTarget => ({
  label,
  isDev: label.startsWith('dev:'),
  isProd: label.startsWith('prod:'),
});

const LOCAL = ['local:local-skating', 'anonymous:anonymous-skating'];
const SHARED = [
  'dev:quick-fox-123',
  'prod:steady-owl-1',
  'unknown',
  'CONVEX_DEPLOY_KEY (target unknown)',
];

describe('where a stage’s run rows may go', () => {
  test('a pilot: a local or anonymous backend only — never dev, prod or an unknown target', () => {
    for (const label of LOCAL)
      expect(() => checkRunTarget('champlain', target(label))).not.toThrow();
    expect(() => checkRunTarget('champlain', target('dev:x'))).toThrow('targets dev');
    expect(() => checkRunTarget('champlain', target('prod:x'))).toThrow('targets prod');
    expect(() => checkRunTarget('champlain', target('unknown'))).toThrow('targets "unknown"');
  });

  test('a build without --prod: dev only — never prod, a local backend or an unknown target', () => {
    expect(() => checkRunTarget(null, target('dev:quick-fox-123'))).not.toThrow();
    expect(() => checkRunTarget(null, target('prod:steady-owl-1'))).toThrow(/only with --prod/);
    expect(() => checkRunTarget(null, target('unknown'))).toThrow(/dev only/);
    expect(() => checkRunTarget(null, target('local:local-skating'))).toThrow(/dev only/);
  });

  test('a build with --prod: production only — never dev, a local backend or an unknown target', () => {
    expect(() => checkRunTarget(null, target('prod:steady-owl-1'), true)).not.toThrow();
    for (const label of ['dev:quick-fox-123', 'unknown', 'local:local-skating']) {
      let thrown: unknown;
      try {
        checkRunTarget(null, target(label), true);
      } catch (e) {
        thrown = e;
      }
      expect((thrown as RunTargetRefusal).id).toBe('target.notProd');
    }
  });

  test('every refusal is a RunTargetRefusal (the CLIs print it as refused)', () => {
    expect(() => checkRunTarget(null, target('prod:x'))).toThrow(RunTargetRefusal);
    expect(() => checkRunTarget('p', target('dev:x'))).toThrow(RunTargetRefusal);
  });

  test('a label is local only by its prefix, not by a word inside it', () => {
    expect(LOCAL.every((l) => isLocalTarget(target(l)))).toBe(true);
    expect(SHARED.some((l) => isLocalTarget(target(l)))).toBe(false);
    expect(isLocalTarget(target('dev:local-looking'))).toBe(false);
  });

  test('no target is accepted for both a pilot and a build (a property)', () => {
    const labels = fc.oneof(
      fc.constantFrom(...LOCAL, ...SHARED),
      fc
        .tuple(fc.constantFrom('dev:', 'prod:', 'local:', 'anonymous:', ''), fc.string())
        .map(([p, s]) => p + s),
    );
    fc.assert(
      fc.property(labels, (label) => {
        const ok = (pilot: string | null) => {
          try {
            checkRunTarget(pilot, target(label));
            return true;
          } catch {
            return false;
          }
        };
        return !(ok('p') && ok(null));
      }),
    );
  });
});

describe('the target, asked what it is (confirmedTarget)', () => {
  /** A runner whose `deployment:current` answers `tier`, or throws `fails`; it records every call. */
  const runner = (answer: { tier?: string | null; writesSharedData?: boolean } | Error) => {
    const calls: { fn: string; prod: boolean }[] = [];
    const run = (fn: string, _args: unknown, options: { prod?: boolean } = {}) => {
      calls.push({ fn, prod: options.prod === true });
      if (answer instanceof Error) throw answer;
      return answer as never;
    };
    return { run, calls };
  };
  const named = (label: string) => () => ({
    ...target(label),
    env: {
      CONVEX_DEPLOY_KEY: '',
      CONVEX_DEPLOYMENT_TOKEN: '',
      CONVEX_SELF_HOSTED_URL: '',
      CONVEX_SELF_HOSTED_ADMIN_KEY: '',
      CONVEX_DEPLOYMENT: label,
    },
  });

  test('dev that says dev: a build target, asked once, never with --prod', () => {
    const { run, calls } = runner({ tier: 'dev', writesSharedData: true });
    const got = confirmedTarget(run, false, named('dev:quick-fox-123'));
    // Whether it writes the shared data rides along, as it answered (`preflight.ts` reads it).
    expect(got).toEqual({ ...target('dev:quick-fox-123'), writesSharedData: true });
    expect(() => checkRunTarget(null, got)).not.toThrow();
    expect(calls).toEqual([{ fn: 'deployment:current', prod: false }]);
  });

  test('a local backend that says dev stays local: a pilot’s target, never a build’s', () => {
    const { run } = runner({ tier: 'dev' });
    const got = confirmedTarget(run, false, named('local:local-skating'));
    expect(() => checkRunTarget('champlain', got)).not.toThrow();
    expect(() => checkRunTarget(null, got)).toThrow(/dev only/);
  });

  test('a deployment that states no tier, or never answers, is refused with what to set', () => {
    for (const answer of [{ tier: null }, {}, new Error('Could not find function')]) {
      const { run } = runner(answer);
      let thrown: unknown;
      try {
        confirmedTarget(run, false, named('dev:quick-fox-123'));
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(RunTargetRefusal);
      expect((thrown as RunTargetRefusal).id).toBe('target.unconfirmed');
      expect((thrown as Error).message).toMatch(/DEPLOYMENT_TIER|deployment:current/);
    }
  });

  test('a dev label that answers production is refused as prod', () => {
    const { run } = runner({ tier: 'production' });
    expect(() => confirmedTarget(run, false, named('dev:quick-fox-123'))).toThrow(/production/);
    try {
      confirmedTarget(run, false, named('dev:quick-fox-123'));
    } catch (e) {
      expect((e as RunTargetRefusal).id).toBe('target.prod');
    }
  });

  test('a prod label is returned unasked, for checkRunTarget to refuse', () => {
    const { run, calls } = runner({ tier: 'production' });
    const got = confirmedTarget(run, false, named('prod:steady-owl-1'));
    expect(() => checkRunTarget(null, got)).toThrow(/only with --prod/);
    expect(calls).toEqual([]);
  });

  test('without --prod, every row call after goes through the caller the proof made: same pin, no --prod', () => {
    const seen: unknown[] = [];
    const run = (fn: string, _args: unknown, options?: unknown) => {
      seen.push([fn, options]);
      return (fn === 'deployment:current' ? { tier: 'dev' } : 'row_1') as never;
    };
    const opened = confirmedOpen(run, false, named('dev:quick-fox-123'));
    expect(opened.call('importRuns:start', {})).toBe('row_1');
    const pin = named('dev:quick-fox-123')().env;
    expect(seen).toEqual([
      ['deployment:current', { env: pin }],
      ['importRuns:start', { env: pin }],
    ]);
  });

  test('with --prod: production that answers is the target, asked first, every row pinned with --prod', () => {
    const seen: unknown[] = [];
    const run = (fn: string, _args: unknown, options?: unknown) => {
      seen.push([fn, options]);
      return (
        fn === 'deployment:current' ? { tier: 'production', name: 'diligent-guanaco-965' } : 'row_1'
      ) as never;
    };
    // `CONVEX_DEPLOYMENT` naming dev: the CLI reaches its project's production under --prod.
    const opened = confirmedOpen(run, true, named('dev:quick-fox-123'));
    // Its answer gave no writesSharedData: null, said as not said.
    expect(opened.target).toEqual({
      label: 'prod:diligent-guanaco-965',
      isDev: false,
      isProd: true,
      writesSharedData: null,
    });
    expect(() => checkRunTarget(null, opened.target, true)).not.toThrow();
    expect(opened.call('importRuns:start', {})).toBe('row_1');
    const pin = named('dev:quick-fox-123')().env;
    expect(seen).toEqual([
      ['deployment:current', { env: pin, prod: true }],
      ['importRuns:start', { env: pin, prod: true }],
    ]);
  });

  test('with --prod, a dev answer is target.notProd, by its typed reason; no row is called', () => {
    const { run, calls } = runner({ tier: 'dev' });
    let thrown: unknown;
    try {
      confirmedOpen(run, true, named('dev:quick-fox-123'));
    } catch (e) {
      thrown = e;
    }
    expect((thrown as RunTargetRefusal).id).toBe('target.notProd');
    expect(calls).toEqual([{ fn: 'deployment:current', prod: true }]);
  });

  test('the refusal is told by its reason, not its words', () => {
    expect(refusalIdOf({ kind: 'wrongTier', answered: 'production' })).toBe('target.prod');
    expect(refusalIdOf({ kind: 'wrongTier', answered: 'dev' })).toBe('target.notProd');
    expect(refusalIdOf({ kind: 'namesProduction' })).toBe('target.prod');
    for (const kind of ['unanswered', 'noTier', 'name', 'campaign', 'operator'] as const) {
      expect(refusalIdOf({ kind })).toBe('target.unconfirmed');
    }
  });

  test('a prod label’s caller is never called: it refuses', () => {
    const { run } = runner({ tier: 'production' });
    expect(() =>
      confirmedOpen(run, false, named('prod:steady-owl-1')).call('importRuns:start', {}),
    ).toThrow(RunTargetRefusal);
  });
});

describe('a stage opens its deployment once', () => {
  const opener = () => {
    const asked: boolean[] = [];
    const once = openedOnce((prod) => {
      asked.push(prod);
      return {
        target: target(prod ? 'prod:diligent-guanaco-965' : 'dev:agile-bee-397'),
        call: (() => null) as never,
      };
    });
    return { asked, once };
  };

  test('the same --prod is served the first answer, and the deployment is asked once', () => {
    for (const prod of [false, true]) {
      const { asked, once } = opener();
      const first = once.open(prod);
      expect(once.open(prod)).toBe(first);
      expect(once.proven()).toBe(first);
      expect(asked).toEqual([prod]);
    }
  });

  test('the other --prod is never served the first’s target', () => {
    for (const prod of [false, true]) {
      const { asked, once } = opener();
      const first = once.open(prod);
      expect(() => once.open(!prod)).toThrow(/opened (with|without) --prod/);
      expect(asked).toEqual([prod]);
      expect(once.proven()).toBe(first);
    }
  });

  test('a row before any open, and an open that was refused, pin nothing', () => {
    const { once } = opener();
    expect(() => once.proven()).toThrow(/before its deployment was proven/);
    let tries = 0;
    const refusing = openedOnce((prod) => {
      tries += 1;
      if (tries === 1) throw new RunTargetRefusal('target.unconfirmed', 'no answer');
      return { target: target(prod ? 'prod:x-1' : 'dev:x-1'), call: (() => null) as never };
    });
    expect(() => refusing.open(false)).toThrow(RunTargetRefusal);
    expect(() => refusing.proven()).toThrow(/before its deployment was proven/);
    expect(refusing.open(true).target.label).toBe('prod:x-1');
  });
});
