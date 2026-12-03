/**
 * **Machinery › Analytics' own reads** (B01-8h-1, provisional D410–D416), beside the family
 * scaffold's (`machineryFamily.days`/`today`: the five crons' work), Health's one summary (every
 * cron's state, schedule and last run) and the runs reads (`machineryCrons.runsPage` / `runLog`).
 *
 * - **`catalog({})`** — *What we track* (A1 (b)): every metric's newest row (`metricSnapshots`
 *   `by_metric_date`, `eq(metric)`, desc, `first()`, one point range each of core's `METRIC_KEYS`),
 *   reduced to numbers (core's `metricDigestOf`: never a `meta` key, since two metrics' name bodies);
 *   the newest rollup run's links (`cronRuns.by_job_started` desc `first()`, then
 *   `metricRollupLinks.by_tick` `eq`, at most {@link LINKS_READ}) for *partial* and *failed*; and the
 *   head's coverage figures (listed bodies and states, from the two coverage rows). The web judges
 *   freshness on its own clock (core's `metricFreshnessOf`). Paced at ten minutes by the page.
 * - **`trend({ metric, day })`** — one metric's rows for core's `METRIC_TREND_DAYS` (14) UTC days
 *   ending with `day` (one `by_metric_date` range, at most that many rows), as numbers. On demand.
 * - **`links({ startedAt })`** — one rollup run's links (the Rollup board's *transactions*), by its
 *   start (`by_tick` `eq`, at most {@link LINKS_READ}). On demand.
 *
 * Every read is `machinery.read` (admin) and answers counts and kinds: no names, no content.
 *
 * **Cost** (one tab open 8 h a day, 30 days): `catalog` reads 43 point ranges and ≤ 17 more rows,
 * ~25–40 KB a call (the heaviest rows are the season walk's two and the text lengths, a few KB each),
 * paced at ten minutes: ≤ 1,440 calls and ≤ ~60 MB a month. `trend` ≤ 14 rows (≤ ~45 KB for the
 * heaviest metric) and `links` ≤ 20 rows (~8 KB), each only when opened.
 *
 * **The seams**: argument and return validators are final; bodies throw `not built yet` until S-B.
 */

import { METRIC_KEYS, type MetricKey, ROLLUP_LINK_KINDS } from '@skating/core';
import { v } from 'convex/values';
import { query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';

const NOT_BUILT = 'not built yet';

/** Core's metric keys as the tuple `literals()` takes (there are 43; the type can't see it). */
const METRIC_KEY_TUPLE = METRIC_KEYS as unknown as readonly [MetricKey, MetricKey, ...MetricKey[]];
const metricKey = literals(METRIC_KEY_TUPLE);

/** A rollup run's link rows a read takes at most (a run has 13 or 14; one more says it was cut). */
export const LINKS_READ = 20;

/** A metric row as numbers (core's `MetricDigest`). */
export const metricDigestView = v.object({
  scalar: v.union(v.number(), v.null()),
  total: v.union(v.number(), v.null()),
  parts: v.number(),
  capped: v.boolean(),
  notRecorded: v.boolean(),
});

/** One metric's newest row: its day, when it was written, its value as numbers; `null`s if never. */
export const metricLatestView = v.object({
  metric: metricKey,
  date: v.union(v.string(), v.null()),
  updatedAt: v.union(v.number(), v.null()),
  digest: v.union(metricDigestView, v.null()),
});

/** One link of a rollup run, as its record keeps it (counts and kinds). */
export const rollupLinkView = v.object({
  link: literals(ROLLUP_LINK_KINDS),
  covers: v.union(v.string(), v.null()),
  outcome: v.union(v.literal('ok'), v.literal('failed')),
  errorClass: v.union(v.string(), v.null()),
  metrics: v.number(),
  scans: v.number(),
  capsHit: v.number(),
  fullest: v.union(v.object({ scan: v.string(), rows: v.number(), cap: v.number() }), v.null()),
  partial: v.array(metricKey),
  startedAt: v.number(),
  finishedAt: v.number(),
});

/** One run's links, by its start. */
export const rollupLinksView = v.object({
  startedAt: v.number(),
  links: v.array(rollupLinkView),
  /** More rows than {@link LINKS_READ} were there. */
  more: v.boolean(),
});

/** `catalog`'s answer. */
export const catalogView = v.object({
  /** Every metric of core's `METRICS`, in its order. */
  metrics: v.array(metricLatestView),
  /** The newest rollup run's links, or `null` before the first recorded rollup. */
  lastRollup: v.union(rollupLinksView, v.null()),
  /**
   * The head's *Coverage sweep* figures, from the newest coverage rows: listed bodies (the zoom
   * bands' total) and states (the coverage row's states); `null`s before the first sweep.
   */
  coverage: v.object({
    date: v.union(v.string(), v.null()),
    bodies: v.union(v.number(), v.null()),
    states: v.union(v.number(), v.null()),
  }),
});

/** `trend`'s answer: the metric's rows in the window, oldest first; a day with no row is absent. */
export const metricTrendView = v.object({
  metric: metricKey,
  days: v.array(v.object({ date: v.string(), updatedAt: v.number(), digest: metricDigestView })),
});

export const catalog = query({
  args: {},
  returns: catalogView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const trend = query({
  args: { metric: metricKey, day: v.number() },
  returns: metricTrendView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const links = query({
  args: { startedAt: v.number() },
  returns: rollupLinksView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});
