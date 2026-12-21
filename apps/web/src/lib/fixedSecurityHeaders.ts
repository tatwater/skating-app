/**
 * The website's fixed security headers (B07 §7.1; the whole story is in `securityHeaders.ts`,
 * which re-exports this).
 *
 * **This module imports nothing, and must stay that way.** `vite.config.ts` loads it to hand the
 * headers to Nitro, and a Vite config is on its way to being loaded by Node itself (Vite's
 * `native` config loader), which resolves no extensionless import. The config names this file with
 * its extension; a relative import added here would need one too. `configImports.test.ts` holds
 * both.
 */

/** On every response: no sniffing, a short referrer, never framed, and only the device APIs we use. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  // Location for the map's *Locate me* and the home and drive-time pickers; the camera for a photo
  // taken in a report. Everything else that could ask is off.
  'Permissions-Policy':
    'geolocation=(self), camera=(self), microphone=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), browsing-topics=()',
};
