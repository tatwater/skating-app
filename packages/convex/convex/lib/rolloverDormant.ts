/**
 * **The going-dormant list's one writer** (B01-8h-2, the founder's V2 (c), provisional D422): a
 * standing walk (`standing.runStandingRollover`, the July pass or a dry run) hands each page of the
 * bodies it made — or would make — dormant here, and this keeps it as one `rolloverDormantPages` row.
 *
 * Every entry is cut to core's bounds at the write (the name to `DORMANT_NAME_MAX` characters, the
 * states to `DORMANT_STATES_MAX`), and a page to `DORMANT_PAGE_ENTRIES`, so a row can never pass the
 * 8,192-item array cap or the 1 MiB document limit whatever the corpus holds. A `walk`-ordered page
 * (the July pass's) is sorted largest first within itself; an `areaDesc` page (a dry run's, which
 * walks the library largest first) is kept in the order handed. A place, never a person.
 *
 * One insert a page: a walk that keeps 24,000 bodies writes 48 rows over its whole run.
 */

import {
  DORMANT_PAGE_ENTRIES,
  DORMANT_STATES_MAX,
  type DormantOrder,
  dormantKeepUntil,
  dormantName,
} from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** One body on the list, as the walk hands it (a place: its name, states, area, completeness). */
export interface DormantEntryInput {
  waterBodyId: Id<'waterBodies'>;
  name: string;
  states: readonly string[];
  areaSqM: number | null;
  completeHave: number | null;
  completeOf: number | null;
}

/** What one page is: its run, the season, whether it was applied, its place and its order. */
export interface DormantPageInput {
  runId: Id<'importRuns'>;
  season: number;
  applied: boolean;
  page: number;
  order: DormantOrder;
  entries: readonly DormantEntryInput[];
  now: number;
}

/**
 * Keep one page of a walk's going-dormant list. Refuses a page past `DORMANT_PAGE_ENTRIES` (the walk
 * must split it: a silent cut would drop bodies from the record) and writes nothing for an empty one.
 * Returns the row's id, or `null` when there was nothing to keep.
 */
export async function writeDormantPage(
  ctx: MutationCtx,
  { runId, season, applied, page, order, entries, now }: DormantPageInput,
): Promise<Id<'rolloverDormantPages'> | null> {
  if (entries.length === 0) return null;
  if (entries.length > DORMANT_PAGE_ENTRIES) {
    throw new Error(
      `rolloverDormant: a page of ${entries.length} entries, past ${DORMANT_PAGE_ENTRIES}; split it`,
    );
  }
  if (!Number.isInteger(page) || page < 0) {
    throw new Error(`rolloverDormant: page ${page} is not a whole number from 0`);
  }
  const kept = entries.map((e) => ({
    waterBodyId: e.waterBodyId,
    name: dormantName(e.name),
    states: e.states.slice(0, DORMANT_STATES_MAX),
    areaSqM: finiteOrNull(e.areaSqM),
    completeHave: finiteOrNull(e.completeHave),
    completeOf: finiteOrNull(e.completeOf),
  }));
  if (order === 'walk') kept.sort((a, b) => (b.areaSqM ?? -1) - (a.areaSqM ?? -1));
  return await ctx.db.insert('rolloverDormantPages', {
    runId,
    season,
    applied,
    page,
    order,
    entries: kept,
    writtenAt: now,
    keepUntil: dormantKeepUntil(applied, now),
  });
}

const finiteOrNull = (n: number | null): number | null =>
  n !== null && Number.isFinite(n) ? n : null;
