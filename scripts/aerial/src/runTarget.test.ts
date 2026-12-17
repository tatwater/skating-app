import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  checkRunTarget,
  confirmedTarget,
  type DeploymentTarget,
  isLocalTarget,
  RunTargetRefusal,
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

  test('a build: dev only — never prod, a local backend or an unknown target', () => {
    expect(() => checkRunTarget(null, target('dev:quick-fox-123'))).not.toThrow();
    expect(() => checkRunTarget(null, target('prod:steady-owl-1'))).toThrow(/dev only.*prod/);
    expect(() => checkRunTarget(null, target('unknown'))).toThrow(/dev only/);
    expect(() => checkRunTarget(null, target('local:local-skating'))).toThrow(/dev only/);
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
  const runner = (answer: { tier?: string | null } | Error) => {
    const calls: { fn: string; prod: boolean }[] = [];
    const run = (fn: string, _args: unknown, options: { prod?: boolean } = {}) => {
      calls.push({ fn, prod: options.prod === true });
      if (answer instanceof Error) throw answer;
      return answer as never;
    };
    return { run, calls };
  };
  const named = (label: string) => () => target(label);

  test('dev that says dev: a build target, asked once, never with --prod', () => {
    const { run, calls } = runner({ tier: 'dev' });
    const got = confirmedTarget(run, named('dev:quick-fox-123'));
    expect(got).toEqual(target('dev:quick-fox-123'));
    expect(() => checkRunTarget(null, got)).not.toThrow();
    expect(calls).toEqual([{ fn: 'deployment:current', prod: false }]);
  });

  test('a local backend that says dev stays local: a pilot’s target, never a build’s', () => {
    const { run } = runner({ tier: 'dev' });
    const got = confirmedTarget(run, named('local:local-skating'));
    expect(() => checkRunTarget('champlain', got)).not.toThrow();
    expect(() => checkRunTarget(null, got)).toThrow(/dev only/);
  });

  test('a deployment that states no tier, or never answers, is refused with what to set', () => {
    for (const answer of [{ tier: null }, {}, new Error('Could not find function')]) {
      const { run } = runner(answer);
      let thrown: unknown;
      try {
        confirmedTarget(run, named('dev:quick-fox-123'));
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
    expect(() => confirmedTarget(run, named('dev:quick-fox-123'))).toThrow(/production/);
    try {
      confirmedTarget(run, named('dev:quick-fox-123'));
    } catch (e) {
      expect((e as RunTargetRefusal).id).toBe('target.prod');
    }
  });

  test('a prod label is returned unasked, for checkRunTarget to refuse', () => {
    const { run, calls } = runner({ tier: 'production' });
    const got = confirmedTarget(run, named('prod:steady-owl-1'));
    expect(() => checkRunTarget(null, got)).toThrow(/dev only.*prod/);
    expect(calls).toEqual([]);
  });
});
