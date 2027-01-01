/**
 * The Convex deployment variables the preflight knows, by tier, each with why (from
 * `plans/05-accounts-and-credentials.md` § 2a). `packages/guards`' `preflightVariables.test.ts` holds
 * this list equal to the variables the backend reads, so a new one can't be forgotten here, and each
 * name to the register.
 *
 * - **required**: the preflight fails while it is unset;
 * - **launch**: owed by the day the doors open. Listed as still owed while unset; the preflight fails
 *   on it only with `--launch` on production, the last check before launch, and never on dev;
 * - **optional**: listed while unset, with what is off without it; never fails;
 * - **never**: the preflight fails while it is set: a stand-in for a proof on a throwaway backend,
 *   or a dev-only variable on production.
 */

export type Need = 'required' | 'launch' | 'optional' | 'never';
export type Tier = 'production' | 'dev';

export interface Variable {
  production: Need;
  dev: Need;
  /** What it does; for an optional one, read as what is off without it. */
  why: string;
  /** Variables that only work together: the preflight warns when some of a group are set. */
  group?: string;
  /**
   * A group this one works only with, though the group works without it: the preflight warns when
   * it is set and some of that group isn't, and never the other way round.
   */
  needs?: string;
}

const v = (production: Need, dev: Need, why: string, group?: string): Variable => ({
  production,
  dev,
  why,
  ...(group ? { group } : {}),
});

export const VARIABLES: Readonly<Record<string, Variable>> = {
  // Required everywhere.
  DEPLOYMENT_TIER: v(
    'required',
    'required',
    'states the tier; a function that needs it refuses without it',
  ),
  CLERK_JWT_ISSUER_DOMAIN: v(
    'required',
    'required',
    'the Clerk instance whose sign-ins this deployment accepts',
  ),
  CLERK_SECRET_KEY: v(
    'required',
    'required',
    'the Clerk sync, bans and account deletion call Clerk with it',
  ),
  CLERK_WEBHOOK_SIGNING_SECRET: v(
    'required',
    'required',
    'verifies Clerk’s webhook (user changes, emails to send)',
  ),
  WEB_APP_URL: v(
    'required',
    'required',
    'the web app’s address, for links in email and OAuth returns',
  ),
  RESEND_API_KEY: v('required', 'required', 'sends every email this deployment sends'),
  RESEND_FROM_EMAIL: v('required', 'required', 'the sender of notifications and staff mail'),

  // Required on production; owed on dev.
  OPERATOR_ALERT_EMAIL: v('required', 'launch', 'where operator alerts go'),
  SUPPORT_FROM_EMAIL: v(
    'required',
    'launch',
    'the sender of support replies; unset, a reply reads failed',
  ),
  SUPPORT_INBOUND_EMAIL: v(
    'required',
    'launch',
    'the address whose mail becomes tickets; unset, none does',
  ),
  RESEND_INBOUND_API_KEY: v(
    'required',
    'launch',
    'fetches received email for support and the group archive',
  ),
  RESEND_WEBHOOK_SECRET: v(
    'required',
    'launch',
    'verifies Resend’s inbound webhook; unset, every delivery fails',
  ),
  ORS_API_KEY: v('required', 'launch', 'drive times and walking legs'),
  GEOAPIFY_API_KEY: v('required', 'launch', 'place search; unset, search is off'),
  GOOGLE_PHOTOS_CLIENT_ID: v(
    'required',
    'launch',
    'the Google Photos picker, which ships at launch',
    'googlePhotos',
  ),
  GOOGLE_PHOTOS_CLIENT_SECRET: v(
    'required',
    'launch',
    'the Google Photos picker’s secret',
    'googlePhotos',
  ),
  IMAGERY_ARCHIVE_URL: v('required', 'launch', 'the public base imagery is read from', 'r2'),
  R2_ACCESS_KEY_ID: v('required', 'launch', 'writes the imagery index to R2', 'r2'),
  R2_SECRET_ACCESS_KEY: v('required', 'launch', 'writes the imagery index to R2', 'r2'),
  R2_ENDPOINT: v('required', 'launch', 'the R2 account’s endpoint', 'r2'),
  FLY_API_TOKEN: v('required', 'launch', 'starts the imagery cut Machines', 'fly'),
  FLY_IMAGE: v('required', 'launch', 'the pinned cutter image', 'fly'),
  // Open-Meteo through the app's own Worker (D355, D504). Unset, a request goes direct from Convex's
  // addresses, which every deployment on Convex shares and Open-Meteo counts its free limit by:
  // production's first three days ran that way, and on two of them the limit was gone by 10:00 UTC.
  OPEN_METEO_PROXY_URL: v(
    'required',
    'launch',
    'Open-Meteo through the Worker; direct without it, from addresses whose daily limit others spend',
    'openMeteoProxy',
  ),
  OPEN_METEO_PROXY_KEY: v('required', 'launch', 'the Worker’s shared key', 'openMeteoProxy'),

  // Owed by launch. The bucket and app are stated, never left to their defaults (production's
  // names). Required on dev: an unset name there would default to production's, which dev refuses.
  R2_BUCKET: v('launch', 'required', 'the imagery bucket, stated: its default is production’s'),
  FLY_APP: v('launch', 'required', 'the Fly app, stated: its default is production’s'),
  FLY_REGION: v('launch', 'launch', 'the Fly region; defaults to sjc'),
  AUTH_FROM_EMAIL: v(
    'launch',
    'launch',
    'the sender of sign-in codes in place of Clerk’s; set before Clerk’s delivery is turned off',
  ),
  GROUP_MEMBER_EMAIL: v(
    'launch',
    'optional',
    'Gli’s group member address; one deployment holds it, moving to production at the cutover',
  ),
  SUPPORT_REPLY_TO_EMAIL: v(
    'launch',
    'launch',
    'the mailbox a skater’s answer to a support reply goes to',
  ),
  CLOUDFLARE_ACCOUNT_ID: v('launch', 'launch', 'the Cost Ledger’s R2 meter', 'cloudflare'),
  CLOUDFLARE_ANALYTICS_TOKEN: v(
    'launch',
    'launch',
    'the R2 meter’s read-only analytics token',
    'cloudflare',
  ),
  STRAVA_CLIENT_ID: v('launch', 'launch', 'Strava connections', 'strava'),
  STRAVA_CLIENT_SECRET: v('launch', 'launch', 'Strava connections’ secret', 'strava'),
  // A deleted account's PostHog person goes with it (B07-4). Unset, each finalized deletion's PostHog
  // step waits as owed and staff get one email; `analyticsErasure:sendOwed` sends them once set.
  // Owed on production wherever Vercel Production's VITE_POSTHOG_KEY is set; dev's are its own.
  POSTHOG_PERSONS_KEY: v(
    'launch',
    'optional',
    'asks PostHog to delete a deleted account’s person; unset, each such deletion waits as owed',
    'posthog',
  ),
  POSTHOG_PROJECT_ID: v(
    'launch',
    'optional',
    'the PostHog project those deletions go to; no default, since a wrong one answers with success',
    'posthog',
  ),
  // The lake cams (B10 §10.1): each deployment its own key. Unset, no YouTube camera is checked, so
  // none is shown, and each scheduled run says so; still pictures go on without it.
  YOUTUBE_API_KEY: v('launch', 'optional', 'checking lake cameras that stream on YouTube'),

  // Optional: `why` reads as what is off without it.
  EXPO_ACCESS_TOKEN: v(
    'optional',
    'optional',
    'phone push with a token (the phone app waits for 2027)',
  ),
  // Strava's deauthorization webhook (D487): its address carries this secret. Production's, once the
  // founder sets it and subscribes; unset, the route answers as if absent, and a removal at Strava is
  // learned at the next push as before. Useless without the app's id and secret, which it needs.
  STRAVA_WEBHOOK_SECRET: {
    ...v(
      'optional',
      'optional',
      'Strava telling Gli at once when someone removes it at Strava; the next push finds out instead',
    ),
    needs: 'strava',
  },
  // The Garmin connection (B09 §10), production's only: Gli has one app at Garmin, and its sign-in
  // returns to production's website. Unset, Garmin reads as not available. The webhook's secret is
  // the `key` of the address Garmin sends skates to; unset, that address answers as if absent.
  GARMIN_CLIENT_ID: v('optional', 'never', 'connecting a Garmin account', 'garmin'),
  GARMIN_CLIENT_SECRET: v('optional', 'never', 'connecting a Garmin account: its secret', 'garmin'),
  GARMIN_WEBHOOK_SECRET: v(
    'optional',
    'never',
    'skates arriving from Garmin, and Garmin saying someone disconnected',
    'garmin',
  ),
  // NAIP_MANIFEST_URL (B05's July check) joins here as optional the day the backend reads it:
  // packages/guards' preflightVariables fails until it does.

  // Never on a real deployment, or not on production.
  REFRESH_DISPATCH_TOKEN: v(
    'never',
    'optional',
    'the console’s Refresh page starting dev’s refresh from production; dev only, and production refuses it',
  ),
  FLY_API_URL: v(
    'never',
    'never',
    'replaces Fly’s hosts with a stand-in, for a throwaway backend only',
  ),
  IMAGERY_STAC_URL: v(
    'never',
    'never',
    'replaces the imagery catalog, for a throwaway backend only',
  ),
  OPEN_METEO_BASE_URL: v(
    'never',
    'never',
    'replaces Open-Meteo’s hosts, for a throwaway backend only',
  ),
  NWS_BASE_URL: v('never', 'never', 'replaces NWS’s alerts host, for a throwaway backend only'),
  LAKE_CAMS_BASE_URL: v(
    'never',
    'never',
    'replaces YouTube and every lake camera’s host, for a throwaway backend only',
  ),
};

/** Set by Convex itself on every deployment; never ours to set. */
export const PROVIDED: ReadonlySet<string> = new Set(['CONVEX_CLOUD_URL', 'CONVEX_SITE_URL']);

/** The one check the preflight can't make by name, printed every time. */
export const RUNBOOK_REMINDER =
  'Not checkable by name: Clerk’s own delivery of sign-in emails must stay on for every template while AUTH_FROM_EMAIL is unset (B08 §15).';

/**
 * The preflight reads names, never values, so it can't tell a well-formed value from a bad one; the
 * running deployment judges each value as it uses it (B07 §2.3), printed every time.
 */
export const SHAPES_NOTE =
  'Names only: each value is checked by the running deployment as it is used (DEPLOYMENT_TIER, R2_ENDPOINT, R2_BUCKET, FLY_APP and the rest), and Machinery’s Health page names any that is wrong.';
