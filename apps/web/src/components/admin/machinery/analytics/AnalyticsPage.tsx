import type { ReactNode } from 'react';
import type { AnalyticsSearch, AnalyticsSelection } from './analyticsSearch';

/**
 * **The Analytics page's contract** (B01-8h-1): what the route (W-A, `AnalyticsRoute`) hands the
 * page, and the two panes W-B fills from `tracking/` — *What we track* (the freshness table, A1 (b))
 * and the *By hand* rows' detail (the backfill's command, the 3DHP catalog). The page (W-A) owns the
 * frame, the head (its stat tiles from `catalog` and the summary), the list (*What we track*, the
 * crons in their two groups, *By hand*), the crons' details on the family scaffold, the rollup's
 * table of its last run's links and the action bar; it draws `trackingPane` in the detail when the
 * selection is *What we track* and `byHandPane` when it is a *By hand* row.
 *
 * The seams: the props are the contract; the body draws nothing until W-A.
 */
export type AnalyticsPageProps = {
  search: AnalyticsSearch;
  selection: AnalyticsSelection;
  /** Select a row of the list (the URL's `job`, `show`, or neither for *What we track*). */
  onSelect: (selection: AnalyticsSelection) => void;
  /** *What we track*: W-B's `tracking/TrackingPane`, drawn when `selection.kind` is `tracking`. */
  trackingPane: ReactNode;
  /** A *By hand* row's detail: W-B's `tracking/ByHandPane`, drawn when `selection.kind` is `byHand`. */
  byHandPane: ReactNode;
};

export function AnalyticsPage(_props: AnalyticsPageProps): ReactNode {
  return null;
}
