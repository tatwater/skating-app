/**
 * The access layer's server side (A06d / D72, D143) — the geometric join, and the reads that serve it.
 *
 * ## Why the join is here and not in the ETL
 *
 * The A06d plan's §2.2 says put-in candidates within ~30 m of a body's polygon boundary attach to that
 * body, which reads as transform work. It cannot be: the transform has no polygons, and post-A07a the
 * merge output is **not** the loaded corpus — bodies are pruned, deduped, re-keyed and retired after
 * it, so measuring locally would measure against a snapshot that has already moved.
 *
 * This is exactly what A06a discovered mid-build about the depth join, and it takes the same fix:
 * resolve against the A01 cell index through `listedBodiesNearCoord`, which costs one small indexed
 * lookup per access point. The benefit is the same too — an access point and the app's own "you're at
 * Lake X" resolution agree by construction, because both go through the same lookup.
 *
 * ## The two radii are not the same rule
 *
 * A launch is *on* the water by definition, so `PUTIN_SHORE_RADIUS_M` (30 m) is tight and the only
 * slack it needs is the disagreement between OSM's shoreline and ours. A lot is *near* the water, so
 * `PARKING_INFER_RADIUS_M` (250 m) is generous — and it caps **inference only**. A human may associate
 * a lot with a body at any distance whatsoever (D72 amendment); that path writes
 * `parkingAreaBodies.inferred = false` and this pass must never overwrite it.
 *
 * ## What the ladder protects
 *
 * `official` beats `osm` beats `derived`. A re-import updates its own rung and refuses to touch a
 * higher one, so an operator's correction survives every future run — the same discipline as the A06a
 * depth ladder, and for the same reason: a correction that a re-import can erase is not worth making.
 * A moderator-hidden coordinate is likewise never resurrected by an import.
 */

import {
  type ApproachLeg,
  bodyAccessKind,
  DEFAULT_PUTIN_MERGE_METERS,
  distanceToPolygonMeters,
  externalIdFits,
  HIKE_IN_ASSERT_M,
  haversineMeters,
  importedLaunchOnLake,
  isAccessCondition,
  isMinor,
  type LatLng,
  LOT_AT_SHORE_M,
  MAX_ACCESS_PHOTOS,
  nameTooLong,
  ONE_LOT,
  ORS_FOOT_HIKING_URL,
  type OrsRouteResponse,
  orsFootHikingBody,
  PARKING_INFER_RADIUS_M,
  type PostedAccess,
  PUTIN_SHORE_RADIUS_M,
  parseOrsFootHikingRoute,
  plausibleApproach,
  requiresHikeInAssertion,
  resolveApproachKind,
  straightLineApproach,
  thinPath,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { loadLiveAlertsForBody } from './accessAlerts';
import { MAX_ACCESS_ROWS_PER_BODY, MAX_PUT_IN_ROWS_SCANNED } from './lib/accessLimits';
import { meterOrsDirections, ORS_DIRECTIONS_PROVIDER, recordApiCall } from './lib/apiMeter';
import { checkedReason, readSnapshot, writeAudit, writeSnapshot } from './lib/audit';
import {
  currentContributor,
  hasCapability,
  requireCapability,
  requireContributor,
} from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { linkAuditRow, queueLibraryRefresh, refreshBodyLibrary } from './lib/bodyLibrary';
import { ACCESS_ALERT_TARGETS, ACCESS_AMENITIES, APPROACH_KINDS } from './lib/enums';
import { listedBodiesNearCoord } from './lib/geoNear';
import {
  assertOwnedPhotos,
  PHOTO_HELD_DETACH,
  photoHeld,
  photoVisible,
  resolvePhotoUrls,
  shownPhotoIds,
} from './lib/photoAccess';
import { LakeNames, walkedFrom } from './lib/putInNames';
import { DOC_MAX, readInWaves } from './lib/readBudget';
import { activateOnEvidence } from './lib/standing';
import { latLng, literals } from './lib/validators';
import { resolveSubAreaForPutIn } from './subAreas';
import { loaderLookupPartial } from './waterBodies';

/**
 * How far a moderator-hidden coordinate suppresses an imported access point.
 *
 * The same radius `putIns.listForBody` already uses to suppress derived clusters, and shared for the
 * reason that rule exists at all: a `hide` is a statement about *this launch*, and an import that
 * re-created it 40 m away with a fresh OSM id would make the moderator's action a game of
 * whack-a-mole. Re-stated here rather than imported because `putIns.ts` keeps it private, and the two
 * are the same number for the same reason — if they ever diverge it should be deliberate.
 */
export const IMPORT_SUPPRESS_METERS = 150;

/** Removed lots an import batch reads, at most, to hold back a new lot at one's spot. */
export const REMOVED_LOTS_SCANNED = 500;

/**
 * Take an imported launch off the map because the import now says it isn't one, or say why it stays.
 *
 * **The row is deleted, never hidden**: a hidden coordinate suppresses everything within
 * {@link IMPORT_SUPPRESS_METERS} of it, so hiding somebody's dock would take the town ramp beside it
 * too. It stays only where a person has made something of it — a posted rule, an approach or a lot they
 * set, a photo, a report that names it, an access alert — and that is counted and named, for someone to
 * look at. An operator's own launch never reaches here.
 */
async function removeImportedLaunch(
  ctx: MutationCtx,
  row: Doc<'putIns'>,
): Promise<{ held: string | null }> {
  if (row.postedAccess !== undefined || row.approachKindOverride !== undefined) {
    return { held: 'an operator set a rule or an approach on it' };
  }
  const lotHold = await ctx.db
    .query('lotLinkHolds')
    .withIndex('by_put_in', (q) => q.eq('putInId', row._id))
    .first();
  if (row.approachLinkId !== undefined || lotHold !== null) {
    return { held: 'an operator chose its lot' };
  }
  const photo = await ctx.db
    .query('accessPhotos')
    .withIndex('by_put_in', (q) => q.eq('putInId', row._id))
    .first();
  if (photo !== null) return { held: 'someone added a photo of it' };
  const report = await ctx.db
    .query('reports')
    .withIndex('by_put_in', (q) => q.eq('putInId', row._id))
    .first();
  if (report !== null) return { held: 'a report names it' };
  const alert = await ctx.db
    .query('accessAlerts')
    .withIndex('by_put_in', (q) => q.eq('putInId', row._id))
    .first();
  if (alert !== null) return { held: 'an access alert is about it' };
  await ctx.db.delete(row._id);
  if (row.parkingAreaId !== undefined) {
    await dropLotOnlyItUsed(ctx, row.parkingAreaId, row.waterBodyId);
  }
  return { held: null };
}

/**
 * Take a lot off a lake it was guessed onto only because a launch since removed used it: too far away
 * to be the lake's by nearness, and no other launch there uses it. The lot itself stays, for any other
 * lake it serves; a staffer's link is theirs.
 */
async function dropLotOnlyItUsed(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  waterBodyId: Id<'waterBodies'>,
): Promise<void> {
  const link = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_parking_area_water_body', (q) =>
      q.eq('parkingAreaId', parkingAreaId).eq('waterBodyId', waterBodyId),
    )
    .first();
  if (link?.inferred !== true) return;
  const users = await ctx.db
    .query('putIns')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', parkingAreaId))
    .take(MAX_PUT_IN_ROWS_SCANNED);
  if (users.some((p) => p.waterBodyId === waterBodyId)) return;
  const lot = await ctx.db.get(parkingAreaId);
  const body = await ctx.db.get(waterBodyId);
  if (lot === null || body === null) return;
  const away = distanceToPolygonMeters(
    lot.coord,
    body.polygon as unknown as Polygon | MultiPolygon,
  );
  if (away > PARKING_INFER_RADIUS_M) await ctx.db.delete(link._id);
}

/** What an import says of a candidate that is no launch, for the run's notes. */
const REFUSED_WORDS = {
  closed: 'OpenStreetMap marks it private or closed',
  water: 'it is the lake itself, tagged as a place to fish',
} as const;

/** The bodies a coordinate is close enough to, nearest first. Shared by both import lanes. */
async function bodiesWithin(
  ctx: MutationCtx,
  coord: LatLng,
  radiusMeters: number,
  /** The lookups this batch still runs, this one included, and the batch's size (`lib/geoNear`). */
  batch: { left: number; of: number },
): Promise<{ hits: { body: Doc<'waterBodies'>; distance: number }[]; partial: string | null }> {
  // **Ask for exactly the radius we test.** The default net is ~1,113 m, and this pass runs it 95,294
  // times: on the default it spent 104.95 GB of database I/O and took the deployment down. The gate
  // needs 250 m for a lot and 30 m for a launch, so the box shrinks by 20x and 1,377x respectively.
  const near = await listedBodiesNearCoord(ctx, coord, radiusMeters, { share: batch.left });
  // Partial: thrown when a smaller batch would read on; else said, never read as "no water here".
  const partial = loaderLookupPartial(near, batch.of);
  if (partial !== null) return { hits: [], partial };
  const hits: { body: Doc<'waterBodies'>; distance: number }[] = [];
  for (const body of near.byId.values()) {
    const distance = distanceToPolygonMeters(
      coord,
      body.polygon as unknown as Polygon | MultiPolygon,
    );
    if (distance <= radiusMeters) hits.push({ body, distance });
  }
  return { hits: hits.sort((a, b) => a.distance - b.distance), partial: null };
}

/**
 * The put-ins that actually render, once a moderator's `hide` is applied (PR #43 review).
 *
 * `putIns.hide` does not flip a row's status — it **inserts a `hidden` suppression row at a coord**,
 * so that one action outlives however many rows are later imported near it. `listForBody` has always
 * honored that. The two read paths this phase added did not: they filtered on `status === 'visible'`
 * alone, so hiding a lake's only launch removed its marker from the map while the drawer went on
 * naming it, the directions button went on routing to it, and the body kept its Hike-In chip.
 *
 * One helper rather than the test repeated twice, because "which launches count" is exactly the rule
 * that gets re-implemented slightly differently on the third caller.
 */
function visibleAfterHides(rows: readonly Doc<'putIns'>[]): Doc<'putIns'>[] {
  const hidden = rows.filter((r) => r.status === 'hidden');
  return rows.filter(
    (r) =>
      r.status === 'visible' &&
      !hidden.some((h) => haversineMeters(r.coord, h.coord) <= IMPORT_SUPPRESS_METERS),
  );
}

/** Has a moderator hidden this spot? An import must not undo that (see `IMPORT_SUPPRESS_METERS`). */
async function isModeratorSuppressed(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  coord: LatLng,
): Promise<boolean> {
  // A **search**, so it takes the scan bound rather than the render cap: a `hide` that sorted past
  // the first page would be a hide the next import silently undoes.
  const rows = await ctx.db
    .query('putIns')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_PUT_IN_ROWS_SCANNED);
  return rows.some(
    (r) => r.status === 'hidden' && haversineMeters(coord, r.coord) <= IMPORT_SUPPRESS_METERS,
  );
}

/** A lot's link to a body or a put-in, as {@link lotLinkHold} reads it. */
export type LotLinkTarget = { waterBodyId: Id<'waterBodies'> } | { putInId: Id<'putIns'> };

/**
 * The hold on a lot's link a staffer took off (`lotLinkHolds`, D457), or `null` — one indexed point
 * read. The imports ask it before re-creating a guessed link; a staffer's link clears it.
 */
export async function lotLinkHold(
  ctx: QueryCtx | MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  target: LotLinkTarget,
): Promise<Doc<'lotLinkHolds'> | null> {
  return 'waterBodyId' in target
    ? ctx.db
        .query('lotLinkHolds')
        .withIndex('by_lot_body', (q) =>
          q.eq('parkingAreaId', parkingAreaId).eq('waterBodyId', target.waterBodyId),
        )
        .first()
    : ctx.db
        .query('lotLinkHolds')
        .withIndex('by_lot_put_in', (q) =>
          q.eq('parkingAreaId', parkingAreaId).eq('putInId', target.putInId),
        )
        .first();
}

/** Hold a link a staffer took off a lot, once: the import leaves it off. */
async function holdLotLink(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  target: LotLinkTarget,
): Promise<void> {
  if ((await lotLinkHold(ctx, parkingAreaId, target)) !== null) return;
  await ctx.db.insert('lotLinkHolds', { parkingAreaId, ...target, createdAt: Date.now() });
}

/** A staffer linked them again (an undo included): the import may keep the link up to date. */
async function releaseLotLink(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  target: LotLinkTarget,
): Promise<void> {
  const hold = await lotLinkHold(ctx, parkingAreaId, target);
  if (hold !== null) await ctx.db.delete(hold._id);
}

/**
 * Upsert one lot↔body association, never clobbering a human's assertion with an inference. A guess
 * a staffer took off the lot (`lotLinkHolds`) is never made again (`held`); a person's link releases
 * that hold.
 */
async function linkParkingToBody(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  waterBodyId: Id<'waterBodies'>,
  inferred: boolean,
): Promise<'created' | 'kept' | 'promoted' | 'held'> {
  const existing = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_parking_area_water_body', (q) =>
      q.eq('parkingAreaId', parkingAreaId).eq('waterBodyId', waterBodyId),
    )
    .unique();
  if (inferred && !existing && (await lotLinkHold(ctx, parkingAreaId, { waterBodyId })) !== null) {
    return 'held';
  }
  if (!inferred) await releaseLotLink(ctx, parkingAreaId, { waterBodyId });
  if (!existing) {
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId,
      waterBodyId,
      inferred,
      createdAt: Date.now(),
    });
    return 'created';
  }
  // A human's assertion outranks the pass's guess, in the one direction that matters: an inference
  // may be *promoted* to an assertion, never the reverse. Re-running the ETL over a lot an operator
  // has since confirmed must leave it confirmed.
  if (existing.inferred && !inferred) {
    await ctx.db.patch(existing._id, { inferred: false });
    return 'promoted';
  }
  return 'kept';
}

/**
 * Re-derive a body's denormalized `accessKind` from its visible put-ins.
 *
 * Recomputed rather than incremented, the `recomputeBodySummary` discipline: a put-in losing its
 * parking has no ±1 to hang a decrement on, and "the easiest of a set" cannot be maintained
 * incrementally without knowing which value left. Skips the write when nothing changed, because a
 * no-op patch is still a document write and a subscription invalidation for every client watching
 * this lake.
 */
export async function recomputeAccessKind(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<void> {
  // The scan bound, because "the easiest way onto this lake" is a minimum over the whole set: a
  // truncated read describes a subset and calls it the body.
  const rows = await ctx.db
    .query('putIns')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_PUT_IN_ROWS_SCANNED);
  const kind = bodyAccessKind(
    visibleAfterHides(rows).map((r) =>
      resolveApproachKind(r.approachMeters, r.approachKindOverride),
    ),
  );
  const body = await ctx.db.get(waterBodyId);
  if (!body || body.accessKind === kind) return;
  await ctx.db.patch(waterBodyId, { accessKind: kind });
}

/**
 * Load a batch of parking areas and attach them to every body they plausibly serve (A06d §2.3).
 *
 * Runs **before** the put-in lane, because a put-in references its lot by OSM id and cannot be
 * resolved until the lot is a row. That ordering is why the transform emits two files rather than one
 * mixed stream: a mixed stream works right up until a pair straddles a batch boundary.
 *
 * ## The water-relevance gate, and the run that produced it
 *
 * `amenity=parking` is one of the most common tags in OSM. The first real transform measured what
 * that means: **Vermont alone yields 4,656 lots, of which 202 pair with a launch** — the rest are
 * supermarkets, schools, fire departments and ski clubs. Loading them would put a directions target on
 * every downtown lot in every lakeside town, and the D72 amendment's "a human may associate at any
 * distance" is emphatically not an argument for the ETL doing so on its own.
 *
 * So a lot is stored when **either**:
 *
 * - a put-in candidate claimed it (`paired`) — a human-mapped relationship between a lot and a launch,
 *   which outranks any proximity guess and is exactly the mile-in trailhead this phase exists for; or
 * - a corpus body is within `PARKING_INFER_RADIUS_M` — the ETL's own guess, bounded.
 *
 * Neither ⇒ it is not an access point, and it is counted as `notNearWater` rather than dropped
 * silently. The original rule here stored every lot, justified by the mile-away trailhead — but that
 * case is *paired*, so the justification never covered the lots it was letting through.
 */
export const matchAndImportParking = internalMutation({
  args: {
    lots: v.array(
      v.object({
        externalId: v.string(),
        point: latLng,
        name: v.optional(v.string()),
        amenities: v.array(literals(ACCESS_AMENITIES)),
        capacity: v.optional(v.number()),
        fee: v.optional(v.boolean()),
        /** A put-in candidate claimed this lot. Optional so an older artifact still loads. */
        paired: v.optional(v.boolean()),
      }),
    ),
  },
  handler: async (ctx, { lots }) => {
    let created = 0;
    let updated = 0;
    let operatorHeld = 0;
    let linksCreated = 0;
    let linksPromoted = 0;
    let withoutBody = 0;
    let notNearWater = 0;
    let tooLong = 0;
    let lookupPartial = 0;
    let linksPartial = 0;
    let removedHeld = 0;
    let linksHeld = 0;
    const notes: { key: string; reason: string }[] = [];
    // The lots taken off the map, read once a batch: a removal outlives the catalog's id, as a
    // put-in's hide does, by place (`IMPORT_SUPPRESS_METERS`).
    const removedRead = await ctx.db
      .query('parkingAreas')
      .withIndex('by_status', (q) => q.eq('status', 'hidden'))
      .take(REMOVED_LOTS_SCANNED + 1);
    const removed = removedRead.slice(0, REMOVED_LOTS_SCANNED);
    if (removedRead.length > REMOVED_LOTS_SCANNED) {
      notes.push({
        key: 'removed lots',
        reason: `more than ${REMOVED_LOTS_SCANNED} lots are off the map; only the first ${REMOVED_LOTS_SCANNED} held back new lots at their spots`,
      });
    }

    for (const [index, lot] of lots.entries()) {
      // A name or catalog id past its cap (B01-3h) skips the lot, counted — never the run.
      if (!externalIdFits(lot.externalId) || nameTooLong(lot.name ?? '', '') !== null) {
        tooLong++;
        continue;
      }
      const existing = await ctx.db
        .query('parkingAreas')
        .withIndex('by_external_id', (q) => q.eq('externalId', lot.externalId))
        .unique();
      // The gate. Resolved before the upsert so an unpaired supermarket never becomes a row at all —
      // not even a row we later ignore, since a row is a thing an operator has to look at. A lot a
      // staffer moved serves the water beside where it stands now, not beside OpenStreetMap's spot.
      const near = existing?.movedAt !== undefined ? existing.coord : lot.point;
      const within = await bodiesWithin(ctx, near, PARKING_INFER_RADIUS_M, {
        left: lots.length - index,
        of: lots.length,
      });
      if (within.partial !== null) {
        notes.push({ key: lot.externalId, reason: within.partial });
        // An unpaired lot is stored only for a body near it, which the partial read can't say. A
        // paired one is stored on the pairing alone, so it still lands; only its guessed links to
        // nearby bodies wait (none made from a partial read, so none to the wrong body), and the
        // put-in stage still links it to its launch's body.
        if (lot.paired !== true) {
          lookupPartial++;
          continue;
        }
        linksPartial++;
      }
      const nearby = within.hits;
      if (nearby.length === 0 && lot.paired !== true) {
        notNearWater++;
        continue;
      }

      // A lot a moderator took off the map stays off it: neither its fields nor its links come back
      // (B01, *Remove a lot*) — only its removal's undo puts it back.
      if (existing?.status === 'hidden') {
        removedHeld++;
        notes.push({
          key: lot.externalId,
          reason: 'a moderator removed this lot from the map — not brought back',
        });
        continue;
      }
      // A new id at a removed lot's spot is the same lot under a new catalog id: held back too.
      const removedHere =
        existing === null
          ? removed.find((r) => haversineMeters(r.coord, lot.point) <= IMPORT_SUPPRESS_METERS)
          : undefined;
      if (removedHere !== undefined) {
        removedHeld++;
        notes.push({
          key: lot.externalId,
          reason: 'a moderator removed a lot at this spot from the map — not brought back',
        });
        continue;
      }

      let parkingAreaId: Id<'parkingAreas'>;
      if (!existing) {
        parkingAreaId = await ctx.db.insert('parkingAreas', {
          coord: lot.point,
          name: lot.name,
          source: 'osm',
          status: 'visible',
          amenities: lot.amenities,
          capacity: lot.capacity,
          fee: lot.fee,
          externalId: lot.externalId,
          createdAt: Date.now(),
        });
        created++;
      } else if (existing.source === 'official') {
        // The ladder. An operator promoted this lot, so the import may not move its coordinate, its
        // name or its amenities — but the *associations* below still run, because "which lakes does
        // this serve" is a fact about geography that an operator promoting a lot never asserted.
        parkingAreaId = existing._id;
        operatorHeld++;
        notes.push({
          key: lot.externalId,
          reason: `an operator owns this lot${existing.name ? ` ("${existing.name}")` : ''} — fields untouched, associations still refreshed`,
        });
      } else {
        parkingAreaId = existing._id;
        await ctx.db.patch(existing._id, {
          coord: lot.point,
          name: lot.name,
          amenities: lot.amenities,
          capacity: lot.capacity,
          fee: lot.fee,
        });
        updated++;
      }

      // Paired-but-far is the trailhead case: no body in range, and the put-in lane attaches it from
      // the launch's own body. Counted so that population stays visible rather than looking like a miss.
      if (nearby.length === 0 && within.partial === null) withoutBody++;
      for (const { body } of nearby) {
        const outcome = await linkParkingToBody(ctx, parkingAreaId, body._id, true);
        // A lot's status or links moved: the body's lots fact may have.
        await queueLibraryRefresh(ctx, [body._id]);
        if (outcome === 'created') linksCreated++;
        if (outcome === 'promoted') linksPromoted++;
        if (outcome === 'held') linksHeld++;
      }
    }

    return {
      created,
      updated,
      operatorHeld,
      linksCreated,
      linksPromoted,
      withoutBody,
      notNearWater,
      /** Lots skipped for a name or catalog id past its cap (B01-3h). */
      tooLong,
      /** Unpaired lots skipped: the nearby-water lookup came back partial (Ma214), each noted. */
      lookupPartial,
      /** Paired lots stored whose nearby-body links waited on a partial lookup, each noted. */
      linksPartial,
      /** Lots a moderator took off the map, left off it. */
      removedHeld,
      /** Guessed links to a body a staffer took off the lot, left off (`lotLinkHolds`). */
      linksHeld,
      notes,
    };
  },
});

/**
 * Load a batch of put-in candidates, attach each to its body, and link its lot (A06d §2.3).
 *
 * **Every rejection is counted and named**, on the A06a rule that an ETL matching 60% of its input
 * looks exactly like one that matched all of it. The two failure classes are kept apart on purpose:
 * `noBodyNearby` means the corpus has nothing here — a coastal slipway, a river landing, a pond below
 * the A07a admission floor — and is a scope boundary rather than a fault. `moderatorSuppressed` means we
 * found the body and declined to write, which is the only one worth a human's attention.
 *
 * **A launch stands where people get on** (D509, `importedLaunchOnLake`): on the shore, or on a pier or
 * beach that reaches it. A candidate that is no way onto the ice — private, the lake itself, a float
 * out in the water — is not stored, and one an earlier load stored is taken off again.
 */
export const matchAndImportPutIns = internalMutation({
  args: {
    putIns: v.array(
      v.object({
        externalId: v.string(),
        point: latLng,
        name: v.optional(v.string()),
        parkingExternalId: v.optional(v.string()),
        approachMeters: v.optional(v.number()),
        approachAscentM: v.optional(v.number()),
        approachRouted: v.optional(v.boolean()),
        approachPath: v.optional(v.array(latLng)),
        /** A pier or beach's drawn outline: each part's outer ring, every corner. */
        shape: v.optional(v.array(v.array(v.array(v.number())))),
        /** Why it is no launch, when its own tags say so. */
        refused: v.optional(v.union(v.literal('closed'), v.literal('water'))),
      }),
    ),
  },
  handler: async (ctx, { putIns }) => {
    let created = 0;
    let updated = 0;
    let operatorHeld = 0;
    let noBodyNearby = 0;
    let moderatorSuppressed = 0;
    let tooLong = 0;
    let parkingLinked = 0;
    let parkingMissing = 0;
    let lookupPartial = 0;
    let parkingHeld = 0;
    let refused = 0;
    let adrift = 0;
    let removed = 0;
    let removalHeld = 0;
    const notes: { key: string; reason: string }[] = [];
    /** Walks measured fresh from a moved lot, each routed in its turn. */
    let walksRouted = 0;
    const touchedBodies = new Set<Id<'waterBodies'>>();
    const newlyAccessible = new Set<Id<'waterBodies'>>();

    const storedAs = (externalId: string) =>
      ctx.db
        .query('putIns')
        .withIndex('by_external_id', (q) => q.eq('externalId', externalId))
        .unique();
    /** Take off a launch an earlier load stored, for `why`. */
    const takeOff = async (key: string, existing: Doc<'putIns'> | null, why: string) => {
      if (existing === null) return;
      const { held } = await removeImportedLaunch(ctx, existing);
      if (held === null) {
        removed++;
        touchedBodies.add(existing.waterBodyId);
        notes.push({ key, reason: `taken off the map: ${why}` });
      } else {
        removalHeld++;
        notes.push({ key, reason: `left on the map though ${why}: ${held}` });
      }
    };

    for (const [index, raw] of putIns.entries()) {
      // A name or catalog id past its cap (B01-3h) skips the launch, counted — never the run; a walk
      // past its cap is thinned (a drawing, kept), so a launch row is bounded (`ROW_MAX.launch`).
      if (!externalIdFits(raw.externalId) || nameTooLong(raw.name ?? '', '') !== null) {
        tooLong++;
        continue;
      }
      if (raw.refused !== undefined) {
        refused++;
        const stored = await storedAs(raw.externalId);
        // An operator who made it official has settled that it is one, whatever its tags say.
        if (stored?.source === 'official') operatorHeld++;
        else await takeOff(raw.externalId, stored, REFUSED_WORDS[raw.refused]);
        continue;
      }
      const candidate = {
        ...raw,
        ...(raw.approachPath !== undefined ? { approachPath: thinPath(raw.approachPath) } : {}),
      };
      const within = await bodiesWithin(ctx, candidate.point, PUTIN_SHORE_RADIUS_M, {
        left: putIns.length - index,
        of: putIns.length,
      });
      if (within.partial !== null) {
        // Which body the launch is on is the whole of the match: a partial read can't say, so the
        // launch waits, counted and named, rather than land on a body that may not be the nearest.
        lookupPartial++;
        notes.push({ key: candidate.externalId, reason: within.partial });
        continue;
      }
      const nearest = within.hits[0];
      if (!nearest) {
        noBodyNearby++;
        continue;
      }
      const existing = await storedAs(candidate.externalId);
      const placed = importedLaunchOnLake(
        candidate.point,
        nearest.body.polygon as unknown as Polygon | MultiPolygon,
        candidate.shape === undefined
          ? undefined
          : { type: 'MultiPolygon', coordinates: candidate.shape.map((ring) => [ring]) },
      );
      // An operator's own launch stands where they put it: only its lot and walk are read below.
      const coord = placed ?? (existing?.source === 'official' ? existing.coord : null);
      if (coord === null) {
        adrift++;
        const why = `it is out on "${nearest.body.name}", reaching no shore`;
        if (existing === null)
          notes.push({ key: candidate.externalId, reason: `not added: ${why}` });
        await takeOff(candidate.externalId, existing, why);
        continue;
      }
      const waterBodyId = nearest.body._id;
      touchedBodies.add(waterBodyId);

      if (await isModeratorSuppressed(ctx, waterBodyId, coord)) {
        moderatorSuppressed++;
        notes.push({
          key: candidate.externalId,
          reason: `a moderator hid this access point on "${nearest.body.name}" — not re-created`,
        });
        continue;
      }

      // Resolve the lot first: an operator-held put-in still gets its association refreshed, for the
      // same reason an operator-held lot does. Where the car goes is a fact about the world; which
      // rung the row sits on is a statement about who last vouched for it.
      let parkingAreaId: Id<'parkingAreas'> | undefined;
      let walkFromLot = true;
      const standsAt = existing?.source === 'official' ? existing.coord : coord;
      // Set when a staffer moved the lot: the walk this candidate measured starts from where it was.
      let movedLot: Doc<'parkingAreas'> | null = null;
      // A pairing a staffer took off this put-in (`lotLinkHolds`): its lot, its walk and the lot's
      // guessed link to the launch's body are left as the staffer left them.
      let pairingHeld = false;
      const parkingExternalId = candidate.parkingExternalId;
      // The lot this launch walks from already, when a staffer moved it: the loader pairs from where
      // OpenStreetMap draws the lots, so its own pick (another lot, or none) doesn't take this one off.
      const walksFrom = existing?.parkingAreaId ? await ctx.db.get(existing.parkingAreaId) : null;
      if (
        walksFrom !== null &&
        walksFrom.movedAt !== undefined &&
        walksFrom.status === 'visible' &&
        walksFrom.externalId !== parkingExternalId &&
        (await lotLinkHold(ctx, walksFrom._id, { waterBodyId })) === null
      ) {
        parkingAreaId = walksFrom._id;
        movedLot = walksFrom;
        // The launch may be on another body than it was: the lot serves that one too, as below.
        await linkParkingToBody(ctx, walksFrom._id, waterBodyId, true);
        notes.push({
          key: candidate.externalId,
          reason: `a moderator moved the lot it walks from — kept, not ${parkingExternalId ? `linked to ${parkingExternalId}` : 'unlinked'}`,
        });
      } else if (parkingExternalId) {
        const lot = await ctx.db
          .query('parkingAreas')
          .withIndex('by_external_id', (q) => q.eq('externalId', parkingExternalId))
          .unique();
        if (
          lot !== null &&
          existing !== null &&
          (await lotLinkHold(ctx, lot._id, { putInId: existing._id })) !== null
        ) {
          pairingHeld = true;
          parkingHeld++;
          notes.push({
            key: candidate.externalId,
            reason: `a moderator took this put-in off lot ${parkingExternalId} — not linked again`,
          });
        } else if (lot?.status === 'hidden') {
          // A lot a moderator took off the map serves nothing, and its walk goes with it (B01).
          walkFromLot = false;
          notes.push({
            key: candidate.externalId,
            reason: `paired lot ${parkingExternalId} was removed from the map — not linked`,
          });
        } else if (lot !== null && (await lotLinkHold(ctx, lot._id, { waterBodyId })) !== null) {
          // A staffer took this body out of the lot's Serves: its put-ins came off the lot with it,
          // a new one included — no lot and no walk from it, as the skater app reads a put-in's own.
          walkFromLot = false;
          parkingHeld++;
          notes.push({
            key: candidate.externalId,
            reason: `a moderator took this body off lot ${parkingExternalId} — not linked again`,
          });
        } else if (
          lot !== null &&
          lot.movedAt !== undefined &&
          existing?.parkingAreaId !== lot._id &&
          existing?.approachKindOverride !== 'hike_in' &&
          requiresHikeInAssertion(Math.round(straightLineApproach(lot.coord, standsAt).meters))
        ) {
          // Paired beside OpenStreetMap's spot, and the lot was moved past the hike-in line from
          // here: nobody has said this is a hike-in (D144), so nobody is sent to walk it.
          walkFromLot = false;
          notes.push({
            key: candidate.externalId,
            reason: `paired lot ${parkingExternalId} was moved over ${HIKE_IN_ASSERT_M.toLocaleString('en-US')} m from this launch — not linked`,
          });
        } else if (lot) {
          parkingAreaId = lot._id;
          if (lot.movedAt !== undefined) movedLot = lot;
          parkingLinked++;
          // The lot may sit beyond `PARKING_INFER_RADIUS_M` of any shoreline while serving a launch
          // that is on one — a mile-in trailhead is exactly that shape. The pairing already
          // established the relationship locally, so the association follows the launch's body.
          await linkParkingToBody(ctx, lot._id, waterBodyId, true);
        } else {
          parkingMissing++;
          notes.push({
            key: candidate.externalId,
            reason: `paired lot ${parkingExternalId} is not loaded — run the parking stage first`,
          });
        }
      }

      // The walk the candidate measured is from its paired lot: none when that lot was removed.
      // From a lot a staffer moved, the walk stored since stands while both its ends do, and any other
      // is measured fresh from the lot's own spot.
      const fresh =
        movedLot === null ||
        (existing?.parkingAreaId === movedLot._id && sameSpot(existing.coord, standsAt))
          ? null
          : freshWalk(movedLot.coord, standsAt);
      const walk =
        movedLot !== null
          ? (fresh ?? {})
          : walkFromLot
            ? {
                approachMeters: candidate.approachMeters,
                approachAscentM: candidate.approachAscentM,
                approachRouted: candidate.approachRouted,
                approachPath: candidate.approachPath,
              }
            : {
                approachMeters: undefined,
                approachAscentM: undefined,
                approachRouted: undefined,
                approachPath: undefined,
              };
      // Held: the lot and walk the staffer left (`existing` is set whenever the pairing is held).
      const pairing = pairingHeld ? {} : { parkingAreaId, ...walk };
      const fields = {
        waterBodyId,
        coord,
        name: candidate.name,
        ...pairing,
        // The bay this launch serves (A09), by distance to the outline. Written on insert and on
        // the ordinary update alike, so a re-import after a bay was drawn tags the launch too.
        subAreaId: await resolveSubAreaForPutIn(ctx, waterBodyId, coord),
      };

      let putInId = existing?._id;
      if (!existing) {
        putInId = await ctx.db.insert('putIns', {
          ...fields,
          source: 'osm',
          status: 'visible',
          externalId: candidate.externalId,
          createdAt: Date.now(),
        });
        created++;
        newlyAccessible.add(waterBodyId);
      } else if (existing.source === 'official') {
        operatorHeld++;
        // The approach is measured, not asserted — an operator pinning a marker said "you can get on
        // the ice here", not "the walk is 40 m". So the routed numbers refresh while the coordinate,
        // the name and the rung stay exactly as the operator left them.
        if (!pairingHeld) await ctx.db.patch(existing._id, pairing);
        notes.push({
          key: candidate.externalId,
          reason: `an operator owns this put-in on "${nearest.body.name}" — coordinate and name untouched, approach ${pairingHeld || (movedLot !== null && fresh === null) ? 'kept' : 'refreshed'}`,
        });
      } else {
        await ctx.db.patch(existing._id, fields);
        updated++;
      }
      if (fresh !== null && movedLot !== null && putInId !== undefined) {
        await routeWalkSoon(
          ctx,
          { putInId, parkingAreaId: movedLot._id, linkId: fresh.approachLinkId },
          walksRouted,
        );
        walksRouted++;
      }
    }

    // One recompute per distinct body rather than one per put-in: a lake with six launches would
    // otherwise re-read and re-derive the same set six times inside one batch.
    for (const waterBodyId of touchedBodies) await recomputeAccessKind(ctx, waterBodyId);
    await queueLibraryRefresh(ctx, touchedBodies);
    // Standing (A07b): a body the access pass just found a way onto qualifies for the active map —
    // the same rule the seed applies. Only on a *new* launch: re-stamping the same OSM slipway is not
    // new evidence. (Since D245 the rollover keeps a body with a saved launch, so what this guards is
    // a body shelved while its only launch was hidden — a re-run must not bring it back over the hide.)
    for (const waterBodyId of newlyAccessible) await activateOnEvidence(ctx, waterBodyId, 'put_in');

    return {
      created,
      updated,
      operatorHeld,
      noBodyNearby,
      moderatorSuppressed,
      parkingLinked,
      parkingMissing,
      /** Launches skipped for a name or catalog id past its cap (B01-3h). */
      tooLong,
      /** Launches skipped: the shore lookup came back partial (Ma214), each noted. */
      lookupPartial,
      /** Launches a staffer took off their paired lot, left off it (`lotLinkHolds`). */
      parkingHeld,
      /** Candidates whose own tags say they are no launch: private, closed, or the lake itself. */
      refused,
      /** Candidates out on the water that reach no shore. */
      adrift,
      /** Launches an earlier load stored that this one took off, for either reason. */
      removed,
      /** …and those left, each noted, because a person has made something of them. */
      removalHeld,
      notes,
    };
  },
});

/** A parking area as a client consumes it, with the walk from it already resolved. */
export interface ParkingMarker {
  id: Id<'parkingAreas'>;
  coord: LatLng;
  name?: string;
  source: 'osm' | 'official';
  amenities: readonly string[];
  capacity?: number;
  fee?: boolean;
  /**
   * What the sign on *this lot* says (A06e) — hours posted on the gate, not on the lake.
   *
   * Carried on the marker rather than fetched separately because the lot document is already in hand
   * here: a rule costs zero extra reads on the read path, which is most of why it is a field on three
   * tables rather than a join table.
   */
  postedAccess?: PostedAccess;
  /** `false` where a launch there is hidden, or left off this answer: never offer the shore beside it. */
  shoreOffered?: false;
}

/** Every visible parking area serving a body — the directions target and the drawer's access line. */
export async function loadParkingForBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<ParkingMarker[]> {
  // **Asserted associations are selected first, not merely sorted first** (PR #43 review, round 2).
  //
  // This used to take one capped page and then sort operator-set lots to the front — which ranks
  // nothing, because the truncation already happened. On the four bodies that exceed the cap
  // (Champlain 160 lots, Winnipesaukee 97) a moderator's own lot could be cut before the sort saw
  // it, which is the `accessForBody` lesson repeating one table over: a cap is a read bound, so the
  // rows that must survive it have to be *chosen*, never sorted into place afterwards.
  //
  // `inferred: false` is the human's mark — only `setOfficialParking` writes it, and a promotion runs
  // one way — so this is the same "an assertion outranks a guess" rule the join table exists for.
  const asserted = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_water_body_inferred', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('inferred', false),
    )
    .take(MAX_ACCESS_ROWS_PER_BODY);
  const guessed = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_water_body_inferred', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('inferred', true),
    )
    .take(Math.max(0, MAX_ACCESS_ROWS_PER_BODY - asserted.length));
  const links = [...asserted, ...guessed];
  const lots: ParkingMarker[] = [];
  for (const link of links) {
    const lot = await ctx.db.get(link.parkingAreaId);
    if (lot?.status !== 'visible') continue;
    lots.push({
      id: lot._id,
      coord: lot.coord,
      name: lot.name,
      source: lot.source,
      amenities: lot.amenities,
      capacity: lot.capacity,
      fee: lot.fee,
      postedAccess: lot.postedAccess,
    });
  }
  // Operator-set lots first — the same priority ordering `putIns.listForBody` gives official markers,
  // and for the same reason: a human vouched for this one.
  return lots.sort((a, b) => (a.source === b.source ? 0 : a.source === 'official' ? -1 : 1));
}

/** Public: the parking areas serving a body. Returns `[]` for an unknown body. */
export const listParkingForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<ParkingMarker[]> => {
    const body = await ctx.db.get(waterBodyId);
    if (!body) return [];
    return loadParkingForBody(ctx, waterBodyId);
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Photos (Workstream 4 / D88) — infrastructure, not conditions
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Attach a photo to a put-in or parking area.
 *
 * **No new permission** (D88). Access photos ride D57's existing report/hazard posting right, because
 * they sit *below* reports and hazards in risk rather than beside them: a bad ice report is a safety
 * problem, a bad photo of a parking lot is wrong but not dangerous. A permission that is always equal
 * to another permission is one that drifts out of sync and confuses somebody in a year.
 *
 * Two inherited constraints do the protective work instead — the `MAX_ACCESS_PHOTOS` cap bounds any
 * single point's abuse surface, and minors are read-only (Phase 03), so the population that can upload
 * is already the population trusted with reports.
 */
export const attachPhoto = mutation({
  args: {
    targetType: literals(ACCESS_ALERT_TARGETS),
    putInId: v.optional(v.id('putIns')),
    parkingAreaId: v.optional(v.id('parkingAreas')),
    photoId: v.id('photos'),
  },
  handler: async (ctx, { targetType, putInId, parkingAreaId, photoId }) => {
    const profile = await requireContributor(ctx);
    if (isMinor(profile.dateOfBirth, Date.now())) {
      throw new ConvexError('Users under 18 cannot upload access-point photos');
    }
    // The same off-target refusal `accessAlerts.create` makes, and this table needs it for a second
    // reason: the `MAX_ACCESS_PHOTOS` cap is counted against the target `targetType` names, so a row
    // smuggling the *other* id past it would land on a point whose cap was never checked — and show
    // up in that point's gallery on a lake the uploader never touched.
    if (targetType === 'put_in' && parkingAreaId !== undefined) {
      throw new ConvexError('A put-in photo cannot also name a parking area');
    }
    if (targetType === 'parking_area' && putInId !== undefined) {
      throw new ConvexError('A parking-area photo cannot also name a put-in');
    }
    // The same ownership rule reports and hazards hold. It is not merely defensive here: it is what
    // keeps `photoOrphans`' scan-by-author sound, since a photo attached by someone other than its
    // uploader would be referenced by a row no scan of that uploader could reach.
    await assertOwnedPhotos(ctx, [photoId], profile._id);

    const existing = await loadAccessPhotoRows(ctx, targetType, putInId, parkingAreaId);
    if (existing.some((row) => row.photoId === photoId))
      return existing.find((r) => r.photoId === photoId)?._id;
    // The cap counts the photos a skater sees (B01-5e): a hidden or removed one holds no slot, as
    // `listPhotos` shows it to no one — the writer and the reader count the same set.
    let shown = 0;
    for (const row of existing) {
      const attached = await ctx.db.get(row.photoId);
      if (attached && photoVisible(attached)) shown++;
    }
    if (shown >= MAX_ACCESS_PHOTOS) {
      throw new ConvexError(`An access point carries at most ${MAX_ACCESS_PHOTOS} photos`);
    }

    if (targetType === 'put_in') {
      if (!putInId) throw new ConvexError('A put-in is required');
      const putIn = await ctx.db.get(putInId);
      if (putIn?.status !== 'visible') throw new ConvexError('Put-in not found');
    } else {
      if (!parkingAreaId) throw new ConvexError('A parking area is required');
      const lot = await ctx.db.get(parkingAreaId);
      if (lot?.status !== 'visible') throw new ConvexError('Parking area not found');
    }

    return ctx.db.insert('accessPhotos', {
      targetType,
      ...(targetType === 'put_in' ? { putInId } : { parkingAreaId }),
      photoId,
      uploaderId: profile._id,
      createdAt: Date.now(),
    });
  },
});

/** Whether `profile` takes a photo down as a moderator, whoever uploaded it. */
const moderatesPhotos = (profile: Doc<'profiles'>): boolean =>
  profile.role === 'moderator' || profile.role === 'admin';

/**
 * Why `profile` (a contributor already) may not detach this photo, or `null` when they may. The one
 * rule behind both `detachPhoto`, which throws it, and `listPhotos`' `canRemove`, which offers *Remove*
 * only where it would work.
 */
async function detachRefusal(
  ctx: QueryCtx,
  profile: Doc<'profiles'>,
  row: Doc<'accessPhotos'>,
): Promise<string | null> {
  if (moderatesPhotos(profile)) return null;
  if (row.uploaderId !== profile._id) {
    return 'Only the uploader or a moderator can remove this photo';
  }
  // An uploader can't drop evidence (D248, B01-5e): a photo flagged or under a decision stays
  // attached while it is held. A moderator's detach still goes — the photo row stays, and no
  // deleter takes a held photo (`photoHeld` in `deletePhotoAndBlobs`).
  const photo = await ctx.db.get(row.photoId);
  return photo && (await photoHeld(ctx, photo)) ? PHOTO_HELD_DETACH : null;
}

/**
 * Detach a photo. The uploader may remove their own; a moderator may remove anyone's.
 *
 * **Detaching is not deleting.** The `photos` row survives, and whether the image itself goes is left
 * to the orphan sweep — which, now that this attachment is gone, will find nothing referencing it and
 * remove it after the grace window. Deleting here would duplicate a decision `lib/photoOrphans` exists
 * to make in exactly one place.
 */
export const detachPhoto = mutation({
  args: { accessPhotoId: v.id('accessPhotos'), reason: v.optional(v.string()) },
  handler: async (ctx, { accessPhotoId, reason }) => {
    const profile = await requireContributor(ctx);
    const row = await ctx.db.get(accessPhotoId);
    if (!row) throw new ConvexError('Photo attachment not found');

    const refusal = await detachRefusal(ctx, profile, row);
    if (refusal !== null) throw new ConvexError(refusal);

    await ctx.db.delete(accessPhotoId);

    if (moderatesPhotos(profile) && row.uploaderId !== profile._id) {
      await writeAudit(ctx, {
        actorId: profile._id,
        action: 'remove',
        targetType: row.targetType === 'put_in' ? 'putIn' : 'parkingArea',
        targetId: (row.putInId ?? row.parkingAreaId) as string,
        reason: reason ?? 'Removed an access-point photo',
        metadata: { photoId: row.photoId },
        createdAt: Date.now(),
      });
    }
  },
});

/** The attachment rows for one access point. Shared by the cap check and the read path. */
async function loadAccessPhotoRows(
  ctx: QueryCtx,
  targetType: 'put_in' | 'parking_area',
  putInId: Id<'putIns'> | undefined,
  parkingAreaId: Id<'parkingAreas'> | undefined,
) {
  if (targetType === 'put_in') {
    if (!putInId) return [];
    return ctx.db
      .query('accessPhotos')
      .withIndex('by_put_in', (q) => q.eq('putInId', putInId))
      .take(MAX_ACCESS_ROWS_PER_BODY);
  }
  if (!parkingAreaId) return [];
  return ctx.db
    .query('accessPhotos')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', parkingAreaId))
    .take(MAX_ACCESS_ROWS_PER_BODY);
}

/**
 * Serving URLs for one access point's photos.
 *
 * **No visibility gate beyond the access point's own**, unlike a report's photos — and that is a
 * deliberate difference rather than an omission. A report's photos inherit its moderation status
 * because they document a claim about ice; a picture of a gravel pull-off is public infrastructure and
 * has no private referent to protect. The same reasoning that put these under redact-don't-erase.
 *
 * `canRemove` says whether *this viewer's* `detachPhoto` would go through, by the same rule
 * (`detachRefusal`). `canFlag`, whether it's one to flag: not their own, held or not, and not one they
 * can take down. Only the answers are sent: whose photo it is stays here.
 */
export const listPhotos = query({
  args: {
    targetType: literals(ACCESS_ALERT_TARGETS),
    putInId: v.optional(v.id('putIns')),
    parkingAreaId: v.optional(v.id('parkingAreas')),
  },
  handler: async (ctx, { targetType, putInId, parkingAreaId }) => {
    const rows = await loadAccessPhotoRows(ctx, targetType, putInId, parkingAreaId);
    const resolved = await resolvePhotoUrls(
      ctx,
      rows.map((r) => r.photoId),
    );
    // Joined by photo id, never by position (B01-5e): the resolver skips a photo that isn't visible
    // or is gone, so the i-th result is not the i-th row — and *Detach* must name the right one.
    const rowOf = new Map(rows.map((r) => [r.photoId as string, r]));
    const viewer = await currentContributor(ctx);
    return Promise.all(
      resolved.map(async (photo) => {
        const row = rowOf.get(photo.photoId);
        const canRemove =
          viewer !== null && row !== undefined && (await detachRefusal(ctx, viewer, row)) === null;
        const canFlag =
          viewer !== null && row !== undefined && !canRemove && row.uploaderId !== viewer._id;
        return { ...photo, accessPhotoId: row?._id, canRemove, canFlag };
      }),
    );
  },
});

/**
 * Everything the drawer needs to describe getting onto this lake, in **one round trip**.
 *
 * Put-ins, the lots that serve them, and the live alerts that annotate either — assembled server-side
 * rather than left to three client queries, because the answer the client actually wants is a single
 * choice (`chooseAccessTarget`) computed over all three. Three subscriptions would render a directions
 * button that changes target as they resolve.
 *
 * The put-in list is the **stored** rows only, not `putIns.listForBody`'s derived clusters: a cluster
 * has no id to hang an alert or a photo on, and no parking. Callers that want the map's full marker
 * set still use that query — this one answers "where do I park and how far is the walk".
 */
export const accessForBody = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    /**
     * Narrow to one named bay (A09 kickoff call 3): the launches tagged with it, the lots those
     * launches serve, and any other lot within `PARKING_INFER_RADIUS_M` of the bay's outline. Parking
     * carries no stored bay tag — a lot belongs to a bay through the put-in it serves, else by
     * proximity, derived here from the parent's already-bounded set (Champlain's 160 lots is the
     * worst case, and it is one polygon-distance each).
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const body = await ctx.db.get(waterBodyId);
    // `alerts` included even here, so the shape is total: a caller that reads `access.alerts` on the
    // unknown-body branch shouldn't have to know it is sometimes absent.
    if (!body) return { putIns: [], parking: [], blockedIds: [], alerts: [] };
    const bay = subAreaId === undefined ? null : await ctx.db.get(subAreaId);
    // A stale or foreign bay id answers for the lake rather than for nothing — the same posture as
    // `getWeatherDaysForBody`: the clients only ever hand over ids from a live `listForBody` row.
    const bayPolygon =
      bay && bay.waterBodyId === waterBodyId && bay.removedAt === undefined
        ? (bay.polygon as unknown as Polygon | MultiPolygon)
        : null;

    // **Scanned wide, answered narrow.** Suppression needs every `hidden` row on the body — one that
    // sorted past a render-sized page would leave the drawer naming a launch the moderator removed —
    // so the read takes the scan bound and the *answer* is capped afterwards. Bounding the search by
    // the size of the reply is the mistake this phase has now made in three different places.
    const rows = await ctx.db
      .query('putIns')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
      .take(MAX_PUT_IN_ROWS_SCANNED);
    const visible = visibleAfterHides(rows).filter(
      (r) => bayPolygon === null || r.subAreaId === bay?._id,
    );
    // What each is called, and which one stands for a row of docks yards apart (D756). Those that stand come
    // first, so a marina's twenty docks don't crowd the rest of the lake's launches out of the answer.
    const lake = new LakeNames(ctx, waterBodyId, body.interiorPoint);
    const { names, places } = await lake.launches(rows);
    const shownIds = new Set<string>(visible.map((r) => r._id));
    const standsFor = (r: Doc<'putIns'>) => {
      const id = places.get(r._id);
      return id === undefined || id === r._id || !shownIds.has(id) ? undefined : id;
    };
    const listed = [
      ...visible.filter((r) => standsFor(r) === undefined),
      ...visible.filter((r) => standsFor(r) !== undefined),
    ];
    const live = listed.slice(0, MAX_ACCESS_ROWS_PER_BODY);
    // ── The lots our put-ins actually reference, resolved BY ID before anything else ──────────────
    //
    // `loadParkingForBody` is capped and reads in index order, which is fine for listing and wrong for
    // *choosing*. The first full load put 160 lots on Lake Champlain, 97 on Winnipesaukee and 64 on
    // Seneca; on those bodies the lot a chosen put-in points at can sit outside the window, and
    // `chooseAccessTarget` would then silently fall back to routing a car at the launch — exactly the
    // pre-A06d behavior this phase exists to fix, on the four lakes that matter most.
    //
    // Bounded by construction: put-ins are themselves capped, so this adds at most that many gets.
    const referenced = new Map<string, Awaited<ReturnType<typeof loadParkingForBody>>[number]>();
    for (const row of live) {
      const { parkingAreaId } = walkedFrom(row, visible, places);
      if (!parkingAreaId) continue;
      if (referenced.has(parkingAreaId)) continue;
      const lot = await ctx.db.get(parkingAreaId);
      if (lot?.status !== 'visible') continue;
      referenced.set(lot._id, {
        id: lot._id,
        coord: lot.coord,
        name: lot.name,
        source: lot.source,
        amenities: lot.amenities,
        capacity: lot.capacity,
        fee: lot.fee,
      });
    }
    const lakeLots = await loadParkingForBody(ctx, waterBodyId);
    for (const lot of lakeLots) {
      if (referenced.has(lot.id)) continue;
      // In the bay view, a lot no launch of the bay references still belongs if it is within the
      // inference radius of the bay's own outline — the walk from it lands on this shore.
      if (
        bayPolygon !== null &&
        distanceToPolygonMeters(lot.coord, bayPolygon) > PARKING_INFER_RADIUS_M
      ) {
        continue;
      }
      referenced.set(lot.id, lot);
    }
    // A launch a moderator hid doesn't come back as its lot: the report offers a lot at the shore as a place
    // to get on (D745). Nor does one past the cap above, which this answer leaves out.
    const unsaid = [
      ...rows.filter((r) => r.status === 'hidden'),
      ...listed.slice(MAX_ACCESS_ROWS_PER_BODY),
    ];
    const suppressed = (lot: { id: Id<'parkingAreas'>; coord: LatLng }) =>
      rows.some((r) => r.parkingAreaId === lot.id && !live.includes(r)) ||
      unsaid.some(
        (r) => haversineMeters(lot.coord, r.coord) <= LOT_AT_SHORE_M + DEFAULT_PUTIN_MERGE_METERS,
      );
    // Named among all the lake's lots, so a bay's page calls one what the lake's does.
    const calledLots = await lake.parking(
      [...new Map([...lakeLots, ...referenced.values()].map((lot) => [lot.id, lot])).values()].map(
        (lot) => ({
          id: lot.id,
          coord: lot.coord,
          name: lot.name,
          bayId: rows.find(
            (r) =>
              r.parkingAreaId === lot.id && r.status === 'visible' && r.subAreaId !== undefined,
          )?.subAreaId,
        }),
      ),
    );
    const parking = [...referenced.values()].map((lot) => ({
      ...lot,
      // `name` stays the lot's own, for what asks whether it has one.
      called: calledLots.get(lot.id) ?? ONE_LOT,
      ...(suppressed(lot) ? { shoreOffered: false as const } : {}),
    }));
    // Alerts on launches and lots this answer does not contain are noise in the bay view; the lake
    // view keeps every one.
    const inAnswer = new Set<string>([...live.map((r) => r._id), ...referenced.keys()]);
    const onFile = (await loadLiveAlertsForBody(ctx, waterBodyId)).filter(
      (a) =>
        bayPolygon === null ||
        (a.putInId !== undefined && inAnswer.has(a.putInId)) ||
        (a.parkingAreaId !== undefined && inAnswer.has(a.parkingAreaId)),
    );

    // One of a row of docks keeps its own place in the lists where it has a photo or a rule of its own to show.
    const ownThings = new Set<string>();
    for (const r of live) {
      if (standsFor(r) === undefined) continue;
      if (
        r.postedAccess !== undefined ||
        r.approachKindOverride !== undefined ||
        (
          await shownPhotoIds(
            ctx,
            (await loadAccessPhotoRows(ctx, 'put_in', r._id, undefined)).map((row) => row.photoId),
          )
        ).length > 0
      )
        ownThings.add(r._id);
    }
    // What's found at a dock with no place of its own is found at the one that stands for it: a gate locked at
    // one of them is locked at the launch people read about.
    const byId = new Map(visible.map((r) => [r._id, r]));
    const alerts = onFile.map((a): typeof a & { shownAt?: string } => {
      const row = a.putInId === undefined ? undefined : byId.get(a.putInId);
      const shownAt = row === undefined || ownThings.has(row._id) ? undefined : standsFor(row);
      return shownAt === undefined ? a : { ...a, shownAt };
    });
    const putIns = live.map((r) => {
      // The one that stands for them has the lot and the walk of one that has them, where it has none itself.
      const walked = walkedFrom(r, visible, places);
      return {
        id: r._id,
        coord: r.coord,
        // Its own name, or where it is, told apart from any other here that would be called the same.
        name: names.get(r._id),
        // The launch this one is a few steps from and is listed with, and whether it's shown by itself even so.
        ...(standsFor(r) === undefined ? {} : { sameAs: standsFor(r) }),
        ...(ownThings.has(r._id) ? { ownThings: true as const } : {}),
        source: r.source,
        // The lot and the walk below are a dock's beside it, and not on this row: the console doesn't edit them.
        ...(walked === r ? {} : { lotFromBeside: true as const }),
        parkingAreaId: walked.parkingAreaId,
        approachMeters: walked.approachMeters,
        approachAscentM: walked.approachAscentM,
        approachRouted: walked.approachRouted,
        // The line to draw (A06e Workstream 0). Sent whole rather than as a count, because the drawer
        // and the map read the same document — a second query for a few dozen points a body already
        // has in hand would be a read to save a read.
        approachPath: walked.approachPath,
        approachKindOverride: walked.approachKindOverride,
        // The rule posted on *this launch* (A06e). Never merged with the body's — a reservoir open around
        // the clock with one launch shut at dusk is not a reservoir shut at dusk.
        postedAccess: r.postedAccess,
      };
    });

    return {
      putIns,
      parking,
      // Flattened to the ids the resolver tests against, so the client does not re-derive "is this
      // launch blocked" from two shapes and get it subtly different from the server. **Blockers
      // only** (A10 / D197): a condition — a plank, a muddy launch — rides the same row and is shown
      // beside the launch, but it never demotes it.
      blockedIds: alerts
        .filter((a) => !isAccessCondition(a.reason))
        .flatMap((a) => [a.putInId ?? a.parkingAreaId, a.shownAt])
        .filter((id): id is NonNullable<typeof id> => id !== undefined),
      alerts,
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The operator write path — where D72's amendment actually lives
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The most lakes one lot's record names (B01-3h) — bounds its audit row; real lots serve a few. */
export const MAX_LOT_LAKES = 50;

/** A lot's editable fields as a lot card read them: what an edit's compare-and-set compares. */
const lotExpectedV = v.object({
  name: v.union(v.string(), v.null()),
  amenities: v.array(v.string()),
  capacity: v.union(v.number(), v.null()),
  fee: v.union(v.boolean(), v.null()),
  /** Every body it serves, guessed or asserted, sorted. */
  waterBodyIds: v.array(v.id('waterBodies')),
  /** Where it stands. Absent (a card or a row from before lots moved): not compared. */
  coord: v.optional(latLng),
  /**
   * When the card was read: the lot's newest audit row then (`null`: none). A change with no row
   * since is the machine's (an import refreshing a lot's guessed links), never a person's.
   */
  asOf: v.optional(v.union(v.number(), v.null())),
});

/**
 * Create or update an `official` parking area (moderator).
 *
 * This is rung 1 of the ladder, and the ETL will never overwrite what it writes. It is also the path
 * the D72 amendment was made for: **a human's association has no distance limit.** The ~250 m radius
 * bounds what the OSM pass is willing to *guess*; a mile-away trailhead lot is not an edge case to
 * tolerate here, it is the case the phase exists for, and this mutation deliberately performs no
 * distance check at all.
 *
 * The associations written here are `inferred: false`, which is what protects them: a later ETL run
 * may promote an inference to an assertion but never the reverse.
 */
export const setOfficialParking = mutation({
  args: {
    parkingAreaId: v.optional(v.id('parkingAreas')),
    coord: latLng,
    name: v.optional(v.string()),
    amenities: v.array(literals(ACCESS_AMENITIES)),
    capacity: v.optional(v.number()),
    fee: v.optional(v.boolean()),
    waterBodyIds: v.array(v.id('waterBodies')),
    reason: v.optional(v.string()),
    /**
     * The lot as the edit was built on (the Access tab's lot card, B01): refused — naming who
     * changed it — when it moved since. Absent: the later write wins, as before.
     */
    expected: v.optional(lotExpectedV),
    /**
     * The bodies named are every body it serves: a link not named goes, guessed or asserted alike
     * (the lot card's *Serves*). Absent: only asserted links not named go, as before.
     */
    exact: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.access');
    const trimmed = args.reason?.trim();
    if (trimmed !== undefined && trimmed !== '') checkedReason(trimmed);
    return setOfficialParkingImpl(ctx, actor, args, { holdRemoved: true });
  },
});

export interface SetOfficialParkingArgs {
  parkingAreaId?: Id<'parkingAreas'> | undefined;
  coord: LatLng;
  name?: string | undefined;
  amenities: Doc<'parkingAreas'>['amenities'];
  capacity?: number | undefined;
  fee?: boolean | undefined;
  waterBodyIds: Id<'waterBodies'>[];
  reason?: string | undefined;
  expected?: LotExpected | undefined;
  exact?: boolean | undefined;
  /** An undo's: the rung the lot goes back to (an edit made an imported lot official). */
  source?: Doc<'parkingAreas'>['source'] | undefined;
  /** An undo's: when the lot had last been moved by hand before the edit, `null` for never. */
  movedAt?: number | null | undefined;
}

export type LotExpected = {
  name: string | null;
  amenities: string[];
  capacity: number | null;
  fee: boolean | null;
  waterBodyIds: Id<'waterBodies'>[];
  /** Where it stood; absent on a row written before lots moved, and then not compared. */
  coord?: LatLng;
  /** The lot's newest audit row when this state was read; not compared (see `lotExpectedV`). */
  asOf?: number | null;
};

/** A lot's fields and links as {@link LotExpected} compares them. */
export function lotStateOf(
  lot: Doc<'parkingAreas'>,
  links: readonly Doc<'parkingAreaBodies'>[],
): LotExpected {
  return {
    name: lot.name ?? null,
    amenities: [...lot.amenities].sort(),
    capacity: lot.capacity ?? null,
    fee: lot.fee ?? null,
    waterBodyIds: links.map((l) => l.waterBodyId).sort(),
    coord: lot.coord,
  };
}

/** Whether two spots are the same one, exactly. */
export const sameSpot = (a: LatLng, b: LatLng): boolean => a.lat === b.lat && a.lng === b.lng;

/** Whether two lot states are the same lot (amenities and bodies in any order). */
export function sameLotState(a: LotExpected, b: LotExpected): boolean {
  const sorted = (xs: readonly string[]) => [...xs].sort().join('\u0001');
  return (
    a.name === b.name &&
    a.capacity === b.capacity &&
    a.fee === b.fee &&
    sorted(a.amenities) === sorted(b.amenities) &&
    sorted(a.waterBodyIds) === sorted(b.waterBodyIds) &&
    (a.coord === undefined || b.coord === undefined || sameSpot(a.coord, b.coord))
  );
}

/** The lot's newest audit row: who last changed it on the record, and when. */
export async function newestLotRow(
  ctx: QueryCtx | MutationCtx,
  lotId: Id<'parkingAreas'>,
): Promise<Doc<'moderationActions'> | null> {
  return ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'parkingArea').eq('targetId', lotId))
    .order('desc')
    .first();
}

/**
 * Refuse a lot write built on a lot that has moved: `{ code: 'changed_meanwhile', by }`, `by` the
 * display name of whoever wrote the lot's newest audit row, so the page can say *Matt changed this
 * lot a moment ago* and reload it — **only when that row is newer than the state the write was built
 * on** (`asOf`). A change with no row since is the machine's — an import refreshing the lot's guessed
 * links writes none — and so is a row with no actor: `machine: true`, never a person named. Who did
 * what is History's to say (`audit.read`), here as on the card and the pins: a writer without it
 * hears neither, and the page says *Someone*.
 */
async function lotChangedRefusal(
  ctx: MutationCtx,
  writer: Doc<'profiles'>,
  lotId: Id<'parkingAreas'>,
  asOf: number | null | undefined,
): Promise<ConvexError<Record<string, string | boolean>>> {
  const last = await newestLotRow(ctx, lotId);
  const sinceRead = last !== null && (asOf === undefined || asOf === null || last.createdAt > asOf);
  const machine = !sinceRead || last?.actorId === undefined;
  const by =
    machine || !hasCapability(writer, 'audit.read') || last?.actorId === undefined
      ? null
      : await ctx.db.get(last.actorId);
  return new ConvexError({
    code: 'changed_meanwhile',
    message: 'This lot changed since you opened it.',
    ...(machine ? { machine: true } : by !== null ? { by: by.displayName } : {}),
  });
}

/**
 * Why an edit's undo can't put a lot back, or `null` — the edit's own compare-and-set, so the offer
 * and the write give one answer: the lot gone, taken off the map, or changed since the edit (an
 * import's guessed link, or anything else) from the state the edit left (`after`).
 */
export function lotEditUndoRefusalOf(
  lot: Doc<'parkingAreas'> | null,
  links: readonly Doc<'parkingAreaBodies'>[],
  after: LotExpected | undefined,
): string | null {
  if (lot === null) return 'That lot no longer exists.';
  if (lot.status !== 'visible') return 'That lot was removed from the map.';
  if (after !== undefined && !sameLotState(lotStateOf(lot, links), after)) {
    return 'This lot changed since that edit, so undo can’t put it back. Edit it by hand.';
  }
  return null;
}

/**
 * `setOfficialParking`'s body — also what undoing a lot's removal runs (D313), so a lot put back is
 * created as a placed one is, its lake links asserted again.
 */
/**
 * Link a lot's audit row to bodies the audit hook can't reach through the lot's links as they stand
 * once it's written: a body an edit took out of *Serves*, or the body of a put-in that lost or got
 * back its walk without being served by the lot (one linked by hand). Each shows the change in its
 * History, and *Who* there names the actor. Idempotent: a body the hook linked already is skipped.
 */
async function linkLotRowToBodies(
  ctx: MutationCtx,
  row: {
    actionId: Id<'moderationActions'>;
    action: 'set_parking_area' | 'remove' | 'restore';
    lotId: Id<'parkingAreas'>;
    actorId: Id<'profiles'>;
    createdAt: number;
  },
  bodies: Iterable<Id<'waterBodies'>>,
): Promise<void> {
  await linkAuditRow(
    ctx,
    {
      actionId: row.actionId,
      action: row.action,
      targetType: 'parkingArea',
      targetId: row.lotId,
      createdAt: row.createdAt,
      actorId: row.actorId,
    },
    [...bodies],
  );
}

export async function setOfficialParkingImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: SetOfficialParkingArgs,
  /**
   * A staffer's own edit holds each link it takes off (`lotLinkHolds`), so the import leaves it
   * off; an undo's write holds none (it puts a lot back as it was, nothing more).
   *
   * `walksBack` is the undo of a move's: the walks as they were from the spot the lot goes back to,
   * given back exactly rather than measured again.
   */
  opts: { holdRemoved?: boolean; walksBack?: LotWalks | undefined } = {},
): Promise<Id<'parkingAreas'>> {
  const now = Date.now();
  const name = args.name?.trim() || undefined;
  if (args.waterBodyIds.length > MAX_LOT_LAKES) {
    throw new ConvexError(`A lot serves at most ${MAX_LOT_LAKES} lakes`);
  }

  let parkingAreaId = args.parkingAreaId;
  const existing = parkingAreaId ? await ctx.db.get(parkingAreaId) : null;
  if (parkingAreaId && !existing) throw new ConvexError('Parking area not found');
  // A lot taken off the map is edited only by putting it back (its removal's undo).
  if (existing?.status === 'hidden') throw new ConvexError('That lot was removed from the map.');
  // The links as they stand: what the compare-and-set compares, and what an edit's undo restores.
  const linksBefore =
    parkingAreaId === undefined
      ? []
      : await ctx.db
          .query('parkingAreaBodies')
          .withIndex('by_parking_area', (q) =>
            q.eq('parkingAreaId', parkingAreaId as Id<'parkingAreas'>),
          )
          .take(MAX_ACCESS_ROWS_PER_BODY);
  if (
    existing &&
    args.expected !== undefined &&
    !sameLotState(lotStateOf(existing, linksBefore), args.expected)
  ) {
    throw await lotChangedRefusal(ctx, actor, existing._id, args.expected.asOf);
  }
  // The links this edit takes off: an asserted one not named, or any not named on an exact
  // *Serves*. A put-in on a body the lot no longer serves stops walking from it too — the skater app
  // reads a put-in's own lot — so those are read here, bounded as a removal's are, before any write.
  const wanted = new Set(args.waterBodyIds.map(String));
  const removing = linksBefore.filter(
    (l) => !wanted.has(String(l.waterBodyId)) && (!l.inferred || args.exact === true),
  );
  // A lot moved: every put-in still walking from it is measured again from where it stands now, or
  // the walk a skater reads would start from a place nobody parks. Read and gated before any write.
  const moved = existing !== null && !sameSpot(existing.coord, args.coord);
  const linked =
    existing === null || (removing.length === 0 && !moved)
      ? []
      : await putInsOfLot(ctx, existing._id, moved ? TOO_MANY_MOVED_PUT_INS : TOO_MANY_LOT_PUT_INS);
  const removedBodies = new Set(removing.map((l) => String(l.waterBodyId)));
  const walkers = linked.filter((p) => removedBodies.has(String(p.waterBodyId)));
  const staying = moved ? linked.filter((p) => !removedBodies.has(String(p.waterBodyId))) : [];
  if (moved) {
    // A put-in a moderator hid has no row on Access to mark a hike-in from, and nobody is sent to it:
    // it is measured again with the rest, and never what stands in the way.
    const crossing = lotMoveCrossings(existing.coord, args.coord, staying);
    const tooFar = hikeInFirstOf(await notHidden(ctx, crossing));
    if (tooFar !== null) throw new ConvexError(tooFar);
  }
  // Only a name this edit introduces is held to the cap: an edit around a lot's name stored past
  // it keeps that name (B01-3h).
  if (name === undefined || name !== existing?.name?.trim()) {
    const tooLong = nameTooLong(name ?? '', 'A lot’s name');
    if (tooLong !== null) throw new ConvexError(tooLong);
  }
  // What an edit replaced, for the Access tab's undo (D226, §3); a new lot replaced nothing. The
  // bodies it served, each with whether the link was a guess, so the undo puts back exactly those.
  let prev: Record<string, unknown> | null = null;
  if (parkingAreaId && existing) {
    prev = {
      coord: existing.coord,
      name: existing.name ?? null,
      source: existing.source,
      amenities: existing.amenities,
      capacity: existing.capacity ?? null,
      fee: existing.fee ?? null,
      movedAt: existing.movedAt ?? null,
      links: linksBefore.map((l) => ({ waterBodyId: l.waterBodyId, inferred: l.inferred })),
    };
    await ctx.db.patch(parkingAreaId, {
      coord: args.coord,
      name,
      source: args.source ?? 'official',
      amenities: args.amenities,
      capacity: args.capacity,
      fee: args.fee,
      // An imported lot moved by hand: the import's walks start from where it was (`movedAt`).
      movedAt:
        args.movedAt !== undefined
          ? (args.movedAt ?? undefined)
          : moved && existing.externalId !== undefined
            ? now
            : existing.movedAt,
    });
  } else {
    parkingAreaId = await ctx.db.insert('parkingAreas', {
      coord: args.coord,
      name,
      source: 'official',
      status: 'visible',
      amenities: args.amenities,
      capacity: args.capacity,
      fee: args.fee,
      createdByUserId: actor._id,
      createdAt: now,
    });
  }

  // Reconcile the association set. An association this pass does not name is removed **only if it
  // was itself asserted** — an OSM inference the operator simply didn't think about is left alone,
  // because silently deleting the ETL's work on every hand edit would make the two paths fight.
  // `exact` (the lot card's *Serves*) removes a guessed link the edit took out too.
  const unlinked: Id<'waterBodies'>[] = [];
  for (const link of removing) {
    await ctx.db.delete(link._id);
    unlinked.push(link.waterBodyId);
    // At most `MAX_ACCESS_ROWS_PER_BODY` (64) holds, one point read and one small row each.
    if (opts.holdRemoved === true) {
      await holdLotLink(ctx, parkingAreaId, { waterBodyId: link.waterBodyId });
    }
  }
  for (const waterBodyId of args.waterBodyIds) {
    await linkParkingToBody(ctx, parkingAreaId, waterBodyId, false);
  }
  // The put-ins on a body it no longer serves, unlinked as a lot's removal unlinks its own (at most
  // `MAX_LOT_PUT_INS`), each held off the lot for the import by a staffer's own edit.
  const walksTaken = await unlinkPutInsFromLot(ctx, walkers);
  if (opts.holdRemoved === true) {
    for (const p of walkers) await holdLotLink(ctx, parkingAreaId, { putInId: p._id });
  }
  // Measured from the new spot before the row is written, so the library rows it refreshes read them.
  const walksBefore = await walkFromMovedLot(
    ctx,
    { _id: parkingAreaId, coord: args.coord },
    staying,
    opts.walksBack ?? [],
  );
  const walkedBodies = new Set(staying.map((p) => p.waterBodyId));
  for (const waterBodyId of walkedBodies) await recomputeAccessKind(ctx, waterBodyId);

  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_parking_area',
    targetType: 'parkingArea',
    targetId: parkingAreaId,
    reason: args.reason?.trim() || 'Set an official parking area',
    metadata: {
      coord: args.coord,
      waterBodyIds: args.waterBodyIds,
      name,
      prev,
      // The put-ins it unlinked, as a removal's row lists them: what its undo checks and walks back.
      ...(walkers.length > 0 ? { putInIds: walkers.map((p) => p._id) } : {}),
      // The lot as this write left it, for its undo's compare-and-set (`LotExpected`).
      ...(prev !== null
        ? {
            after: {
              name: name ?? null,
              amenities: [...args.amenities].sort(),
              capacity: args.capacity ?? null,
              fee: args.fee ?? null,
              waterBodyIds: [
                ...new Set([
                  ...args.waterBodyIds,
                  ...linksBefore
                    .filter((l) => l.inferred && args.exact !== true)
                    .map((l) => l.waterBodyId),
                ]),
              ].sort(),
              coord: args.coord,
            },
          }
        : {}),
    },
    createdAt: now,
  });
  // The audit hook linked the row to the bodies the lot serves now; a body this edit took out is
  // linked too (its put-ins are on it), so the change shows in its History — as is the body of a
  // put-in linked by hand whose walk a move measured again, which the lot itself may not serve.
  const serves = new Set(args.waterBodyIds.map(String));
  const walkedElsewhere = [...walkedBodies].filter((id) => !serves.has(String(id)));
  await linkLotRowToBodies(
    ctx,
    {
      actionId,
      action: 'set_parking_area',
      lotId: parkingAreaId,
      actorId: actor._id,
      createdAt: now,
    },
    new Set([...unlinked, ...walkedElsewhere]),
  );
  // Each walk as it was, for the undo to give back (a path can be long: kept beside the row).
  if (walksTaken.length > 0 || walksBefore.length > 0) {
    await writeSnapshot(ctx, actionId, {
      putIns: walksTaken,
      ...(walksBefore.length > 0 ? { walks: walksBefore } : {}),
    } satisfies LotEditSnapshot);
  }
  // The audit row refreshed the bodies this lot serves now; the ones it stopped serving lost it.
  for (const waterBodyId of new Set(walkers.map((p) => p.waterBodyId))) {
    await recomputeAccessKind(ctx, waterBodyId);
  }
  for (const waterBodyId of new Set([...unlinked, ...walkedElsewhere])) {
    await refreshBodyLibrary(ctx, waterBodyId);
  }
  return parkingAreaId;
}

/** Put-ins' walks from a lot as they were, for an undo to give back. */
export type LotWalks = LotRemovalSnapshot['putIns'];

/** What a lot's edit keeps beside its row: each walk it took or measured again, to give it back. */
export interface LotEditSnapshot {
  /** Of the put-ins it unlinked. */
  putIns: LotWalks;
  /** Of the put-ins still linked when it moved the lot, from where the lot was. */
  walks?: LotWalks;
}

/**
 * The put-ins linked to a lot — read to {@link MAX_LOT_PUT_INS} and refused one past it (`tooMany`),
 * as a lot's removal is, never part-written.
 */
async function putInsOfLot(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  tooMany: string,
): Promise<Doc<'putIns'>[]> {
  const linked = await ctx.db
    .query('putIns')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', parkingAreaId))
    .take(MAX_LOT_PUT_INS + 1);
  if (linked.length > MAX_LOT_PUT_INS) throw new ConvexError(tooMany);
  return linked;
}

/**
 * The put-ins whose walk a lot's move would take past the hike-in line unasserted (D144). A walk
 * already past it from the old spot isn't one: the move is not what made it long.
 */
function lotMoveCrossings(
  from: LatLng,
  to: LatLng,
  putIns: readonly Doc<'putIns'>[],
): Doc<'putIns'>[] {
  const crosses = (p: Doc<'putIns'>, coord: LatLng) =>
    crossesHikeInLine(p, { coord }, p.approachKindOverride ?? null);
  return putIns.filter((p) => crosses(p, to) && !crosses(p, from));
}

/** What a move that takes these put-ins' walks past the line is told, or `null` for none. */
function hikeInFirstOf(crossing: readonly Doc<'putIns'>[]): string | null {
  const first = crossing[0];
  if (first === undefined) return null;
  const one = crossing.length === 1;
  const who = one ? (first.name ?? 'a put-in it serves') : `${crossing.length} put-ins it serves`;
  return `That spot is over ${HIKE_IN_ASSERT_M.toLocaleString('en-US')} m from ${who} in a straight line. Mark ${one ? 'it a hike-in' : 'them hike-ins'} first, then move the lot.`;
}

/**
 * Why a lot can't move back from one spot to another, or `null`, for its undo's offer. The write
 * leaves out the put-ins a moderator hid ({@link notHidden}); the offer's page has no room to read a
 * body's hides, so it counts them, and the lot is moved by hand instead.
 */
export function lotMoveRefusalOf(
  from: LatLng,
  to: LatLng,
  putIns: readonly Doc<'putIns'>[],
): string | null {
  return hikeInFirstOf(lotMoveCrossings(from, to, putIns));
}

/** Of some put-ins, the ones the map still shows: not at a spot a moderator hid. One read a body. */
async function notHidden(
  ctx: MutationCtx,
  putIns: readonly Doc<'putIns'>[],
): Promise<Doc<'putIns'>[]> {
  const shown: Doc<'putIns'>[] = [];
  for (const waterBodyId of new Set(putIns.map((p) => p.waterBodyId))) {
    const hides = await ctx.db
      .query('putIns')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', waterBodyId).eq('status', 'hidden'),
      )
      .take(HIDES_READ);
    shown.push(
      ...visibleAfterHides([...hides, ...putIns.filter((p) => p.waterBodyId === waterBodyId)]),
    );
  }
  return shown;
}

/** Hidden spots of one body {@link notHidden} reads (a body holds a handful). */
const HIDES_READ = 200;

/** A put-in's walk from its lot as stored, to give back later. */
const walkOf = (p: Doc<'putIns'>): LotWalks[number] => ({
  putInId: p._id,
  coord: p.coord,
  approachMeters: p.approachMeters ?? null,
  approachAscentM: p.approachAscentM ?? null,
  approachRouted: p.approachRouted ?? null,
  approachPath: p.approachPath ?? null,
  approachLinkId: p.approachLinkId ?? null,
});

/**
 * A walk measured fresh from a lot: the straight line, flagged, under a new link id — what stands
 * until {@link routeWalkSoon}'s answer lands, and stays if ORS refuses.
 */
const freshWalk = (from: LatLng, to: LatLng) => ({
  approachMeters: Math.round(straightLineApproach(from, to).meters),
  approachAscentM: undefined,
  approachRouted: false,
  approachPath: undefined,
  approachLinkId: newApproachLinkId(),
});

/** Between the walks one write sends to ORS, which answers 40 a minute. */
export const ROUTE_GAP_MS = 2_000;

/** Route a fresh walk in the background (D313); the `nth` of one write waits its turn. */
async function routeWalkSoon(
  ctx: MutationCtx,
  link: { putInId: Id<'putIns'>; parkingAreaId: Id<'parkingAreas'>; linkId: string },
  nth: number,
): Promise<void> {
  await ctx.scheduler.runAfter(nth * ROUTE_GAP_MS, internal.accessPoints.routeLinkedApproach, link);
}

/**
 * A walk given back while it was still a straight line waiting for its route: asked for again, since
 * the job that would have answered found its link gone and stopped. Says whether it asked.
 */
async function routeAgain(
  ctx: MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
  walk: LotWalks[number],
  nth: number,
): Promise<boolean> {
  if (walk.approachRouted !== false || walk.approachLinkId === null) return false;
  await routeWalkSoon(
    ctx,
    { putInId: walk.putInId, parkingAreaId, linkId: walk.approachLinkId },
    nth,
  );
  return true;
}

/**
 * The walks of a moved lot's put-ins, from where it stands now: `walksBack`'s own where the put-in
 * hasn't moved since (an undo's), and measured fresh otherwise. Answers each walk as it was.
 */
async function walkFromMovedLot(
  ctx: MutationCtx,
  lot: { _id: Id<'parkingAreas'>; coord: LatLng },
  putIns: readonly Doc<'putIns'>[],
  walksBack: LotWalks,
): Promise<LotWalks> {
  const backOf = new Map(walksBack.map((w) => [String(w.putInId), w]));
  let routed = 0;
  for (const p of putIns) {
    const back = backOf.get(String(p._id));
    if (back?.coord !== undefined && sameSpot(back.coord, p.coord)) {
      await ctx.db.patch(p._id, {
        approachMeters: back.approachMeters ?? undefined,
        approachAscentM: back.approachAscentM ?? undefined,
        approachRouted: back.approachRouted ?? undefined,
        approachPath: back.approachPath ?? undefined,
        approachLinkId: back.approachLinkId ?? undefined,
      });
      if (await routeAgain(ctx, lot._id, back, routed)) routed++;
      continue;
    }
    const walk = freshWalk(lot.coord, p.coord);
    await ctx.db.patch(p._id, walk);
    await routeWalkSoon(
      ctx,
      { putInId: p._id, parkingAreaId: lot._id, linkId: walk.approachLinkId },
      routed,
    );
    routed++;
  }
  return putIns.map(walkOf);
}

/**
 * Put-ins left with no lot, each walk going with it — as unlinking a launch from its lot does
 * (`setPutInAccessImpl`'s `clearParking`): the walk described a walk from this lot. Answers each
 * walk as it was, for an undo to give back ({@link restorePutInWalks}). A lot's removal and an edit
 * that stops a lot serving a body both run it.
 */
async function unlinkPutInsFromLot(
  ctx: MutationCtx,
  putIns: readonly Doc<'putIns'>[],
): Promise<LotRemovalSnapshot['putIns']> {
  const kept = putIns.map(walkOf);
  for (const p of putIns) {
    await ctx.db.patch(p._id, {
      parkingAreaId: undefined,
      approachMeters: undefined,
      approachAscentM: undefined,
      approachRouted: undefined,
      approachPath: undefined,
      approachLinkId: undefined,
    });
  }
  return kept;
}

// ── Undoing a lot placed by hand (D313) ──────────────────────────────────────────────────────────

/**
 * Why removing a lot placed by hand is refused, or `null` — one rule for the undo's offer and its
 * write. The lot is deleted with its lake links, so it is offered only while nothing hangs off it:
 * it is still the lot that was placed (an edit writes its own row, which overtakes the placement's),
 * no put-in links to it (`putIns.by_parking_area`), and no skater has attached a photo of it or filed
 * an access alert on it. Each is an exact "is there one".
 */
export function lotRemovalRefusalOf(
  lot: Doc<'parkingAreas'> | null,
  expected: { coord: LatLng; name: string | null },
  hangsOff: { putIn: boolean; photo: boolean; alert: boolean },
): string | null {
  if (!lot) return 'That lot is already gone.';
  if (
    lot.source !== 'official' ||
    lot.status !== 'visible' ||
    lot.coord.lat !== expected.coord.lat ||
    lot.coord.lng !== expected.coord.lng ||
    (lot.name ?? null) !== expected.name
  ) {
    return 'That lot changed since it was placed, so undo can’t remove it now.';
  }
  if (hangsOff.putIn) return 'A put-in is linked to that lot now. Unlink it first, then undo.';
  if (hangsOff.photo) return 'Someone added a photo of that lot, so undo can’t remove it.';
  if (hangsOff.alert) return 'Someone filed an access alert on that lot, so undo can’t remove it.';
  return null;
}

/** The three exact reads {@link lotRemovalRefusalOf} decides on. */
export async function lotHangsOff(
  ctx: QueryCtx | MutationCtx,
  parkingAreaId: Id<'parkingAreas'>,
): Promise<{ putIn: boolean; photo: boolean; alert: boolean }> {
  const [putIn, photo, alert] = await Promise.all([
    ctx.db
      .query('putIns')
      .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', parkingAreaId))
      .first(),
    ctx.db
      .query('accessPhotos')
      .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', parkingAreaId))
      .first(),
    ctx.db
      .query('accessAlerts')
      .withIndex('by_parking_area_status_kind_expires_at', (q) =>
        q.eq('parkingAreaId', parkingAreaId),
      )
      .first(),
  ]);
  return { putIn: putIn !== null, photo: photo !== null, alert: alert !== null };
}

/**
 * Undo a lot placed by hand: the lot deleted, with every lake link it holds, when
 * {@link lotRemovalRefusalOf} allows. Written as `set_parking_area` on the lot with `removed: true`,
 * recording where it was, what it was called and the lakes it served, so undoing this places it again.
 */
export async function removeOfficialLotImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    parkingAreaId: Id<'parkingAreas'>;
    expected: { coord: LatLng; name: string | null };
    reason: string;
  },
): Promise<void> {
  const lot = await ctx.db.get(args.parkingAreaId);
  const refused = lotRemovalRefusalOf(
    lot,
    args.expected,
    await lotHangsOff(ctx, args.parkingAreaId),
  );
  if (refused !== null || !lot) throw new ConvexError(refused ?? 'That lot is already gone.');
  // A lot placed by hand serves the lakes it was placed for (at most `MAX_LOT_LAKES`); one past the
  // forward write's own read is refused rather than part-deleted.
  const links = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lot._id))
    .take(MAX_ACCESS_ROWS_PER_BODY + 1);
  if (links.length > MAX_ACCESS_ROWS_PER_BODY) {
    throw new ConvexError('That lot serves more lakes than undo can unlink at once.');
  }
  const waterBodyIds = links.filter((l) => !l.inferred).map((l) => l.waterBodyId);
  // The row first, while the links still say which lakes' History it belongs in.
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_parking_area',
    targetType: 'parkingArea',
    targetId: lot._id,
    reason: args.reason,
    metadata: {
      coord: lot.coord,
      ...(lot.name !== undefined ? { name: lot.name } : {}),
      waterBodyIds,
      amenities: lot.amenities,
      // Every field a placement writes, so undoing this places the same lot again, not a lesser one.
      ...(lot.capacity !== undefined ? { capacity: lot.capacity } : {}),
      ...(lot.fee !== undefined ? { fee: lot.fee } : {}),
      removed: true,
      prev: null,
    },
    createdAt: Date.now(),
  });
  for (const link of links) await ctx.db.delete(link._id);
  await ctx.db.delete(lot._id);
  // Every lake the lot served has lost it now; their rows are read again without it.
  for (const waterBodyId of new Set(links.map((l) => l.waterBodyId))) {
    await refreshBodyLibrary(ctx, waterBodyId);
  }
}

// ── Taking a lot off the map, and putting it back (B01, board 5.4.4 Access | Remove a Lot) ─────

/** Put-ins one lot's removal unlinks at most; a lot past it is refused, never part-removed. */
export const MAX_LOT_PUT_INS = 100;

/** A lot write that would unlink put-ins from a lot past {@link MAX_LOT_PUT_INS}, refused. */
export const TOO_MANY_LOT_PUT_INS = `More than ${MAX_LOT_PUT_INS} put-ins use that lot, too many to unlink here.`;

/** A move of a lot more put-ins walk from than one write measures again, refused. */
export const TOO_MANY_MOVED_PUT_INS = `More than ${MAX_LOT_PUT_INS} put-ins use that lot, too many to measure their walks again here.`;

/** What a lot's removal keeps to put it back exactly: its links and each put-in's walk. */
export interface LotRemovalSnapshot {
  links: { waterBodyId: Id<'waterBodies'>; inferred: boolean }[];
  putIns: {
    putInId: Id<'putIns'>;
    /** Where the put-in stood: a walk comes back exactly only to a put-in still there. */
    coord?: LatLng;
    approachMeters: number | null;
    approachAscentM: number | null;
    approachRouted: boolean | null;
    approachPath: LatLng[] | null;
    approachLinkId: string | null;
  }[];
}

/**
 * **Take a lot off the map, everywhere** (moderator, `body.access`; a reason is required): the lot
 * hidden, not deleted — so an import that finds it again leaves it hidden — its links to every body
 * deleted (so its alerts annotate no body: they stay on their authors' records and come back with
 * the lot), and every put-in it served left with no lot, its walk gone with it. One audit row,
 * `remove` on the lot, written while the links still say which bodies' History it belongs in; the
 * links and walks kept in its snapshot, so the undo (`restore`) puts every one back. Refused past
 * `MAX_LOT_LAKES` bodies or {@link MAX_LOT_PUT_INS} put-ins.
 */
export const removeLot = mutation({
  args: {
    parkingAreaId: v.id('parkingAreas'),
    reason: v.string(),
    /** The lot as the card was built on: refused, naming who changed it, when it moved. */
    expected: v.optional(lotExpectedV),
  },
  handler: async (ctx, { parkingAreaId, reason, expected }) => {
    const actor = await requireCapability(ctx, 'body.access');
    const typed = checkedReason(reason);
    if (typed === '') throw new ConvexError('Say why the lot is coming off the map.');
    return removeLotImpl(ctx, actor, {
      parkingAreaId,
      reason: typed,
      ...(expected !== undefined ? { expected } : {}),
    });
  },
});

export async function removeLotImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { parkingAreaId: Id<'parkingAreas'>; reason: string; expected?: LotExpected },
): Promise<{ actionId: Id<'moderationActions'>; putIns: number }> {
  const lot = await ctx.db.get(args.parkingAreaId);
  if (!lot) throw new ConvexError('That lot no longer exists.');
  if (lot.status !== 'visible') throw new ConvexError('That lot is already off the map.');
  const links = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lot._id))
    .take(MAX_LOT_LAKES + 1);
  if (links.length > MAX_LOT_LAKES) {
    throw new ConvexError(
      `That lot serves more than ${MAX_LOT_LAKES} bodies, too many to remove here.`,
    );
  }
  if (args.expected !== undefined && !sameLotState(lotStateOf(lot, links), args.expected)) {
    throw await lotChangedRefusal(ctx, actor, lot._id, args.expected.asOf);
  }
  const putIns = await ctx.db
    .query('putIns')
    .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lot._id))
    .take(MAX_LOT_PUT_INS + 1);
  if (putIns.length > MAX_LOT_PUT_INS) throw new ConvexError(TOO_MANY_LOT_PUT_INS);
  const now = Date.now();
  // The row first, while the links still say which bodies' History it belongs in.
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'remove',
    targetType: 'parkingArea',
    targetId: lot._id,
    reason: args.reason,
    metadata: {
      waterBodyIds: links.map((l) => l.waterBodyId),
      putInIds: putIns.map((p) => p._id),
      ...(lot.name !== undefined ? { name: lot.name } : {}),
      prev: { status: lot.status },
    },
    createdAt: now,
  });
  await ctx.db.patch(lot._id, { status: 'hidden' });
  for (const link of links) await ctx.db.delete(link._id);
  const snapshot: LotRemovalSnapshot = {
    links: links.map((l) => ({ waterBodyId: l.waterBodyId, inferred: l.inferred })),
    putIns: await unlinkPutInsFromLot(ctx, putIns),
  };
  await writeSnapshot(ctx, actionId, snapshot);
  const bodies = new Set<Id<'waterBodies'>>(links.map((l) => l.waterBodyId));
  for (const p of putIns) bodies.add(p.waterBodyId);
  // A put-in linked to this lot by hand may sit on a body the lot doesn't serve: its walk went too.
  await linkLotRowToBodies(
    ctx,
    { actionId, action: 'remove', lotId: lot._id, actorId: actor._id, createdAt: now },
    bodies,
  );
  for (const waterBodyId of bodies) {
    await recomputeAccessKind(ctx, waterBodyId);
    await refreshBodyLibrary(ctx, waterBodyId);
  }
  return { actionId, putIns: putIns.length };
}

/**
 * Why putting a removed lot back is refused, or `null` — **one answer for the undo's offer and its
 * write**: the lot gone or on the map already, or a put-in it would give a walk back to (still here,
 * with no lot of its own) now past the D144 hike-in line unasserted ({@link crossesHikeInLine}, the
 * rule the first link ran) — a put-in moved, or its hike-in taken off, since the removal. Never put
 * back unasserted, never stamped `hike_in` on the moderator's behalf. `putIns` are the removal's
 * put-ins as they stand now (`null` for one gone).
 */
export function lotRestoreRefusalOf(
  lot: Doc<'parkingAreas'> | null,
  putIns: readonly (Doc<'putIns'> | null)[],
): string | null {
  if (lot === null) return 'That lot no longer exists.';
  if (lot.status === 'visible') return 'That lot is on the map already.';
  return walksBackRefusalOf(lot, putIns);
}

/**
 * Why the walks a lot's removal or edit took can't come back from `lot` (where it will stand), or
 * `null`: a put-in it would give a walk back to (still here, with no lot of its own) now past the
 * D144 hike-in line unasserted. The whole undo is refused, never part of it.
 */
export function walksBackRefusalOf(
  lot: Pick<Doc<'parkingAreas'>, 'coord'>,
  putIns: readonly (Doc<'putIns'> | null)[],
): string | null {
  const crossing = putIns.filter(
    (p) =>
      p !== null &&
      p.parkingAreaId === undefined &&
      crossesHikeInLine(p, lot, p.approachKindOverride ?? null),
  ).length;
  if (crossing === 0) return null;
  const one = crossing === 1;
  return `${one ? 'One put-in' : `${crossing} put-ins`} this lot served ${one ? 'is' : 'are'} now over ${HIKE_IN_ASSERT_M.toLocaleString('en-US')} m from it in a straight line, so ${one ? 'its walk' : 'their walks'} can’t come back unless marked a hike-in. Mark ${one ? 'it a hike-in' : 'them hike-ins'} first, then undo again.`;
}

/** A link's own id, carried by the walk routed for it (D313): a walk lands only on its own link. */
export function newApproachLinkId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * **Put a removed lot back** — its `remove` row's undo: the lot on the map again, a link to every
 * body it served (a body merged away since is its survivor's; one gone is skipped), and each put-in
 * it served given back its walk — exactly where the put-in hasn't moved since, and walked fresh where
 * it has (a straight line, flagged, and routed again in the background, as a new link is: the kept
 * path ran to where the put-in was). A put-in with another lot now, or gone, keeps as it is. Refused
 * whole, before any write, by {@link lotRestoreRefusalOf}, the check the offer runs too. Written as
 * `restore` on the lot, `prev` its hidden status, so undoing this removes it again. Answers how many
 * put-ins have their walks back.
 */
export async function restoreLotImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { parkingAreaId: Id<'parkingAreas'>; removalId: Id<'moderationActions'>; reason: string },
): Promise<{ putIns: number }> {
  const lot = await ctx.db.get(args.parkingAreaId);
  const early = lotRestoreRefusalOf(lot, []);
  if (lot === null || early !== null) throw new ConvexError(early ?? 'That lot no longer exists.');
  const kept = await readSnapshot<LotRemovalSnapshot>(ctx, args.removalId);
  if (kept === null) throw new ConvexError('That removal kept no record of what it unlinked.');
  const current = await Promise.all(kept.putIns.map((p) => ctx.db.get(p.putInId)));
  const refused = lotRestoreRefusalOf(lot, current);
  if (refused !== null) throw new ConvexError(refused);
  const at = Date.now();
  await ctx.db.patch(lot._id, { status: 'visible' });
  const bodies = new Set<Id<'waterBodies'>>();
  for (const link of kept.links) {
    const body = await resolveSurvivor(ctx, link.waterBodyId);
    if (body === null) continue;
    await linkParkingToBody(ctx, lot._id, body._id, link.inferred);
    bodies.add(body._id);
  }
  const walked = await restorePutInWalks(ctx, lot, kept.putIns, current);
  for (const id of walked.bodies) bodies.add(id);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'restore',
    targetType: 'parkingArea',
    targetId: lot._id,
    reason: args.reason,
    metadata: { putIns: walked.walks, prev: { status: 'hidden' } },
    createdAt: at,
  });
  // Every body it gave a link or a walk back to, as its removal's row reached them.
  await linkLotRowToBodies(
    ctx,
    { actionId, action: 'restore', lotId: lot._id, actorId: actor._id, createdAt: at },
    bodies,
  );
  for (const waterBodyId of bodies) {
    await recomputeAccessKind(ctx, waterBodyId);
    await refreshBodyLibrary(ctx, waterBodyId);
  }
  return { putIns: walked.walks };
}

/**
 * Give back the walks a lot's removal or edit took ({@link unlinkPutInsFromLot}): exactly where the
 * put-in hasn't moved since, and walked fresh where it has (a straight line, flagged, and routed again
 * in the background, as a new link is: the kept path ran to where the put-in was). A put-in with
 * another lot now, or gone, keeps as it is. A staffer's own undo, so each hold on the pairing goes.
 * Run after {@link walksBackRefusalOf} allowed it; `current` is each kept put-in as it stands.
 */
export async function restorePutInWalks(
  ctx: MutationCtx,
  lot: Doc<'parkingAreas'>,
  kept: LotRemovalSnapshot['putIns'],
  current: readonly (Doc<'putIns'> | null)[],
): Promise<{ walks: number; bodies: Set<Id<'waterBodies'>> }> {
  const bodies = new Set<Id<'waterBodies'>>();
  let walks = 0;
  let routed = 0;
  for (const [i, p] of kept.entries()) {
    const putIn = current[i];
    // Gone, or linked to another lot meanwhile: it keeps as it is.
    if (putIn === null || putIn === undefined || putIn.parkingAreaId !== undefined) continue;
    const stayed =
      p.coord !== undefined && p.coord.lat === putIn.coord.lat && p.coord.lng === putIn.coord.lng;
    if (stayed) {
      await ctx.db.patch(putIn._id, {
        parkingAreaId: lot._id,
        ...(p.approachMeters !== null ? { approachMeters: p.approachMeters } : {}),
        ...(p.approachAscentM !== null ? { approachAscentM: p.approachAscentM } : {}),
        ...(p.approachRouted !== null ? { approachRouted: p.approachRouted } : {}),
        ...(p.approachPath !== null ? { approachPath: p.approachPath } : {}),
        ...(p.approachLinkId !== null ? { approachLinkId: p.approachLinkId } : {}),
      });
      if (await routeAgain(ctx, lot._id, p, routed)) routed++;
    } else {
      // Moved since (or a removal from before the coordinate was kept): walked fresh, as
      // `setPutInAccessImpl` walks a new link — never the kept path to where the put-in was.
      const walk = freshWalk(lot.coord, putIn.coord);
      await ctx.db.patch(putIn._id, { parkingAreaId: lot._id, ...walk });
      await routeWalkSoon(
        ctx,
        { putInId: putIn._id, parkingAreaId: lot._id, linkId: walk.approachLinkId },
        routed,
      );
      routed++;
    }
    await releaseLotLink(ctx, lot._id, { putInId: putIn._id });
    bodies.add(putIn.waterBodyId);
    walks++;
  }
  return { walks, bodies };
}

/** Put-ins and alerts a lot card lists at most. */
const LOT_CARD_ROWS = 50;
/** The bytes the card's put-ins may weigh at most, as they really weigh. */
const LOT_CARD_BYTES = 2 * DOC_MAX;

/**
 * **One lot, as the Access tab's lot card reads it** (B01, boards *5.4.4 Access | Edit a Lot* and
 * *| Remove a Lot*): its fields, who last set them and when, every body it serves (guessed or
 * asserted, each by its library name), the put-ins that walk from it, and the live alerts on it with
 * their authors — and `expected`, the state an edit or a removal is built on. `null` for a lot that
 * no longer exists. Bounded: the links to `MAX_LOT_LAKES`, the put-ins and alerts to
 * {@link LOT_CARD_ROWS} (`putInsCapped` past it), the put-ins in bytes to {@link LOT_CARD_BYTES}, and
 * the bodies' names and the people in bytes ({@link readInWaves}).
 */
export const lotCard = query({
  args: { parkingAreaId: v.id('parkingAreas') },
  handler: async (ctx, { parkingAreaId }) => {
    const viewer = await requireCapability(ctx, 'body.read');
    const lot = await ctx.db.get(parkingAreaId);
    if (lot === null) return null;
    // Who last set the lot's fields: its newest edit by a person — History's to say (`audit.read`),
    // as who pinned a body is. Read first with the lot's newest row: one audit row each.
    const edit = hasCapability(viewer, 'audit.read')
      ? await ctx.db
          .query('moderationActions')
          .withIndex('by_target_action', (q) =>
            q
              .eq('targetType', 'parkingArea')
              .eq('targetId', lot._id)
              .eq('action', 'set_parking_area'),
          )
          .order('desc')
          .first()
      : null;
    const newest = await newestLotRow(ctx, lot._id);
    // As the edit reads them (`MAX_ACCESS_ROWS_PER_BODY`), so `expected` is the state it compares;
    // one more says the lot serves more than the card lists (`bodiesCapped`).
    const linksRead = await ctx.db
      .query('parkingAreaBodies')
      .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lot._id))
      .take(MAX_ACCESS_ROWS_PER_BODY + 1);
    const links = linksRead.slice(0, MAX_ACCESS_ROWS_PER_BODY);
    // A put-in's name and catalog id are uncapped: its rows read as they really weigh, to
    // {@link LOT_CARD_BYTES} (one page), and `putInsCapped` past it as past the count.
    const putInPage = await ctx.db
      .query('putIns')
      .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lot._id))
      .paginate({ cursor: null, numItems: LOT_CARD_ROWS + 1, maximumBytesRead: LOT_CARD_BYTES });
    const putInRows = putInPage.page;
    const now = Date.now();
    const live: Doc<'accessAlerts'>[] = [];
    // One past the cap per status: a full page may hide live alerts behind it (`alertsCapped`).
    let alertsCapped = false;
    for (const status of ['official', 'active'] as const) {
      const rows = await ctx.db
        .query('accessAlerts')
        .withIndex('by_parking_area_status_kind_expires_at', (q) =>
          q.eq('parkingAreaId', lot._id).eq('status', status),
        )
        .order('desc')
        .take(LOT_CARD_ROWS + 1);
      if (rows.length > LOT_CARD_ROWS) alertsCapped = true;
      live.push(
        ...rows
          .slice(0, LOT_CARD_ROWS)
          .filter((a) => status === 'official' || (a.expiresAt ?? 0) > now),
      );
    }
    if (live.length > LOT_CARD_ROWS) alertsCapped = true;
    const shownAlerts = live.slice(0, LOT_CARD_ROWS);
    // Each body's library name and each person once, bounded in bytes (a library row's name and a
    // profile are uncapped): one past the read limit reads as not on record.
    const bodyIds = [
      ...new Set([
        ...links.map((l) => l.waterBodyId),
        ...putInRows.slice(0, LOT_CARD_ROWS).map((p) => p.waterBodyId),
      ]),
    ];
    const names = await readInWaves(
      ctx,
      bodyIds,
      async (waterBodyId) =>
        (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', '*'))
            .first()
        )?.name ?? null,
    );
    const nameOf = new Map(bodyIds.map((id, i) => [id, names[i] ?? null]));
    const personIds = [
      ...new Set([
        ...shownAlerts.map((a) => a.createdByUserId),
        ...(edit?.actorId === undefined ? [] : [edit.actorId]),
      ]),
    ];
    const persons = await readInWaves(ctx, personIds, async (id): Promise<LotPerson> => {
      const p = await ctx.db.get(id);
      return p ? { userId: p._id, username: p.username, displayName: p.displayName } : null;
    });
    const personOf = new Map(personIds.map((id, i) => [id as string, persons[i] ?? null]));
    const bodies = links.map((l) => ({
      id: l.waterBodyId,
      name: nameOf.get(l.waterBodyId) ?? null,
      inferred: l.inferred,
    }));
    const putIns = putInRows.slice(0, LOT_CARD_ROWS).map((p) => ({
      id: p._id,
      name: p.name ?? null,
      waterBodyId: p.waterBodyId,
      bodyName: nameOf.get(p.waterBodyId) ?? null,
      walkMeters: p.approachMeters === undefined ? null : Math.round(p.approachMeters),
      atLeast: p.approachRouted === false,
    }));
    const alerts = shownAlerts.map((a) => ({
      id: a._id,
      reason: a.reason,
      note: a.note ?? null,
      createdAt: a.createdAt,
      official: a.status === 'official',
      author: personOf.get(a.createdByUserId) ?? null,
    }));
    return {
      id: lot._id,
      name: lot.name ?? null,
      source: lot.source,
      status: lot.status,
      coord: lot.coord,
      amenities: lot.amenities,
      capacity: lot.capacity ?? null,
      fee: lot.fee ?? null,
      edited:
        edit?.actorId === undefined
          ? null
          : { at: edit.createdAt, by: personOf.get(edit.actorId) ?? null },
      bodies,
      bodiesCapped: linksRead.length > MAX_ACCESS_ROWS_PER_BODY,
      putIns,
      putInsCapped: putInRows.length > LOT_CARD_ROWS || !putInPage.isDone,
      alerts,
      alertsCapped,
      expected: {
        ...lotStateOf(lot, links),
        asOf: newest?.createdAt ?? null,
      },
    };
  },
});

/** A person as the lot card names them; `null` for an erased account. */
type LotPerson = { userId: Id<'profiles'>; username: string; displayName: string } | null;

/**
 * Attach a put-in to a parking area, and/or override its derived approach kind (moderator).
 *
 * **The D144 assertion gate lives here, and it is a gate on the *caller*, not a validation.** Above
 * `HIKE_IN_ASSERT_M` the mutation refuses an association that does not also assert `hike_in`, because
 * a far-flung association is the one input in this phase that costs its author nothing and costs a
 * stranger a night. It is enforced server-side as well as in the UI for the ordinary reason: a rule
 * only the form knows is a rule the next form forgets.
 *
 * It refuses rather than defaults — silently stamping `hike_in` would be the system making the
 * assertion on the author's behalf, which is exactly what D144 says must not happen.
 */
export const setPutInAccess = mutation({
  args: {
    putInId: v.id('putIns'),
    parkingAreaId: v.optional(v.id('parkingAreas')),
    clearParking: v.optional(v.boolean()),
    approachKindOverride: v.optional(literals(APPROACH_KINDS)),
    clearApproachOverride: v.optional(v.boolean()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.access');
    await setPutInAccessImpl(ctx, actor, args, { holdRemoved: true });
  },
});

export interface SetPutInAccessArgs {
  putInId: Id<'putIns'>;
  parkingAreaId?: Id<'parkingAreas'>;
  clearParking?: boolean;
  approachKindOverride?: Doc<'putIns'>['approachKindOverride'];
  clearApproachOverride?: boolean;
  reason?: string;
}

/**
 * `setPutInAccess`'s body — also what undoing an approach-kind change runs (D226), so the hike-in gate
 * and the body's `accessKind` recompute apply to the undo too. The row records what it replaced as
 * `prev` (the override and the lot).
 */
export async function setPutInAccessImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: SetPutInAccessArgs,
  /** A staffer's own unlink holds the lot it took the put-in off (`lotLinkHolds`); an undo's doesn't. */
  opts: { holdRemoved?: boolean } = {},
): Promise<void> {
  const putIn = await ctx.db.get(args.putInId);
  if (!putIn) throw new ConvexError('Put-in not found');

  let approachMeters = putIn.approachMeters;
  let approachRouted = putIn.approachRouted;
  let approachAscentM = putIn.approachAscentM;
  let parkingAreaId = putIn.parkingAreaId;
  /**
   * The stored line describes a walk **from a particular lot** (A06e Workstream 0), so it is retracted
   * by both branches below and never carried across a re-association.
   *
   * The distance failing this way is recoverable — a wrong number reads as a wrong number. A line is
   * worse: it would be drawn on the map from the *new* lot's marker, tracing a trail that starts
   * somewhere else entirely, and it would look precisely as authoritative as the routed lines beside
   * it. Silence until the next ETL pass re-routes the pair.
   */
  let approachPath = putIn.approachPath;

  if (args.clearParking) {
    parkingAreaId = undefined;
    // The measurements described a walk from a lot that is no longer associated. Keeping them would
    // leave a distance with nothing to walk from — the same reasoning A06a used for retracting the
    // losing half of a contradictory depth pair.
    approachMeters = undefined;
    approachAscentM = undefined;
    approachRouted = undefined;
    approachPath = undefined;
  } else if (args.parkingAreaId) {
    const lot = await ctx.db.get(args.parkingAreaId);
    if (!lot) throw new ConvexError('Parking area not found');
    // A lot taken off the map serves no put-in: only its removal's undo puts its links back.
    if (lot.status !== 'visible') throw new ConvexError('That lot was removed from the map.');
    parkingAreaId = args.parkingAreaId;
    // Straight-line, flagged, until the walk is routed. Not routed here: this is a request path, and
    // D87 keeps ORS off it. A staff link is walked fresh in the background instead (D313, amending
    // D87 — a handful a day against the quota), scheduled below; the flagged line stands until that
    // lands, and stays if ORS refuses.
    const leg = straightLineApproach(lot.coord, putIn.coord);
    approachMeters = Math.round(leg.meters);
    approachAscentM = undefined;
    approachRouted = false;
    approachPath = undefined;
  }

  const override = args.clearApproachOverride
    ? undefined
    : (args.approachKindOverride ?? putIn.approachKindOverride);

  if (requiresHikeInAssertion(approachMeters) && override !== 'hike_in') {
    throw new ConvexError(
      `An approach this long must be asserted as hike-in (over ${HIKE_IN_ASSERT_M} m) — set the approach kind explicitly rather than letting it be derived.`,
    );
  }

  // A link that will be walked fresh gets its own id, carried by the route it schedules (below). An
  // edit that leaves the lot alone (a hike-in choice alone) keeps the link's id, so a walk still in
  // flight for it lands; unlinking drops it, so nothing lands on a put-in with no lot.
  const walked = Boolean(args.parkingAreaId && !args.clearParking && approachRouted === false);
  const approachLinkId = walked
    ? newApproachLinkId()
    : args.clearParking
      ? undefined
      : putIn.approachLinkId;
  await ctx.db.patch(args.putInId, {
    parkingAreaId,
    approachMeters,
    approachAscentM,
    approachRouted,
    approachPath,
    approachKindOverride: override,
    approachLinkId,
  });
  // The lot it left is held off it, so the import doesn't pair them again; the lot it joined, a
  // staffer's own link (an undo's too), is released.
  const left = putIn.parkingAreaId;
  if (left !== undefined && left !== parkingAreaId && opts.holdRemoved === true) {
    await holdLotLink(ctx, left, { putInId: putIn._id });
  }
  if (parkingAreaId !== undefined && parkingAreaId !== left) {
    await releaseLotLink(ctx, parkingAreaId, { putInId: putIn._id });
  }

  // **The denormalization has two writers, not one.** Everything this mutation touches is an input
  // to `resolveApproachKind`, so skipping the recompute leaves the map card and the feed card
  // showing a chip derived from the previous state — and in the direction that matters: a moderator
  // asserting `hike_in` on a mile-away trailhead would leave the lake wearing no warning at all,
  // which is the exact trip this phase exists to stop somebody making. `clearParking` is the mirror
  // case, where a stale `drive_up` outlives the measurement it came from.
  await recomputeAccessKind(ctx, putIn.waterBodyId);

  await writeAudit(ctx, {
    actorId: actor._id,
    action:
      args.approachKindOverride || args.clearApproachOverride
        ? 'set_approach_kind'
        : 'set_parking_area',
    targetType: 'putIn',
    targetId: args.putInId,
    reason: args.reason ?? 'Set put-in access',
    metadata: {
      parkingAreaId,
      approachMeters,
      approachKindOverride: override,
      prev: {
        parkingAreaId: putIn.parkingAreaId ?? null,
        approachKindOverride: putIn.approachKindOverride ?? null,
      },
    },
    createdAt: Date.now(),
  });

  // A lot linked (or put back by an undo) is walked fresh, in the background (D313): one ORS
  // `foot-hiking` leg, which lands only if this link still stands when it answers.
  if (walked && args.parkingAreaId && approachLinkId !== undefined) {
    await ctx.scheduler.runAfter(0, internal.accessPoints.routeLinkedApproach, {
      putInId: args.putInId,
      parkingAreaId: args.parkingAreaId,
      linkId: approachLinkId,
    });
  }
}

/**
 * Why putting a lot (or `'none'`) back on a launch is refused, or `null` — what an undo of a link
 * checks before it offers itself: the launch or the lot gone, the lot taken off the map (the write
 * refuses a removed lot: only the removal's undo puts it back), or the D144 gate, which the write
 * would refuse too ({@link crossesHikeInLine}).
 */
export function relinkRefusalOf(
  putIn: Doc<'putIns'> | null,
  lot: Doc<'parkingAreas'> | null | 'none',
  override: Doc<'putIns'>['approachKindOverride'] | null,
): string | null {
  if (!putIn) return 'That put-in no longer exists.';
  if (lot === 'none') return null;
  if (!lot) return 'The lot it was linked to is gone, so undo can’t link it again.';
  if (lot.status !== 'visible') {
    return 'The lot it was linked to was removed from the map, so undo can’t link it again.';
  }
  return crossesHikeInLine(putIn, lot, override)
    ? `That lot is over ${HIKE_IN_ASSERT_M.toLocaleString('en-US')} m from the put-in in a straight line, so linking it again needs the walk marked a hike-in. Link it by hand.`
    : null;
}

/**
 * **The D144 gate, as one rule**: a lot past `HIKE_IN_ASSERT_M` from the put-in in a straight line,
 * the walk not asserted a hike-in. What `setPutInAccessImpl` refuses when it first links a lot, what
 * a link's undo and a lot's restore check — the restore on a lot still hidden, so it reads only the
 * geometry, never the status.
 */
export function crossesHikeInLine(
  putIn: Doc<'putIns'>,
  lot: Pick<Doc<'parkingAreas'>, 'coord'>,
  override: Doc<'putIns'>['approachKindOverride'] | null,
): boolean {
  const meters = Math.round(straightLineApproach(lot.coord, putIn.coord).meters);
  return requiresHikeInAssertion(meters) && override !== 'hike_in';
}

// ── The walk, routed fresh (D313) ────────────────────────────────────────────────────────────────

/** The pair a link's walk is routed between, as it stands — or `null` when the link is gone. */
export const linkedPair = internalQuery({
  args: {
    putInId: v.id('putIns'),
    parkingAreaId: v.id('parkingAreas'),
    /** The link asked for: a newer link since, and there is nothing to route for this one. */
    linkId: v.optional(v.string()),
  },
  handler: async (ctx, { putInId, parkingAreaId, linkId }) => {
    const putIn = await ctx.db.get(putInId);
    if (
      !putIn ||
      putIn.parkingAreaId !== parkingAreaId ||
      putIn.approachRouted !== false ||
      (linkId !== undefined && putIn.approachLinkId !== linkId)
    ) {
      return null;
    }
    const lot = await ctx.db.get(parkingAreaId);
    if (!lot) return null;
    return { from: lot.coord, to: putIn.coord };
  },
});

/**
 * One `foot-hiking` leg from ORS, as the ETL asks for it (`orsFootHikingBody`, the GeoJSON endpoint,
 * `elevation: true`) and reads it (`parseOrsFootHikingRoute`, then `plausibleApproach`) — or `null`
 * for anything short of a routed answer: no key, a refusal (a 403 is the quota spent), a failure, a
 * body that can't be read, no path. `null` leaves the flagged straight line, never marked routed.
 * `'busy'` is a 429, too many asked this minute: the same request can be answered later.
 */
export async function fetchFootHikingLeg(
  from: LatLng,
  to: LatLng,
  /** Counts the request just before it is sent (B07-2: every in-app call to ORS is counted). */
  meter?: () => Promise<void>,
): Promise<ApproachLeg | 'busy' | null> {
  const apiKey = process.env.ORS_API_KEY;
  if (!apiKey) {
    console.warn('ORS_API_KEY not set — a linked lot’s walk stays a straight line');
    return null;
  }
  try {
    await meter?.();
    const res = await fetch(ORS_FOOT_HIKING_URL, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(orsFootHikingBody(from, to)),
    });
    if (!res.ok) {
      console.warn(`ORS foot-hiking request failed: ${res.status}`);
      return res.status === 429 ? 'busy' : null;
    }
    const leg = parseOrsFootHikingRoute((await res.json()) as OrsRouteResponse);
    if (leg === null) return null;
    // A leg ORS routed the long way round the water is not an approach (A06e Workstream 0).
    const applied = plausibleApproach(leg, from, to);
    return applied.routed ? applied : null;
  } catch (err) {
    console.warn('ORS foot-hiking request threw', err);
    return null;
  }
}

/** One walking-directions request, metered (B07-2; `lib/apiMeter`'s `meterOrsDirections`). */
export const recordOrsDirectionsCallMutation = internalMutation({
  args: { nowMs: v.number() },
  returns: v.null(),
  handler: async (ctx, { nowMs }) => {
    await recordApiCall(ctx, ORS_DIRECTIONS_PROVIDER, 1, nowMs);
    return null;
  },
});

/** Times a walk ORS was too busy for is asked again, each a minute further out than the last. */
export const ROUTE_RETRIES = 3;

/**
 * Route a linked lot's walk (D313): read the pair, ask ORS, store what it answered. Scheduled by
 * `setPutInAccessImpl` whenever a lot is linked — from the console, the old editor or an undo — and
 * for each walk a moved lot measures again. One write spaces its own calls ({@link ROUTE_GAP_MS}); two
 * at once can still pass ORS's minute together, so a walk it was too busy for waits it out and is
 * asked again, {@link ROUTE_RETRIES} times at most, only while its link still stands.
 */
export const routeLinkedApproach = internalAction({
  args: {
    putInId: v.id('putIns'),
    parkingAreaId: v.id('parkingAreas'),
    linkId: v.string(),
    /** How many times ORS was too busy for it already. */
    tries: v.optional(v.number()),
  },
  handler: async (ctx, { putInId, parkingAreaId, linkId, tries = 0 }): Promise<void> => {
    const pair = await ctx.runQuery(internal.accessPoints.linkedPair, {
      putInId,
      parkingAreaId,
      linkId,
    });
    if (pair === null) return;
    const leg = await fetchFootHikingLeg(pair.from, pair.to, () => meterOrsDirections(ctx));
    if (leg === 'busy') {
      if (tries >= ROUTE_RETRIES) return;
      // Spread over a minute, so those refused together don't come back together.
      const wait = 60_000 * (tries + 1 + Math.random());
      await ctx.scheduler.runAfter(wait, internal.accessPoints.routeLinkedApproach, {
        putInId,
        parkingAreaId,
        linkId,
        tries: tries + 1,
      });
      return;
    }
    if (leg === null) return;
    await ctx.runMutation(internal.accessPoints.storeRoutedApproach, {
      putInId,
      linkId,
      parkingAreaId,
      from: pair.from,
      to: pair.to,
      meters: Math.round(leg.meters),
      ...(leg.ascentM !== undefined ? { ascentM: Math.round(leg.ascentM) } : {}),
      ...(leg.path !== undefined ? { path: thinPath(leg.path) } : {}),
    });
  },
});

/**
 * Store a routed walk on the link it was asked for — **only while that link stands as it was asked**:
 * the same link (its `approachLinkId`, so not an earlier link to the same lot), the same lot, both
 * ends where they were, and the walk still the flagged straight line the link
 * wrote. A later link, an unlink, a moved lot or launch, or another answer already landed, and this
 * one is dropped, so a slow answer never overwrites a newer link. No audit row: it is the link's own
 * follow-up, and a row here would overtake the link's undo.
 */
export const storeRoutedApproach = internalMutation({
  args: {
    putInId: v.id('putIns'),
    linkId: v.string(),
    parkingAreaId: v.id('parkingAreas'),
    from: latLng,
    to: latLng,
    meters: v.number(),
    ascentM: v.optional(v.number()),
    path: v.optional(v.array(latLng)),
  },
  handler: async (ctx, args) => {
    const putIn = await ctx.db.get(args.putInId);
    const lot = await ctx.db.get(args.parkingAreaId);
    const same = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng;
    if (
      !putIn ||
      !lot ||
      putIn.parkingAreaId !== args.parkingAreaId ||
      putIn.approachLinkId !== args.linkId ||
      putIn.approachRouted !== false ||
      !same(putIn.coord, args.to) ||
      !same(lot.coord, args.from)
    ) {
      return false;
    }
    await ctx.db.patch(args.putInId, {
      approachMeters: args.meters,
      approachAscentM: args.ascentM,
      approachRouted: true,
      approachPath: args.path,
    });
    // The routed distance is an input to the lake's chip, and the library row reads the walk.
    await recomputeAccessKind(ctx, putIn.waterBodyId);
    await refreshBodyLibrary(ctx, putIn.waterBodyId);
    return true;
  },
});
