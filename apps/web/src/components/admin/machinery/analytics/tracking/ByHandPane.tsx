import type { ReactNode } from 'react';
import type { AnalyticsByHand } from '../analyticsSearch';

/**
 * **A *By hand* row's detail** (B01-8h-1; W-B):
 *
 * - `backfill` — the rollups' backfill (D403: no button): what it replays (the day-scoped metrics,
 *   one UTC day at a time, each part its own transaction, from rows still on disk — a day predating
 *   a table's first row reads an honest zero; the point-in-time ones once, today), when
 *   it's wanted (a fresh deployment, a metric whose definition changed), and the command to copy
 *   (`pnpm exec convex run analyticsRollup:backfill '{"days":30}'`, run from `packages/convex`
 *   against the deployment it means). Nothing records a backfill as a run (D403), so no *last backfill* date and no button.
 * - `catalog` — the laptop's 3DHP measure (`LOCAL`): its releases from `analytics.catalogHistory`
 *   (mounted here, `machinery.read`; its failure a toast), drawn in the console's kit — the old
 *   Dashboard's `CatalogCoverage` stays as it is until that page retires (no new feature there).
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type ByHandPaneProps = {
  which: AnalyticsByHand;
};

export function ByHandPane(_props: ByHandPaneProps): ReactNode {
  return null;
}
