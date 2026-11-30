/**
 * Centralized, validated access to client env (D26/D2/D29). All three are *public*
 * client keys, so they use Expo's `EXPO_PUBLIC_` prefix (Metro inlines them at build).
 * Real values live in `.env.local` (gitignored); `.env.example` documents them.
 *
 * We fall back to obvious placeholders rather than throwing so the app still boots
 * for UI work before keys are provisioned — sign-in / telemetry simply stay inert.
 */

const CONVEX_URL_PLACEHOLDER = 'https://placeholder.convex.cloud';

export const env = {
  clerkPublishableKey: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '',
  convexUrl: process.env.EXPO_PUBLIC_CONVEX_URL ?? CONVEX_URL_PLACEHOLDER,
  sentryDsn: process.env.EXPO_PUBLIC_SENTRY_DSN ?? '',
  // Self-built Vermont `.pmtiles` extract later; empty ⇒ the map falls back to the Protomaps demo
  // tiles (§6, mirrors web's VITE_PMTILES_URL). Read natively by MapLibre via the pmtiles:// scheme.
  pmtilesUrl: process.env.EXPO_PUBLIC_PMTILES_URL ?? '',
  // The whole-planet z0–6 overview archive that sits *under* the regional one, so the map has an
  // ocean and a set of continents everywhere rather than ending in a straight line at the regional
  // archive's edge (mirrors web's VITE_WORLD_PMTILES_URL). ~45 MB, hosted alongside the basemap.
  // Blank ⇒ single-source style: renders, but stops dead outside the region.
  worldPmtilesUrl: process.env.EXPO_PUBLIC_WORLD_PMTILES_URL ?? '',
  // Layer-3 offline-basemap spike, route (1) (Phase 09b): when '1', download the regional `.pmtiles`
  // to device storage and render the map from that local `file://` archive. Off by default — it's an
  // unverified device experiment (does native pmtiles read `file://`?), see `offlineBasemap.ts`.
  offlineBasemap: process.env.EXPO_PUBLIC_OFFLINE_BASEMAP === '1',
  // Bathymetric contours (A06b), mirroring web's VITE_BATHYMETRY_PMTILES_URL. A second `.pmtiles`
  // archive added to the style only while a lake's drawer is open (D81). Blank ⇒ the layer never
  // mounts, which is correct rather than degraded: contours are decoration under D82, so an
  // unconfigured build shows a flat lake exactly as it does for the majority of bodies no agency
  // ever surveyed.
  bathymetryPmtilesUrl: process.env.EXPO_PUBLIC_BATHYMETRY_PMTILES_URL ?? '',
  // The freeze-up archive (A06e, D148), mirroring web's VITE_IMAGERY_ARCHIVE_URL. A *base URL* rather
  // than a file, because this one is a directory of thousands of `.pmtiles` frames plus the JSON
  // index listing them; addresses are composed with `archiveUrl` from keys the artifacts carry.
  // Blank ⇒ no scrubber, which is correct rather than degraded — the winter frames are an extra on a
  // map that is whole without them.
  imageryArchiveUrl: process.env.EXPO_PUBLIC_IMAGERY_ARCHIVE_URL ?? '',
} as const;

/** True once the corresponding real key has been provisioned (not a placeholder). */
export const isConfigured = {
  clerk: env.clerkPublishableKey.startsWith('pk_'),
  convex: env.convexUrl !== CONVEX_URL_PLACEHOLDER,
  sentry: env.sentryDsn.length > 0,
  // No `bathymetry` entry: the contour layer needs the URL itself, not a boolean about it, so
  // `MapView` reads `env.bathymetryPmtilesUrl` and a second way to ask the same question would only
  // be a second thing to keep in step.
} as const;
