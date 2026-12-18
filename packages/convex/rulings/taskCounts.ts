/**
 * **The Corpus queue's counts without some rows** (B07 §2.1): `corpusTaskCounts` is a tally each write
 * moves by its own delta (`lib/corpusTasks.moveCounts`), and the seed and a refresh drop tasks (the
 * Pre-Season Pass's, a dropped drawing's, a pair whose second body is gone) and place names. So the
 * filter takes what each dropped row stood in out of the counts as they cross, by the writer's own
 * keys.
 *
 * Lives outside `convex/`, like the rulings: nothing deployed reads it.
 */

import type { Doc } from '../convex/_generated/dataModel';
import { countKeysOf } from '../convex/lib/corpusTasks';

/** The tables whose rows stand in a `corpusTaskCounts` row. */
export const TASK_COUNTED_TABLES = ['corpusTasks', 'corpusPlaceNames'] as const;

/**
 * The count rows a task or a place name stands in: a task's lane and tab while open; a place name's
 * lane while open, as `lib/placeNameRows` moves it.
 */
export function taskCountKeysOf(
  table: (typeof TASK_COUNTED_TABLES)[number],
  row:
    | Pick<Doc<'corpusTasks'>, 'status' | 'lane' | 'facet'>
    | Pick<Doc<'corpusPlaceNames'>, 'status'>,
): string[] {
  if (table === 'corpusPlaceNames') {
    return countKeysOf(
      row.status === 'open' ? { status: 'open', lane: 'placeNames', facet: '' } : null,
    );
  }
  return countKeysOf(row as Pick<Doc<'corpusTasks'>, 'status' | 'lane' | 'facet'>);
}
