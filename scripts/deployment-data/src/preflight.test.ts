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
import { PROVIDED, RUNBOOK_REMINDER, SHAPES_NOTE, VARIABLES } from './variables';

const at = (tier: 'production' | 'dev', need: string) =>
  Object.entries(VARIABLES)
    .filter(([, v]) => v[tier] === need)
    .map(([k]) => k);
const required = (tier: 'production' | 'dev') => at(tier, 'required');

describe('the preflight', () => {
  test('passes with every required name set, listing what is still owed and what is off', () => {
    for (const tier of ['production', 'dev'] as const) {
      const result = comparePreflight(required(tier), tier);
      const { lines, ok } = formatPreflight(result, tier);
      expect(ok).toBe(true);
      expect(lines[0]).toBe(`required on ${tier}: 0 missing`);
      expect(lines).toContain(`owed by launch: ${at(tier, 'launch').length} unset`);
      expect(lines).toContain(
        '  OWED     AUTH_FROM_EMAIL: the sender of sign-in codes in place of Clerk’s; set before Clerk’s delivery is turned off',
      );
      expect(lines).toContain(
        '  OFF      EXPO_ACCESS_TOKEN: off without it: phone push with a token (the phone app waits for 2027)',
      );
      expect(lines).toContain(`reminder ${RUNBOOK_REMINDER}`);
      expect(lines).toContain(`note     ${SHAPES_NOTE}`);
      expect(lines.at(-1)).toBe(`preflight passed for ${tier}`);
    }
  });

  test('with --launch, production fails on anything still owed, and passes once it is all set', () => {
    const owed = formatPreflight(
      comparePreflight(required('production'), 'production'),
      'production',
      {
        launch: true,
      },
    );
    expect(owed.ok).toBe(false);
    expect(owed.lines).toContain('  MISSING  STRAVA_CLIENT_ID: Strava connections');
    expect(owed.lines.at(-1)).toBe('preflight failed for production at launch');
    const all = [...required('production'), ...at('production', 'launch')];
    const ready = formatPreflight(comparePreflight(all, 'production'), 'production', {
      launch: true,
    });
    expect(ready.ok).toBe(true);
    expect(ready.lines.at(-1)).toBe('preflight passed for production at launch');
    expect(() => formatPreflight(comparePreflight(all, 'dev'), 'dev', { launch: true })).toThrow(
      '--launch is production’s last check',
    );
  });

  test('the three levels hold the variables the launch plan names', () => {
    expect(at('production', 'launch').sort()).toEqual(
      [
        'AUTH_FROM_EMAIL',
        'GROUP_MEMBER_EMAIL',
        'SUPPORT_REPLY_TO_EMAIL',
        'R2_BUCKET',
        'FLY_APP',
        'FLY_REGION',
        'CLOUDFLARE_ACCOUNT_ID',
        'CLOUDFLARE_ANALYTICS_TOKEN',
        'STRAVA_CLIENT_ID',
        'STRAVA_CLIENT_SECRET',
      ].sort(),
    );
    expect(at('production', 'optional').sort()).toEqual(
      ['EXPO_ACCESS_TOKEN', 'OPEN_METEO_PROXY_KEY', 'OPEN_METEO_PROXY_URL'].sort(),
    );
    // On dev nothing is owed that production requires less of, but the bucket and app it names itself.
    for (const name of at('dev', 'required')) {
      expect(['required', 'launch'], name).toContain(VARIABLES[name]?.production);
    }
    for (const v of Object.values(VARIABLES)) expect(v.why.length).toBeGreaterThan(10);
  });

  test('fails on a missing required name or a knob that is set', () => {
    const names = required('production').filter((n) => n !== 'CLERK_SECRET_KEY');
    const missing = formatPreflight(comparePreflight(names, 'production'), 'production');
    expect(missing.ok).toBe(false);
    expect(missing.lines[1]).toMatch(/^ {2}MISSING {2}CLERK_SECRET_KEY: /);
    const knob = formatPreflight(
      comparePreflight([...required('dev'), 'FLY_API_URL'], 'dev'),
      'dev',
    );
    expect(knob.ok).toBe(false);
    expect(knob.lines).toContain(
      'SET      FLY_API_URL (never set on dev): replaces Fly’s hosts with a stand-in, for a throwaway backend only',
    );
    expect(comparePreflight([], 'dev').missing.map((m) => m.name)).toContain('DEPLOYMENT_TIER');
    expect(comparePreflight([], 'production').missing.map((m) => m.name)).toContain(
      'DEPLOYMENT_TIER',
    );
  });

  test('warns on an unknown name and a half-set group', () => {
    const result = comparePreflight(
      [...required('production'), 'SOMETHING_ELSE', 'STRAVA_CLIENT_ID', ...PROVIDED],
      'production',
    );
    expect(result.warnings).toEqual([
      'STRAVA_CLIENT_ID set without STRAVA_CLIENT_SECRET; they work together',
      'SOMETHING_ELSE is set but the code reads no such variable',
    ]);
    expect(formatPreflight(result, 'production').ok).toBe(true);
    for (const name of Object.keys(VARIABLES)) expect(PROVIDED.has(name)).toBe(false);
  });

  describe('the bucket and app on dev, by the switch', () => {
    const devRequired = required('dev').filter((n) => n !== 'R2_BUCKET' && n !== 'FLY_APP');

    test('with the switch set, dev owes them at the handover and passes without them', () => {
      const result = comparePreflight([...devRequired, 'DEV_WRITES_SHARED_DATA'], 'dev');
      expect(result.missing).toEqual([]);
      expect(result.handover.map((h) => h.name)).toEqual(['R2_BUCKET', 'FLY_APP']);
      const { lines, ok } = formatPreflight(result, 'dev');
      expect(ok).toBe(true);
      expect(lines).toContain(
        'owed at the handover: 2 unset (DEV_WRITES_SHARED_DATA is set: dev uses production’s names until then)',
      );
      expect(lines).toContain(
        '  HANDOVER R2_BUCKET: the imagery bucket, stated: its default is production’s',
      );
      const named = comparePreflight(
        [...devRequired, 'DEV_WRITES_SHARED_DATA', 'R2_BUCKET', 'FLY_APP'],
        'dev',
      );
      expect(named.handover).toEqual([]);
      expect(formatPreflight(named, 'dev').lines).toContain(
        'owed at the handover: 0 unset (DEV_WRITES_SHARED_DATA is set: dev uses production’s names until then)',
      );
    });

    test('without the switch, dev requires them: unset, they would default to production’s', () => {
      const result = comparePreflight(devRequired, 'dev');
      expect(result.missing.map((m) => m.name)).toEqual(['R2_BUCKET', 'FLY_APP']);
      const { lines, ok } = formatPreflight(result, 'dev');
      expect(ok).toBe(false);
      expect(lines.some((l) => l.startsWith('owed at the handover'))).toBe(false);
      expect(formatPreflight(comparePreflight(required('dev'), 'dev'), 'dev').ok).toBe(true);
    });

    test('on production the switch fails the preflight, and the bucket and app stay owed by launch', () => {
      const result = comparePreflight(
        [...required('production'), 'DEV_WRITES_SHARED_DATA'],
        'production',
      );
      expect(result.handover).toEqual([]);
      expect(result.owed.map((o) => o.name)).toEqual(
        expect.arrayContaining(['R2_BUCKET', 'FLY_APP']),
      );
      const { lines, ok } = formatPreflight(result, 'production');
      expect(ok).toBe(false);
      expect(lines).toContain(
        'SET      DEV_WRITES_SHARED_DATA (never set on production): dev writing production’s shared data under production’s names, until the handover; no business on production',
      );
      expect(lines.at(-1)).toBe('preflight failed for production');
    });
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
      REFRESH_SOURCE_KEY: 'r',
      CONVEX_DEPLOYMENT: 'd',
      CONVEX_SELF_HOSTED_URL: 'u',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'a',
    });
    expect(env).toEqual({ PATH: '/bin' });
    expect(DEPLOYMENT_CHOOSERS).toHaveLength(5);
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
