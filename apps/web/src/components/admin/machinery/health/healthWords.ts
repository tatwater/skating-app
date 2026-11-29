/**
 * **Health's words** (board 6.0), as this design keeps them: the head, the five sections, the rows'
 * sub-lines, the bars' tooltips, the cells and the toasts. The states themselves are the shared
 * tables' (`HEALTH_WORD_TITLE`, `HEALTH_WORD_TAIL` in `words/machineryWords`, `HEALTH_LINES` in
 * `crons/cronWords`), so a cron reads the same here as on its card, its lane and the Overview.
 *
 * Relaxed and plain; sub-lines start with a capital; no decision number, section or phase token, no
 * dollars. Nothing here says or implies anything about the ice (D3): every reading is about a job —
 * a cron on time says only that the machinery ran.
 */

export const HEALTH = 'Health';

/** The five sections, in the page's order (the board's titles; *Quotas & spend* loses its spend). */
export const HEALTH_SECTIONS = {
  needsALook: 'Needs a look',
  failures: 'Failures · last 7 days',
  heartbeats: 'Heartbeats',
  quotas: 'Quotas',
  everyJob: 'Every job',
} as const;
export type HealthSectionId = keyof typeof HEALTH_SECTIONS;

const n = (x: number) => x.toLocaleString('en-US');

// ── The head ───────────────────────────────────────────────────────────────────────────────────

/** The kicker: *53 crons on Convex · 2 by hand · live*. */
export const headKicker = (crons: number, byHand: number) =>
  `${n(crons)} crons on Convex · ${n(byHand)} by hand · live`;

/** The red callout's kicker: what won't come right without a person. */
export const NEEDS_A_HAND = 'Needs a hand';
/** The amber callout's kicker: what is late or trying again by itself. */
export const RETRYING_ON_ITS_OWN = 'Retrying on its own';
/** A callout with nothing in it. */
export const NONE = 'None';
/** One word's share of a callout: *1 stalled*, *2 failed*. */
export const calloutPart = (count: number, word: string) => `${n(count)} ${word}`;

// ── Needs a look ───────────────────────────────────────────────────────────────────────────────

export const OLDEST_FIRST = 'Oldest first';
/** Nothing red or amber. About the jobs only: never a word about the ice. */
export const NOTHING_NEEDS_A_LOOK = 'Nothing needs a look';
export const NOTHING_NEEDS_A_LOOK_SUB = 'Nothing is late, failing or parked, as of the last read.';
/** A row's button when its family has no page yet: its runs, in the drawer here. */
export const RUNS = 'Runs';
/** A late cron's line: when it last ticked. */
export const lateLine = (when: string) => `Last tick ${when} · later than its schedule`;
/** A laptop run's lines (a laptop never retries itself). */
export const laptopFailed = (when: string) => `Failed ${when} · a laptop run doesn’t retry itself`;
export const laptopStalled = (when: string) => `No word since ${when} · check on your machine`;
export const laptopLate = (when: string) => `Last word ${when} · slower than usual`;
/** Ma25: the pump's stopped Machines. */
export const stoppedMachines = (count: number) =>
  `${n(count)} stopped Machine${count === 1 ? '' : 's'} waiting`;
/** Sub-lines start with a capital. */
export const capitalized = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

// ── Failures · last 7 days ─────────────────────────────────────────────────────────────────────

export const FAILED_OR_STALLED = 'Failed or stalled';
export const LATE_OR_RETRIED = 'Late or retried';
export const TODAY = 'Today';
/** A day the rollup kept no record of: drawn as no record, never as a quiet day. */
export const NO_RECORD = 'No record';
export const noRecordTip = (day: string) => `${day} · no record kept for this day`;
export const quietDayTip = (day: string) => `${day} · nothing failed or ran late`;
/** The bars' tooltip: *Sat · Depth load failed · Repair weather archive gaps late*. */
export const dayTip = (day: string, parts: readonly string[]) => [day, ...parts].join(' · ');
export const tipPart = (title: string, word: string) => `${title} ${word}`;
/** The laptop's share of a day. */
export const laptopPart = (failed: number, stalled: number) =>
  [
    failed > 0 && `${n(failed)} laptop run${failed === 1 ? '' : 's'} failed`,
    stalled > 0 && `${n(stalled)} laptop run${stalled === 1 ? '' : 's'} stalled`,
  ]
    .filter(Boolean)
    .join(' · ');
/** A rolled-up cron's word for its day. */
export const DAY_WORDS = {
  failed: 'failed',
  cutOff: 'cut off',
  stalled: 'stalled',
  late: 'late',
  retried: 'retried',
} as const;
export type DayWord = keyof typeof DAY_WORDS;
export const barLabel = (day: string, red: number, amber: number) =>
  `${day}: ${n(red)} failed or stalled, ${n(amber)} late or retried`;

// ── Heartbeats ─────────────────────────────────────────────────────────────────────────────────

export const HEARTBEATS_SUB = 'Time since each pipeline last reported';
export const ON_YOUR_MACHINE = 'On your machine';
/** An all-sparse family: its quiet ticks are written once an hour. */
export const WITHIN_THE_HOUR = 'Within the hour';
export const NO_TICK_YET = 'Not recorded yet';
export const NO_RUN_LISTED = 'No run listed yet';
/** A family's trouble ahead of its schedule: *1 late*. */
export const cellTrouble = (count: number, word: string) => `${n(count)} ${word}`;

// ── Quotas ─────────────────────────────────────────────────────────────────────────────────────

export const ORS = 'OpenRouteService · today, UTC';
export const REQUESTS = 'requests';
export const ORS_SUB = 'Drive times in the app';
export const orsBusiest = (count: number) => `Busiest of the last 14: ${n(count)}`;
export const FLY = 'Fly · this season';
export const MACHINE_MIN = 'machine-min';
export const flySub = (season: string) => `Imagery cutters · ${season}`;
export const FLY_NONE_SUB = 'Nothing cut this season yet';
export const FLY_SUB = 'Imagery cutters';

// ── Every job ──────────────────────────────────────────────────────────────────────────────────

export const JOB = 'Job';
export const SCHEDULE = 'Schedule';
export const STATE = 'State';
export const LAST_RUN = 'Last run';
export const BY_HAND = 'By hand';
/** The legend, as the board's. */
export const LEGEND = {
  red: 'Failed or stalled',
  amber: 'Late or retried',
  live: 'Running',
  ok: 'Ok',
  quiet: 'Waiting on you',
} as const;
export const ENRICHMENT_RUN = 'Enrichment';
export const CORPUS = 'Corpus';
export const corpusRun = (label: string) => `Corpus · ${label}`;
export const enrichmentRun = (label: string) => `Enrichment · ${label}`;
/** An age under an hour: *41 min*. */
export const minutesAgo = (m: number) => `${n(m)} min`;

// ── Run now ────────────────────────────────────────────────────────────────────────────────────

export const RUN_NOW = 'Run now';
/** The tooltip on a press that would run: which cron it starts. */
export const runNowWhat = (title: string) =>
  `Starts ${title.charAt(0).toLowerCase()}${title.slice(1)} now, by hand.`;
/** What the summary already knows the server would refuse: nothing parked for the retry. */
export const NOTHING_PARKED = 'Nothing is parked right now, so there’s nothing for it to retry.';
export const startedToast = (title: string) => `Started · ${title}`;
export const STARTED_LINE = 'It runs in the background — you’ll see it in its runs once it starts.';
export const notStartedToast = (title: string) => `Didn’t start · ${title}`;

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/** The page's reads, failed: each a toast with *Try again*. */
export const WEEK_FAILED = 'Couldn’t load the last seven days';
export const METERS_FAILED = 'Couldn’t load the quotas';
export const OPEN_METEO_FAILED = 'Couldn’t load Open-Meteo’s count for today';
export const OPEN_METEO_HISTORY_FAILED = 'Couldn’t load Open-Meteo’s recent days';
