/**
 * **Which deployment this is** (B07 §2.3, D465): each deployment states its tier in
 * `DEPLOYMENT_TIER`, `production` or `dev`, and every caller reads it here, nowhere else.
 * `plans/05-accounts-and-credentials.md` § 2a registers the variable; dev is `agile-bee-397`, and
 * production is `diligent-guanaco-965`.
 *
 * **Only an explicit `production` counts as production.** A tier that is absent, misspelled, or
 * contradicted by the deployment's own host is *no tier* ({@link deploymentTier} answers `null`), and
 * each reader fails the way §2.3 gives:
 *
 * - the email's dev step (`lib/hudMail`): marked dev's unless the tier is `production`;
 * - group sharing (`lib/groupShares`): test groups only unless the tier is `production`;
 * - the Inbox seed (`lib/seedPeople`): runs only on an explicit `dev`;
 * - a run row's `isProd`, stamped by `importRuns.start` alone (a caller's own reading is accepted
 *   and ignored): `true` only on `production`;
 * - the production-only crons ({@link writesSharedData}): only where this deployment writes shared
 *   data; production's R2 bucket and Fly app names ({@link refusedProductionNames}): only there and
 *   on a writer's own host.
 *
 * **The host is a contradiction check, never the answer.** `production` stated on dev's own host, or
 * `dev` stated on production's, is refused loudly: treated as no tier, logged by name, never by value.
 * Any other host (a rehearsal's throwaway deployment, a local backend) takes the tier it states.
 *
 * **Writing shared data** (the weather archive, imagery, the corpus walks: B07 §2.3) is production's,
 * and dev's until the cutover: production doesn't exist yet and the season is running, so dev keeps
 * writing while `DEV_WRITES_SHARED_DATA` is exactly `until-cutover` on dev's own deployment. That
 * variable is unset on dev at the cutover, the moment dev's own bucket and app names are set, before
 * production's first deploy starts its crons — never two writers. It is read by
 * {@link writesSharedData} alone; the dev mark, test groups, the Inbox seed and `isProd` read the
 * tier and ignore it. **Temporary:** this variable and its branch are deleted by the last PR after
 * the cutover (B07 §14).
 */

import { isBucketName, isFlyAppName } from '@skating/core';

/** The tiers a deployment can state. */
export const DEPLOYMENT_TIERS = ['production', 'dev'] as const;
export type DeploymentTier = (typeof DEPLOYMENT_TIERS)[number];

/** The variable each deployment states its tier in. */
export const TIER_VARIABLE = 'DEPLOYMENT_TIER';

/**
 * The temporary variable that lets dev keep writing shared data until the cutover (B07 §2.3), and
 * the one value that turns it on: anything else, `true` and `1` included, is off.
 */
export const DEV_WRITES_VARIABLE = 'DEV_WRITES_SHARED_DATA';
export const DEV_WRITES_VALUE = 'until-cutover';

/** The dev deployment's name. */
export const DEV_DEPLOYMENT = 'agile-bee-397';
/** The production deployment's name (`05`'s register). */
export const PROD_DEPLOYMENT = 'diligent-guanaco-965';

/** The dev deployment's own host: the deployment name, exactly, under Convex's cloud domain. */
export const DEV_HOST = `${DEV_DEPLOYMENT}.convex.cloud`;
/** The production deployment's own host. */
export const PROD_HOST = `${PROD_DEPLOYMENT}.convex.cloud`;

/** What a reader is given: the deployment's variables (`process.env` on a deployment). */
export type DeploymentEnv = Readonly<Record<string, string | undefined>>;

/**
 * Whether `cloudUrl` is exactly `host`'s: it parses, is `https`, and its host is exactly `host` with
 * no port — so a look-alike (`agile-bee-3970.convex.cloud`, `agile-bee-397.evil.example`, the name
 * in a path or a query) is not, and a missing or unparseable value is not.
 */
function isHost(cloudUrl: string | undefined, host: string): boolean {
  if (!cloudUrl) return false;
  let url: URL;
  try {
    url = new URL(cloudUrl);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.hostname === host && url.port === '';
}

/**
 * Whether `cloudUrl` is dev's own host ({@link DEV_HOST}), exactly: the contradiction check's half,
 * and the rule the seed's laptop upload mirrors (`scripts/seed-inbox/src/upload.ts`, held by
 * `packages/guards`' `uploadHostRule.test.ts`). Never the tier: a deployment's tier is what it states.
 */
export function isDevHost(cloudUrl: string | undefined): boolean {
  return isHost(cloudUrl, DEV_HOST);
}

/** Whether `cloudUrl` is production's own host ({@link PROD_HOST}), exactly. */
export function isProdHost(cloudUrl: string | undefined): boolean {
  return isHost(cloudUrl, PROD_HOST);
}

/** A Convex cloud deployment's own name, as the dashboard shows it: `<words>-<number>`. */
const CLOUD_DEPLOYMENT_NAME = /^[a-z]+(?:-[a-z]+)*-[0-9]+$/;

/** Convex's cloud domain: a deployment's own host is its name, exactly, under it. */
const CLOUD_DOMAIN = '.convex.cloud';

/**
 * **This deployment's own name** (`agile-bee-397`), or `null` when it has none to give: read off its
 * own host the way {@link isDevHost} reads it (`CONVEX_CLOUD_URL`, Convex's own variable): `https`,
 * no port, and exactly one label, a deployment's name, under {@link CLOUD_DOMAIN}. A local backend
 * or a rehearsal on another host answers `null`, and a loader then judges it by its tier alone
 * (D473). Pure: `env` is the deployment's variables.
 */
export function deploymentName(env: DeploymentEnv = process.env): string | null {
  const cloudUrl = env.CONVEX_CLOUD_URL;
  if (!cloudUrl) return null;
  let url: URL;
  try {
    url = new URL(cloudUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '') return null;
  if (!url.hostname.endsWith(CLOUD_DOMAIN)) return null;
  const name = url.hostname.slice(0, -CLOUD_DOMAIN.length);
  return CLOUD_DEPLOYMENT_NAME.test(name) ? name : null;
}

/** Why a stated tier was refused: no value, a value that isn't a tier, or one the host contradicts. */
export type TierRefusal = 'absent' | 'unknown' | 'contradicted';

/**
 * The tier as stated and checked, or why there is none. Pure: `env` is the deployment's variables
 * (`CONVEX_CLOUD_URL` is Convex's own, set on every deployment).
 */
export function readTier(
  env: DeploymentEnv,
): { tier: DeploymentTier } | { tier: null; refused: TierRefusal } {
  const stated = env[TIER_VARIABLE];
  if (stated === undefined || stated === '') return { tier: null, refused: 'absent' };
  if (stated !== 'production' && stated !== 'dev') return { tier: null, refused: 'unknown' };
  const cloudUrl = env.CONVEX_CLOUD_URL;
  if (stated === 'production' && isDevHost(cloudUrl))
    return { tier: null, refused: 'contradicted' };
  if (stated === 'dev' && isProdHost(cloudUrl)) return { tier: null, refused: 'contradicted' };
  return { tier: stated };
}

/** Each refusal's log line: the variable's name and the reason, never its value or the host. */
export const TIER_REFUSED_LOG: Readonly<Record<TierRefusal, string>> = {
  absent: `${TIER_VARIABLE} is not set: this deployment is treated as having no tier (mail marked dev's, test groups only, nothing that writes shared data)`,
  unknown: `${TIER_VARIABLE} is neither "production" nor "dev": this deployment is treated as having no tier`,
  contradicted: `${TIER_VARIABLE} contradicts this deployment's own host: refused, and treated as no tier`,
};

/** The refusals this isolate has logged: one line each, not one a read. */
const logged = new Set<TierRefusal>();

/**
 * **This deployment's tier**, or `null` for none: absent, unknown or contradicted, logged once an
 * isolate (a contradiction as an error). Every reader of the deployment's tier calls this.
 */
export function deploymentTier(env: DeploymentEnv = process.env): DeploymentTier | null {
  const read = readTier(env);
  if (read.tier !== null) return read.tier;
  if (!logged.has(read.refused)) {
    logged.add(read.refused);
    const line = TIER_REFUSED_LOG[read.refused];
    if (read.refused === 'contradicted') console.error(line);
    else console.warn(line);
  }
  return null;
}

/** Forget which refusals were logged (for a test). */
export function resetTierLog(): void {
  logged.clear();
}

/** Whether this deployment is production: an explicit, uncontradicted `production` only. */
export function isProduction(env: DeploymentEnv = process.env): boolean {
  return deploymentTier(env) === 'production';
}

/** Whether this deployment is dev: an explicit, uncontradicted `dev` only. */
export function isDev(env: DeploymentEnv = process.env): boolean {
  return deploymentTier(env) === 'dev';
}

/**
 * **Whether this deployment writes shared data** (B07 §2.3): production always; dev only while
 * {@link DEV_WRITES_VARIABLE} is exactly {@link DEV_WRITES_VALUE} *and* it runs on dev's own host, so
 * a rehearsal that copies dev's variables can't become a second writer. Every other deployment, one
 * with no tier included, doesn't. The production-only crons, and production's R2 bucket and Fly app
 * names, are allowed exactly where this is `true`.
 */
export function writesSharedData(env: DeploymentEnv = process.env): boolean {
  const tier = deploymentTier(env);
  if (tier === 'production') return true;
  return (
    tier === 'dev' &&
    env[DEV_WRITES_VARIABLE] === DEV_WRITES_VALUE &&
    isDevHost(env.CONVEX_CLOUD_URL)
  );
}

/**
 * **Who writes shared data, as this deployment says it** (Machinery's line): `production` (it is
 * production), `devUntilCutover` (it is dev, by the temporary variable), `elsewhere` (it doesn't:
 * production does), or `noTier` (it states no tier, so it doesn't either — a mistake to fix, never a
 * quiet state: on dev before the cutover it stops weather and imagery).
 */
export type SharedDataWriter = 'production' | 'devUntilCutover' | 'elsewhere' | 'noTier';

/**
 * **Production's R2 bucket and Fly app**: one name for both, and what `R2_BUCKET` and `FLY_APP`
 * default to when unset. Off a deployment that writes shared data, or off a writer's own host, the
 * name is refused — set or defaulted — before anything is written, a Machine started or one
 * destroyed (`lib/r2`'s and `lib/fly`'s configs), so dev can keep its keys under names of its own.
 */
export const PRODUCTION_IMAGERY_NAME = 'skating-imagery';

/**
 * **A bucket name and a Fly app name, strictly**: core's one rule (`storageNames.ts`), which the
 * aerial's stages hold the laptop's `R2_BUCKET` and `FLY_APP` to as well, so the two can't drift. A
 * name is spliced into a URL's path, so `skating-imagery/dev` must never pass the names guard and
 * sign into production's bucket.
 */
export { isBucketName, isFlyAppName };

/**
 * **The name this deployment's imagery is under, for a line the console prints** (D474): the
 * bucket (`R2_BUCKET`) or the Fly app (`FLY_APP`), unset read as production's, by the same rule
 * `lib/r2`'s and `lib/fly`'s configs refuse a name by; `null` wherever they would. So production's
 * name only where this deployment may use it (production on its own host, dev until the handover),
 * and never as a fallback elsewhere (dev after the handover, no tier, a rehearsal off production's
 * host); a value that isn't strictly a name is `null` on any tier. A name is no secret; nothing
 * else of the environment is read. `lib/r2`'s `imageryBucketOf` and `lib/fly`'s `flyAppOf`.
 */
export function imageryNameOf(
  variable: 'R2_BUCKET' | 'FLY_APP',
  env: DeploymentEnv = process.env,
): string | null {
  const name = env[variable] || PRODUCTION_IMAGERY_NAME;
  const plain = variable === 'R2_BUCKET' ? isBucketName(name) : isFlyAppName(name);
  if (!plain) return null;
  return refusedProductionNames({ [variable]: name }, env).length === 0 ? name : null;
}

/**
 * **A URL that is exactly an origin**, or `null`: `http` or `https`, a host and an optional port,
 * and at most one bare trailing `/` — no path, query, fragment or credentials. Judged on what the
 * URL parser makes of it *and* on the raw string: the raw value must already be the parsed origin
 * (with or without that one slash), so nothing the parser would rewrite or drop gets past — a
 * backslash (a path separator to the parser), a tab, a newline or any control character (stripped),
 * a capital (lowercased), a percent-escape (decoded), a default port (dropped). What was checked is
 * then the one form used: callers build every request from the returned origin, never the raw value.
 */
export function plainOrigin(value: string): URL | null {
  // Belt and braces for the raw characters the parser rewrites or drops (the equality below holds
  // them out too): controls, spaces, anything past ASCII, a backslash, a percent-escape.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
  if (/[\u0000-\u0020\u007f-\uffff\\%]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '' || url.hostname === '') return null;
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return null;
  return value === url.origin || value === `${url.origin}/` ? url : null;
}

/** A local stand-in's host (a proof on a throwaway backend, a test): loopback only. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * R2's S3 API for an account: `<account>.r2.cloudflarestorage.com`, or a jurisdiction's
 * (`<account>.eu.…`, `<account>.fedramp.…`). One label before them, so a bucket-first
 * (virtual-hosted) host — `<bucket>.<account>.r2.cloudflarestorage.com`, which puts every request in
 * that bucket whatever the path says — is never an endpoint.
 */
const R2_ACCOUNT_HOST = /^[a-z0-9]{1,63}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/;

/**
 * **`R2_ENDPOINT`, as the origin requests are built from**, or `null`: a {@link plainOrigin} that is
 * R2's own account host over `https` on the default port, or a loopback stand-in. Any other host —
 * a bucket-first R2 host above all — is refused, so the bucket a request reaches is only ever the
 * one its path names.
 */
export function r2EndpointOrigin(value: string): string | null {
  const url = plainOrigin(value);
  if (url === null) return null;
  if (LOOPBACK_HOSTS.has(url.hostname)) return url.origin;
  const r2 = url.protocol === 'https:' && url.port === '' && R2_ACCOUNT_HOST.test(url.hostname);
  return r2 ? url.origin : null;
}

/**
 * **`FLY_API_URL`, a stand-in for Fly's hosts in a proof**, or `null`: a loopback
 * {@link plainOrigin} only. A real host is refused — otherwise a value carrying its own
 * `/v1/apps/<app>` path, or any host of its own, would send the pump's calls to an app the guard
 * never judged.
 */
export function standInOrigin(value: string): string | null {
  const url = plainOrigin(value);
  return url !== null && LOOPBACK_HOSTS.has(url.hostname) ? url.origin : null;
}

/** Whether an endpoint's host names production's bucket in any label (a bucket-first host). */
export function hostNamesProduction(origin: string): boolean {
  return new URL(origin).hostname.split('.').some((label) => isProductionImageryName(label));
}

/** Whether `name` is production's bucket or app, however it is cased or padded. */
export function isProductionImageryName(name: string): boolean {
  return name.trim().toLowerCase() === PRODUCTION_IMAGERY_NAME;
}

/**
 * Whether this deployment may use production's bucket and app: it writes shared data *and* runs on a
 * writer's own host — production's for `production` (dev's is already required for dev's branch). A
 * rehearsal or local backend stating `production` runs production's crons against its own tables,
 * but never reaches production's Machines or imagery index.
 */
function mayUseProductionNames(env: DeploymentEnv): boolean {
  if (!writesSharedData(env)) return false;
  return deploymentTier(env) === 'dev' || isProdHost(env.CONVEX_CLOUD_URL);
}

/**
 * The variables naming production's bucket or app (`names`: variable → its value, the default
 * included) that this deployment may not use: none on a writer's own host
 * ({@link mayUseProductionNames}). Names only.
 */
export function refusedProductionNames(
  names: Readonly<Record<string, string>>,
  env: DeploymentEnv = process.env,
): string[] {
  if (mayUseProductionNames(env)) return [];
  return Object.entries(names)
    .filter(([, value]) => isProductionImageryName(value))
    .map(([variable]) => variable);
}

export function sharedDataWriter(env: DeploymentEnv = process.env): SharedDataWriter {
  if (deploymentTier(env) === null) return 'noTier';
  if (!writesSharedData(env)) return 'elsewhere';
  return deploymentTier(env) === 'production' ? 'production' : 'devUntilCutover';
}
