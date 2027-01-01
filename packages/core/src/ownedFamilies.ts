/**
 * **Machinery's four last cron families** (B01-8i, Ma86–Ma89): Privacy, Lists, People and Geometry —
 * their crons in the boards' groups (6.11–6.14) and what each cron reports.
 *
 * The server's reports, its day counter (`lib/cronDayCounts`), the day rollup and the pages read
 * these, so neither side can disagree on a count's name or a cron's group. The Convex package's tests
 * hold every job here to the registry (`cronJobs.ts`) and to `HEALTH_FAMILY_OF`.
 *
 * **Worked means changed something** (D376): `changed` lists the counts that mean a tick changed a
 * row — an item erased, a body refreshed, a drifted row fixed, and also an attempt counted on a piece
 * of work that failed (its tries are a write, and the page draws *1 failed · tries again* as a run).
 * A drift check that only looked is quiet.
 */

import type { CronCountSpec, FamilyCronGroup } from './cronFamilyPage';

// ── Privacy (6.11): a person's withdrawal and consent ──────────────────────────────────────────

export const PRIVACY_JOBS = [
  'erase withdrawn content',
  'settle photos erasure let go of',
  'retry parked erasure work',
  'prune terms readings',
  'purge due consent records',
] as const;
export type PrivacyJob = (typeof PRIVACY_JOBS)[number];

export const PRIVACY_GROUPS: readonly FamilyCronGroup<PrivacyJob>[] = [
  {
    id: 'takesBack',
    jobs: [
      'erase withdrawn content',
      'settle photos erasure let go of',
      'retry parked erasure work',
    ],
  },
  { id: 'consentRecord', jobs: ['prune terms readings', 'purge due consent records'] },
];

/** The erasure's seven kinds, as its report counts them (`erased<Kind>`). */
export const ERASED_KIND_KEYS = [
  'erasedReport',
  'erasedPost',
  'erasedComment',
  'erasedHazard',
  'erasedFlag',
  'erasedRequest',
  'erasedAccessAlert',
] as const;

/**
 * What each Privacy cron reports (`erasure.ts`, `consent.ts`). Each of the five continues itself while
 * work is left, and each continuation adds to its tick's run (`passes`, one a continuation). *Held*
 * is a change: an item a hold was found on at the moment of erasure has its clock cleared or moved.
 * *Kept* (a photo still in use, or held by a decision) and *skipped* (a consent record that didn't
 * check out) change nothing.
 */
export const PRIVACY_COUNTS: Readonly<Record<PrivacyJob, CronCountSpec>> = {
  'erase withdrawn content': {
    keys: ['erased', 'held', 'failed', 'parked', ...ERASED_KIND_KEYS, 'passes'],
    changed: ['erased', 'held', 'failed', 'parked'],
  },
  'settle photos erasure let go of': {
    keys: ['steps', 'deleted', 'kept', 'failed', 'parked', 'passes'],
    changed: ['steps', 'deleted', 'failed', 'parked'],
  },
  'retry parked erasure work': {
    keys: ['tried', 'freed', 'passes'],
    changed: ['tried', 'freed'],
  },
  'prune terms readings': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'purge due consent records': { keys: ['deleted', 'skipped', 'passes'], changed: ['deleted'] },
};

// ── Lists (6.12): the console's stored lists and their drift repairs ──────────────────────────

export const LISTS_JOBS = [
  'drain the bodies library queue',
  'turn the bodies library season',
  'repair bodies library drift',
  'repair inbox items drift',
  'repair corpus tasks drift',
] as const;
export type ListsJob = (typeof LISTS_JOBS)[number];

export const LISTS_GROUPS: readonly FamilyCronGroup<ListsJob>[] = [
  {
    id: 'library',
    jobs: [
      'drain the bodies library queue',
      'turn the bodies library season',
      'repair bodies library drift',
    ],
  },
  { id: 'inbox', jobs: ['repair inbox items drift'] },
  { id: 'corpusTasks', jobs: ['repair corpus tasks drift'] },
];

/**
 * The Corpus tasks drift's kinds, as its report counts them — the repair's own kinds
 * (`lib/corpusTaskRepair.ts`'s `CorpusDriftKind`) under report keys: bodies found, except
 * `laneCounts`, which counts lanes. In the order the Lists page's *What was out of step* draws them.
 */
export const CORPUS_DRIFT_KEYS = [
  'orphanTask',
  'missingTask',
  'staleTask',
  'passDrift',
  'laneCounts',
] as const;
export type CorpusDriftKey = (typeof CORPUS_DRIFT_KEYS)[number];

/**
 * What each Lists cron reports. The founder's rulings: a drift repair's tick is a run only when it
 * changed a row (`fixed`) or an item failed — a lap that reads and finds everything current is quiet;
 * a retried backfill failure counts when it went through (`freed`), never for the try. `waiting`
 * (the drain) is the queue left after the tick, a level rather than work: the runs table shows it,
 * no total sums it.
 */
export const LISTS_COUNTS: Readonly<Record<ListsJob, CronCountSpec>> = {
  'drain the bodies library queue': {
    keys: ['refreshed', 'failed', 'parked', 'waiting'],
    changed: ['refreshed', 'failed', 'parked'],
  },
  'turn the bodies library season': {
    keys: ['refreshed', 'failed', 'closed'],
    changed: ['refreshed', 'failed', 'closed'],
  },
  'repair bodies library drift': {
    keys: ['checked', 'fixed', 'skipped', 'failed'],
    changed: ['fixed', 'failed'],
  },
  'repair inbox items drift': {
    keys: ['checked', 'decidedChecked', 'fixed', 'failed', 'retried', 'freed'],
    changed: ['fixed', 'failed', 'freed'],
  },
  'repair corpus tasks drift': {
    keys: ['checked', 'lapped', 'fixed', ...CORPUS_DRIFT_KEYS, 'failed', 'retried', 'freed'],
    changed: ['fixed', 'failed', 'freed'],
  },
};

// ── People (6.13): Machinery's account jobs ────────────────────────────────────────────────────

export const PEOPLE_JOBS = [
  'reset lapsed suspensions',
  'retry parked suspension resets',
  'repair people rows drift',
  'reconcile clerk ban locks',
  'refresh sign-in methods',
] as const;
export type PeopleJob = (typeof PEOPLE_JOBS)[number];

export const PEOPLE_GROUPS: readonly FamilyCronGroup<PeopleJob>[] = [
  { id: 'suspensions', jobs: ['reset lapsed suspensions', 'retry parked suspension resets'] },
  {
    id: 'inStep',
    jobs: ['repair people rows drift', 'reconcile clerk ban locks', 'refresh sign-in methods'],
  },
];

/**
 * **What a drifted People row was behind its profile on**, as the drift repair counts it (one row can
 * count under several): its status (status, its terms, its deletion window, the account gone), its
 * role (role, grants, tenure), its restrictions, its name or photo (name, handle, photo), or anything
 * else the row copies (trust points, the account's start). A row carries no last-seen time, so the
 * board's *Last seen* has nothing to count and is not here.
 */
export const PEOPLE_DRIFT_KEYS = [
  'statusDrift',
  'roleDrift',
  'restrictionsDrift',
  'profileDrift',
  'otherDrift',
] as const;
export type PeopleDriftKey = (typeof PEOPLE_DRIFT_KEYS)[number];

/**
 * **The Clerk sync's retry ladder** (`clerkAdmin.retryOrPage`, every Clerk caller's): a failed read is
 * tried again after each of these, then the operator is emailed. The reconcile's test holds the two
 * together; the People page draws the ladder from here.
 */
export const PEOPLE_CLERK_RETRY_MS = [30_000, 5 * 60_000, 30 * 60_000] as const;

/**
 * Why a Clerk read failed, as the reconcile keeps it on its unfinished row (never Clerk's words): too
 * many requests (429), Clerk erroring (5xx), Clerk refusing (another 4xx), no answer (a network error
 * or a timeout), or an answer it could not read.
 */
export const PEOPLE_CLERK_CAUSES = [
  'TooManyRequests',
  'ClerkDown',
  'Refused',
  'NoAnswer',
  'BadAnswer',
] as const;
export type PeopleClerkCause = (typeof PEOPLE_CLERK_CAUSES)[number];

/** The Clerk reconcile's tally (`clerkReconcile`'s `Tally`), as its run counts it. */
export const PEOPLE_CLERK_TALLY_KEYS = [
  'convexChecked',
  'lockAsked',
  'notInClerk',
  'seedSkipped',
  'clerkChecked',
  'unlockAsked',
  'noProfile',
  'beingDeleted',
  'overCap',
  'clerkReads',
] as const;

/**
 * **What each People cron reports** (the founder's ruling on the README's question 1: a run is a tick
 * that changed something):
 *
 * - the sweep: reset, failed, parked (each a change to a person's record or its attempt state), and
 *   skipped (an account it refused: leaving, deleted — never a change);
 * - the daily retry: tried (every parked reset it read), reset, failed, skipped — a change when one
 *   reset or failed again;
 * - the drift repair: checked, drifted, failed, and what each drifted row was behind on;
 * - the Clerk reconcile: the run's every step (`steps`, the tick's and each continuation's, added to
 *   the tick's run), `repaired` (locks and unlocks asked for) and its tally. A check that read Clerk is
 *   a run whether or not it repaired anything (the founder, 2026-12-12), so the page's head always has
 *   the last check's tally; one that never reached Clerk (no key) is quiet;
 * - the sign-in methods' refresh (D648): accounts read (`checked`), profiles whose methods had moved
 *   (`updated`, its only change), Clerk users with no profile, accounts being deleted, and requests.
 */
export const PEOPLE_COUNTS: Readonly<Record<PeopleJob, CronCountSpec>> = {
  'reset lapsed suspensions': {
    keys: ['reset', 'failed', 'parked', 'skipped'],
    changed: ['reset', 'failed', 'parked'],
  },
  'retry parked suspension resets': {
    keys: ['tried', 'reset', 'failed', 'skipped'],
    changed: ['reset', 'failed'],
  },
  'repair people rows drift': {
    keys: ['checked', 'drifted', 'failed', ...PEOPLE_DRIFT_KEYS],
    changed: ['drifted', 'failed'],
  },
  'reconcile clerk ban locks': {
    keys: ['steps', 'repaired', ...PEOPLE_CLERK_TALLY_KEYS],
    changed: ['repaired', 'clerkReads'],
  },
  'refresh sign-in methods': {
    keys: ['checked', 'updated', 'noProfile', 'beingDeleted', 'clerkReads'],
    changed: ['updated'],
  },
};

// ── Geometry (6.14): bodies' touching neighbors and places ────────────────────────────────────

export const GEOMETRY_JOBS = [
  'compute body geometry facts',
  'retry parked body geometry',
  'repair body geometry drift',
  'find bodies missing geometry',
] as const;
export type GeometryJob = (typeof GEOMETRY_JOBS)[number];

/** One section, untitled (board 6.14 draws no divider). */
export const GEOMETRY_GROUPS: readonly FamilyCronGroup<GeometryJob>[] = [
  { id: 'geometry', jobs: [...GEOMETRY_JOBS] },
];

/**
 * Why a body's facts were behind, as the drift check counts it (the founder's call on 6.14's question
 * 1: each reason counted in the run's report): its outline's stamp moved, a neighbor's outline it
 * holds a copy of moved, the places layer is newer, it was computed by an older rule, or the body is
 * gone or merged. One reason a row, the first the check finds, in that order of precedence: `gone`,
 * `outline`, `places`, `rule`, `neighbor`.
 */
export const GEOMETRY_DRIFT_KEYS = ['outline', 'neighbor', 'places', 'rule', 'gone'] as const;
export type GeometryDriftKey = (typeof GEOMETRY_DRIFT_KEYS)[number];

/**
 * What each geometry cron counts (`bodyGeo.ts` reports them):
 *
 * - **compute** — bodies `computed`, bodies `failed`, and of those the ones this run `parked` (their
 *   third failure in a row; `parked` ⊆ `failed`, so it is never a change of its own);
 * - **the retry** — parked bodies `tried`, the ones it `freed` (computed: back to ok), and the ones
 *   that `failed` again (still parked); `tried = freed + failed`;
 * - **drift** — rows `checked`, rows found `behind` (marked for a recompute), checks that `failed`
 *   (recorded, and the body marked anyway), and `behind` split by reason
 *   ({@link GEOMETRY_DRIFT_KEYS}: the reasons sum to `behind`);
 * - **the weekly walk** — library rows `checked`, bodies `missing` a facts row (marked), probes that
 *   `failed`, and the `passes` that followed its first page.
 */
export const GEOMETRY_COUNTS: Readonly<Record<GeometryJob, CronCountSpec>> = {
  'compute body geometry facts': {
    keys: ['computed', 'failed', 'parked'],
    changed: ['computed', 'failed'],
  },
  'retry parked body geometry': {
    keys: ['tried', 'freed', 'failed'],
    changed: ['tried'],
  },
  'repair body geometry drift': {
    keys: ['checked', 'behind', 'failed', ...GEOMETRY_DRIFT_KEYS],
    changed: ['behind', 'failed'],
  },
  'find bodies missing geometry': {
    keys: ['checked', 'missing', 'failed', 'passes'],
    changed: ['missing', 'failed'],
  },
};

// ── The four, as the day counter keeps them ───────────────────────────────────────────────────

/**
 * **The families whose crons the day counter keeps** (`cronDayCounts`, one row a UTC day and cron):
 * their drains and drift repairs tick every one to five minutes, past what the rollup's run-row read
 * can sum in a day, so every run's counts are added as it is recorded instead.
 */
export const DAY_COUNTED_FAMILIES = ['privacy', 'lists', 'people', 'geometry'] as const;

/** Every day-counted cron's spec, by registry name. */
export const DAY_COUNTED_SPECS: Readonly<Record<string, CronCountSpec>> = {
  ...PRIVACY_COUNTS,
  ...LISTS_COUNTS,
  ...PEOPLE_COUNTS,
  ...GEOMETRY_COUNTS,
};
