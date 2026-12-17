/**
 * **Which deployment this is** (D465, B07 §5): `production` or `dev`, as the backend this server
 * talks to says, from a public Convex query, so the website can't disagree with its backend. It
 * decides the dev marking: the amber banner on every page, the tab's own title and icon, and
 * `noindex` on every response.
 *
 * Two cases, kept apart, because both ways of getting this wrong are bad: a dev site indexed or
 * mistaken for the real one, and the real one telling every skater "Anything you do here can be
 * wiped" and sending `noindex` to search engines.
 *
 * - **The backend answered.** Its answer is the tier: only an explicit `production` is
 *   production. `dev`, a `null` tier, or a word this file doesn't know is marked as dev. A `null`
 *   tier on production's own host is a misconfiguration (the deployment can't vouch for itself),
 *   so it stays marked, where everyone sees it, and the server logs it as an error.
 * - **No usable answer**: a timeout, a network error, a non-200, a query error, or a backend
 *   without the query at all. Then the tier is read off the Convex URL this server talks to:
 *   exactly production's own host ({@link PRODUCTION_CONVEX_HOST}: `https`, that host, no port) is
 *   production; every other host, and a URL that doesn't parse, is marked. This can't let dev pass
 *   as production: dev's website talks to dev's host. The missing-query case is deliberate: at the
 *   cutover, a website deployed against a production backend that doesn't have the query yet
 *   answers "no such function", and falls to the host rule rather than wearing the banner.
 *
 * The server asks once per server instance: an explicit `production` or `dev` is kept for the life
 * of the process (a deployment's tier never changes under it); anything else, a `null` or unknown
 * tier as much as no answer, is asked again after {@link TIER_RETRY_MS}, so a corrected backend is
 * seen within that, without waiting for every server instance to recycle.
 * So `noindex` is on the very response and the page renders marked from its first paint, with no
 * client query to wait on.
 */

export type DeploymentTier = 'production' | 'dev';

/** What the website shows: the tier, or `unknown` when it can't be trusted (marked as dev). */
export type ShownTier = DeploymentTier | 'unknown';

/**
 * The public query B07-1 adds (D465, `packages/convex/convex/deployment.ts`): `{ tier, writesSharedData }`,
 * `tier` being `production`, `dev`, or `null` when the deployment has none it can trust. Asked by
 * name over HTTP, so this works before and after the generated reference lands.
 */
export const TIER_QUERY = 'deployment:current';

/**
 * Production's own Convex host. The backend keeps the same one (`lib/deployment.ts`, B07-1's
 * `PROD_HOST`); `packages/guards`' `productionHost.test.ts` holds the two together.
 */
export const PRODUCTION_CONVEX_HOST = 'diligent-guanaco-965.convex.cloud';

/** How long the server waits for the answer before falling back on the host. */
export const TIER_TIMEOUT_MS = 1_500;

/** How long a missing answer is kept before the server asks again. */
export const TIER_RETRY_MS = 30_000;

/** Whether this deployment is production: only an explicit `production` is. */
export function isProductionTier(tier: ShownTier): boolean {
  return tier === 'production';
}

/**
 * Whether `convexUrl` is exactly production's own host: it parses, is `https`, and its host is
 * {@link PRODUCTION_CONVEX_HOST} with no port. A look-alike (`diligent-guanaco-9650.convex.cloud`,
 * `diligent-guanaco-965.convex.cloud.evil.example`, the name in a path) is not. The same rule as
 * the backend's `isProdHost`.
 */
export function isProductionHost(convexUrl: string | undefined): boolean {
  if (!convexUrl) return false;
  let url: URL;
  try {
    url = new URL(convexUrl);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.hostname === PRODUCTION_CONVEX_HOST && url.port === '';
}

/**
 * The tier in the query's answer: the object's `tier` (or a bare word). A `null` tier, or anything
 * else this file doesn't know, is `unknown`.
 */
export function readTier(value: unknown): ShownTier {
  const word =
    typeof value === 'object' && value !== null && 'tier' in value
      ? (value as { tier: unknown }).tier
      : value;
  return word === 'production' || word === 'dev' ? word : 'unknown';
}

/** What asking got: the backend's answer, or none usable. */
export type TierAnswer = { answered: true; tier: ShownTier } | { answered: false };

/** Asks the deployment at `convexUrl` (Convex's HTTP query endpoint) for its tier. Never throws. */
export async function askTier(
  convexUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = TIER_TIMEOUT_MS,
): Promise<TierAnswer> {
  try {
    const response = await fetchImpl(new URL('/api/query', convexUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: TIER_QUERY, args: {}, format: 'json' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return { answered: false };
    const body = (await response.json()) as { status?: unknown; value?: unknown };
    // Anything but `success` is a query that failed or doesn't exist (a backend from before it).
    return body.status === 'success'
      ? { answered: true, tier: readTier(body.value) }
      : { answered: false };
  } catch {
    return { answered: false };
  }
}

/** The tier to show: the answer when there is one; without one, production's own host or marked. */
export function tierFrom(answer: TierAnswer, convexUrl: string): ShownTier {
  if (answer.answered) return answer.tier;
  return isProductionHost(convexUrl) ? 'production' : 'unknown';
}

/**
 * The server's remembered answer: an explicit tier kept for good, anything else for
 * {@link TIER_RETRY_MS}.
 */
let remembered: { answer: Promise<TierAnswer>; at: number } | null = null;

/** This deployment's tier, asked once per server instance. Never throws. */
export async function serverTier(
  convexUrl: string,
  now: number = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<ShownTier> {
  if (remembered === null || now - remembered.at > TIER_RETRY_MS) {
    const answer = askTier(convexUrl, fetchImpl);
    const entry = { answer, at: now };
    remembered = entry;
    void answer.then((got) => {
      if (!got.answered) return;
      // A stated tier never needs asking again. A null or unknown one is a misconfiguration that
      // may be put right at any moment, so it waits out the retry like a missing answer.
      if (got.tier !== 'unknown' && remembered === entry) entry.at = Number.POSITIVE_INFINITY;
      if (got.tier !== 'production' && isProductionHost(convexUrl)) {
        console.error(
          `Production's backend answered ${TIER_QUERY} with tier "${got.tier}": the site is marked as dev until the backend states its tier.`,
        );
      }
    });
  }
  return tierFrom(await remembered.answer, convexUrl);
}

/** Forgets the remembered answer (tests). */
export function forgetServerTier(): void {
  remembered = null;
}
