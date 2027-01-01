/**
 * **Every word Machinery › People draws** (B01-8i, board 6.13) — its head, its groups, each cron's
 * sub-line and why it runs on schedule only (or its press), its stats and sections, the reads' toasts.
 * Relaxed and plain, US spelling; no decision numbers, no phase tokens, no dollars. This page is about
 * people's stored status and Clerk's sign-in lock, never the ice (D3): nothing here says or implies
 * that ice is safe. People are named only on the suspension resets; the Clerk check and the rows drift
 * are counts only.
 */

import type { PeopleDriftKey, PeopleJob } from '@skating/core';

import { plural } from '@/lib/ages';

// ── The head and the list ───────────────────────────────────────────────────────────────────────

export const TITLE = 'People';
export const kicker = (n: number) => `${plural(n, 'cron', 'crons')} · on Convex`;
export const LIST_TITLE = 'Jobs';
export const BAR_LABEL = 'Work done';
/** The head's way to the People mode. */
export const PEOPLE_LINK = 'People →';

export const GROUP_TITLE = {
  suspensions: 'Suspensions',
  inStep: 'Keeping in step',
} as const;

// ── The head's stats ────────────────────────────────────────────────────────────────────────────

export const HEAD_SUSPENDED = 'Suspended now';
export const HEAD_RESET = 'Reset · 30 UTC days';
export const HEAD_PARKED = 'Parked resets';
export const HEAD_CLERK = 'Clerk locks';
export const HEAD_DRIFTED = 'Rows drifted · 30 UTC days';

export const PEOPLE = 'people';
export const PERSON = 'person';
export const peopleUnit = (n: number, capped = false) => (n === 1 && !capped ? PERSON : PEOPLE);
export const ROWS = 'rows';
export const ROW = 'row';
export const rowsUnit = (n: number, capped = false) => (n === 1 && !capped ? ROW : ROWS);

export const nextEnds = (day: string) => `Next ends ${day}`;
export const NO_END_SET = 'No end date set';
export const NOBODY_SUSPENDED = 'Nobody is suspended';
export const RAN_ITS_COURSE = 'Each one ran its course';
export const retriedDailyAt = (clock: string | null) =>
  clock === null ? 'Retried daily' : `Retried daily at ${clock}`;
export const FOUND_BY_CHECK = 'Found by the ten-minute check';

export const IN_STEP = 'In step';
export const CHECKING = 'Checking';
export const STOPPED = 'Stopped';
export const UNFINISHED = 'Unfinished';
export const checked = (clock: string) => `Checked ${clock}`;
export const checkedTally = (clock: string, banned: number, locked: number) =>
  `Checked ${clock} · ${banned.toLocaleString('en-US')} banned, ${locked.toLocaleString('en-US')} locked`;
export const repairedSub = (clock: string, n: number) =>
  `Checked ${clock} · ${n.toLocaleString('en-US')} repaired`;
export const turnedDownAt = (clock: string) => `Turned down at ${clock} · trying again`;
export const stoppedEmailed = (clock: string) => `Stopped at ${clock} · you were emailed`;
export const STOPPED_AT_LIMIT = 'Stopped at its limit · the next run picks up';

// ── A row's sub-line ────────────────────────────────────────────────────────────────────────────

export const resetThisWeek = (n: string) => `${n} reset this week`;
export const NONE_RESET_THIS_WEEK = 'none reset this week';
export const NOTHING_PARKED = 'nothing parked';
export const parkedSub = (n: string) => `${n} parked`;
export const driftedThisWeek = (n: string) => `${n} drifted this week`;
export const NONE_DRIFTED_THIS_WEEK = 'none drifted this week';
export const repairedThisWeek = (n: string) => `${n} repaired this week`;
export const IN_STEP_SUB = 'in step';
export const updatedThisWeek = (n: string) => `${n} updated this week`;
export const NONE_UPDATED_THIS_WEEK = 'none updated this week';

// ── Each cron's bar ─────────────────────────────────────────────────────────────────────────────

export const BAR_NOUN = 'This job';
export const RETRY_LABEL = 'Retry parked now';
export const RETRY_NOUN = 'Parked work';
export const retryWhat = (clock: string | null) =>
  clock === null
    ? 'Tries the parked resets again now. Otherwise the daily retry runs on its own.'
    : `Tries the parked resets again now. Otherwise the daily retry runs at ${clock}.`;

/**
 * Why each cron runs on its own (the founder's R1: a reason beside every pill). `ownClock` is the
 * daily Clerk reads' own time, for whichever of them is asked about.
 */
export const scheduleOnlyReason = (
  ownClock: string | null,
  retryClock: string | null,
): Readonly<Record<PeopleJob, string>> => ({
  'reset lapsed suspensions': 'It runs every 15 minutes on its own.',
  'retry parked suspension resets':
    retryClock === null
      ? 'It runs once a day on its own, and only when something is parked.'
      : `It runs at ${retryClock} each day on its own.`,
  'repair people rows drift': 'It runs every ten minutes on its own.',
  'reconcile clerk ban locks': `It checks everyone against Clerk once a day${
    ownClock === null ? '' : `, at ${ownClock}`
  }. A status change syncs to Clerk on its own.`,
  'refresh sign-in methods': `It reads everyone’s ways to sign in from Clerk once a day${
    ownClock === null ? '' : `, at ${ownClock}`
  }. Most changes arrive from Clerk as they happen.`,
});

// ── The detail's stats ──────────────────────────────────────────────────────────────────────────

export const STAT_NEXT_TO_LAPSE = 'Next to lapse';
export const nextToLapseSub = (clock: string, suspended: string) =>
  `${clock} · ${suspended} suspended now`;
export const NONE = 'None';
export const STAT_PARKED = 'Parked';
export const outOfTriesSince = (day: string) => `Out of tries since ${day}`;
export const STAT_STALE = 'Rows older than a day';
export const ALL_REFRESHED = 'All refreshed within the day';
export const CATCHING_UP = 'The check catches up ten at a time';
export const STAT_DRIFT_FAILING = 'Refreshes failing';
export const TRIED_AGAIN_LATER = 'Each is tried again later';
export const STAT_CLERK_READS = 'Requests to Clerk';
export const THIS_RUN = 'this run';
export const inSteps = (n: number) =>
  n === 1 ? 'In 1 step' : `In ${n.toLocaleString('en-US')} steps`;

// ── The runs table ──────────────────────────────────────────────────────────────────────────────

export const COUNT_LABEL: Readonly<Record<string, string>> = {
  reset: 'Reset',
  failed: 'Failed',
  parked: 'Parked',
  skipped: 'Skipped',
  tried: 'Tried',
  checked: 'Checked',
  drifted: 'Drifted',
  steps: 'Steps',
  repaired: 'Repaired',
  updated: 'Updated',
  clerkReads: 'Requests to Clerk',
};

// ── Reset this week ─────────────────────────────────────────────────────────────────────────────

export const RESET_THIS_WEEK = 'Reset this week';
export const USER = 'User';
export const SUSPENDED_UNTIL = 'Suspended until';
export const RESET_AT = 'Reset';
export const OPEN_IN_PEOPLE = 'Open in People →';
export const RESET_ASSIST =
  'The history row reads “The suspension ran its course”, with no one named as having lifted it.';
export const NOBODY_RESET = 'Nobody’s suspension ran its course this week.';
export const SOMEONE = 'Someone';
export const UNKNOWN_END = 'Not known';
export const moreThanListed = (n: number) => `The ${n.toLocaleString('en-US')} newest are listed.`;
/** The week held more person history than one read looks at: what's listed is from its newest. */
export const NEWEST_HISTORY_READ =
  'Only the newest of this week’s history was read, so there may be more.';
export const NONE_IN_NEWEST =
  'Nobody’s suspension ran its course in the newest of this week’s history.';

// ── Parked ──────────────────────────────────────────────────────────────────────────────────────

export const PARKED = 'Parked';
export const until = (when: string) => `Until ${when}`;
export const PARKED_NOTE_TAIL =
  'a suspension that has run its course ends the moment it’s read. What’s stuck is the stored status, so the People lists still show';
export const AS_SUSPENDED = 'as suspended.';
export const THEY = 'They';
export const THEM = 'them';
export const CAN_ALREADY = 'can already use the app:';
export const parkedTitle = (when: string) => `Parked · ${when}`;
export const triesSpent = (tries: string) => `${tries} tries spent`;
export const resetOf = (cls: string, id: string) => `${cls} · reset ${id}`;
export const PARKED_ASSIST =
  'Nothing is half-done: a reset that fails leaves the person exactly as they were.';
export const PARKED_STEPS = [
  { key: 'find', tone: 'done', title: '1 · Find · done', sub: 'The suspension past its end' },
  { key: 'reset', tone: 'fail', title: '2 · Reset · failed', sub: 'Rolled back whole' },
  { key: 'history', tone: 'skip', title: '3 · History row · not reached', sub: 'Left as it was' },
] as const;
export const PARKED_FAILED = 'The parked resets didn’t load.';

// ── The Clerk check ─────────────────────────────────────────────────────────────────────────────

export const WHAT_IT_FOUND = 'What it found';
export const BANNED_HERE = 'Banned here, checked in Clerk';
export const LOCKED_THERE = 'Locked in Clerk, checked here';
export const TALLY_LABEL: Readonly<Record<string, string>> = {
  convexChecked: 'Checked',
  lockAsked: 'Lock asked for',
  notInClerk: 'Not in Clerk, left alone',
  seedSkipped: 'Dev seed people, skipped',
  clerkChecked: 'Checked',
  unlockAsked: 'Unlock asked for',
  noProfile: 'No profile, left alone',
  beingDeleted: 'Being deleted, left alone',
};
export const BANNED_KEYS = ['convexChecked', 'lockAsked', 'notInClerk', 'seedSkipped'] as const;
export const LOCKED_KEYS = ['clerkChecked', 'unlockAsked', 'noProfile', 'beingDeleted'] as const;
export const overCap = (n: number) => `Over the run’s repair limit: ${n.toLocaleString('en-US')}.`;

/** Why a Clerk read failed, as the reconcile keeps it, in plain words. */
export const CLERK_CAUSE: Readonly<Record<string, string>> = {
  TooManyRequests: 'Clerk said too many requests',
  ClerkDown: 'Clerk was having trouble',
  Refused: 'Clerk turned the request down',
  NoAnswer: 'Clerk didn’t answer',
  BadAnswer: 'Clerk’s answer couldn’t be read',
  Unfinished: 'The run stopped before it finished',
  Capped: 'It reached its read limit',
  OverRepairCap: 'It reached its repair limit',
};
export const causeLine = (cause: string) =>
  Object.hasOwn(CLERK_CAUSE, cause) ? (CLERK_CAUSE[cause] as string) : cause;

export const turnedDownTitle = (when: string) => `Turned down · ${when}`;
export const tryingAgainAt = (clock: string) => `Trying again at ${clock}`;
export const TRYING_AGAIN = 'Trying again';
export const SAME_PLACE = 'It picks up from the same place';
export const HALF_READ =
  'Nothing was repaired from a half-read: the run picks up where the read failed.';
export const stoppedTitle = (when: string) => `Stopped · ${when}`;
export const YOU_WERE_EMAILED = 'You were emailed';
/** *Tried again after 30 s, 5 min and 30 min*, from the ladder's waits. */
export const triedAgainAfter = (waits: readonly string[]) =>
  waits.length <= 1
    ? `Tried again after ${waits[0] ?? ''}`.trim()
    : `Tried again after ${waits.slice(0, -1).join(', ')} and ${waits.at(-1)}`;
export const STARTS_OVER = 'Nothing was repaired from a half-read. Tomorrow’s run starts over.';
export const limitTitle = (when: string) => `Stopped at its limit · ${when}`;
/** A row from before the check said where it stopped: unfinished, and nothing more is known. */
export const unfinishedTitle = (when: string) => `Unfinished · ${when}`;
export const UNTIL_A_RUN_FINISHES = 'Until a run finishes';
export const LIMIT_ASIDE = 'The next run picks up';
export const LIMIT_NOTE =
  'A run that stops before it has checked everyone is unfinished work until a run finishes.';

/** The retry ladder's steps (the Clerk sync's 30 s, 5 min, 30 min, then the operator's mail). */
export const waitWords = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`;
export const ladderAfter = (ms: number) => `After ${waitWords(ms)}`;
export const THEN_EMAILED = 'Then you’re emailed';
export const TURNED_DOWN = 'turned down';
export const WAITING = 'waiting';
export const triesAt = (clock: string) => `Tries at ${clock}`;
export const NOT_REACHED = 'Not reached';

// ── The rows drift ──────────────────────────────────────────────────────────────────────────────

export const WHAT_HAD_DRIFTED = 'What had drifted';
export const LAST_30_UTC_DAYS = 'Last 30 UTC days';
export const BEHIND_ITS_PROFILE = 'What was behind its profile';
export const ROWS_HEAD = 'Rows';
export const DRIFT_KIND: Readonly<Record<PeopleDriftKey, string>> = {
  statusDrift: 'Status',
  roleDrift: 'Role',
  restrictionsDrift: 'Restrictions',
  profileDrift: 'Name or photo',
  otherDrift: 'Something else',
};
export const DRIFT_ASSIST =
  'A drifted row means a profile write skipped its refresh. The row is fixed; the write that skipped is worth a look.';

// ── The reads ───────────────────────────────────────────────────────────────────────────────────

export const FACTS_FAILED = 'The People counts didn’t load.';
export const RESETS_FAILED = 'The resets this week didn’t load.';
