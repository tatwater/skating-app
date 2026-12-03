import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/**
 * **Machinery › Analytics' reads, as the server types them** (B01-8h-1). The page is the family
 * scaffold (the five crons' list rows, details, runs pane and action bar, from the console's one
 * Health summary and `machineryFamily.days`/`today`) with two kinds of row of its own — *What we
 * track* above the crons and *By hand* below — and the rollup's detail, which adds the table of the
 * last run's links. Its own reads (`machineryAnalytics.ts`):
 *
 * - `catalog({})` — every metric's newest row as numbers, the newest rollup run's links and the
 *   coverage figures: the head and *What we track* (the route mounts it once, paced at ten minutes,
 *   and hands it to the tracking pane);
 * - `trend({ metric, day })` — one metric's 14 UTC days, when its row is opened;
 * - `links({ startedAt })` — one rollup run's links, when the rollup's detail is open;
 * - and, unchanged, `analytics.catalogHistory` for the 3DHP catalog's releases (*By hand*).
 *
 * Counts and kinds only: a digest is numbers, never a metric's keys or labels. Days are UTC days
 * and the page says so. A read failure is a toast (D268). The model below this line is the
 * builders' to write; these types are the seam.
 */

export type AnalyticsCatalogRead = FunctionReturnType<typeof api.machineryAnalytics.catalog>;
/** One metric's newest row, as numbers (`null`s for a metric never written). */
export type MetricLatestRow = AnalyticsCatalogRead['metrics'][number];
export type AnalyticsTrendRead = FunctionReturnType<typeof api.machineryAnalytics.trend>;
export type RollupLinksRead = FunctionReturnType<typeof api.machineryAnalytics.links>;
/** One link of a rollup run, as its record keeps it. */
export type RollupLinkRow = RollupLinksRead['links'][number];
export type CatalogHistoryRead = FunctionReturnType<typeof api.analytics.catalogHistory>;
