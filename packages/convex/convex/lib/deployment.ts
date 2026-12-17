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
 * **A bucket name, strictly** (R2's rule): 3 to 63 lowercase letters, digits and hyphens, a letter or
 * digit at each end. The name is spliced into a URL's path, so anything else — a `/`, a `?`, a `..`,
 * a space or a capital — is refused, or `skating-imagery/dev` would pass the names guard and sign
 * into production's bucket.
 */
export function isBucketName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name);
}

/** **A Fly app name, strictly**: 1 to 63 lowercase letters, digits and hyphens, no hyphen at an end. */
export function isFlyAppName(name: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
}

/**
 * **An endpoint with nothing but a scheme and a host**: `http` or `https`, a host, an optional port,
 * and at most a bare trailing `/` — no path, query, fragment or credentials, since the bucket and key
 * are appended to it as they come.
 */
export function isPlainEndpoint(value: string): boolean {
  if (/[\s]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username !== '' || url.password !== '' || url.hostname === '') return false;
  if (url.search !== '' || url.hash !== '' || value.includes('?') || value.includes('#')) {
    return false;
  }
  const rest = value.slice(value.indexOf('//') + 2);
  const slash = rest.indexOf('/');
  return slash === -1 || slash === rest.length - 1;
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
