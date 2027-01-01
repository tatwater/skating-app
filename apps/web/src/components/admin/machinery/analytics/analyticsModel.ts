import type { api } from '@skating/convex/api';
import {
  ANALYTICS_COUNTS,
  ANALYTICS_ROLLUP_JOB,
  type AnalyticsJob,
  METRIC_FRESHNESS,
  METRIC_HOME,
  type MetricFreshness,
  type MetricFreshnessInput,
  type MetricKey,
  metricFreshnessOf,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_KINDS,
  ROLLUP_OUTSIDE_LINKS,
  type RollupLinkKind,
  type RollupScan,
  rollupLinkMetrics,
  rollupUnreportedLine,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { shortAge } from '@/lib/ages';
import { calendarWeekdayDayMonth } from '../../shell/timeWords';
import { shortWhen, tookWords } from '../crons/cronFormat';
import type { CronRunView } from '../crons/cronViews';
import {
  type FamilyCronContext,
  type FamilyCronState,
  type FamilyStatView,
  nextWords,
  totalWords,
} from '../family/familyModel';
import { lastTickOf } from '../health/healthModel';
import * as A from './analyticsWords';

/**
 * **Machinery › Analytics' reads, as the server types them** (B01-8h-1, D398–D405). The page is the
 * family scaffold (the five crons' list rows, details, runs pane and action bar, from the console's
 * one Health summary and `machineryFamily.days`/`today`) with two kinds of row of its own — *What we
 * track* above the crons and *By hand* below — and the rollup's detail, which adds the table of a
 * run's links. Its own reads (`machineryAnalytics.ts`, as #230 built them):
 *
 * - `catalog({})` — `{ metrics, lastRollup, coverage }`: every metric of core's `METRICS` in its
 *   order, each its newest row's UTC `date`, `updatedAt` and `digest` (core's `MetricDigest`:
 *   numbers only), `null`s for a metric never written; the newest rollup run's links
 *   (`lastRollup`: `{ startedAt, links, more }`, or `null` before the first recorded rollup); and
 *   the head's coverage figures (`date`, listed `bodies`, `states`; `null`s before the first
 *   sweep). The head and *What we track* (the route mounts it once, paced at ten minutes, and hands
 *   it to the tracking pane);
 * - `trend({ metric, day })` — `{ metric, days }`: the metric's rows for core's `METRIC_TREND_DAYS`
 *   (14) UTC days ending with `day`'s, oldest first, **a day with no row absent** (never a zero),
 *   when its row is opened;
 * - `links({ startedAt })` — `{ startedAt, links, more }`: one rollup run's links, for a run other
 *   than the newest (whose links `catalog` already carries), when that run is selected;
 * - and, unchanged, `analytics.catalogHistory` for the 3DHP catalog's releases (*By hand*).
 *
 * **A run's links** are core's `ROLLUP_LINK_KINDS` (19 kinds; the nine dated ones run for
 * yesterday and today, `covers` their UTC day): 27 link rows a run, 28 with the R2 read. There is no
 * `day` or `activity` link any more (D405 split them). Each row: `outcome` `ok`/`failed` (a failed
 * one's `errorClass`, never its message), `metrics` written, `scans` and `capsHit`, its `fullest`
 * scan against its cap, and `partial` — the metrics it wrote from a scan that stopped at its cap.
 *
 * **What the record says, and how the page reads it** (amber, never red; counts only):
 *
 * - A link **refused by an outside service** (core's `ROLLUP_OUTSIDE_LINKS`, the R2 read) is kept
 *   `failed` with its plain cause and counts `linksFailed`, but **the run stays OK** with an amber
 *   line: the page draws it as the service's trouble, never the rollup's ({@link rollupLinkStateOf}).
 * - A link that **never reported** is counted `unreported` on its run by the next tick (the run's
 *   counts and its line, core's `rollupUnreportedLine`); its outcome stays.
 * - A metric **written past its cap** reads `partial` (the link's `partial`, or the row's own
 *   `capped`); a text-length kind **saved as `null`** at its cap makes the row's digest `capped`, so it
 *   reads `partial` too, and every part `null` reads `notRecorded`.
 * - The season walk's two metrics **read fresh while the season's record is closed** (July to
 *   September): core's `metricFreshnessOf` holds that rule; the page never restates it.
 *
 * A read failure is a toast (D268) and is never drawn as "nothing". Days are UTC days and the page
 * says so. The types and the two rules below are the seam; the rest of the model is the builders'.
 */

export type AnalyticsCatalogRead = FunctionReturnType<typeof api.machineryAnalytics.catalog>;
/** One metric's newest row, as numbers (`null`s for a metric never written). */
export type MetricLatestRow = AnalyticsCatalogRead['metrics'][number];
/** The newest rollup run's links, or `null` before the first recorded rollup. */
export type LastRollupRead = AnalyticsCatalogRead['lastRollup'];
export type AnalyticsTrendRead = FunctionReturnType<typeof api.machineryAnalytics.trend>;
/** One UTC day of a metric's 14 (a day with no row is absent from the list). */
export type MetricTrendDay = AnalyticsTrendRead['days'][number];
export type RollupLinksRead = FunctionReturnType<typeof api.machineryAnalytics.links>;
/** One link of a rollup run, as its record keeps it. */
export type RollupLinkRow = RollupLinksRead['links'][number];
export type CatalogHistoryRead = FunctionReturnType<typeof api.analytics.catalogHistory>;
export type { RollupLinkKind };

/**
 * What core's `metricFreshnessOf` reads about one metric: its newest row, and the newest rollup's
 * links — its writer's link `failed` there, or the metric listed `partial` by any link. A metric no
 * rollup link writes (a counter, the coverage sweep's, the 3DHP catalog's) is never `writerFailed`;
 * nor is any metric when an outside service refused (those links write none).
 */
export function freshnessInputOf(
  row: MetricLatestRow,
  lastRollup: LastRollupRead,
): MetricFreshnessInput {
  const writer = METRIC_HOME[row.metric].writer;
  const links = lastRollup?.links ?? [];
  return {
    metric: row.metric,
    updatedAt: row.updatedAt,
    digest: row.digest,
    writerFailed: links.some((l) => l.link === writer && l.outcome === 'failed'),
    partialInLastRun: links.some((l) => l.partial.includes(row.metric)),
  };
}

/** A metric's state at `now` (the viewer's clock on Machinery's read clock): the one rule. */
export function metricFreshness(
  row: MetricLatestRow,
  lastRollup: LastRollupRead,
  now: number,
): MetricFreshness {
  return metricFreshnessOf(freshnessInputOf(row, lastRollup), now);
}

/**
 * A link's state on the rollup's table: `outside` — refused by an outside service (the run stayed
 * OK; the service's trouble); `failed` — ours (the run is marked failed, and Health says
 * *retrying*); `partial` — a scan stopped at its cap or a metric was written short; else `ok`.
 * None of them is drawn red.
 */
export type RollupLinkState = 'ok' | 'partial' | 'outside' | 'failed';

const OUTSIDE: ReadonlySet<RollupLinkKind> = new Set(ROLLUP_OUTSIDE_LINKS);

export function rollupLinkStateOf(
  link: Pick<RollupLinkRow, 'link' | 'outcome' | 'capsHit' | 'partial'>,
): RollupLinkState {
  if (link.outcome === 'failed') return OUTSIDE.has(link.link) ? 'outside' : 'failed';
  if (link.capsHit > 0 || link.partial.length > 0) return 'partial';
  return 'ok';
}

// ── The page's own figures (W-A) ─────────────────────────────────────────────────────────────────
//
// Everything below is pure: no clock of its own, no read. Every UTC day the page draws goes through
// {@link utcDayWords}, every clock time through the cron pieces' formatters with the viewer's zone,
// so a test reads the same in any zone CI runs it in.

/**
 * **A UTC day's words** (`2026-10-13` → *Tue 13 Oct*): the one formatter for a metric's day and a
 * part's `covers`. The day is the key's own UTC day (a stored metric day), never shifted into the
 * viewer's zone. The head names the viewer's zone for the page's times, so wherever a UTC day is
 * drawn its own label or value says UTC: a column of them in its head (*Covers · UTC days*), a lone
 * one beside it ({@link utcDayTagged}).
 */
export const utcDayWords = (key: string): string => calendarWeekdayDayMonth(key);

/** A lone UTC day, said so: *Tue 13 Oct, UTC*. */
export const utcDayTagged = (key: string): string => A.utcDay(utcDayWords(key));

const METRIC_KEYS_HOMED = Object.keys(METRIC_HOME) as MetricKey[];

/**
 * **The metrics by who writes them** (core's `METRIC_HOME`): *rolled up* (the six-hourly rollup's,
 * the 35 its *Rolled up* tile names), *swept weekly* (the coverage sweep's), *read daily*
 * (Clerk's accounts), *counted as they happen*, and the laptop's *catalog*.
 */
export const METRIC_KINDS = {
  total: METRIC_KEYS_HOMED.length,
  rolled: METRIC_KEYS_HOMED.filter(
    (k) => !['counter', 'catalog', 'coverage', 'clerk'].includes(METRIC_HOME[k].writer),
  ).length,
  swept: METRIC_KEYS_HOMED.filter((k) => METRIC_HOME[k].writer === 'coverage').length,
  daily: METRIC_KEYS_HOMED.filter((k) => METRIC_HOME[k].writer === 'clerk').length,
  counted: METRIC_KEYS_HOMED.filter((k) => METRIC_HOME[k].writer === 'counter').length,
  catalog: METRIC_KEYS_HOMED.filter((k) => METRIC_HOME[k].writer === 'catalog').length,
} as const;

/** The metrics one rollup writes (its links', core's `rollupLinkMetrics`): 35. */
export const ROLLUP_METRICS = ROLLUP_LINK_KINDS.reduce(
  (n, k) => n + rollupLinkMetrics(k).length,
  0,
);
/** The coverage sweep's metrics: 2. */
export const COVERAGE_METRICS = METRIC_KEYS_HOMED.filter(
  (k) => METRIC_HOME[k].writer === 'coverage',
).length;

/**
 * **The parts of one rollup without the outside service's read**: the dated links twice (yesterday
 * and today), every other link once — 27, 28 with the R2 read when its token is set.
 */
export const ROLLUP_PARTS = (() => {
  const dated: ReadonlySet<string> = new Set(ROLLUP_DATED_LINKS);
  const outside: ReadonlySet<string> = new Set(ROLLUP_OUTSIDE_LINKS);
  return ROLLUP_LINK_KINDS.reduce((n, k) => n + (dated.has(k) ? 2 : outside.has(k) ? 0 : 1), 0);
})();

// ── *What we track*'s row, and the head ─────────────────────────────────────────────────────────

/** How many metrics stand in each state at `now`, by the one rule ({@link metricFreshness}). */
export function freshnessCountsOf(
  catalog: AnalyticsCatalogRead,
  now: number,
): Record<MetricFreshness, number> {
  const counts = Object.fromEntries(METRIC_FRESHNESS.map((f) => [f, 0])) as Record<
    MetricFreshness,
    number
  >;
  for (const row of catalog.metrics) counts[metricFreshness(row, catalog.lastRollup, now)] += 1;
  return counts;
}

/** The newest write among the metrics, or `null` when none was ever written. */
export function newestWriteOf(catalog: AnalyticsCatalogRead): number | null {
  let newest: number | null = null;
  for (const row of catalog.metrics) {
    if (row.updatedAt !== null && (newest === null || row.updatedAt > newest)) {
      newest = row.updatedAt;
    }
  }
  return newest;
}

/** A sub-line's part, amber where it says something needs the next rollup. */
export type TonedPart = { text: string; tone: 'warn' | null };

/**
 * ***What we track*'s row in the list**: its square (amber when any metric is stale, partial, not
 * recorded or failed; never red — the next rollup's to fix), its sub-line (the metrics, then each
 * amber count there is one of), and the newest write's age. Before `catalog` is in, or after it
 * failed (its toast said so): the count of metrics alone, the square hollow and the age a dash —
 * never *0 stale*, never *Never*.
 */
export type TrackingRowView = {
  tone: 'ok' | 'amber' | 'quiet' | 'unknown';
  sub: readonly TonedPart[];
  when: string;
};

export function trackingRowOf(
  catalog: AnalyticsCatalogRead | undefined,
  now: number,
): TrackingRowView {
  const head: TonedPart = { text: A.metricsCount(METRIC_KINDS.total), tone: null };
  if (catalog === undefined) return { tone: 'unknown', sub: [head], when: A.UNKNOWN };
  const c = freshnessCountsOf(catalog, now);
  const amber: TonedPart[] = [
    ...(c.stale > 0 ? [{ text: A.staleCount(c.stale), tone: 'warn' as const }] : []),
    ...(c.partial > 0 ? [{ text: A.partialCount(c.partial), tone: 'warn' as const }] : []),
    ...(c.notRecorded > 0
      ? [{ text: A.notRecordedCount(c.notRecorded), tone: 'warn' as const }]
      : []),
    ...(c.failed > 0 ? [{ text: A.failedCount(c.failed), tone: 'warn' as const }] : []),
  ];
  const newest = newestWriteOf(catalog);
  return {
    tone: amber.length > 0 ? 'amber' : newest === null ? 'quiet' : 'ok',
    sub: [head, ...amber],
    when: newest === null ? A.NEVER : shortAge(now - newest),
  };
}

/** One of the head's tiles. `loading`: its read isn't in (or failed: its toast said so). */
export type HeadTile = {
  key: 'metrics' | 'rolled' | 'coverage' | 'edh';
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'default' | 'warn' | 'dim';
  loading?: boolean;
  /** How many characters the value will be, for the loading box. */
  chars?: number;
};

/** A fraction as a percent, to three places at most (*0.196*, *0*). */
export function percentWords(fraction: number): string {
  return (fraction * 100).toLocaleString('en-US', { maximumFractionDigits: 3 });
}

/**
 * **The head's four tiles** (board 6.8's band): *Metrics tracked* (core's `METRIC_HOME`, by who
 * writes them); *Rolled up* (the rollup's last run, in the viewer's clock; the two UTC days and the
 * metrics it writes); *Coverage sweep* (its next run in the viewer's clock, then what its last run
 * listed, from `catalog.coverage`); *Elevation-derived water* (the 3DHP catalog's newest measure:
 * the digest's share as a percent, and its UTC day). A tile whose read isn't in is a skeleton of
 * its box, never a zero.
 */
export function headTilesOf(input: {
  catalog: AnalyticsCatalogRead | undefined;
  crons: readonly Pick<FamilyCronState<AnalyticsJob>, 'job' | 'cron' | 'reading'>[] | null;
  now: number;
  timeZone?: string;
}): HeadTile[] {
  const { catalog, crons, now, timeZone } = input;
  const metrics: HeadTile = {
    key: 'metrics',
    label: A.TILE_METRICS,
    value: METRIC_KINDS.total.toLocaleString('en-US'),
    sub: A.metricsSub(METRIC_KINDS),
  };
  const rollup = crons?.find((c) => c.job === ANALYTICS_ROLLUP_JOB);
  const tick = rollup === undefined ? null : lastTickOf(rollup.cron);
  const rolled: HeadTile =
    crons === null
      ? { key: 'rolled', label: A.TILE_ROLLED, value: '', loading: true, chars: 5 }
      : rollup === undefined
        ? // A summary without the rollup's row says nothing of it: a dash, never *Not yet*.
          { key: 'rolled', label: A.TILE_ROLLED, value: A.UNKNOWN, tone: 'dim' }
        : tick === null
          ? { key: 'rolled', label: A.TILE_ROLLED, value: A.NOT_YET, tone: 'dim' }
          : { key: 'rolled', label: A.TILE_ROLLED, value: shortWhen(tick, now, timeZone) };
  rolled.sub = A.rolledSub(ROLLUP_METRICS);
  const sweep = crons?.find((c) => c.job === 'sweep water-body coverage');
  const next = sweep?.reading.nextAt ?? null;
  const listed =
    catalog === undefined
      ? null
      : catalog.coverage.bodies === null
        ? A.NOT_SWEPT
        : [
            A.listedBodies(catalog.coverage.bodies),
            ...(catalog.coverage.states === null ? [] : [A.states(catalog.coverage.states)]),
          ].join(' · ');
  const coverage: HeadTile = {
    key: 'coverage',
    label: A.TILE_COVERAGE,
    ...(crons === null || catalog === undefined
      ? { value: '', loading: true, chars: 9 }
      : next === null
        ? { value: A.UNKNOWN, tone: 'dim' as const }
        : { value: nextWords(next, now, timeZone) }),
    sub: [A.NEXT_RUN, ...(listed === null ? [] : [listed])].join(' · '),
  };
  const edhRow = catalog?.metrics.find((m) => m.metric === 'catalog_edh_coverage');
  const share = edhRow?.digest?.scalar ?? null;
  const edh: HeadTile =
    catalog === undefined
      ? { key: 'edh', label: A.TILE_EDH, value: '', loading: true, chars: 5, sub: '' }
      : edhRow?.date == null || share === null
        ? { key: 'edh', label: A.TILE_EDH, value: A.NOT_MEASURED, tone: 'dim' }
        : {
            key: 'edh',
            label: A.TILE_EDH,
            value: percentWords(share),
            unit: A.EDH_UNIT,
            sub: A.measured(utcDayTagged(edhRow.date)),
          };
  return [metrics, rolled, coverage, edh];
}

// ── *By hand*'s rows ────────────────────────────────────────────────────────────────────────────

/** A *By hand* row of the list: where it runs, its name, its line, its right column. */
export type ByHandRowView = {
  which: 'backfill' | 'catalog';
  chip: string;
  title: string;
  sub: string;
  when: string;
};

/**
 * **The two *By hand* rows**: the backfill (a developer's command; nothing records a backfill, so it
 * has no date, D403) and the laptop's 3DHP measure (its newest share and UTC day from `catalog`; a
 * dash while it isn't in).
 */
export function byHandRowsOf(catalog: AnalyticsCatalogRead | undefined): ByHandRowView[] {
  const edh = catalog?.metrics.find((m) => m.metric === 'catalog_edh_coverage');
  const share = edh?.digest?.scalar ?? null;
  const measured = edh?.date ?? null;
  return [
    {
      which: 'backfill',
      chip: A.CHIP_CONVEX_RUN,
      title: A.BACKFILL_TITLE,
      sub: A.BACKFILL_SUB,
      when: A.BY_HAND,
    },
    {
      which: 'catalog',
      chip: A.CHIP_LOCAL,
      title: A.CATALOG_TITLE,
      sub:
        catalog === undefined
          ? A.UNKNOWN
          : share === null || measured === null
            ? A.CATALOG_NEVER
            : A.catalogSub(percentWords(share)),
      when:
        catalog === undefined ? A.UNKNOWN : measured === null ? A.NEVER : utcDayTagged(measured),
    },
  ];
}

// ── The rollup's run ────────────────────────────────────────────────────────────────────────────

/** One rollup run's figures, summed from its links' rows. */
export type RollupRunFacts = {
  startedAt: number;
  parts: number;
  dated: number;
  rightNow: number;
  metrics: number;
  scans: number;
  capsHit: number;
  /** The fullest scan's rows of its cap, as a fraction; `null` with no capped scan. */
  fullest: number | null;
  /** Metrics written from a scan that stopped short (each once). */
  partial: number;
  /** The last link's end, or `null` with none. */
  lastFinishedAt: number | null;
  more: boolean;
};

export function rollupRunFactsOf(run: RollupLinksRead): RollupRunFacts {
  const partial = new Set<string>();
  let fullest: number | null = null;
  let lastFinishedAt: number | null = null;
  const sum = (f: (l: RollupLinkRow) => number) => run.links.reduce((n, l) => n + f(l), 0);
  for (const l of run.links) {
    for (const m of l.partial) partial.add(m);
    if (l.fullest !== null && l.fullest.cap > 0) {
      const at = l.fullest.rows / l.fullest.cap;
      if (fullest === null || at > fullest) fullest = at;
    }
    if (lastFinishedAt === null || l.finishedAt > lastFinishedAt) lastFinishedAt = l.finishedAt;
  }
  const dated = run.links.filter((l) => l.covers !== null).length;
  return {
    startedAt: run.startedAt,
    parts: run.links.length,
    dated,
    rightNow: run.links.length - dated,
    metrics: sum((l) => l.metrics),
    scans: sum((l) => l.scans),
    capsHit: sum((l) => l.capsHit),
    fullest,
    partial: partial.size,
    lastFinishedAt,
    more: run.more,
  };
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * **The rollup's own stats** (board 6.8 | Rollup), after the scaffold's *Last run*, *Last clean run*
 * and *Last 30 days*, for the run its parts table shows:
 *
 * - *Reported back* — its parts reported of those it started (the run's `linksDone` + `linksFailed`
 *   of `links`), and *Done in* (its last part's end) once none is owed, *Waiting on N parts* while
 *   some are, or core's *Stopped waiting on N parts…* (amber) when some never reported back;
 * - *Parts* — by the day and right now; *Metrics written* — and how many were written short (amber);
 * - *Scan caps hit* — of its capped scans, the fullest's rows of its cap (amber with any at its cap).
 *
 * `facts` `undefined` (the links not in, or failed: toasted): every value a dash, never a zero.
 * `run` is the run's own row when the runs read holds it (its counts and what it still owes).
 */
export function rollupStatsOf(
  facts: RollupRunFacts | undefined,
  run: Pick<CronRunView, 'startedAt' | 'counts' | 'owed'> | undefined,
): FamilyStatView[] {
  if (facts === undefined) {
    return [
      { key: 'reported', label: A.STAT_REPORTED, value: A.UNKNOWN, tone: 'dim' },
      { key: 'parts', label: A.STAT_PARTS, value: A.UNKNOWN, tone: 'dim' },
      { key: 'metrics', label: A.STAT_METRICS, value: A.UNKNOWN, tone: 'dim' },
      { key: 'caps', label: A.STAT_CAPS, value: A.UNKNOWN, tone: 'dim' },
    ];
  }
  const counts = run?.counts ?? null;
  const started = finite(counts?.links) ? counts.links : null;
  const done = (counts?.linksDone ?? 0) + (counts?.linksFailed ?? 0);
  const owed = finite(run?.owed) ? run.owed : 0;
  const unreported = finite(counts?.unreported) ? counts.unreported : 0;
  const took =
    facts.lastFinishedAt === null ? null : tookWords(facts.lastFinishedAt - facts.startedAt);
  const reported: FamilyStatView =
    started === null
      ? {
          key: 'reported',
          label: A.STAT_REPORTED,
          value: facts.parts.toLocaleString('en-US'),
          ...(took !== null && { sub: A.doneIn(took) }),
        }
      : {
          key: 'reported',
          label: A.STAT_REPORTED,
          value: done.toLocaleString('en-US'),
          unit: A.ofParts(started),
          ...(unreported > 0
            ? { tone: 'warn' as const, sub: rollupUnreportedLine(unreported) }
            : owed > 0
              ? { sub: A.waitingOn(owed) }
              : took !== null
                ? { sub: A.doneIn(took) }
                : {}),
        };
  return [
    reported,
    {
      key: 'parts',
      label: A.STAT_PARTS,
      value: facts.parts.toLocaleString('en-US'),
      sub: A.partsSub(facts.dated, facts.rightNow),
    },
    {
      key: 'metrics',
      label: A.STAT_METRICS,
      value: facts.metrics.toLocaleString('en-US'),
      ...(facts.partial > 0
        ? { tone: 'warn' as const, sub: A.writtenShort(facts.partial) }
        : { sub: A.METRICS_SUB }),
    },
    {
      key: 'caps',
      label: A.STAT_CAPS,
      value: facts.capsHit.toLocaleString('en-US'),
      unit: A.ofScans(facts.scans),
      ...(facts.capsHit > 0 && { tone: 'warn' as const }),
      ...(facts.fullest !== null && { sub: A.fullestAt(fullestPercent(facts.fullest)) }),
    },
  ];
}

/** A scan's fullness as a percent, to one place (*2.9*, *100*). */
export const fullestPercent = (fraction: number) =>
  (Math.round(fraction * 1000) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** One row of a run's parts table. */
export type RollupPartRow = {
  key: string;
  link: RollupLinkKind;
  part: string;
  covers: string;
  metrics: number;
  fullest: { scan: string; rows: number; cap: number; fraction: number } | null;
  state: RollupLinkState;
  outcome: string;
  /** Amber for anything but `ok`: a part's trouble is the next rollup's, or the service's. */
  tone: 'quiet' | 'warn';
};

const SCAN_KEYS: ReadonlySet<string> = new Set(Object.keys(A.SCAN_WORDS));
/** A scan's words; one the page doesn't know yet by its own kind, never dropped. */
export const scanWords = (scan: string) =>
  SCAN_KEYS.has(scan) ? A.SCAN_WORDS[scan as RollupScan] : scan;

/**
 * **A run's parts, as its table draws them** (in the read's order: core's kinds, a dated part's
 * yesterday before its today). Each row's state is the model's one rule ({@link rollupLinkStateOf}):
 * an outside service's refusal reads as the service's (*Reading not recorded: refused (HTTP
 * 403)*), never the rollup's failure; our own failure says its class; a part at its cap says how many
 * metrics it wrote short. None of them is red.
 */
export function rollupPartRowsOf(run: RollupLinksRead): RollupPartRow[] {
  return run.links.map((l) => {
    const state = rollupLinkStateOf(l);
    const outcome =
      state === 'outside'
        ? A.outOutside(l.errorClass)
        : state === 'failed'
          ? A.outFailed(l.errorClass)
          : state === 'partial'
            ? l.partial.length > 0
              ? A.shortParts(l.partial.length)
              : A.capsAtCap(l.capsHit)
            : A.OUT_OK;
    return {
      key: `${l.link}:${l.covers ?? 'now'}`,
      link: l.link,
      part: A.LINK_WORDS[l.link],
      covers: l.covers === null ? A.RIGHT_NOW : utcDayWords(l.covers),
      metrics: l.metrics,
      fullest:
        l.fullest === null
          ? null
          : {
              scan: scanWords(l.fullest.scan),
              rows: l.fullest.rows,
              cap: l.fullest.cap,
              fraction: l.fullest.cap > 0 ? Math.min(1, l.fullest.rows / l.fullest.cap) : 0,
            },
      state,
      outcome,
      tone: state === 'ok' ? 'quiet' : 'warn',
    };
  });
}

/**
 * **Which run's parts the rollup's detail shows**: the run the URL names (`run`) when the runs read
 * holds it and it isn't the newest — then its links are read on their own (`links({ startedAt })`) —
 * else the newest, whose links `catalog` already carries. The newest is the runs read's first (newest
 * first) or `catalog`'s, so a `catalog` not in yet never sends the newest's links to be read again.
 */
export function shownRollupRunOf(
  lastRollup: LastRollupRead | undefined,
  runs: readonly Pick<CronRunView, 'id' | 'startedAt'>[] | undefined,
  runId: string | undefined,
): { kind: 'newest' } | { kind: 'older'; startedAt: number } {
  if (runId === undefined || runs === undefined) return { kind: 'newest' };
  const run = runs.find((r) => r.id === runId);
  if (run === undefined || run === runs[0] || run.startedAt === lastRollup?.startedAt) {
    return { kind: 'newest' };
  }
  return { kind: 'older', startedAt: run.startedAt };
}

/**
 * **A rollup run's words in its runs list**: its parts reported of those started, the metrics it
 * wrote, its caps hit, how many never reported back, and on an OK run the readings an outside
 * service refused (its failed parts can only be those: a failed part of ours fails the run). `null` (the runs pane's own words) for a
 * failed or cut-off run, whose error says more, and for a run with no counts.
 */
export function rollupRunHeadline(run: Pick<CronRunView, 'outcome' | 'counts'>): string | null {
  if (run.outcome === 'failed' || run.outcome === 'killed' || run.counts === null) return null;
  const c = run.counts;
  const parts = c.links ?? 0;
  const reported = (c.linksDone ?? 0) + (c.linksFailed ?? 0);
  const words = [A.rollupRunWords(reported, parts, c.metrics ?? 0)];
  if ((c.capsHit ?? 0) > 0) words.push(A.capsHitWords(c.capsHit ?? 0));
  if ((c.unreported ?? 0) > 0) words.push(A.neverReported(c.unreported ?? 0));
  if ((c.linksFailed ?? 0) > 0) words.push(A.readingsNotRecorded(c.linksFailed ?? 0));
  return words.join(' · ');
}

// ── The crons on the scaffold ───────────────────────────────────────────────────────────────────

/** What each cron's week of bars counts: the change its report says most plainly. */
export const BAR_COUNT: Readonly<Record<AnalyticsJob, string>> = {
  'roll up operator metrics': 'metrics',
  'sweep body summaries': 'refreshed',
  'sweep water-body coverage': 'metrics',
  'prune bounty gate events': 'deleted',
  'prune client signal events': 'deleted',
};

/** The rollup's runs table: its parts, its metrics and its caps (each run's words say the rest). */
const ROLLUP_COLUMNS = ['links', 'metrics', 'capsHit'] as const;

/**
 * **A cron's runs table columns** from what it reports (core's `ANALYTICS_COUNTS`): the rollup its
 * parts, metrics and caps hit; the rest every count they keep (the scaffold drops `passes`, which
 * the run's words say).
 */
export function runColumnsOf(job: AnalyticsJob): { key: string; label: string }[] {
  const keys = job === ANALYTICS_ROLLUP_JOB ? [...ROLLUP_COLUMNS] : [...ANALYTICS_COUNTS[job].keys];
  return keys.map((key) => ({ key, label: A.COUNT_LABEL[key] ?? key }));
}

/** How long each prune keeps its rows. */
export const KEPT_DAYS = {
  'prune bounty gate events': 180,
  'prune client signal events': 2,
} as const satisfies Partial<Record<AnalyticsJob, number>>;

/** **A row's sub-line** after its schedule (the words list's). */
export function subLineOf(job: AnalyticsJob): string {
  switch (job) {
    case 'roll up operator metrics':
      return A.rollupNote(ROLLUP_METRICS, ROLLUP_PARTS);
    case 'sweep body summaries':
      return A.CARDS_NOTE;
    case 'sweep water-body coverage':
      return A.coverageNote(COVERAGE_METRICS);
    case 'prune bounty gate events':
      return A.keptDays(KEPT_DAYS['prune bounty gate events']);
    case 'prune client signal events':
      return A.CLIENT_SIGNALS_NOTE;
  }
}

/** What the page's own stats read beyond the cron's context. */
export type AnalyticsStatInputs = {
  catalog: AnalyticsCatalogRead | undefined;
  /** The rollup's shown run, summed; `undefined` while its links aren't in. */
  rollup: RollupRunFacts | undefined;
  /** That run's own row, when the runs read holds it. */
  rollupRun: Pick<CronRunView, 'startedAt' | 'counts' | 'owed'> | undefined;
};

/** A 30-day total of one count, a floor when a day wasn't counted; a dash before both day reads answer. */
function monthStat(key: string, label: string, at: FamilyCronContext): FamilyStatView {
  if (!at.counted) return { key, label, value: A.UNKNOWN, tone: 'dim', sub: A.LAST_30_DAYS };
  return {
    key,
    label,
    value: totalWords(at.month.counts[key] ?? 0, at.month.floor),
    sub: A.LAST_30_DAYS,
  };
}

/**
 * **Each cron's own stats**, after the scaffold's three: the rollup's run ({@link rollupStatsOf});
 * the card sweep's batches; the coverage sweep's listed bodies and states (`catalog.coverage`);
 * each prune what it keeps, and the client-signal prune the three prunes it starts, over the last
 * 30 days.
 */
export function statsOf(
  job: AnalyticsJob,
  at: FamilyCronContext,
  inputs: AnalyticsStatInputs,
): FamilyStatView[] {
  switch (job) {
    case 'roll up operator metrics':
      return rollupStatsOf(inputs.rollup, inputs.rollupRun);
    case 'sweep body summaries':
      return [monthStat('batches', A.COUNT_LABEL.batches ?? 'Batches', at)];
    case 'sweep water-body coverage': {
      const coverage = inputs.catalog?.coverage;
      return [
        coverage === undefined
          ? { key: 'listed', label: A.STAT_LISTED, value: A.UNKNOWN, tone: 'dim' }
          : coverage.bodies === null
            ? { key: 'listed', label: A.STAT_LISTED, value: A.NOT_SWEPT, tone: 'dim' }
            : {
                key: 'listed',
                label: A.STAT_LISTED,
                value: coverage.bodies.toLocaleString('en-US'),
                ...(coverage.states !== null && { sub: A.inStates(coverage.states) }),
              },
      ];
    }
    case 'prune bounty gate events':
      return [
        {
          key: 'kept',
          label: A.STAT_KEPT,
          value: String(KEPT_DAYS[job]),
          unit: A.DAYS,
          sub: A.KEPT_SUB,
        },
      ];
    case 'prune client signal events':
      return [
        {
          key: 'kept',
          label: A.STAT_KEPT,
          value: String(KEPT_DAYS[job]),
          unit: A.DAYS,
          sub: A.KEPT_CLIENT_SUB,
        },
        monthStat('signInDays', A.COUNT_LABEL.signInDays ?? 'Sign-in days', at),
        monthStat('presence', A.COUNT_LABEL.presence ?? 'Presence', at),
        monthStat('textLengths', A.COUNT_LABEL.textLengths ?? 'Text lengths', at),
      ];
  }
}
