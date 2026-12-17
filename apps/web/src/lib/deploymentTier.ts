/**
 * **Which deployment this is, as the backend says** (D465, B07 §5): `production` or `dev`, read from
 * a public Convex query and nothing else, so the website can't disagree with the backend it talks
 * to. It decides the dev marking: the amber banner on every page, the tab's own title and icon, and
 * `noindex` on every response.
 *
 * **It fails toward dev.** Only an explicit `production` counts as production; an error, a timeout,
 * a backend that doesn't have the query yet, or an answer this file doesn't know is `unknown`, which
 * draws the banner and keeps search engines out. A production site wrongly wearing the banner for a
 * minute is a nuisance; a dev site indexed or mistaken for the real one is the thing to prevent.
 *
 * The server asks, once per server instance (a known answer is kept for the life of the process,
 * since a deployment's tier never changes under it; an unknown one is asked again after a short
 * wait), so `noindex` is on the very response and the page renders marked from its first paint,
 * with no client query to wait on.
 */

export type DeploymentTier = 'production' | 'dev';

/** What the website shows: the backend's answer, or `unknown` when it hasn't one. */
export type ShownTier = DeploymentTier | 'unknown';

/**
 * The public query B07-1 adds (D465, `packages/convex/convex/deployment.ts`): `{ tier, writesSharedData }`,
 * `tier` being `production`, `dev`, or `null` when the deployment has none it can trust. Asked by
 * name over HTTP, so this works before and after the generated reference lands; until a backend
 * has the query it answers "no such function", which reads as `unknown`.
 */
export const TIER_QUERY = 'deployment:current';

/** How long the server waits for the answer before marking the page as dev and moving on. */
export const TIER_TIMEOUT_MS = 1_500;

/** How long an `unknown` is kept before the server asks again. */
export const TIER_RETRY_MS = 30_000;

/** Whether this deployment is production: only an explicit `production` is. */
export function isProductionTier(tier: ShownTier): boolean {
  return tier === 'production';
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

/** Asks the deployment at `convexUrl` (Convex's HTTP query endpoint) for its tier. Never throws. */
export async function fetchTier(
  convexUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = TIER_TIMEOUT_MS,
): Promise<ShownTier> {
  try {
    const response = await fetchImpl(new URL('/api/query', convexUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: TIER_QUERY, args: {}, format: 'json' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return 'unknown';
    const body = (await response.json()) as { status?: unknown; value?: unknown };
    return body.status === 'success' ? readTier(body.value) : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The server's remembered answer: a known tier for good, an unknown one for {@link TIER_RETRY_MS}. */
let remembered: { tier: Promise<ShownTier>; at: number } | null = null;

/** This deployment's tier, asked once per server instance. */
export function serverTier(
  convexUrl: string,
  now: number = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<ShownTier> {
  if (remembered === null || now - remembered.at > TIER_RETRY_MS) {
    const tier = fetchTier(convexUrl, fetchImpl);
    const entry = { tier, at: now };
    remembered = entry;
    void tier.then((answer) => {
      // A known answer never needs asking again; an unknown one waits out the retry.
      if (answer !== 'unknown' && remembered === entry) entry.at = Number.POSITIVE_INFINITY;
    });
  }
  return remembered.tier;
}

/** Forgets the remembered answer (tests). */
export function forgetServerTier(): void {
  remembered = null;
}
