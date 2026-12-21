import { describe, expect, test } from 'vitest';
import { main } from './tilesRunArgs';

const PROD_IMAGERY = { R2_BUCKET: 'skating-imagery' };

function run(
  argv: string[],
  label = 'dev:quick-fox-123',
  env: Record<string, string> = { R2_BUCKET: 'skating-imagery-dev' },
  /** The answer's `writesSharedData`: `true` (dev as it answered before the handover) unless a test says otherwise. */
  writesSharedData: boolean | null = true,
) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: boolean[] = [];
  const status = main(argv, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    env: (name) => env[name],
    target: (prod) => {
      asked.push(prod);
      return {
        label,
        isDev: label.startsWith('dev:'),
        isProd: label.startsWith('prod:'),
        writesSharedData,
      };
    },
  });
  return { status, out, err, asked };
}

describe('run-aerial.sh’s refusals', () => {
  test('all runs the four stages in order; one stage runs alone', () => {
    expect(run(['naip-20261212']).out).toEqual(['select', 'tiles', 'assemble', 'verify']);
    expect(run(['naip-20261212', '--stage', 'tiles']).out).toEqual(['tiles']);
    expect(run(['naip-20261212', '--stage=assemble', '--dry-run']).out).toEqual(['assemble']);
  });

  test('a bad argument is refused with 64 before anything starts', () => {
    for (const argv of [[], ['--stage', 'all'], ['naip-2026'], ['naip-20261212', '--bogus']]) {
      const r = run(argv);
      expect(r.status).toBe(64);
      expect(r.out).toEqual([]);
      expect(r.err[0]).toMatch(/^refused: /);
    }
  });

  test('a pilot against dev (or an unknown target) is refused; against a local backend it runs', () => {
    const argv = ['naip-pilot-20261125', '--pilot', 'champlain-nhma-me-ny', '--cells', 'c.txt'];
    expect(run(argv).err[0]).toMatch(/local deployment only/);
    expect(run(argv, 'unknown').status).toBe(64);
    expect(run(argv, 'local:local-skating').out).toEqual(['select', 'tiles', 'assemble', 'verify']);
  });

  test('without --prod, nothing writes prod’s rows', () => {
    const r = run(['naip-20261212'], 'prod:steady-owl-1');
    expect(r.status).toBe(64);
    expect(r.err[0]).toMatch(/only with --prod/);
    expect(r.asked).toEqual([false]);
  });

  test('with --prod, production is asked for and its rows are written; dev is refused', () => {
    const ok = run(['naip-20261212', '--prod'], 'prod:diligent-guanaco-965', PROD_IMAGERY);
    expect(ok.out).toEqual(['select', 'tiles', 'assemble', 'verify']);
    expect(ok.asked).toEqual([true]);
    const dev = run(['naip-20261212', '--prod'], 'dev:quick-fox-123', PROD_IMAGERY);
    expect(dev.status).toBe(64);
    expect(dev.err[0]).toMatch(/production only/);
  });

  test('with --prod, a bucket or Fly app other than production’s is refused before the deployment is asked', () => {
    const envs: Record<string, string>[] = [
      { R2_BUCKET: 'skating-imagery-dev' },
      { R2_BUCKET: 'skating-imagery', FLY_APP: 'skating-imagery-dev' },
      {},
    ];
    for (const env of envs) {
      const r = run(['naip-20261212', '--prod'], 'prod:diligent-guanaco-965', env);
      expect(r.status).toBe(64);
      expect(r.err[0]).toMatch(/production's imagery/);
      expect(r.asked).toEqual([]);
    }
  });

  test('without --prod, production’s imagery only while dev still writes the shared data', () => {
    const build = ['naip-20261212'];
    const prodNames: Record<string, string>[] = [
      { R2_BUCKET: 'skating-imagery', FLY_APP: 'gli-imagery-dev' },
      { R2_BUCKET: 'gli-imagery-dev', FLY_APP: 'skating-imagery' },
      // FLY_APP unset: spawn.sh's default, production's app.
      { R2_BUCKET: 'gli-imagery-dev' },
    ];
    const own = { R2_BUCKET: 'gli-imagery-dev', FLY_APP: 'gli-imagery-dev' };
    // Before the handover (dev writes the shared data): nothing changes, production's names included.
    for (const env of [...prodNames, own]) {
      expect(run(build, 'dev:quick-fox-123', env, true).status).toBe(0);
    }
    // After it: production's names are refused, each one said; dev's own run.
    for (const env of prodNames) {
      const r = run(build, 'dev:quick-fox-123', env, false);
      expect(r.status).toBe(64);
      expect(r.err[0]).toMatch(/^refused: dev no longer writes the shared data/);
      expect(r.err[0]).toMatch(/scripts\/aerial\/\.env\.local/);
      expect(r.asked).toEqual([false]);
    }
    expect(run(build, 'dev:quick-fox-123', { R2_BUCKET: 'gli-imagery-dev' }, false).err[0]).toMatch(
      /FLY_APP is unset, so the Machines run on skating-imagery/,
    );
    expect(run(build, 'dev:quick-fox-123', own, false).status).toBe(0);
    // An answer that doesn't say (an older backend): production's names refused, never guessed.
    for (const env of prodNames) {
      const r = run(build, 'dev:quick-fox-123', env, null);
      expect(r.status).toBe(64);
      expect(r.err[0]).toMatch(/didn't say whether it writes the shared data/);
    }
    expect(run(build, 'dev:quick-fox-123', own, null).status).toBe(0);
    // A pilot's backend never writes the shared data, so its answer can't tell: not checked.
    const pilot = ['naip-pilot-20261125', '--pilot', 'champlain', '--cells', 'c.txt'];
    expect(run(pilot, 'local:local-skating', { R2_BUCKET: 'skating-imagery' }, false).status).toBe(
      0,
    );
  });

  test('a pilot never takes --prod', () => {
    const argv = ['naip-pilot-20261125', '--pilot', 'champlain', '--cells', 'c.txt', '--prod'];
    const r = run(argv, 'local:local-skating');
    expect(r.status).toBe(64);
    expect(r.err[0]).toMatch(/--prod is for a build/);
  });

  test('a build to anything but dev is refused, by the same rule every stage applies', () => {
    for (const label of ['unknown', 'local:local-skating']) {
      const r = run(['naip-20261212'], label);
      expect(r.status).toBe(64);
      expect(r.err[0]).toMatch(/dev only/);
    }
  });

  test('a dry run writes no row, so its target is not checked (as no stage checks it)', () => {
    expect(run(['naip-20261212', '--dry-run'], 'unknown').status).toBe(0);
    const pilot = [
      'naip-pilot-20261125',
      '--pilot',
      'champlain-nhma-me-ny',
      '--cells',
      'c.txt',
      '--dry-run',
    ];
    expect(run(pilot, 'dev:quick-fox-123').out).toEqual(['select', 'tiles', 'assemble', 'verify']);
  });

  test('anything but a refusal is thrown, not swallowed', () => {
    expect(() =>
      main(['naip-20261212'], {
        out: () => {},
        err: () => {},
        env: () => undefined,
        target: () => {
          throw new Error('boom');
        },
      }),
    ).toThrow('boom');
  });
});
