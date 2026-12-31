/**
 * The shell's search reads that aren't a search (B03 §11).
 *
 * `resolveRecents` turns the search plate's Recent picks — stored on the device as `{ kind, id }` —
 * back into display rows in one round trip, replacing a full `waterBodies.get`, `subAreas.listForBody`
 * or `profiles.getPublicProfile` per pick. Each row carries only what the Recent group draws (a lake's
 * places are one more document, its stored geometry facts), and a
 * pick that no longer resolves (a removed lake, a deleted bay, a person you can no longer see) comes
 * back `null` in its place, so the client drops it rather than drawing it half-known.
 *
 * `hitOutlines` is the shapes a typed search's rows draw (D576): the search rows carry none, so the
 * plate asks for the few lakes and bays it can show.
 */

import { normalizeUsername, type SilhouetteData, silhouetteRings, standingOf } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { getCurrentProfile } from './lib/auth';
import { publicAuthor } from './lib/authorView';
import { resolveSurvivor } from './lib/bodies';
import { placeNamesFor } from './lib/bodyGeo';
import { isListed } from './lib/listing';
import { mapRowFor, outlineRowFor } from './lib/mapRows';
import { profileAccess } from './lib/reportVisibility';
import { signedOut } from './lib/signedIn';

/** The most picks one call resolves — the Recent group shows six. */
export const RECENTS_MAX = 6;

const recentPick = v.union(
  v.object({ kind: v.literal('water_body'), id: v.string() }),
  /** A bay, by its own `waterBodySubAreas` id. */
  v.object({ kind: v.literal('sub_area'), id: v.string() }),
  /** A skater, by username. */
  v.object({ kind: v.literal('skater'), id: v.string() }),
);

type Outline = Pick<SilhouetteData, 'rings' | 'bbox'>;

type RecentRow =
  | {
      kind: 'water_body';
      id: string;
      waterBodyId: string;
      name: string;
      type: Doc<'waterBodies'>['type'];
      states: string[];
      /** Where it is and how big, as a search hit says them (D573): a Recent row reads as its hit did. */
      towns: string[];
      counties: string[];
      surfaceAreaSqM?: number;
      inactive?: true;
      outline?: Outline;
    }
  | {
      kind: 'sub_area';
      id: string;
      waterBodyId: string;
      name: string;
      parentName: string;
      outline?: Outline;
    }
  | {
      kind: 'skater';
      id: string;
      username: string;
      displayName: string;
      profileImageUrl?: string;
      trustClass: ReturnType<typeof publicAuthor>['trustClass'];
      /** A private profile: name and avatar, nothing to browse (D13). */
      private?: true;
    };

/**
 * The outline at card scale (`silhouetteRings`, the feed card's own simplification), or nothing for
 * a shape that isn't a polygon. The doc is already loaded for its name, so the cost is the
 * simplification alone — bounded by `SILHOUETTE_MAX_POINTS` on the way out and by six picks in.
 */
function outlineOf(polygon: Doc<'waterBodies'>['polygon']): { outline?: Outline } {
  if (polygon.type !== 'Polygon' && polygon.type !== 'MultiPolygon') return {};
  const { rings, bbox } = silhouetteRings(polygon as never);
  return rings.length > 0 ? { outline: { rings, bbox } } : {};
}

/**
 * The Recent group's rows (B03 §11), in pick order, `null` where a pick no longer resolves. The same
 * gates as the reads it replaces: a lake follows its merge (D36) and must be listed and not taken
 * down (A07b) — a dormant one comes back marked `inactive`, as search marks it; a bay must be live
 * on a lake that is; a skater answers to `profileAccess` — hidden is `null`, private is name and
 * avatar only.
 */
export const resolveRecents = query({
  args: { picks: v.array(recentPick) },
  handler: async (ctx, { picks }): Promise<(RecentRow | null)[]> => {
    if (picks.length > RECENTS_MAX) {
      throw new ConvexError(`At most ${RECENTS_MAX} recent picks per call`);
    }
    const now = Date.now();
    const viewer = await getCurrentProfile(ctx);
    // A skater's name and avatar are for signed-in readers (lib/signedIn); the places are not.
    const anonymous = await signedOut(ctx);
    const rows: (RecentRow | null)[] = [];
    for (const pick of picks) {
      if (pick.kind === 'water_body') {
        const id = ctx.db.normalizeId('waterBodies', pick.id);
        const body = id ? await resolveSurvivor(ctx, id) : null;
        const standing = body ? standingOf(body).standing : 'removed';
        if (!body || !isListed(body) || standing === 'removed') {
          rows.push(null);
          continue;
        }
        rows.push({
          kind: 'water_body',
          id: pick.id,
          waterBodyId: body._id,
          name: body.name,
          type: body.type,
          states: body.states ?? [],
          ...(await placeNamesFor(ctx, body._id)),
          ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
          ...(standing !== 'active' ? { inactive: true as const } : {}),
          ...outlineOf(body.polygon),
        });
      } else if (pick.kind === 'sub_area') {
        const id = ctx.db.normalizeId('waterBodySubAreas', pick.id);
        const bay = id ? await ctx.db.get(id) : null;
        const parent =
          bay && bay.removedAt === undefined ? await ctx.db.get(bay.waterBodyId) : null;
        if (!bay || !parent || !isListed(parent) || standingOf(parent).standing !== 'active') {
          rows.push(null);
          continue;
        }
        rows.push({
          kind: 'sub_area',
          id: pick.id,
          waterBodyId: parent._id,
          name: bay.name,
          parentName: parent.name,
          ...outlineOf(bay.polygon),
        });
      } else {
        const handle = normalizeUsername(pick.id);
        const target = handle
          ? await ctx.db
              .query('profiles')
              .withIndex('by_username', (q) => q.eq('username', handle))
              .unique()
          : null;
        const access = target && !anonymous ? await profileAccess(ctx, target, viewer) : 'hidden';
        if (!target || access === 'hidden') {
          rows.push(null);
          continue;
        }
        const author = publicAuthor(target, now);
        rows.push({
          kind: 'skater',
          id: pick.id,
          username: target.username,
          displayName: author.displayName,
          ...(author.profileImageUrl !== undefined
            ? { profileImageUrl: author.profileImageUrl }
            : {}),
          trustClass: author.trustClass,
          ...(access === 'private' ? { private: true as const } : {}),
        });
      }
    }
    return rows;
  },
});

/** The most outlines one call cuts: the plate shows six rows. */
export const HIT_OUTLINES_MAX = 6;

/**
 * Past this many points a lake's own outline is more than a row's picture is worth reading, and its
 * coarse row is cut instead. A shoreline that long is kilometers across, where the coarse row's 25 m
 * is under a pixel of the picture; a pond's whole outline is a few hundred points, read as it is so a
 * small shape keeps its corners. It keeps the read small without capping it: a coarse row is a quarter
 * to a half as long as the lake's own, and can be past this many points itself. In the merged corpus
 * (2026-11-29) 77 lakes of 24,948 are past it, the smallest 4.4 km across, and the longest coarse
 * row is 4,985 points (Lac Saint-François, whose own is 14,151). A bay is read whole, whatever its
 * length.
 */
export const HIT_OUTLINE_OWN_MAX_POINTS = 1_000;

const hitAsk = v.union(
  v.object({ kind: v.literal('water_body'), id: v.id('waterBodies') }),
  /** A bay, by its own `waterBodySubAreas` id. */
  v.object({ kind: v.literal('sub_area'), id: v.id('waterBodySubAreas') }),
);

/**
 * A lake's outline at card scale without reading the lake: its map row says whether it is drawn at all
 * and how long its outline is, and one outline row is the shape. `null` for a lake that is unlisted
 * (it has no map row), removed, or whose outline row is missing: the row draws a pin.
 */
async function lakeOutline(ctx: QueryCtx, id: Doc<'waterBodies'>['_id']): Promise<Outline | null> {
  const row = await mapRowFor(ctx, id);
  if (row === null || row.standing === 'removed') return null;
  const lod = row.fullVertices <= HIT_OUTLINE_OWN_MAX_POINTS ? 'full' : 'coarse';
  const stored = await outlineRowFor(ctx, id, lod);
  return stored === null ? null : (outlineOf(stored.polygon).outline ?? null);
}

/**
 * The outlines of a typed search's lakes and bays (D576), in the order asked, `null` where there is
 * none to draw. The gates are the search's own: a lake that is listed and not removed (a dormant one
 * has its outline, as it has its row), a bay that is live on an active lake. Read without sign-in, as
 * the search is and as the map's outlines are.
 */
export const hitOutlines = query({
  args: { hits: v.array(hitAsk) },
  handler: async (ctx, { hits }): Promise<(Outline | null)[]> => {
    if (hits.length > HIT_OUTLINES_MAX) {
      throw new ConvexError(`At most ${HIT_OUTLINES_MAX} outlines per call`);
    }
    const outlines: (Outline | null)[] = [];
    for (const hit of hits) {
      if (hit.kind === 'water_body') {
        outlines.push(await lakeOutline(ctx, hit.id));
        continue;
      }
      const bay = await ctx.db.get(hit.id);
      // The bay's lake by its map row: whether it is active is all that's asked of it.
      const lake =
        bay && bay.removedAt === undefined ? await mapRowFor(ctx, bay.waterBodyId) : null;
      outlines.push(
        bay && lake?.standing === 'active' ? (outlineOf(bay.polygon).outline ?? null) : null,
      );
    }
    return outlines;
  },
});
