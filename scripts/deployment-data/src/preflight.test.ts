import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { finished } from 'node:stream/promises';
import { describe, expect, test } from 'vitest';
import {
  type CliRunner,
  childEnv,
  comparePreflight,
  convexCli,
  DEPLOYMENT_CHOOSERS,
  formatPreflight,
  gatherText,
  PROBE,
  parseNames,
  readDeployment,
  runCli,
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
        'POSTHOG_PERSONS_KEY',
        'POSTHOG_PROJECT_ID',
        'YOUTUBE_API_KEY',
      ].sort(),
    );
    expect(at('production', 'optional').sort()).toEqual(
      [
        'EXPO_ACCESS_TOKEN',
        'GARMIN_CLIENT_ID',
        'GARMIN_CLIENT_SECRET',
        'GARMIN_WEBHOOK_SECRET',
        'STRAVA_WEBHOOK_SECRET',
      ].sort(),
    );
    // The Worker's pair is required on production (D504): direct, Open-Meteo's limit is others' to spend.
    for (const name of ['OPEN_METEO_PROXY_URL', 'OPEN_METEO_PROXY_KEY']) {
      expect(VARIABLES[name]?.production, name).toBe('required');
      expect(VARIABLES[name]?.dev, name).toBe('launch');
    }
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

  test('production fails without the Open-Meteo Worker’s pair, and dev lists it as owed', () => {
    const direct = required('production').filter((n) => !n.startsWith('OPEN_METEO_PROXY_'));
    const result = formatPreflight(comparePreflight(direct, 'production'), 'production');
    expect(result.ok).toBe(false);
    expect(result.lines).toContain(
      '  MISSING  OPEN_METEO_PROXY_URL: Open-Meteo through the Worker; direct without it, from addresses whose daily limit others spend',
    );
    expect(result.lines).toContain('  MISSING  OPEN_METEO_PROXY_KEY: the Worker’s shared key');
    // The address alone is still missing its key, and says so twice: required, and half a pair.
    const half = comparePreflight([...direct, 'OPEN_METEO_PROXY_URL'], 'production');
    expect(half.missing.map((m) => m.name)).toEqual(['OPEN_METEO_PROXY_KEY']);
    expect(half.warnings).toEqual([
      'OPEN_METEO_PROXY_URL set without OPEN_METEO_PROXY_KEY; they work together',
    ]);
    const dev = formatPreflight(comparePreflight(required('dev'), 'dev'), 'dev');
    expect(dev.ok).toBe(true);
    expect(dev.lines).toContain('  OWED     OPEN_METEO_PROXY_KEY: the Worker’s shared key');
  });

  test('warns on an unknown name and a half-set group', () => {
    const result = comparePreflight(
      [...required('production'), 'SOMETHING_ELSE', 'STRAVA_CLIENT_ID', ...PROVIDED],
      'production',
    );
    expect(result.warnings).toEqual([
      'STRAVA_CLIENT_ID set without STRAVA_CLIENT_SECRET; they work together',
      'SOMETHING_ELSE is set but the code reads no such variable (delete it on the dashboard: set-variables takes only names the code reads)',
    ]);
    expect(formatPreflight(result, 'production').ok).toBe(true);
    for (const name of Object.keys(VARIABLES)) expect(PROVIDED.has(name)).toBe(false);
  });

  test('the Strava webhook’s secret is optional on both tiers and works only with the Strava app', () => {
    // Dev: every Strava name unset on purpose, and the preflight passes with it listed as off.
    const dev = comparePreflight(required('dev'), 'dev');
    expect(dev.off.map((o) => o.name)).toContain('STRAVA_WEBHOOK_SECRET');
    expect(dev.warnings).toEqual([]);
    const devLines = formatPreflight(dev, 'dev');
    expect(devLines.ok).toBe(true);
    expect(devLines.lines).toContain(
      '  OFF      STRAVA_WEBHOOK_SECRET: off without it: Strava telling Gli at once when someone removes it at Strava; the next push finds out instead',
    );
    // Production with the app's two names and no webhook: no warning, the app works without it.
    const app = ['STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET'];
    const withoutHook = comparePreflight([...required('production'), ...app], 'production');
    expect(withoutHook.warnings).toEqual([]);
    expect(formatPreflight(withoutHook, 'production', { launch: false }).ok).toBe(true);
    // The webhook's secret without the app it belongs to is worth a look, but passes.
    const alone = comparePreflight(
      [...required('production'), 'STRAVA_WEBHOOK_SECRET'],
      'production',
    );
    expect(alone.warnings).toEqual([
      'STRAVA_WEBHOOK_SECRET set without STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET; it works only with them',
    ]);
    expect(formatPreflight(alone, 'production').ok).toBe(true);
    const all = comparePreflight(
      [...required('production'), ...app, 'STRAVA_WEBHOOK_SECRET'],
      'production',
    );
    expect(all.warnings).toEqual([]);
    expect(all.off.map((o) => o.name)).not.toContain('STRAVA_WEBHOOK_SECRET');
  });

  test('Garmin’s three are production’s only: together there, never on dev', () => {
    const garmin = ['GARMIN_CLIENT_ID', 'GARMIN_CLIENT_SECRET', 'GARMIN_WEBHOOK_SECRET'];
    const some = comparePreflight([...required('production'), ...garmin.slice(0, 2)], 'production');
    expect(some.warnings).toEqual([
      'GARMIN_CLIENT_ID, GARMIN_CLIENT_SECRET set without GARMIN_WEBHOOK_SECRET; they work together',
    ]);
    expect(formatPreflight(some, 'production').ok).toBe(true);
    const all = comparePreflight([...required('production'), ...garmin], 'production');
    expect(all.warnings).toEqual([]);
    const dev = comparePreflight([...required('dev'), 'GARMIN_CLIENT_ID'], 'dev');
    expect(formatPreflight(dev, 'dev').ok).toBe(false);
  });

  describe('the bucket and app', () => {
    const devRequired = required('dev').filter((n) => n !== 'R2_BUCKET' && n !== 'FLY_APP');

    test('dev requires them: unset, they would default to production’s', () => {
      const result = comparePreflight(devRequired, 'dev');
      expect(result.missing.map((m) => m.name)).toEqual(['R2_BUCKET', 'FLY_APP']);
      expect(formatPreflight(result, 'dev').ok).toBe(false);
      expect(formatPreflight(comparePreflight(required('dev'), 'dev'), 'dev').ok).toBe(true);
    });

    test('production owes them by launch', () => {
      const result = comparePreflight(required('production'), 'production');
      expect(result.owed.map((o) => o.name)).toEqual(
        expect.arrayContaining(['R2_BUCKET', 'FLY_APP']),
      );
      expect(formatPreflight(result, 'production').ok).toBe(true);
    });

    test('dev’s old sharing switch, left set, is a name the code no longer reads: a warning only', () => {
      for (const tier of ['dev', 'production'] as const) {
        const result = comparePreflight([...required(tier), 'DEV_WRITES_SHARED_DATA'], tier);
        expect(result.warnings).toEqual([
          'DEV_WRITES_SHARED_DATA is set but the code reads no such variable (delete it on the dashboard: set-variables takes only names the code reads)',
        ]);
        expect(formatPreflight(result, tier).ok).toBe(true);
      }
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

  const notFound = (type: string, name: string) =>
    `\u001b[31m✖\u001b[39m Environment variable "${PROBE}" not found (on \u001b[1m${type}\u001b[22m deployment \u001b[1m${name}\u001b[22m)\n`;

  /** A CLI that answers the probe as `type`/`name` and lists `names`, recording what it was asked. */
  function fakeCli(type: string, name: string, names = 'CLERK_SECRET_KEY\nDEPLOYMENT_TIER\n') {
    const seen: { args: readonly string[]; files: string[] }[] = [];
    const run: CliRunner = async (args, cwd) => {
      seen.push({ args, files: await readdir(cwd) });
      if (args[1] === 'get') return { code: 0, stdout: '', stderr: notFound(type, name) };
      return { code: 0, stdout: names, stderr: '' };
    };
    return { run, seen };
  }

  test('asks which deployment answers first, from an empty folder, then lists its names only', async () => {
    const { run, seen } = fakeCli('prod', 'happy-animal-123');
    const checked = await readDeployment('happy-animal-123', 'production', run);
    expect(checked).toEqual({
      names: ['CLERK_SECRET_KEY', 'DEPLOYMENT_TIER'],
      type: 'prod',
      name: 'happy-animal-123',
    });
    expect(seen).toEqual([
      {
        args: ['env', 'get', PROBE, '--deployment', 'happy-animal-123'],
        files: ['package.json'],
      },
      {
        args: ['env', 'list', '--names-only', '--deployment', 'happy-animal-123'],
        files: ['package.json'],
      },
    ]);
  });

  test('stops unless the deployment that answered is the one named, of the tier’s type', async () => {
    const wrongName = fakeCli('prod', 'other-animal-9');
    await expect(readDeployment('happy-animal-123', 'production', wrongName.run)).rejects.toThrow(
      'asked for happy-animal-123, but other-animal-9 answered; nothing was done',
    );
    expect(wrongName.seen).toHaveLength(1);
    const wrongType = fakeCli('dev', 'happy-animal-123');
    await expect(readDeployment('happy-animal-123', 'production', wrongType.run)).rejects.toThrow(
      'happy-animal-123 is a dev deployment, not production; nothing was done',
    );
    await expect(
      readDeployment('happy-animal-123', 'dev', fakeCli('prod', 'happy-animal-123').run),
    ).rejects.toThrow('is a prod deployment, not dev');
    const silent: CliRunner = async () => ({ code: 0, stdout: '', stderr: '' });
    await expect(readDeployment('happy-animal-123', 'dev', silent)).rejects.toThrow(
      'the CLI didn’t say which deployment answered',
    );
  });

  test('stops when the CLI ignored the name for a key, or the probe is set, showing nothing of it', async () => {
    const ignored: CliRunner = async () => ({
      code: 0,
      stdout: '',
      stderr: `Ignoring \`--prod\`, \`--preview-name\`, or \`--deployment-name\` flags and using deployment from CONVEX_DEPLOY_KEY\n${notFound('prod', 'happy-animal-123')}`,
    });
    await expect(readDeployment('happy-animal-123', 'production', ignored)).rejects.toThrow(
      'the CLI ignored the deployment named',
    );
    const set: CliRunner = async () => ({
      code: 0,
      stdout: 'a-secret-value\n',
      stderr: '',
    });
    const error = (await readDeployment('happy-animal-123', 'production', set).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toBe(
      `${PROBE} is set on the deployment; unset it (nothing of it is shown)`,
    );
    // Ignored on the list as well.
    let calls = 0;
    const listIgnored: CliRunner = async () =>
      calls++ === 0
        ? { code: 0, stdout: '', stderr: notFound('prod', 'happy-animal-123') }
        : { code: 0, stdout: 'A\n', stderr: 'Ignoring `--prod` flags' };
    await expect(readDeployment('happy-animal-123', 'production', listIgnored)).rejects.toThrow(
      'ignored the deployment named',
    );
  });

  test('a failure keeps its values out, and a list that isn’t names stops', async () => {
    const failing: CliRunner = async () => ({
      code: 1,
      stdout: 'CLERK_SECRET_KEY=sk_live_value\n',
      stderr: 'Error: "CLERK_SECRET_KEY=sk_live_value" for admin@example.com\nhint: run login\n',
    });
    const error = (await readDeployment('happy-animal-123', 'production', failing).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error).toBeInstanceOf(Stop);
    expect(error.message).toBe('convex env get failed (exit 1): Error: … | hint: run login');
    expect(error.message).not.toContain('sk_live');
    let calls = 0;
    const listFails: CliRunner = async () =>
      calls++ === 0
        ? { code: 0, stdout: '', stderr: notFound('dev', 'quiet-dog-2') }
        : { code: 2, stdout: '', stderr: '' };
    await expect(readDeployment('quiet-dog-2', 'dev', listFails)).rejects.toThrow(
      'convex env list failed (exit 2)',
    );
    // A CLI that printed values despite the flag stops at parse.
    await expect(
      readDeployment('quiet-dog-2', 'dev', fakeCli('dev', 'quiet-dog-2', 'A=b\n').run),
    ).rejects.toThrow("isn't a variable name");
  });

  test('the CLI never inherits a deployment chosen by the environment', () => {
    const env = childEnv({
      PATH: '/bin',
      CONVEX_DEPLOY_KEY: 'k',
      CONVEX_DEPLOYMENT_TOKEN: 't',
      REFRESH_SOURCE_KEY: 'r',
      CONVEX_DEPLOYMENT: 'd',
      CONVEX_SELF_HOSTED_URL: 'u',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'a',
    });
    expect(env).toEqual({ PATH: '/bin' });
    expect(DEPLOYMENT_CHOOSERS).toHaveLength(6);
  });

  test('the CLI is this package’s convex', () => {
    const { bin, version } = convexCli();
    expect(bin.endsWith('convex/bin/main.js')).toBe(true);
    expect(version).toMatch(/^1\.\d+\.\d+/);
  });

  test('a character cut across two chunks of output is still that character', async () => {
    const bytes = Buffer.from('1½″ of ice');
    const stream = new PassThrough();
    const text = gatherText(stream);
    for (const byte of bytes) stream.write(Buffer.of(byte));
    stream.end();
    await finished(stream);
    expect(text()).toBe('1½″ of ice');
  });

  test('the real CLI answers --help from an empty folder without touching a deployment', async () => {
    // Proves the spawn path and the folder; `--help` reads no deployment and needs no login.
    const dir = await mkdtemp(join(tmpdir(), 'preflight-test-'));
    try {
      const { code, stdout } = await runCli(['env', 'get', '--help'], dir);
      expect(code).toBe(0);
      expect(stdout).toContain('--deployment');
      // With standard input given (set-variables' path), the CLI still runs and reads it.
      const piped = await runCli(['env', 'set', '--help'], dir, 'A=\n');
      expect(piped.code).toBe(0);
      expect(piped.stdout).toContain('--force');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
