import type { HealthTone, HealthWord } from '@skating/core';

import { shortAge } from '@/lib/ages';

/**
 * **Every word Machinery's frame says that no board supplied** — the sidebar, the run list, Inbox
 * Zero's line — in one module for the copy pass. The boards' own words (*Corpus*, *Runs · newest
 * first*, the chips) are here too, so the frame reads one place. The run pages' words are W2's
 * (`runWords.ts`), so the two modules never share an edit.
 *
 * Nothing here says or implies anything about the ice (D3): a run is the pipeline at work, never a
 * claim about conditions.
 */

// ── The sidebar ─────────────────────────────────────────────────────────────────────────────────

/** The navigation's name (the kit `Lanes`' label). */
export const LANES_LABEL = 'Machinery';
/** The pipelines' group (8a's first). */
export const PIPELINES_GROUP = 'Pipelines';
/** The mode's own group above it (B01-8e-2): Health and the Cost ledger (B01-8f-2). */
export const MACHINERY_GROUP = 'Machinery';
/** The Health lane. */
export const HEALTH_LANE = 'Health';
/** The Cost ledger lane (B01-8f-2): admins only, as every Machinery lane is. */
export const LEDGER_LANE = 'Cost ledger';
/** The Notifications lane (B01-8g-2): the flush, the retry and the prompt sweep's page. */
export const NOTIFICATIONS_LANE = 'Notifications';
/** The Rollovers lane (B01-8h-2): the two once-a-year jobs' page. */
export const ROLLOVERS_LANE = 'Rollovers';
/** The Analytics lane (B01-8h-1): the rollup, the two sweeps and the two prunes' page. */
export const ANALYTICS_LANE = 'Analytics';
/** The Retention lane (B01-8g-1): a cron family's page on the scaffold. */
export const RETENTION_LANE = 'Retention';
/** The four last families' lanes (B01-8i), each a cron family's page on the scaffold. */
export const PRIVACY_LANE = 'Privacy';
export const LISTS_LANE = 'Lists';
export const PEOPLE_LANE = 'People';
export const GEOMETRY_LANE = 'Geometry';
/** One row a camera, watched as a job is. Its tail is its two crons'. */
export const LAKE_CAMS_LANE = 'Lake cams';
/** The Summer aerial lane (B05-3): a build's own entry, beside Imagery. */
export const SUMMER_AERIAL = 'Summer aerial';
/** The Corpus lane, and the list's page word. */
export const CORPUS = 'Corpus';
/** Where the corpus pipeline runs: the laptop, not Convex. */
export const LOCAL_TAG = 'Local';
/** The lanes' read failed: said at the sidebar's foot. */
export const LANES_FAILED = 'The pipelines’ state couldn’t be read';

// ── The run list ────────────────────────────────────────────────────────────────────────────────

/** The kicker beside the page word. */
export const LIST_KICKER = 'Runs · newest first';
/** The list's accessible name. */
export const LIST_LABEL = 'Corpus runs';
/** The Enrichment lane, and its page word. */
export const ENRICHMENT = 'Enrichment';
/** The list's own head under a head that spans the page (Enrichment's). */
export const RUNS_WORD = 'Runs';

/** A runs page's words, by its lane: the page word, the list's kicker, the list's name. */
export function runsLaneWords(lane: 'corpus' | 'enrichment'): {
  word: string;
  kicker: string;
  listLabel: string;
  nothingHint: string;
} {
  return lane === 'corpus'
    ? { word: CORPUS, kicker: LIST_KICKER, listLabel: LIST_LABEL, nothingHint: NOTHING_OPEN_HINT }
    : {
        word: ENRICHMENT,
        kicker: 'Newest first',
        listLabel: 'Enrichment runs',
        nothingHint: 'Choose a run to see its steps and its log.',
      };
}
/** The detail column's accessible name. */
export const DETAIL_LABEL = 'Run';
export const BACK_TO_LIST = 'Back to the list';

/** The kind chip. */
export const KIND_WORDS = { campaign: 'campaign', pass: 'single pass' } as const;

/** A row's state chip, by what the row says. */
export const STATE_WORDS = {
  stalled: 'stalled',
  late: 'late',
  waiting: 'waiting',
  running: 'running',
  /** Open, but its kind has no set pace: the list can't call it on time or late. */
  unpaced: 'open',
  notRecorded: 'no heartbeat',
  failed: 'failed',
  succeeded: 'succeeded',
  applied: 'applied',
  dryRun: 'dry run',
  unknown: 'not recorded',
} as const;

/** A fact no row carries (a field written before this record existed). */
export const NOT_RECORDED = 'Not recorded';
/** A campaign row the server rebuilt from its runs (no record of its own was kept at the time). */
export const REBUILT = 'Rebuilt from its runs';

/** "2 of 10 passes", or "2 passes" when the plan wasn't recorded. */
export function passesWords(done: number, planned: number | null): string {
  return planned === null
    ? `${done.toLocaleString('en-US')} ${done === 1 ? 'pass' : 'passes'}`
    : `${done.toLocaleString('en-US')} of ${planned.toLocaleString('en-US')} passes`;
}

/** "25,050 bodies loaded". */
export const bodiesLoaded = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'body' : 'bodies'} loaded`;

/** "Stopped at load-sub-areas". */
export const stoppedAt = (pass: string) => `Stopped at ${pass}`;

/** A pass's headline count: "237 place names queued", from the server's count name. */
export function headlineWords(name: string, value: number): string {
  return `${value.toLocaleString('en-US')} ${countName(name)}`;
}

/** A stored count's name in words: `placeNamesQueued` / `place_names_queued` → "place names queued". */
export function countName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The scope a run was asked: "Full canonical", "Full canonical · VT", "One state · VT". */
export function scopeWords(scope: {
  pass: string;
  states: readonly string[] | null;
  complete: boolean;
}): string {
  const word = countName(scope.pass);
  const name = word === '' ? NOT_RECORDED : word.charAt(0).toUpperCase() + word.slice(1);
  return scope.states !== null && !scope.complete && scope.states.length > 0
    ? `${name} · ${scope.states.join(', ')}`
    : name;
}

/** The list's end tab once every row is in. */
export const allRuns = (n: number) => `All ${n.toLocaleString('en-US')}`;
/** …before the history is indexed: what's listed is only the newest runs. */
export const listedSoFar = (n: number) => `${n.toLocaleString('en-US')} listed so far`;
/** An empty list, history indexed. */
export const NO_RUNS = 'No runs yet';
/** An empty list before the history is indexed: never read as an empty history. */
export const NONE_LISTED_YET = 'None listed yet';
/** Over the list until the history is indexed. */
export const NOT_INDEXED = 'Older runs appear once they’re indexed.';
export const LIST_FAILED = 'The runs didn’t load.';
export const REST_FAILED = 'The rest of the runs didn’t load.';
export const LOADING_MORE = 'Loading more';

// ── The detail column, before a run opens ───────────────────────────────────────────────────────

export const NOTHING_OPEN = 'No run open';
export const NOTHING_OPEN_HINT = 'Choose a run to see its passes and its log.';
export const RUN_MISSING = 'That run isn’t here. It may have been removed, or the link is wrong.';
export const RUN_FAILED = 'The run didn’t load.';

// ── The sidebar's tail and Inbox Zero's line ────────────────────────────────────────────────────

/**
 * A lane tail's state, as `machineryRuns.lanes` sends it: a run's liveness, `failed`, `refused` or
 * `checksFailed` (the summer aerial's only: a build refused, or verify's checks failed), `ok` or
 * `never`. Spelled here, not read off the server's type,
 * so a widening there fails to compile until this module says it ({@link laneTailWords}).
 */
export type LaneTailState =
  | 'running'
  | 'late'
  | 'stalled'
  | 'waiting'
  | 'notRecorded'
  | 'finished'
  | 'failed'
  | 'refused'
  | 'checksFailed'
  | 'ok'
  | 'never';

/**
 * The lane's tail word, by its state; `ok` carries how long ago ("ok 2 min"). Every state named: a
 * state this doesn't know fails to compile, and never reads as *ok*. *refused* and *checks failed*
 * are the summer aerial build page's words for the same build (its badge), lower case as every tail,
 * from the one table Health reads too ({@link HEALTH_WORD_TAIL}).
 */
export function laneTailWords(
  state: LaneTailState,
  at: number | null,
  now: number,
): { word: string; tone: 'default' | 'lit' | 'warn' | 'bad' } {
  switch (state) {
    case 'stalled':
      return { word: 'stalled', tone: 'bad' };
    case 'failed':
      return { word: 'failed', tone: 'bad' };
    case 'refused':
      return { word: HEALTH_WORD_TAIL.refused, tone: 'bad' };
    case 'checksFailed':
      return { word: HEALTH_WORD_TAIL.checksFailed, tone: 'bad' };
    case 'late':
      return { word: 'late', tone: 'warn' };
    case 'waiting':
      return { word: 'waiting', tone: 'warn' };
    case 'notRecorded':
      return { word: 'no heartbeat', tone: 'warn' };
    case 'running':
      return { word: 'running', tone: 'lit' };
    case 'never':
      return { word: 'not run', tone: 'default' };
    case 'ok':
    case 'finished':
      return { word: at === null ? 'ok' : `ok ${shortAge(now - at)}`, tone: 'default' };
    default: {
      // Unreachable by the types; at run time, a server newer than this open tab can send a state it
      // doesn't know. A dash, never *ok*, and never a crash of the whole sidebar.
      const unknown: never = state;
      void unknown;
      return { word: '—', tone: 'default' };
    }
  }
}

/** Inbox Zero's *Machinery* line: only what needs a person; nothing when all is quiet. */
export function zeroLine(state: string): string | null {
  switch (state) {
    case 'stalled':
      return '1 run stalled';
    case 'waiting':
      return '1 run stalled, waited on';
    case 'late':
      return '1 run late';
    case 'failed':
      return 'The last run failed';
    case 'refused':
      return 'The last run was refused';
    case 'checksFailed':
      return 'The last run failed its checks';
    case 'notRecorded':
      return '1 run with no heartbeat';
    default:
      return null;
  }
}

// ── The one state rule's words ──────────────────────────────────────────────────────────────────

/**
 * **What a cron's state is called, everywhere it is drawn** — the cron card's right slot, the
 * drawer's tabs, Weather's rows and badge (capitalized, set in caps by the type), and the Overview's
 * rows and the lanes' tails (lower case, as every tail). One table per form, keyed by core's
 * `HealthWord`, so Imagery, Weather, the lanes and the Overview can't call one state two things
 * (`cronAgreement.test.ts` holds them to it).
 *
 * *Retrying* is a failure the job will try again on its own; *Failed*, *Cut off*, *Parked* and
 * *Stalled* won't come right without a person. Nothing here is about the ice (D3): a cron on time
 * says only that the machinery ran.
 */
export const HEALTH_WORD_TITLE: Readonly<Record<HealthWord, string>> = {
  noTier: 'No tier set',
  stalled: 'Stalled',
  cutOff: 'Cut off',
  failed: 'Failed',
  refused: 'Refused',
  checksFailed: 'Checks failed',
  parked: 'Parked',
  late: 'Late',
  retrying: 'Retrying',
  retried: 'Retried',
  running: 'Running',
  ok: 'On time',
  waitingOnYou: 'Waiting on you',
  notRecorded: 'Not recorded yet',
  notRunHere: 'Not run here',
};

/** The same words in a tail or a row's status, lower case; on time is plain *ok* there. */
export const HEALTH_WORD_TAIL: Readonly<Record<HealthWord, string>> = {
  noTier: 'no tier set',
  stalled: 'stalled',
  cutOff: 'cut off',
  failed: 'failed',
  refused: 'refused',
  checksFailed: 'checks failed',
  parked: 'parked',
  late: 'late',
  retrying: 'retrying',
  retried: 'retried',
  running: 'running',
  ok: 'ok',
  waitingOnYou: 'waiting on you',
  notRecorded: 'not recorded yet',
  notRunHere: 'not run here',
};

/**
 * **A count of readings in one state**, as Health's callouts and cells say it: *1 stalled*,
 * *2 failed* — the count, then its tail word ({@link HEALTH_WORD_TAIL}). *Checks failed* is a phrase
 * of its own, so it takes the count its own way: *1 failed its checks*, never *1 checks failed*.
 */
export function healthWordCounted(count: number, word: HealthWord): string {
  const n = count.toLocaleString('en-US');
  if (word === 'checksFailed') return `${n} failed ${count === 1 ? 'its' : 'their'} checks`;
  return `${n} ${HEALTH_WORD_TAIL[word]}`;
}

/**
 * A rule's tone as the sidebar's tails draw it (the kit lane's tones): red is `bad`, amber `warn`,
 * running lit, the rest plain.
 */
export const TAIL_TONE_OF: Readonly<Record<HealthTone, 'default' | 'lit' | 'warn' | 'bad'>> = {
  red: 'bad',
  amber: 'warn',
  live: 'lit',
  ok: 'default',
  quiet: 'default',
};

/** A count of crons a person has to step in for: "1 needs a hand", "3 need a hand". */
export const needsHandWords = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'needs' : 'need'} a hand`;
/** A count of crons that failed and will try again on their own: "2 retrying". */
export const retryingWords = (n: number) => `${n.toLocaleString('en-US')} retrying`;
/** The same, where it stands alone (the status bar): "2 retrying on their own". */
export const retryingOnTheirOwnWords = (n: number) =>
  `${n.toLocaleString('en-US')} retrying on ${n === 1 ? 'its' : 'their'} own`;

// ── A cron nobody runs by hand ──────────────────────────────────────────────────────────────────

/**
 * Where *Run now* would be, for a cron no one runs by hand (Weather's walk and watch, every Retention
 * cron): *Runs on schedule only* and why, one line (the kit's `ScheduleOnlyBar`).
 */
export const SCHEDULE_ONLY = 'Runs on schedule only';
export const scheduleOnlyLine = (why: string | null) =>
  why === null || why.length === 0 ? SCHEDULE_ONLY : `${SCHEDULE_ONLY} · ${why}`;

/**
 * **A recorded error class in plain words** (B01-8i): the classes the jobs keep on parked and failing
 * work (`eraseErrorClass`, a queue row's `errorClass`, `jobFailures.errorClass`), never a message —
 * each its one line; an unknown class reads as itself.
 */
export const ERROR_CLASS_LINE: Readonly<Record<string, string>> = {
  OverBudget: 'Ran past its read limit',
  TypeError: 'A code error',
  RangeError: 'A value out of range',
  ReferenceError: 'A code error',
  ConvexError: 'The server turned it down',
  Error: 'An error',
  BytesMissing: 'A stored file is missing',
  ArrayTooLong: 'A list or an outline has more points than we can save',
  ValueTooLarge: 'Too big to save',
  TimedOut: 'The service didn’t answer in time',
  QuotaSpent: 'The service’s limit for the day was used up',
  DayLine: 'Our own limit for the day was used up',
  NoKey: 'The service’s key isn’t set up here',
  BandsMissing: 'The service’s answer left something out',
  Unreachable: 'Couldn’t connect to the service',
  Lost: 'It started and never finished',
  unknown: 'An error that didn’t say what it was',
};
/** An outside service's refusal, kept as `Http` and its status (`Http503`). */
const HTTP_CLASS = /^Http(\d{3})$/;
export const errorClassLine = (cls: string): string => {
  if (Object.hasOwn(ERROR_CLASS_LINE, cls)) return ERROR_CLASS_LINE[cls] as string;
  const status = HTTP_CLASS.exec(cls)?.[1];
  return status === undefined ? cls : `The service answered with an error (${status})`;
};

/**
 * **Whether another try can help**, by what failed: `no` when the same thing would fail the same way
 * until the code changes, `setup` when something here needs setting first, `limit` when the day's
 * requests are spent (a 403 is how the routing service says so), `maybe` when the service was only
 * failing or busy, and `unsure` for every class that doesn't say.
 */
export type RetryHelps = 'no' | 'setup' | 'limit' | 'maybe' | 'unsure';
export function retryHelps(cls: string): RetryHelps {
  if (cls === 'ArrayTooLong' || cls === 'ValueTooLarge') return 'no';
  if (cls === 'NoKey') return 'setup';
  if (['Http403', 'QuotaSpent', 'DayLine'].includes(cls)) return 'limit';
  if (['TimedOut', 'Unreachable', 'Lost'].includes(cls)) return 'maybe';
  return /^Http(408|429|5\d\d)$/.test(cls) ? 'maybe' : 'unsure';
}
