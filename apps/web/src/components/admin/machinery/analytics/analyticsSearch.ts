import { ANALYTICS_JOBS, type AnalyticsJob, METRIC_KEYS, type MetricKey } from '@skating/core';
import { type FamilySearch, familyHref, familySearchValidator } from '../family/familySearch';

/**
 * **Machinery › Analytics' place in the URL** (B01-8h-1), validated, never trusted (the route's
 * `validateSearch`). The family page's own (`job`, one of its five crons; `run`, a `cronRuns` id:
 * Health's `?job=` for these crons lands here once the page is built, Ma105) and two more:
 *
 * - `show` — one of the list's two *By hand* rows: `backfill` (the rollups' backfill, a
 *   developer's command, never a button: D403) or `catalog` (the laptop's 3DHP measure); or
 *   `tracking`, *What we track* chosen from the list (it is the default without it, but on a phone
 *   a row chosen pushes the page's history, so Back closes it — W-A);
 * - `metric` — a metric of core's `METRICS` whose 14 days are open in *What we track*.
 *
 * What the list selects ({@link selectionOf}): a cron when `job` is set (it wins), else a *By hand*
 * row when `show` is, else *What we track* — the page's first row and its default. Anything else is
 * dropped, and so is a value of the wrong shape.
 */
export type AnalyticsByHand = 'backfill' | 'catalog';
/** What `show` may name: a *By hand* row, or *What we track* chosen from the list. */
export type AnalyticsShow = AnalyticsByHand | 'tracking';

export type AnalyticsSearch = FamilySearch<AnalyticsJob> & {
  show?: AnalyticsShow;
  metric?: MetricKey;
};

export type AnalyticsSelection =
  | { kind: 'tracking' }
  | { kind: 'job'; job: AnalyticsJob }
  | { kind: 'byHand'; which: AnalyticsByHand };

const family = familySearchValidator(ANALYTICS_JOBS);
const SHOW: readonly string[] = [
  'backfill',
  'catalog',
  'tracking',
] satisfies readonly AnalyticsShow[];

/** The route's `validateSearch`. */
export function analyticsSearchValidator(raw: Record<string, unknown>): AnalyticsSearch {
  const out: AnalyticsSearch = family(raw);
  if (typeof raw.show === 'string' && SHOW.includes(raw.show.trim())) {
    out.show = raw.show.trim() as AnalyticsShow;
  }
  if (typeof raw.metric === 'string') {
    const metric = raw.metric.trim();
    if ((METRIC_KEYS as readonly string[]).includes(metric)) out.metric = metric as MetricKey;
  }
  return out;
}

/** What a search selects in the list. */
export function selectionOf(search: AnalyticsSearch): AnalyticsSelection {
  if (search.job !== undefined) return { kind: 'job', job: search.job };
  if (search.show === 'tracking') return { kind: 'tracking' };
  if (search.show !== undefined) return { kind: 'byHand', which: search.show };
  return { kind: 'tracking' };
}

/** The search a row of the list selects (*What we track* chosen, so a phone's Back closes it). */
export function searchOfSelection(selection: AnalyticsSelection): AnalyticsSearch {
  switch (selection.kind) {
    case 'tracking':
      return { show: 'tracking' };
    case 'byHand':
      return { show: selection.which };
    default:
      return { job: selection.job };
  }
}

/** The page's URL with a search. */
export function analyticsHref(path: string, search: AnalyticsSearch = {}): string {
  const base = familyHref(path, {
    ...(search.job !== undefined ? { job: search.job } : {}),
    ...(search.run !== undefined ? { run: search.run } : {}),
  });
  const extra = new URLSearchParams();
  if (search.show !== undefined) extra.set('show', search.show);
  if (search.metric !== undefined) extra.set('metric', search.metric);
  const q = extra.toString();
  if (q === '') return base;
  return base.includes('?') ? `${base}&${q}` : `${base}?${q}`;
}
