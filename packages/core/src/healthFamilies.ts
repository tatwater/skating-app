/**
 * **Every cron's family, and every family's page** (B01-8e, D357; the founder's ruling 1).
 *
 * Each registered cron belongs to exactly one family, and a family is a Machinery page — built, drawn
 * on a board but not built yet, or still to be drawn. There is no catch-all: a cron the boards have no
 * family for gets a family named as a future page. Health groups its *Every job* table, its heartbeat
 * cells and its runs drawer by this table.
 *
 * The table is keyed by the registry's names (`CRON_JOBS` in the Convex package's `cronJobs.ts`),
 * which core can't import, so the Convex package's `healthFamilies.test.ts` holds this table's keys
 * to the registry both ways: a cron added without a family fails it, and so does a family entry for a
 * cron that no longer exists. The registry's own `pipeline` label stays a finer tag; the family is the
 * page.
 *
 * The erasure and consent crons are their own page, Privacy (the founder's ruling 8; built in B01-8i):
 * they answer a person's request, where Retention is storage upkeep. Account deletions stay on Retention,
 * where its board draws them.
 */

/** A cron family, each one a Machinery page (built or to come). Order: the *Every job* table's. */
export const HEALTH_FAMILIES = [
  'weather',
  'imagery',
  'notifications',
  'rollovers',
  'analytics',
  'retention',
  'privacy',
  'lists',
  'people',
  'geometry',
  'lakeCams',
  'machinery',
] as const;
export type HealthFamily = (typeof HEALTH_FAMILIES)[number];

/**
 * Where a family's page stands: `built` (a Machinery page exists; its rows link there), `mocked` (a
 * board is drawn, the page isn't built: its rows open the runs drawer on Health), `future` (no board
 * yet: it wants a mock before it is built; rows open the drawer), or `health` (Health itself: the
 * backbone's own upkeep).
 */
export type HealthFamilyPage = 'built' | 'mocked' | 'future' | 'health';

export const HEALTH_FAMILY_PAGE: Readonly<Record<HealthFamily, HealthFamilyPage>> = {
  weather: 'built',
  imagery: 'built',
  notifications: 'built',
  rollovers: 'built',
  analytics: 'built',
  retention: 'built',
  privacy: 'built',
  lists: 'built',
  people: 'built',
  geometry: 'built',
  lakeCams: 'built',
  machinery: 'health',
};

/** A family's name as the page draws it. */
export const HEALTH_FAMILY_TITLE: Readonly<Record<HealthFamily, string>> = {
  weather: 'Weather',
  imagery: 'Imagery',
  notifications: 'Notifications',
  rollovers: 'Rollovers',
  analytics: 'Analytics',
  retention: 'Retention',
  privacy: 'Privacy',
  lists: 'Lists',
  people: 'People',
  geometry: 'Geometry',
  lakeCams: 'Lake cams',
  machinery: 'Machinery',
};

/**
 * Health's heartbeat cells (the founder's ruling 9), on two rows: the laptop's runs
 * (Corpus and Enrichment, *On your machine*) and each cron family, in this order.
 */
export const HEALTH_HEARTBEAT_CELLS = ['onYourMachine', ...HEALTH_FAMILIES] as const;
export type HealthHeartbeatCell = (typeof HEALTH_HEARTBEAT_CELLS)[number];

/**
 * **Every registered cron's family**, by its registry name. The Convex package's test holds the keys to `CRON_JOBS`.
 */
export const HEALTH_FAMILY_OF: Readonly<Record<string, HealthFamily>> = {
  // Weather (built): Machinery › Weather's seven, the season watch and hazard weather included.
  'refresh hazard weather': 'weather',
  'reconcile weather cell registry': 'weather',
  'append daily weather archive': 'weather',
  'append daily bay weather archive': 'weather',
  'repair weather archive gaps': 'weather',
  'watch for the imagery season to open': 'weather',
  'refresh nws alerts': 'weather',
  // Imagery (built).
  'poll for new satellite imagery': 'imagery',
  'pump live satellite imagery': 'imagery',
  'rebuild the live imagery index': 'imagery',
  // Notifications (built, B01-8g-2).
  'flush notification queue': 'notifications',
  'retry parked notifications': 'notifications',
  'prompt unreported skates': 'notifications',
  'invite watch skates': 'notifications',
  // Rollovers (built, B01-8h-2).
  'recompute hazard recurrence at the rollover': 'rollovers',
  'demote inactive bodies at the rollover': 'rollovers',
  // Analytics (built, B01-8h-1).
  'roll up operator metrics': 'analytics',
  'sweep body summaries': 'analytics',
  'sweep water-body coverage': 'analytics',
  'prune bounty gate events': 'analytics',
  'prune client signal events': 'analytics',
  // Retention (drawn, not built): erases a user; deletes for good; marks expired, keeps the row.
  'finalize account deletions': 'retention',
  'sweep expired exports': 'retention',
  'prune photo picker sessions': 'retention',
  'prune person limits': 'retention',
  'prune oauth states': 'retention',
  'prune weather cache': 'retention',
  'prune forecast cache': 'retention',
  'sweep orphan photos': 'retention',
  'expire departed skaters photos': 'retention',
  'purge last season notifications': 'retention',
  'purge removed photos': 'retention',
  'sweep photo files': 'retention',
  'purge support email ledger': 'retention',
  'sweep email images': 'retention',
  'clear group archive': 'retention',
  'clear old support conversations': 'retention',
  'expire bounties': 'retention',
  'expire access alerts': 'retention',
  // Privacy (built, B01-8i): a person's withdrawal or consent.
  'erase withdrawn content': 'privacy',
  'settle photos erasure let go of': 'privacy',
  'retry parked erasure work': 'privacy',
  'prune terms readings': 'privacy',
  'purge due consent records': 'privacy',
  // Lists (built, B01-8i): the console's stored lists and their drift repairs.
  'drain the bodies library queue': 'lists',
  'turn the bodies library season': 'lists',
  'repair bodies library drift': 'lists',
  'repair inbox items drift': 'lists',
  'repair corpus tasks drift': 'lists',
  // People (built, B01-8i; Machinery's page, not the People mode).
  'reset lapsed suspensions': 'people',
  'retry parked suspension resets': 'people',
  'repair people rows drift': 'people',
  'reconcile clerk ban locks': 'people',
  'refresh sign-in methods': 'people',
  // Geometry (built, B01-8i).
  'compute body geometry facts': 'geometry',
  'retry parked body geometry': 'geometry',
  'repair body geometry drift': 'geometry',
  'find bodies missing geometry': 'geometry',
  // Lake cams (B10 §6).
  'check lake cams': 'lakeCams',
  'erase old youtube data': 'lakeCams',
  'erase old camera pictures': 'lakeCams',
  // Machinery: the backbone's own upkeep, on Health.
  'retry parked recurring work': 'machinery',
  'prune cron records': 'machinery',
};

/**
 * **Every cron's title**, as Health, the runs drawer and the Overview draw it. The Convex package's
 * test holds these keys to the registry too, so no cron falls back to its raw name.
 */
export const HEALTH_TITLE_OF: Readonly<Record<string, string>> = {
  'refresh hazard weather': 'Refresh hazard weather',
  'reconcile weather cell registry': 'Reconcile the weather cell registry',
  'append daily weather archive': 'Append the daily weather archive',
  'append daily bay weather archive': 'Append the daily bay weather archive',
  'repair weather archive gaps': 'Repair weather archive gaps',
  'watch for the imagery season to open': 'Watch for the imagery season to open',
  'refresh nws alerts': 'Refresh NWS alerts',
  'poll for new satellite imagery': 'Poll for new satellite imagery',
  'pump live satellite imagery': 'Pump live satellite imagery',
  'rebuild the live imagery index': 'Rebuild the live imagery index',
  'flush notification queue': 'Flush the notification queue',
  'retry parked notifications': 'Retry parked notifications',
  'prompt unreported skates': 'Prompt unreported skates',
  'invite watch skates': 'Invite watch skates',
  'recompute hazard recurrence at the rollover': 'Recompute hazard recurrence at the rollover',
  'demote inactive bodies at the rollover': 'Demote inactive bodies at the rollover',
  'roll up operator metrics': 'Roll up operator metrics',
  'sweep body summaries': 'Sweep body summaries',
  'sweep water-body coverage': 'Sweep water-body coverage',
  'prune bounty gate events': 'Prune bounty gate events',
  'prune client signal events': 'Prune client signal events',
  'finalize account deletions': 'Finalize account deletions',
  'sweep expired exports': 'Sweep expired exports',
  'prune photo picker sessions': 'Prune photo picker sessions',
  'prune person limits': 'Prune person limits',
  'prune oauth states': 'Prune OAuth states',
  'prune weather cache': 'Prune the weather cache',
  'prune forecast cache': 'Prune the forecast cache',
  'sweep orphan photos': 'Sweep orphan photos',
  'expire departed skaters photos': 'Expire departed skaters’ photos',
  'purge last season notifications': 'Purge last season’s notifications',
  'purge removed photos': 'Purge removed photos',
  'sweep photo files': 'Sweep photo files',
  'purge support email ledger': 'Purge the support email ledger',
  'sweep email images': 'Sweep emailed images',
  'clear group archive': 'Clear the group archive',
  'clear old support conversations': 'Clear old support conversations',
  'expire bounties': 'Expire bounties',
  'expire access alerts': 'Expire access alerts',
  'erase withdrawn content': 'Erase withdrawn content',
  'settle photos erasure let go of': 'Settle photos an erasure let go of',
  'retry parked erasure work': 'Retry parked erasure work',
  'prune terms readings': 'Prune terms readings',
  'purge due consent records': 'Purge due consent records',
  'drain the bodies library queue': 'Drain the Bodies library queue',
  'turn the bodies library season': 'Turn the Bodies library season',
  'repair bodies library drift': 'Repair Bodies library drift',
  'repair inbox items drift': 'Repair Inbox items drift',
  'repair corpus tasks drift': 'Repair Corpus tasks drift',
  'reset lapsed suspensions': 'Reset lapsed suspensions',
  'retry parked suspension resets': 'Retry parked suspension resets',
  'repair people rows drift': 'Repair People rows drift',
  'reconcile clerk ban locks': 'Reconcile Clerk ban locks',
  'refresh sign-in methods': 'Refresh sign-in methods',
  'compute body geometry facts': 'Compute body geometry facts',
  'retry parked body geometry': 'Retry parked body geometry',
  'repair body geometry drift': 'Repair body geometry drift',
  'find bodies missing geometry': 'Find bodies missing geometry',
  'check lake cams': 'Check lake cams',
  'erase old youtube data': 'Erase old YouTube data',
  'erase old camera pictures': 'Erase old camera pictures',
  'retry parked recurring work': 'Retry parked recurring work',
  'prune cron records': 'Prune cron records',
};

/** A cron's family, or `null` for a name not in the table (a cron removed from the registry). */
export function healthFamilyOf(job: string): HealthFamily | null {
  return Object.hasOwn(HEALTH_FAMILY_OF, job) ? (HEALTH_FAMILY_OF[job] as HealthFamily) : null;
}

/** A cron's title, falling back to its registry name capitalized (the test forbids the fallback). */
export function healthTitleOf(job: string): string {
  return Object.hasOwn(HEALTH_TITLE_OF, job)
    ? (HEALTH_TITLE_OF[job] as string)
    : job.charAt(0).toUpperCase() + job.slice(1);
}

/** A family's crons, in the table's order. */
export function healthFamilyJobs(family: HealthFamily): string[] {
  return Object.keys(HEALTH_FAMILY_OF).filter((job) => HEALTH_FAMILY_OF[job] === family);
}

/**
 * **Which of Health's *Run now* retries relieves a cron's parked work** (B01-8e-2): the cron that
 * owns the work — where Health counts it — to the retry that walks it. One table for the server and
 * the web: the server's own map is keyed by the work's store (`machineryHealth.HEALTH_RUN_PARKED`,
 * joined through `lib/cronJobState`'s owners), and the convex package's `healthFamilies.test.ts`
 * derives it from those and holds it equal to this one. The Inbox drift repair's own rows aren't here
 * (its walk retries them, never the daily retry); its backfill's are.
 */
export const HEALTH_RELIEVED_BY: Readonly<Record<string, string>> = {
  'flush notification queue': 'retry parked notifications',
  'reset lapsed suspensions': 'retry parked suspension resets',
  'compute body geometry facts': 'retry parked body geometry',
  // A parked mark walk (the neighbor index's walker) is counted on the retry's own row.
  'retry parked body geometry': 'retry parked body geometry',
  'erase withdrawn content': 'retry parked erasure work',
  'settle photos erasure let go of': 'retry parked erasure work',
  'prompt unreported skates': 'retry parked recurring work',
  'sweep body summaries': 'retry parked recurring work',
  'demote inactive bodies at the rollover': 'retry parked recurring work',
  'repair inbox items drift': 'retry parked recurring work',
  'repair corpus tasks drift': 'retry parked recurring work',
  'drain the bodies library queue': 'retry parked recurring work',
  // What the retry's own row counts: a known feature's member job, a person's drive-time zones.
  'retry parked recurring work': 'retry parked recurring work',
};
