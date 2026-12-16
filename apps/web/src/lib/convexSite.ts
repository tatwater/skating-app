/**
 * **The deployment's HTTP actions origin**, from its client URL: Convex serves a deployment's
 * functions at `https://<name>.convex.cloud` and its HTTP routes at `https://<name>.convex.site`;
 * a local backend serves them on the next port up (`:3210` → `:3211`). `null` for anything else —
 * a custom domain or the placeholder a checkout without keys boots with — so a caller draws its
 * route's thing as unavailable rather than asking a host that isn't the deployment's.
 */
export function convexSiteOf(convexUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(convexUrl);
  } catch {
    return null;
  }
  if (url.hostname === 'placeholder.convex.cloud') return null;
  if (url.protocol === 'https:' && url.hostname.endsWith('.convex.cloud')) {
    return `https://${url.hostname.slice(0, -'.convex.cloud'.length)}.convex.site`;
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (local && url.protocol === 'http:' && url.port === '3210') {
    return `http://${url.hostname}:3211`;
  }
  return null;
}
