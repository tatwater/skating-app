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
import { photoOf } from '../authorView';
import { geoFactsOf, placesOf, townsWithStateOf } from '../bodyGeo';
import { openAsksFor } from '../bodyLibrary';
import type { CorpusDecidedState, CorpusPersonRef } from '../corpusTaskViews';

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
  private readonly bodies = new Map<string, Promise<Doc<'waterBodies'> | null>>();
  private readonly geos = new Map<string, Promise<Doc<'bodyGeoFacts'> | null>>();
  constructor(
    readonly ctx: QueryCtx,
    readonly viewer: Doc<'profiles'>,
  ) {}

  profile(id: Id<'profiles'> | undefined): Promise<Doc<'profiles'> | null> {
    if (id === undefined) return Promise.resolve(null);
    return once(this.profiles, id, () => this.ctx.db.get(id));
  }

  /**
   * A task's body, once a request (B01-7b): a page of pairs often shares one body as every row's A —
   * a large lake flagged against many ponds — and a body near 1 MiB read once a row would pass a
   * query's bytes at a few dozen rows.
   */
  body(id: Id<'waterBodies'>): Promise<Doc<'waterBodies'> | null> {
    return once(this.bodies, id, () => this.ctx.db.get(id));
  }

  /** A body's geometry facts (`geoFactsOf`), once a request, beside its body. */
  geo(id: Id<'waterBodies'>): Promise<Doc<'bodyGeoFacts'> | null> {
    return once(this.geos, id, () => geoFactsOf(this.ctx, id));
  }
}

/** The read cached under `key`, started once. */
function once<V>(cache: Map<string, Promise<V>>, key: string, read: () => Promise<V>): Promise<V> {
  let found = cache.get(key);
  if (found === undefined) {
    found = read();
    cache.set(key, found);
  }
  return found;
}

/** Square meters as acres, or `null` when none are on file. */
export function acresOf(sqM: number | undefined): number | null {
  return sqM === undefined || !Number.isFinite(sqM) ? null : sqM / SQM_PER_ACRE;
}

/**
 * Where the body is, as a row says it: the lead town with its state, from the places the geometry
 * facts computed by today's rule (`placesOf`); else the body's states; `''` with neither.
 */
export function placeOf(
  body: Pick<Doc<'waterBodies'>, 'states'>,
  geo: Doc<'bodyGeoFacts'> | null,
): string {
  const town = townsWithStateOf(placesOf(geo))?.[0];
  if (town) return town.state ? `${town.name}, ${town.state}` : town.name;
  return (body.states ?? []).join(', ');
}

/** A person as a row or item names them; `null` when their profile is gone. */
export function corpusPersonOf(p: Doc<'profiles'> | null): CorpusPersonRef | null {
  return p === null ? null : { userId: p._id, displayName: p.displayName, ...photoOf(p) };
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
    by: corpusPersonOf(by),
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

/**
 * **A shape thumbnail's ring** (B01-7d, GR44 — 7c's GR25 rule): `[lng, lat]` pairs of a pin's or a
 * feature's own shape, simplified on the server, drawn alone on the console's grid at its own scale —
 * never the lake's shore, which would read each lake whole per card.
 */
export type ThumbRing = [number, number][];
