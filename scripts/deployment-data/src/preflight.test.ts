import { describe, expect, test } from 'vitest';
import {
  childEnv,
  comparePreflight,
  convexCli,
  DEPLOYMENT_CHOOSERS,
  formatPreflight,
  parseNames,
  readDeploymentNames,
} from './preflight';
import { Stop } from './stop';
import { PROVIDED, RUNBOOK_REMINDER, VARIABLES } from './variables';

const required = (tier: 'production' | 'dev') =>
  Object.entries(VARIABLES)
    .filter(([, v]) => v[tier] === 'required')
    .map(([k]) => k);

describe('the preflight', () => {
  test('passes with every required name set, and prints the reminder', () => {
    for (const tier of ['production', 'dev'] as const) {
      const result = comparePreflight(required(tier), tier);
      const { lines, ok } = formatPreflight(result, tier);
      expect(ok).toBe(true);
      expect(lines).toContain(`reminder ${RUNBOOK_REMINDER}`);
      expect(lines.at(-1)).toBe(`preflight passed for ${tier}`);
    }
  });

  test('fails on a missing required name or a knob that is set', () => {
    const names = required('production').filter((n) => n !== 'CLERK_SECRET_KEY');
    const missing = formatPreflight(comparePreflight(names, 'production'), 'production');
    expect(missing.ok).toBe(false);
    expect(missing.lines[0]).toMatch(/^MISSING {2}CLERK_SECRET_KEY \(required on production\)/);
    const knob = formatPreflight(
      comparePreflight([...required('dev'), 'FLY_API_URL'], 'dev'),
      'dev',
    );
    expect(knob.ok).toBe(false);
    expect(knob.lines[0]).toMatch(/^SET {6}FLY_API_URL \(never set on dev\)/);
    expect(comparePreflight([], 'dev').missing.map((m) => m.name)).toContain('DEPLOYMENT_TIER');
    expect(comparePreflight([], 'production').missing.map((m) => m.name)).toContain(
      'DEPLOYMENT_TIER',
    );
  });

  test('warns on an unknown name, a half-set group, and the dev write switch on production', () => {
    const result = comparePreflight(
      [
        ...required('production'),
        'SOMETHING_ELSE',
        'STRAVA_CLIENT_ID',
        'DEV_WRITES_SHARED_DATA',
        ...PROVIDED,
      ],
      'production',
    );
    expect(result.warnings).toEqual([
      'DEV_WRITES_SHARED_DATA is set on production: lets dev write shared data for a test; it means nothing on production',
      'STRAVA_CLIENT_ID set without STRAVA_CLIENT_SECRET; they work together',
      'SOMETHING_ELSE is set but the code reads no such variable',
    ]);
    expect(formatPreflight(result, 'production').ok).toBe(true);
    expect(
      comparePreflight([...required('dev'), 'DEV_WRITES_SHARED_DATA'], 'dev').warnings,
    ).toEqual([]);
  });

  test('each variable says why, and production needs at least what dev does', () => {
    const rank = { never: 0, optional: 1, unwanted: 1, required: 2 };
    for (const [name, v] of Object.entries(VARIABLES)) {
      expect(v.why.length, name).toBeGreaterThan(10);
      if (v.dev !== 'unwanted' && v.production !== 'unwanted') {
        expect(rank[v.production], name).toBeGreaterThanOrEqual(rank[v.dev]);
      }
      expect(PROVIDED.has(name)).toBe(false);
    }
  });
});

describe('names from the CLI, and nothing else', () => {
  test('lines that are names are read; anything else stops without showing it', () => {
    expect(parseNames('A\n  B_2 \n\n_c\n')).toEqual(['A', 'B_2', '_c']);
    for (const bad of ['A=hunter2', 'A hunter2', 'sk_live_abc-123', '"A"', '1A']) {
      const error = (() => {
        try {
          parseNames(`OK\n${bad}\n`);
        } catch (e) {
          return e as Error;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(Stop);
      expect(error?.message).toBe("the CLI's line 2 isn't a variable name; nothing of it is shown");
      expect(error?.message).not.toContain('hunter2');
      expect(error?.message).not.toContain('sk_live');
    }
  });

  test('runs env list in names-only mode with the target, and keeps a failure’s values out', async () => {
    const seen: (readonly string[])[] = [];
    const names = await readDeploymentNames(['--prod'], async (args) => {
      seen.push(args);
      return { code: 0, stdout: 'CLERK_SECRET_KEY\nDEPLOYMENT_TIER\n', stderr: '' };
    });
    expect(seen).toEqual([['env', 'list', '--names-only', '--prod']]);
    expect(names).toEqual(['CLERK_SECRET_KEY', 'DEPLOYMENT_TIER']);

    const failing = async () => ({
      code: 1,
      stdout: 'CLERK_SECRET_KEY=sk_live_value\n',
      stderr: 'Error: "CLERK_SECRET_KEY=sk_live_value" for admin@example.com\nhint: run login\n',
    });
    const error = (await readDeploymentNames(['--prod'], failing).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error).toBeInstanceOf(Stop);
    expect(error.message).toBe('convex env list failed (exit 1): Error: … | hint: run login');
    expect(error.message).not.toContain('sk_live');
    const quiet = await readDeploymentNames([], async () => ({
      code: 2,
      stdout: '',
      stderr: '',
    })).catch((e: unknown) => e as Error);
    expect((quiet as Error).message).toBe('convex env list failed (exit 2)');
    // A CLI that printed values despite the flag stops at parse.
    await expect(
      readDeploymentNames([], async () => ({ code: 0, stdout: 'A=b\n', stderr: '' })),
    ).rejects.toThrow("isn't a variable name");
  });

  test('the CLI never inherits a deployment chosen by the environment', () => {
    const env = childEnv({
      PATH: '/bin',
      CONVEX_DEPLOY_KEY: 'k',
      CONVEX_DEPLOYMENT: 'd',
      CONVEX_SELF_HOSTED_URL: 'u',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'a',
    });
    expect(env).toEqual({ PATH: '/bin' });
    expect(DEPLOYMENT_CHOOSERS).toHaveLength(4);
  });

  test('the CLI is this package’s convex, run from the backend package', () => {
    const { cwd, bin } = convexCli();
    expect(cwd.endsWith('packages/convex')).toBe(true);
    expect(bin.endsWith('convex/bin/main.js')).toBe(true);
  });

  test('the real CLI answers --help without touching a deployment', async () => {
    // Proves the spawn path; `--help` reads no deployment and needs no login.
    const names = await readDeploymentNames(['--help']).catch((e: unknown) => e as Error);
    // Help text is not a list of names, so it stops at parse and shows none of it.
    expect(names).toBeInstanceOf(Stop);
    expect((names as Error).message).toMatch(/isn't a variable name/);
  });
});
