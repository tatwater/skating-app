/**
 * **Pinning a town** (B01, boards *5.4.2 Names | Pin a Town* and *| Pins | States*): the reads the
 * Names tab's Location block draws a body's pins from, and the two that find a town to pin. The write
 * is `waterBodies.setModeratorTowns` (a whole-list compare-and-set, D266); these read only.
 *
 * - {@link pins} — the towns the shoreline rule found, apart from the pins, each pin with who pinned
 *   it and when, the rule's states (so a pin that adds a state, or holds the body in one, can say so).
 * - {@link townsNear} — loaded towns whose boundary lies within {@link NEAR_TOWN_METERS} of the body,
 *   nearest first, each with how far it is: bounded by the town cell index over the body's padded
 *   box (one page of {@link CANDIDATE_CELL_READS} cells; `capped` past it) and by
 *   {@link NEAR_OUTLINES} outlines, never a read of the corpus.
 * - {@link findTowns} — loaded towns of the named states whose name starts with what was typed, a
 *   bounded index range per state.
 */

import {
  distanceToPolygonMeters,
  effectiveStates,
  isUndefinedSubdivision,
  MAX_MODERATOR_TOWNS,
  MAX_PLACE_NAME_CHARS,
  townName,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Polygon } from 'geojson';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { CANDIDATE_CELL_READS, COLUMN_ROWS, townCandidatesPage } from './bodyGeo';
import { hasCapability, requireCapability } from './lib/auth';
import { photoOf } from './lib/authorView';
import { resolveSurvivor } from './lib/bodies';
import { geoFactsOf, pinnedFactsFor, placesOf, townRowsOf } from './lib/bodyGeo';
import { simplifiedRing } from './lib/outline';
import { bytesAfford, DOC_MAX, readInWaves } from './lib/readBudget';
import { ruleStatesOf } from './waterBodies';

/** How far from the water a town may lie and still be offered as near (about five miles). */
export const NEAR_TOWN_METERS = 8_000;
/** Towns near the body the picker offers at most. */
export const NEAR_TOWNS = 8;
/** Town outlines one near read tests at most (a light row each, ≤ 96 points). */
export const NEAR_OUTLINES = 120;
/** Points of the body's outline the distances are measured from. */
const BODY_RING_POINTS = 96;
/** A pin's own rows read to say who pinned it and when (newest first). */
const PIN_ROWS = 40;
/**
 * And the bytes they may weigh at most, as they really weigh (an audit row's worst is a document's):
 * a page of pin writes stops there, and a pin it didn't reach reads as unknown.
 */
const PIN_BYTES = 2 * DOC_MAX;
/** States a search reaches at most, and towns it returns at most. */
export const FIND_STATES = 4;
export const FIND_TOWNS = 10;

/** A person as the pins name them; `null` for an erased account or one the viewer can't see. */
type PersonView = {
  userId: Id<'profiles'>;
  username: string;
  displayName: string;
  profileImageUrl?: string;
} | null;

async function bodyOrThrow(ctx: QueryCtx, id: Id<'waterBodies'>): Promise<Doc<'waterBodies'>> {
  const body = await resolveSurvivor(ctx, id);
  if (!body) throw new ConvexError('Water body not found');
  return body;
}

/**
 * **A body's pins, beside the rule's towns.** `keys` is the stored list as it stands (the
 * compare-and-set's `expected`); each pin carries its town as `townName` shows it (`null` when its
 * key names no loaded town now — kept, never dropped), its state, and who pinned it and when: the
 * newest `set_moderator_towns` row that added it (`null` past {@link PIN_ROWS}, or for a viewer who
 * doesn't read the audit log). `ruleTowns` are the computed towns alone (`null` until computed);
 * `ruleStates` the states the rule puts the body in, without the pins.
 */
export const pins = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const viewer = await requireCapability(ctx, 'body.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    const keys = body.moderatorTownKeys ?? [];
    const geo = await geoFactsOf(ctx, body._id);
    // The computed half alone: the stored entries, before `placesOf` merges the pins in.
    const ruleTowns =
      placesOf(geo) === null
        ? null
        : (townRowsOf(geo) ?? []).map((t) => ({ id: t.id, name: t.name, state: t.state }));
    const facts = await pinnedFactsFor(ctx, keys);
    const byKey = new Map(facts.pinnedTowns.map((p) => [p.key, p]));
    const added = hasCapability(viewer, 'audit.read') ? await whoPinned(ctx, body._id, keys) : null;
    // Who pinned them, each person once, bounded in bytes (a person past the read limit: unknown).
    const ids = [
      ...new Set(
        keys.flatMap((key) => {
          const actorId = added?.get(key)?.actorId;
          return actorId === undefined ? [] : [actorId];
        }),
      ),
    ];
    const read = await readInWaves(ctx, ids, async (id) => {
      const p = await ctx.db.get(id);
      return p
        ? { userId: p._id, username: p.username, displayName: p.displayName, ...photoOf(p) }
        : null;
    });
    const people = new Map<string, PersonView>(ids.map((id, i) => [id, read[i] ?? null]));
    const out = [];
    for (const key of keys) {
      const town = byKey.get(key);
      const row = added?.get(key) ?? null;
      out.push({
        key,
        name: town === undefined ? null : townName(town),
        state: town?.state ?? null,
        id: town?.id ?? null,
        /** A "not defined" water unit an undo put back: never listed as a town (`bodyGeo`). */
        openWater: isUndefinedSubdivision(key),
        pinnedAt: row?.at ?? null,
        pinnedBy: row?.actorId === undefined ? null : (people.get(row.actorId) ?? null),
      });
    }
    return {
      keys,
      pins: out,
      ruleTowns,
      ruleStates: ruleStatesOf(body),
      states: effectiveStates(ruleStatesOf(body), keys),
      max: MAX_MODERATOR_TOWNS,
    };
  },
});

/**
 * Each pinned key's newest adding row among the body's {@link PIN_ROWS} newest pin writes, read to
 * {@link PIN_BYTES} as they really weigh (one page): the row whose list holds it and whose previous
 * list didn't. A key added before them reads as unknown.
 */
async function whoPinned(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  keys: readonly string[],
): Promise<Map<string, { at: number; actorId: Id<'profiles'> | undefined }>> {
  const { page: rows } = await ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q
        .eq('targetType', 'waterbody')
        .eq('targetId', waterBodyId)
        .eq('action', 'set_moderator_towns'),
    )
    .order('desc')
    .paginate({ cursor: null, numItems: PIN_ROWS, maximumBytesRead: PIN_BYTES });
  const found = new Map<string, { at: number; actorId: Id<'profiles'> | undefined }>();
  for (const row of rows) {
    const m = row.metadata as
      | { moderatorTownKeys?: string[]; prev?: { moderatorTownKeys?: string[] } }
      | undefined;
    const now = m?.moderatorTownKeys ?? [];
    const before = m?.prev?.moderatorTownKeys ?? [];
    for (const key of keys) {
      if (found.has(key) || !now.includes(key) || before.includes(key)) continue;
      found.set(key, { at: row.createdAt, actorId: row.actorId });
    }
    if (found.size === keys.length) break;
  }
  return found;
}

/** A town as the picker offers it. */
export interface TownToPin {
  key: string;
  /** As `townName` shows it ("Plattsburgh (city)" beside a namesake). */
  name: string;
  state: string;
  /** Meters from the body's outline to the town's boundary (0 when they meet); `null` unmeasured. */
  meters: number | null;
}

/** A town row's offer — `null` for open water between towns, which is never a town. */
function offerOf(town: Doc<'adminAreas'>, meters: number | null): TownToPin | null {
  if (town.level !== 'town' || isUndefinedSubdivision(town.externalId)) return null;
  // Only the label's own tells: the full legal name is the record's, not the picker's.
  const legal = town.fullName?.startsWith(`${town.name} `)
    ? town.fullName.slice(town.name.length + 1)
    : undefined;
  return {
    key: town.externalId,
    name:
      legal !== undefined && legal !== 'town'
        ? townName({ name: town.name, kind: legal })
        : town.name,
    state: town.state,
    meters,
  };
}

/** Degrees of latitude in {@link NEAR_TOWN_METERS}, for the box the cells are read in. */
const NEAR_PAD_DEG = NEAR_TOWN_METERS / 111_000;

/**
 * **Loaded towns near a body, nearest first** (the picker's *Near this body*): every town whose
 * cell meets the body's box padded by {@link NEAR_TOWN_METERS}, its stored outline measured against
 * the body's simplified outline (both ways, vertex to polygon), kept within the margin, the body's
 * own towns (the rule's and the pins) left out. One page of the town cell index; `capped` when the
 * box ran past it or past {@link NEAR_OUTLINES} outlines. A town whose outline isn't stored yet
 * (`adminAreas:backfillOutlines`) can't be measured and is left out (the search still finds it).
 */
export const townsNear = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    const box = {
      minLat: body.bbox.minLat - NEAR_PAD_DEG,
      maxLat: body.bbox.maxLat + NEAR_PAD_DEG,
      minLng: body.bbox.minLng - NEAR_PAD_DEG * 1.5,
      maxLng: body.bbox.maxLng + NEAR_PAD_DEG * 1.5,
    };
    const page = await townCandidatesPage(ctx, box, undefined, {
      pageCells: CANDIDATE_CELL_READS,
      columnRows: COLUMN_ROWS,
    });
    let capped = page.next !== null;
    // The body's own towns: the rule's (by boundary) and the pinned ones (by key, read below).
    const geo = await geoFactsOf(ctx, body._id);
    const own = new Set<string>(
      (townRowsOf(geo) ?? []).map((t) => t.id).filter((id): id is Id<'adminAreas'> => id !== null),
    );
    for (const p of (await pinnedFactsFor(ctx, body.moderatorTownKeys ?? [])).pinnedTowns) {
      own.add(p.id);
    }
    const ids = [...new Set(page.ids)].filter((id) => !own.has(id));
    if (ids.length > NEAR_OUTLINES) capped = true;
    const outlines = await Promise.all(
      ids.slice(0, NEAR_OUTLINES).map((id) =>
        ctx.db
          .query('adminAreaOutlines')
          .withIndex('by_area', (q) => q.eq('adminAreaId', id))
          .first(),
      ),
    );
    const ring = simplifiedRing(
      body.polygon as unknown as Parameters<typeof simplifiedRing>[0],
      BODY_RING_POINTS,
    );
    const shore: Polygon = { type: 'Polygon', coordinates: [[...ring, ring[0] ?? [0, 0]]] };
    const measured: { id: Id<'adminAreas'>; meters: number }[] = [];
    for (const outline of outlines) {
      if (outline === null || outline.ring.length < 4) continue;
      const meters = ringDistanceMeters(shore, outline.ring as [number, number][]);
      if (meters <= NEAR_TOWN_METERS) measured.push({ id: outline.adminAreaId, meters });
    }
    measured.sort((a, b) => a.meters - b.meters);
    // A town row carries its boundary (no writer caps its size): read bounded in bytes, the nearest
    // first, and a town past the read limit left out (`capped`).
    const nearest = measured.slice(0, NEAR_TOWNS);
    const rows = await readInWaves(ctx, nearest, ({ id }) => ctx.db.get(id));
    const towns: TownToPin[] = [];
    nearest.forEach(({ meters }, i) => {
      const town = rows[i];
      if (town === undefined) capped = true;
      const offer = town == null ? null : offerOf(town, Math.round(meters));
      if (offer !== null) towns.push(offer);
    });
    return { towns, capped };
  },
});

/**
 * The distance between a body's outline and a town's ring, in meters: each one's vertices measured
 * to the other's polygon (`0` when one holds a vertex of the other). Vertex-to-polygon both ways
 * misses only a crossing with no vertex inside either — two outlines that meet, which the shoreline
 * rule has already measured.
 */
export function ringDistanceMeters(shore: Polygon, townRing: readonly [number, number][]): number {
  const town: Polygon = { type: 'Polygon', coordinates: [[...townRing]] };
  let min = Number.POSITIVE_INFINITY;
  for (const [lng = 0, lat = 0] of shore.coordinates[0] ?? []) {
    min = Math.min(min, distanceToPolygonMeters({ lat, lng }, town));
    if (min === 0) return 0;
  }
  for (const [lng, lat] of townRing) {
    min = Math.min(min, distanceToPolygonMeters({ lat, lng }, shore));
    if (min === 0) return 0;
  }
  return min;
}

/**
 * The spellings a typed town name is looked up by, as the names are stored: as typed with its first
 * letter capitalized, and with every word's capitalized (the rest lowercased) — one when they agree.
 */
export function townPrefixes(typed: string): string[] {
  const first = typed.charAt(0).toUpperCase() + typed.slice(1);
  const words = typed
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
  return first === words ? [first] : [first, words];
}

/**
 * **Loaded towns whose name starts with `search`**, in the states named (at most
 * {@link FIND_STATES}), at most {@link FIND_TOWNS} — a range of `by_level_state_name` per state and
 * spelling: names are stored with their words capitalized, so the typed text is read as typed with
 * its first letter capitalized (*Isle la Motte*) and with every word's (*north hero* → *North
 * Hero*). Open water between towns is never offered.
 */
export const findTowns = query({
  args: { search: v.string(), states: v.array(v.string()) },
  handler: async (ctx, { search, states }) => {
    await requireCapability(ctx, 'body.read');
    const typed = search.trim().slice(0, MAX_PLACE_NAME_CHARS);
    if (typed === '') return { towns: [] as TownToPin[], capped: false };
    const prefixes = townPrefixes(typed);
    const codes = [...new Set(states.filter((s) => /^[A-Z]{2}$/.test(s)))].slice(0, FIND_STATES);
    const towns: TownToPin[] = [];
    const seen = new Set<string>();
    let capped = false;
    ranges: for (const state of codes) {
      for (const prefix of prefixes) {
        // A town row carries its boundary, no writer capping its size: a range starts only while
        // every row it may read fits the transaction's read limit at its worst (`capped` past it).
        if (!(await bytesAfford(ctx, (FIND_TOWNS + 1) * DOC_MAX))) {
          capped = true;
          break ranges;
        }
        const rows = await ctx.db
          .query('adminAreas')
          .withIndex('by_level_state_name', (q) =>
            q.eq('level', 'town').eq('state', state).gte('name', prefix).lt('name', `${prefix}￿`),
          )
          .take(FIND_TOWNS + 1);
        if (rows.length > FIND_TOWNS) capped = true;
        for (const row of rows.slice(0, FIND_TOWNS)) {
          if (seen.has(row._id)) continue;
          seen.add(row._id);
          const offer = offerOf(row, null);
          if (offer !== null) towns.push(offer);
        }
      }
    }
    towns.sort((a, b) => a.name.localeCompare(b.name) || a.state.localeCompare(b.state));
    if (towns.length > FIND_TOWNS) capped = true;
    return { towns: towns.slice(0, FIND_TOWNS), capped };
  },
});
