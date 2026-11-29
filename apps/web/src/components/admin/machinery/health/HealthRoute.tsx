import { useRole } from '@/lib/useRole';

import { useHealthSummary } from '../healthSummary';
import { useMachineryLanes, useMachinerySidebar } from '../MachineryRoute';
import { useMachineryReadClock } from '../readClock';
import { type HealthPageState, HealthView } from './HealthView';
import { healthPageOf } from './healthModel';

/**
 * **Machinery › Health, wired** — the page `/admin/machinery/health` mounts (and `/admin/machinery`
 * lands on), beside the sidebar the frame hands it.
 *
 * - **The summary is the console's one read** (`useHealthSummary`: `machineryHealth.summary` on the
 *   ten-minute read clock, paced; the rail badge, the lane and the lamp draw from the same answer);
 *   never a read of its own.
 * - **Its own reads** (W8): `week` and `meters`, each sent the UTC day's start (`utcDayStart`), and
 *   Weather's `meterToday` paced to a minute (`usePacedRead`), as the Weather page reads it; each
 *   failure a toast (`useFailureToast`), never inline.
 * - **The gates**: every read waits on `machinery.read` (`useRole().can`); *Run now* is drawn only
 *   for `machinery.crons` (admins), the server judging each press (a refusal is a toast with its
 *   sentence, `sayRefusal`).
 * - **The drawer**: `?job=` (`validateHealthSearch`) opens `CronRunsDrawer` on a cron whose family has
 *   no built page, its tabs the family's crons (`healthFamilyJobs`), *Run now* in its foot
 *   (`footOf`) for the six.
 *
 * PLACEHOLDER (B01-8e-2 seams): the frame, the gates and the summary only; W8 owns this file and adds
 * the reads, the drawer and the writes.
 */
export function HealthRoute() {
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const { summary } = useHealthSummary();
  const lanes = useMachineryLanes();
  const sidebar = useMachinerySidebar('health');
  const page: HealthPageState =
    !canRead || summary === undefined
      ? { kind: 'loading' }
      : {
          kind: 'view',
          view: healthPageOf({
            summary,
            week: undefined,
            meters: undefined,
            openMeteoToday: undefined,
            lanes,
            now,
          }),
        };
  return <HealthView sidebar={sidebar} page={page} />;
}
