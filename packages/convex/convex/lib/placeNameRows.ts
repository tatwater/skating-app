/**
 * **Place names' one writer** (B01-7c, GR26): the only path that inserts a `corpusPlaceNames` row or
 * patches its `status`, so the lane's count moves with every status in the same transaction — the
 * `inboxCounts` pattern, 7a's count rows: `open:placeNames` in `corpusTaskCounts`, moved through the
 * Corpus writer's own `moveCounts` (a place name stands in as `{ status: 'open', lane: 'placeNames' }`
 * while it is open). It keeps `searchText` too (the library's search rule over `name` and `aliases`,
 * core's `librarySearchText`), so a renamed name is found by its new spellings in the same write.
 *
 * Every writer calls it: `importBatch`, `setLake`, `dismiss`, `reopen`, `fileAsSpelling`,
 * `setSpellings`, `lib/landmarkRows.ts`' `placeCorpusName` (which `landmarks.create` calls), and their
 * inverses. `corpusTaskWriters.test.ts` holds every writer of `corpusPlaceNames.status` to it. A row
 * deleted outright (the dev seed's clear) leaves through {@link deletePlaceName}, which moves the
 * count down; the repair's recount ({@link repairPlaceNameCount}) is the net for anything else.
 *
 * It imports no function module (`importCycles.test.ts`). Nothing here says or implies anything about
 * the ice (D3).
 */

import { type CorpusNameStatus, librarySearchText } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { type Counted, countKeysOf, moveCounts } from './corpusTasks';

/** What a write changes on a place name: any of its fields, its status among them. */
export type PlaceNamePatch = Partial<Omit<Doc<'corpusPlaceNames'>, '_id' | '_creationTime'>> & {
  status?: CorpusNameStatus;
};

/** A whole new place name, as the load inserts it (its search text is the writer's). */
export type PlaceNameInsert = Omit<Doc<'corpusPlaceNames'>, '_id' | '_creationTime' | 'searchText'>;

/** The count row a place name stands in while it is open (none once placed or dismissed). */
const PLACE_NAMES_KEY = countKeysOf({ status: 'open', lane: 'placeNames', facet: '' })[0] as string;

/** What a place name moves the counts by: its lane's row while open, nothing otherwise. */
function counted(status: CorpusNameStatus | undefined): Counted | null {
  return status === 'open' ? { status: 'open', lane: 'placeNames', facet: '' } : null;
}

/** **The search text a place name is found by**: its name and every other spelling (GR26). */
export function placeNameSearchText(row: Pick<Doc<'corpusPlaceNames'>, 'name' | 'aliases'>) {
  return librarySearchText(row.name, row.aliases, []);
}

/**
 * **The one patch or insert of a place name's status**: `row` `null` inserts `next` (whole); else
 * `next` is patched onto `row`. Moves `open:placeNames` by the status it leaves and the one it takes,
 * and keeps `searchText` (rebuilt when `name` or `aliases` moves, or when the row has none yet).
 * Answers the row's id. A key set to `undefined` in `next` clears that field, as `patch` does.
 */
export async function writePlaceName(
  ctx: MutationCtx,
  row: Doc<'corpusPlaceNames'> | null,
  next: PlaceNamePatch | PlaceNameInsert,
): Promise<Id<'corpusPlaceNames'>> {
  if (row === null) {
    const whole = next as PlaceNameInsert;
    if (whole.status === undefined || whole.name === undefined || whole.aliases === undefined) {
      throw new ConvexError('A new place name needs its name, spellings and status.');
    }
    const id = await ctx.db.insert('corpusPlaceNames', {
      ...whole,
      searchText: placeNameSearchText(whole),
    });
    await moveCounts(ctx, null, counted(whole.status));
    return id;
  }
  const patch = next as PlaceNamePatch;
  const named = { name: patch.name ?? row.name, aliases: patch.aliases ?? row.aliases };
  const text = placeNameSearchText(named);
  await ctx.db.patch(row._id, {
    ...patch,
    ...(text !== row.searchText ? { searchText: text } : {}),
  });
  if (patch.status !== undefined && patch.status !== row.status) {
    await moveCounts(ctx, counted(row.status), counted(patch.status));
  }
  return row._id;
}

/**
 * A place name deleted outright — the dev seed's clear of its people's lakes — with its count moved
 * down while it was open. Nothing in the console deletes one: a decision keeps the row.
 */
export async function deletePlaceName(
  ctx: MutationCtx,
  row: Doc<'corpusPlaceNames'>,
): Promise<void> {
  await ctx.db.delete(row._id);
  await placeNameLeaving(ctx, row);
}

/**
 * The count moved for a place name a sweep is about to delete itself (the dev seed's generic drain,
 * which deletes the row after its clean-up callback): `open:placeNames` down while it was open.
 */
export async function placeNameLeaving(
  ctx: MutationCtx,
  row: Pick<Doc<'corpusPlaceNames'>, 'status'>,
): Promise<void> {
  await moveCounts(ctx, counted(row.status), null);
}

// ── The count's recount (the backfill and the repair's net) ─────────────────────────────────────

/**
 * The most open place names one recount reads, in one transaction under the count check's limits
 * (`COUNT_LIMITS`: 8 MiB — a place name is well under 4 KiB at its caps). The whole first load was
 * 238; past this the recount refuses ({@link PlaceNamesTooMany}) rather than miscount, and Machinery
 * records it — the paged backfill (`corpusTaskJobs:placeNameCount`) still counts any number.
 */
export const PLACE_NAME_COUNT_SCAN = 2_000;

/** Open place names past {@link PLACE_NAME_COUNT_SCAN}: too many to count in one transaction. */
export class PlaceNamesTooMany extends Error {}

/** The open place names counted, and the stored count row (if any). */
export async function placeNameCountDrift(
  ctx: QueryCtx,
): Promise<{ stored: number; tally: number; rowId: Id<'corpusTaskCounts'> | null }> {
  const open = await ctx.db
    .query('corpusPlaceNames')
    .withIndex('by_status_messages', (q) => q.eq('status', 'open'))
    .take(PLACE_NAME_COUNT_SCAN + 1);
  if (open.length > PLACE_NAME_COUNT_SCAN) {
    throw new PlaceNamesTooMany('the open place names are past their count scan');
  }
  const row = await ctx.db
    .query('corpusTaskCounts')
    .withIndex('by_key', (q) => q.eq('key', PLACE_NAMES_KEY))
    .first();
  return { stored: row?.count ?? 0, tally: open.length, rowId: row?._id ?? null };
}

/** Set `open:placeNames` to `tally`: how many rows it wrote (0 when it already says so). */
export async function writePlaceNameCount(
  ctx: MutationCtx,
  tally: number,
  known?: { stored: number; rowId: Id<'corpusTaskCounts'> | null },
): Promise<number> {
  const at =
    known ??
    (await (async () => {
      const row = await ctx.db
        .query('corpusTaskCounts')
        .withIndex('by_key', (q) => q.eq('key', PLACE_NAMES_KEY))
        .first();
      return { stored: row?.count ?? 0, rowId: row?._id ?? null };
    })());
  if (at.stored === tally && at.rowId !== null) return 0;
  if (at.rowId !== null) await ctx.db.patch(at.rowId, { count: tally });
  else await ctx.db.insert('corpusTaskCounts', { key: PLACE_NAMES_KEY, count: tally });
  return 1;
}

/** The lane's count recounted from the open rows, in one transaction: rows written (0 or 1). */
export async function repairPlaceNameCount(ctx: MutationCtx): Promise<number> {
  const drift = await placeNameCountDrift(ctx);
  if (drift.stored === drift.tally) return 0;
  return writePlaceNameCount(ctx, drift.tally, drift);
}
