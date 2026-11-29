import {
  cronSchedulePeriodMs,
  HEALTH_FAMILIES,
  HEALTH_FAMILY_PAGE,
  HEALTH_FAMILY_TITLE,
  HEALTH_HEARTBEAT_CELLS,
  HEALTH_WORDS,
  type HealthFamily,
  type HealthHeartbeatCell,
  type HealthTone,
  type HealthVerdict,
  type HealthWord,
  healthFamilyJobs,
  healthFamilyOf,
  healthTitleOf,
  healthVerdict,
  OPEN_METEO_FREE_PER_DAY,
  worseHealth,
} from '@skating/core';

import { shortAge } from '@/lib/ages';

import { healthLine } from '../crons/CronCard';
import { scheduleWords, shortWhen } from '../crons/cronFormat';
import { type CronReading, type CronWork, cronReading } from '../crons/cronModel';
import type { IMAGERY_RUNS_TABS } from '../imagerySearch';
import { laneTailAt } from '../liveness';
import {
  type HealthCronView,
  type HealthMetersView,
  type HealthRunnableJob,
  type HealthSummaryView,
  type HealthWeekView,
  isHealthRunnable,
  type LaneTailView,
} from '../machineryTypes';
import { clock } from '../runs/runFormat';
import {
  type MeterFacts,
  type MeterHistoryView,
  type MeterTodayView,
  meterFacts,
} from '../weather/weatherModel';
import { type WeatherJob, weatherHref } from '../weatherSearch';
import { HEALTH_WORD_TAIL } from '../words/machineryWords';
import * as H from './healthWords';

/**
 * **Health's view model** (board 6.0): what each of the page's five sections draws, derived from the
 * reads on the browser's clock — `summary` (the console's one read, `useHealthSummary`), `week`,
 * `meters`, Weather's Open-Meteo meter, and the frame's lanes for *On your machine*. Every cron's
 * verdict is core's `healthState`, re-read at `now` from the inputs `summary` carries
 * (`cronReading`, the cards' one reading), with the work the summary counted for it; every word is
 * the shared tables', so the page, the cards, the lanes and the Overview give one answer.
 *
 * Pure: no clock of its own, no read.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ── The types ──────────────────────────────────────────────────────────────────────────────────

/** Where a row goes: its family's built page (the cron selected there), or the runs drawer on Health. */
export type HealthRowLink =
  | { kind: 'page'; family: HealthFamily | 'onYourMachine'; to: string }
  | { kind: 'drawer'; job: string };

/** A *Needs a look* row: every red and amber cron (and laptop run), red first, then oldest first. */
export type NeedsALookRow = {
  /** The cron's registry name, or `corpus` / `enrichment` for a laptop run. */
  key: string;
  title: string;
  verdict: HealthVerdict;
  /** When the trouble began, for the ordering and the sub-line; `null` when no read says. */
  since: number | null;
  /** The tone's one sub-line (*Failed 3 times in a row · needs a person · storage timed out*). */
  detail: string;
  link: HealthRowLink;
  /** *Run now* as the row's second button: the one of the six that retries this row's parked work. */
  runNow: HealthRunnableJob | null;
};

/** One bar of *Failures · last 7 days*. */
export type HealthBar = {
  day: number;
  /** *Wed*, …, *Today*. */
  label: string;
  red: number;
  amber: number;
  /** Names the crons (*Sat · Depth load failed · Repair weather archive gaps late*). */
  tooltip: string;
  today: boolean;
  /** A day the rollup kept a row for (or today): `false` is drawn as no record, never as quiet. */
  recorded: boolean;
};

/** One of the twelve heartbeat cells (two rows of six). */
export type HeartbeatCellView = {
  cell: HealthHeartbeatCell;
  title: string;
  /** The family's newest recorded tick (or laptop run), `null` for none (*Not recorded yet*). */
  lastAt: number | null;
  /** The age at `now`, split as the cell draws it (*41* *min*); `null` with nothing recorded. */
  age: { value: string; unit: string } | null;
  /** The family's worst tone. */
  tone: HealthTone;
  /** What isn't on time in it (*1 late*), or `null`. */
  trouble: string | null;
  /** Its fastest cron's schedule, *Within the hour* for an all-sparse family, or the newest run. */
  detail: string;
};

/** A *Quotas* cell: no dollars (they wait for the Cost ledger), and no limit that isn't real. */
export type QuotaCellView =
  | { id: 'openMeteo'; today: number | null; meter: MeterFacts }
  | { id: 'ors'; today: number | null; busiest: number | null }
  /** `read`: `meters` answered — only then does no season read as nothing cut. */
  | { id: 'fly'; machineMinutes: number | null; season: string | null; read: boolean };

/** One *Every job* row. */
export type EveryJobRow = {
  key: string;
  title: string;
  /** *Every 6 hours*, *Daily at 07:00 UTC*, *By hand*. */
  schedule: string;
  verdict: HealthVerdict;
  /** The last recorded tick (or run), `null` for none. */
  lastAt: number | null;
  link: HealthRowLink | null;
};

/** One family of *Every job*: a built family's head links its page; no link otherwise. */
export type EveryJobFamily = {
  family: HealthFamily | 'onYourMachine';
  title: string;
  /** The family's page when built (*Weather →*); `null` for a page still to come. */
  to: string | null;
  rows: EveryJobRow[];
};

/** A callout's parts, worst word first: *1 stalled · 2 failed*. */
export type CalloutPart = { word: HealthWord; count: number };

/** The page, drawn. */
export type HealthPageView = {
  /** *53 crons on Convex · N by hand*. */
  cronCount: number;
  byHand: number;
  /** The callouts' counts: every red and amber row of *Needs a look* (crons and laptop runs). */
  counts: HealthSummaryView['counts'];
  callouts: { red: CalloutPart[]; amber: CalloutPart[] };
  needsALook: NeedsALookRow[];
  /** `null` while `week` hasn't answered (or failed: a toast). */
  bars: HealthBar[] | null;
  /** `week` failed (its toast is said): the bars' place stays empty, never a loading shimmer. */
  barsFailed: boolean;
  heartbeats: HeartbeatCellView[];
  quotas: QuotaCellView[];
  families: EveryJobFamily[];
};

/** What the page is built from. */
export type HealthPageInputs = {
  summary: HealthSummaryView;
  week: HealthWeekView | undefined;
  meters: HealthMetersView | undefined;
  /** Open-Meteo's weighted calls today (Weather's `meterToday`), `undefined` until it answers. */
  openMeteoToday: number | undefined;
  /** Open-Meteo's days before today (Weather's `meterHistory`), `undefined` until it answers. */
  openMeteoHistory?: MeterHistoryView | undefined;
  /** The frame's lanes: *On your machine*'s Corpus and Enrichment tails. */
  lanes: { corpus?: LaneTailView; enrichment?: LaneTailView } | undefined;
  /** `week` failed: the bars aren't drawn as loading. */
  weekFailed?: boolean;
  /** The pump's stopped Machines (Ma25), when a read carries them; none drawn otherwise. */
  stoppedMachines?: number;
  now: number;
  timeZone?: string;
};

// ── Where a row goes ───────────────────────────────────────────────────────────────────────────

/** The built pages, by family. */
const BUILT_PAGE: Partial<Record<HealthFamily, string>> = {
  weather: '/admin/machinery/weather',
  imagery: '/admin/machinery/imagery',
};

/** A cron's link: its built page with it selected, else the runs drawer here. */
export function rowLinkOf(job: string): HealthRowLink {
  const family = healthFamilyOf(job);
  if (family === 'weather') {
    return { kind: 'page', family, to: weatherHref(job as WeatherJob) };
  }
  if (family === 'imagery') {
    const tab = IMAGERY_TAB_OF[job];
    return {
      kind: 'page',
      family,
      to:
        tab === undefined ? (BUILT_PAGE.imagery as string) : `/admin/machinery/imagery?runs=${tab}`,
    };
  }
  return { kind: 'drawer', job };
}

/** The imagery crons, by the page's runs tab (the page's order: poll, pump, index). */
const IMAGERY_TAB_OF: Readonly<Record<string, (typeof IMAGERY_RUNS_TABS)[number]>> = {
  'poll for new satellite imagery': 'poll',
  'pump live satellite imagery': 'pump',
  'rebuild the live imagery index': 'index',
};

/** A family's page, when built. */
export const familyPageOf = (family: HealthFamily): string | null =>
  HEALTH_FAMILY_PAGE[family] === 'built' ? (BUILT_PAGE[family] ?? null) : null;

// ── Run now ────────────────────────────────────────────────────────────────────────────────────

/**
 * **Which of Health's six retries a cron's parked work** — the cron that owns the work (where
 * `summary` counts it) to the retry that relieves it (`machineryHealth.HEALTH_RUN_PARKED`, read on
 * the server): the notifications' retry relieves the flush's, the suspension retry the resets', the
 * geometry retry the facts', the erasure retry the erasure's two queues, and the daily recurring
 * retry the prompts, the cards, the rollover's bodies and the Inbox's and Corpus tasks' backfills.
 * A copy of the server's map (the web can't import it); its test holds every name to the registry.
 */
export const RELIEVED_BY: Readonly<Record<string, HealthRunnableJob>> = {
  'flush notification queue': 'retry parked notifications',
  'reset lapsed suspensions': 'retry parked suspension resets',
  'compute body geometry facts': 'retry parked body geometry',
  'erase withdrawn content': 'retry parked erasure work',
  'settle photos erasure let go of': 'retry parked erasure work',
  'prompt unreported skates': 'retry parked recurring work',
  'sweep body summaries': 'retry parked recurring work',
  'demote inactive bodies at the rollover': 'retry parked recurring work',
  'repair inbox items drift': 'retry parked recurring work',
  'repair corpus tasks drift': 'retry parked recurring work',
};

/** The owners a retry relieves. */
export const relievedOf = (job: HealthRunnableJob): string[] =>
  Object.keys(RELIEVED_BY).filter((owner) => RELIEVED_BY[owner] === job);

/** *Run now* as drawn: `null` for no button; else whether the summary already knows it's refused. */
export type RunNowGate = { job: HealthRunnableJob; refusal: string | null } | null;

/**
 * **Whether `job` gets *Run now*, and how it's drawn**: only one of the six, only for a viewer with
 * `machinery.crons`. Drawn disabled with the refusal as its tooltip only when the summary already
 * knows it — a retry whose owners hold no work at all (nothing parked, nothing failing); the server
 * judges every other refusal at the press (busy, already started, due soon, ran recently), a toast.
 */
export function runNowGate(
  job: string,
  summary: HealthSummaryView | undefined,
  canCrons: boolean,
): RunNowGate {
  if (!canCrons || !isHealthRunnable(job)) return null;
  const owners = relievedOf(job);
  if (owners.length === 0 || summary === undefined) return { job, refusal: null };
  const views = owners
    .map((o) => summary.crons.find((c) => c.job === o))
    .filter((c): c is HealthCronView => c !== undefined);
  // An owner the summary doesn't carry can't be judged here: the server says.
  if (views.length < owners.length) return { job, refusal: null };
  const work = views.reduce((sum, c) => sum + c.facts.parked + c.facts.failing, 0);
  return { job, refusal: work > 0 ? null : H.NOTHING_PARKED };
}

// ── A cron at `now` ────────────────────────────────────────────────────────────────────────────

/** A cron's work as the summary counted it. */
export const workOfCron = (cron: HealthCronView): CronWork => ({
  parked: cron.facts.parked,
  failing: cron.facts.failing,
  capped: cron.capped,
});

/** A cron's reading at `now`: core's rule over what the summary carried. */
export const readingOf = (cron: HealthCronView, now: number): CronReading =>
  cronReading(cron, now, cron.openRun, workOfCron(cron));

/** The last recorded tick (or the tick under way). */
export function lastTickOf(cron: Pick<HealthCronView, 'inputs'>): number | null {
  const at = cron.inputs.lastTickAt;
  const running = cron.inputs.runningSince;
  const finite = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);
  if (finite(running) && (!finite(at) || running > at)) return running;
  return finite(at) ? at : null;
}

/** A line's error, trimmed for a sub-line. */
const errorPart = (error: string | null): string | null => {
  if (error === null) return null;
  const line = error.split('\n')[0]?.trim() ?? '';
  if (line === '') return null;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

/** A cron's *Needs a look* sub-line. */
function cronDetail(
  cron: HealthCronView,
  reading: CronReading,
  inputs: Pick<HealthPageInputs, 'now' | 'timeZone' | 'stoppedMachines'>,
): string {
  const when = (at: number) => shortWhen(at, inputs.now, inputs.timeZone);
  const parts: string[] = [];
  const line = healthLine(cron, reading, when, workOfCron(cron));
  if (line !== null) parts.push(line);
  else if (reading.state === 'late' && reading.at !== null)
    parts.push(H.lateLine(when(reading.at)));
  else parts.push(scheduleWords(cron.schedule));
  const failing = ['failed', 'cutOff', 'retrying', 'stalled'] as const;
  const error = (failing as readonly string[]).includes(reading.state)
    ? errorPart(cron.lastError)
    : null;
  if (error !== null) parts.push(error);
  if (
    cron.job === 'pump live satellite imagery' &&
    inputs.stoppedMachines !== undefined &&
    inputs.stoppedMachines > 0
  ) {
    parts.push(H.stoppedMachines(inputs.stoppedMachines));
  }
  return H.capitalized(parts.join(' · '));
}

// ── The laptop's runs ──────────────────────────────────────────────────────────────────────────

/** A laptop run's reading from its lane tail's state (core's `runHealth`, as the server reads it). */
export function laneVerdict(state: LaneTailView['state']): HealthVerdict {
  switch (state) {
    case 'ok':
      return healthVerdict('ok');
    case 'failed':
      return healthVerdict('failed');
    case 'running':
      return healthVerdict('running');
    case 'stalled':
      return healthVerdict('stalled');
    case 'never':
      return healthVerdict('notRecorded');
    default:
      // Late, waiting out *Wait 30 minutes*, or running with no heartbeat recorded: amber.
      return healthVerdict('late');
  }
}

/** A laptop run, as Health draws it beside the crons. */
export type LaptopRun = {
  key: 'corpus' | 'enrichment';
  title: string;
  verdict: HealthVerdict;
  at: number | null;
  to: string;
};

/** The newest corpus run (`summary.corpus`, re-read on the lanes' tail) and enrichment run (`lanes`). */
export function laptopRunsOf(inputs: HealthPageInputs): LaptopRun[] {
  const runs: LaptopRun[] = [];
  const corpus = inputs.summary.corpus;
  if (corpus !== null) {
    const tail = inputs.lanes?.corpus;
    runs.push({
      key: 'corpus',
      title: H.corpusRun(corpus.label),
      verdict:
        tail === undefined ? corpus.verdict : laneVerdict(laneTailAt(tail, inputs.now).state),
      at: corpus.at,
      to: `/admin/machinery/corpus?run=${encodeURIComponent(corpus.runId)}`,
    });
  }
  const enrichment = inputs.lanes?.enrichment;
  if (enrichment !== undefined && enrichment.state !== 'never') {
    runs.push({
      key: 'enrichment',
      title: H.ENRICHMENT_RUN,
      verdict: laneVerdict(laneTailAt(enrichment, inputs.now).state),
      at: enrichment.at,
      to: '/admin/machinery/enrichment',
    });
  }
  return runs;
}

function laptopDetail(run: LaptopRun, now: number, timeZone?: string): string {
  const when = run.at === null ? '—' : shortWhen(run.at, now, timeZone);
  switch (run.verdict.word) {
    case 'failed':
      return H.laptopFailed(when);
    case 'stalled':
      return H.laptopStalled(when);
    default:
      return H.laptopLate(when);
  }
}

// ── Needs a look ───────────────────────────────────────────────────────────────────────────────

const RANK: Readonly<Record<HealthTone, number>> = { red: 0, amber: 1, live: 2, ok: 3, quiet: 4 };

/** The page's order: red before amber, then oldest first (no date last), then by title. */
export function compareNeedsALook(a: NeedsALookRow, b: NeedsALookRow): number {
  const tone = RANK[a.verdict.tone] - RANK[b.verdict.tone];
  if (tone !== 0) return tone;
  const sa = a.since ?? Number.POSITIVE_INFINITY;
  const sb = b.since ?? Number.POSITIVE_INFINITY;
  if (sa !== sb) return sa < sb ? -1 : 1;
  return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
}

const needsALook = (v: HealthVerdict) => v.tone === 'red' || v.tone === 'amber';

/** Every red and amber cron and laptop run, ordered. */
export function needsALookOf(inputs: HealthPageInputs): NeedsALookRow[] {
  const rows: NeedsALookRow[] = [];
  for (const cron of inputs.summary.crons) {
    if (healthFamilyOf(cron.job) === null) continue;
    const reading = readingOf(cron, inputs.now);
    if (!needsALook(reading.verdict)) continue;
    const relief = RELIEVED_BY[cron.job];
    rows.push({
      key: cron.job,
      title: cron.title,
      verdict: reading.verdict,
      since: reading.at,
      detail: cronDetail(cron, reading, inputs),
      link: rowLinkOf(cron.job),
      runNow: reading.state === 'parked' && relief !== undefined ? relief : null,
    });
  }
  for (const run of laptopRunsOf(inputs)) {
    if (!needsALook(run.verdict)) continue;
    rows.push({
      key: run.key,
      title: run.title,
      verdict: run.verdict,
      since: run.at,
      detail: laptopDetail(run, inputs.now, inputs.timeZone),
      link: { kind: 'page', family: 'onYourMachine', to: run.to },
      runNow: null,
    });
  }
  return rows.sort(compareNeedsALook);
}

/** The callouts over the rows: red and amber, each split by word, worst word first. */
export function calloutsOf(rows: readonly NeedsALookRow[]): HealthPageView['callouts'] {
  const parts = (tone: HealthTone): CalloutPart[] =>
    HEALTH_WORDS.map((word) => ({
      word,
      count: rows.filter((r) => r.verdict.tone === tone && r.verdict.word === word).length,
    })).filter((p) => p.count > 0);
  return { red: parts('red'), amber: parts('amber') };
}

// ── The bars ───────────────────────────────────────────────────────────────────────────────────

/** A UTC day's weekday, short: *Wed*. */
const weekdayOf = (day: number) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(day);

type DayJob = HealthWeekView['today']['jobs'][number];

/** A rolled-up cron's word for its day. */
export function dayWordOf(j: DayJob): H.DayWord {
  if (j.killed > 0) return 'cutOff';
  if (j.stalledSpells > 0) return 'stalled';
  if (j.failed > j.recovered) return 'failed';
  if (j.lateSpells > 0) return 'late';
  return j.recovered > 0 ? 'retried' : 'failed';
}

/** The seven bars: six rolled-up days (a day with no row is no record) and today, live. */
export function barsOf(inputs: HealthPageInputs, laptop: readonly LaptopRun[]): HealthBar[] | null {
  const week = inputs.week;
  if (week === undefined) return null;
  const today = week.today.day;
  const titled = (job: string) => healthTitleOf(job);
  const bars: HealthBar[] = [];
  for (let i = BAR_DAYS - 1; i >= 1; i--) {
    const day = today - i * DAY;
    const label = weekdayOf(day);
    const row = week.days.find((d) => d.day === day);
    if (row === undefined) {
      bars.push({
        day,
        label,
        red: 0,
        amber: 0,
        tooltip: H.noRecordTip(label),
        today: false,
        recorded: false,
      });
      continue;
    }
    const parts = [
      ...row.jobs
        .slice()
        .sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'red' ? -1 : 1))
        .map((j) => H.tipPart(titled(j.job), H.DAY_WORDS[dayWordOf(j)])),
    ];
    const local = H.laptopPart(row.local.failed, row.local.stalled);
    if (local !== '') parts.push(local);
    bars.push({
      day,
      label,
      red: row.red,
      amber: row.amber,
      tooltip: parts.length === 0 ? H.quietDayTip(label) : H.dayTip(label, parts),
      today: false,
      recorded: true,
    });
  }
  // Today: its failed and killed runs so far, then each cron's tone now (stalled red, late amber).
  const red = new Map<string, string>();
  const amber = new Map<string, string>();
  for (const j of week.today.jobs) red.set(j.job, H.DAY_WORDS[j.killed > 0 ? 'cutOff' : 'failed']);
  for (const cron of inputs.summary.crons) {
    if (red.has(cron.job)) continue;
    const word = readingOf(cron, inputs.now).liveness.state;
    if (word === 'stalled') red.set(cron.job, H.DAY_WORDS.stalled);
    else if (word === 'late') amber.set(cron.job, H.DAY_WORDS.late);
  }
  const parts = [
    ...[...red].map(([job, w]) => H.tipPart(titled(job), w)),
    ...[...amber].map(([job, w]) => H.tipPart(titled(job), w)),
  ];
  let localFailed = week.today.local.failed;
  let localStalled = week.today.local.stalled;
  for (const run of laptop) {
    if (run.at === null || run.at < today) continue;
    if (run.verdict.word === 'failed') localFailed++;
    else if (run.verdict.word === 'stalled') localStalled++;
  }
  const local = H.laptopPart(localFailed, localStalled);
  if (local !== '') parts.push(local);
  bars.push({
    day: today,
    label: H.TODAY,
    red: red.size + localFailed + localStalled,
    amber: amber.size,
    tooltip: parts.length === 0 ? H.quietDayTip(H.TODAY) : H.dayTip(H.TODAY, parts),
    today: true,
    recorded: true,
  });
  return bars;
}

/** How many bars: six days before today, and today. */
export const BAR_DAYS = 7;

// ── Heartbeats ─────────────────────────────────────────────────────────────────────────────────

/** An age split as a cell draws it: *41* *min*. */
export function ageParts(ms: number): { value: string; unit: string } {
  const [value = '0', unit = 'min'] = shortAge(ms).split(' ');
  return { value, unit };
}

const worstOf = (verdicts: readonly HealthVerdict[]): HealthVerdict =>
  verdicts.reduce<HealthVerdict>((w, v) => worseHealth(w, v), healthVerdict('notRecorded'));

/** The worst of a family's verdicts, where *not recorded yet* ranks under everything recorded. */
function familyTone(verdicts: readonly HealthVerdict[]): HealthTone {
  const recorded = verdicts.filter((v) => v.word !== 'notRecorded');
  if (recorded.length === 0) return 'quiet';
  return worstOf(recorded).tone;
}

/** What isn't on time in a family: *1 late*, *2 failed · 1 late*. */
function troubleOf(verdicts: readonly HealthVerdict[]): string | null {
  const parts = HEALTH_WORDS.filter((w) => {
    const tone = healthVerdict(w).tone;
    return tone === 'red' || tone === 'amber';
  })
    .map((w) => ({ w, count: verdicts.filter((v) => v.word === w).length }))
    .filter((p) => p.count > 0)
    .map((p) => H.cellTrouble(p.count, HEALTH_WORD_TAIL[p.w]));
  return parts.length === 0 ? null : parts.join(' · ');
}

/** The twelve cells: *On your machine*, then each family. */
export function heartbeatsOf(
  inputs: HealthPageInputs,
  laptop: readonly LaptopRun[],
): HeartbeatCellView[] {
  return HEALTH_HEARTBEAT_CELLS.map((cell): HeartbeatCellView => {
    if (cell === 'onYourMachine') {
      const dated = laptop.filter((r) => r.at !== null);
      const newest = dated.reduce<LaptopRun | null>(
        (n, r) => (n === null || (r.at as number) > (n.at as number) ? r : n),
        null,
      );
      const lastAt = newest?.at ?? null;
      return {
        cell,
        title: H.ON_YOUR_MACHINE,
        lastAt,
        age: lastAt === null ? null : ageParts(inputs.now - lastAt),
        tone: familyTone(laptop.map((r) => r.verdict)),
        trouble: troubleOf(laptop.map((r) => r.verdict)),
        detail: newest === null ? H.NO_RUN_LISTED : newest.title,
      };
    }
    const crons = inputs.summary.crons.filter((c) => c.family === cell);
    const verdicts = crons.map((c) => readingOf(c, inputs.now).verdict);
    const ticks = crons.map(lastTickOf).filter((t): t is number => t !== null);
    const lastAt = ticks.length === 0 ? null : Math.max(...ticks);
    const fastest = crons.reduce<HealthCronView | null>(
      (f, c) =>
        f === null || cronSchedulePeriodMs(c.schedule) < cronSchedulePeriodMs(f.schedule) ? c : f,
      null,
    );
    const sparse = crons.length > 0 && crons.every((c) => c.record === 'sparse');
    return {
      cell,
      title: HEALTH_FAMILY_TITLE[cell],
      lastAt,
      age: lastAt === null ? null : ageParts(inputs.now - lastAt),
      tone: familyTone(verdicts),
      trouble: troubleOf(verdicts),
      detail:
        lastAt === null
          ? H.NO_TICK_YET
          : sparse
            ? H.WITHIN_THE_HOUR
            : fastest === null
              ? H.NO_TICK_YET
              : scheduleWords(fastest.schedule),
    };
  });
}

// ── Quotas ─────────────────────────────────────────────────────────────────────────────────────

export function quotasOf(inputs: HealthPageInputs): QuotaCellView[] {
  const today: MeterTodayView | null =
    inputs.openMeteoToday === undefined
      ? null
      : ({ weighted: inputs.openMeteoToday } as unknown as MeterTodayView);
  const meter = meterFacts(today, inputs.openMeteoHistory, null, OPEN_METEO_FREE_PER_DAY);
  const history = inputs.meters?.ors.history ?? [];
  return [
    { id: 'openMeteo', today: meter.today, meter },
    {
      id: 'ors',
      today: inputs.meters === undefined ? null : inputs.meters.ors.today,
      busiest: history.length === 0 ? null : Math.max(...history.map((h) => h.calls)),
    },
    {
      id: 'fly',
      machineMinutes: inputs.meters?.fly.machineMinutes ?? null,
      season: inputs.meters?.fly.season ?? null,
      read: inputs.meters !== undefined,
    },
  ];
}

// ── Every job ──────────────────────────────────────────────────────────────────────────────────

/** Every cron by family (core's table's order), *On your machine* first. */
export function familiesOf(
  inputs: HealthPageInputs,
  laptop: readonly LaptopRun[],
): EveryJobFamily[] {
  const byJob = new Map(inputs.summary.crons.map((c) => [c.job, c]));
  const families: EveryJobFamily[] = [];
  if (laptop.length > 0) {
    families.push({
      family: 'onYourMachine',
      title: H.ON_YOUR_MACHINE,
      to: null,
      rows: laptop.map((r) => ({
        key: r.key,
        title: r.title,
        schedule: H.BY_HAND,
        verdict: r.verdict,
        lastAt: r.at,
        link: { kind: 'page', family: 'onYourMachine', to: r.to },
      })),
    });
  }
  for (const family of HEALTH_FAMILIES) {
    const rows: EveryJobRow[] = [];
    for (const job of healthFamilyJobs(family)) {
      const cron = byJob.get(job);
      // A cron the registry no longer has isn't drawn.
      if (cron === undefined) continue;
      rows.push({
        key: job,
        title: cron.title,
        schedule: scheduleWords(cron.schedule),
        verdict: readingOf(cron, inputs.now).verdict,
        lastAt: lastTickOf(cron),
        link: rowLinkOf(job),
      });
    }
    if (rows.length === 0) continue;
    families.push({ family, title: HEALTH_FAMILY_TITLE[family], to: familyPageOf(family), rows });
  }
  return families;
}

/**
 * The table's two columns: families in order, the first column taking families until it holds at
 * least half the rows (a family's head counted as a row), so neither runs far past the other.
 */
export function splitColumns<T extends { rows: readonly unknown[] }>(
  families: readonly T[],
): [T[], T[]] {
  const weight = (f: T) => f.rows.length + 2;
  const total = families.reduce((s, f) => s + weight(f), 0);
  const left: T[] = [];
  let held = 0;
  for (const f of families) {
    if (held >= total / 2) break;
    left.push(f);
    held += weight(f);
  }
  return [left, families.slice(left.length)];
}

/**
 * A row's last run as the table writes it (the board's column): *41 min* under an hour, the clock
 * today (*13:52*), the weekday and clock this past week (*Sat 22:14*), the date before (*10 Aug*) —
 * in the viewer's zone, never wrapping.
 */
export function lastRunWords(at: number | null, now: number, timeZone?: string): string {
  if (at === null) return '—';
  if (now - at < HOUR) return shortAge(now - at);
  const day = (x: number) =>
    new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone }).format(x);
  const time = clock(at, timeZone);
  if (day(at) === day(now)) return time;
  if (now - at < 6 * DAY) {
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(at);
    return `${weekday} ${time}`;
  }
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at);
}

// ── The page ───────────────────────────────────────────────────────────────────────────────────

/** The page at `now`. */
export function healthPageOf(inputs: HealthPageInputs): HealthPageView {
  const laptop = laptopRunsOf(inputs);
  const rows = needsALookOf(inputs);
  return {
    cronCount: inputs.summary.crons.length,
    byHand: laptop.length,
    counts: {
      needsHand: rows.filter((r) => r.verdict.tone === 'red').length,
      retrying: rows.filter((r) => r.verdict.tone === 'amber').length,
    },
    callouts: calloutsOf(rows),
    needsALook: rows,
    bars: barsOf(inputs, laptop),
    barsFailed: inputs.week === undefined && inputs.weekFailed === true,
    heartbeats: heartbeatsOf(inputs, laptop),
    quotas: quotasOf(inputs),
    families: familiesOf(inputs, laptop),
  };
}
