/**
 * **A webhook address that is its own key**: for a service that doesn't sign its calls (Strava,
 * D487; the watch makers, B09), the address it is given carries a secret, compared in constant time.
 * A wrong or missing secret, or the variable unset or malformed on this deployment, is answered
 * exactly as Convex's router answers a path it doesn't route, so a prober learns nothing about it.
 *
 * Nothing here logs the secret or the address, but **Convex's own log names the whole path** of an
 * HTTP action beside each line it logs (seen on a local backend, 2026-12-22), and never the query
 * string. So a secret goes in the query where the service's form takes one, and whoever reads the
 * log of a route that keeps its secret in the path is reading the secret too.
 */

/**
 * What a usable secret looks like: URL-safe, so it sits in the path as it is, and long enough that
 * guessing it is hopeless (`openssl rand -hex 32` makes 64 characters). Anything else reads as unset.
 */
const SECRET_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;

/** `value` when it is a usable secret, or `null` while it is unset or malformed. */
export function usableSecret(value: string | undefined): string | null {
  return value !== undefined && SECRET_SHAPE.test(value) ? value : null;
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/**
 * Whether `given` is `secret`, in time that doesn't depend on where they differ: both are hashed
 * first, so even their lengths are compared only as two 32-byte digests.
 */
export async function sameSecret(given: string, secret: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** Whether the address is `prefix` followed by exactly `secret`; never, with no usable secret. */
export async function pathCarries(
  url: URL,
  prefix: string,
  secret: string | null,
): Promise<boolean> {
  if (secret === null || !url.pathname.startsWith(prefix)) return false;
  return await sameSecret(url.pathname.slice(prefix.length), secret);
}

/** Whether the address is exactly `path` with `secret` as its `key`; never, with no usable secret. */
export async function queryCarries(
  url: URL,
  path: string,
  secret: string | null,
): Promise<boolean> {
  const key = url.searchParams.get('key');
  if (secret === null || key === null || url.pathname !== path) return false;
  return await sameSecret(key, secret);
}

/** The answer Convex's router gives a path it doesn't route (`HttpRouter.runRequest`). */
export function notRouted(url: URL): Response {
  return new Response(`No HttpAction routed for ${url.pathname}`, { status: 404 });
}
