import { api } from '@skating/convex/api';
import type { ReactNode } from 'react';

import { useRole } from '@/lib/useRole';

import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import type { CatalogHistoryRead } from '../analyticsModel';
import type { AnalyticsByHand } from '../analyticsSearch';
import { BackfillView, type CatalogHistoryState, CatalogView } from './ByHandView';
import * as T from './trackingWords';

/**
 * **A *By hand* row's detail** (B01-8h-1; W-B):
 *
 * - `backfill` — the rollups' backfill (D403: no button): what it replays (the day-scoped metrics,
 *   one UTC day at a time, each part its own transaction, from rows still on disk — a day predating
 *   a table's first row reads an honest zero; the point-in-time ones once, today), when
 *   it's wanted (a fresh deployment, a metric whose definition changed), and the command to copy
 *   (`pnpm exec convex run analyticsRollup:backfill '{"days":30}'`, run from `packages/convex`
 *   against the deployment it means). Nothing records a backfill as a run (D403), so no *last
 *   backfill* date and no button. It reads nothing.
 * - `catalog` — the laptop's 3DHP measure (`LOCAL`): its releases from `analytics.catalogHistory`
 *   (mounted here, only while this row is open; `machinery.read`; its failure a toast with *Try
 *   again*, the detail holding its skeleton), drawn in the console's kit — the old Dashboard's
 *   `CatalogCoverage` stays as it is until that page retires (no new feature there).
 *
 * Drawn by `ByHandView`.
 */
export type ByHandPaneProps = {
  which: AnalyticsByHand;
};

/** The metric the catalog's history is read for (core's one `external` metric). */
export const CATALOG_METRIC = 'catalog_edh_coverage';

export function ByHandPane({ which }: ByHandPaneProps): ReactNode {
  return which === 'backfill' ? <BackfillView /> : <CatalogHistoryPane />;
}

/** The 3DHP catalog's releases, read while its row is open. */
function CatalogHistoryPane(): ReactNode {
  const { can } = useRole();
  const canRead = can('machinery.read');
  const { reads } = useConsoleReadSet({
    history: canRead ? read(api.analytics.catalogHistory, { metric: CATALOG_METRIC }) : null,
  });
  const asked = reads.history as Loadable<CatalogHistoryRead>;
  const failed = isFailed(asked);
  useFailureToast(failed ? asked : null, T.CATALOG_FAILED, T.CATALOG_FAILED_KEY);
  const state: CatalogHistoryState =
    failed || !canRead
      ? { kind: 'failed' }
      : asked === undefined
        ? { kind: 'loading' }
        : { kind: 'view', history: asked };
  return <CatalogView state={state} />;
}
