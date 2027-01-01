/**
 * **Which water a track was skated on** (D44): its points sampled and matched to the listed bodies
 * they lie on, or within 120 m of. Asked as a track is uploaded (`gpsActivities.ingestTrack`), as a
 * watch delivers one (`deliveries`), and again before a new body is drawn from one
 * (`waterBodies.create`, D36), so the three can't disagree.
 */

import { type BBox, nearestBodyForPoint, pointInPolygon, samplePath } from '@skating/core';
import type { LineString, MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { listedBodiesNearCoord, METERS_PER_DEG_LAT } from './geoNear';

/**
 * How far off a known body's polygon a track may still resolve to it — the same parking/approach
 * reasoning as `waterBodies.resolveBodyForCoord`, but tighter: a *skate* starts on the ice, and a
 * generous buffer here would snap a new pond onto the big lake next door and silently defeat D14.
 */
const TRACK_RESOLVE_BUFFER_M = 120;

/**
 * How many points along a track we test when looking for the bodies it spans. A skate can cross from
 * a lake into its channel and back; sampling a bounded number of points catches that without walking
 * a 3,000-point path against every candidate polygon (which is the read/CPU trap). The sampler
 * itself is `@skating/core`'s `samplePath`, shared with the bay stamp (A09).
 */
const SPAN_SAMPLE_POINTS = 24;

/**
 * Resolve a track to the water body (or bodies) it was skated on — **D44**.
 *
 * Returns the primary body (where most of the skate happened) plus every body the track touches, for
 * a skate that spans a lake and its channel. `null` primary means the track matched nothing known,
 * which is the D14 signal that this may be new water — never an error.
 */
export async function resolveTrackToBodies(
  ctx: QueryCtx | MutationCtx,
  path: LineString,
): Promise<{ primary: Id<'waterBodies'> | null; all: Id<'waterBodies'>[] }> {
  const samples = samplePath(path, SPAN_SAMPLE_POINTS);
  return rankSampleBodies(await resolveTrackSamples(ctx, samples));
}

/**
 * The primary body and every body touched, from what each sample counts toward. Count how many
 * sampled points fall on each body — "where was most of this skate" is a far better primary than
 * "where did it start", which would pick the channel you left from.
 */
export function rankSampleBodies(perSample: readonly (Id<'waterBodies'>[] | null)[]): {
  primary: Id<'waterBodies'> | null;
  all: Id<'waterBodies'>[];
} {
  const hits = new Map<Id<'waterBodies'>, number>();
  for (const bodies of perSample) {
    for (const id of bodies ?? []) hits.set(id, (hits.get(id) ?? 0) + 1);
  }
  if (hits.size === 0) return { primary: null, all: [] };

  const ranked = [...hits.entries()].sort((a, b) => b[1] - a[1]);
  const primary = ranked[0]?.[0] ?? null;
  return { primary, all: ranked.map(([id]) => id) };
}

/** A box `meters` around `p` on core's ruler (`lib/geoNear`'s `METERS_PER_DEG_LAT`). */
function discBox(p: { lat: number; lng: number }, meters: number): BBox {
  const lat = meters / METERS_PER_DEG_LAT;
  const lng = meters / (METERS_PER_DEG_LAT * Math.max(0.1, Math.cos((p.lat * Math.PI) / 180)));
  return { minLat: p.lat - lat, maxLat: p.lat + lat, minLng: p.lng - lng, maxLng: p.lng + lng };
}

/** Whether `inner` lies inside `outer`. */
function within(inner: BBox, outer: BBox): boolean {
  return (
    inner.minLat >= outer.minLat &&
    inner.maxLat <= outer.maxLat &&
    inner.minLng >= outer.minLng &&
    inner.maxLng <= outer.maxLng
  );
}

/**
 * **What each sampled point counts toward** (D44): the bodies whose outline holds it, or else the
 * nearest within {@link TRACK_RESOLVE_BUFFER_M} (a point just off the edge — GPS noise near shore, a
 * simplified boundary — so shoreline jitter doesn't read as new water), or `[]` for none — and
 * `null` where the lookups can't vouch for the answer, so the point counts toward nothing.
 *
 * Each point is looked up over its buffer (`lib/geoNear`'s `listedBodiesNearCoord`, its coord's own cells
 * first) unless an earlier complete lookup's box already holds its whole buffer — so a path that
 * lingers on one spot costs one lookup, not twenty-four. The lookups share the transaction (`share`:
 * the distinct samples still to place). A point is placed by a complete read whose box holds its buffer (any
 * answer), or by its own lookup's whole read of its cells (a body holding it; no nearest-within-
 * buffer guess from a partial read), and otherwise not at all: never on a neighbor the partial read
 * happened to reach.
 */
export async function resolveTrackSamples(
  ctx: QueryCtx,
  samples: readonly { lat: number; lng: number }[],
): Promise<(Id<'waterBodies'>[] | null)[]> {
  return (await classifyTrackSamples(ctx, samples)).map((c) => {
    if (c === null) return null;
    if (c.inside.length > 0) return c.inside;
    if (!c.complete) return null;
    return c.near === null ? [] : [c.near];
  });
}

/** What one sampled point fell on: the bodies whose outline holds it, or the nearest within the buffer. */
export interface SampleClass {
  /** The listed bodies whose outline holds it. */
  inside: Id<'waterBodies'>[];
  /** Holding none, the nearest within {@link TRACK_RESOLVE_BUFFER_M}, from a read that reached it. */
  near: Id<'waterBodies'> | null;
  /** Whether a complete read's box held the point's whole buffer, so `near` can be trusted. */
  complete: boolean;
}

/**
 * Each sample's bodies, inside and near apart (B09 §4.1): {@link resolveTrackSamples}' one lookup,
 * before it folds the two together. A watch maker's delivery asks both questions of it — near a lake
 * to be invited, inside an outline to keep a track. `null` where the lookups can't vouch for the
 * point at all.
 */
export async function classifyTrackSamples(
  ctx: QueryCtx,
  samples: readonly { lat: number; lng: number }[],
): Promise<(SampleClass | null)[]> {
  const byId = new Map<Id<'waterBodies'>, Doc<'waterBodies'>>();
  const complete: BBox[] = [];
  const trust: ('complete' | 'point' | 'none')[] = [];
  for (const [k, sample] of samples.entries()) {
    const reach = discBox(sample, TRACK_RESOLVE_BUFFER_M);
    if (complete.some((box) => within(reach, box))) {
      trust.push('complete');
      continue;
    }
    const share = new Set(samples.slice(k).map((p) => `${p.lat},${p.lng}`)).size;
    const near = await listedBodiesNearCoord(ctx, sample, TRACK_RESOLVE_BUFFER_M, { share });
    for (const [id, body] of near.byId) byId.set(id, body);
    if (!near.truncated && within(reach, near.box)) {
      complete.push(near.box);
      trust.push('complete');
    } else trust.push(near.pointComplete ? 'point' : 'none');
  }
  const shaped = [...byId.values()].map((b) => ({
    ref: b._id,
    polygon: b.polygon as unknown as Polygon | MultiPolygon,
    surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
  }));
  return samples.map((sample, k) => {
    const how = trust[k];
    if (how === 'none') return null;
    const holding = shaped.filter((c) => pointInPolygon(sample, c.polygon)).map((c) => c.ref);
    const complete = how === 'complete';
    // Nothing holds it: the nearest within the buffer, only from a read that reached the buffer.
    const near =
      holding.length === 0 && complete
        ? nearestBodyForPoint(sample, shaped, TRACK_RESOLVE_BUFFER_M)
        : null;
    return { inside: holding, near, complete };
  });
}
