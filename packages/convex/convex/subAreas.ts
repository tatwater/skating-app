/**
 * Named sub-areas (A02 / D60) — "Malletts Bay" as a region *of* Lake Champlain rather than a lake
 * beside it.
 *
 * Reports, hazards and bounties keep belonging to the parent body; the sub-area is the finer name
 * they carry, denormalized onto each row at create. This is the **D4 model**, deferred since Phase 01
 * for rivers-as-named-reaches and instantiated here for lakes, where the corpus evidence is
 * overwhelming: every name the community seed failed to match — Malletts, Northwest, Dillenbeck,
 * Burlington, Shelburne, Outer, Appletree, South, Arnold, Carry, Little Eagle, Half Moon, Broad, and
 * the Inland Sea — is a region inside one existing polygon.
 *
 * **Drawing does not breach the path-only doctrine** (Decision 2). `waterBodies.create` refuses a
 * client-supplied shape because a body drawn from nothing has no proof of presence and no frame of
 * reference, and would then collect other people's reports. A sub-area has neither problem: its
 * geometry is **clipped to an already-trusted official polygon** (Decision 10), its author is a
 * role-gated human, and every write lands a `moderationActions` row. No water body is ever minted
 * from a drawn shape, and `waterBodies.create` is untouched.
 */

import {
  bboxIntersects,
  CHORD_MESSAGES,
  type ChordRederivationPlan,
  type ChordRejection,
  chordRederivationPlan,
  chordSubArea,
  clipSubAreaToParent,
  displayScore,
  fetchProfileMeters,
  isActive,
  isHeldWatchSkate,
  type LatLng,
  MAX_PLAUSIBLE_DEPTH_M,
  memberSubAreaIds,
  minVisibleZoom,
  mouthMovedOf,
  nameTooLong,
  polygonBBox,
  polygonIoU,
  type RederivedChord,
  rederiveChordSubArea,
  refitFiguresOf,
  refitOutcomeOf,
  representativePoint,
  resolveTrackSubAreas,
  SUB_AREA_CLIP_MESSAGES,
  SUB_AREA_MIN_RENDER_ZOOM,
  type SubAreaCandidate,
  type SubAreaMouth,
  sameJson,
  samplePath,
  searchTextFor,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
  shoreNear,
  smallestContainingSubArea,
  standingOf,
  subAreaDriveCoord,
  subAreaForPutIn,
  subAreaMembershipFields,
  surfaceAreaSqM,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import {
  type AuditReasonOrText,
  composed,
  isUndoing,
  writeAudit,
  writeSnapshot,
} from './lib/audit';
import { requireCapability } from './lib/auth';
import { outlineStamp } from './lib/bodyGeo';
import { refreshBodyNames, setNamesAllowance } from './lib/bodyNames';
import { syncSubAreaCells, WATER_BODY_LADDER } from './lib/cellIndex';
import { rankCandidates, scanCells } from './lib/cellScan';
import { decideTask, refitTaskToDecide, syncSubAreaTask, type TaskLake } from './lib/corpusTasks';
import {
  type BayNaming,
  retireAsPromoted,
  retireNamedAsBay,
  retireNamedAsBays,
  subAreaFor,
} from './lib/landmarkRows';
import { assertListUnchanged } from './lib/listCas';
import { isListed } from './lib/listing';
import { isSuppressed } from './lib/putInSuppression';
import { syncReportSubAreas } from './lib/reportSubAreas';
import { approveNamedBayRequest, bayNames, namesMeet } from './lib/requestDecisions';
import { hazardCenter } from './lib/sampling';
import { bbox, geoJson, subAreaMouth } from './lib/validators';

/**
 * Rows re-stamped per scheduled batch. Small on purpose: each row costs a read, a point-in-polygon
 * test against every sub-area on the body, and possibly a patch, and the job **runs to completion**
 * — a batch that's slow is a job that takes another tick, not a job that drops rows.
 */
const RESTAMP_BATCH = 200;

/** See `importSeed.minRetainedFraction` — a box is a coarser input than a traced outline. */
const SEED_MIN_RETAINED_FRACTION = 0.35;

/**
 * The tables carrying a denormalized sub-area stamp, re-stamped in this order (A02, widened in A09).
 *
 * **Tracks go first, and the order is load-bearing.** An activity-sourced report's membership is
 * the *track's* list (D175 / the two-bay skate), so the report pass reads the path the track pass
 * just re-resolved; walking reports first would rebuild each of them from a stamp about to change.
 * Put-ins and features follow because nothing else depends on them.
 */
const RESTAMP_TABLES = [
  'gpsActivities',
  'reports',
  'hazards',
  'putIns',
  'bodyFeatures',
  'bodyLandmarks',
] as const;
type RestampTable = (typeof RESTAMP_TABLES)[number];

/**
 * How many points along a track the bay stamp tests (A09). More than `resolveTrackToBodies`'s 24:
 * that number bounds *reads* (each sample can cost a cell lookup), where this is pure CPU against
 * a handful of bays already in hand — and a bay is a finer place than a lake, so a coarser sample
 * would miss the ten minutes spent in a cove on the way past.
 */
export const SUB_AREA_TRACK_SAMPLE_POINTS = 64;

/**
 * `[name, ...aliases]` as the one searchable string — Convex search indexes a single field.
 *
 * **Now `@skating/core`'s `searchTextFor`, because `waterBodies` needs the same join** (A07a). Kept as
 * a named re-export rather than replaced at four call sites: the name says which table it is for,
 * and two tables silently sharing a rule is worth one line to make visible.
 */
export const subAreaSearchText = searchTextFor;

/** Why a bay's name or one of its aliases is past the cap (B01-3h), or `null`. */
function bayNamesTooLong(name: string, aliases: readonly string[]): string | null {
  return (
    nameTooLong(name, 'A bay’s name') ??
    aliases.map((a) => nameTooLong(a, 'A bay’s alias')).find((m) => m !== null) ??
    null
  );
}

/** Trim, drop blanks, dedupe case-insensitively, and keep the operator's casing for the survivor. */
function normalizeAliases(aliases: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of aliases ?? []) {
    const alias = raw.trim();
    if (!alias) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  return out;
}

/** D49's prominence pair for a sub-area — its own area and its own boost, the same curve as a body. */
function scoreFields(input: { surfaceAreaSqM: number; curatedBoost?: number }) {
  const score = displayScore(input);
  return { displayScore: score, minVisibleZoom: minVisibleZoom(score) };
}

/**
 * A sub-area is reachable only while it is un-delisted **and** its parent is *active* (Decision 11,
 * extended by A07b). Active rather than listed, because a removed or dormant lake is listed too now —
 * it draws at the dormant rung, dimmed — and a bay outlined and labeled at z10 over a lake that
 * only appears at z16 would be the exact "Malletts Bay on a map with no Champlain" Decision 11
 * exists to prevent.
 */
export function subAreaListed(
  subArea: { removedAt?: number },
  parent: Parameters<typeof isActive>[0],
): boolean {
  return subArea.removedAt === undefined && isActive(parent);
}

/** Every sub-area on a body, delisted ones included — the read behind both the stamp and the editor. */
export async function subAreasForBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodySubAreas'>[]> {
  // Bounded by construction: this is a handful of hand-drawn bays on one lake, not a corpus scan.
  // Champlain — the most sub-divided body there will ever be — carries fourteen.
  return ctx.db
    .query('waterBodySubAreas')
    .withIndex('by_parent', (q) => q.eq('waterBodyId', waterBodyId))
    .collect();
}

/**
 * The sub-area a point on this body belongs to, or `null` — the stamp, resolved through
 * `@skating/core`'s **smallest-containing** rule (Decision 9).
 *
 * Delisted sub-areas are excluded: a bay the operator retired must stop naming new reports, even
 * though the reports it already named keep their stamp until the re-stamp job reaches them.
 *
 * Called from `reports.create` and `hazards.create`, so it is on the hot write path — it costs one
 * `by_parent` read on a body the caller already has, and returns immediately for the 116,068 bodies
 * with no sub-areas at all.
 */
export async function resolveSubAreaForPoint(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  point: { lat: number; lng: number },
): Promise<{ subAreaId: Id<'waterBodySubAreas'>; subAreaName: string } | null> {
  const candidates = await stampCandidates(ctx, waterBodyId);
  if (candidates.length === 0) return null;
  const match = smallestContainingSubArea(point, candidates);
  return match ? { subAreaId: match._id, subAreaName: match.name } : null;
}

/** The live bays of a body in the shape every stamp rule takes — one `by_parent` read. */
export async function stampCandidates(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<SubAreaCandidate<Doc<'waterBodySubAreas'>>[]> {
  return toCandidates(await subAreasForBody(ctx, waterBodyId));
}

export function toCandidates(
  rows: readonly Doc<'waterBodySubAreas'>[],
): SubAreaCandidate<Doc<'waterBodySubAreas'>>[] {
  return rows
    .filter((row) => row.removedAt === undefined)
    .map((row) => ({
      ref: row,
      polygon: row.polygon as unknown as Polygon | MultiPolygon,
      surfaceAreaSqM: row.surfaceAreaSqM,
      // The landmark stamp's prefilter (D202); the other rules ignore it.
      bbox: row.bbox,
    }));
}

/**
 * The bay a put-in belongs to (A09 kickoff call 3) — by **distance to the outline**, not
 * containment, because the launch was snapped to the shoreline the bay's clip traces. Called from
 * every `putIns` writer; `null` on the ~99% of bodies with no bays and on open-lake access.
 */
export async function resolveSubAreaForPutIn(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  coord: LatLng,
): Promise<Id<'waterBodySubAreas'> | undefined> {
  const candidates = await stampCandidates(ctx, waterBodyId);
  if (candidates.length === 0) return undefined;
  return subAreaForPutIn(coord, candidates)?._id;
}

/** What a recorded track's stamp resolves to, in the stored shape (A09 kickoff Q4). */
export interface TrackSubAreaStamp {
  subAreaId: Id<'waterBodySubAreas'> | undefined;
  subAreaIds: Id<'waterBodySubAreas'>[] | undefined;
  leftSubArea: true | undefined;
}

/**
 * Stamp a track against a body's bays: majority-of-samples primary, every bay touched, and the
 * mouth-line flag. The rule is `@skating/core`'s `resolveTrackSubAreas`; this is the read around
 * it. Called from `ingestTrack` and the re-stamp job, which therefore cannot disagree.
 */
export function trackSubAreaStamp(
  path: LineString,
  candidates: readonly SubAreaCandidate<Doc<'waterBodySubAreas'>>[],
  parentPolygon: Polygon | MultiPolygon,
): TrackSubAreaStamp {
  if (candidates.length === 0) {
    return { subAreaId: undefined, subAreaIds: undefined, leftSubArea: undefined };
  }
  const resolved = resolveTrackSubAreas(
    samplePath(path, SUB_AREA_TRACK_SAMPLE_POINTS),
    candidates,
    parentPolygon,
  );
  const fields = subAreaMembershipFields(resolved.all.map((bay) => bay._id));
  return { ...fields, leftSubArea: resolved.leftSubArea ? true : undefined };
}

/**
 * The coordinate a bay's drive-time is judged from (A09 kickoff call 2): its best put-in, else its
 * own representative point — the rule is `@skating/core`'s `subAreaDriveCoord`; this is the read
 * around it. `null` when the bay is gone or delisted, so the caller falls back to the parent's
 * coordinate rather than banding a place that is no longer a place.
 *
 * Callers on a hot read (the feed) cache this per bay per page: the put-ins are one `by_sub_area`
 * read, bounded by the handful of launches a bay has.
 *
 * **A moderator's hide is a coordinate, not a status** (`lib/putInSuppression`). `putIns.hide`
 * writes a separate `hidden` row and leaves the visible one in place, so `status === 'visible'`
 * alone still picks the hidden launch — the review found the feed's bands and the nearby fan-out
 * being judged from an access point a moderator had said not to use. The hide is stamped into the
 * same bay as the launch it targets (both by distance to the outline, at the same coordinate), so
 * this one `by_sub_area` read already holds the suppression rows that apply; the visible launches
 * are tested against them exactly as `putIns.listForBody` tests its markers.
 */
export async function subAreaDriveCoordFor(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<LatLng | null> {
  const bay = await ctx.db.get(subAreaId);
  if (!bay || bay.removedAt !== undefined) return null;
  const putIns = await ctx.db
    .query('putIns')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subAreaId))
    .collect();
  const hidden = putIns.filter((p) => p.status === 'hidden');
  return subAreaDriveCoord(
    bay,
    putIns
      .filter((p) => p.status === 'visible' && !isSuppressed(p.coord, hidden))
      .map((p) => ({ coord: p.coord, source: p.source })),
  );
}

/** A report's membership in the stored shape: the label pair plus the list pair (A09 / D175). */
export interface ReportSubAreaStamp {
  subAreaId: Id<'waterBodySubAreas'> | undefined;
  subAreaName: string | undefined;
  subAreaIds: Id<'waterBodySubAreas'>[] | undefined;
  subAreaNames: string[] | undefined;
}

/**
 * Which bays a report belongs to (D175): **the track's list when it has a track, else the pin's
 * bay** — except a report whose track was erased with its account (D485), which keeps the bays it
 * was stamped with, those still on the lake. The one place the rule is applied — `reports.create`, `reports.update` and the re-stamp
 * job all come through here — so a report cannot be labeled one way at create and another on a
 * redraw.
 *
 * The track is resolved against *this report's* body's bays, whatever body the activity itself
 * resolved to: a spanning skate can be filed on the lake the skater chose (D44), and a bay of the
 * neighboring body is not a bay of this one.
 */
export async function resolveReportSubAreas(
  ctx: QueryCtx,
  report: {
    waterBodyId: Id<'waterBodies'>;
    point: LatLng;
    /** Whether the author placed `point`; an unplaced one is the lake's default and names no bay. */
    pointPlaced?: boolean;
    activityId?: Id<'gpsActivities'>;
    /** With no `activityId`, `activity` says the track was let go of (D485); see below. */
    source?: Doc<'reports'>['source'];
    /** The stamp already written, which a report whose track was erased keeps. */
    subAreaId?: Id<'waterBodySubAreas'>;
    subAreaIds?: Id<'waterBodySubAreas'>[];
  },
  candidates: readonly SubAreaCandidate<Doc<'waterBodySubAreas'>>[],
  parentPolygon: Polygon | MultiPolygon,
): Promise<ReportSubAreaStamp> {
  const none: ReportSubAreaStamp = {
    subAreaId: undefined,
    subAreaName: undefined,
    subAreaIds: undefined,
    subAreaNames: undefined,
  };
  if (candidates.length === 0) return none;
  const byId = new Map(candidates.map((c) => [c.ref._id, c.ref]));
  let members: Doc<'waterBodySubAreas'>[] = [];
  const activity = report.activityId === undefined ? null : await ctx.db.get(report.activityId);
  if (activity?.path?.type === 'LineString') {
    const stamp = trackSubAreaStamp(activity.path as LineString, candidates, parentPolygon);
    members = memberSubAreaIds(stamp)
      .map((id) => byId.get(id))
      .filter((bay): bay is Doc<'waterBodySubAreas'> => bay !== undefined);
  } else if (report.source === 'activity' && report.activityId === undefined) {
    // Filed from a track that has since been erased with its account (D485): the bays it was
    // stamped with are the report's and stay, like its pin and photos (the founder, 2026-12-21).
    // A redraw can't re-read a track that is gone, so it keeps them, less any bay no longer here.
    const kept = report.subAreaIds ?? (report.subAreaId !== undefined ? [report.subAreaId] : []);
    members = kept
      .map((id) => byId.get(id))
      .filter((bay): bay is Doc<'waterBodySubAreas'> => bay !== undefined);
  } else if (report.pointPlaced === true) {
    // A pin names the bay it's in. A pinless report's point is its lake's default, which says
    // nothing about where on the lake they skated, so it names none (2026-12-17).
    // Its shore counts as in it: a put-in is on the line the bay was cut along (D508), where
    // containment is a coin flip.
    const match =
      smallestContainingSubArea(report.point, candidates) ??
      subAreaForPutIn(report.point, candidates);
    if (match) members = [match];
  }
  if (members.length === 0) return none;
  const ids = subAreaMembershipFields(members.map((bay) => bay._id));
  return {
    subAreaId: ids.subAreaId,
    subAreaName: members[0]?.name,
    subAreaIds: ids.subAreaIds,
    subAreaNames: ids.subAreaIds === undefined ? undefined : members.map((bay) => bay.name),
  };
}

/**
 * Re-index every sub-area on a body against the parent's **current** listing (Decision 11).
 *
 * Called from every water-body mutation that can change `isListed` — `approve`, `remove`, `restore`,
 * `reject`, `merge`, `importCanonical`. Bounded by `by_parent`, and a no-op for the overwhelming
 * majority of bodies, which have no sub-areas at all.
 */
export async function syncCellsForParent(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  parent: Parameters<typeof isActive>[0] & TaskLake,
): Promise<void> {
  for (const subArea of await subAreasForBody(ctx, waterBodyId)) {
    await syncSubAreaCells(ctx, subArea._id, {
      bbox: subArea.bbox,
      minVisibleZoom: subArea.minVisibleZoom,
      listed: subAreaListed(subArea, parent),
    });
    // A lake removed, restored or merged away ends or revives its bays' re-fits (B01-7c, GR18):
    // each bay under review syncs against the lake's standing. A bay asking nothing has no open task
    // (the repair's lap is the net), so it costs no read here.
    if (refitOutcomeOf(subArea) !== null) {
      await syncSubAreaTask(ctx, subArea._id, { subArea, lake: parent });
    }
  }
}

/**
 * **The most chord bays one load line may re-derive against its lake's moved shore** (B01-7c). A chord
 * bay re-derived from its mouth (D215) is a handful of clips of the bay against the lake narrowed to
 * its window — about 15 ms a bay on a local backend (a 48-bay lake re-fitted in ~750 ms of a
 * mutation's 1 s; 64 at ~1.06 s; 80 timed out). Past this many a campaign's line for the lake is
 * refused before any write, with a sentence, and the lake keeps its old shore and its bays fit it —
 * never a timeout that fails the whole batch. Re-deriving more in steps (a paged job per lake) isn't
 * built. 16 is an interim: the local measurement (517 ms for one 32-bay lake's line alone) doesn't
 * hold for a cloud batch, whose second the lake's line shares with up to 149 other lines, so a real
 * ~2× margin stands until a 150-line batch holding one 16-bay and one 32-bay lake is measured on dev
 * (Co26). Dev has one chord bay in all.
 */
export const CHORD_REDERIVES_PER_LOAD_LINE = 16;

/**
 * How many of a lake's bays a re-clip against `parent` (its new outline and box) would re-derive from
 * their mouths: every live chord bay but one kept as drawn against this very shore (GR21) —
 * `reclipSubAreasToParent`'s own skip, asked of the bays it would read.
 */
export function chordRederivationsOf(
  bays: readonly Doc<'waterBodySubAreas'>[],
  parent: Doc<'waterBodies'>,
): number {
  let stamp: string | undefined;
  let n = 0;
  for (const bay of bays) {
    if (bay.removedAt !== undefined || bay.mouth === undefined) continue;
    if (bay.refitSettled !== undefined) {
      stamp ??= outlineStamp(parent);
      if (bay.refitSettled.parentStamp === stamp) continue;
    }
    n++;
  }
  return n;
}

/** Why a load line whose lake has too many chord bays to re-fit in one go was left as it was. */
export function chordLoadRefusal(lake: string, bays: number): string {
  return `${lake} has ${bays} chord-drawn bays to re-fit to its new shore, more than the ${CHORD_REDERIVES_PER_LOAD_LINE} one load can take, so its outline was left as it was. Re-fitting that many in steps isn't built yet.`;
}

/**
 * Re-clip a body's sub-areas against a **new parent outline**, then re-index them.
 *
 * Called when the parent's *geometry* changes under them — a canonical re-import that refines a
 * shoreline (`importCanonical`), or a merge that hands the bays to a different polygon. Decision 10
 * says a stored sub-area is inside its parent *by construction*, and that has to survive the parent
 * changing shape, or the invariant degrades into "was true when it was drawn."
 *
 * **A bay that no longer fits is delisted, never dropped and never thrown.** These callers are batch
 * paths: an ETL chunk covering thousands of bodies must not abort because one hand-drawn bay stopped
 * fitting a refined outline, and a hard delete would destroy work the operator can otherwise fix with
 * one redraw. It's logged, so the curation pass can find it (D5 — never silent).
 *
 * **A chord bay kept as drawn holds until its lake's shore moves again** (B01-7c, GR21): while the
 * lake's `outlineStamp` equals the one the bay was settled on (`refitSettled.parentStamp`), it isn't
 * re-derived — a merge into an unchanged lake asks nothing again.
 *
 * Returns what changed, so the caller's audit row can say so.
 */
export async function reclipSubAreasToParent(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  /** The lake as it now stands — its new outline **and box** (the stamp a settle is held to reads both). */
  parent: Doc<'waterBodies'>,
  /** The human whose action triggered this, when there was one (a merge). Absent for the ETL. */
  actorId?: Id<'profiles'>,
  /**
   * What moved the shore, for the re-fits' side rows (GR20): a campaign's import (its id, and the
   * outline it replaced, so the old shore near each bay is kept) or a merge. A campaign by default.
   */
  cause: RederivationCause = { kind: 'campaign' },
  /** The lake's bays, when the caller has just read them (the import's chord-load check). */
  bays?: Doc<'waterBodySubAreas'>[],
): Promise<{ reclipped: number; delisted: number; landmarksRetired: number }> {
  const parentPolygon = parent.polygon as unknown as Polygon | MultiPolygon;
  // `isActive`, not `isListed`: the bay's cells follow the lake's standing (see `subAreaListed`).
  const parentListed = isActive(parent);
  let reclipped = 0;
  let delisted = 0;
  // A chord bay re-derived against a moved shore can *grow* (the mouth re-snaps outward), and may
  // then name a landmark it was too far from — retired once for the parent, after the loop.
  const regrown: BayNaming[] = [];
  // The lake's stamp, computed once and only when a bay was kept as drawn (GR21).
  let stamp: string | undefined;

  for (const subArea of bays ?? (await subAreasForBody(ctx, waterBodyId))) {
    // An already-delisted bay is left as it is: re-clipping it would silently resurrect geometry the
    // operator retired, and it has no cell rows to be wrong in the meantime. (`restore` re-clips
    // before bringing one back, which is what keeps this skip from being a hole in Decision 10.)
    if (subArea.removedAt !== undefined) continue;
    // Kept as drawn against this very shore (GR21): the outline a moderator kept still fits it, and
    // re-deriving would only ask the same question again.
    if (subArea.mouth !== undefined && subArea.refitSettled !== undefined) {
      stamp ??= outlineStamp(parent);
      if (subArea.refitSettled.parentStamp === stamp) {
        await syncSubAreaCells(ctx, subArea._id, {
          bbox: subArea.bbox,
          minVisibleZoom: subArea.minVisibleZoom,
          listed: parentListed,
        });
        continue;
      }
    }
    // A chord bay is re-derived from its mouth (D201): the points re-snap to the moved shoreline
    // and the outline follows the new vertices, which is the whole point of storing the fact
    // rather than only the shape. It keeps the same water, and a re-fit that changes the bay a lot
    // waits for a moderator (D215, `rederiveChordSubArea` / `chordRederivationPlan`): the old outline
    // is kept while it fits, or — when it no longer fits and the re-fit holds the bay's surviving
    // water — the re-fit is applied, under review either way. A mouth that no longer derives (a point
    // now nearest an island, say) falls through to the plain re-clip, kept for the editor to fix.
    // The plain re-clip of the stored outline — computed at most once per bay, here or below.
    let oldClip: ReturnType<typeof clipSubAreaToParent> | undefined;
    if (subArea.mouth !== undefined) {
      const previous = subArea.polygon as unknown as Polygon | MultiPolygon;
      const chord = rederiveChordSubArea(parentPolygon, subArea.mouth, previous);
      // The old outline is only weighed when the re-fit is not simply taken.
      if (!chord.ok || chord.jumped) oldClip = clipSubAreaToParent(previous, parentPolygon);
      const plan = chordRederivationPlan(chord, oldClip?.ok ?? true);
      const notes = await noteRederivation(ctx, subArea, chord, plan, cause, parent);
      if (notes) console.warn(`subAreas: "${subArea.name}" (${subArea._id}) — ${notes} (D215)`);
      if (plan.use === 'chord' && chord.ok) {
        // By overlap, not by coordinates: the clipper may start the ring at a different vertex
        // when the parent's other shores change, and that is the same shape, not a moved one.
        // The overlap is a turf intersect of two near-coincident outlines — the case the clipper
        // can choke on — and this runs inside an ETL chunk that must not abort for one bay, so a
        // throw reads as "changed" and the bay is simply re-derived.
        const unchanged = (() => {
          try {
            return polygonIoU(previous, chord.polygon) > 1 - 1e-6;
          } catch {
            return false;
          }
        })();
        if (!unchanged) {
          await rederiveSubArea(ctx, subArea, {
            polygon: chord.polygon,
            listed: parentListed,
            clearDelistReason: false,
          });
          regrown.push({
            _id: subArea._id,
            polygon: chord.polygon,
            names: [subArea.name, ...(subArea.aliases ?? [])],
          });
          reclipped++;
          continue;
        }
        await syncSubAreaCells(ctx, subArea._id, {
          bbox: subArea.bbox,
          minVisibleZoom: subArea.minVisibleZoom,
          listed: parentListed,
        });
        continue;
      }
    }
    const result =
      oldClip ??
      clipSubAreaToParent(subArea.polygon as unknown as Polygon | MultiPolygon, parentPolygon);
    if (!result.ok) {
      const why = `No longer fits ${parent.name} after its outline changed (${result.reason}). Redraw it.`;
      console.warn(`subAreas: "${subArea.name}" (${subArea._id}) — ${why} (A02/D60)`);
      await systemDelist(ctx, subArea, why, actorId);
      delisted++;
      continue;
    }
    if (result.clipped) {
      await rederiveSubArea(ctx, subArea, {
        polygon: result.polygon,
        listed: parentListed,
        clearDelistReason: false,
      });
      reclipped++;
      continue;
    }
    await syncSubAreaCells(ctx, subArea._id, {
      bbox: subArea.bbox,
      minVisibleZoom: subArea.minVisibleZoom,
      listed: parentListed,
    });
  }
  const landmarksRetired =
    regrown.length > 0 ? await retireNamedAsBays(ctx, actorId, waterBodyId, regrown) : 0;
  // A bay delisted leaves the body's short list of names — rebuilt once for the parent, unless the
  // retirement just did (`retireNamedAsBays` rebuilds when it retires one).
  if (delisted > 0 && landmarksRetired === 0) await refreshBodyNames(ctx, waterBodyId);
  // The re-stamp is the caller's: `importCanonical` and `merge` both schedule one when this reports
  // movement, and the ETL gates it so an unchanged batch schedules nothing.
  return { reclipped, delisted, landmarksRetired };
}

/**
 * Everything a sub-area stores that follows from its clipped outline (A09): the geometry-derived
 * fields the row has always carried, the D49 prominence pair, and the bay's own fetch profile.
 *
 * **One function, every writer.** `create`, `redraw`, `restore`, the re-clip, the seed and the A07a
 * bay import all used to recompute the same five fields inline, and the A09 fields (fetch, depth
 * invalidation) would have made it seven copies to keep in step. Two places that recompute a bay's
 * derived state is how a bay ends up with last week's depth under this week's outline — the class
 * of drift `extract.ts` was created to end.
 */
function deriveSubAreaFields(polygon: Polygon | MultiPolygon, curatedBoost: number | undefined) {
  const area = surfaceAreaSqM(polygon);
  const point = representativePoint(polygon);
  const scores = scoreFields({
    surfaceAreaSqM: area,
    ...(curatedBoost !== undefined ? { curatedBoost } : {}),
  });
  // Pure and O(vertices × 16) — fine for an 1,100-vertex Champlain bay inside one mutation. `null`
  // on a degenerate outline the ray-cast cannot find an interior for; then the field is absent.
  const fetch = fetchProfileMeters(polygon);
  return {
    polygon,
    bbox: polygonBBox(polygon),
    centroid: point,
    representativePoint: point,
    surfaceAreaSqM: area,
    ...scores,
    fetchProfileM: fetch ?? undefined,
  };
}

/** Our own opaque, sortable identity for a bay — the `waterBodyKey` treatment (D93), minted once. */
function mintSubAreaKey(): string {
  return `sa_${crypto.randomUUID()}`;
}

/**
 * Insert a sub-area from an already-clipped outline: the derived fields, a freshly minted
 * `subAreaKey`, and its cell rows. The three insert paths (`create`, `importSeed`,
 * `importBaySubAreas`) differ only in where the outline came from and what the audit row says, so
 * the row itself is written in exactly one place. The caller schedules the re-stamp, because the
 * seed batches one per parent.
 */
async function insertSubArea(
  ctx: MutationCtx,
  input: {
    waterBodyId: Id<'waterBodies'>;
    name: string;
    aliases: string[];
    polygon: Polygon | MultiPolygon;
    /** Present when the outline was derived by the chord tool (D201). */
    mouth?: SubAreaMouth;
    curatedBoost?: number;
    createdByUserId: Id<'profiles'>;
    /**
     * A batch loader inserting many bays collects them here, by parent, and retires their landmarks
     * once per parent after the loop (`retireCollected`) rather than re-reading the labels per bay.
     */
    retireInto?: Map<Id<'waterBodies'>, BayNaming[]>;
    now: number;
  },
): Promise<Id<'waterBodySubAreas'>> {
  const derived = deriveSubAreaFields(input.polygon, input.curatedBoost);
  const subAreaId = await ctx.db.insert('waterBodySubAreas', {
    waterBodyId: input.waterBodyId,
    name: input.name,
    ...(input.aliases.length > 0 ? { aliases: input.aliases } : {}),
    ...(input.mouth !== undefined ? { mouth: input.mouth } : {}),
    searchText: subAreaSearchText(input.name, input.aliases),
    subAreaKey: mintSubAreaKey(),
    polygon: derived.polygon,
    bbox: derived.bbox,
    centroid: derived.centroid,
    representativePoint: derived.representativePoint,
    surfaceAreaSqM: derived.surfaceAreaSqM,
    displayScore: derived.displayScore,
    minVisibleZoom: derived.minVisibleZoom,
    ...(derived.fetchProfileM !== undefined ? { fetchProfileM: derived.fetchProfileM } : {}),
    ...(input.curatedBoost !== undefined ? { curatedBoost: input.curatedBoost } : {}),
    createdByUserId: input.createdByUserId,
    createdAt: input.now,
    updatedAt: input.now,
  });
  await syncSubAreaCells(ctx, subAreaId, {
    bbox: derived.bbox,
    minVisibleZoom: derived.minVisibleZoom,
    listed: true, // every insert path has just proved the parent is listed
  });
  // Every way a bay is born — chord, freehand, paste, seed, import — retires the landmark that
  // named the same water (D202), here in the one insert rather than in each caller (or, for a batch,
  // once per parent after it).
  const naming = {
    _id: subAreaId,
    polygon: derived.polygon,
    names: [input.name, ...input.aliases],
  };
  if (input.retireInto) {
    const list = input.retireInto.get(input.waterBodyId) ?? [];
    list.push(naming);
    input.retireInto.set(input.waterBodyId, list);
  } else {
    // The bay's names join the body's short list (`lib/bodyNames`) — a batch's, once per parent —
    // rebuilt by the retirement when it retires a landmark, else here.
    if ((await retireNamedAsBay(ctx, input.createdByUserId, input.waterBodyId, naming)) === 0) {
      await refreshBodyNames(ctx, input.waterBodyId);
    }
  }
  return subAreaId;
}

/**
 * Retire, once per parent, the landmarks a batch of inserted bays name (`insertSubArea.retireInto`),
 * and rebuild each parent's short list of names once.
 */
async function retireCollected(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  named: ReadonlyMap<Id<'waterBodies'>, BayNaming[]>,
): Promise<void> {
  for (const [waterBodyId, bays] of named) {
    if ((await retireNamedAsBays(ctx, actorId, waterBodyId, bays)) === 0) {
      await refreshBodyNames(ctx, waterBodyId);
    }
  }
}

/**
 * A live bay's new outline retires the landmarks it now names (D202) — a moderator's redraw or chord
 * edit. (The parent re-clip does the same for the chord bays it re-derives, once per parent; a plain
 * re-clip only shrinks a bay to its lake and cannot bring a landmark newly within reach.)
 */
async function retireLandmarksForRedraw(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  subArea: Doc<'waterBodySubAreas'>,
  polygon: Polygon | MultiPolygon,
): Promise<void> {
  if (subArea.removedAt !== undefined) return;
  await retireNamedAsBay(ctx, actorId, subArea.waterBodyId, {
    _id: subArea._id,
    polygon,
    names: [subArea.name, ...(subArea.aliases ?? [])],
  });
}

/**
 * **What moved a lake's shore under its bays** (B01-7c, GR20), for the side row each re-derivation
 * that asks writes: a campaign's import (its id, and the outline it replaced — the old shore near the
 * bay is kept from it), a merge into the lake, or a bay's own restore after its lake moved.
 */
export type RederivationCause =
  | { kind: 'campaign'; campaignId?: string; shoreBefore?: Polygon | MultiPolygon }
  | { kind: 'merge' }
  | { kind: 'restore' };

/** The sentence a note opens with, by what moved the shore. */
function causeWhen(cause: RederivationCause): string {
  return cause.kind === 'restore'
    ? 'The shoreline moved while this bay was delisted'
    : 'The shoreline moved';
}

/**
 * Write what a re-derivation says about the mouth (D215), and only what changed — a re-import over
 * an unchanged lake must not rewrite every chord bay. A mouth that derives takes the side the re-fit
 * found (the ends stay as drawn; every derivation re-snaps them) and loses a stale note, since it
 * fits again; a refusal leaves the mouth as it was and says why. A review is added, never removed:
 * only a moderator's own mouth save answers it (`rederiveSubArea`). Returns the note written, if any.
 *
 * **A derivation that asks records what it didn't keep** (B01-7c, GR20): a new review or stale note
 * replaces the bay's side row (`subAreaRefits`) with the outline not kept (a kept review's re-fit, a
 * re-fitted bay's drawing; none for a stale mouth), the drawn side a kept review moved, the cause and
 * when, the area ratio and overlap of the two outlines, how far the mouth's farther end moved, and —
 * for a campaign that handed its old outline — the old shore near the bay. Every figure is in hand
 * here, so no read ever clips a polygon. A settle that kept the drawing is lifted (`refitSettled`):
 * the shore it held against has moved. Then the bay's task is synced (GR18).
 */
async function noteRederivation(
  ctx: MutationCtx,
  subArea: Doc<'waterBodySubAreas'>,
  chord: RederivedChord,
  plan: ChordRederivationPlan,
  cause: RederivationCause,
  parent: TaskLake,
): Promise<string | undefined> {
  if (!subArea.mouth) return undefined;
  const when = causeWhen(cause);
  // The side moves only to water the plan stands behind — the re-fit applied, or the re-fit a kept
  // outline is asking a moderator about. Never to a refusal's, or to other water (`moved_elsewhere`).
  const followsRefit = chord.ok && (plan.use === 'chord' || plan.review === 'kept');
  const mouth = followsRefit ? { ...subArea.mouth, side: chord.mouth.side } : subArea.mouth;
  const mouthStale = 'stale' in plan && plan.stale ? staleMouthNote(plan.stale, when) : undefined;
  // A new review replaces the old. A re-fit applied over an outline an earlier review said was kept
  // turns that review into a re-fit's — still unanswered, but no longer saying the outline was kept.
  const refittedLater =
    plan.use === 'chord' && !plan.review && subArea.mouthReview?.outcome === 'kept';
  const mouthReview = plan.review
    ? { outcome: plan.review, note: jumpNote(plan.review, when) }
    : refittedLater
      ? { outcome: 'refitted' as const, note: jumpNote('refitted_later', when) }
      : subArea.mouthReview;
  const unchanged =
    subArea.mouth.side.lat === mouth.side.lat &&
    subArea.mouth.side.lng === mouth.side.lng &&
    subArea.mouthStale === mouthStale &&
    subArea.mouthReview?.outcome === mouthReview?.outcome &&
    subArea.mouthReview?.note === mouthReview?.note &&
    subArea.refitSettled === undefined;
  // What this derivation asks, if anything: a stale mouth, a new review, or a kept outline re-fitted.
  const asks: 'kept' | 'refitted' | 'stale' | null = mouthStale
    ? 'stale'
    : plan.review
      ? plan.review
      : refittedLater
        ? 'refitted'
        : null;
  if (unchanged) {
    // The bay says what it said, but a review asked again carries this derivation's re-fit, never the
    // last one's: a shore can move the outline without moving the side or the words (an island in the
    // re-fit's water). Its side row is rewritten when what it records differs, and only then.
    if (asks === null || !(await writeRefitRow(ctx, subArea, chord, asks, cause, true))) {
      return undefined;
    }
    await syncSubAreaTask(ctx, subArea._id, { subArea, lake: parent });
    return undefined;
  }
  await ctx.db.patch(subArea._id, {
    mouth,
    mouthStale,
    mouthReview,
    ...(subArea.refitSettled !== undefined ? { refitSettled: undefined } : {}),
  });
  if (asks !== null) await writeRefitRow(ctx, subArea, chord, asks, cause);
  await syncSubAreaTask(ctx, subArea._id, {
    subArea: { ...subArea, mouthStale, mouthReview },
    lake: parent,
  });
  return mouthStale ?? mouthReview?.note;
}

/**
 * **The bay's side row, replaced** (GR20): one row a bay, the newest review's — what the derivation
 * didn't keep and the figures a moderator weighs. A figure the derivation couldn't measure is left
 * out, never guessed. `onlyIfDiffers`: a review asked again as it stood keeps its row (and its
 * answer, if any) unless what it records — the outline not kept, the figures, the cause — moved.
 * Returns whether it wrote.
 */
async function writeRefitRow(
  ctx: MutationCtx,
  subArea: Doc<'waterBodySubAreas'>,
  chord: RederivedChord,
  outcome: 'kept' | 'refitted' | 'stale',
  cause: RederivationCause,
  onlyIfDiffers = false,
): Promise<boolean> {
  const drawn = subArea.polygon as unknown as Polygon | MultiPolygon;
  const refit = chord.ok ? chord.polygon : null;
  const figures =
    refit !== null && outcome !== 'stale'
      ? refitFiguresOf(drawn, refit)
      : { areaRatio: null, overlap: null };
  const moved =
    chord.ok && subArea.mouth !== undefined && outcome !== 'stale'
      ? mouthMovedOf(subArea.mouth, chord.mouth)
      : null;
  const shore =
    cause.kind === 'campaign' && cause.shoreBefore !== undefined
      ? shoreNear(cause.shoreBefore, subArea.bbox)
      : null;
  const notKept = outcome === 'kept' ? refit : outcome === 'refitted' ? drawn : null;
  const existing = await ctx.db
    .query('subAreaRefits')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subArea._id))
    .take(8);
  const [keep, ...extra] = existing;
  // The drawing's own side. A kept review still asking moved the mouth's side to its re-fit when it
  // was raised, so a second kept review in a row reads the first re-fit's side off the bay: the side
  // the unanswered row recorded is the drawing's, and carries over.
  const carriedSide =
    subArea.mouthReview?.outcome === 'kept' &&
    keep !== undefined &&
    keep.settledAt === undefined &&
    keep.outcome === 'kept' &&
    keep.waterBodyId === subArea.waterBodyId
      ? keep.drawnSide
      : undefined;
  const drawnSide = carriedSide ?? subArea.mouth?.side;
  const row = {
    subAreaId: subArea._id,
    waterBodyId: subArea.waterBodyId,
    outcome,
    ...(notKept !== null ? { notKept: notKept as never } : {}),
    ...(outcome === 'kept' && drawnSide !== undefined ? { drawnSide } : {}),
    cause: cause.kind,
    ...(cause.kind === 'campaign' && cause.campaignId !== undefined
      ? { campaignId: cause.campaignId }
      : {}),
    at: Date.now(),
    ...(figures.areaRatio !== null ? { areaRatio: figures.areaRatio } : {}),
    ...(figures.overlap !== null ? { overlap: figures.overlap } : {}),
    ...(moved !== null ? { mouthMoved: moved } : {}),
    ...(shore !== null ? { shoreBefore: shore as never } : {}),
    // The re-snapped ends, so a row's thumbnail draws the re-fit's chord without reading the lake.
    ...(chord.ok && outcome !== 'stale'
      ? { refitMouth: { a: chord.mouth.a, b: chord.mouth.b } }
      : {}),
  };
  if (onlyIfDiffers && keep !== undefined && extra.length === 0 && sameRefitRecord(keep, row)) {
    return false;
  }
  // A merge never moves the survivor's outline: a review asked again as it stood, by a merge, of a bay
  // whose row already stands on that lake was asked against this very shore. Its record stays — the
  // campaign and the old shore it names with it — so an unmerge has nothing of the merge's to undo. (A
  // merge's own row is compared as any other: one left by an unmerge recorded before the put-back
  // existed must not be kept by this.)
  if (
    onlyIfDiffers &&
    cause.kind === 'merge' &&
    keep !== undefined &&
    extra.length === 0 &&
    keep.cause !== 'merge' &&
    keep.settledAt === undefined &&
    keep.outcome === outcome &&
    keep.waterBodyId === subArea.waterBodyId
  ) {
    return false;
  }
  if (keep === undefined) await ctx.db.insert('subAreaRefits', row);
  else await ctx.db.replace(keep._id, row);
  for (const twin of extra) await ctx.db.delete(twin._id);
  return true;
}

/**
 * **The fields that define a side row's record** (GR20): every field but its time (`at`) and its
 * answer (`settledAt`). The type below fails to compile when the table gains a field this list leaves
 * out, so a new figure can't be missed by the comparison.
 */
const REFIT_RECORD_FIELDS = [
  'subAreaId',
  'waterBodyId',
  'outcome',
  'notKept',
  'drawnSide',
  'cause',
  'campaignId',
  'areaRatio',
  'overlap',
  'mouthMoved',
  'shoreBefore',
  'refitMouth',
] as const satisfies readonly (keyof Doc<'subAreaRefits'>)[];
type UnlistedRefitField = Exclude<
  keyof Doc<'subAreaRefits'>,
  '_id' | '_creationTime' | 'at' | 'settledAt' | (typeof REFIT_RECORD_FIELDS)[number]
>;
const _everyRefitFieldListed: [UnlistedRefitField] extends [never] ? true : never = true;

/**
 * Whether a stored side row records what `next` would, its time and its answer aside: each defining
 * field compared whole, at every depth (an outline, the old shore, the mouth's move), key order aside.
 */
function sameRefitRecord(stored: Doc<'subAreaRefits'>, next: Record<string, unknown>): boolean {
  const kept = stored as unknown as Record<string, unknown>;
  return REFIT_RECORD_FIELDS.every((field) => sameJson(kept[field], next[field]));
}

/** The bay's side row (GR20: one a bay), or `null` while it has none. */
export function refitRowOf(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<Doc<'subAreaRefits'> | null> {
  return ctx.db
    .query('subAreaRefits')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subAreaId))
    .first();
}

/**
 * **The bay's side row as it stood before a merge** (the unmerge's, with the bay it puts back): the
 * row the merge's re-derivation replaced, whole — its answer too — or, with `null`, none (the merge
 * wrote the bay its first). The row always follows the review the bay carries: the unmerge puts the
 * bay's review back, so the row the merge wrote for its own question goes with it, and can never
 * stand later for a review of the same outcome (B01-7 Corpus, the side row through an unmerge).
 */
export async function putBackRefitRow(
  ctx: MutationCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  before: Omit<Doc<'subAreaRefits'>, '_id' | '_creationTime'> | null,
  /** Whether the row as it stands now may be replaced (`null`: there is none); omitted, always. */
  replaceable?: (now: Doc<'subAreaRefits'> | null) => boolean,
): Promise<boolean> {
  const [keep, ...extra] = await ctx.db
    .query('subAreaRefits')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subAreaId))
    .take(2);
  if (replaceable !== undefined && !replaceable(keep ?? null)) return false;
  if (before === null) {
    if (keep !== undefined) await ctx.db.delete(keep._id);
  } else if (keep === undefined) {
    await ctx.db.insert('subAreaRefits', before);
  } else {
    await ctx.db.replace(keep._id, before);
  }
  for (const twin of extra) await ctx.db.delete(twin._id);
  return true;
}

/**
 * The bay's side row answered (`settledAt`) — a settle or a mouth save answered its review — or, with
 * `null`, asking again: the undo of that answer puts the review back (GR20, GR24).
 */
export async function markRefitRowSettled(
  ctx: MutationCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  settledAt: number | null,
): Promise<void> {
  const row = await ctx.db
    .query('subAreaRefits')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subAreaId))
    .first();
  if (row === null) return;
  if (settledAt === null ? row.settledAt === undefined : row.settledAt !== undefined) return;
  await ctx.db.patch(row._id, { settledAt: settledAt ?? undefined });
}

/** What is wrong with a mouth that cannot stand for its bay any more (D201 / D215), as a phrase. */
function mouthTrouble(reason: ChordRejection | 'moved_elsewhere'): string {
  if (reason === 'moved_elsewhere') return 'its mouth now encloses mostly other water';
  if (reason === 'clip_failed')
    return 'its mouth could not be re-fitted (the outline clipper failed)';
  return `this bay's mouth no longer fits it (${reason})`;
}

/** The note a bay carries when a moved shore leaves its mouth unable to stand for the bay. */
function staleMouthNote(reason: ChordRejection | 'moved_elsewhere', when: string): string {
  return `${when}, and ${mouthTrouble(reason)}. Edit the mouth.`;
}

/**
 * The review a jump asks for (D215): the re-fit would change the bay a lot — its size by half again
 * or by a third, or where it sits — so the old outline was kept; or the old outline no longer fit the
 * lake, so the re-fit, standing for the bay's surviving water, was applied; or a later move re-fitted
 * a bay whose outline an earlier review had kept.
 */
function jumpNote(outcome: 'kept' | 'refitted' | 'refitted_later', when: string): string {
  if (outcome === 'kept') {
    return `${when}, and re-fitting this bay's mouth would change it a lot (its size by half again or by a third, or where it sits), so its outline was kept. Check the mouth.`;
  }
  if (outcome === 'refitted') {
    return `${when}, and this bay's old outline no longer fit the lake, so its mouth was re-fitted — which changed it a lot. Check the mouth.`;
  }
  return `${when} again, and this bay — its outline kept at an earlier move — has been re-fitted to its mouth. Check the mouth.`;
}

/**
 * Apply a (possibly new) clipped outline to an existing sub-area — **the re-derivation** (A09).
 *
 * Owns, in order: the derived fields, the depth invalidation, the cell rows. The `subAreaKey` is
 * deliberately *not* here: it is minted once at insert and survives every redraw, which is the
 * whole point of having one. The re-stamp is the caller's, because the re-clip schedules one per
 * parent rather than one per bay.
 *
 * **Depth is the one derived value this cannot recompute, so it clears it.** The soundings live in
 * the bathymetry archive on disk, not in Convex; when the outline changes the stored max depth
 * describes a shape that no longer exists, and the honest states are "re-derived" or "absent" —
 * never last week's number under this week's outline (D3). `geometryUpdatedAt` is what tells the
 * admin card the re-run is owed; `depthDerivedAt` is kept so the card can date what it is replacing.
 * A write whose outline is *unchanged* (a restore of a bay the parent never moved under) keeps its
 * depth, because nothing about it stopped being true.
 *
 * **A mouth written or cleared answers the bay's re-fit** (B01-7c): the review and stale note go, a
 * settle that kept the drawing goes with them (its writer stamps a fresh one after), and the side row
 * is marked answered (`settledAt`) — kept, so the answer's undo can put the review back. The bay's
 * task is the caller's to decide (`redrawn`, or the settle's own end) before any sync would leave it.
 */
export async function rederiveSubArea(
  ctx: MutationCtx,
  subArea: Doc<'waterBodySubAreas'>,
  next: {
    polygon: Polygon | MultiPolygon;
    listed: boolean;
    /** A redraw is the fix for an auto-delist, so it clears the note asking for one; the re-clip is not. */
    clearDelistReason: boolean;
    /**
     * The mouth this outline was derived from (D201): set it, or `null` to clear it — a free-draw
     * redraw replaces a polygon the mouth no longer describes. Omitted, the stored mouth stays.
     */
    mouth?: SubAreaMouth | null;
  },
): Promise<{ geometryChanged: boolean }> {
  const now = Date.now();
  const derived = deriveSubAreaFields(next.polygon, subArea.curatedBoost);
  const geometryChanged = !sameOutline(subArea.polygon, next.polygon);
  const answers = next.mouth !== undefined && refitOutcomeOf(subArea) !== null;
  await ctx.db.patch(subArea._id, {
    // A mouth written (or cleared) by a moderator is the fix the stale note asked for.
    ...(next.mouth === undefined
      ? {}
      : {
          mouth: next.mouth ?? undefined,
          mouthStale: undefined,
          mouthReview: undefined,
          refitSettled: undefined,
        }),
    polygon: derived.polygon,
    bbox: derived.bbox,
    centroid: derived.centroid,
    representativePoint: derived.representativePoint,
    surfaceAreaSqM: derived.surfaceAreaSqM,
    displayScore: derived.displayScore,
    minVisibleZoom: derived.minVisibleZoom,
    fetchProfileM: derived.fetchProfileM,
    ...(geometryChanged
      ? {
          maxDepthM: undefined,
          maxDepthSource: undefined,
          depthUnderstatesMax: undefined,
          geometryUpdatedAt: now,
        }
      : {}),
    ...(next.clearDelistReason ? { systemDelistReason: undefined } : {}),
    updatedAt: now,
  });
  await syncSubAreaCells(ctx, subArea._id, {
    bbox: derived.bbox,
    minVisibleZoom: derived.minVisibleZoom,
    listed: next.listed,
  });
  if (answers) {
    await markRefitRowSettled(ctx, subArea._id, now);
    // The question is answered: the bay's sync leaves its task, which the answer's own write then
    // decides (`decideTask` takes a task this transaction left) — never a machine's leaving on record.
    await syncSubAreaTask(ctx, subArea._id, {
      subArea: { ...subArea, mouthReview: undefined, mouthStale: undefined },
    });
  }
  return { geometryChanged };
}

/**
 * Did the outline actually move? Compared on the coordinates, not on object identity: a restore
 * re-clips the stored polygon against the parent and gets the same shape back whenever the parent
 * did not move, and treating that as a change would clear a depth for nothing.
 */
function sameOutline(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Delist a sub-area the *system* retired — a bay that no longer fits its parent, or one whose name
 * the merge survivor already uses.
 *
 * Two things beyond flipping `removedAt`, both about the operator ever finding out. The reason lands
 * **on the row**, so `listForBody` carries it into the editor where the redraw happens rather than
 * into a server log nobody reads; and when a human's action triggered it (a merge is somebody's
 * click), the audit row names them, because Decision 2 says every write to this table lands one.
 * The ETL path genuinely has no actor, which is exactly what the on-row reason is for.
 */
async function systemDelist(
  ctx: MutationCtx,
  subArea: Doc<'waterBodySubAreas'>,
  reason: string,
  actorId?: Id<'profiles'>,
): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(subArea._id, {
    removedAt: now,
    ...(actorId ? { removedByUserId: actorId } : {}),
    systemDelistReason: reason,
    updatedAt: now,
  });
  // The body's short list of names is rebuilt by the callers, once a parent after their loops
  // (`reclipSubAreasToParent`, `repointSubAreasOnMerge`) — never once a bay.
  await syncSubAreaCells(ctx, subArea._id, {
    bbox: subArea.bbox,
    minVisibleZoom: subArea.minVisibleZoom,
    listed: false,
  });
  // A delisted bay asks nothing: its re-fit leaves `removed` (B01-7c, GR18).
  await syncSubAreaTask(ctx, subArea._id, { subArea: { ...subArea, removedAt: now } });
  if (actorId) {
    await audit(
      ctx,
      actorId,
      'remove',
      subArea._id,
      composed`Auto-delisted "${subArea.name}": ${reason}`,
      {
        waterBodyId: subArea.waterBodyId,
        automatic: true,
      },
    );
  }
}

/**
 * **Which of a loser's bays a merge delists for a name clash** — each listed loser bay whose names meet
 * a listed survivor bay's, or an earlier moved bay's that cleared (`namesMeet`, the same-bay rule
 * `assertNameFree` uses, so a merge and a create cannot disagree about whether "Mallett's Bay" and
 * "Malletts Bay" are one bay). Keyed by the loser bay's id, to the name it clashes with. Pure: the
 * merge (`repointSubAreasOnMerge`) and the Shape tab's preview ask it of the same two reads.
 */
export function bayClashes(
  survivorBays: readonly Doc<'waterBodySubAreas'>[],
  loserBays: readonly Doc<'waterBodySubAreas'>[],
): Map<Id<'waterBodySubAreas'>, string> {
  const taken = survivorBays.filter((b) => b.removedAt === undefined).map(bayNames);
  const clashes = new Map<Id<'waterBodySubAreas'>, string>();
  for (const bay of loserBays) {
    if (bay.removedAt !== undefined) continue;
    const names = bayNames(bay);
    const clash = taken.find((other) => namesMeet(names, other));
    if (clash) clashes.set(bay._id, clash[0] as string);
    else taken.push(names);
  }
  return clashes;
}

/**
 * Move a merge loser's sub-areas onto the survivor (Decision 11).
 *
 * A dedup loser is by definition the *same water* as the survivor, and `merge` already repoints every
 * other body-keyed child — reports, hazards, bounties, features, put-ins, favorites. Leaving the bays
 * behind would strand hand-drawn curation on a tombstone and, worse, leave rows whose parent is
 * permanently unlisted: reachable by neither the map nor the editor, but still named on every report
 * the merge just moved.
 *
 * Geometry is re-clipped against the survivor because the two outlines are *near*-identical, not
 * identical — that's what made them a duplicate pair rather than one row. A bay that doesn't survive
 * the survivor's outline is delisted with a log, per `reclipSubAreasToParent`.
 *
 * A name collision with a sub-area the survivor already has is resolved by delisting the loser's
 * copy: two identically-named overlapping bays would then compete for the stamp under Decision 9's
 * area rule, which resolves deterministically and therefore *silently* wrongly.
 */
export async function repointSubAreasOnMerge(
  ctx: MutationCtx,
  loserId: Id<'waterBodies'>,
  survivor: Doc<'waterBodies'>,
  /** The moderator who ran the merge — a merge is somebody's click, so the audit row names them. */
  actorId?: Id<'profiles'>,
): Promise<{ repointed: number; delisted: number }> {
  const loserBays = await subAreasForBody(ctx, loserId);
  const clashes = bayClashes(await subAreasForBody(ctx, survivor._id), loserBays);
  let repointed = 0;
  let delisted = 0;

  for (const subArea of loserBays) {
    await ctx.db.patch(subArea._id, { waterBodyId: survivor._id, updatedAt: Date.now() });
    repointed++;
    const clash = clashes.get(subArea._id);
    if (clash !== undefined) {
      const why = `${survivor.name} already has a bay called "${clash}". The merged copy was delisted rather than left to compete for the stamp.`;
      console.warn(`subAreas: ${why} (A02/D60)`);
      await systemDelist(ctx, subArea, why, actorId);
      delisted++;
    }
  }
  // Now that they belong to the survivor, hold them to the survivor's outline and listing.
  const { delisted: reclipDelisted } = await reclipSubAreasToParent(
    ctx,
    survivor._id,
    survivor,
    actorId,
    { kind: 'merge' },
  );
  // Each moved bay's re-fit follows it to the survivor, its key unchanged (B01-7c, GR18): re-homed,
  // never left and filed again. (A bay the re-clip re-derived synced already; this is idempotent.)
  for (const subArea of loserBays) {
    if (refitOutcomeOf(subArea) !== null) {
      await syncSubAreaTask(ctx, subArea._id, { lake: survivor });
    }
  }
  // Both bodies' short lists of names: the loser's bays left it, the survivor's arrived.
  await refreshBodyNames(ctx, loserId);
  await refreshBodyNames(ctx, survivor._id);
  return { repointed, delisted: delisted + reclipDelisted };
}

/**
 * Clip a drawn shape to its parent and derive everything stored with it, or throw the operator a
 * message saying what went wrong. The one place a sub-area's geometry is computed, so `create` and
 * `redraw` cannot disagree about what "inside the parent" means.
 */
function deriveGeometry(
  drawn: Polygon | MultiPolygon,
  parent: Doc<'waterBodies'>,
  minRetainedFraction?: number,
) {
  const result = clipSubAreaToParent(
    drawn,
    parent.polygon as unknown as Polygon | MultiPolygon,
    minRetainedFraction,
  );
  if (!result.ok) {
    throw new ConvexError({
      code: `sub_area_${result.reason}`,
      message: SUB_AREA_CLIP_MESSAGES[result.reason],
      retainedFraction: result.retainedFraction,
    });
  }
  const area = surfaceAreaSqM(result.polygon);
  return {
    polygon: result.polygon,
    bbox: polygonBBox(result.polygon),
    centroid: representativePoint(result.polygon),
    representativePoint: representativePoint(result.polygon),
    surfaceAreaSqM: area,
    clipped: result.clipped,
    retainedFraction: result.retainedFraction,
  };
}

/** Load a parent body for a write, or say why it can't take a sub-area. */
async function requireParent(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodies'>> {
  const parent = await ctx.db.get(waterBodyId);
  if (!parent) throw new ConvexError('Water body not found');
  // Drawing a bay on a body that isn't on the map produces a row nothing can reach — the cascade
  // would give it no cell rows anyway. Say so rather than accepting the work silently. A dormant
  // lake is fine (A07b): curation precedes activity, and the bay lists the day the lake does.
  if (!isListed(parent) || standingOf(parent).standing === 'removed') {
    throw new ConvexError('That water body is not on the map');
  }
  return parent;
}

/**
 * Refuse a second sub-area that is the same bay as one this lake already has. Not a database
 * constraint — Convex has none — but a live one on a bounded read, and the mistake it catches is
 * real: the operator draws "Malletts Bay" twice across two sessions and two overlapping rows then
 * compete for the stamp under Decision 9's area rule, which resolves *deterministically* and
 * therefore silently wrongly. "The same bay" is `namesMeet` — any name or alias of one folds to
 * any of the other — the rule the bay queue and a merge use, so "Northwest Bay" is refused on a
 * lake whose "NW Bay" already answers to it.
 */
async function assertNameFree(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  names: readonly string[],
  exceptId?: Id<'waterBodySubAreas'>,
): Promise<void> {
  const siblings = await subAreasForBody(ctx, waterBodyId);
  const clash = siblings.find(
    (row) => row._id !== exceptId && row.removedAt === undefined && namesMeet(names, bayNames(row)),
  );
  if (clash) throw new ConvexError(`This lake already has a sub-area called "${clash.name}"`);
}

/** Write the audit row for a sub-area mutation. Every write lands one (Decision 2). */
async function audit(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  action: 'create_sub_area' | 'redraw_sub_area' | 'rename_sub_area' | 'remove' | 'restore',
  subAreaId: Id<'waterBodySubAreas'>,
  reason: AuditReasonOrText,
  metadata?: Record<string, unknown>,
): Promise<Id<'moderationActions'>> {
  return writeAudit(ctx, {
    actorId,
    action,
    targetType: 'waterBodySubArea',
    targetId: subAreaId,
    reason,
    ...(metadata ? { metadata } : {}),
    createdAt: Date.now(),
  });
}

/**
 * Schedule the re-stamp of a parent's reports and hazards.
 *
 * **It pages to completion; it is never a capped scan.** A01's round-2 correction is the reason: the
 * hazard-weather sweep capped an index whose order never changes, so every tick re-read the same
 * prefix and everything behind it starved forever. A re-stamp capped at N over
 * `by_water_body_skate_end_time` would permanently strand the oldest reports on a busy body — and
 * unlike a stale decay multiplier, a wrong label is *visible*, on the feed card, next to a skater's
 * name. A cursor that self-reschedules until the body is exhausted has no such failure mode.
 */
export async function scheduleRestamp(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.subAreas.restampParent, {
    waterBodyId,
    table: RESTAMP_TABLES[0],
  });
}

/** Moderator: draw a new named sub-area inside a body (D60). */
export const create = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    aliases: v.optional(v.array(v.string())),
    /** The drawn outline. Clipped to the parent before storage — never stored as supplied. */
    polygon: geoJson,
    curatedBoost: v.optional(v.number()),
    /**
     * The `name_bay` ask this bay answers (B01-6a): approved in the same transaction, with every
     * open ask of the same bay, as `createFromChord`'s — a bay traced or pasted answers an ask as
     * well as one cut by a chord.
     */
    requestId: v.optional(v.id('waterBodyRequests')),
    /** The landmark this bay is promoted from (D202) — retired in the same transaction. */
    promoteLandmarkId: v.optional(v.id('bodyLandmarks')),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.shape');
    const { subAreaId, request } = await createSubAreaImpl(ctx, actor, {
      ...args,
      polygon: args.polygon as unknown as Polygon | MultiPolygon,
    });
    // What happened to the ask, as `createFromChord` says it: an ask decided elsewhere while this bay
    // was being drawn keeps the answer it got, so the receipt mustn't say this one answered it.
    return { subAreaId, ...(request !== undefined ? { request } : {}) };
  },
});

/** What a new sub-area is made from: `create`'s arguments, and a fold's (B01-7b, D321). */
export type CreateSubAreaArgs = {
  waterBodyId: Id<'waterBodies'>;
  name: string;
  aliases?: string[];
  /** The outline, clipped to the parent before storage — never stored as supplied. */
  polygon: Polygon | MultiPolygon;
  curatedBoost?: number;
  requestId?: Id<'waterBodyRequests'>;
  promoteLandmarkId?: Id<'bodyLandmarks'>;
  /**
   * The least share of the outline the clip must keep. A drawn bay keeps
   * `SUB_AREA_MIN_RETAINED_FRACTION`; an orphan bay made a bay of a lake keeps a quarter (fork 6),
   * since its outline is a catalog's, not a moderator's tracing of the lake's own water.
   */
  minRetainedFraction?: number;
  /** How the bay came to be, on its audit row: drawn (the default) or a fold (B01-7b). */
  via?: 'drawn' | 'fold';
  /** The audit row's reason; the default says it was drawn. */
  reason?: AuditReasonOrText;
  /** More on the audit row (a fold's task). */
  metadata?: Record<string, unknown>;
};

/** A new sub-area as its checks prepared it: everything the write stores, and nothing refused. */
type PreparedSubArea = {
  parent: Doc<'waterBodies'>;
  name: string;
  aliases: string[];
  geometry: ReturnType<typeof deriveGeometry>;
};

/**
 * **Every refusal `createSubAreaImpl` makes, in its order, before it writes anything** — the name,
 * the parent, the names' caps, a bay already answering to the name, and the clip — thrown in the
 * write's own words (a clip refusal with its code and retained fraction). Shared by the write and by
 * {@link subAreaCreateRefusal}, so a fold asks the same rule before its first audit row (D270).
 */
async function prepareSubArea(ctx: QueryCtx, args: CreateSubAreaArgs): Promise<PreparedSubArea> {
  const name = args.name.trim();
  if (!name) throw new ConvexError('A sub-area needs a name');
  const parent = await requireParent(ctx, args.waterBodyId);
  const aliases = normalizeAliases(args.aliases);
  const tooLong = bayNamesTooLong(name, aliases);
  if (tooLong !== null) throw new ConvexError(tooLong);
  await assertNameFree(ctx, args.waterBodyId, [name, ...aliases]);
  const geometry = deriveGeometry(args.polygon, parent, args.minRetainedFraction);
  return { parent, name, aliases, geometry };
}

/**
 * Why `createSubAreaImpl` would refuse these arguments, in its words, or `null` — read only, for a
 * caller that must ask every refusal before its first write (a fold, B01-7b).
 */
export async function subAreaCreateRefusal(
  ctx: QueryCtx,
  args: CreateSubAreaArgs,
): Promise<string | null> {
  try {
    await prepareSubArea(ctx, args);
    return null;
  } catch (error) {
    return convexRefusalText(error);
  }
}

/** A `ConvexError`'s sentence: its string, or its data's `message`. Anything else is rethrown. */
function convexRefusalText(error: unknown): string {
  if (!(error instanceof ConvexError)) throw error;
  const data = error.data as unknown;
  if (typeof data === 'string') return data;
  const message = (data as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : String(data);
}

/**
 * `create`'s body, shared with a fold (B01-7b, D321: *Make a bay of …* creates the child first, then
 * merges the orphan into its lake). The caller has gated `body.shape`. Returns the new bay's id, its
 * `create_sub_area` row's, and what happened to the ask it answers.
 */
export async function createSubAreaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: CreateSubAreaArgs,
): Promise<{
  subAreaId: Id<'waterBodySubAreas'>;
  actionId: Id<'moderationActions'>;
  request?: Awaited<ReturnType<typeof approveNamedBayRequest>>;
}> {
  const { parent, name, aliases, geometry } = await prepareSubArea(ctx, args);
  const subAreaId = await insertSubArea(ctx, {
    waterBodyId: args.waterBodyId,
    name,
    aliases,
    polygon: geometry.polygon,
    ...(args.curatedBoost !== undefined ? { curatedBoost: args.curatedBoost } : {}),
    createdByUserId: actor._id,
    now: Date.now(),
  });
  const actionId = await audit(
    ctx,
    actor._id,
    'create_sub_area',
    subAreaId,
    args.reason ?? composed`Drew "${name}" on ${parent.name}`,
    {
      ...(args.metadata ?? {}),
      waterBodyId: args.waterBodyId,
      via: args.via ?? 'drawn',
      clipped: geometry.clipped,
      retainedFraction: geometry.retainedFraction,
      ...(args.requestId !== undefined ? { requestId: args.requestId } : {}),
    },
  );
  const request =
    args.requestId === undefined
      ? undefined
      : await approveNamedBayRequest(ctx, args.requestId, args.waterBodyId, actor, subAreaId);
  if (args.promoteLandmarkId !== undefined) {
    await retireAsPromoted(ctx, actor._id, args.promoteLandmarkId, args.waterBodyId, subAreaId);
  }
  // A new bay claims reports and hazards that already sit inside it, so the label appears on the
  // history too rather than only on what's filed from now on.
  await scheduleRestamp(ctx, args.waterBodyId);
  return { subAreaId, actionId, ...(request !== undefined ? { request } : {}) };
}

/** Moderator: replace a sub-area's outline (D60). Re-clips, re-scores, re-cells, re-stamps. */
export const redraw = mutation({
  args: { subAreaId: v.id('waterBodySubAreas'), polygon: geoJson },
  handler: async (ctx, { subAreaId, polygon }) => {
    const actor = await requireCapability(ctx, 'body.shape');
    return redrawSubAreaImpl(ctx, actor, {
      subAreaId,
      polygon: polygon as unknown as Polygon | MultiPolygon,
    });
  },
});

/**
 * **A bay's re-fit question as stored** (B01-7c): its review, its stale note, and a settle that kept
 * the drawing — what a redraw or a settle answers, and its undo puts back. `null`: absent.
 */
export interface BayReview {
  mouthReview: Doc<'waterBodySubAreas'>['mouthReview'] | null;
  mouthStale: string | null;
  refitSettled: Doc<'waterBodySubAreas'>['refitSettled'] | null;
}

/** The bay's re-fit question as it stands, for a snapshot. */
export function bayReviewOf(subArea: Doc<'waterBodySubAreas'>): BayReview {
  return {
    mouthReview: subArea.mouthReview ?? null,
    mouthStale: subArea.mouthStale ?? null,
    refitSettled: subArea.refitSettled ?? null,
  };
}

/**
 * What a redraw replaced (D226): the outline and the mouth it was derived from, kept in
 * `auditSnapshots` — a polygon is too big for the audit row — and put back by the undo. From B01-7c
 * (GR24) it holds the bay's re-fit question too, so the undo of a redraw that answered a review puts
 * the question back and its task reopens; a snapshot from before carries none of the three.
 */
export interface RedrawSnapshot extends Partial<BayReview> {
  polygon: Polygon | MultiPolygon;
  mouth: SubAreaMouth | null;
}

async function snapshotRedraw(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  subArea: Doc<'waterBodySubAreas'>,
): Promise<void> {
  const prev: RedrawSnapshot = {
    polygon: subArea.polygon as unknown as Polygon | MultiPolygon,
    mouth: subArea.mouth ?? null,
    ...bayReviewOf(subArea),
  };
  await writeSnapshot(ctx, actionId, prev);
}

/**
 * The shore a redraw or mouth save answered the bay's question against (B01-7c): its lake's outline
 * stamp, on the row, when the bay was asking — its undo puts the question back only while the shore
 * is that one (`undoHandlersBody`), as a settle's does.
 */
function answeredAgainst(
  subArea: Doc<'waterBodySubAreas'>,
  parent: Doc<'waterBodies'>,
): { parentStamp?: string } {
  return refitOutcomeOf(subArea) === null ? {} : { parentStamp: outlineStamp(parent) };
}

/**
 * **A mouth save that answered the bay's review decides its re-fit** (B01-7c, GR24): the open task
 * decided `redrawn` with the save's own audit row, so the decided tab says who answered it and when.
 * Called after the save's row is written, before any sync would leave the task.
 */
async function decideRedrawnRefit(
  ctx: MutationCtx,
  before: Doc<'waterBodySubAreas'>,
  actionId: Id<'moderationActions'>,
  actorId: Id<'profiles'>,
): Promise<void> {
  if (refitOutcomeOf(before) === null) return;
  const task = await refitTaskToDecide(ctx, before._id);
  if (task !== null) await decideTask(ctx, { task, decision: 'redrawn', actionId, actorId });
}

/**
 * **The bay's re-fit question put back** (an undo's, B01-7c): the review, stale note and settle as a
 * snapshot recorded them — written after the inverse's mouth save cleared them — and the side row
 * asking again. Then the bay's sync, which reopens the task the undone row decided (GR7's adoption).
 */
export async function putBackBayReview(
  ctx: MutationCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  review: Partial<BayReview>,
): Promise<void> {
  if (
    review.mouthReview === undefined &&
    review.mouthStale === undefined &&
    review.refitSettled === undefined
  ) {
    return;
  }
  await ctx.db.patch(subAreaId, {
    mouthReview: review.mouthReview ?? undefined,
    mouthStale: review.mouthStale ?? undefined,
    refitSettled: review.refitSettled ?? undefined,
  });
  if (
    refitOutcomeOf({
      mouthReview: review.mouthReview ?? undefined,
      mouthStale: review.mouthStale ?? undefined,
    }) !== null
  ) {
    await markRefitRowSettled(ctx, subAreaId, null);
  }
  // Asking again: inside the undo engine, the sync reopens the task the undone row decided (GR7).
  await syncSubAreaTask(ctx, subAreaId);
}

/**
 * `redraw`'s body, shared with the undo of any redraw (D226). The undo passes the outline *and* the
 * mouth it replaced, so a chord bay's undo gets its mouth back; the mutation never passes a mouth (a
 * free-drawn outline is not the one a mouth describes, so its redraw clears it).
 */
export async function redrawSubAreaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    subAreaId,
    polygon,
    mouth = null,
    reason,
    review,
  }: {
    subAreaId: Id<'waterBodySubAreas'>;
    polygon: Polygon | MultiPolygon;
    mouth?: SubAreaMouth | null;
    reason?: string;
    /** The undo's: the re-fit question the undone redraw answered, put back (B01-7c, GR24). */
    review?: Partial<BayReview>;
  },
): Promise<Id<'waterBodySubAreas'>> {
  const subArea = await ctx.db.get(subAreaId);
  if (!subArea) throw new ConvexError('Sub-area not found');
  const parent = await requireParent(ctx, subArea.waterBodyId);

  const geometry = deriveGeometry(polygon, parent);
  // A redraw is the fix for an auto-delist, so it clears the note asking for one. (The row stays
  // delisted — `restore` is the separate, deliberate act of putting it back on the map.)
  const { geometryChanged } = await rederiveSubArea(ctx, subArea, {
    polygon: geometry.polygon,
    listed: subAreaListed(subArea, parent),
    clearDelistReason: true,
    // A free-drawn outline is not the one the mouth describes, so the mouth goes (D201).
    mouth,
  });
  // A bay drawn bigger or elsewhere may now name a landmark it was too far from before (D202).
  await retireLandmarksForRedraw(ctx, actor._id, subArea, geometry.polygon);
  const actionId = await audit(
    ctx,
    actor._id,
    'redraw_sub_area',
    subAreaId,
    reason ?? composed`Redrew "${subArea.name}"`,
    {
      waterBodyId: subArea.waterBodyId,
      clipped: geometry.clipped,
      retainedFraction: geometry.retainedFraction,
      // Whether the outline actually moved — and so whether a derived depth was cleared (A09).
      geometryChanged,
      ...(subArea.mouth !== undefined && mouth === null ? { mouthCleared: true } : {}),
      ...answeredAgainst(subArea, parent),
      // The outline it replaced is the snapshot (D226).
      prev: { snapshot: true },
    },
  );
  await snapshotRedraw(ctx, actionId, subArea);
  // The re-fit it answered is decided by this row (GR24); an undo puts the question back after.
  await decideRedrawnRefit(ctx, subArea, actionId, actor._id);
  if (review !== undefined) await putBackBayReview(ctx, subAreaId, review);
  await syncSubAreaTask(ctx, subAreaId, { lake: parent });
  // Membership changed, so the stamps did too — in *both* directions. A shrunk bay releases reports
  // it no longer contains, which is why the job recomputes from the whole sub-area set rather than
  // testing only against the edited row.
  await scheduleRestamp(ctx, subArea.waterBodyId);
  return subAreaId;
}

/**
 * What a re-fit's settle replaced (B01-7c, GR30), kept in `auditSnapshots` and put back by its undo:
 * the outline, the mouth, and the re-fit question as it stood.
 */
export interface RefitSettleSnapshot extends BayReview {
  polygon: Polygon | MultiPolygon;
  mouth: SubAreaMouth | null;
}

/** The bay as a settle found it, for its snapshot. */
export function refitSettleSnapshotOf(subArea: Doc<'waterBodySubAreas'>): RefitSettleSnapshot {
  return {
    polygon: subArea.polygon as unknown as Polygon | MultiPolygon,
    mouth: subArea.mouth ?? null,
    ...bayReviewOf(subArea),
  };
}

/**
 * **A re-fit's settle, written on the bay** (B01-7c, GR22) — the outline and mouth the answer keeps,
 * through `rederiveSubArea` (which clears the review and marks the side row answered), then, for
 * *Keep as drawn*, the settle that holds the bay until its lake's shore moves again (GR21). An outline
 * that changed retires the landmarks it now names and re-stamps the lake, as a redraw does. The task
 * is the caller's, decided before this.
 */
export async function answerBayRefit(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  subArea: Doc<'waterBodySubAreas'>,
  parent: Doc<'waterBodies'>,
  next: {
    polygon: Polygon | MultiPolygon;
    mouth: SubAreaMouth | null;
    refitSettled?: NonNullable<Doc<'waterBodySubAreas'>['refitSettled']>;
  },
): Promise<{ geometryChanged: boolean }> {
  const { geometryChanged } = await rederiveSubArea(ctx, subArea, {
    polygon: next.polygon,
    listed: subAreaListed(subArea, parent),
    clearDelistReason: false,
    mouth: next.mouth,
  });
  if (next.refitSettled !== undefined) {
    await ctx.db.patch(subArea._id, { refitSettled: next.refitSettled });
  }
  if (geometryChanged) {
    await retireLandmarksForRedraw(ctx, actor._id, subArea, next.polygon);
    await scheduleRestamp(ctx, subArea.waterBodyId);
  }
  await syncSubAreaTask(ctx, subArea._id, { lake: parent });
  return { geometryChanged };
}

/**
 * **A re-fit's settle undone, on the bay** (B01-7c, GR30): the outline and mouth the settle replaced
 * put back through `rederiveSubArea`, then the question (review, stale note, settle) and the side row
 * asking again, then the bay's sync — which, inside the undo engine, reopens the task the settle
 * decided (GR7's adoption). The caller asked that nothing moved the bay or its lake since.
 */
export async function undoBayRefit(
  ctx: MutationCtx,
  subArea: Doc<'waterBodySubAreas'>,
  parent: Doc<'waterBodies'>,
  prev: RefitSettleSnapshot,
): Promise<{ geometryChanged: boolean }> {
  const { geometryChanged } = await rederiveSubArea(ctx, subArea, {
    polygon: prev.polygon,
    listed: subAreaListed(subArea, parent),
    clearDelistReason: false,
    mouth: prev.mouth,
  });
  await putBackBayReview(ctx, subArea._id, prev);
  if (geometryChanged) await scheduleRestamp(ctx, subArea.waterBodyId);
  await syncSubAreaTask(ctx, subArea._id, { lake: parent });
  return { geometryChanged };
}

/** The chord's polygon against this parent, or the refusal as a `ConvexError` the editor renders. */
function deriveChordGeometry(mouth: SubAreaMouth, parent: Doc<'waterBodies'>) {
  const result = chordSubArea(parent.polygon as unknown as Polygon | MultiPolygon, mouth);
  if (!result.ok) {
    throw new ConvexError({
      code: `sub_area_${result.reason}`,
      message: CHORD_MESSAGES[result.reason],
    });
  }
  return result;
}

/**
 * Moderator: draw a new named sub-area by chord (D201) — two shoreline points, a side, a sagitta.
 *
 * The client sends the **mouth**, never a polygon: the server derives the outline from it against
 * the stored parent, so what is stored is on the parent's own shoreline by construction and a
 * client's preview cannot disagree with it. Everything after the derivation is `create`'s path —
 * the key mint, the fetch profile, the cells, the audit row, the re-stamp — in the one place that
 * writes a sub-area row.
 *
 * `requestId` closes the loop with the sub-area queue: a bay drawn from a `name_bay` request
 * approves that request in the same transaction (and every open ask of the same bay with it), so
 * the requester reads "a moderator drew this bay" the moment it exists rather than after a second
 * click a moderator may not make.
 */
export const createFromChord = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    aliases: v.optional(v.array(v.string())),
    mouth: subAreaMouth,
    curatedBoost: v.optional(v.number()),
    requestId: v.optional(v.id('waterBodyRequests')),
    /** The landmark this bay is promoted from (D202) — retired in the same transaction. */
    promoteLandmarkId: v.optional(v.id('bodyLandmarks')),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.shape');
    const name = args.name.trim();
    if (!name) throw new ConvexError('A sub-area needs a name');
    const parent = await requireParent(ctx, args.waterBodyId);
    const aliases = normalizeAliases(args.aliases);
    const tooLong = bayNamesTooLong(name, aliases);
    if (tooLong !== null) throw new ConvexError(tooLong);
    await assertNameFree(ctx, args.waterBodyId, [name, ...aliases]);

    const geometry = deriveChordGeometry(args.mouth, parent);
    const subAreaId = await insertSubArea(ctx, {
      waterBodyId: args.waterBodyId,
      name,
      aliases,
      polygon: geometry.polygon,
      // As used, not as sent: points snapped onto the outline, the sagitta clamped.
      mouth: geometry.mouth,
      ...(args.curatedBoost !== undefined ? { curatedBoost: args.curatedBoost } : {}),
      createdByUserId: actor._id,
      now: Date.now(),
    });
    await audit(
      ctx,
      actor._id,
      'create_sub_area',
      subAreaId,
      composed`Drew "${name}" on ${parent.name}`,
      {
        waterBodyId: args.waterBodyId,
        via: 'chord',
        sagittaM: geometry.mouth.sagittaM,
        clipped: geometry.clipped,
        ...(args.requestId !== undefined ? { requestId: args.requestId } : {}),
      },
    );
    const request =
      args.requestId === undefined
        ? undefined
        : await approveNamedBayRequest(ctx, args.requestId, args.waterBodyId, actor, subAreaId);
    if (args.promoteLandmarkId !== undefined) {
      await retireAsPromoted(ctx, actor._id, args.promoteLandmarkId, args.waterBodyId, subAreaId);
    }
    await scheduleRestamp(ctx, args.waterBodyId);
    // What happened to the ask, so the editor says so: an ask decided elsewhere while this bay was
    // being drawn keeps the answer it got, and "answered the ask" would be untrue.
    return { subAreaId, ...(request !== undefined ? { request } : {}) };
  },
});

/**
 * Moderator: set or move a sub-area's mouth (D201). Works on a chord bay (an adjustment) and on a
 * free-drawn one (the editor's "redraw by chord" — from here on the mouth is the fact). Re-derives,
 * re-scores, re-cells, re-stamps, exactly as `redraw` does.
 */
export const updateChord = mutation({
  args: { subAreaId: v.id('waterBodySubAreas'), mouth: subAreaMouth },
  handler: async (ctx, { subAreaId, mouth }) => {
    const actor = await requireCapability(ctx, 'body.shape');
    const subArea = await ctx.db.get(subAreaId);
    if (!subArea) throw new ConvexError('Sub-area not found');
    const parent = await requireParent(ctx, subArea.waterBodyId);

    const geometry = deriveChordGeometry(mouth, parent);
    const { geometryChanged } = await rederiveSubArea(ctx, subArea, {
      polygon: geometry.polygon,
      listed: subAreaListed(subArea, parent),
      clearDelistReason: true,
      mouth: geometry.mouth,
    });
    await retireLandmarksForRedraw(ctx, actor._id, subArea, geometry.polygon);
    const actionId = await audit(
      ctx,
      actor._id,
      'redraw_sub_area',
      subAreaId,
      composed`Redrew "${subArea.name}" by chord`,
      {
        waterBodyId: subArea.waterBodyId,
        via: 'chord',
        sagittaM: geometry.mouth.sagittaM,
        clipped: geometry.clipped,
        geometryChanged,
        ...answeredAgainst(subArea, parent),
        prev: { snapshot: true },
      },
    );
    await snapshotRedraw(ctx, actionId, subArea);
    // A mouth moved by hand answers the bay's re-fit (GR24).
    await decideRedrawnRefit(ctx, subArea, actionId, actor._id);
    await syncSubAreaTask(ctx, subAreaId, { lake: parent });
    await scheduleRestamp(ctx, subArea.waterBodyId);
    return subAreaId;
  },
});

/**
 * Moderator: rename a sub-area or edit its aliases (D60).
 *
 * A rename re-stamps for the same reason a redraw does, even though membership didn't move: the
 * **name is denormalized** onto every report and hazard it labels, so leaving them alone would mean
 * the feed still says "Mallets Bay" long after the operator fixed the spelling.
 */
export const rename = mutation({
  args: {
    subAreaId: v.id('waterBodySubAreas'),
    name: v.optional(v.string()),
    aliases: v.optional(v.array(v.string())),
    /** The aliases this edit was built on (B01-3d): refused, with the current ones, if they moved. */
    expectedAliases: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.shape');
    return renameSubAreaImpl(ctx, actor, args);
  },
});

/** `rename`'s body, shared with its undo (D226), which renames back to `prev`. */
export async function renameSubAreaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    subAreaId,
    name,
    aliases,
    expectedAliases,
    reason,
  }: {
    subAreaId: Id<'waterBodySubAreas'>;
    name?: string;
    aliases?: string[];
    expectedAliases?: string[];
    reason?: string;
  },
): Promise<Id<'waterBodySubAreas'>> {
  {
    const subArea = await ctx.db.get(subAreaId);
    if (!subArea) throw new ConvexError('Sub-area not found');
    assertListUnchanged(subArea.aliases ?? [], expectedAliases, 'this bay’s aliases');
    if (name === undefined && aliases === undefined) {
      throw new ConvexError('Nothing to change');
    }

    const nextName = name === undefined ? subArea.name : name.trim();
    if (!nextName) throw new ConvexError('A sub-area needs a name');
    if (nextName.toLowerCase() !== subArea.name.toLowerCase()) {
      await assertNameFree(ctx, subArea.waterBodyId, [nextName], subAreaId);
    }
    const nextAliases = aliases === undefined ? (subArea.aliases ?? []) : normalizeAliases(aliases);
    // Only what this edit introduces is held to the cap: a stored name past it, and an undo putting
    // one back, keep working (B01-3h).
    const tooLong = isUndoing(ctx)
      ? null
      : bayNamesTooLong(
          name === undefined || nextName === subArea.name ? '' : nextName,
          aliases === undefined
            ? []
            : nextAliases.filter((a) => !(subArea.aliases ?? []).includes(a)),
        );
    if (tooLong !== null) throw new ConvexError(tooLong);

    const searchText = subAreaSearchText(nextName, nextAliases);
    await ctx.db.patch(subAreaId, {
      name: nextName,
      aliases: nextAliases.length > 0 ? nextAliases : undefined,
      searchText,
      updatedAt: Date.now(),
    });
    // A bay under review is found in its lane by its names (B01-7c): its task's search text follows.
    if (refitOutcomeOf(subArea) !== null) {
      await syncSubAreaTask(ctx, subAreaId, { subArea: { ...subArea, searchText } });
    }
    await audit(
      ctx,
      actor._id,
      'rename_sub_area',
      subAreaId,
      reason ??
        (name !== undefined && nextName !== subArea.name
          ? composed`Renamed "${subArea.name}" to "${nextName}"`
          : composed`Updated aliases for "${nextName}"`),
      {
        waterBodyId: subArea.waterBodyId,
        aliases: nextAliases,
        // What it was called, so the undo can call it that again (D226).
        prev: { name: subArea.name, aliases: subArea.aliases ?? [] },
      },
    );
    // A name the bay now answers to is the bay's — a live landmark saying it retires (D202).
    const retired =
      subArea.removedAt === undefined
        ? await retireNamedAsBay(ctx, actor._id, subArea.waterBodyId, {
            _id: subAreaId,
            polygon: subArea.polygon as unknown as Polygon | MultiPolygon,
            names: [nextName, ...nextAliases],
          })
        : 0;
    // The new names join the body's short list — rebuilt by the retirement when it retired one.
    if (retired === 0) await refreshBodyNames(ctx, subArea.waterBodyId);
    // Only the name is denormalized, so an alias-only edit changes nothing downstream — skip the job.
    if (nextName !== subArea.name) await scheduleRestamp(ctx, subArea.waterBodyId);
    return subAreaId;
  }
}

/**
 * Moderator: soft-delist a sub-area (D60) — reversible, never a hard delete, same ethos as D48.
 *
 * It re-stamps too, which the plan didn't say and which matters: reports keep a delisted bay's name
 * on the feed card otherwise, pointing at a row nothing can navigate to.
 */
export const remove = mutation({
  args: { subAreaId: v.id('waterBodySubAreas'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.shape');
    return removeSubAreaImpl(ctx, actor, args);
  },
});

/** `remove`'s body, shared with the undo of a sub-area's creation or restore (D226). */
export async function removeSubAreaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { subAreaId, reason }: { subAreaId: Id<'waterBodySubAreas'>; reason?: string },
): Promise<Id<'waterBodySubAreas'>> {
  {
    const subArea = await ctx.db.get(subAreaId);
    if (!subArea) throw new ConvexError('Sub-area not found');
    if (subArea.removedAt !== undefined) throw new ConvexError('Sub-area is already removed');

    const now = Date.now();
    await ctx.db.patch(subAreaId, {
      removedAt: now,
      removedByUserId: actor._id,
      updatedAt: now,
    });
    // A delisted bay asks nothing: its re-fit leaves `removed` (B01-7c, GR18).
    await syncSubAreaTask(ctx, subAreaId, { subArea: { ...subArea, removedAt: now } });
    await refreshBodyNames(ctx, subArea.waterBodyId);
    await syncSubAreaCells(ctx, subAreaId, {
      bbox: subArea.bbox,
      minVisibleZoom: subArea.minVisibleZoom,
      listed: false,
    });
    await audit(
      ctx,
      actor._id,
      'remove',
      subAreaId,
      reason?.trim() || composed`Delisted "${subArea.name}"`,
      { waterBodyId: subArea.waterBodyId },
    );
    await scheduleRestamp(ctx, subArea.waterBodyId);
    return subAreaId;
  }
}

/**
 * Moderator: reverse a delist (D60). The parent still has to be listed for it to reach the map.
 *
 * **It re-clips on the way back in, and that's what closes Decision 10's one loophole.**
 * `reclipSubAreasToParent` deliberately skips delisted rows — re-clipping a retired bay would
 * resurrect geometry the operator put away — so a bay delisted *before* a shoreline refinement never
 * got held to the new outline. Restoring it without re-clipping would put a shape back on the map
 * that is no longer inside its parent, which is "inside by construction" decaying into "was true when
 * it was drawn": exactly the failure this phase spent its geometry rules avoiding. So restore is a
 * write like any other, and it establishes the invariant rather than assuming it survived.
 */
export const restore = mutation({
  args: { subAreaId: v.id('waterBodySubAreas') },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.shape');
    return restoreSubAreaImpl(ctx, actor, args);
  },
});

/** `restore`'s body, shared with the undo of a delist (D226); `reason` is an undo's own. */
export async function restoreSubAreaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { subAreaId, reason }: { subAreaId: Id<'waterBodySubAreas'>; reason?: string },
): Promise<Id<'waterBodySubAreas'>> {
  {
    const subArea = await ctx.db.get(subAreaId);
    if (!subArea) throw new ConvexError('Sub-area not found');
    if (subArea.removedAt === undefined) throw new ConvexError('Sub-area is not removed');
    const parent = await ctx.db.get(subArea.waterBodyId);
    if (!parent) throw new ConvexError('Water body not found');

    // Held to the parent's *current* outline. A chord bay is re-derived from its mouth first (D201)
    // — the re-clip skips delisted rows, so a shore that moved while this bay was retired has not
    // been followed yet, and the mouth is what follows it. Otherwise (or when the mouth no longer
    // fits) the stored outline is re-clipped. A refusal here is informative rather than
    // obstructive: the lake moved under this bay while it was retired, and the answer is a redraw.
    const chord = subArea.mouth
      ? rederiveChordSubArea(
          parent.polygon as unknown as Polygon | MultiPolygon,
          subArea.mouth,
          subArea.polygon as unknown as Polygon | MultiPolygon,
        )
      : null;
    // One rule with the re-clip (D215, `chordRederivationPlan`): the re-fit, or the stored outline
    // (re-clipped), and the notes that say why. The stored outline is derived once, and only when the
    // re-fit is not simply taken; when neither will do, the refusal says what the mouth's trouble is.
    let oldGeometry: ReturnType<typeof deriveGeometry> | null = null;
    let oldRefusal: unknown = null;
    if (!chord?.ok || chord.jumped) {
      try {
        oldGeometry = deriveGeometry(subArea.polygon as unknown as Polygon | MultiPolygon, parent);
      } catch (error) {
        // Only the clip's refusal means "the old outline does not fit"; anything else is a bug.
        if (!(error instanceof ConvexError)) throw error;
        oldRefusal = error;
      }
    }
    const plan = chord ? chordRederivationPlan(chord, oldGeometry !== null) : null;
    const geometry = plan?.use === 'chord' && chord?.ok ? chord : oldGeometry;
    if (!geometry) {
      // Neither the re-fit nor the old outline: say both — what is wrong with the mouth, and why the
      // old outline is refused (its own code and retained fraction ride along).
      const old = (
        oldRefusal as ConvexError<{ code: string; message: string; retainedFraction?: number }>
      ).data;
      if (plan && 'stale' in plan && plan.stale) {
        throw new ConvexError({
          ...old,
          code: `sub_area_mouth_${plan.stale}`,
          message: `The shoreline moved while this bay was delisted, and ${mouthTrouble(plan.stale)}; its old outline will not come back either: ${old.message}`,
        });
      }
      throw oldRefusal;
    }

    await ctx.db.patch(subAreaId, {
      removedAt: undefined,
      removedByUserId: undefined,
      updatedAt: Date.now(),
    });
    // The re-derivation runs on the restored row (the patch above has landed) so a bay whose
    // outline the re-clip *did* move gets its depth cleared like any other geometry change, and one
    // the parent never moved under keeps it. Restoring a bay on a delisted lake leaves it off the
    // map, correctly — Decision 11 is a conjunction, and this mutation isn't a way around it.
    const { geometryChanged } = await rederiveSubArea(
      ctx,
      { ...subArea, removedAt: undefined, removedByUserId: undefined },
      {
        polygon: geometry.polygon,
        listed: subAreaListed({ removedAt: undefined }, parent),
        clearDelistReason: true,
      },
    );
    // Recorded, never silent: a mouth that no longer fits the outline the bay came back to, or a
    // re-fit that jumped; a mouth that fits takes the side the re-fit found, as the re-clip does.
    if (chord && plan) {
      await noteRederivation(
        ctx,
        { ...subArea, removedAt: undefined },
        chord,
        plan,
        { kind: 'restore' },
        parent,
      );
    }
    // Back on the map, its re-fit asks again if it carries one (B01-7c, GR18).
    await syncSubAreaTask(ctx, subAreaId, { lake: parent });
    await audit(
      ctx,
      actor._id,
      'restore',
      subAreaId,
      reason ?? composed`Restored "${subArea.name}"`,
      {
        waterBodyId: subArea.waterBodyId,
        geometryChanged,
        ...(plan ? { via: plan.use === 'chord' ? 'chord' : 'reclip' } : {}),
      },
    );
    // A bay back on the map takes its names back from any landmark that carried them meanwhile —
    // and joins the body's short list (rebuilt by the retirement when it retired one).
    const retired = await retireNamedAsBay(ctx, actor._id, subArea.waterBodyId, {
      _id: subAreaId,
      polygon: geometry.polygon as Polygon | MultiPolygon,
      names: [subArea.name, ...(subArea.aliases ?? [])],
    });
    if (retired === 0) await refreshBodyNames(ctx, subArea.waterBodyId);
    await scheduleRestamp(ctx, subArea.waterBodyId);
    return subAreaId;
  }
}

/** Moderator: set a sub-area's `curatedBoost` (D49), so a bay can label wider than its area earns. */
export const setCuratedBoost = mutation({
  args: { subAreaId: v.id('waterBodySubAreas'), curatedBoost: v.number() },
  handler: async (ctx, { subAreaId, curatedBoost }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setSubAreaCuratedBoostImpl(ctx, actor, { subAreaId, curatedBoost });
  },
});

/**
 * `setCuratedBoost`'s body, shared with its undo (D226), which may put back *no* boost — what the
 * mutation's argument can't say. `reason` is an undo's own.
 */
export async function setSubAreaCuratedBoostImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    subAreaId,
    curatedBoost,
    reason,
  }: { subAreaId: Id<'waterBodySubAreas'>; curatedBoost: number | undefined; reason?: string },
): Promise<Id<'waterBodySubAreas'>> {
  {
    const subArea = await ctx.db.get(subAreaId);
    if (!subArea) throw new ConvexError('Sub-area not found');
    const parent = await ctx.db.get(subArea.waterBodyId);
    if (!parent) throw new ConvexError('Water body not found');

    const scores = scoreFields({ surfaceAreaSqM: subArea.surfaceAreaSqM, curatedBoost });
    await ctx.db.patch(subAreaId, { curatedBoost, ...scores, updatedAt: Date.now() });
    // The zoom is part of `by_cell`'s range, so the rows have to be restamped even though the shape
    // didn't move — the same trap `setCuratedBoost` on a body already documents.
    await syncSubAreaCells(ctx, subAreaId, {
      bbox: subArea.bbox,
      minVisibleZoom: scores.minVisibleZoom,
      listed: subAreaListed(subArea, parent),
    });
    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_curated_boost',
      targetType: 'waterBodySubArea',
      targetId: subAreaId,
      reason:
        reason ??
        (curatedBoost === undefined
          ? composed`Cleared curatedBoost on "${subArea.name}"`
          : composed`Set curatedBoost to ${curatedBoost} on "${subArea.name}"`),
      metadata: {
        curatedBoost: curatedBoost ?? null,
        minVisibleZoom: scores.minVisibleZoom,
        prev: { curatedBoost: subArea.curatedBoost ?? null },
      },
      createdAt: Date.now(),
    });
    return subAreaId;
  }
}

/**
 * Named sub-areas, paged, for the destination seeding script (A10 bay-matching addendum).
 *
 * **Sibling to `waterBodies:listNamedForSeeding`, not a merge into it.** The read shapes genuinely
 * differ: a sub-area has no `states` of its own (it inherits the parent's — same join
 * `searchSubAreas` already does for the search box), and a sub-area has no `reviewStatus` /
 * `dedupStatus` to run `isListed` against, so its own reachability is `removedAt === undefined`
 * *and* the parent being `isActive` — `subAreaListed`'s rule, applied here the same way
 * `searchSubAreas` applies it for the name box. Folding both tables into one handler would mean
 * branching on `kind` for every field with no code actually shared.
 *
 * No name filter (unlike the body version): every sub-area is named by construction (D175), so there
 * is no unnamed majority to skip reading.
 */
export const listNamedForSeeding = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    // Same byte-budget reasoning as the body version: `paginate` reads whole documents before this
    // runs, so the page size is a real bound even though the table itself is small (~130 rows).
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db
      .query('waterBodySubAreas')
      .paginate({ cursor: cursor ?? null, numItems });
    // **The parent lookup is memoized per page, not re-read per row.** Live on dev, Lake
    // Winnipesaukee alone parents 48 rows in this table — reading its ~210 KB polygon once per row
    // pushed a single page of 128 sub-areas to 14.9 MB, a hair under the 16 MB read cap the same way
    // the corpus-wide `listedBodiesNearCoord` incident did (CLAUDE.md's bound-every-corpus-wide-read
    // rule). A `Map` keyed by parent id turns "one full-polygon read per bay" into "one per distinct
    // lake on the page", which is the whole fix.
    const parents = new Map<Id<'waterBodies'>, Doc<'waterBodies'> | null>();
    const subAreas: {
      _id: Id<'waterBodySubAreas'>;
      name: string;
      parentId: Id<'waterBodies'>;
      parentName?: string;
      states: string[];
      surfaceAreaSqM: number;
      curatedBoost?: number;
      representativePoint?: { lat: number; lng: number };
      centroid: { lat: number; lng: number };
      bbox: Doc<'waterBodySubAreas'>['bbox'];
    }[] = [];
    for (const subArea of page.page) {
      if (subArea.removedAt !== undefined) continue;
      if (!parents.has(subArea.waterBodyId)) {
        parents.set(subArea.waterBodyId, await ctx.db.get(subArea.waterBodyId));
      }
      const parent = parents.get(subArea.waterBodyId) ?? null;
      // Active, not merely listed — a bay of a dormant or removed lake is not reachable from the map
      // either (`subAreaListed`), so it is not a candidate a seed should be able to boost.
      if (!parent || !isActive(parent)) continue;
      subAreas.push({
        _id: subArea._id,
        name: subArea.name,
        parentId: parent._id,
        parentName: parent.name,
        states: parent.states ?? [],
        surfaceAreaSqM: subArea.surfaceAreaSqM,
        curatedBoost: subArea.curatedBoost,
        representativePoint: subArea.representativePoint,
        centroid: subArea.centroid,
        bbox: subArea.bbox,
      });
    }
    return { subAreas, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Re-stamp one page of a parent's reports or hazards, then reschedule itself until both tables are
 * exhausted (see `scheduleRestamp` for why this pages rather than caps).
 *
 * The stamp is recomputed from the **whole** current sub-area set, never from the row that was just
 * edited. Decision 9 says a point takes the smallest sub-area containing it, so shrinking "Outer
 * Malletts" can hand its reports to "Inner Malletts" and drawing a new bay can take reports away
 * from an older overlapping one. Testing only against the edited row would leave those stale, and
 * the result would depend on which sub-area was edited last — which is precisely the
 * order-dependence Decision 9 exists to remove.
 */
export const restampParent = internalMutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    table: v.union(...RESTAMP_TABLES.map((t) => v.literal(t))),
    cursor: v.optional(v.string()),
    /** Rows re-stamped so far across every page and table — carried for the completion log. */
    stamped: v.optional(v.number()),
  },
  handler: async (ctx, { waterBodyId, table, cursor, stamped }) => {
    const candidates = await stampCandidates(ctx, waterBodyId);
    const parent = await ctx.db.get(waterBodyId);
    const parentPolygon = parent?.polygon as unknown as Polygon | MultiPolygon;

    let changed = stamped ?? 0;
    let page: { isDone: boolean; continueCursor: string };
    const opts = { cursor: cursor ?? null, numItems: RESTAMP_BATCH };
    switch (table) {
      case 'gpsActivities': {
        // Tracks first (see `RESTAMP_TABLES`): the majority-of-samples rule over the whole bay set,
        // and the mouth-line flag alongside. A row with no path (a stub) is left as it is.
        const p = await ctx.db
          .query('gpsActivities')
          .withIndex('by_water_body_start_time', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          if (row.path?.type !== 'LineString' || parent === null) continue;
          const next = trackSubAreaStamp(row.path as LineString, candidates, parentPolygon);
          if (
            row.subAreaId === next.subAreaId &&
            sameIds(row.subAreaIds, next.subAreaIds) &&
            row.leftSubArea === next.leftSubArea
          ) {
            continue;
          }
          await ctx.db.patch(row._id, next);
          changed++;
        }
        page = p;
        break;
      }
      case 'reports': {
        const p = await ctx.db
          .query('reports')
          .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          const next = await resolveReportSubAreas(ctx, row, candidates, parentPolygon);
          const moved =
            row.subAreaId !== next.subAreaId ||
            row.subAreaName !== next.subAreaName ||
            !sameIds(row.subAreaIds, next.subAreaIds) ||
            !sameIds(row.subAreaNames, next.subAreaNames);
          if (moved) {
            await ctx.db.patch(row._id, next);
            changed++;
          }
          // The join is re-synced whether or not the label moved: a redraw can change a second
          // member without touching the primary, and the sync is a no-op when nothing did.
          await syncReportSubAreas(ctx, row, memberSubAreaIds(next));
        }
        page = p;
        break;
      }
      case 'hazards': {
        // Hazards have no skate-end index — that one is reports-only — so this half pages
        // `by_water_body`. Any total order works here; the job visits every row either way.
        const p = await ctx.db
          .query('hazards')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          const match = smallestContainingSubArea(hazardCenter(row), candidates);
          const nextId = match?._id;
          const nextName = match?.name;
          if (row.subAreaId === nextId && row.subAreaName === nextName) continue;
          await ctx.db.patch(row._id, { subAreaId: nextId, subAreaName: nextName });
          changed++;
        }
        page = p;
        break;
      }
      case 'putIns': {
        // By distance to the outline, not containment — see `resolveSubAreaForPutIn`.
        const p = await ctx.db
          .query('putIns')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          const nextId =
            candidates.length === 0 ? undefined : subAreaForPutIn(row.coord, candidates)?._id;
          if (row.subAreaId === nextId) continue;
          await ctx.db.patch(row._id, { subAreaId: nextId });
          changed++;
        }
        page = p;
        break;
      }
      case 'bodyFeatures': {
        const p = await ctx.db
          .query('bodyFeatures')
          .withIndex('by_water_body_active', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          const nextId = smallestContainingSubArea(hazardCenter(row), candidates)?._id;
          if (row.subAreaId === nextId) continue;
          await ctx.db.patch(row._id, { subAreaId: nextId });
          changed++;
        }
        page = p;
        break;
      }
      case 'bodyLandmarks': {
        // The landmark stamp (D202): holes filled, so an island is in the bay around it. Paged like
        // every other table — a giant's landmarks against its bays is real work per row.
        const p = await ctx.db
          .query('bodyLandmarks')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
          .paginate(opts);
        for (const row of p.page) {
          const nextId = subAreaFor(row.point, candidates)?.subAreaId;
          if (row.subAreaId === nextId) continue;
          await ctx.db.patch(row._id, { subAreaId: nextId });
          changed++;
        }
        page = p;
        break;
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.subAreas.restampParent, {
        waterBodyId,
        table,
        cursor: page.continueCursor,
        stamped: changed,
      });
      return { done: false as const, stamped: changed };
    }
    const nextTable = RESTAMP_TABLES[RESTAMP_TABLES.indexOf(table) + 1] as RestampTable | undefined;
    if (nextTable) {
      await ctx.scheduler.runAfter(0, internal.subAreas.restampParent, {
        waterBodyId,
        table: nextTable,
        stamped: changed,
      });
      return { done: false as const, stamped: changed };
    }
    console.log(`subAreas.restampParent(${waterBodyId}): re-stamped ${changed} rows (A02).`);
    return { done: true as const, stamped: changed };
  },
});

/**
 * Sub-area render budgets (A02). **Product numbers, chosen and then measured** — not arithmetic
 * inherited from A01's table.
 *
 * The plan sized these against the headroom A01's viewport read leaves under Convex's 4,096-read cap,
 * which assumes the two queries share a budget. They don't: the cap is per *function execution*
 * (`lib/scan.ts` opens by saying so), and `listInViewport` on each table is its own execution with
 * its own 4,096. What survives that correction is the product argument, which was always the real
 * one — two layers on one screen is latency and payload a skater feels, and 250 bay outlines is
 * already more than any real viewport will hold, since the whole corpus is expected to carry a few
 * dozen. So: a deliberately tight ceiling, logged when it binds, and re-measured against the real
 * Champlain draw via `subAreaReadStats` rather than trusted.
 */
const SUB_AREA_RENDER_LIMIT = 250;
/** Cell rows one sub-area read may scan. Also bounds hydration — one `get` per distinct candidate. */
const SUB_AREA_ROW_SCAN_BUDGET = 200;
/** The same absurdity guards as the body layer: these bound the *plan*, and cells are nearly free. */
const SUB_AREA_MAX_CELLS_PER_LEVEL = 256;
const SUB_AREA_CELL_SCAN_BUDGET = 512;
const SUB_AREA_MIN_ROWS_PER_CELL = 4;

/**
 * Total polygon vertices one sub-area read may return (A02).
 *
 * The render budget above counts *rows*, and rows are not the thing a phone downloads. A clipped bay
 * inherits its parent's shoreline detail — measured on the dev corpus, Champlain's nine bays carry
 * 60–1,108 vertices each (Broad Lake alone is 27 KB), because the clip traces OSM's own coastline.
 * 250 rows at that density would be several megabytes in one query response, which no read-count
 * measurement would ever have shown.
 *
 * So the payload gets its own ceiling, spent in prominence order like the row budget, and truncation
 * is logged rather than silent (D5). It is deliberately generous: the measured worst real viewport
 * uses ~2,300 of it.
 */
const SUB_AREA_RENDER_VERTEX_BUDGET = 40_000;

/** The shared scan behind `listInViewport` and its read-stats sibling. */
async function subAreasCoveringBox(
  ctx: QueryCtx,
  box: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  opts: { zoom: number; limit: number; maxRows?: number },
): Promise<{
  rows: Doc<'waterBodySubAreas'>[];
  truncated: boolean;
  rowsRead: number;
  cellsScanned: number;
  /** Polygon vertices in the returned set — what the client actually downloads. */
  vertices: number;
}> {
  const scan = await scanCells<Id<'waterBodySubAreas'>>(
    box,
    WATER_BODY_LADDER,
    {
      maxCellsPerLevel: SUB_AREA_MAX_CELLS_PER_LEVEL,
      cellBudget: SUB_AREA_CELL_SCAN_BUDGET,
      rowBudget: Math.min(opts.maxRows ?? SUB_AREA_ROW_SCAN_BUDGET, SUB_AREA_ROW_SCAN_BUDGET),
      minRowsPerCell: SUB_AREA_MIN_ROWS_PER_CELL,
      limit: opts.limit,
    },
    { zoom: opts.zoom, label: 'waterBodySubAreaCells' },
    async (cell, probe, atZoom) => {
      const cellRows = await ctx.db
        .query('waterBodySubAreaCells')
        .withIndex('by_cell', (q) => {
          const atCell = q.eq('z', cell.z).eq('x', cell.x).eq('y', cell.y);
          return atZoom === undefined ? atCell : atCell.lte('minVisibleZoom', atZoom);
        })
        .take(probe);
      return cellRows.map((row) => ({ ref: row.subAreaId, minVisibleZoom: row.minVisibleZoom }));
    },
  );

  // Pass 2 — hydrate in global prominence order. Same reason as the body layer: ranking a
  // spatially-selected prefix would draw Champlain's bays and none of Lake George's depending on
  // cell arithmetic, which is the round-3 bug wearing a smaller hat.
  let truncated = scan.truncated;
  let vertices = 0;
  const rows: Doc<'waterBodySubAreas'>[] = [];
  for (const subAreaId of rankCandidates(scan.candidates)) {
    if (rows.length >= opts.limit) {
      truncated = true;
      break;
    }
    const subArea = await ctx.db.get(subAreaId);
    // Defense in depth, as on the body layer: a delisted bay — or one whose lake was taken down —
    // has no cell rows to be found through in the first place (Decision 11).
    if (!subArea || subArea.removedAt !== undefined) continue;
    if (!bboxIntersects(subArea.bbox, box)) continue;
    // The payload ceiling, spent in the same prominence order as the row budget so a truncation drops
    // the least prominent bays rather than whichever the walk reached last.
    const cost = polygonVertexCount(subArea.polygon);
    if (rows.length > 0 && vertices + cost > SUB_AREA_RENDER_VERTEX_BUDGET) {
      truncated = true;
      break;
    }
    vertices += cost;
    rows.push(subArea);
  }
  return {
    rows,
    truncated,
    rowsRead: scan.rowsRead,
    cellsScanned: scan.cellsScanned,
    vertices,
  };
}

/**
 * Public: named sub-areas whose bbox intersects the viewport (A02 / D60) — the map's bay-label layer,
 * served off `waterBodySubAreaCells` on A01's shared ladder grid.
 *
 * **Why this isn't a fan-out over the bodies already on screen.** The plan's first cut called
 * `listForBodies(waterBodyIds[])` with the ids the map's old viewport read returned — a read whose
 * input is the *render budget*, now 1,000. "Sub-areas only exist on a handful of giants" is a fact
 * about today's data, not a bound, and reasoning from today's data is exactly what A01 exists to
 * retire: `MAX_VIEWPORT_LIMIT = 256` was also fine, against a corpus 11.6× smaller than the one it
 * was still guarding.
 *
 * Returns nothing below `SUB_AREA_MIN_RENDER_ZOOM` — not a filter, a decision not to run the query.
 */
export const listInViewport = query({
  args: { viewport: bbox, limit: v.optional(v.number()), zoom: v.number() },
  handler: async (ctx, { viewport, limit, zoom }) => {
    const z = Math.floor(zoom);
    if (z < SUB_AREA_MIN_RENDER_ZOOM) return [];
    const effectiveLimit =
      limit !== undefined && Number.isInteger(limit) && limit > 0
        ? Math.min(limit, SUB_AREA_RENDER_LIMIT)
        : SUB_AREA_RENDER_LIMIT;

    const { rows, truncated, rowsRead, vertices } = await subAreasCoveringBox(ctx, viewport, {
      zoom: z,
      limit: effectiveLimit,
    });
    if (truncated) {
      console.warn(
        `subAreas.listInViewport stopped early at zoom ${z} with ${rows.length} sub-areas (render budget ${effectiveLimit}, vertex budget ${SUB_AREA_RENDER_VERTEX_BUDGET}, ${rowsRead} cell rows read, ${vertices} vertices returned); the least prominent were omitted (D5/D49/A01).`,
      );
    }
    return rows.map((row) => ({
      _id: row._id,
      waterBodyId: row.waterBodyId,
      name: row.name,
      polygon: row.polygon,
      bbox: row.bbox,
      centroid: row.centroid,
      minVisibleZoom: row.minVisibleZoom,
    }));
  },
});

/**
 * Internal: what one sub-area viewport read actually costs — the sibling of the bodies' read stats
 * (`mapTiles.tileReadStats` since B01-3x), and the reason the budgets above can be called *measured*
 * rather than guessed:
 * `pnpm exec convex run subAreas:subAreaReadStats '{"viewport": {...}, "zoom": 12}'`.
 *
 * Run it over the same area as the body tiles and record **both** figures. They don't share
 * a read cap (see the budget note above), but they do share a screen, and the pair is the number
 * that says whether the bay layer is worth what it costs.
 */
export const subAreaReadStats = internalQuery({
  args: {
    viewport: bbox,
    zoom: v.number(),
    limit: v.optional(v.number()),
    maxRows: v.optional(v.number()),
    names: v.optional(v.boolean()),
  },
  handler: async (ctx, { viewport, zoom, limit, maxRows, names }) => {
    const { rows, truncated, rowsRead, cellsScanned, vertices } = await subAreasCoveringBox(
      ctx,
      viewport,
      {
        zoom: Math.floor(zoom),
        limit: Math.min(limit ?? SUB_AREA_RENDER_LIMIT, SUB_AREA_RENDER_LIMIT),
        ...(maxRows !== undefined ? { maxRows } : {}),
      },
    );
    return {
      subAreas: rows.length,
      cellsScanned,
      cellRowsRead: rowsRead,
      // The read the 4,096 cap actually counts: index rows + one hydrating get per distinct row.
      approxDocumentReads: cellsScanned + rowsRead + rows.length,
      // And what the *client* pays, which the read count says nothing about: a clipped bay inherits
      // its parent's shoreline, so the payload is vertices, not rows.
      vertices,
      truncated,
      ...(names ? { names: rows.map((r) => r.name) } : {}),
    };
  },
});

/**
 * Internal seed (run via `pnpm exec convex run`, no auth) — draw a batch of named sub-areas from
 * explicit `(parentId, name, box)` rows.
 *
 * This is how the curation session runs, and how **prod** gets the same curation later without
 * anyone re-drawing fourteen bays by hand. Mirrors `waterBodies.applyCuratedBoostSeed`'s shape: an
 * internal mutation invoked from the CLI, doing exactly what the moderator mutation does minus the
 * role gate, with an explicit `actorUserId` so the `moderationActions` row still names a human.
 *
 * **The input is a bounding box, not a traced outline, and that's the point.** Decision 10 clips
 * every drawn shape to the parent anyway, so a rectangle over a bay *becomes* the bay's water: the
 * shoreline comes from OSM's own polygon rather than from anyone's tracing. What a seed row asserts
 * is only "the water inside this box is called X" — which is a claim about naming, the thing the
 * corpus actually evidences, rather than a claim about geometry it doesn't.
 *
 * Rows are independent: a box that fails the retention threshold is reported and skipped, never
 * aborting the batch, because a fourteen-bay session shouldn't lose thirteen good draws to one bad
 * rectangle.
 */
export const importSeed = internalMutation({
  args: {
    /** Whose name goes on the audit rows — the operator running the session. */
    actorUserId: v.id('profiles'),
    seed: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        name: v.string(),
        aliases: v.optional(v.array(v.string())),
        /** A rectangle over the bay. The clip turns it into the bay's actual water. */
        box: bbox,
        curatedBoost: v.optional(v.number()),
      }),
    ),
    /** Report what each row *would* do without writing anything — run this first. */
    dryRun: v.optional(v.boolean()),
    /**
     * The clip-retention bar for this batch, **looser than the interactive default and
     * deliberately so** (measured in the A02 curation session, 2026-07-26).
     *
     * `SUB_AREA_MIN_RETAINED_FRACTION` = 0.6 is calibrated for a *traced* outline, where most of
     * what you drew should be water. A seed row is a bounding box, which is coarse by construction:
     * a bay is enclosed by land, so a rectangle around one always swallows some. The measured
     * spread over the real Champlain bays was 0.92 / 0.82 / 0.75 / 0.71 / 0.70 / 0.69 / 0.66 / 0.61
     * for boxes on the right water, against 0.16–0.17 for two that were simply in the wrong place —
     * and the Inland Sea, a genuine archipelago arm, tops out near 0.42 because roughly half of any
     * rectangle over it is islands.
     *
     * So the bar the threshold has to clear is "is this box on the right water", not "is this box a
     * good shape", and the gap between 0.42 and 0.17 is where it belongs. What gets *stored* is the
     * clip either way, so a loose box costs nothing in the data — only the check loosens.
     */
    minRetainedFraction: v.optional(v.number()),
  },
  handler: async (ctx, { actorUserId, seed, dryRun, minRetainedFraction }) => {
    // A batch loader sized before the names lists: its parents' rebuilds add no reads here — each
    // is deferred to its own transaction, the row `capped` meanwhile (`lib/bodyNames`).
    setNamesAllowance(ctx, 0);
    const bar = minRetainedFraction ?? SEED_MIN_RETAINED_FRACTION;
    const results: Array<Record<string, unknown>> = [];
    const restamp = new Set<Id<'waterBodies'>>();
    const named = new Map<Id<'waterBodies'>, BayNaming[]>();

    for (const row of seed) {
      const parent = await ctx.db.get(row.waterBodyId);
      if (!parent || !isListed(parent) || standingOf(parent).standing === 'removed') {
        results.push({ name: row.name, ok: false, reason: 'parent_unavailable' });
        continue;
      }
      const drawn = boxPolygon(row.box);
      const clip = clipSubAreaToParent(
        drawn,
        parent.polygon as unknown as Polygon | MultiPolygon,
        bar,
      );
      if (!clip.ok) {
        results.push({
          name: row.name,
          ok: false,
          reason: clip.reason,
          retained: Math.round(clip.retainedFraction * 100) / 100,
        });
        continue;
      }
      const area = surfaceAreaSqM(clip.polygon);
      const scores = scoreFields({
        surfaceAreaSqM: area,
        ...(row.curatedBoost !== undefined ? { curatedBoost: row.curatedBoost } : {}),
      });
      const summary = {
        name: row.name,
        ok: true,
        parent: parent.name,
        areaKm2: Math.round((area / 1e6) * 100) / 100,
        retained: Math.round(clip.retainedFraction * 100) / 100,
        drawsFromZoom: scores.minVisibleZoom,
      };
      if (dryRun) {
        results.push({ ...summary, dryRun: true });
        continue;
      }

      const existing = (await subAreasForBody(ctx, row.waterBodyId)).find(
        (s) => s.removedAt === undefined && s.name.toLowerCase() === row.name.trim().toLowerCase(),
      );
      if (existing) {
        results.push({ ...summary, ok: false, reason: 'name_taken' });
        continue;
      }
      // A name past the cap skips this bay, never the session (B01-3h).
      if (bayNamesTooLong(row.name.trim(), normalizeAliases(row.aliases)) !== null) {
        results.push({ ...summary, ok: false, reason: 'name_too_long' });
        continue;
      }

      const now = Date.now();
      const subAreaId = await insertSubArea(ctx, {
        waterBodyId: row.waterBodyId,
        name: row.name.trim(),
        aliases: normalizeAliases(row.aliases),
        polygon: clip.polygon,
        ...(row.curatedBoost !== undefined ? { curatedBoost: row.curatedBoost } : {}),
        createdByUserId: actorUserId,
        retireInto: named,
        now,
      });
      await writeAudit(ctx, {
        actorId: actorUserId,
        action: 'create_sub_area',
        targetType: 'waterBodySubArea',
        targetId: subAreaId,
        reason: composed`Seeded "${row.name.trim()}" on ${parent.name} (A02 curation session)`,
        metadata: {
          waterBodyId: row.waterBodyId,
          via: 'seed',
          retainedFraction: clip.retainedFraction,
        },
        createdAt: now,
      });
      restamp.add(row.waterBodyId);
      results.push({ ...summary, subAreaId });
    }

    // One re-stamp per touched parent, after the whole batch — fourteen bays on Champlain should
    // schedule one sweep, not fourteen.
    await retireCollected(ctx, actorUserId, named);
    for (const waterBodyId of restamp) await scheduleRestamp(ctx, waterBodyId);
    return {
      drawn: results.filter((r) => r.ok === true && r.dryRun !== true).length,
      refused: results.filter((r) => r.ok === false).length,
      results,
    };
  },
});

/** Two optional id lists are the same stamp when both are absent or both hold the same sequence. */
function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Positions across every ring — the render payload's real unit. See the vertex budget above. */
function polygonVertexCount(geometry: unknown): number {
  const g = geometry as { type?: string; coordinates?: unknown[] };
  if (g?.type === 'Polygon') {
    return (g.coordinates as unknown[][]).reduce((n, ring) => n + ring.length, 0);
  }
  if (g?.type === 'MultiPolygon') {
    return (g.coordinates as unknown[][][]).reduce(
      (n, poly) => n + poly.reduce((m, ring) => m + ring.length, 0),
      0,
    );
  }
  return 0;
}

/** A bbox as a closed GeoJSON rectangle — the seed's input shape before the clip. */
function boxPolygon(box: {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [box.minLng, box.minLat],
        [box.maxLng, box.minLat],
        [box.maxLng, box.maxLat],
        [box.minLng, box.maxLat],
        [box.minLng, box.minLat],
      ],
    ],
  };
}

/**
 * The sub-areas on one body, for the lake editor and the body detail's filter. Delisted rows are
 * included with their flag so the editor can offer a restore; public callers filter them out.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const rows = await subAreasForBody(ctx, waterBodyId);
    return rows
      .sort((a, b) => b.surfaceAreaSqM - a.surfaceAreaSqM)
      .map((row) => ({
        _id: row._id,
        name: row.name,
        aliases: row.aliases ?? [],
        polygon: row.polygon,
        bbox: row.bbox,
        centroid: row.centroid,
        surfaceAreaSqM: row.surfaceAreaSqM,
        // The D49 curve over area plus curation, not raw area. It once picked the weather panel's
        // default bay on a giant; since 2026-11-07 a lake opens on the whole lake
        // (`resolveWeatherSubArea`), so it no longer chooses a place for the skater.
        displayScore: row.displayScore,
        minVisibleZoom: row.minVisibleZoom,
        ...(row.curatedBoost !== undefined ? { curatedBoost: row.curatedBoost } : {}),
        // The bay-as-a-place fields (A09 / D175): its own fetch and its own max depth, for the bay
        // header and the wind section. Elevation is deliberately *not* here — a bay inherits its
        // parent's, and the drawer already holds the parent.
        ...(row.fetchProfileM !== undefined ? { fetchProfileM: row.fetchProfileM } : {}),
        ...(row.maxDepthM !== undefined ? { maxDepthM: row.maxDepthM } : {}),
        ...(row.maxDepthSource !== undefined ? { maxDepthSource: row.maxDepthSource } : {}),
        ...(row.depthUnderstatesMax !== undefined
          ? { depthUnderstatesMax: row.depthUnderstatesMax }
          : {}),
        ...(row.depthDerivedAt !== undefined ? { depthDerivedAt: row.depthDerivedAt } : {}),
        ...(row.geometryUpdatedAt !== undefined
          ? { geometryUpdatedAt: row.geometryUpdatedAt }
          : {}),
        // The mouth a chord bay was derived from (D201) — what the editor re-opens with.
        ...(row.mouth !== undefined ? { mouth: row.mouth } : {}),
        ...(row.mouthStale !== undefined ? { mouthStale: row.mouthStale } : {}),
        ...(row.mouthReview !== undefined ? { mouthReview: row.mouthReview } : {}),
        removed: row.removedAt !== undefined,
        // When it was made (B01-3, Shape's bays); how and by whom is `bodyConsole.bayProvenance`.
        createdAt: row.createdAt,
        // Why the *system* retired it, if it did — the editor renders this next to the row, which is
        // the whole point of storing it rather than logging it (A02).
        ...(row.systemDelistReason !== undefined
          ? { systemDelistReason: row.systemDelistReason }
          : {}),
      }));
  },
});

/**
 * **Bays from the master list** — the A07a campaign's sub-area lane (second intake audit, 2026-08-06).
 *
 * ## Why the ETL now produces these at all
 *
 * A `bay` that the merge found a *parent* for is an arm of that parent, and emitting it as a
 * top-level water body double-counts the water: the corpus carried `West Branch Keuka Lake` (2,707
 * ac), `Spencer Bay` (4,742 ac, on Moosehead) and Winnipesaukee's `Alton`, `Paugus` and `Meredith`
 * bays as rows overlapping the very lakes they are part of. A search for the lake returned it twice,
 * and the A06c §4.2 deciles counted its water twice. The founder's call: **sub-area, not body.**
 *
 * ## How this differs from `importSeed`, and why both exist
 *
 * `importSeed` takes a **bounding box** a curator drew around a bay on a map and clips it to the
 * parent. This takes the **traced outline** OSM already has, which is a far better shape and needs no
 * `minRetainedFraction` latitude — a bay's own polygon should survive a clip to its parent almost
 * entirely, and one that does not is evidence the merge's parent test was wrong rather than evidence
 * the box was coarse. So the bar is the strict interactive one.
 *
 * The parent is resolved by **catalog id**, the same way `waterBodies.importCanonical` resolves
 * anything (D93) — never by name, and never by a Convex id the ETL cannot know.
 *
 * **Dry by default**, like every other pass in this campaign that writes.
 */
export const importBaySubAreas = internalMutation({
  args: {
    /** Whose name goes on the audit rows — the operator running the campaign. */
    actorUserId: v.id('profiles'),
    bays: v.array(
      v.object({
        name: v.string(),
        /** The bay's own traced outline, from whichever catalog drew it. */
        polygon: geoJson,
        /** The parent's catalog ids — at least one, resolved the way D93 resolves identity. */
        parentIds: v.object({
          osmId: v.optional(v.string()),
          nhdId: v.optional(v.string()),
          threeDhpId: v.optional(v.string()),
        }),
      }),
    ),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { actorUserId, bays, dryRun }) => {
    // A batch loader sized before the names lists: its parents' rebuilds add no reads here — each
    // is deferred to its own transaction, the row `capped` meanwhile (`lib/bodyNames`).
    setNamesAllowance(ctx, 0);
    const results: Array<Record<string, unknown>> = [];
    const restamp = new Set<Id<'waterBodies'>>();
    const named = new Map<Id<'waterBodies'>, BayNaming[]>();
    let created = 0;

    for (const bay of bays) {
      const name = bay.name.trim();
      if (name.length === 0) {
        results.push({ name: bay.name, ok: false, reason: 'unnamed' });
        continue;
      }
      // A name past the cap skips this bay, never the campaign (B01-3h).
      if (bayNamesTooLong(name, []) !== null) {
        results.push({ name, ok: false, reason: 'name_too_long' });
        continue;
      }
      const parent = await resolveParentByCatalogIds(ctx, bay.parentIds);
      if (!parent || !isListed(parent) || standingOf(parent).standing === 'removed') {
        // The ETL only emits a sub-area whose parent is in the same master list, so this means the
        // load order was wrong (bodies first, then bays) — worth naming rather than counting.
        results.push({ name, ok: false, reason: 'parent_unavailable' });
        continue;
      }
      const clip = clipSubAreaToParent(
        bay.polygon as unknown as Polygon | MultiPolygon,
        parent.polygon as unknown as Polygon | MultiPolygon,
      );
      if (!clip.ok) {
        results.push({
          name,
          ok: false,
          reason: clip.reason,
          parent: parent.name,
          retained: Math.round(clip.retainedFraction * 100) / 100,
        });
        continue;
      }
      const existing = (await subAreasForBody(ctx, parent._id)).find(
        (s) => s.removedAt === undefined && s.name.toLowerCase() === name.toLowerCase(),
      );
      if (existing) {
        // Idempotent, like every other pass in the campaign: a re-run must be a no-op.
        results.push({ name, ok: true, parent: parent.name, alreadyPresent: true });
        continue;
      }
      const area = surfaceAreaSqM(clip.polygon);
      const summary = {
        name,
        ok: true,
        parent: parent.name,
        areaKm2: Math.round((area / 1e6) * 100) / 100,
        retained: Math.round(clip.retainedFraction * 100) / 100,
      };
      if (dryRun !== false) {
        results.push({ ...summary, dryRun: true });
        continue;
      }
      const now = Date.now();
      const subAreaId = await insertSubArea(ctx, {
        waterBodyId: parent._id,
        name,
        aliases: [],
        polygon: clip.polygon,
        createdByUserId: actorUserId,
        retireInto: named,
        now,
      });
      await writeAudit(ctx, {
        actorId: actorUserId,
        action: 'create_sub_area',
        targetType: 'waterBodySubArea',
        targetId: subAreaId,
        reason: composed`A07a campaign: "${name}" is an arm of ${parent.name}, not a lake beside it`,
        metadata: {
          waterBodyId: parent._id,
          via: 'catalog',
          retainedFraction: clip.retainedFraction,
        },
        createdAt: now,
      });
      restamp.add(parent._id);
      created++;
      results.push({ ...summary, subAreaId });
    }

    await retireCollected(ctx, actorUserId, named);
    for (const waterBodyId of restamp) await scheduleRestamp(ctx, waterBodyId);
    return {
      applied: dryRun === false,
      created,
      refused: results.filter((r) => r.ok === false).length,
      results: results.slice(0, 50),
    };
  },
});

/**
 * The parent body an incoming sub-area names, by catalog id.
 *
 * The same three indexes `waterBodies.importCanonical` upserts through, and the same reason: a
 * catalog id is what an ETL record can assert about itself, where a Convex `_id` is something only
 * the database knows. **First id that resolves wins**, in the fixed order — an OSM-keyed row outranks
 * an NHD-keyed one because the OSM lane has been the corpus since Phase 01 and its rows are the ones
 * carrying user content.
 */
async function resolveParentByCatalogIds(
  ctx: MutationCtx,
  ids: { osmId?: string; nhdId?: string; threeDhpId?: string },
): Promise<Doc<'waterBodies'> | null> {
  if (ids.osmId) {
    const row = await ctx.db
      .query('waterBodies')
      .withIndex('by_osm_id', (q) => q.eq('osmId', ids.osmId))
      .first();
    if (row) return row;
  }
  if (ids.nhdId) {
    const row = await ctx.db
      .query('waterBodies')
      .withIndex('by_nhd_id', (q) => q.eq('nhdId', ids.nhdId))
      .first();
    if (row) return row;
  }
  if (ids.threeDhpId) {
    const row = await ctx.db
      .query('waterBodies')
      .withIndex('by_three_dhp_id', (q) => q.eq('threeDhpId', ids.threeDhpId))
      .first();
    if (row) return row;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// A09 backfills — run once on a deployment with rows from before the phase
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Mint a `subAreaKey` for every sub-area that lacks one, and a `fetchProfileM` for every one that
 * has none (A09 / D93). Every insert path since A09 writes both; this is for the 128 rows that
 * predate it. Idempotent — a keyed row is untouched, so a re-run mints nothing.
 * `pnpm exec convex run subAreas:mintSubAreaKeys`.
 */
export const mintSubAreaKeys = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('waterBodySubAreas')
      .paginate({ cursor: cursor ?? null, numItems: 50 });
    let keyed = 0;
    let fetched = 0;
    for (const row of page.page) {
      const patch: Partial<Doc<'waterBodySubAreas'>> = {};
      if (row.subAreaKey === undefined) {
        patch.subAreaKey = mintSubAreaKey();
        keyed++;
      }
      if (row.fetchProfileM === undefined) {
        const fetch = fetchProfileMeters(row.polygon as unknown as Polygon | MultiPolygon);
        if (fetch) {
          patch.fetchProfileM = fetch;
          fetched++;
        }
      }
      if (Object.keys(patch).length > 0) await ctx.db.patch(row._id, patch);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.subAreas.mintSubAreaKeys, {
        cursor: page.continueCursor,
      });
    }
    return { scanned: page.page.length, keyed, fetched, isDone: page.isDone };
  },
});

/**
 * Seed the `reportSubAreas` join from the stamps reports already carry (A09). Pages the report table
 * once; a report with no bay writes nothing, and one that already has its rows is a no-op through
 * `syncReportSubAreas`, so the pass is idempotent. The stamps themselves are trusted as they stand
 * — Champlain's restamp already ran under A02 — and the next redraw on any lake recomputes them.
 * `pnpm exec convex run subAreas:backfillReportSubAreas`.
 */
export const backfillReportSubAreas = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query('reports')
      .paginate({ cursor: cursor ?? null, numItems: Math.min(500, Math.max(1, batchSize ?? 200)) });
    let inserted = 0;
    let withBay = 0;
    for (const report of page.page) {
      const members = memberSubAreaIds(report);
      if (members.length === 0) continue;
      withBay++;
      inserted += (await syncReportSubAreas(ctx, report, members)).inserted;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.subAreas.backfillReportSubAreas, {
        cursor: page.continueCursor,
        ...(batchSize !== undefined ? { batchSize } : {}),
      });
    }
    return { scanned: page.page.length, withBay, inserted, isDone: page.isDone };
  },
});

/**
 * Skates read per bay for the admin card's mouth-line count (A09). A bound on the read, not on the
 * answer: a bay with more than this many skates in one season reads as "200+", which is the honest
 * shape of a take-bounded count (D5) and far past the point where the count changes a decision.
 */
const MOUTH_LINE_SCAN_CAP = 200;

/**
 * **The admin card, per bay** (A09): this season's skates that ran past the mouth line, the derived
 * depth and when it was derived against when the outline last moved, and the stored fetch profile.
 * Beside the redraw control in `/admin/water/$id`, because a bay's seaward edge is a judgment a
 * skater can prove wrong by skating past it, and this is where the evidence collects. Nothing here
 * is automatic — a mouth line that moves on its own is a boundary nobody can reason about.
 *
 * Moderator-gated like every operator read; bounded per bay by `MOUTH_LINE_SCAN_CAP` on the
 * season-scoped `by_sub_area_start_time` index.
 */
export const adminStatsForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const season = seasonOf(Date.now());
    const from = seasonStartMs(season);
    const to = seasonEndMs(season);
    const out: Record<
      string,
      {
        leftSubAreaCount: number;
        leftSubAreaTruncated: boolean;
        skatesCount: number;
        subAreaKey?: string;
        fetchProfileM?: number[];
        maxDepthM?: number;
        maxDepthSource?: string;
        depthUnderstatesMax?: boolean;
        depthDerivedAt?: number;
        geometryUpdatedAt?: number;
      }
    > = {};
    for (const bay of await subAreasForBody(ctx, waterBodyId)) {
      const skates = await ctx.db
        .query('gpsActivities')
        .withIndex('by_sub_area_start_time', (q) =>
          q.eq('subAreaId', bay._id).gte('startTime', from).lt('startTime', to),
        )
        .take(MOUTH_LINE_SCAN_CAP + 1);
      // One past the cap, so exactly the cap is a whole count (B01-3c).
      const truncatedSkates = skates.length > MOUTH_LINE_SCAN_CAP;
      // A held watch skate is its owner's alone (B09 §4.1): counted once it's on a posted report.
      const counted = skates.slice(0, MOUTH_LINE_SCAN_CAP).filter((s) => !isHeldWatchSkate(s));
      out[bay._id] = {
        leftSubAreaCount: counted.filter((s) => s.leftSubArea === true).length,
        leftSubAreaTruncated: truncatedSkates,
        skatesCount: counted.length,
        ...(bay.subAreaKey !== undefined ? { subAreaKey: bay.subAreaKey } : {}),
        ...(bay.fetchProfileM !== undefined ? { fetchProfileM: bay.fetchProfileM } : {}),
        ...(bay.maxDepthM !== undefined ? { maxDepthM: bay.maxDepthM } : {}),
        ...(bay.maxDepthSource !== undefined ? { maxDepthSource: bay.maxDepthSource } : {}),
        ...(bay.depthUnderstatesMax !== undefined
          ? { depthUnderstatesMax: bay.depthUnderstatesMax }
          : {}),
        ...(bay.depthDerivedAt !== undefined ? { depthDerivedAt: bay.depthDerivedAt } : {}),
        ...(bay.geometryUpdatedAt !== undefined
          ? { geometryUpdatedAt: bay.geometryUpdatedAt }
          : {}),
      };
    }
    return out;
  },
});

/**
 * Schedule a re-stamp for every parent that has a sub-area (A09) — the one-off that tags the rows
 * from before the phase. Every writer stamps at write from A09 on, and a redraw re-stamps its lake,
 * but nothing else ever would: the put-ins, tracks and features on the 22 parents that predate A09
 * would sit untagged until each lake happened to be edited, and until then the bay view's access
 * list would be empty, a bay report would be banded from its shoreline point instead of its launch,
 * and the admin card would count no skates. Distinct parents are collected from the sub-area table
 * (128 rows) so a lake with forty-eight bays schedules one sweep, not forty-eight.
 * `pnpm exec convex run subAreas:restampAllParents`.
 */
export const restampAllParents = internalMutation({
  args: {},
  handler: async (ctx) => {
    const parents = new Set<Id<'waterBodies'>>();
    for (const row of await ctx.db.query('waterBodySubAreas').collect()) {
      parents.add(row.waterBodyId);
    }
    for (const waterBodyId of parents) await scheduleRestamp(ctx, waterBodyId);
    return { parents: parents.size };
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// A09 PR 2 — the depth lane's two ends: what the export reads, what the load writes
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Every live bay with what `scripts/bathymetry export-bay-depths` needs to clip its parent's survey:
 * our own key, the parent's Convex id (which the join file already names), the outline, and when
 * the outline last moved — the snapshot the loader is refused against.
 * `pnpm exec convex run subAreas:exportForDepths` from the script; 128 rows, ~2 MB of polygons.
 */
export const exportForDepths = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query('waterBodySubAreas').collect();
    const out: {
      subAreaId: Id<'waterBodySubAreas'>;
      subAreaKey: string;
      waterBodyId: Id<'waterBodies'>;
      name: string;
      polygon: unknown;
      geometryUpdatedAt?: number;
    }[] = [];
    // Parents read once each: Winnipesaukee's polygon read forty-eight times, once per bay, put
    // this query at 15 of the 16 MB read limit on its first run.
    const parentListed = new Map<Id<'waterBodies'>, boolean>();
    for (const row of rows) {
      if (row.removedAt !== undefined) continue;
      // A bay without a key predates `mintSubAreaKeys` — run that first; the loader matches on the key.
      if (row.subAreaKey === undefined) continue;
      let listed = parentListed.get(row.waterBodyId);
      if (listed === undefined) {
        const parent = await ctx.db.get(row.waterBodyId);
        listed = parent !== null && isListed(parent);
        parentListed.set(row.waterBodyId, listed);
      }
      if (!listed) continue;
      out.push({
        subAreaId: row._id,
        subAreaKey: row.subAreaKey,
        waterBodyId: row.waterBodyId,
        name: row.name,
        polygon: row.polygon,
        ...(row.geometryUpdatedAt !== undefined
          ? { geometryUpdatedAt: row.geometryUpdatedAt }
          : {}),
      });
    }
    return out;
  },
});

/**
 * Load derived bay depths (A09 PR 2) — the only writer of `waterBodySubAreas.maxDepthM`.
 *
 * Each row is matched on **our own key**, not the Convex id: the id is what the export read a
 * moment ago, the key is what survives everything. Three refusals, all named on the result rather
 * than thrown, so a batch of a hundred lands its ninety-nine:
 *
 * - **`geometry_moved`** — the bay's `geometryUpdatedAt` is not the one the export saw. A row
 *   echoes back the stamp it was derived against and the loader demands equality, so a redraw
 *   between export and load is refused *whatever the clocks say*. The first cut compared the
 *   server's stamp against a snapshot time taken on the CLI host with a strict `>`, and Greptile
 *   was right that a host clock running ahead — or a redraw landing in the same millisecond — would
 *   have let a depth for the old outline through. A version check has no clock in it.
 * - **`implausible`** — non-positive, non-finite, or past `MAX_PLAUSIBLE_DEPTH_M`, the same cap the
 *   water-body depth mutations enforce at their own persistence boundary. The export applies the
 *   tighter agency backstop first; this is the floor under any caller.
 * - **`not_found`** — the key finds nothing (delisted keys still resolve; a missing one is a bad file).
 *
 * `dryRun` reports without writing.
 */
export const setDerivedDepth = internalMutation({
  args: {
    rows: v.array(
      v.object({
        subAreaKey: v.string(),
        maxDepthM: v.number(),
        understatesMax: v.boolean(),
        /** The bay's `geometryUpdatedAt` as the export saw it — absent when the outline never moved. */
        geometryUpdatedAt: v.optional(v.number()),
      }),
    ),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { rows, dryRun }) => {
    const now = Date.now();
    let written = 0;
    const refused: {
      subAreaKey: string;
      reason: 'not_found' | 'geometry_moved' | 'implausible';
    }[] = [];
    for (const row of rows) {
      const bay = await ctx.db
        .query('waterBodySubAreas')
        .withIndex('by_sub_area_key', (q) => q.eq('subAreaKey', row.subAreaKey))
        .unique();
      if (!bay) {
        refused.push({ subAreaKey: row.subAreaKey, reason: 'not_found' });
        continue;
      }
      if (bay.geometryUpdatedAt !== row.geometryUpdatedAt) {
        refused.push({ subAreaKey: row.subAreaKey, reason: 'geometry_moved' });
        continue;
      }
      if (
        !(row.maxDepthM > 0) ||
        !Number.isFinite(row.maxDepthM) ||
        row.maxDepthM > MAX_PLAUSIBLE_DEPTH_M
      ) {
        refused.push({ subAreaKey: row.subAreaKey, reason: 'implausible' });
        continue;
      }
      if (dryRun !== true) {
        await ctx.db.patch(bay._id, {
          maxDepthM: row.maxDepthM,
          maxDepthSource: 'state_agency',
          depthUnderstatesMax: row.understatesMax,
          depthDerivedAt: now,
          updatedAt: now,
        });
      }
      written++;
    }
    return { written, refused, dryRun: dryRun === true };
  },
});
