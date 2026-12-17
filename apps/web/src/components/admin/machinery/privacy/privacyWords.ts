/**
 * **Every word Machinery › Privacy draws** (B01-8i, board 6.11) — its head, its groups, each cron's
 * sub-line and why it runs on schedule only, its stats, *By kind*, *What stays*, the error lockups,
 * the settlement's four steps, *Owed*, the consent record's note, the press, the reads' toasts.
 * Counts, kinds and short ids only: **no person is named on this page** (the founder's ruling), and
 * an uploader is a short id. Relaxed and plain, US spelling; no decision numbers, no phase tokens, no
 * dollars. This page is about stored rows, never the ice (D3).
 */

import type { PrivacyJob } from '@skating/core';

import { plural } from '@/lib/ages';

// ── The head and the list ───────────────────────────────────────────────────────────────────────

export const TITLE = 'Privacy';
export const kicker = (n: number) => `${plural(n, 'cron', 'crons')} · on Convex`;
/** What the rows' bars count: what each cron erased, deleted or freed. */
export const BAR_LABEL = 'Handled';
/** *Retention →*, the band's way to the family next door. */
export const RETENTION_LINK = 'Retention →';

export const GROUP_TITLE = {
  takesBack: 'Takes back what people withdrew',
  consentRecord: 'The consent record',
} as const;

// ── The head's numbers ──────────────────────────────────────────────────────────────────────────

export const HEAD_WAITING = 'Waiting out 30 days';
export const HEAD_HELD = 'Held back';
/** What keeps a held item from its erasure. */
export const HELD_WHY = 'A decision or a flag keeps them';
export const NOTHING_HELD = 'Nothing held back';
/** Held back before its count can be trusted: the one-time fill of what came before hasn't finished. */
export const NOT_COUNTED_YET = 'Not counted yet';
export const HEAD_ERASED = 'Erased · 30 UTC days';
export const HEAD_SETTLED = 'Photos settled · 30 UTC days';
export const HEAD_CONSENT = 'Consent records';
export const ITEMS = 'items';
export const ITEM = 'item';
export const itemsUnit = (n: number, capped = false) => (n === 1 && !capped ? ITEM : ITEMS);
export const DELETED = 'deleted';
export const firstDue = (day: string) => `First due ${day}`;
export const NOTHING_WAITING = 'Nothing waiting';
/** The erased total's breakdown: its two biggest kinds, then the rest (*26 comments · 11 reports · 4 more*). */
export const moreKinds = (n: string) => `${n} more`;
export const NOTHING_ERASED = 'Nothing erased';
/** A total over a window with a day the rollup hasn't counted. */
export const DAYS_NOT_COUNTED = 'A day not counted yet';
/** Photos it let be: still on a Report, a hazard or an access point, or held by moderation. */
export const kept = (n: string) => `${n} kept · still in use or held`;
export const NONE_KEPT = 'None kept';
export const NOTHING_DUE = 'Nothing due';
export const due = (n: string) => `${n} due`;
export const firstPurgeIn = (year: number) => `First purge in ${year}`;
export const PURGE_NEXT_MORNING = 'The next morning run deletes them';
export const NONE_CUT_YET = 'No account finalized yet';

// ── A row's sub-line ────────────────────────────────────────────────────────────────────────────

export const erasedThisWeek = (n: string) => `${n} erased this week`;
export const deletedThisWeek = (n: string, one: boolean) =>
  `${n} ${one ? 'photo' : 'photos'} deleted this week`;
export const thisWeek = (n: string) => `${n} this week`;
export const NONE_THIS_WEEK = 'none this week';
export const NOTHING_PARKED = 'nothing parked';
export const parked = (n: string) => `${n} parked`;
export const triedFreed = (tried: string, freed: string) =>
  `tried ${tried} this week, freed ${freed}`;
export const nothingDueUntil = (year: number) => `nothing due until ${year}`;
export const NOTHING_DUE_ROW = 'nothing due';
export const dueRow = (n: string) => `${n} due`;

// ── Why each cron runs on schedule only ─────────────────────────────────────────────────────────

/** The daily retry is always Health's press (off, with Health's reason, while nothing is parked). */
export type ScheduleOnlyJob = Exclude<PrivacyJob, 'retry parked erasure work'>;

export const SCHEDULE_ONLY_REASON: Readonly<Record<ScheduleOnlyJob, string>> = {
  'erase withdrawn content':
    'Every erasure is for good, and it only takes what’s past its 30 days. The next run is never more than an hour away.',
  'settle photos erasure let go of':
    'A deleted photo is gone for good, and it only takes photos nothing uses any more. It runs again within the hour.',
  'prune terms readings':
    'It deletes terms readings nobody finished, for good. It runs every morning, so nothing waits more than a day.',
  'purge due consent records': 'Each record is deleted for good, and none is due for years.',
};

// ── The press ───────────────────────────────────────────────────────────────────────────────────

export const RETRY_LABEL = 'Retry parked now';
export const RETRY_NOUN = 'Parked work';
export const retryWhat = (clock: string | null) =>
  clock === null
    ? 'Tries the parked items and photo settlements again now. Otherwise the daily retry runs every morning.'
    : `Tries the parked items and photo settlements again now. Otherwise the daily retry runs at ${clock}.`;

// ── The runs table's columns, and the totals' units ────────────────────────────────────────────

export const COUNT_LABEL: Readonly<Record<string, string>> = {
  erased: 'Erased',
  held: 'Held',
  failed: 'Failed',
  parked: 'Parked',
  steps: 'Steps',
  deleted: 'Deleted',
  kept: 'Kept',
  tried: 'Tried',
  freed: 'Freed',
  skipped: 'Skipped',
};

// ── The detail's stats ──────────────────────────────────────────────────────────────────────────

export const STAT_DUE_NOW = 'Due now';
export const NOTHING_PAST_30 = 'Nothing past its 30 days';
export const NEXT_HOURLY_RUN = 'The next hourly run takes them';
export const STAT_PARKED = 'Parked';
export const outOfTriesSince = (day: string) => `Out of tries since ${day}`;
export const STAT_OWED = 'Owed';
export const uploadersUnit = (n: number, capped = false) =>
  n === 1 && !capped ? 'uploader' : 'uploaders';
export const owedSub = (moving: string, parked: string, since: string | null) =>
  since === null
    ? `${moving} moving · ${parked} parked`
    : `${moving} moving · ${parked} parked since ${since}`;
export const NOBODY_OWED = 'Nothing owed';
export const PARKED_WHAT = 'Erasures and photo settlements';
export const STAT_DUE = 'Due';
export const readingsUnit = (n: number, capped = false) =>
  n === 1 && !capped ? 'reading' : 'readings';
export const READINGS_SUB = 'Opened over 30 days ago, never finished';
export const STAT_FIRST_DUE = 'First due';
export const SIX_YEARS_AFTER = 'Six years after the first account was finalized';
export const NO_RECORD_WAITING = 'No record is waiting out its six years';
export const recordsUnit = (n: number, capped = false) =>
  n === 1 && !capped ? 'record' : 'records';

// ── By kind ─────────────────────────────────────────────────────────────────────────────────────

export const BY_KIND = 'By kind';
export const KIND = 'Kind';
export const WAITING = 'Waiting';
export const DUE_NOW = 'Due now';
export const HELD = 'Held';
export const NEXT_DUE = 'Next due';

/** Each erasable kind, plural (*By kind*'s rows) and one (a parked item). */
export const KIND_WORDS: Readonly<Record<string, { many: string; one: string }>> = {
  report: { many: 'Reports', one: 'Report' },
  post: { many: 'Posts', one: 'Post' },
  comment: { many: 'Comments', one: 'Comment' },
  hazard: { many: 'Hazards', one: 'Hazard' },
  contentFlag: { many: 'Flags', one: 'Flag' },
  waterBodyRequest: { many: 'Requests', one: 'Request' },
  accessAlert: { many: 'Access alerts', one: 'Access alert' },
};

// ── What stays ──────────────────────────────────────────────────────────────────────────────────

export const WHAT_STAYS = 'What stays';
export const STAYS_ROWS: readonly { title: string; body: string }[] = [
  {
    title: 'Other people’s words',
    body: 'Comments, votes and flags that other people made stay where they are.',
  },
  {
    title: 'Hazards in an erased Report',
    body: 'Stay as they are. Only the link to the Report goes, since other skaters may have confirmed them.',
  },
  {
    title: 'The history row',
    body: 'Says only that the item is gone, and when. No content and no name.',
  },
];

// ── The error lockups ───────────────────────────────────────────────────────────────────────────

export const parkedTitle = (when: string) => `Parked · ${when}`;
export const triesSpent = (n: number, of: number) => `${n} / ${of} tries spent`;
export const NOTHING_HALF_DONE =
  'Nothing is half-done: an item that fails is left exactly as it was.';
/** A parked item's three steps: the erase and its history row are one write, so it never half-lands. */
export const ERASE_STEPS: readonly {
  state: 'done' | 'failed' | 'skipped';
  title: string;
  sub: string;
}[] = [
  { state: 'done', title: '1 · Find · done', sub: 'Past its 30 days' },
  { state: 'failed', title: '2 · Erase · failed', sub: 'Rolled back whole' },
  { state: 'skipped', title: '3 · History row · not reached', sub: 'Left as it was' },
];
export const failedTitle = (when: string) => `Failed · ${when}`;
export const inARow = (n: number) => (n <= 1 ? 'Once' : `${n} in a row`);
export const FAILED_NOTE: Partial<Record<PrivacyJob, string>> = {
  'erase withdrawn content':
    'Each failed item is left exactly as it was, and its tries are counted.',
  'settle photos erasure let go of':
    'A failed settlement is left where it was, and its tries are counted.',
  'retry parked erasure work': 'Nothing it tried is changed by a failed run.',
  'purge due consent records': 'A record is deleted only after it checks out again.',
};

// ── Parked ──────────────────────────────────────────────────────────────────────────────────────

export const ITEM_HEAD = 'Item';
export const UPLOADER_HEAD = 'Uploader';
export const PHOTO_SETTLEMENT = 'Photo settlement';
/** Where a settlement parked (*At reading their hazards*). */
export const atStep = (step: string) => `At ${step}`;
/** A parked piece the daily retry has re-stamped: when it first parked is no longer kept. */
export const EARLIER = 'Earlier';

// ── The settlement ──────────────────────────────────────────────────────────────────────────────

export const FLOW = 'The four steps of one settlement';
export const uploader = (id: string) => `Uploader ${id}`;
/**
 * The queue's four phases, in order: the step's title and its words in *Owed* (lowercased in a line).
 * Photos are deleted at the end of the hazards read; the last step only deletes the debts it paid.
 */
export const PHASES = ['take', 'reports', 'hazards', 'clear'] as const;
export type Phase = (typeof PHASES)[number];
export const PHASE_TITLE: Readonly<Record<Phase, string>> = {
  take: 'Take the debts',
  reports: 'Read their Reports',
  hazards: 'Read their hazards, delete the unused',
  clear: 'Clear the paid debts',
};
export const PHASE_DOING: Readonly<Record<Phase, string>> = {
  take: 'Taking the debts',
  reports: 'Reading their Reports',
  hazards: 'Reading their hazards',
  clear: 'Clearing the paid debts',
};
export const parkedAtStep = (doing: string) => `Parked at ${doing.toLowerCase()}`;
export const DONE = 'Done';
export const photosOwed = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'photo' : 'photos'} owed`;
export const doneWith = (what: string) => `Done · ${what}`;
export const NOW = 'Now';
export const NEXT = 'Next';
export const THEN = 'Then';
export const LAST = 'Last';
export const FLOW_NOTE =
  'A photo goes only once nothing they still have up uses it. Until then it stays where it is. A settlement also starts at the end of each erasure run.';

export const OWED = 'Owed';
export const STEP = 'Step';
export const PHOTOS_OWED = 'Photos owed';
export const TRIES = 'Tries';
export const SINCE = 'Since';

// ── The consent record ──────────────────────────────────────────────────────────────────────────

export const CONSENT_NOTE =
  'When an account is finalized, its consent records are cut from the person and kept six years. Then this job deletes them. It checks every record again before it goes, and stops for a person if a whole page doesn’t check out.';
export const CANNOT_BE_UNDONE = 'Cannot be undone';

// ── The reads' toasts (D268: never inline) ─────────────────────────────────────────────────────

export const HEAD_FAILED = 'The erasure’s queue didn’t load.';
export const SETTLEMENTS_FAILED = 'The photo settlements didn’t load.';
export const PARKED_FAILED = 'The parked items didn’t load.';
