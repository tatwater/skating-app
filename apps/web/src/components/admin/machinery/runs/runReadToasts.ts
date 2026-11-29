import { useFailureToast } from '../crons/CronRunsDrawer';
import { LIST_FAILED, REST_FAILED, RUN_FAILED } from '../words/machineryWords';
import type { RunDetailState } from './RunDetail';
import type { JoinedRuns, RunLane } from './runListRead';

/**
 * **A run list's and a run page's failed reads, said as toasts** (D268: a read that failed is a
 * toast with *Try again*, never a note in the page) — the one way Corpus and Enrichment say them.
 * The list keeps the rows it read before the failed page; the run's pane stays empty. Each toast is
 * keyed by its lane and read, so a failure that stands toasts once, not on every render.
 */
export function useRunReadToasts(
  lane: RunLane,
  list: { joined: Pick<JoinedRuns, 'failed' | 'rows'>; retry: () => void; retrying: boolean },
  detail: RunDetailState,
): void {
  useFailureToast(
    list.joined.failed ? { failed: true, retry: list.retry, pending: list.retrying } : null,
    list.joined.rows.length === 0 ? LIST_FAILED : REST_FAILED,
    `${lane}-run-list`,
  );
  useFailureToast(
    detail.kind === 'failed'
      ? { failed: true, retry: detail.retry, pending: detail.retrying }
      : null,
    RUN_FAILED,
    `${lane}-run`,
  );
}
