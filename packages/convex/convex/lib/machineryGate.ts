/**
 * **The gate on a run's writes, by the page it lists on** (B01-8d-2, D351; ruling 15's one
 * capability per pipeline): *Mark failed*, *Wait*, a request to stop and their inverses on a Corpus
 * run need `machinery.corpus`, on an Enrichment run `machinery.enrichment`, and on a summer aerial
 * stage row (B05-3, D365: its own entry, the same laptop-run writes as Enrichment's, Stop undrawn)
 * `machinery.enrichment` too. Reads stay `machinery.read`.
 *
 * **One function decides** ({@link requireWriterOfRun}): the run's page is `importRuns.listingOfRun`
 * (its stored `listedIn`; a campaign's pass, its campaign's page; an old unlisted row, its kind's),
 * and every press (`machineryWrites`) and every undo of one (`lib/undoHandlersMachinery.ts`) asks it.
 * The undo engine's own check is `undoPolicy`'s `machinery.corpus` (an undo row can't see the run's
 * listing); both capabilities are admin-only, and the inverse's write asks this gate again.
 */

import type { RunListing } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { listingOfRun } from '../importRuns';
import { requireCapability } from './auth';

/**
 * Refuse a caller who can't write runs on `listing`'s page; the caller's profile otherwise. Each
 * capability named as a literal, so the capability guard sees the gate that uses it.
 */
export async function requireRunWriter(
  ctx: MutationCtx,
  listing: RunListing,
): Promise<Doc<'profiles'>> {
  return listing === 'corpus'
    ? await requireCapability(ctx, 'machinery.corpus')
    : await requireCapability(ctx, 'machinery.enrichment');
}

/**
 * **The one rule for a write on a run**: the caller must write runs on the page the run lists on. A
 * kind core's table doesn't name (impossible while its guard holds) is held to Corpus's gate.
 */
export async function requireWriterOfRun(
  ctx: MutationCtx,
  run: Pick<Doc<'importRuns'>, 'kind' | 'listedIn' | 'parentRunId'>,
): Promise<Doc<'profiles'>> {
  return await requireRunWriter(ctx, listingOfRun(run) ?? 'corpus');
}
