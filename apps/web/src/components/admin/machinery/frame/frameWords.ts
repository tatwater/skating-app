/**
 * **The words Machinery's frame says in the status bar** (B01-8e-2) — the lamp, its tooltip and
 * *Updated*. One module for the copy pass. The lamp reads the console's summary on its ten-minute
 * look, so every word that could sound live says *as of* (Ma84): a run of a few seconds can start and
 * finish between two looks, and the lamp never claims it saw everything.
 *
 * Nothing here is about the ice (D3): a run is the machinery at work, never a claim about conditions.
 */

/** The lamp with nothing on: the founder's review-3 words. */
export const NOTHING_RUNNING = 'Nothing running';
/** The lamp with something on: "Running · Pump live satellite imagery". */
export const runningWords = (title: string) => `Running · ${title}`;
/** The rest, beside the lamp: "+2". */
export const moreWords = (n: number) => `+${n.toLocaleString('en-US')}`;
/** The summary's answer time, after the lamp: "Updated 14:10". */
export const updatedWords = (clock: string) => `Updated ${clock}`;

/** The tooltip's title: when the look was taken. */
export const asOfWords = (clock: string) => `As of ${clock}`;
/** One running job in the tooltip: "Pump live satellite imagery, since 14:02". */
export const runningSinceWords = (title: string, clock: string) => `${title}, since ${clock}`;
/**
 * The tooltip's foot, when something was running. The sidebar's lanes are paced to the same ten
 * minutes, so a laptop run starting or finishing can be that late here too.
 */
export const LOOK_NOTE =
  'Machinery takes a fresh look about every ten minutes, so a short run can start and finish in between, and a Corpus or Enrichment run can take up to ten minutes to show up or clear.';
/** The tooltip, when nothing was running. */
export const NOTHING_LOOK_NOTE =
  'Nothing was running at the last look. Machinery takes a fresh look about every ten minutes, so a short run can start and finish in between, and a Corpus or Enrichment run can take up to ten minutes to show up.';

/** The laptop runs the lamp names (from the sidebar's lanes, not the summary). */
export const CORPUS_RUN = 'Corpus run';
export const ENRICHMENT_RUN = 'Enrichment run';
/** A summer aerial build's stage running on the laptop (B05-3). */
export const AERIAL_RUN = 'Summer aerial build';
