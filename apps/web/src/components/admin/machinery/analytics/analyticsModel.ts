import type { api } from '@skating/convex/api';
import {
  METRIC_HOME,
  type MetricFreshness,
  type MetricFreshnessInput,
  metricFreshnessOf,
  ROLLUP_OUTSIDE_LINKS,
  type RollupLinkKind,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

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
