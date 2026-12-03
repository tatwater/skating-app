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
 * **Cost**, by construction and measured (provisional D410; a throwaway local backend seeded with 30
 * days of every metric at realistic sizes — the season walk's row with five states and a season of
 * days, `most_reported`'s 20 rows, every text-length kind, five states' coverage — and 120 rollup
 * runs of 14 links; documents and bytes from the backend's own usage log):
 *
 * | read | documents | index ranges | read bytes | answer bytes |
 * | --- | --- | --- | --- | --- |
 * | `catalog` | ≤ 1 + 43 + 1 + 21 (measured 59) | ≤ 46 | 17.2 KB | 10.8 KB |
 * | `trend` (season reach, the heaviest) | ≤ 1 + 14 (measured 15) | 2 | 49.5 KB | 2.0 KB |
 * | `links` | ≤ 1 + 21 (measured 15) | 2 | 5.5 KB | 3.6 KB |
 *
 * (The first document and range are the caller's profile.) A month of one tab open 8 h a day,
 * `catalog` paced at ten minutes: ≤ 1,440 calls, ~25 MB read and ~16 MB answered; `trend` and
 * `links` only when opened. A real season's walk row grows with its days (one `firstTimers` entry a
 * day), which is what bounds `trend`'s bytes.
 */

import {
  ANALYTICS_ROLLUP_JOB,
  METRIC_KEYS,
  METRIC_TREND_DAYS,
  type MetricDigest,
  type MetricKey,
  metricDay,
  metricDigestOf,
  ROLLUP_LINK_KINDS,
  type RollupLinkKind,
} from '@skating/core';
import { ConvexError, type Infer, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';

/** Core's metric keys as the tuple `literals()` takes (there are 43; the type can't see it). */
const METRIC_KEY_TUPLE = METRIC_KEYS as unknown as readonly [MetricKey, MetricKey, ...MetricKey[]];
const metricKey = literals(METRIC_KEY_TUPLE);

/**
 * A rollup run's link rows a read takes at most: a run has 26, or 27 with the R2 read (D405's
 * split); a few more for room, and one past it says the read was cut.
 */
export const LINKS_READ = 32;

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

const DAY_MS = 86_400_000;
/** An epoch ms a `Date` can hold (`metricDay` throws past ±8.64e15). */
const isDate = (ms: number) => Number.isFinite(new Date(ms).getTime());
const KNOWN_METRICS: ReadonlySet<string> = new Set(METRIC_KEYS);
const LINK_ORDER: ReadonlyMap<RollupLinkKind, number> = new Map(
  ROLLUP_LINK_KINDS.map((k, i) => [k, i]),
);

/** A metric's newest row (`by_metric_date`, desc: the latest UTC day wins), or `null`. */
async function newestRow(ctx: QueryCtx, metric: MetricKey) {
  return ctx.db
    .query('metricSnapshots')
    .withIndex('by_metric_date', (q) => q.eq('metric', metric))
    .order('desc')
    .first();
}

/** A row as numbers only: its day, its clock, its digest (never `meta` itself). */
function digestView(row: Doc<'metricSnapshots'>): {
  date: string;
  updatedAt: number;
  digest: MetricDigest;
} {
  return { date: row.date, updatedAt: row.updatedAt, digest: metricDigestOf(row) };
}

/** One link row as the page reads it: counts and kinds, a `partial` of known metric keys only. */
function linkView(row: Doc<'metricRollupLinks'>): Infer<typeof rollupLinkView> {
  return {
    link: row.link,
    covers: row.covers ?? null,
    outcome: row.outcome,
    errorClass: row.errorClass ?? null,
    metrics: row.metrics,
    scans: row.scans,
    capsHit: row.capsHit,
    fullest:
      row.fullest === undefined
        ? null
        : { scan: row.fullest.scan, rows: row.fullest.rows, cap: row.fullest.cap },
    partial: row.partial.filter((k): k is MetricKey => KNOWN_METRICS.has(k)),
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/**
 * One run's links (`by_tick` `eq`, at most {@link LINKS_READ}, one more read to say there were
 * more), in core's `ROLLUP_LINK_KINDS` order, a dated link's yesterday before its today.
 */
async function linksOf(ctx: QueryCtx, startedAt: number): Promise<Infer<typeof rollupLinksView>> {
  const rows = await ctx.db
    .query('metricRollupLinks')
    .withIndex('by_tick', (q) => q.eq('tickAt', startedAt))
    .take(LINKS_READ + 1);
  const links = rows
    .slice(0, LINKS_READ)
    .map(linkView)
    .sort(
      (a, b) =>
        (LINK_ORDER.get(a.link) ?? 0) - (LINK_ORDER.get(b.link) ?? 0) ||
        (a.covers ?? '').localeCompare(b.covers ?? ''),
    );
  return { startedAt, links, more: rows.length > LINKS_READ };
}

/** The listed states in a `state_coverage` row: its `<state>:bodies` keys, counted (not named). */
function statesCounted(row: Doc<'metricSnapshots'> | null): number | null {
  if (row === null) return null;
  const meta = row.meta;
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return 0;
  // The Overview's coverage read leaves out bodies with no state (`unknown:`); so does this count.
  return Object.keys(meta).filter((k) => k.endsWith(':bodies') && !k.startsWith('unknown:')).length;
}

export const catalog = query({
  args: {},
  returns: catalogView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    const rows = await Promise.all(METRIC_KEYS.map((metric) => newestRow(ctx, metric)));
    const metrics = METRIC_KEYS.map((metric, i) => {
      const row = rows[i] ?? null;
      return row === null
        ? { metric, date: null, updatedAt: null, digest: null }
        : { metric, ...digestView(row) };
    });
    const byMetric = (m: MetricKey) => rows[METRIC_KEYS.indexOf(m)] ?? null;
    const bands = byMetric('zoom_band_distribution');
    const states = byMetric('state_coverage');
    const run = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', ANALYTICS_ROLLUP_JOB))
      .order('desc')
      .first();
    return {
      metrics,
      lastRollup: run === null ? null : await linksOf(ctx, run.startedAt),
      coverage: {
        date: bands?.date ?? states?.date ?? null,
        bodies: bands?.scalar ?? null,
        states: statesCounted(states),
      },
    };
  },
});

export const trend = query({
  args: { metric: metricKey, day: v.number() },
  returns: metricTrendView,
  handler: async (ctx, { metric, day }) => {
    await requireCapability(ctx, 'machinery.read');
    // The window's two UTC days (provisional D410): `day`'s own, and 13 before it.
    const from = day - (METRIC_TREND_DAYS - 1) * DAY_MS;
    if (!isDate(day) || !isDate(from)) throw new ConvexError('That day is not a date.');
    const last = metricDay(day);
    const first = metricDay(from);
    const rows = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) =>
        q.eq('metric', metric).gte('date', first).lte('date', last),
      )
      .take(METRIC_TREND_DAYS);
    return { metric, days: rows.map(digestView) };
  },
});

export const links = query({
  args: { startedAt: v.number() },
  returns: rollupLinksView,
  handler: async (ctx, { startedAt }) => {
    await requireCapability(ctx, 'machinery.read');
    return linksOf(ctx, startedAt);
  },
});
