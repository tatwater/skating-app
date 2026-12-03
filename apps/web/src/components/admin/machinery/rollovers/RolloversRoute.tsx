import type { ReactNode } from 'react';

/**
 * **Machinery › Rollovers, wired** (B01-8h-2; W-A) — the page `/admin/machinery/rollovers` mounts:
 * the URL's search (`rolloversSearch`), the console's one Health summary (the two crons' verdicts,
 * schedules and last checks), `machineryRollovers.seasons({ season })` once (no pacing: it changes
 * only in July and on a press; `season` is core's `rolloverCountdown(now).current`), the runs reads
 * through the scaffold's drawer, and W-B's `season/SeasonDetail` and `season/RolloverPresses`.
 *
 * The seams: nothing is drawn until W-A; the route is not linked from anywhere until the page lands
 * (`HEALTH_FAMILY_PAGE.rollovers` stays `mocked`).
 */
export function RolloversRoute(): ReactNode {
  return null;
}
