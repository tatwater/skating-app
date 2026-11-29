/**
 * **Place names' one writer** (B01-7c, GR26): the only path that inserts a `corpusPlaceNames` row or
 * patches its `status`, so the lane's count moves with every status in the same transaction — the
 * `inboxCounts` pattern, 7a's count rows: `open:placeNames` in `corpusTaskCounts`, moved through the
 * Corpus writer's own `moveCounts` (a place name stands in as `{ status: 'open', lane: 'placeNames' }`
 * while it is open). It keeps `searchText` too (the library's search rule over `name` and `aliases`).
 *
 * Every writer calls it: `importBatch`, `setLake`, `dismiss`, `reopen`, `fileAsSpelling`,
 * `setSpellings`, `lib/landmarkRows.ts`' `placeCorpusName` (which `landmarks.create` calls), and their
 * inverses. `corpusTaskWriters.test.ts` holds every writer of `corpusPlaceNames.status` to it.
 *
 * It imports no function module (`importCycles.test.ts`). Nothing here says or implies anything about
 * the ice (D3).
 *
 * PLACEHOLDER (S7, B01-7c): the seams' stub — throws until S7 writes it; nothing calls it before then.
 */

import type { CorpusNameStatus } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** What a write changes on a place name: any of its fields, its status among them. */
export type PlaceNamePatch = Partial<Omit<Doc<'corpusPlaceNames'>, '_id' | '_creationTime'>> & {
  status?: CorpusNameStatus;
};

/**
 * **The one patch or insert of a place name's status**: `row` `null` inserts `next` (whole); else
 * `next` is patched onto `row`. Moves `open:placeNames` by the status it leaves and the one it takes,
 * and keeps `searchText`. Answers the row's id. PLACEHOLDER (S7, B01-7c): throws until S7 writes it.
 */
export async function writePlaceName(
  _ctx: MutationCtx,
  _row: Doc<'corpusPlaceNames'> | null,
  _next: PlaceNamePatch,
): Promise<Id<'corpusPlaceNames'>> {
  throw new Error('PLACEHOLDER (S7, B01-7c): writePlaceName is not written yet');
}
