/**
 * Water-body favorites (Phase 04, decision #1) — place-based curation, the D13 stand-in for the
 * removed people-follow graph. A user favorites specific water bodies; those reports notify by
 * default (see `notifications.ts`), lead their recency section in Latest with a badge
 * (`posts.listFavoritePosts`, D292), and highlight on the map. You subscribe to *lakes*, not people.
 *
 * **Since A09 a favorite can name a bay** (D175). A bay favorite still carries the parent's
 * `waterBodyId`, so the fan-out's one `by_water_body` scan finds both audiences; it then applies
 * only to reports whose *membership* includes the bay. Wanting to hear about Malletts Bay is a
 * different statement from wanting all of Champlain, and only the user can make it — which is why
 * this is stored rather than derived from anything.
 *
 * The join is indexed both directions (`by_user` for the viewer's set, `by_water_body` for the
 * notification fan-out) with a `by_user_water_body_sub_area` point index enforcing one row per
 * user × body × bay; the lake row is the one whose `subAreaId` is `undefined`, which an optional-field
 * index stores as a real key.
 */

import { standingOf } from '@skating/core';
import { ConvexError, type Infer, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { getCurrentProfile, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { isListed } from './lib/listing';
import { mapRowFor, mapRowOf, mapRowOfRow } from './lib/mapRows';
import { mapRowV } from './mapTiles';
import { subAreaListed } from './subAreas';

/**
 * A viewer's favorites, split the way the two consumers need them (A09): lake favorites by body id,
 * bay favorites by bay id. The feed boost asks "is this *report* favorited" (`isFavoriteReport` in
 * `@skating/core`), which a bay favorite answers only for reports inside the bay; the map highlight
 * and discovery ask "is this *lake* favorited", which either kind answers — see
 * {@link loadFavoriteBodyIds}.
 */
export interface ViewerFavorites {
  bodyIds: Set<string>;
  subAreaIds: Set<string>;
}

export async function loadFavorites(
  ctx: QueryCtx,
  userId: Id<'profiles'> | '',
): Promise<ViewerFavorites> {
  const out: ViewerFavorites = { bodyIds: new Set(), subAreaIds: new Set() };
  if (userId === '') return out;
  const rows = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  for (const row of rows) {
    if (row.subAreaId === undefined) out.bodyIds.add(row.waterBodyId);
    else out.subAreaIds.add(row.subAreaId);
  }
  return out;
}

/**
 * The bodies a user has any favorite on — the lake itself, or a bay of it. The read behind the map
 * highlight and weather discovery's favorite chip, both of which are about the *lake*: a bay only
 * draws at z ≥ 10, so the parent is what gets pinned (A09 kickoff, favorites UX).
 */
export async function loadFavoriteBodyIds(
  ctx: QueryCtx,
  userId: Id<'profiles'> | '',
): Promise<Set<string>> {
  if (userId === '') return new Set();
  const rows = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  return new Set(rows.map((r) => r.waterBodyId));
}

/** Look up the single favorite row for a `(user, body, bay?)` triple, or `null`. */
async function favoriteRow(
  ctx: QueryCtx,
  userId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  subAreaId: Id<'waterBodySubAreas'> | undefined,
) {
  return ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user_water_body_sub_area', (q) =>
      q.eq('userId', userId).eq('waterBodyId', waterBodyId).eq('subAreaId', subAreaId),
    )
    .unique();
}

/**
 * Toggle a water body — or one named bay of it (A09) — as a favorite for the caller (idempotent per
 * state). Returns the resulting `favorited` boolean so the client can flip the heart without a
 * refetch. Rejects a body that isn't listed (removed/merged/rejected) so you can't favorite a
 * delisted lake, and a bay that isn't live on *this* body — the same cross-lake pairing check the
 * bay feed makes, because the bay id alone would otherwise let a favorite name Champlain's bay under
 * Morey's id. An existing favorite of a body or bay that later delists is simply never surfaced.
 */
export const toggle = mutation({
  args: { waterBodyId: v.id('waterBodies'), subAreaId: v.optional(v.id('waterBodySubAreas')) },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const profile = await requireProfile(ctx);
    const existing = await favoriteRow(ctx, profile._id, waterBodyId, subAreaId);
    if (existing) {
      await ctx.db.delete(existing._id);
      return { favorited: false };
    }
    const body = await ctx.db.get(waterBodyId);
    // A dormant lake can be favorited — *"if you favorited it, you know something we don't"*, and
    // a favorite is what keeps it from going dormant again. A removed one cannot (A07b): a takedown
    // is the one standing a favorite must not quietly subscribe someone to.
    if (!body || !isListed(body) || standingOf(body).standing === 'removed') {
      throw new ConvexError('Water body not found');
    }
    if (subAreaId !== undefined) {
      const subArea = await ctx.db.get(subAreaId);
      if (!subArea || subArea.waterBodyId !== waterBodyId || !subAreaListed(subArea, body)) {
        throw new ConvexError('That sub-area is not on this water body');
      }
    }
    await ctx.db.insert('waterBodyFavorites', {
      userId: profile._id,
      waterBodyId,
      ...(subAreaId !== undefined ? { subAreaId } : {}),
      createdAt: Date.now(),
    });
    return { favorited: true };
  },
});

/** Whether the caller has favorited a given body, or a given bay of it (false when signed out). */
export const isFavorite = query({
  args: { waterBodyId: v.id('waterBodies'), subAreaId: v.optional(v.id('waterBodySubAreas')) },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return false;
    return (await favoriteRow(ctx, profile._id, waterBodyId, subAreaId)) !== null;
  },
});

/**
 * The caller's favorites for a favorites list / map highlight — newest first, each resolved to its
 * surviving lake (following `mergedIntoId`, D36) and dropping any that delisted since. A bay
 * favorite carries the bay's id and name beside the lake's, so the list can read *"Malletts Bay ·
 * Lake Champlain"* and navigate to `?sub=`; a favorite of a delisted bay is skipped, not surfaced.
 * Empty when signed out.
 *
 * **Read from the map rows, not the bodies** (Ma191): a lake's name and standing are on its half-
 * kilobyte map row (`lib/mapRows.ts`), where its body carries the whole outline. A favorite with no
 * row — merged away, or not listed — is followed through its body as before ({@link favoriteLakeOf},
 * the rule `mapRowsForUser` reads by). A bay's own row is read for its name and removal.
 */
export const listForUser = query({
  args: {},
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const rows = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .order('desc')
      .collect();
    const out: {
      waterBodyId: Id<'waterBodies'>;
      name: string;
      createdAt: number;
      subAreaId?: Id<'waterBodySubAreas'>;
      subAreaName?: string;
    }[] = [];
    const lakeOf = favoriteLakeOf(ctx);
    for (const row of rows) {
      const lake = await lakeOf(row.waterBodyId);
      if (lake === null || lake.standing === 'removed') continue;
      if (row.subAreaId === undefined) {
        out.push({ waterBodyId: lake.id, name: lake.name, createdAt: row.createdAt });
        continue;
      }
      const subArea = await ctx.db.get(row.subAreaId);
      // `subAreaListed`'s rule on the row: the bay not removed, on an active lake.
      if (!subArea || subArea.removedAt !== undefined || lake.standing !== 'active') continue;
      out.push({
        waterBodyId: lake.id,
        name: lake.name,
        createdAt: row.createdAt,
        subAreaId: subArea._id,
        subAreaName: subArea.name,
      });
    }
    return out;
  },
});

/**
 * **A favorite's surviving lake, as its map row** (B01-3x, Ma191) — the favorited id's own row, or,
 * with none (merged away, or not listed), the body followed to its survivor (`mergedIntoId`, D36)
 * and that survivor's row, cut from the body only when it has none either. `null` for a lake that
 * isn't listed. Each id resolved once per read (a lake and its bays are favorited by the same id).
 * Only the no-row case reads a body.
 */
function favoriteLakeOf(ctx: QueryCtx) {
  const resolved = new Map<string, Infer<typeof mapRowV> | null>();
  return async (waterBodyId: Id<'waterBodies'>): Promise<Infer<typeof mapRowV> | null> => {
    const known = resolved.get(waterBodyId);
    if (known !== undefined) return known;
    let answer: Infer<typeof mapRowV> | null = null;
    const row = await mapRowFor(ctx, waterBodyId);
    if (row !== null) answer = { id: waterBodyId, ...mapRowOfRow(row) };
    else {
      const body = await resolveSurvivor(ctx, waterBodyId);
      if (body !== null && isListed(body)) {
        const survivorRow = body._id === waterBodyId ? null : await mapRowFor(ctx, body._id);
        answer = {
          id: body._id,
          ...(survivorRow === null ? mapRowOf(body) : mapRowOfRow(survivorRow)),
        };
      }
    }
    resolved.set(waterBodyId, answer);
    return answer;
  };
}

/** Favorites one {@link mapRowsForUser} read takes at most: far past any person's list. */
export const MAP_FAVORITES_CAP = 500;

/**
 * **The viewer's favorites as map rows, pinned at every zoom** (D49, B01-3x) — the one per-person read
 * of the skater map, beside the shared tiles (`mapTiles.mapTile`). Each favorite resolved to its
 * surviving lake, listed and not removed (a takedown is never highlighted, A07b; a dormant favorite
 * is pinned — its owner knows something we don't), one row a lake however many of its bays are
 * favorited. Read from the map rows, so a report on a favorite (which patches the body's `summary`)
 * re-runs nothing here; a favorite whose row is missing — merged away, or before the backfill — is
 * followed through its body. No viewport: the client draws the ones in view, so a pan re-runs nothing.
 * Empty when signed out.
 */
export const mapRowsForUser = query({
  args: {},
  returns: v.array(mapRowV),
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const favorites = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .order('desc')
      .take(MAP_FAVORITES_CAP);
    // Each favorited id resolved once (a lake and its bays are favorited by the same id).
    const resolve = favoriteLakeOf(ctx);
    const seen = new Set<string>();
    const out: Infer<typeof mapRowV>[] = [];
    for (const fav of favorites) {
      const lake = await resolve(fav.waterBodyId);
      if (lake === null || lake.standing === 'removed' || seen.has(lake.id)) continue;
      if (fav.subAreaId !== undefined) {
        // A bay's favorite counts only while the bay is listed — `listForUser`'s rule
        // (`subAreaListed`: not removed, on an active lake), so the map never stars a lake whose
        // only favorite is a bay the favorites list hides.
        const subArea = await ctx.db.get(fav.subAreaId);
        if (subArea === null || subArea.removedAt !== undefined || lake.standing !== 'active') {
          continue;
        }
      }
      seen.add(lake.id);
      out.push(lake);
    }
    return out;
  },
});
