/**
 * **Machinery's status group** (board 6.0's status bar), stated with `ConsoleStatus` on every
 * Machinery page: the lamp — *Running · Imagery pump* **+1** (the `+1`'s tooltip lists the rest; the
 * tooltip says *As of 14:12*), or *Nothing running* — from the console's summary's `running` list
 * (`useHealthSummary`) and the frame's lanes' corpus and enrichment runs (`useMachineryLanes`), a run
 * dropped once its `runningSince` passes the action limit on the browser's clock; then *Updated 14:12*
 * (`summary.answeredAt`). Not on the other console modes.
 *
 * PLACEHOLDER (B01-8e-2 seams): states nothing yet (an empty group would draw a separator). W9 owns
 * this file.
 */
export function MachineryStatus() {
  return null;
}
