/**
 * What each Home block draws, and the adapters from the reads that serve it:
 *
 * - `console.overview` → the Inbox and People cards (every lane counted through an index, capped);
 * - `waterBodies.reviewQueueCounts` and `console.corpusCounts` → the Corpus card;
 * - `machineryHealth.summary` → the Machinery card (admins): every cron by the one state rule;
 * - `moderation.listActions` and `console.systemFeed` → the audit feed, people's and the machine's.
 *
 * - `ledger.totals` (the Overview's own, admins only) → the cost block (`costFromTotals`).
 *
 * What no read carries yet — the feed's target names — stays `null`, drawn *Not recorded yet*; so
 * does the cost block while nothing is entered in the ledger.
 */

import type { api } from '@skating/convex/api';
import {
  cronLiveness,
  cronOpenRunAt,
  HEALTH_WORD_TONE,
  HEALTH_WORDS,
  type HealthWord,
  LEDGER_GROUPS,
  LEDGER_METERS,
  LEDGER_PROVIDERS,
  type LedgerGroup,
  type LedgerMeterKey,
  type LedgerProviderKey,
  type LedgerUse,
  ledgerGroupOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  type RunListing,
  STRAVA_GATE_WORDS,
  WATCH_WORDS,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import { shortAge } from '@/lib/ages';

import type { CorpusPassView } from '../corpus/corpusTypes';
import {
  passGroupView,
  passOverdue,
  passRowPlace,
  passRowTone,
  passRowValue,
} from '../corpus/pass/passModel';
import { TASK_LANES } from '../corpus/taskLanes';
import { cronAtOf } from '../machinery/crons/cronModel';
import { machineryCounts } from '../machinery/frame/healthFrame';
import { centsWords } from '../machinery/frame/ledgerFrame';
import type { LedgerTotalsView } from '../machinery/ledger/ledgerTypes';
import { meterLimitFacts, meterMonthUnits } from '../machinery/ledgerLimits';
import { meterLimits, meterOf } from '../machinery/weather/weatherWords';
import {
  type AuditAction,
  type AuditTarget,
  actorWords,
  eraseWords,
  INBOUND_REOPEN_WORDS,
  isInboundReopen,
  isOwnResolve,
  liftWords,
  OWN_RESOLVE_WORDS,
} from '../shell/actionLabels';

import { type Count, DAY, feedWhen, sumCounts } from './overviewModel';

const HOUR = DAY / 24;

/** `console.overview`, as the server returns it. */
export type ConsoleOverview = FunctionReturnType<typeof api.console.overview>;
/** `waterBodies.reviewQueueCounts`, as the server returns it. */
export type ReviewQueueCounts = FunctionReturnType<typeof api.waterBodies.reviewQueueCounts>;
/** `console.corpusCounts`, as the server returns it. */
export type CorpusCounts = FunctionReturnType<typeof api.console.corpusCounts>;
/** One `moderation.listActions` row. */
export type ActionRow = FunctionReturnType<typeof api.moderation.listActions>[number];
/** One `console.systemFeed` row: something the machine did. */
export type SystemFeedRow = FunctionReturnType<typeof api.console.systemFeed>[number];
/** `machineryHealth.summary`: every cron's reading by the one state rule, and the two counts. */
export type HealthSummary = FunctionReturnType<typeof api.machineryHealth.summary>;
/** One cron in it. */
export type HealthSummaryCron = HealthSummary['crons'][number];
/** The newest listed corpus run, as `summary` sends it with `corpus: true`. */
export type HealthCorpus = NonNullable<HealthSummary['corpus']>;

// ── Inbox ────────────────────────────────────────────────────────────────────────────────────

/** The Inbox's lanes, in the Inbox's own order (safety first). */
export const INBOX_LANES = [
  'safety',
  'accessReports',
  'requests',
  'placesAsked',
  'drawnBodies',
  'contentFlags',
  'support',
] as const;
export type InboxLane = (typeof INBOX_LANES)[number];

export const INBOX_LANE_LABEL: Record<InboxLane, string> = {
  safety: 'Safety',
  accessReports: 'Access reports',
  requests: 'Requests',
  placesAsked: 'Places asked',
  drawnBodies: 'Drawn bodies',
  contentFlags: 'Content flags',
  support: 'Support',
};

export interface InboxCardData {
  /** Each lane's count; `null` for a lane this viewer can't open (support, for a moderator). */
  lanes: Record<InboxLane, Count | null>;
  /** When the oldest open item was filed. */
  oldestOpenAt: number | null;
  /**
   * When the median open item was filed — aged on the reader's clock, so the foot keeps up between
   * reads. `null` with nothing open, or when the server's read of a lane stopped short.
   */
  medianOpenedAt: number | null;
  /** The Inbox's backfill hasn't concluded: the counts may be short, so the card draws none. */
  pending: boolean;
}

export function inboxFromOverview(inbox: ConsoleOverview['inbox']): InboxCardData {
  return {
    lanes: {
      safety: inbox.safety,
      accessReports: inbox.accessReports,
      requests: inbox.requests,
      placesAsked: inbox.placesAsked,
      drawnBodies: inbox.drawnBodies,
      contentFlags: inbox.contentFlags,
      support: inbox.support,
    },
    oldestOpenAt: inbox.oldestOpenAt,
    medianOpenedAt: inbox.medianOpenedAt,
    pending: inbox.pending,
  };
}

/** The heading's Inbox figure: the open total, `pending` while the backfill runs, 0 while loading. */
export function inboxHeadCount(data: InboxCardData | undefined): Count | 'pending' {
  if (data === undefined) return { count: 0, capped: false };
  return data.pending ? 'pending' : inboxTotal(data);
}

/** Everything open in the Inbox the viewer can see. */
export function inboxTotal(data: InboxCardData): Count {
  return sumCounts(INBOX_LANES.map((lane) => data.lanes[lane]));
}

// ── Corpus ───────────────────────────────────────────────────────────────────────────────────

export const CORPUS_TASKS = [
  'duplicates',
  'nameConflicts',
  'classConflicts',
  'orphanBays',
  'chordRefits',
  'placeNames',
  'preIcePass',
  'enrichment',
] as const;
export type CorpusTask = (typeof CORPUS_TASKS)[number];

/**
 * **The Pre-Season Pass's row** (B01-7d, GR38, GR43): the season's pass as `corpusTasks.lanes` serves
 * it, drawn as the sidebar draws it — its words (the dressed line, or the collapsed line's long form:
 * *3 of 10 decided*, *Being computed*, *Done 14 Sep*, *Nothing to decide*), its tone (red where a run
 * didn't start or finish, amber while it waits on a person), where it opens (its first lane with an
 * open task; once done, the first lane's decisions), and whether the status bar names it (from 1
 * October while it waits). A hidden pass has no row (`null`).
 */
export type PreIcePass = {
  value: string;
  tone: 'bad' | 'warn' | 'default';
  lane: string;
  tab: string | null;
  overdue: boolean;
};

/** The pass's row from the lanes read's pass and the pass lanes' open counts, at `now`. */
export function preIcePassOf(
  pass: CorpusPassView | null | undefined,
  open: Readonly<Record<'recurrence' | 'promotion', number>>,
  now: number,
  timeZone?: string,
): PreIcePass | null {
  const group = passGroupView(pass, timeZone);
  const value = passRowValue(group);
  if (value === null) return null;
  const place = passRowPlace(group, open);
  return {
    value,
    tone: passRowTone(group),
    lane: TASK_LANES[place.lane].id,
    tab: place.tab,
    overdue: passOverdue(pass, now),
  };
}

export interface CorpusCardData {
  duplicates: Count;
  /** The Name conflicts lane's open tasks (`corpusTasks.lanes`): exact, as the lane counts them. */
  nameConflicts: Count;
  /** The Class conflicts lane's open tasks (`corpusTasks.lanes`): a `class-conflict` each. */
  classConflicts: Count;
  orphanBays: Count;
  /**
   * The Chord re-fits lane's open tasks (`corpusTasks.lanes`, B01-7c); `null` while the server is
   * still filing its tasks (no reason row stands in for them).
   */
  chordRefits: Count | null;
  /** The Place names lane's open names (`corpusTasks.lanes`, B01-7c); `null` likewise. */
  placeNames: Count | null;
  /** The season's Pre-Season Pass (`corpusTasks.lanes`' pass, B01-7d); `null`: no row (hidden, unread). */
  preIcePass: PreIcePass | null;
  /** Bodies awaiting elevation, wind or depth; `null` until a read counts them. */
  enrichment: Count | null;
  /** When the last corpus campaign ran. */
  campaignAt: number | null;
}

/** The parts of the Corpus card the intake reasons don't carry (`console.corpusCounts`). */
export type CorpusExtras = Pick<
  CorpusCardData,
  'chordRefits' | 'placeNames' | 'preIcePass' | 'enrichment' | 'campaignAt'
>;

const NO_EXTRAS: CorpusExtras = {
  chordRefits: null,
  placeNames: null,
  preIcePass: null,
  enrichment: null,
  campaignAt: null,
};

/** The Corpus task lanes' open counts (`corpusTasks.lanes`), as the card takes them. */
export type CorpusTaskOpen = {
  duplicates: number;
  nameConflicts: number;
  classConflicts: number;
  orphanBays: number;
  chordRefits: number;
  placeNames: number;
};

/**
 * The intake reasons, folded into the Corpus card's tasks the way the Corpus mode lists them:
 * both duplicate reasons are one *Duplicates* lane. The dissent bodies (`class-dissent`) have no row
 * since the old review page retired without a lane (B01-7b): they say so on their Body console. A
 * built lane counts from its tasks (`tasks`, the lanes read's
 * open counts — the same figures the Corpus sidebar draws: Duplicates counts pairs, B01-7b);
 * without them (the server still filing its tasks), the reason's rows — bodies, not pairs, which
 * the card says only until the lanes are filed. Chord re-fits and Place names (B01-7c) count only
 * from the lanes — no reason row holds them — so they are left out until the lanes are filed.
 * `extras` is what else `console.corpusCounts` carries (its dedup queue's count went with the old
 * index page, B01-7b; its re-fit and place-name counts with B01-7c).
 */
export function corpusFromReviewCounts(
  counts: ReviewQueueCounts,
  extras: Partial<CorpusExtras> = {},
  tasks: CorpusTaskOpen | null = null,
): CorpusCardData {
  const at = (reason: string): Count | null => counts[reason] ?? null;
  const exact = (count: number): Count => ({ count, capped: false });
  return {
    duplicates:
      tasks === null
        ? sumCounts([at('duplicate-candidate'), at('same-source-duplicate')])
        : exact(tasks.duplicates),
    nameConflicts: tasks === null ? sumCounts([at('name-conflict')]) : exact(tasks.nameConflicts),
    classConflicts:
      tasks === null ? sumCounts([at('class-conflict')]) : exact(tasks.classConflicts),
    orphanBays: tasks === null ? sumCounts([at('bay-without-parent')]) : exact(tasks.orphanBays),
    ...NO_EXTRAS,
    ...extras,
    ...(tasks === null
      ? {}
      : { chordRefits: exact(tasks.chordRefits), placeNames: exact(tasks.placeNames) }),
  };
}

/**
 * `console.corpusCounts` as the Corpus card's extras — never its re-fit and place-name counts, which
 * the lanes' read gives now (B01-7c; the server drops them), nor its pass (always `null`, and deleted
 * with B01-7d: the pass's row reads the lanes' pass, `preIcePassOf`).
 */
export function corpusExtrasFrom(
  counts: Pick<CorpusCounts, 'enrichment' | 'campaignAt'>,
): Omit<CorpusExtras, 'chordRefits' | 'placeNames' | 'preIcePass'> {
  return {
    enrichment: counts.enrichment,
    campaignAt: counts.campaignAt,
  };
}

// ── Machinery ────────────────────────────────────────────────────────────────────────────────

/**
 * A job's word: core's state rule (`HealthWord`). Red won't come right without a person (stalled,
 * cut off, failed three times running, parked work); amber is late or retrying on its own (late,
 * retrying, retried); running is live; ok is quiet; not recorded yet hasn't ticked since recording
 * began.
 */
export type JobState = HealthWord;

export interface JobRow {
  id: string;
  name: string;
  state: JobState;
  /** When it last did what its word is about (`jobWhen` writes it); `null` if nothing is recorded. */
  at: number | null;
  /** The run the row stands for (a laptop run): the row opens its page in Machinery. */
  runId?: string;
  /** The page a laptop run lists on, when it isn't Corpus (an enrichment run opens Enrichment). */
  listedIn?: 'enrichment';
  /**
   * The cron the row stands for, by its registry name: the row opens where that cron is looked after
   * (its family's built page, else Health's runs drawer on it — `overviewLinks.cronPath`, Ma96).
   */
  job?: string;
}

export interface MachineryCardData {
  /** The worst jobs first, at most {@link CARD_ROWS}. */
  jobs: JobRow[];
  /** How many more jobs the card leaves out. */
  more: number;
  /** Whether every job left out is on time or running. */
  moreAllOk: boolean;
  /**
   * The two counts: *needs a hand* (red) and *retrying* on its own (amber) — the summary's over the
   * crons, and the laptop runs' tones with them (the corpus run's and the enrichment run's).
   */
  counts: { needsHand: number; retrying: number };
}

/** How many jobs the card draws: the worst first, then *And N more*. */
export const CARD_ROWS = 5;

/**
 * `machineryHealth.summary` (asked with `corpus: true`) as the card draws it: every cron, and the
 * newest corpus run Machinery lists (a laptop campaign or a by-hand pass, as the card has always
 * drawn it), worst first by core's `HEALTH_WORDS` (the registry's order among equals, the corpus run
 * after the crons), five rows and *And N more*; the counts the summary's, with the corpus run's tone
 * added. A summary that answers no crons is `null`: *Not recorded yet*, never "every job is listed".
 * Each cron's word is the server's verdict at the summary's `answeredAt`, and its time is dated as
 * the cron cards date it, at that same instant.
 */
export function machineryFromSummary(read: HealthSummary): MachineryCardData | null {
  if (read.crons.length === 0) return null;
  const corpus = read.corpus ?? null;
  const all: JobRow[] = read.crons.map((cron) => jobRowOf(cron, read.answeredAt));
  if (corpus !== null) {
    all.push({
      id: 'corpus',
      name: corpus.label,
      state: corpus.verdict.word,
      at: corpus.at,
      runId: corpus.runId,
    });
  }
  // The newest enrichment run, counted with the crons by the frame's one count, has its row too.
  const enrichment = read.enrichment ?? null;
  if (enrichment !== null) {
    all.push({
      id: 'enrichment',
      name: enrichment.label,
      state: enrichment.verdict.word,
      at: enrichment.at,
      runId: enrichment.runId,
      listedIn: 'enrichment',
    });
  }
  const rows = all
    .map((row, i) => ({ row, i }))
    .sort(
      (a, b) => HEALTH_WORDS.indexOf(a.row.state) - HEALTH_WORDS.indexOf(b.row.state) || a.i - b.i,
    )
    .map(({ row }) => row);
  const shown = rows.slice(0, CARD_ROWS);
  const left = rows.slice(CARD_ROWS);
  return {
    jobs: shown,
    more: left.length,
    // A job not run on this deployment (B07 §2.3) is no trouble: it doesn't spoil *all ok*.
    moreAllOk: left.every(
      (r) => r.state === 'ok' || r.state === 'running' || r.state === 'notRunHere',
    ),
    // The frame's one count (the rail badge's and the Health lane's): the crons' and the laptop runs'.
    counts: machineryCounts(read) ?? read.counts,
  };
}

/** A cron as the card draws it: its title, the verdict's word, and when, at the summary's instant. */
function jobRowOf(cron: HealthSummaryCron, at: number): JobRow {
  const liveness = cronLiveness(cron.inputs, cron.schedule, at);
  const open = cronOpenRunAt(cron.openRun, at);
  return {
    id: cron.job,
    job: cron.job,
    name: cron.title,
    state: cron.verdict.word,
    at: cronAtOf(cron.verdict.word, liveness, cron.lastRun, open, cron.facts),
  };
}

/** Whether a job's word is red: it won't come right without a person. */
export const needsHand = (state: JobState) => HEALTH_WORD_TONE[state] === 'red';

/**
 * When a job row says it last ran: minutes under an hour ("41 min", "3 min" — and for a stalled
 * run, how long it has been quiet), the clock today ("04:12"), the weekday and time this past week
 * ("Fri 22:14"), the date before that — in the reader's zone. A job that never ran says a dash.
 */
export function jobWhen(at: number | null, now: number): string {
  if (at === null) return '—';
  return now - at < HOUR ? shortAge(now - at) : feedWhen(at, now);
}

/**
 * How many jobs need a hand, for the heads row: every red one (stalled, failed three times running,
 * cut off, holding parked work, a laptop run that failed or stalled) — the card's *needs a hand*.
 * Machinery unread, withheld or loading says none needs a hand — and none is said to be fine.
 */
export function machineryNeedsHand(
  data: MachineryCardData | 'withheld' | null | undefined,
): number {
  if (!data || data === 'withheld') return 0;
  return data.counts.needsHand;
}

// ── People ───────────────────────────────────────────────────────────────────────────────────

export interface PeopleCardData {
  admins: Count;
  moderators: Count;
  newThisWeek: Count;
  suspended: Count;
  /** When the soonest live suspension ends. */
  nextSuspensionEnds: number | null;
  banned: Count;
  flaggedPeople: Count;
  /** Open appeals; `null` for a viewer who can't read support. */
  appealsOpen: Count | null;
  leaving: Count;
  /** Everyone with an account (the 6-hourly rollup); `null` until it has run. */
  totalUsers: Count | null;
  /**
   * The People backfills not yet finished after a deploy: while `rows` is, every figure but
   * `totalUsers` may be wrong (not merely a floor); while `flagSubjects` is, `flaggedPeople` may be.
   * The card says so instead of a number.
   */
  pending: ConsoleOverview['people']['pending'];
}

export function peopleFromOverview(people: ConsoleOverview['people']): PeopleCardData {
  return people;
}

// ── Cost ─────────────────────────────────────────────────────────────────────────────────────

/** The Overview's cost groups, in the block's order (core's `LEDGER_GROUPS`). */
export const COST_GROUPS = LEDGER_GROUPS;

/** Each group's word on the block. */
export const COST_GROUP_LABEL: Readonly<Record<LedgerGroup, string>> = {
  hosting: 'Hosting',
  ai: 'AI',
  compute: 'Compute',
  tooling: 'Tooling',
};

export interface CostService {
  /** A group (`hosting`, …) or a meter with a typed free limit (`open-meteo`, …). */
  id: string;
  /** Who bills it ("Convex · Vercel · Cloudflare"), or the meter's provider. */
  label: string;
  /** What it has cost this season ("$70.00"), or `null` for a free tier. */
  amount: string | null;
  /** The sub-line ("$1.78 this month", "2.4 of 10 GB free"). */
  sub: string;
  /** How near its typed free limit it runs (in the meter's units); only where one is typed. */
  /** A typed limit and its figure; `tone` is `limitTone`'s (the ledger, Health and Weather agree). */
  meter?: { value: number; max: number; tone: 'default' | 'warn' | 'bad'; label: string };
}

export interface CostMonth {
  /** The month's first instant (UTC), for its name and the hover plate. */
  at: number;
  /** What the month counted, in cents (an invoice where there is one, else the estimate). */
  cents: number;
  /** The month split by core's groups (they add to `cents`), for the stacked bar. */
  hosting: number;
  ai: number;
  compute: number;
  tooling: number;
}

export interface CostData {
  /** This season so far ("$75.80"), or `null` while nothing is invoiced or priced. */
  total: string | null;
  /** "$70.00 invoiced · $5.80 estimated", or that nothing is entered yet. */
  totalSub: string;
  /** Each group with spend this season, then each meter with a typed free limit. */
  services: CostService[];
  /** The last three full months of the season and this one, oldest first; `null` with no spend. */
  months: CostMonth[] | null;
  /** When the rollup last changed a month row (*Last changed hh:mm*), `null` for never. */
  changedAt: number | null;
}

/**
 * The block's state: `undefined` while the read loads, `null` while nothing is entered (*Not recorded
 * yet*), `'withheld'` for a viewer without `machinery.read` (nothing read, nothing drawn), `'failed'`
 * for a read that failed with nothing held (its toast is said; the place stays empty, no zero).
 */
export type CostState = CostData | null | undefined | 'withheld' | 'failed';

/** The words the cost block draws (relaxed, sub-lines capitalized; the copy pass may tune them). */
export const COST_WORDS = {
  nothingYetSub: 'No invoice or price entered yet',
  thisMonth: (d: string) => `${d} this month`,
  nothingThisMonth: 'Nothing this month',
  split: (invoiced: string, estimated: string) => `${invoiced} invoiced · ${estimated} estimated`,
  mayBeShort: 'may be short',
  lastChanged: (clock: string) => `Last changed ${clock}`,
} as const;

/** A ledger column's provider and use (`other:<use>:<name>` for an *Other* bill). */
function columnOf(column: string): {
  provider: LedgerProviderKey;
  use: LedgerUse | null;
  name: string;
} {
  if (column.startsWith('other:')) {
    const [, use = 'tooling', ...name] = column.split(':');
    return { provider: 'other', use: use as LedgerUse, name: name.join(':') };
  }
  const provider = column as LedgerProviderKey;
  return { provider, use: null, name: LEDGER_PROVIDERS[provider]?.label ?? column };
}

/** A column's words: the provider's label, or an *Other* bill's own name. */
function columnLabel(column: string): string {
  const c = columnOf(column);
  return c.provider === 'other' ? c.name.charAt(0).toUpperCase() + c.name.slice(1) : c.name;
}

/** The group a ledger column lands in, by core's map (`ledgerGroupOf`). */
export function costGroupOf(column: string): LedgerGroup {
  const c = columnOf(column);
  return ledgerGroupOf(c.provider, c.use);
}

/** The words a meter's provider goes by on the block. */
const meterLabel = (meter: LedgerMeterKey) =>
  meter === 'r2' ? 'R2' : LEDGER_PROVIDERS[LEDGER_METERS[meter].provider].label;

/**
 * The cost block from the Overview's own `ledger.totals` read — every dollar the server's, in integer
 * cents, only formatted here:
 *
 * - **Nothing entered** (no invoice, no price, no typed limit): `null`, *Not recorded yet* — never
 *   zeros.
 * - **The season**: its counted total, *invoiced · estimated* under it (*may be short* when the season
 *   holds more invoices than the read takes).
 * - **Services**: each group with spend this season, by core's group map, its providers named and
 *   its share this month under it; then each meter with a typed free limit the block can measure —
 *   a month's against the month so far, a stored one against the newest level. A day's (or finer)
 *   needs today's count, which the Overview doesn't read: Health and Weather draw those.
 * - **By month**: the last three full months of the season and this one, each its counted cents
 *   split by core's groups (`totals.byMonthGroup`), stacked.
 */
export function costFromTotals(view: LedgerTotalsView, now: number): CostData | null {
  const totals = view.totals;
  if (totals === null && view.limits.length === 0) return null;
  const current = ledgerMonthOf(now);
  const services: CostService[] = [];
  if (totals !== null) {
    for (const group of COST_GROUPS) {
      const columns = totals.byColumn.filter((c) => c.cents > 0 && costGroupOf(c.column) === group);
      if (columns.length === 0) continue;
      const cents = columns.reduce((s, c) => s + c.cents, 0);
      const month = view.thisMonth
        .filter((c) => c.counted !== null && costGroupOf(c.column) === group)
        .reduce((s, c) => s + c.countedCents, 0);
      services.push({
        id: group,
        label: columns.map((c) => columnLabel(c.column)).join(' · '),
        amount: centsWords(cents),
        sub: month > 0 ? COST_WORDS.thisMonth(centsWords(month)) : COST_WORDS.nothingThisMonth,
      });
    }
  }
  for (const limit of view.limits) {
    const label = meterLabel(limit.meter);
    const so = meterMonthUnits(view.metersThisMonth, limit.meter);
    // The figure by the meter's measure, as the ledger's Free tiers and Health hold it: a sum meter's
    // month so far, a level meter's newest reading — never one standing in for the other.
    const level = LEDGER_METERS[limit.meter].measure === 'level';
    const facts = meterLimitFacts(view.limits, limit.meter, level ? { stored: so } : { month: so });
    // Only a limit the block can measure: a day's (or finer) needs today's count, which the Overview
    // doesn't read — Health and Weather draw those — so it isn't restated here in words alone.
    if (facts.kind !== 'bar') continue;
    services.push({
      id: limit.meter,
      label,
      amount: null,
      sub: meterOf(facts) ?? '',
      meter: {
        value: facts.value,
        max: facts.units,
        tone: facts.tone,
        label: meterLimits(label, facts),
      },
    });
  }
  const months =
    totals === null
      ? null
      : totals.byMonth
          .filter((m) => m.month <= current)
          .slice(-4)
          .map((m) => {
            const part = (group: LedgerGroup) =>
              totals.byMonthGroup.find((g) => g.month === m.month && g.group === group)?.cents ?? 0;
            return {
              at: ledgerMonthStartMs(m.month),
              cents: m.cents,
              hosting: part('hosting'),
              ai: part('ai'),
              compute: part('compute'),
              tooling: part('tooling'),
            };
          });
  const sub =
    totals === null
      ? COST_WORDS.nothingYetSub
      : COST_WORDS.split(centsWords(totals.invoicedCents), centsWords(totals.estimatedCents));
  return {
    total: totals === null ? null : centsWords(totals.countedCents),
    totalSub: view.invoicesTruncated ? `${sub} · ${COST_WORDS.mayBeShort}` : sub,
    services,
    months,
    changedAt: view.computedAt,
  };
}

/** The block's state from the Overview's `useLedgerTotalsRead`. */
export function costOf(
  read: { totals: LedgerTotalsView | undefined; failed?: true; withheld?: true },
  now: number,
): CostState {
  if (read.withheld) return 'withheld';
  if (read.totals === undefined) return read.failed ? 'failed' : undefined;
  return costFromTotals(read.totals, now);
}

// ── Audit feed ───────────────────────────────────────────────────────────────────────────────

/** Where a feed row's target lives, for the link the integrator renders. */
export interface FeedTarget {
  type: string;
  id: string;
  /** The target's name ("Mascoma Lake", "Rob Tremblay"); the type's word when no read names it. */
  label: string;
  /**
   * The body a target hangs on — a bay's, a landmark's, a put-in's, a lot's, an access alert's —
   * when the read names it (B01-7b): the row opens that body's console. Absent for a body itself
   * (its id is the target's), and for a read that doesn't name one.
   */
  bodyId?: string;
  /**
   * An import run's page (`importRun` rows the machine's feed sends): the Machinery page it lists
   * on, or `null` for a campaign's own pass, which draws inside its campaign on Corpus. Absent where
   * the row doesn't say (a person's audit row on a run), which opens on Corpus.
   */
  listedIn?: RunListing | null;
}

export interface FeedRow {
  id: string;
  at: number;
  /** Who did it; `null` for the machine. */
  actor: string | null;
  /** The script or agent they did it through, read "Teagan via seed-destinations" (D256). */
  via?: string;
  /** What was done, from the operator's side ("Declined request"). */
  action: string;
  target: FeedTarget;
}

/**
 * Every verb the audit table can hold, written as a person would say it, in the past tense. Typed
 * over the table's own union (as History's sentences are, `shell/actionLabels`), so a verb added on
 * the server without its words fails to compile rather than reaching the feed as "Grant ledger
 * editor".
 */
const ACTION_WORDS: Record<AuditAction, string> = {
  hide: 'Hid',
  remove: 'Removed',
  restore: 'Restored',
  author_delete: 'Deleted their own',
  overturn_verdict: 'Overturned verdict',
  erase: 'Erased',
  ban: 'Banned',
  suspend: 'Suspended',
  unban: 'Reinstated',
  merge_waterbody: 'Merged body',
  unmerge_waterbody: 'Unmerged body',
  approve_waterbody: 'Approved drawn body',
  reject_waterbody: 'Rejected drawn body',
  set_curated_boost: 'Set curated boost',
  set_reference_links: 'Set reference links',
  set_aliases: 'Set aliases',
  set_class: 'Set class',
  set_moderator_towns: 'Pinned towns',
  set_included_by_request: 'Changed kept by request',
  set_standing: 'Set standing',
  activate_body: 'Activated body',
  demote_body: 'Made body dormant',
  approve_request: 'Approved request',
  decline_request: 'Declined request',
  set_put_in: 'Placed put-in',
  resolve_flag: 'Actioned flag',
  dismiss_flag: 'Dismissed flag',
  grant_role: 'Granted role',
  revoke_role: 'Revoked role',
  grant_ledger_editor: 'Gave ledger editing',
  revoke_ledger_editor: 'Took ledger editing',
  grant_expensive_runs: 'Gave expensive runs',
  revoke_expensive_runs: 'Took expensive runs',
  invite_to_strava: STRAVA_GATE_WORDS.labelInvited,
  withdraw_strava_invite: STRAVA_GATE_WORDS.labelWithdrawn,
  invite_to_watch: WATCH_WORDS.labelInvited,
  withdraw_watch_invite: WATCH_WORDS.labelWithdrawn,
  change_name: 'Changed a name',
  set_posting_permission: 'Changed posting rights',
  promote_body_feature: 'Promoted hazard to feature',
  demote_body_feature: 'Demoted known feature',
  merge_hazards: 'Merged hazards',
  unmerge_hazards: 'Unmerged hazards',
  dismiss_duplicate: 'Kept bodies distinct',
  redup_bodies: 'Marked bodies duplicates again',
  suppress_recurrence: 'Suppressed recurring hazard',
  unsuppress_recurrence: 'Brought back recurring hazard',
  promote_recurrence: 'Promoted recurring hazard',
  set_weather_sample_points: 'Set weather sample points',
  set_lake_depth: 'Set depth',
  choose_depth_source: 'Chose depth source',
  update_body_feature_shape: 'Redrew known feature',
  set_imagery_override: 'Called a satellite pass',
  create_sub_area: 'Drew sub-area',
  redraw_sub_area: 'Redrew sub-area',
  rename_sub_area: 'Renamed sub-area',
  set_water_body_name: 'Chose name',
  set_parking_area: 'Set parking area',
  set_approach_kind: 'Set approach',
  pin_access_alert: 'Pinned access alert',
  unpin_access_alert: 'Unpinned access alert',
  retract_access_alert: 'Retracted access alert',
  // The Inbox's inverses (B01-5); wording for the copy pass.
  reopen_flag: 'Reopened flag',
  reopen_request: 'Reopened request',
  return_to_review: 'Returned drawn body to review',
  unretract_access_alert: 'Restored access alert',
  // Support (B01-5f, D284): a reply's row says it was written, never that it reached anyone.
  support_note: 'Added staff note',
  remove_support_note: 'Removed staff note',
  support_reply: 'Wrote email reply',
  cancel_support_reply: 'Canceled email reply before it was sent',
  resolve_ticket: 'Resolved ticket',
  reopen_ticket: 'Reopened ticket',
  delete_support_image: 'Deleted emailed image',
  erase_support_conversation: 'Erased support conversation',
  hold_support_conversation: 'Kept support conversation for a legal reason',
  lift_support_hold: 'Lifted legal hold',
  set_ticket_camera: 'Said which camera a conversation is about',
  // An accident report's two staff levers (D503).
  clear_rescue_words: 'Cleared who helped',
  hide_from_strip: 'Took report out of the strip',
  show_accident_outcome: 'Showed how everyone is',
  hide_accident_outcome: 'Stopped showing how everyone is',
  // T0 PLACEHOLDER (B01-5e): words for the copy pass; the photos slice's web builder settles it.
  purge_photo: 'Deleted photo file',
  author_resolve_access_alert: 'Said their pinned alert has cleared',
  set_posted_access: 'Set posted rules',
  set_satellite_imagery: 'Set satellite link',
  set_public_access: 'Ruled public access',
  create_landmark: 'Named landmark',
  edit_landmark: 'Edited landmark',
  promote_landmark: 'Promoted landmark',
  // The Corpus tasks' Keep (B01-7a): a name or class kept as recorded, and its undo. Words for
  // the copy pass.
  settle_review_reason: 'Kept as it is',
  unsettle_review_reason: 'Reopened a kept question',
  // B01-7c: a bay's re-fit settled; a place name dismissed, reopened, its lake set, its spellings
  // changed. Words for the copy pass.
  settle_refit: 'Settled a re-fit',
  dismiss_place_name: 'Dismissed a place name',
  reopen_place_name: 'Reopened a place name',
  set_place_name_lake: 'Set a place name’s lake',
  set_place_name_spellings: 'Changed a place name’s spellings',
  // B01-7d: the Pre-Season Pass's — a pin left hidden and its task reopened, a known feature back on
  // the map, a lake's patterns recomputed. Words for the copy pass.
  leave_hidden: 'Left a pin hidden',
  reopen_corpus_task: 'Reopened a pass task',
  reactivate_body_feature: 'Put a known feature back',
  recompute_recurrence: 'Recomputed patterns',
  // Machinery (B01-8a): a corpus run's mark, wait and stop, and each undo. Words for the copy pass.
  mark_run_failed: 'Marked run failed',
  reopen_run: 'Reopened run',
  wait_on_run: 'Waited on stalled run',
  stop_waiting_on_run: 'Stopped waiting on run',
  request_run_stop: 'Asked run to stop',
  withdraw_run_stop: 'Withdrew stop request',
  // Machinery › Imagery (B01-8b): start, pause and the three triggers. Words for the copy pass.
  start_imagery: 'Started imagery',
  pause_imagery: 'Paused imagery',
  poll_imagery: 'Checked catalogs',
  retry_failed_cuts: 'Retried failed cuts',
  retry_imagery_now: 'Retried imagery now',
  // Machinery › Weather (B01-8c): a cron run now by hand. Words for the copy pass.
  run_cron: 'Ran a cron now',
  // Machinery › Notifications (B01-8g-2): a test to oneself. Words for the copy pass.
  send_test_notification: 'Sent a test notification',
  // Machinery › Notifications › Groups (B08-3a): words for the copy pass.
  save_skating_group: 'Saved a skating group',
  delete_group_mail: 'Deleted archived group mail',
  // Machinery › Rollovers (B01-8h-2): words for the copy pass.
  dry_run_rollover: 'Ran a rollover dry run',
  resume_rollover_pass: 'Resumed the Pre-Season Pass',
  // Machinery › Cost ledger (B01-8f): invoices and rates. Words for the copy pass.
  add_invoice: 'Added invoice',
  change_invoice: 'Changed invoice',
  delete_invoice: 'Deleted invoice',
  restore_invoice: 'Restored invoice',
  set_rate: 'Set rate',
  withdraw_rate: 'Withdrew rate',
  note_rate: 'Changed rate note',
  // Lake cams (B10). Words for the copy pass.
  add_lake_cam: 'Added lake cam',
  edit_lake_cam: 'Edited lake cam',
  place_lake_cam: 'Placed lake cam',
  confirm_lake_cam: 'Confirmed lake cam’s place',
  take_down_lake_cam: 'Took down lake cam',
  put_back_lake_cam: 'Put back lake cam',
  restore_lake_cam: 'Brought back lake cam',
  hide_lake_cam: 'Hid lake cam',
  unhide_lake_cam: 'Stopped hiding lake cam',
  say_lake_cam_off: 'Said lake cam is off',
  say_lake_cam_on: 'Said lake cam is on',
  remove_lake_cam: 'Removed lake cam',
};

/**
 * `set_ice_color` → "Set ice color": the fallback for a verb this build has no words for — only a
 * server deployed ahead of the client can send one.
 */
export function verbWords(action: string): string {
  const words = action.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function actionWords(action: string): string {
  return (ACTION_WORDS as Partial<Record<string, string>>)[action] ?? verbWords(action);
}

/** A target type's word, for a row no read names. Typed over the table's union, as the verbs are. */
const TARGET_WORDS: Record<AuditTarget, string> = {
  report: 'Report',
  post: 'Post',
  comment: 'Comment',
  photo: 'Photo',
  user: 'Person',
  waterbody: 'Body',
  contentFlag: 'Flag',
  hazard: 'Hazard',
  bodyFeature: 'Known feature',
  waterBodySubArea: 'Sub-area',
  hazardRecurrence: 'Recurring hazard',
  putIn: 'Put-in',
  parkingArea: 'Parking area',
  accessAlert: 'Access alert',
  waterBodyRequest: 'Request',
  bodyLandmark: 'Landmark',
  lakeCam: 'Lake cam',
  corpusPlaceName: 'Place name',
  supportTicket: 'Support ticket',
  importRun: 'Import run',
  imagerySeason: 'Season imagery',
  cronJob: 'Cron',
  corpusTask: 'Pass task',
  ledgerInvoice: 'Invoice',
  ledgerRate: 'Rate',
  skatingGroup: 'Skating group',
};

/**
 * Staff are named by first name (the boards' rule); a skater acting on their own — an
 * `author_delete`, or their word that their own pinned access alert has cleared — is named in full. The
 * rule is the audit's one (`actorWords`), shared with a body's history.
 */
function actorName(row: ActionRow): string | null {
  return actorWords(row.actor, row.action);
}

/**
 * The machine's rows (`console.systemFeed`): no actor, which the feed draws as *system*, the way it
 * draws an automatic action; the verb and the target's name come from the server.
 */
export function feedFromSystem(rows: readonly SystemFeedRow[]): FeedRow[] {
  return rows.map((row) => ({ ...row, target: { ...row.target } }));
}

/** People's rows and the machine's, newest first, at most `limit`. */
export function mergeFeed(
  people: readonly FeedRow[],
  system: readonly FeedRow[],
  limit: number,
): FeedRow[] {
  return [...people, ...system].sort((a, b) => b.at - a.at).slice(0, limit);
}

/** The body a row's target hangs on, when the audit read names it (its `bodyId`, B01-7b). */
function bodyIdOf(row: ActionRow): string | null {
  return row.bodyId !== undefined && row.bodyId !== '' ? row.bodyId : null;
}

export function feedFromActions(rows: readonly ActionRow[]): FeedRow[] {
  return rows.map((row) => {
    const bodyId = bodyIdOf(row);
    return {
      id: row.id,
      at: row.createdAt,
      actor: actorName(row),
      ...(row.via !== undefined ? { via: row.via } : {}),
      action: isInboundReopen(row)
        ? INBOUND_REOPEN_WORDS
        : isOwnResolve(row)
          ? OWN_RESOLVE_WORDS
          : row.action === 'erase_support_conversation'
            ? eraseWords(row.metadata, actionWords(row.action))
            : row.action === 'lift_support_hold'
              ? liftWords(row.metadata, actionWords(row.action))
              : actionWords(row.action),
      target: {
        type: row.targetType,
        id: row.targetId,
        label:
          (TARGET_WORDS as Partial<Record<string, string>>)[row.targetType] ??
          verbWords(row.targetType),
        ...(bodyId !== null ? { bodyId } : {}),
      },
    };
  });
}

/** The Inbox card's foot: "Oldest open 4 d · median age 1.5 d", or nothing with nothing open. */
export function inboxFootAges(
  data: InboxCardData,
  now: number,
): { oldestMs: number; medianMs: number | null } | null {
  if (data.oldestOpenAt === null) return null;
  return {
    oldestMs: Math.max(0, now - data.oldestOpenAt),
    medianMs: data.medianOpenedAt === null ? null : Math.max(0, now - data.medianOpenedAt),
  };
}

/** The People card's suspension detail: one end date, or the soonest of several. */
export function suspensionDetail(
  suspended: Count,
  nextEnds: number | null,
  format: (at: number) => string,
): string | null {
  if (nextEnds === null || suspended.count === 0) return null;
  return suspended.count === 1 && !suspended.capped
    ? `until ${format(nextEnds)}`
    : `next ends ${format(nextEnds)}`;
}
