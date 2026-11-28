import { runOf } from './machinerySearch';

/**
 * **Machinery › Enrichment's place in the URL**, validated, never trusted (the route's
 * `validateSearch`):
 *
 * - **`run`**: an `importRuns` id. Opens that run's page. A run that lists on Corpus is replaced
 *   onto Corpus's page by the page itself (it reads the run's lane), so an old imports-page `?run=` link
 *   lands wherever its run lists.
 *
 * Anything else is dropped, and so is a value of the wrong shape.
 */

/** What the page's search holds, every default left out. */
export type EnrichmentSearch = { run?: string };

/** The route's `validateSearch`. */
export function validateEnrichmentSearch(raw: Record<string, unknown>): EnrichmentSearch {
  const run = runOf(raw.run);
  return run === null ? {} : { run };
}
