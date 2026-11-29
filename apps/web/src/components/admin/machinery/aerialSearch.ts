import { isAerialCampaignId } from '@skating/core';

import { runOf } from './machinerySearch';

/**
 * **Machinery › Summer aerial's place in the URL** (B05-3, D364), validated, never trusted (the
 * route's `validateSearch`, `/admin/machinery/aerial`):
 *
 * - **`build`**: a campaign id (`naip-YYYYMMDD`, a pilot's `naip-pilot-YYYYMMDD`; core's
 *   `isAerialCampaignId`). Opens that build's page in the detail column; `run-aerial.sh` prints it.
 * - **`run`**: an `importRuns` id — a stage row's, as the run log's `consoleRunPath` and a run link
 *   elsewhere in the console give it. Opens the build that row belongs to (`machineryAerial.build`
 *   by `runId`), with that row shown. Kept beside `build` when both are given; the page reads
 *   `build` first.
 *
 * Anything else is dropped, and so is a value of the wrong shape.
 */

/** What the page's search holds, every default left out. */
export type AerialSearch = { build?: string; run?: string };

/** The route's `validateSearch`. */
export function validateAerialSearch(raw: Record<string, unknown>): AerialSearch {
  const build = typeof raw.build === 'string' ? raw.build.trim() : '';
  const run = runOf(raw.run);
  return {
    ...(isAerialCampaignId(build) && { build }),
    ...(run !== null && { run }),
  };
}
