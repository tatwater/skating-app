/**
 * **Each listed body's folded name keys, kept by one writer** (B01-7c, D325 amended). The Names
 * lane's email facts credit a claim's mentions to a body only when no other listed body in the state
 * goes by the same key (GR27). The counts are stored by core's `mentionKey` — which folds case, a
 * leading *the*, apostrophes and punctuation — so the namesake read asks by that key too, over every
 * name a body goes by (its shown name, each claim, each alias), never by the displayed name alone.
 *
 * - **The writer** ({@link syncBodyNameKeys}): a body's rows set to what its library row says — the
 *   name, the aliases (`bodyAliasesFor`: every claim and alias), the states and the standing — writing
 *   only what changed. Called by the library row's one writer (`rebuildBodyLibrary`) on every exit, so
 *   the keys follow every write the library does (the audit hook, the queue, the drift repair), and by
 *   the keys' backfill. A removed or rejected body carries none; a merged-away or deleted one has no
 *   library row, and none either.
 * - **The backfill** (`corpusTaskJobs:nameKeys`), begun with the corpus tasks' backfill. Until it has
 *   walked every row with nothing owed, {@link nameKeysPending} reads true and the namesake read says
 *   it can't tell (never a credit on keys not yet written).
 */

import { type LibraryStanding, nameKeyRows } from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

/** A body's key rows read at most: its names × its states, far under this. */
export const NAME_KEYS_READ = 512;

/** What a body's keys are derived from: its library row's names, states and standing. */
export type NameKeySource = {
  name: string;
  aliases: readonly string[];
  states: readonly string[];
  standing: LibraryStanding;
};

/** Whether a body of this standing goes by its names for a namesake read: not removed or rejected. */
export function carriesNameKeys(standing: LibraryStanding): boolean {
  return standing !== 'removed' && standing !== 'rejected';
}

/** The (key, state) rows a body should carry; none for a body gone, merged, removed or rejected. */
export function wantedNameKeys(src: NameKeySource | null): { key: string; state: string }[] {
  if (src === null || !carriesNameKeys(src.standing)) return [];
  return nameKeyRows([src.name, ...src.aliases], src.states);
}

const rowKey = (r: { key: string; state: string }) => `${r.key}\u0000${r.state}`;

/**
 * **A body's key rows set to `src`** (`null`: the body is gone or merged): the rows it lacks inserted,
 * the ones it no longer goes by deleted, nothing written when they agree — so an unchanged re-load
 * writes nothing. `dryRun` counts without writing.
 */
export async function syncBodyNameKeys(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  src: NameKeySource | null,
  opts: { dryRun?: boolean } = {},
): Promise<{ inserted: number; deleted: number }> {
  const existing = await ctx.db
    .query('bodyNameKeys')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(NAME_KEYS_READ);
  const want = new Map(wantedNameKeys(src).map((r) => [rowKey(r), r]));
  let inserted = 0;
  let deleted = 0;
  for (const row of existing) {
    // Kept once; a key it no longer goes by, or a second copy, goes.
    if (want.delete(rowKey(row))) continue;
    if (opts.dryRun !== true) await ctx.db.delete(row._id);
    deleted++;
  }
  for (const r of want.values()) {
    if (opts.dryRun !== true) await ctx.db.insert('bodyNameKeys', { ...r, waterBodyId });
    inserted++;
  }
  return { inserted, deleted };
}

/**
 * Whether the keys can't yet be trusted: their backfill hasn't walked every library row, or a row it
 * couldn't write is owed (`jobFailures`, parked or not). The namesake read fails safe while it is.
 */
export async function nameKeysPending(ctx: QueryCtx): Promise<boolean> {
  const run = await ctx.db
    .query('corpusTaskJobRuns')
    .withIndex('by_job', (q) => q.eq('job', 'nameKeys'))
    .first();
  if (run?.done !== true) return true;
  const owed = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) => q.eq('job', 'nameKeysBackfill'))
    .first();
  return owed !== null;
}
