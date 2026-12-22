/**
 * **The feature flags** (D240, moved off PostHog in B07-4). Each key is a convenience that waits
 * on its server half; none guards the shell, anything above the fold, or anything a skater's safety
 * rests on (D3).
 *
 * They lived in PostHog until B07. Once PostHog waits on a person's yes, a flag read there would turn
 * a feature off for everyone who said no — so they are rows in Convex (`featureFlags`), read by one
 * query, and flipped by staff without a deploy (`featureFlags.set`, run from the Convex dashboard).
 *
 * **A flag with no row is off.** That is what each one evaluated to before the move: the web read
 * every one with a fallback of `false`, which is also what it got whenever PostHog was unconfigured,
 * unreachable, still loading, or had no flag by that key.
 */
export const FEATURE_FLAGS = [
  'latest-text-search',
  'latest-skater-filter',
  'gpx-import',
  // Posting a report from a watch maker's delivered skate (B09 §9): to everyone, or to the people
  // on its invitation list only. Named on the maker's entry in `WATCH_MAKERS`.
  'garmin-posts',
  'garmin-posts-invited',
] as const;

/** A registered flag key: the only strings the read and the write accept. */
export type FeatureFlagKey = (typeof FEATURE_FLAGS)[number];

/** Every flag's value, a missing row read as off. */
export type FeatureFlagValues = Record<FeatureFlagKey, boolean>;

/** All off: the answer before any row exists, and for anyone signed out. */
export function featureFlagsOff(): FeatureFlagValues {
  return Object.fromEntries(FEATURE_FLAGS.map((key) => [key, false])) as FeatureFlagValues;
}

/** Whether a string names a registered flag. */
export function isFeatureFlagKey(value: string): value is FeatureFlagKey {
  return (FEATURE_FLAGS as readonly string[]).includes(value);
}
