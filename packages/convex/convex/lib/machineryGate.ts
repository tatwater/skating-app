/**
 * **The gate on a run's writes, by the page it lists on** (B01-8d-2, D351; ruling 15's one
 * capability per pipeline): *Mark failed*, *Wait* and their inverses on a Corpus run need
 * `machinery.corpus`, on an Enrichment run `machinery.enrichment`. Reads stay `machinery.read`.
 *
 * PLACEHOLDER (B01-8d-2 seams): the gate is real, but nothing calls it yet. S8 wires it into
 * `machineryWrites` and decides a run's listing there (its stored `listedIn`; an unlisted pass, its
 * campaign's; an old unlisted row, its kind's page, core's `pageOfKind`).
 */

import type { RunListing } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { requireCapability } from './auth';

/** Refuse a caller who can't write runs on `listing`'s page; the caller's profile otherwise. */
export async function requireRunWriter(
  ctx: MutationCtx,
  listing: RunListing,
): Promise<Doc<'profiles'>> {
  return listing === 'enrichment'
    ? await requireCapability(ctx, 'machinery.enrichment')
    : await requireCapability(ctx, 'machinery.corpus');
}
