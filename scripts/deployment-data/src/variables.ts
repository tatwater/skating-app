/**
 * The Convex deployment variables the preflight knows, by tier, each with why (from
 * `plans/05-accounts-and-credentials.md` § 2a). `packages/guards`' `preflightVariables.test.ts` holds
 * this list equal to the variables the backend reads, so a new one can't be forgotten here, and each
 * name to the register.
 *
 * - **required**: the preflight fails while it is unset;
 * - **optional**: fine either way;
 * - **never**: a stand-in for a proof on a throwaway backend; the preflight fails while it is set;
 * - **unwanted**: allowed, but the preflight warns while it is set.
 */

export type Need = 'required' | 'optional' | 'never' | 'unwanted';
export type Tier = 'production' | 'dev';

export interface Variable {
  production: Need;
  dev: Need;
  why: string;
  /** Variables that only work together: the preflight warns when some of a group are set. */
  group?: string;
}

const both = (need: Need, why: string, group?: string): Variable => ({
  production: need,
  dev: need,
  why,
  ...(group ? { group } : {}),
});
const prodOnly = (why: string, group?: string): Variable => ({
  production: 'required',
  dev: 'optional',
  why,
  ...(group ? { group } : {}),
});

export const VARIABLES: Readonly<Record<string, Variable>> = {
  DEPLOYMENT_TIER: both('required', 'states the tier; a function that needs it refuses without it'),
  DEV_WRITES_SHARED_DATA: {
    production: 'unwanted',
    dev: 'optional',
    why: 'lets dev write shared data for a test; it means nothing on production',
  },
  CLERK_JWT_ISSUER_DOMAIN: both(
    'required',
    'the Clerk instance whose sign-ins this deployment accepts',
  ),
  CLERK_SECRET_KEY: both(
    'required',
    'the Clerk sync, bans and account deletion call Clerk with it',
  ),
  CLERK_WEBHOOK_SIGNING_SECRET: both(
    'required',
    'verifies Clerk’s webhook (user changes, emails to send)',
  ),
  WEB_APP_URL: both('required', 'the web app’s address, for links in email and OAuth returns'),
  RESEND_API_KEY: both('required', 'sends every email this deployment sends'),
  RESEND_FROM_EMAIL: both('required', 'the sender of notifications and staff mail'),
  OPERATOR_ALERT_EMAIL: prodOnly('where operator alerts go'),
  SUPPORT_FROM_EMAIL: prodOnly('the sender of support replies; unset, a reply reads failed'),
  SUPPORT_INBOUND_EMAIL: prodOnly('the address whose mail becomes tickets; unset, none does'),
  RESEND_INBOUND_API_KEY: prodOnly('fetches received email for support and the group archive'),
  RESEND_WEBHOOK_SECRET: prodOnly('verifies Resend’s inbound webhook; unset, every delivery fails'),
  SUPPORT_REPLY_TO_EMAIL: both(
    'optional',
    'the mailbox a skater’s answer to a support reply goes to',
  ),
  AUTH_FROM_EMAIL: both(
    'optional',
    'the sender of sign-in codes in place of Clerk’s; set before Clerk’s delivery is turned off',
  ),
  GROUP_MEMBER_EMAIL: both(
    'optional',
    'Gli’s group member address; one deployment holds it, moving to production at the cutover',
  ),
  ORS_API_KEY: prodOnly('drive times and walking legs'),
  GEOAPIFY_API_KEY: prodOnly('place search; unset, search is off'),
  GOOGLE_PHOTOS_CLIENT_ID: prodOnly(
    'the Google Photos picker, which ships at launch',
    'googlePhotos',
  ),
  GOOGLE_PHOTOS_CLIENT_SECRET: prodOnly('the Google Photos picker’s secret', 'googlePhotos'),
  STRAVA_CLIENT_ID: both('optional', 'Strava connections', 'strava'),
  STRAVA_CLIENT_SECRET: both('optional', 'Strava connections’ secret', 'strava'),
  EXPO_ACCESS_TOKEN: both(
    'optional',
    'phone push, sent with it when set; the phone app waits for 2027',
  ),
  IMAGERY_ARCHIVE_URL: prodOnly('the public base imagery is read from', 'r2'),
  R2_ACCESS_KEY_ID: prodOnly('writes the imagery index to R2', 'r2'),
  R2_SECRET_ACCESS_KEY: prodOnly('writes the imagery index to R2', 'r2'),
  R2_ENDPOINT: prodOnly('the R2 account’s endpoint', 'r2'),
  R2_BUCKET: both(
    'optional',
    'the imagery bucket; production keeps the default, dev names its own',
  ),
  FLY_API_TOKEN: prodOnly('starts the imagery cut Machines', 'fly'),
  FLY_IMAGE: prodOnly('the pinned cutter image', 'fly'),
  FLY_APP: both('optional', 'the Fly app; production keeps the default, dev names its own'),
  FLY_REGION: both('optional', 'the Fly region; defaults to sjc'),
  NAIP_MANIFEST_URL: both('optional', 'the published summer aerial’s manifest, for the July check'),
  OPEN_METEO_PROXY_URL: both('optional', 'routes Open-Meteo through the Worker', 'openMeteoProxy'),
  OPEN_METEO_PROXY_KEY: both('optional', 'the Worker’s shared key', 'openMeteoProxy'),
  CLOUDFLARE_ACCOUNT_ID: both('optional', 'the Cost Ledger’s R2 meter', 'cloudflare'),
  CLOUDFLARE_ANALYTICS_TOKEN: both(
    'optional',
    'the R2 meter’s read-only analytics token',
    'cloudflare',
  ),
  FLY_API_URL: both('never', 'replaces Fly’s hosts with a stand-in, for a throwaway backend only'),
  IMAGERY_STAC_URL: both('never', 'replaces the imagery catalog, for a throwaway backend only'),
  OPEN_METEO_BASE_URL: both('never', 'replaces Open-Meteo’s hosts, for a throwaway backend only'),
  NWS_BASE_URL: both('never', 'replaces NWS’s alerts host, for a throwaway backend only'),
};

/** Set by Convex itself on every deployment; never ours to set. */
export const PROVIDED: ReadonlySet<string> = new Set(['CONVEX_CLOUD_URL', 'CONVEX_SITE_URL']);

/** The one check the preflight can't make by name, printed every time. */
export const RUNBOOK_REMINDER =
  'Not checkable by name: Clerk’s own delivery of sign-in emails must stay on for every template while AUTH_FROM_EMAIL is unset (B08 §15).';
