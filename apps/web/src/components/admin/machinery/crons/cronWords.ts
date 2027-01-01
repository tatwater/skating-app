/**
 * **Every word the cron pieces draw** — the card, the strip and the runs drawer — kept here so the
 * founder reads them in one place and Weather and Health reuse them as they are. Relaxed and plain;
 * no decision numbers, no phase tokens. Machine time only, never money.
 *
 * Safety (D3): these words are about the machinery — whether a job ran, and what it did — never
 * about the ice.
 */

import { utcWeekdayDayMonth } from '../../shell/timeWords';
import { humanize } from '../runs/runFormat';
import { HEALTH_WORD_TITLE, type RetryHelps } from '../words/machineryWords';
import { tookWords } from './cronFormat';
import type { CronCauseName, CronWorkGroup } from './cronViews';

/**
 * A cron's state, as the card and the drawer's tabs set it (in caps where it stands alone): the one
 * table every Machinery page reads (`HEALTH_WORD_TITLE`).
 */
export const CRON_STATE_WORDS = HEALTH_WORD_TITLE;

/**
 * **What a state means, in a few words** — the part of a card's or a row's sub-line that says why it
 * reads as it does. Lower case: they follow the schedule (*Every 3 minutes · failed once · it’ll
 * try again on its own*). Amber says the job will try again by itself; red says a person has to step
 * in. Machinery only, never the ice (D3).
 */
export const HEALTH_LINES = {
  /** A first or second failure in a row (*retrying*): the job tries again by itself. */
  retrying: (streak: number, cutOff: boolean) =>
    `${cutOff ? (streak <= 1 ? 'cut off once' : `failed ${times(streak)} in a row, the last cut off`) : `failed ${streak <= 1 ? 'once' : `${times(streak)} in a row`}`} · it’ll try again on its own`,
  /** Failing pieces still in their walk, none parked (*retrying*). */
  failingWork: (n: string) => `${n} still failing · it’ll try them again on its own`,
  /** Three failures or more in a row (*failed*, *cut off*): a person has to step in. */
  failed: (streak: number, cutOff: boolean) =>
    `failed ${times(streak)} in a row${cutOff ? ', the last cut off' : ''} · needs a person`,
  /** Parked work (*parked*): its tries are spent. */
  parked: (n: string) => `${n} parked · out of tries, needs a person`,
  /** Quiet far past its schedule (*stalled*). */
  stalled: (when: string) => `no tick since ${when} · needs a person`,
  /** Back to working within the day (*retried*). */
  retried: (when: string) => `failed at ${when}, fine since`,
  /** An outside service turned the last run down (*retried*). */
  turnedDown: (when: string) => `turned down at ${when} · it’ll try again next run`,
  /**
   * A cron with no tick since recording began for it, past its first due time (*late*, then
   * *stalled*: Ma157). No time: a row's formatter may say a clock alone, and a day-old stamp read as
   * today's time would mislead.
   */
  neverRan: (stalled: boolean) =>
    `hasn’t run since recording began${stalled ? ' · needs a person' : ''}`,
  /**
   * A production-only job on a deployment that doesn't write shared data (B07 §2.3, *not run here*):
   * it runs on the one that does, so nothing here is late or wrong.
   */
  notRunHere: 'runs only on the deployment that writes shared data, and this one doesn’t',
} as const;

/** "twice", "3 times". */
function times(n: number): string {
  return n === 2 ? 'twice' : `${n.toLocaleString('en-US')} times`;
}

/** A work count as a line says it: "3", or "20+" once the read stopped counting. */
export const workCount = (n: number, capped = false) =>
  `${n.toLocaleString('en-US')}${capped ? '+' : ''}`;

/** A run's outcome, as its row writes it when the run carries no words of its own. */
export const RUN_OUTCOME_WORDS = {
  ok: 'Did its work',
  capped: 'Stopped at its limit · the next run picks up',
  refused: 'Turned down · tries again next time',
  failed: 'Failed',
  killed: 'Cut off before it finished',
} as const;

/** A tick's kind, as the legend, the hover plate and a screen reader name it. */
export const TICK_WORDS = {
  quiet: 'Nothing to do',
  worked: 'Did something',
  refused: 'Turned down',
  failed: 'Failed',
  killed: 'Cut off',
} as const;

export const CRON_WORDS = {
  runs: 'Runs',
  /** The drawer's title: "Imagery runs". */
  drawerTitle: (pipeline: string | null) => (pipeline === null ? 'Runs' : `${pipeline} runs`),
  last: (when: string) => `last ${when}`,
  next: (when: string) => `next ${when}`,
  /** A sparse cron's card: its quiet ticks are kept once an hour. */
  keptHourly: 'quiet checks kept hourly',
  /** A sparse cron's quiet last tick, inside the hour: its time is known only to the hour. */
  withinTheHour: 'Within the hour',
  startedBy: (name: string) => `Started by ${name}`,
  noRunsYet: 'No runs yet',
  noFailedRuns: 'No failed runs',
  failedOmitsKilled:
    'Runs that were cut off before they finished aren’t listed here. They’re under All.',
  olderOnScroll: 'Older runs load as you scroll',
  loadingOlder: 'Loading older runs',
  allLoaded: 'That’s every run kept',
  filters: { all: 'All', worked: 'Did something', failed: 'Failed' },
  filterLabel: 'Which runs',
  columns: { run: 'Run', day: 'Day', started: 'Started', took: 'Took', outcome: 'Outcome' },
  log: 'Log',
  hideLog: 'Hide log',
  logLabel: (when: string) => `Log of the run at ${when}`,
  logLoading: 'Loading the log',
  noLines: 'This run didn’t keep any lines.',
  scrollUp: 'Scroll up for older lines',
  pressedBy: (name: string) => `Run now · ${name}`,
  pressed: 'Run now',
  /** The folded quiet line: "12 quiet checks · 13:54–14:00". */
  quietChecks: (n: number) =>
    n === 1 ? '1 quiet check' : `${n.toLocaleString('en-US')} quiet checks`,
  /** A sparse cron's folded line: its quiet ticks are one an hour, so it counts hours. */
  quietHours: (n: number) =>
    n === 1 ? '1 quiet hour' : `${n.toLocaleString('en-US')} quiet hours`,
  stripLast: (hours: number) => `The last ${hours} hours`,
  stripDays: (days: number) => `The last ${days} days`,
  sinceTheStart: 'Since the start',
  now: 'Now',
  stripLabel: (label: string) => `Ticks · ${label.toLowerCase()}`,
  stripEmpty: 'Nothing recorded in this range yet',
  stripTruncated: 'Older ticks in this range aren’t drawn',
  sparseStrip: 'Quiet checks are kept once an hour',
  took: (words: string) => `Took ${words}`,
  /** The strip's summary for a screen reader. */
  stripSummary: (parts: string[]) => (parts.length === 0 ? 'No ticks' : parts.join(', ')),
  tickCount: (n: number, word: string) => `${n.toLocaleString('en-US')} ${word.toLowerCase()}`,
  readFailed: {
    strip: 'The ticks didn’t load.',
    runs: 'The runs didn’t load.',
    log: 'That log didn’t load.',
    jobs: 'The crons didn’t load.',
    work: 'What’s failing didn’t load.',
  },
  tryAgain: 'Try again',
} as const;

/** What a piece of failing work is, one and several; any other job's name is humanized. */
const WORK_NAMES: Readonly<Partial<Record<CronWorkGroup['what'], readonly [string, string]>>> = {
  driveTimeZones: ['person’s drive-time zones', 'people’s drive-time zones'],
  featureMembers: ['known feature’s hazards', 'known features’ hazards'],
  notifications: ['notification', 'notifications'],
  prompts: ['skater’s “add a report?” nudge', 'skaters’ “add a report?” nudges'],
  standingRollover: ['water body’s yearly check', 'water bodies’ yearly checks'],
  recurrencePass: ['water body’s hazard history', 'water bodies’ hazard histories'],
};

/** **What's failing or parked, and why** (the drawer's section over the runs). */
export const WORK_WORDS = {
  title: 'What’s stuck',
  /** "1 person’s drive-time zones"; "20+ people’s drive-time zones" once the read stopped counting. */
  what: (what: CronWorkGroup['what'], n: number, capped = false) => {
    const names = WORK_NAMES[what];
    const count = workCount(n, capped);
    return names === undefined
      ? `${humanize(what)} · ${count}`
      : `${count} ${n === 1 && !capped ? names[0] : names[1]}`;
  },
  parked: 'Parked',
  failing: 'Still trying',
  /** For work the failure record doesn't hold (an erasure's, the library's). */
  elsewhere: 'This cron’s own page in Machinery lists what’s parked.',
  /** "Failed 3 times · first 20:52 · last 22:06"; "Failed once each · …" for several. */
  history: (attempts: number, count: number, since: string, last: string) => {
    if (attempts <= 1 && count === 1) return `Failed once · ${last}`;
    const often = attempts <= 1 ? 'once each' : `${count > 1 ? 'up to ' : ''}${times(attempts)}`;
    return `Failed ${often} · first ${since} · last ${last}`;
  },
  /** Whether *Run now*, or waiting for the next try, can help. */
  helps: {
    no: () => 'Another try won’t help: it’ll fail the same way until the code is fixed.',
    setup: () => 'Another try won’t help until that’s set up.',
    limit: () => 'Another try can go through once the day’s limit resets.',
    maybe: () => 'Another try may well go through.',
    unsure: (last: string) =>
      `That’s all we kept of the error. Convex’s logs around ${last} have the rest.`,
  } satisfies Record<RetryHelps, (last: string) => string>,
} as const;

/** A count under its name, lower case: "6 queued", "1 refused" ("6 new" when a page names it). */
export function countWords(name: string, n: number): string {
  return `${n.toLocaleString('en-US')} ${humanize(name).toLowerCase()}`;
}

/**
 * A run's counts as one line, its first few in the order the job reported them: "6 queued · 10
 * found". Zero counts are left out, and `passes` (how a run was carried on, not what it did); `null`
 * when nothing is left.
 */
export function countsLine(counts: Record<string, number> | null, max = 3): string | null {
  if (counts === null) return null;
  const parts = Object.entries(counts)
    .filter(([k, n]) => k !== 'passes' && Number.isFinite(n) && n !== 0)
    .slice(0, max)
    .map(([k, n]) => countWords(k, n));
  return parts.length === 0 ? null : parts.join(' · ');
}

/**
 * Who started a run, beside its outcome: *Run now · Teagan* for a press (*Run now* when the
 * presser's name is gone), nothing for a scheduled run — nor for a manual run with no presser at
 * all, which another job started (the poll's pump run is `manual` only so its stamp keeps the age
 * rule): nobody pressed *Run now*.
 */
export function runPressedWords(run: {
  trigger: 'cron' | 'manual';
  by: { name: string } | null;
}): string | null {
  if (run.trigger !== 'manual' || run.by === null) return null;
  return run.by.name !== '' ? CRON_WORDS.pressedBy(run.by.name) : CRON_WORDS.pressed;
}

// ── Chained runs (a run that continues past its tick) ───────────────────────────────────────

/**
 * **Why a piece of a run's work failed**, in plain words — the nine causes the server sorts every
 * failure by (core's `CRON_FAILURE_CAUSES`). Pipeline facts only: what the provider or the database
 * did, never anything about the ice or the weather itself. A page may pass its own.
 */
export const causeWords: Readonly<Record<CronCauseName, string>> = {
  timeout: 'Timed out',
  rateLimit: 'Asked too often',
  serverError: 'Their server had a problem',
  refused: 'Request turned away',
  unreachable: 'Couldn’t connect',
  badAnswer: 'Answer couldn’t be read',
  emptyAnswer: 'Answered with nothing',
  writeFailed: 'Couldn’t save it',
  other: 'Something else',
};

export const CHAIN_WORDS = {
  /** An open chain, a step inside the quiet window: "Running · step 12". */
  running: (steps: number) => (steps === 0 ? 'Running · starting' : `Running · step ${steps}`),
  /** An open chain gone quiet: "Step 12 · no word since 14:02". */
  quiet: (steps: number, since: string) =>
    steps === 0 ? `Started · no word since ${since}` : `Step ${steps} · no word since ${since}`,
  /**
   * An open chain past the action limit: no batch can still be alive, so it reads as the run it is —
   * cut off (the daily sweep, or the job's next run, closes it so).
   */
  stopped: (steps: number) =>
    steps === 0 ? 'Cut off before its first step' : `Cut off after step ${steps}`,
  /** A closed chain: "Done in 77 steps". */
  done: (steps: number) => (steps === 1 ? 'Done in 1 step' : `Done in ${steps} steps`),
  /** A closed chain's outcome in its row, where its steps have a column of their own. */
  closed: 'Done',
  /** A closed chain's failures, beside its outcome: "3 failed". */
  failed: (n: number) => `${n.toLocaleString('en-US')} failed`,
  steps: 'Steps',
  noDuration: '—',
  /** The log's gap where a long run's middle lines weren't kept. */
  linesLeftOut: (n: number) =>
    n === 1 ? '1 line left out' : `${n.toLocaleString('en-US')} lines left out`,
  causesLabel: 'Failures by cause',
  /** A cause's row for a screen reader: "Timed out, 3". */
  causeRow: (words: string, n: number) => `${words}, ${n.toLocaleString('en-US')}`,
  sample: 'For example',
  firstSeen: (when: string) => `First seen ${when}`,
  countsLabel: 'What this run did',
  newestFirst: 'Newest first',
} as const;

/**
 * **A run's count keys in words** (the weather jobs' keys, B01-8c-1's *For 8c-2*); a page passes its
 * own over these (`countLabels`), and any other key is humanized. Labels are capitalized, as a
 * kicker sets them.
 */
export const DEFAULT_COUNT_LABELS: Readonly<Record<string, string>> = {
  registry: 'Registry',
  pastDays: 'Days asked for',
  cells: 'Cells asked',
  cellsStored: 'Cells stored',
  cellsFailed: 'Cells failed',
  daysWritten: 'Days written',
  calls: 'Requests',
  weighted: 'Weighted calls',
  fetchMs: 'Time fetching',
  fetchMsMax: 'Slowest fetch',
  digestFailed: 'Digests failed',
  cellsChecked: 'Cells checked',
  cellsUntouched: 'Cells untouched',
  holes: 'Gaps found',
  filled: 'Filled',
  borrowed: 'Borrowed',
  stillMissing: 'Still missing',
  oldestOpenDay: 'Oldest gap',
  partialDays: 'Partial days',
  partialFilled: 'Partial filled',
  partialStill: 'Still partial',
  partialDeferred: 'Partial deferred',
  partialLeft: 'Partial left',
  oldestPartialDay: 'Oldest partial',
  scanned: 'Scanned',
  cellsFilter: 'Cells · filter',
  cellsBrowse: 'Cells · browse',
  pruned: 'Pruned',
  writesFailed: 'Writes failed',
  superseded: 'Superseded',
  states: 'States answered',
  statesFailed: 'States failed',
  active: 'Active',
  started: 'New',
  ended: 'Ended',
  swept: 'Swept',
  refreshed: 'Refreshed',
  skipped: 'Skipped',
  failed: 'Failed',
};

/** A count key's label: the page's, the defaults', or the key humanized. */
export function countLabel(
  key: string,
  labels?: Readonly<Record<string, string>> | undefined,
): string {
  return labels?.[key] ?? DEFAULT_COUNT_LABELS[key] ?? humanize(key);
}

/**
 * A count's value in words, by its key's kind (core's fold rules name them): `weighted` is stored ×10
 * ("362.4"); a key ending `Ms` or `MsMax` is a duration ("6 m 12"); a key starting `oldest` is a lake
 * day (UTC midnight of the lake's date), written from the date — "Tue 13 Oct" — never in the viewer's
 * zone. Anything else is a whole count.
 */
export function countValueWords(key: string, n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (key === 'weighted') {
    return (n / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
  if (key.endsWith('Ms') || key.endsWith('MsMax')) return tookWords(n);
  // A lake's own date at UTC midnight: written from that date, never the viewer's day.
  if (key.startsWith('oldest')) return utcWeekdayDayMonth(n);
  return n.toLocaleString('en-US');
}
