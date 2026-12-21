import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import {
  DEV_DEPLOYMENT,
  DEV_HOST,
  deploymentName,
  deploymentTier,
  hostNamesProduction,
  isDev,
  isDevHost,
  isProdHost,
  isProduction,
  PROD_DEPLOYMENT,
  PROD_HOST,
  plainOrigin,
  r2EndpointOrigin,
  readTier,
  refusedProductionNames,
  resetTierLog,
  sharedDataWriter,
  standInOrigin,
  TIER_REFUSED_LOG,
} from './lib/deployment';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/**
 * **The tier** (B07 §2.3, D465): each deployment states `production` or `dev` in `DEPLOYMENT_TIER`;
 * only an explicit, uncontradicted `production` is production, and every reader fails the way the
 * plan gives with the tier absent, wrong or contradicted. The readers' own directions are tested
 * beside them (`lib/hudMail.test.ts`, `groupShares.test.ts`, `seedPeople.test.ts`); here, the rule
 * itself, the run rows' `isProd`, shared data, and the public query.
 */

const DEV_URL = `https://${DEV_HOST}`;
const PROD_URL = `https://${PROD_HOST}`;
const OTHER_URL = 'https://rehearsal-otter-123.convex.cloud';
const LOOK_ALIKE = `https://${DEV_DEPLOYMENT}0.convex.cloud`;

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetTierLog();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The old switch's name and value: deleted after the cutover, so a copy left set does nothing. */
const OLD_SWITCH = 'DEV_WRITES_SHARED_DATA';
const OLD_VALUE = 'until-cutover';

const env = (tier: string | undefined, url: string | undefined, oldSwitch?: string) => ({
  DEPLOYMENT_TIER: tier,
  CONVEX_CLOUD_URL: url,
  ...(oldSwitch === undefined ? {} : { [OLD_SWITCH]: oldSwitch }),
});

describe('the tier as stated and checked', () => {
  test('production and dev, on their own hosts or any other, are what they state', () => {
    for (const url of [PROD_URL, OTHER_URL, LOOK_ALIKE, '', undefined, 'not a url']) {
      expect(readTier(env('production', url))).toEqual({ tier: 'production' });
    }
    for (const url of [DEV_URL, OTHER_URL, LOOK_ALIKE, '', undefined]) {
      expect(readTier(env('dev', url))).toEqual({ tier: 'dev' });
    }
  });

  test('absent, unknown, and contradicted by the host are no tier', () => {
    expect(readTier(env(undefined, DEV_URL))).toEqual({ tier: null, refused: 'absent' });
    expect(readTier(env('', PROD_URL))).toEqual({ tier: null, refused: 'absent' });
    for (const wrong of [
      'Production',
      'prod',
      'PRODUCTION',
      ' production',
      'dev ',
      'staging',
      '1',
    ]) {
      expect(readTier(env(wrong, OTHER_URL))).toEqual({ tier: null, refused: 'unknown' });
    }
    expect(readTier(env('production', DEV_URL))).toEqual({ tier: null, refused: 'contradicted' });
    expect(readTier(env('dev', PROD_URL))).toEqual({ tier: null, refused: 'contradicted' });
    // A look-alike of a host is not that host, so it contradicts nothing.
    expect(readTier(env('production', LOOK_ALIKE))).toEqual({ tier: 'production' });
  });

  test('only an explicit, uncontradicted production is production, whatever the strings', () => {
    fc.assert(
      fc.property(
        fc.option(fc.oneof(fc.string(), fc.constantFrom('production', 'dev')), { nil: undefined }),
        fc.option(fc.constantFrom(DEV_URL, PROD_URL, OTHER_URL, LOOK_ALIKE, ''), {
          nil: undefined,
        }),
        fc.option(fc.oneof(fc.string(), fc.constant(OLD_VALUE)), { nil: undefined }),
        (tier, url, oldSwitch) => {
          const e = env(tier, url, oldSwitch);
          const prod = isProduction(e);
          expect(prod).toBe(tier === 'production' && url !== DEV_URL);
          expect(isDev(e)).toBe(tier === 'dev' && url !== PROD_URL);
          // Shared data is production's alone; the old switch changes nothing.
          expect(sharedDataWriter(e)).toBe(prod ? 'production' : isDev(e) ? 'elsewhere' : 'noTier');
        },
      ),
    );
  });

  test('a refusal is logged once, by name, never with a value; a contradiction as an error', () => {
    deploymentTier(env('staging-secret-value', OTHER_URL));
    deploymentTier(env('staging-secret-value', OTHER_URL));
    deploymentTier(env('production', DEV_URL));
    deploymentTier(env(undefined, OTHER_URL));
    expect(warn.mock.calls).toEqual([[TIER_REFUSED_LOG.unknown], [TIER_REFUSED_LOG.absent]]);
    expect(error.mock.calls).toEqual([[TIER_REFUSED_LOG.contradicted]]);
    const lines = [...warn.mock.calls, ...error.mock.calls].flat().join(' ');
    expect(lines).not.toContain('staging-secret-value');
    expect(lines).not.toContain(DEV_DEPLOYMENT);
  });

  test('the hosts are exact', () => {
    expect(isDevHost(DEV_URL)).toBe(true);
    expect(isProdHost(PROD_URL)).toBe(true);
    expect(isDevHost(PROD_URL)).toBe(false);
    for (const url of [LOOK_ALIKE, `http://${DEV_HOST}`, `https://${DEV_HOST}:8443`, '', 'x']) {
      expect(isDevHost(url)).toBe(false);
    }
  });
});

describe('who writes shared data: production alone', () => {
  test('production, on its own host or any other', () => {
    expect(sharedDataWriter(env('production', PROD_URL))).toBe('production');
    expect(sharedDataWriter(env('production', OTHER_URL, 'no'))).toBe('production');
  });

  test('never dev, even with the old switch still set on dev’s own host', () => {
    for (const oldSwitch of [undefined, '', OLD_VALUE, 'true']) {
      expect(sharedDataWriter(env('dev', DEV_URL, oldSwitch))).toBe('elsewhere');
      expect(isProduction(env('dev', DEV_URL, oldSwitch))).toBe(false);
    }
    expect(sharedDataWriter(env('dev', OTHER_URL, OLD_VALUE))).toBe('elsewhere');
  });

  test('no tier never writes shared data, and says so as its own state', () => {
    for (const tier of [undefined, '', 'prod', 'staging']) {
      expect(isProduction(env(tier, DEV_URL, OLD_VALUE))).toBe(false);
      // Not "elsewhere": a missing tier is a mistake Health flags, not production's turn.
      expect(sharedDataWriter(env(tier, DEV_URL, OLD_VALUE))).toBe('noTier');
    }
    expect(isProduction(env('production', DEV_URL))).toBe(false);
    expect(sharedDataWriter(env('production', DEV_URL))).toBe('noTier');
  });

  test('production’s bucket and app only on production’s own host', () => {
    const names = { R2_BUCKET: 'skating-imagery', FLY_APP: 'Skating-Imagery ' };
    const both = ['R2_BUCKET', 'FLY_APP'];
    fc.assert(
      fc.property(
        fc.constantFrom(undefined, '', 'production', 'dev', 'staging'),
        fc.constantFrom(
          undefined,
          DEV_URL,
          PROD_URL,
          OTHER_URL,
          LOOK_ALIKE,
          'http://127.0.0.1:3210',
        ),
        fc.constantFrom(undefined, '', OLD_VALUE, 'true'),
        (tier, url, oldSwitch) => {
          const e = env(tier, url, oldSwitch);
          const allowed = tier === 'production' && url === PROD_URL;
          expect(refusedProductionNames(names, e)).toEqual(allowed ? [] : both);
          // A writer that may not use them is a rehearsal stating production, never dev or no tier.
          if (isProduction(e) && !allowed) expect(tier).toBe('production');
          // Its own names are never refused.
          expect(refusedProductionNames({ R2_BUCKET: 'skating-imagery-dev' }, e)).toEqual([]);
        },
      ),
    );
  });
});

describe('every run row’s isProd is the server’s tier, never its caller’s', () => {
  /** The run row's `isProd`, or `'no run'` when the caller opened none. */
  async function runRowIsProd(
    tier: string | undefined,
    url: string,
    run: (t: ReturnType<typeof convexTest>) => Promise<unknown>,
    oldSwitch?: string,
  ): Promise<boolean | 'no run'> {
    vi.stubEnv('DEPLOYMENT_TIER', tier);
    vi.stubEnv('CONVEX_CLOUD_URL', url);
    vi.stubEnv(OLD_SWITCH, oldSwitch);
    const t = convexTest(schema, modules);
    await run(t);
    const rows = await t.run((ctx) => ctx.db.query('importRuns').collect());
    if (rows.length === 0) return 'no run';
    expect(rows).toHaveLength(1);
    return (rows[0] as { isProd: boolean }).isProd;
  }

  test('standing.runStandingRollover: production-only, so a walk opens a run only on production', async () => {
    const run = (t: ReturnType<typeof convexTest>) =>
      t.action(internal.standing.runStandingRollover, { season: 2029 });
    expect(await runRowIsProd('production', PROD_URL, run)).toBe(true);
    // Dev opens none, the old switch set or not.
    expect(await runRowIsProd('dev', DEV_URL, run, OLD_VALUE)).toBe('no run');
    expect(await runRowIsProd('dev', DEV_URL, run)).toBe('no run');
    expect(await runRowIsProd(undefined, PROD_URL, run)).toBe('no run');
    expect(await runRowIsProd('prod', PROD_URL, run)).toBe('no run');
    expect(await runRowIsProd('production', DEV_URL, run)).toBe('no run');
  });

  const CALLERS: [string, (t: ReturnType<typeof convexTest>) => Promise<unknown>][] = [
    ['regionStats.recompute', (t) => t.action(internal.regionStats.recompute, {})],
    [
      'waterBodies.sweepAllBodySummaries',
      (t) => t.action(internal.waterBodies.sweepAllBodySummaries, {}),
    ],
    // A laptop caller from before B07 sends its own reading: accepted, and ignored.
    [
      'importRuns.start from an older caller claiming prod',
      (t) =>
        t.mutation(internal.importRuns.start, {
          kind: 'osm_depths',
          label: 'a laptop load',
          deployment: 'prod:anything',
          isProd: true,
        }),
    ],
  ];

  for (const [name, run] of CALLERS) {
    test(`${name}: production only on an explicit production`, async () => {
      expect(await runRowIsProd('production', PROD_URL, run)).toBe(true);
      expect(await runRowIsProd('dev', DEV_URL, run)).toBe(false);
      expect(await runRowIsProd(undefined, PROD_URL, run)).toBe(false);
      expect(await runRowIsProd('prod', PROD_URL, run)).toBe(false);
      expect(await runRowIsProd('production', DEV_URL, run)).toBe(false);
    });
  }

  test('a caller that sends no isProd is stamped all the same', async () => {
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    const t = convexTest(schema, modules);
    const id = await t.mutation(internal.importRuns.start, {
      kind: 'osm_depths',
      label: 'a new laptop load',
      deployment: 'prod:anything',
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.isProd).toBe(true);
  });
});

describe('the tier the web app reads (B07-3 draws its banner from it)', () => {
  test('anyone may ask, signed in or not; it answers the tier, who writes shared data, the commit (null in the repository) and its own name', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    vi.stubEnv('CONVEX_CLOUD_URL', PROD_URL);
    expect(await t.query(api.deployment.current, {})).toEqual({
      tier: 'production',
      writesSharedData: true,
      lastRefreshedAt: null,
      commit: null,
      name: PROD_DEPLOYMENT,
    });
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    vi.stubEnv('CONVEX_CLOUD_URL', DEV_URL);
    // Dev never writes shared data, the old switch left set or not.
    vi.stubEnv(OLD_SWITCH, OLD_VALUE);
    expect((await t.query(api.deployment.current, {})).writesSharedData).toBe(false);
    vi.stubEnv(OLD_SWITCH, '');
    expect(await t.query(api.deployment.current, {})).toEqual({
      tier: 'dev',
      writesSharedData: false,
      lastRefreshedAt: null,
      commit: null,
      name: DEV_DEPLOYMENT,
    });
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    expect(await t.query(api.deployment.current, {})).toEqual({
      tier: null,
      writesSharedData: false,
      lastRefreshedAt: null,
      commit: null,
      name: DEV_DEPLOYMENT,
    });
    // Off Convex's cloud (a local backend), it has no name to give, and says so.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    vi.stubEnv('CONVEX_CLOUD_URL', 'http://127.0.0.1:3210');
    expect((await t.query(api.deployment.current, {})).name).toBeNull();
  });
});

describe('a bucket or Fly app name, by core’s one rule', () => {
  test('the names guard’s rule is the one the aerial’s laptop holds its names to', async () => {
    const core = await import('@skating/core');
    const lib = await import('./lib/deployment');
    expect(lib.isBucketName).toBe(core.isBucketName);
    expect(lib.isFlyAppName).toBe(core.isFlyAppName);
    expect(lib.isBucketName('skating-imagery/dev')).toBe(false);
  });
});

describe("a deployment's own name, read off its own host (D473)", () => {
  test('a cloud host gives its one label; dev and production give theirs', () => {
    expect(deploymentName({ CONVEX_CLOUD_URL: DEV_URL })).toBe(DEV_DEPLOYMENT);
    expect(deploymentName({ CONVEX_CLOUD_URL: PROD_URL })).toBe(PROD_DEPLOYMENT);
    expect(deploymentName({ CONVEX_CLOUD_URL: OTHER_URL })).toBe('rehearsal-otter-123');
    expect(deploymentName({ CONVEX_CLOUD_URL: `${DEV_URL}/` })).toBe(DEV_DEPLOYMENT);
  });

  test('anything that is not exactly a deployment under the cloud domain has no name', () => {
    for (const url of [
      undefined,
      '',
      'not a url',
      'http://127.0.0.1:3210',
      'http://localhost:3210',
      `http://${DEV_HOST}`,
      `https://${DEV_HOST}:8443`,
      `https://${DEV_DEPLOYMENT}.convex.cloud.evil.example`,
      `https://x.${DEV_DEPLOYMENT}.convex.cloud`,
      'https://convex.cloud',
      'https://Agile-Bee-397.example.com',
      'https://agile-bee.convex.cloud',
    ]) {
      expect(deploymentName({ CONVEX_CLOUD_URL: url })).toBeNull();
    }
  });

  test('whatever the host, the answer is a name the CLI could address or null', () => {
    fc.assert(
      fc.property(fc.webUrl(), (url) => {
        const name = deploymentName({ CONVEX_CLOUD_URL: url });
        if (name !== null) {
          expect(name).toMatch(/^[a-z]+(?:-[a-z]+)*-[0-9]+$/);
          expect(new URL(url).hostname).toBe(`${name}.convex.cloud`);
        }
      }),
    );
  });
});

describe('an endpoint is judged as it will be used (B07 §2.3)', () => {
  test('an origin only, and only in the form the parser would leave it', () => {
    expect(plainOrigin('https://a.example')?.origin).toBe('https://a.example');
    expect(plainOrigin('https://a.example/')?.origin).toBe('https://a.example');
    for (const v of [
      'https://a.example\\x',
      'https://a.example\tx',
      'https://a.example\r',
      'https://A.example',
      'https://a.example:443',
      'https://a%2eexample',
      'https://a.example/x',
      'https://a.example?',
      'https://a.example#',
      'https://u@a.example',
      'ftp://a.example',
      'https://é.example',
      'nope',
    ]) {
      expect(plainOrigin(v), v).toBeNull();
    }
  });

  test('whatever it accepts is exactly the origin the parser makes of it', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc
            .tuple(
              fc.constantFrom('https://', 'http://', 'HTTP://'),
              fc.string({ maxLength: 12 }),
              fc.constantFrom('', '/', '\\', '\t', ':443', ':9000', '/x'),
            )
            .map((p) => p.join('')),
        ),
        (v) => {
          const url = plainOrigin(v);
          if (url === null) return;
          expect([url.origin, `${url.origin}/`]).toContain(v);
          expect(v).not.toMatch(/[\\\s%]/);
        },
      ),
    );
  });

  test('R2’s account host, a jurisdiction’s, or a loopback stand-in; never a bucket-first host', () => {
    expect(r2EndpointOrigin('https://acct.r2.cloudflarestorage.com/')).toBe(
      'https://acct.r2.cloudflarestorage.com',
    );
    expect(r2EndpointOrigin('https://acct.eu.r2.cloudflarestorage.com')).not.toBeNull();
    expect(r2EndpointOrigin('http://localhost:9000')).toBe('http://localhost:9000');
    for (const v of [
      'https://skating-imagery.acct.r2.cloudflarestorage.com',
      'https://acct.r2.cloudflarestorage.com:8443',
      'http://acct.r2.cloudflarestorage.com',
      'https://r2.example',
    ]) {
      expect(r2EndpointOrigin(v), v).toBeNull();
    }
    expect(standInOrigin('http://127.0.0.1:9')).toBe('http://127.0.0.1:9');
    expect(standInOrigin('https://api.machines.dev')).toBeNull();
    // A host naming production's bucket in any label, cased or not.
    expect(hostNamesProduction('https://skating-imagery.acct.r2.cloudflarestorage.com')).toBe(true);
    expect(hostNamesProduction('https://acct.r2.cloudflarestorage.com')).toBe(false);
  });
});
