/**
 * **What every lane's rows and items read alike** (B01-7a's, moved here by B01-7b's seams): the
 * request's shared reads, a body's acres and place, a decided task's lock facts, and what is attached
 * to a body. `lib/corpusTaskViews.ts` re-exports each, and the per-lane modules
 * (`lib/corpusViews/duplicates.ts`, `bays.ts`) import them from here — so a lane module never imports
 * the dispatcher back, which would close an import cycle (`importCycles.test.ts`).
 */

import { SQM_PER_ACRE } from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { placesOf, townsWithStateOf } from '../bodyGeo';
import { openAsksFor } from '../bodyLibrary';
import type { CorpusDecidedState } from '../corpusTaskViews';

/** Reports and landmarks an item counts at most; past it, `capped`. */
export const ATTACHED_CAP = 50;

/** What is attached to a body, as an item draws it. */
export type AttachedView = { reports: number; landmarks: number; asks: number; capped: boolean };

/**
 * One request's reads of what several rows share: each profile and body once. A list's deciders
 * repeat, and an item's task and its earlier decision may share a decider.
 */
export class CorpusReader {
  private readonly profiles = new Map<string, Promise<Doc<'profiles'> | null>>();
  constructor(
    readonly ctx: QueryCtx,
    readonly viewer: Doc<'profiles'>,
  ) {}

  profile(id: Id<'profiles'> | undefined): Promise<Doc<'profiles'> | null> {
    if (id === undefined) return Promise.resolve(null);
    let read = this.profiles.get(id);
    if (read === undefined) {
      read = this.ctx.db.get(id);
      this.profiles.set(id, read);
    }
    return read;
  }
}

/** Square meters as acres, or `null` when none are on file. */
export function acresOf(sqM: number | undefined): number | null {
  return sqM === undefined || !Number.isFinite(sqM) ? null : sqM / SQM_PER_ACRE;
}

/**
 * Where the body is, as a row says it: the lead town with its state, from the places the geometry
 * facts computed by today's rule (`placesOf`); else the body's states; `''` with neither.
 */
export function placeOf(body: Doc<'waterBodies'>, geo: Doc<'bodyGeoFacts'> | null): string {
  const town = townsWithStateOf(placesOf(geo))?.[0];
  if (town) return town.state ? `${town.name}, ${town.state}` : town.name;
  return (body.states ?? []).join(', ');
}

/** A decided task's lock facts; `null` for a task no person decided (open or left). */
export async function decidedOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<CorpusDecidedState | null> {
  if (
    task.status !== 'decided' ||
    task.decision === undefined ||
    task.decisionActionId === undefined
  ) {
    return null;
  }
  const by = await r.profile(task.decidedByUserId);
  return {
    at: task.decidedAt ?? task.refreshedAt,
    by: by ? { userId: by._id, displayName: by.displayName } : null,
    decision: task.decision,
    actionId: task.decisionActionId,
    byMe: task.decidedByUserId === r.viewer._id,
  };
}

/** What is attached to the body: reports and live landmarks counted to the cap, and its open asks. */
export async function attachedOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<AttachedView> {
  const reports = await ctx.db
    .query('reports')
    .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
    .take(ATTACHED_CAP + 1);
  const landmarks = await ctx.db
    .query('bodyLandmarks')
    .withIndex('by_water_body_removed', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('removedAt', undefined),
    )
    .take(ATTACHED_CAP + 1);
  // The library's own rule for a body's open asks, so the item and the library row agree.
  const asks = await openAsksFor(ctx, waterBodyId);
  return {
    reports: Math.min(reports.length, ATTACHED_CAP),
    landmarks: Math.min(landmarks.length, ATTACHED_CAP),
    asks: asks.count,
    capped: reports.length > ATTACHED_CAP || landmarks.length > ATTACHED_CAP || asks.capped,
  };
}

/** What the dispatcher hands a lane's row and item builders: the task, its body and geometry facts. */
export type LaneViewContext = {
  r: CorpusReader;
  task: Doc<'corpusTasks'>;
  /** The task's body (`waterBodyId`; a pair's lesser id): never gone here — the dispatcher drops it. */
  body: Doc<'waterBodies'>;
  geo: Doc<'bodyGeoFacts'> | null;
};
