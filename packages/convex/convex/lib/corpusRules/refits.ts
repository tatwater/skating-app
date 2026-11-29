/**
 * **The Chord re-fits lane's rung** (B01-7c, D324): rule 4 of `lib/corpusRules` for a re-fit task —
 * what each review offers (GR22), from the bay as stored and its side row:
 *
 * - a `kept` review: *Take the re-fit* (`takeRefit`) or *Keep as drawn* (`keepAsDrawn`);
 * - a `refitted` one: *Keep the re-fit* (`keepRefit`) only — its drawing no longer fits the lake, so
 *   it is drawn for comparison and never offered back (D10);
 * - a stale mouth: *Keep the re-clipped outline* (`keepReclip`), which drops the mouth;
 * - a review with no side row (none exists anywhere: the derive-at-read path is not built): *Keep as
 *   it is* (`keepAsIs`), which clears the review.
 *
 * And what refuses them all: the bay gone or removed, or its question answered since (a redraw, a
 * mouth save, or a settle in another tab). The settle (`corpusRefits.settleRefit`) asks this same
 * rung through `assertCorpusVerb`, so a lever is never drawn that its write refuses (D217).
 */

import { refitOutcomeOf } from '@skating/core';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusLaneRung, CorpusLaneRungOf, CorpusVerb } from '../corpusRules';
import { currentRefitRow } from '../corpusTasks';

/** The bay this task asks about is gone outright. */
export const BAY_GONE = 'This bay no longer exists.';
/** The bay was delisted since. */
export const BAY_REMOVED = 'This bay was delisted, so there is nothing to decide.';
/** The bay's question was answered since — redrawn, its mouth moved, or settled elsewhere. */
export const BAY_ANSWERED =
  'This bay’s outline was redrawn or settled since, so nothing is left to decide.';
/** A verb the bay's review doesn't offer (a client's mistake; never drawn). */
export const REFIT_NOT_OFFERED: Record<
  'takeRefit' | 'keepAsDrawn' | 'keepRefit' | 'keepReclip' | 'keepAsIs',
  string
> = {
  takeRefit: 'Only a re-fit that was held back can be taken.',
  keepAsDrawn: 'Only a bay whose re-fit was held back can be kept as drawn.',
  keepRefit: 'Only a re-fit that was applied can be kept.',
  keepReclip: 'Only a bay whose mouth no longer fits can keep its trimmed outline.',
  keepAsIs: 'This re-fit is on record; choose one of its own answers.',
};
/**
 * An answer's undo once the bay was asked about again since — a later campaign moved its lake's shore:
 * a settle's (`undoHandlersCorpus`) and a redraw's or mouth save's (`undoHandlersBody`, GR24).
 */
export const REFIT_ASKED_AGAIN = 'This bay was asked about again since; decide it from its lane.';
/**
 * An answer's undo once the lake's shore moved since it (a re-fit applied quietly, say): the outline
 * and question it would put back were fitted to the old shore.
 */
export const REFIT_SHORE_MOVED =
  'The lake’s shore has moved since, so this answer can’t be taken back.';
/** *Take the re-fit* on a kept review whose side row recorded no re-fit outline. */
export const NO_REFIT_RECORDED = 'Nothing records the re-fit’s outline, so it can’t be taken.';

/** The verbs a bay's review offers (GR22), from its outcome and whether its side row stands. */
export function refitOffers(
  outcome: 'kept' | 'refitted' | 'stale',
  hasRow: boolean,
): readonly CorpusVerb[] {
  if (!hasRow) return ['keepAsIs'];
  if (outcome === 'kept') return ['takeRefit', 'keepAsDrawn'];
  if (outcome === 'refitted') return ['keepRefit'];
  return ['keepReclip'];
}

/**
 * The bay a re-fit task asks about (its `subjectId`), read whole: the rung, the settle and the item
 * read it, never its lake's outline.
 */
export async function bayOfTask(
  ctx: QueryCtx,
  task: Pick<Doc<'corpusTasks'>, 'subjectId'>,
): Promise<Doc<'waterBodySubAreas'> | null> {
  const id = ctx.db.normalizeId('waterBodySubAreas', task.subjectId);
  return id === null ? null : ctx.db.get(id);
}

/** The Chord re-fits lane's rung: the bay and its side row read once a task, never the lake. */
export const refitsRung: CorpusLaneRungOf = (ctx, task) => refitsRungOf(ctx, task);

/** The rung itself, asked of the task alone (a row reads its lake's library row, not the lake). */
export async function refitsRungOf(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
): Promise<CorpusLaneRung> {
  const bay = await bayOfTask(ctx, task);
  if (bay === null) return { refusal: () => BAY_GONE };
  if (bay.removedAt !== undefined) return { refusal: () => BAY_REMOVED };
  const outcome = refitOutcomeOf(bay);
  if (outcome === null) return { refusal: () => BAY_ANSWERED };
  const row = await currentRefitRow(ctx, bay);
  const offers = refitOffers(outcome, row !== null);
  return {
    offers: (verb) => offers.includes(verb),
    refusal: (verb) => {
      if (!offers.includes(verb)) {
        return REFIT_NOT_OFFERED[verb as keyof typeof REFIT_NOT_OFFERED] ?? BAY_ANSWERED;
      }
      if (verb === 'takeRefit' && row?.notKept === undefined) return NO_REFIT_RECORDED;
      return null;
    },
  };
}
