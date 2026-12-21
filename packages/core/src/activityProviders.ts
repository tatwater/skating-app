/**
 * Where a GPS activity came *in* from — the A-inputs of the Phase 08 pipeline (D24).
 *
 * `native` is our own in-app recorder and is the only one wired today. It matters that it's a
 * first-class provider value rather than a special case: an activity recorded here is **our**
 * first-party data, legally free to aggregate and draw on public reports, where a track pulled from
 * `strava` never could be (L7). `gpx` is a file the skater chose to import (B03 §11): their own export,
 * so clean under L7 as well, and trusted like `native` for now (D239, see `gpsActivities.ingestTrack`).
 * The remaining values are the deferred watch adapters, kept so adding one later is an adapter, not a
 * schema migration.
 *
 * Single-sourced here, beside {@link ACCOUNT_BOUND_TRACK_PROVIDERS}, so the rule about how long a
 * provider's tracks may be kept can't name a provider the schema doesn't know. The backend's schema
 * reads it through `packages/convex/convex/lib/enums.ts`.
 */
export const ACTIVITY_PROVIDERS = [
  'native',
  'gpx',
  'strava',
  'garmin',
  'coros',
  'polar',
  'apple_health',
  'google_health_connect',
  'other',
] as const;

export type ActivityProvider = (typeof ACTIVITY_PROVIDERS)[number];

/**
 * **The providers whose tracks are held only while the account exists** (D485, amending D62).
 *
 * A track that arrives through a provider's API is kept under that provider's terms, and for these
 * that means it goes when the person's account goes: account deletion erases it at finalization even
 * when it sits on a report that stays, where D62 would keep a published track, severed from its
 * author. The report stays as "Deleted skater", and its photos keep the positions they were posted
 * with, a photo placed along the track included; only the track goes with the account.
 *
 * The same providers' tracks are **never sent on** to Strava or any other service (D485): Strava
 * push refuses one before it spends a token or a try ({@link accountBoundPushRefusal}).
 *
 * `garmin` to start. Adding a provider is a line here and its words in
 * {@link ACCOUNT_BOUND_PUSH_REFUSALS}, which the type makes you write.
 */
export const ACCOUNT_BOUND_TRACK_PROVIDERS = [
  'garmin',
] as const satisfies readonly ActivityProvider[];

const ACCOUNT_BOUND = new Set<string>(ACCOUNT_BOUND_TRACK_PROVIDERS);

/**
 * Whether a provider's tracks are erased when the account's deletion is final, published or not
 * (D485). Takes a plain string so a row read off the wire, or a provider the list doesn't know yet,
 * asks the same question and gets `false`: the ordinary D62 rule applies to anything not named.
 */
export function isAccountBoundTrackProvider(provider: string): boolean {
  return ACCOUNT_BOUND.has(provider);
}

export type AccountBoundTrackProvider = (typeof ACCOUNT_BOUND_TRACK_PROVIDERS)[number];

/**
 * What a person is told when a skate from one of these providers is kept from Strava (D485): the
 * push's answer, shown as a toast like every refusal (D268). It points at the provider's own app,
 * which can send the skate to Strava itself.
 */
export const ACCOUNT_BOUND_PUSH_REFUSALS: Record<AccountBoundTrackProvider, string> = {
  garmin:
    "Skates from your Garmin watch aren't sent to Strava. Garmin Connect can do that for you.",
};

/**
 * The words for refusing to send this provider's track to Strava, or `null` when it may be sent.
 * `null` exactly when {@link isAccountBoundTrackProvider} says no.
 */
export function accountBoundPushRefusal(provider: string): string | null {
  return isAccountBoundTrackProvider(provider)
    ? ACCOUNT_BOUND_PUSH_REFUSALS[provider as AccountBoundTrackProvider]
    : null;
}
