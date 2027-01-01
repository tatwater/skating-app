/**
 * Water-body functions.
 *
 * Canonical (OSM/NHD) bodies arrive via the internal `importCanonical` upsert (D14/D48) and
 * are auto-listed. User-created bodies are **auto-visible then reviewed-after** (D37):
 * `create` writes a `pending` body immediately (still listed), and a moderator later resolves
 * it via `approve`. Admins can `remove`/`restore` any body — a reversible soft-delist (D48).
 * Whether a body shows on the public map is the derived `listed` boolean (see `./lib/listing`) —
 * an unlisted body simply has no rows in the A01 cell index, so it can't be reached from the map at
 * all (see `./lib/cellIndex` and `plans/phases/A01-read-path-durability.md`).
 */

import {
  ANALYTICS_COUNTS,
  type BodyNames,
  bboxIntersects,
  belongsInCorpus,
  bodiesCoveringPoint,
  bodyAliasesFor,
  bodySearchTextFor,
  CLAIM_SOURCES,
  CONFIDENCE_LEVELS,
  type CorpusTaskDecision,
  type CronReport,
  canOverwriteElevation,
  classifyDedup,
  composeNameClaims,
  containedFraction,
  cronReportOf,
  DEPTH_SOURCE_RANK,
  DEPTH_SOURCES,
  type DedupClassification,
  type DedupReason,
  type DedupShape,
  type DepthSource,
  distinctNameClaims,
  ELEVATION_SOURCES,
  effectiveStates,
  externalIdFits,
  followMergeRedirects,
  type IdMatch,
  isActive,
  isAdvisoryReviewReason,
  isKnownStateCode,
  isMeasuredDepthSource,
  isMinor,
  isPlausibleElevationM,
  isPlausibleMeanWindMps,
  isPlausibleStrongWindHours,
  isPlausibleWindRose,
  isUndefinedSubdivision,
  isWetlandClass,
  KNOWN_STATE_CODES,
  type LadderMoves,
  type LakeCandidate,
  type LatLng,
  MAX_EXTERNAL_ID_CHARS,
  MAX_MODERATOR_ALIAS_CHARS,
  MAX_MODERATOR_ALIASES,
  MAX_MODERATOR_TOWNS,
  MAX_PLAUSIBLE_DEPTH_M,
  MAX_REFERENCE_LINKS,
  MAX_SUGGESTED_SAMPLE_POINTS,
  type MapRowFields,
  type MergeListSide,
  MIN_FETCH_CLAUSE_M,
  MIN_VISIBLE_ZOOM_FLOOR,
  matchDepthSource,
  matchedAliasOf,
  mergedModeratorLists,
  type NameClaim,
  nameTooLong,
  pathToBody,
  placeAsks,
  placeReads,
  pointInPolygon,
  polygonBBox,
  primaryReviewReason,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  REVIEW_REASONS,
  type RemovalReason,
  type ReviewReason,
  rankLakes,
  reactivatesOnEvidence,
  referenceLinkError,
  resolveUpsert,
  SATELLITE_IMAGERY_MODES,
  SCOPE_ALL,
  sameJson,
  satelliteImageryAvailable,
  standingOf,
  stateOfSubdivision,
  storedDepthSource,
  townName,
  WATER_BODY_CLASSES,
} from '@skating/core';
import type { WithoutSystemFields } from 'convex/server';
import { ConvexError, type Infer, v } from 'convex/values';
import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { failedAttempt } from './lib/attempts';
import {
  type AuditEntry,
  type AuditReasonOrText,
  checkedReason,
  composed,
  isUndoing,
  snapshotDoc,
  writeAudit,
  writeSnapshot,
} from './lib/audit';
import { requireCapability, requireContributor, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import {
  type LakePlaceNames,
  markGeoStale,
  outlineStamp,
  placeNamesFor,
  refreshPinnedFacts,
} from './lib/bodyGeo';
import { queueLibraryRefresh, stampChanged } from './lib/bodyLibrary';
import { bodyNamesRow, setNamesAllowance } from './lib/bodyNames';
import { syncWaterBodyShapeDiff } from './lib/bodyShapes';
import { recomputeBodySummary } from './lib/bodySummary';
import { syncWaterBodyCells, WATER_BODY_LADDER } from './lib/cellIndex';
import { hydrateRanked, rankCandidates, scanCells } from './lib/cellScan';
import { hasContourCoverage } from './lib/contourCoverage';
import { schedulePassResync } from './lib/corpusPass';
import {
  decideTask,
  evidenceOf,
  goneBecause,
  isTaskReason,
  keepMissedPairs,
  leaveBodyTasks,
  openTaskBatch,
  rankFollowsScore,
  settleOrphanOnReclass,
  syncBodyTasks,
} from './lib/corpusTasks';
import { inboxDecisionResult } from './lib/decisionResult';
import { DEDUP_GROUP_CAP } from './lib/dedupQueue';
import {
  CANONICAL_SOURCES,
  GEOMETRY_SOURCES,
  PUBLIC_ACCESS_VERDICTS,
  REMOVAL_REASONS,
  WATER_BODY_SOURCES,
} from './lib/enums';
import type { FoldRecord } from './lib/foldUndo';
import {
  listedBodiesMeetingBox,
  METERS_PER_DEG_LAT,
  type NearCoord,
  vouchedNearest,
} from './lib/geoNear';
import { markHolders } from './lib/geoStale';
import { closeFlagsUnder } from './lib/inboxFlags';
import {
  bodySource,
  decideItem,
  fileMember,
  flagSource,
  inboxBatch,
  itemToDecide,
  refreshItemTab,
  rekey,
  reopenItem,
  requestSource,
} from './lib/inboxItems';
import {
  assertInboxVerb,
  DECIDED_REFUSAL,
  OWN_FILING_REFUSAL,
  ownDrawingRefusal,
} from './lib/inboxRules';
import { lakeTimeZone } from './lib/lakeTimeZone';
import { landmarksForBody, repointLandmarksOnMerge } from './lib/landmarkRows';
import { assertListUnchanged, listChangedRefusal } from './lib/listCas';
import { isListed } from './lib/listing';
import { mapRowFor, mapRowOf, mapRowOfRow, syncMapRowOfBody } from './lib/mapRows';
import {
  MERGE_TOO_BIG,
  type MergeCost,
  mergeLoadOf,
  RETARGET_CAP,
  SAFETY,
  THRESHOLDS,
  TX_LIMITS,
} from './lib/mergeLoad';
import { enqueueModeratorDecision } from './lib/notificationQueue';
import { OPEN_FLAG_STATUSES } from './lib/openFlags';
import { reasonFor } from './lib/peopleCan';
import { ReadBudget } from './lib/readBudget';
import {
  affords,
  asItem,
  type ItemBudget,
  MiB,
  mirrorFailure,
  runIsolated,
} from './lib/recurringWork';
import { takeCapped } from './lib/scan';
import { rescoreKeepingRichness, richnessFor, scoreFields, zoomSortKey } from './lib/scoring';
import { activateBody, demoteBody, transitionStanding } from './lib/standing';
import { UNDO_POLICY } from './lib/undoPolicy';
import { UNMERGING_REFUSAL, unmergeRunningOn } from './lib/unmergeState';
import { bbox, geoJson, latLng, literals } from './lib/validators';
import {
  CHORD_REDERIVES_PER_LOAD_LINE,
  chordLoadRefusal,
  chordRederivationsOf,
  reclipSubAreasToParent,
  refitRowOf,
  repointSubAreasOnMerge,
  scheduleRestamp,
  subAreasForBody,
  syncCellsForParent,
} from './subAreas';

/**
 * Viewport read budget (A01). These are **product** numbers now, not safety numbers.
 *
 * The old two-tier scheme (a centroid prefilter over the viewport plus a small margin, plus a scan
 * of every `isLarge` body) had a genuine no-gap invariant, but its cost was governed by constants
 * measured live against the 9,967-body Vermont corpus — and Phase 02b then grew that corpus to
 * ~116k without anyone re-measuring. The ladder-grid index removes the coupling entirely: reads
 * scale with what's *on screen*, not with how big the query rectangle or the corpus is.
 *
 * Worst case, one walk reads `CELL_ROW_SCAN_BUDGET` cell rows + one hydrating read per *distinct
 * candidate* (also ≤ `CELL_ROW_SCAN_BUDGET`, since a candidate comes from a row) — ~3,000 against
 * Convex's 4,096 cap, with the geometry (§theorems 1–2) keeping real viewports orders of magnitude
 * below that. (The map reads it a tile at a time, `mapTiles.mapTile`, B01-3x.)
 */
/** How many bodies to hand the map. Purely a render budget: at dense z13–14 viewports across the
 *  Phase-02b corpus the old 256 was visibly short, and MapLibre is comfortable with ~1k small
 *  polygons. Truncation keeps the *most prominent* bodies and is logged, never silent (D5). */
const DEFAULT_VIEWPORT_LIMIT = 1000;
/**
 * Cells one rung may contribute — an *absurdity* guard, not a tight bound. A square viewport at its
 * own zoom covers ≤ 4 cells at any rung (property-tested), but a real map is many tiles wide: a
 * 3840px-wide window spans ~15 tiles, so its finest rung covers ~150 cells. Those are empty-or-tiny
 * index lookups and cost almost nothing. What this catches is the incoherent case — a 1°-wide
 * viewport claiming zoom 14, which would want ~2,000 cells — where we skip the rung and say so.
 */
const MAX_CELLS_PER_LEVEL = 256;
/**
 * Total cells one read may look up across all rungs. Spent a **whole rung at a time** — see the
 * plan walk in `lib/cellScan.ts` for why a partial rung is the one truncation with no honest
 * story to tell.
 */
const CELL_SCAN_BUDGET = 512;
/** Pending user-created bodies shown in the moderator review queue at once. */
const REVIEW_QUEUE_CAP = 500;
/** Total cell rows one read may scan. Rows are also what bounds hydration (one `db.get` per distinct
 *  candidate row at most), so the worst case is 512 lookups + 1,500 rows + ≤1,500 hydrating gets ≈
 *  3,000 document reads against Convex's 4,096 cap. */
const CELL_ROW_SCAN_BUDGET = 1500;
/**
 * Rows held in reserve for each not-yet-scanned cell, so a dense early cell can't spend the row
 * budget before the walk reaches the rest of the viewport (Greptile PR #27). It is a *floor*, not a
 * ration: a cell still takes everything it wants whenever the budget is ample, which is every real
 * viewport measured. Four because that's what theorem 2 bounds a body's own-rung footprint to — a
 * cell that yields four rows has said something about what's there, and a whole neighborhood of the
 * map going blank is a worse failure than a slightly shallower read of one dense cell.
 */
const MIN_ROWS_PER_CELL = 4;

/**
 * **A body's `states`: the producer's region answer, and nothing else** (D266).
 *
 * The merge computes them per body with the one region rule (`@skating/core`'s `createReach`): the
 * states of the loaded towns holding at least 25 m of its shoreline. That answer is the
 * only source. The OSM lane's `--state` tag — "this batch came from Vermont" — used to stand in when
 * a record carried none, and it stamped seven bodies in Quebec, Pennsylvania and New Jersey with a
 * state they are not in; there is no tag any more, and no fallback of any kind.
 *
 * - `undefined` — the producer computed no region answer (no town boundaries were loaded when it
 *   ran). That is a broken artifact, not a body in no state, so the batch **throws** and nothing in
 *   it is written; treating it as "in no state" would turn a missing layer into a whole corpus
 *   refused as out of region.
 * - `[]` — the boundaries were loaded and the body reaches into none: **out of region**. A new one
 *   is not inserted; one already stored keeps the states it has (no import relabels a body out of
 *   the map) and is named in the import's summary for a person to decide.
 * - a list — authoritative; it replaces. A code outside the five loaded states throws.
 */
function regionStatesOf(item: { externalId: string; states?: string[] }): string[] {
  if (item.states === undefined) {
    throw new ConvexError(
      `Body ${item.externalId} carries no states: the producer ran without the town boundaries, so ` +
        'it never decided whether the body is in region. Rebuild the merge with them loaded; ' +
        'nothing in this batch was written.',
    );
  }
  for (const code of item.states) {
    if (!isKnownStateCode(code)) {
      throw new ConvexError(
        `Unknown state code: ${code}. Expected one of: ${KNOWN_STATE_CODES.join(', ')}.`,
      );
    }
  }
  return [...new Set(item.states)].sort();
}

/**
 * A canonical body as prepared by the ETL — **keyed by its catalog ids, not by `(source,
 * externalId)`** (A07a / D93).
 *
 * The ids are what changed. `externalId` is still carried and still written, because the contour
 * tiles are stamped with it and D93 keeps it in step for one full campaign before retiring it — but
 * it is no longer how a row is found. A merged record can hold three catalog ids at once, and the
 * pair `(source, externalId)` can only express one of them, which is why an NHD feature used to
 * insert a duplicate of every OSM body we already held.
 *
 * **At least one catalog id must be present.** `resolveUpsert` refuses a feature carrying none —
 * it cannot be upserted, only counted as a drop — and the mutation surfaces that as a conflict
 * rather than inventing an identity for it.
 */
const canonicalBody = v.object({
  source: literals(CANONICAL_SOURCES), // osm | nhd | 3dhp — never user (D14)
  externalId: v.string(),
  /**
   * The catalog ids this record carries. **All optional, at least one required** — enforced by
   * `resolveUpsert` rather than by the validator, because "which of these three" is a rule with a
   * reason attached and a validator can only say `false`.
   */
  osmId: v.optional(v.string()),
  nhdId: v.optional(v.string()),
  threeDhpId: v.optional(v.string()),
  /** Proposes, never decides — see the schema note and `GNIS_IS_NOT_AN_UPSERT_KEY`. */
  gnisId: v.optional(v.string()),
  /** Whose outline this is (D92). Absent means "the same as `source`". */
  geometrySource: v.optional(literals(GEOMETRY_SOURCES)),
  name: v.string(),
  type: literals(WATER_BODY_CLASSES),
  /**
   * The states this body is in — **computed by the producer's region rule (D266), and required.**
   * Absent throws (the producer ran without boundaries); empty is out of region — see
   * `regionStatesOf`. Optional in the validator only so the refusal can say why.
   *
   * **This field was missing from this validator while the ETL emitted it**, which is a wire break
   * rather than an omission: Convex object validators are exact, so every batch of a merged load
   * would have been rejected outright. And adding the field alone was not enough — the handler
   * ignored it and wrote `unionState(existing.states, state)` from a CLI flag a single-pass load does
   * not have, which would have produced 27,000 rows with no state at all and silently broken every
   * regional filter in the app.
   */
  states: v.optional(v.array(v.string())),
  polygon: geoJson,
  bbox,
  centroid: latLng, // the on-water representative point (D48)
  surfaceAreaSqM: v.optional(v.number()),
  /** The area the admission decision was made on — see the schema note on `sourceAreaSqM`. */
  sourceAreaSqM: v.optional(v.number()),
  /** Share of the outline inside our five states, `[0, 1]` — see the schema note. */
  inRegionFraction: v.optional(v.number()),
  /** Per-attribute agreement between the catalogs (D110) — see the schema note. */
  confidence: v.optional(
    v.object({
      name: literals(CONFIDENCE_LEVELS),
      polygon: literals(CONFIDENCE_LEVELS),
      cls: literals(CONFIDENCE_LEVELS),
    }),
  ),
  /** Why this body wants a human (D110). Empty is normal and is omitted rather than stored. */
  reviewReasons: v.optional(v.array(literals(REVIEW_REASONS))),
  /**
   * Every publisher's name for this water, winner included, with every catalog publishing each
   * spelling from B01-7a — see the schema note on `nameClaims`.
   */
  nameClaims: v.optional(
    v.array(
      v.object({
        source: literals(CLAIM_SOURCES),
        value: v.string(),
        sources: v.optional(v.array(literals(CLAIM_SOURCES))),
      }),
    ),
  ),
  /**
   * Every catalog's class for this water (B01-3d), with each catalog's own token and area from
   * B01-7a — see the schema note on `classClaims`.
   */
  classClaims: v.optional(
    v.array(
      v.object({
        source: literals(CLAIM_SOURCES),
        value: literals(WATER_BODY_CLASSES),
        token: v.optional(v.string()),
        areaSqM: v.optional(v.number()),
      }),
    ),
  ),
  /**
   * The catalogs that refused this water outright (B01-7a) — see the schema note on
   * `classRefusals`. The validator is exact, so a loader that sends it before this deploys is
   * refused: the deploy comes first.
   */
  classRefusals: v.optional(
    v.array(
      v.object({
        source: literals(CLAIM_SOURCES),
        token: v.string(),
        areaSqM: v.optional(v.number()),
        /** The refusal's basis and the name rule's word (B01-7b, D330) — see the schema note. */
        basis: v.optional(v.union(v.literal('catalog'), v.literal('name'))),
        word: v.optional(v.string()),
      }),
    ),
  ),
  /**
   * The features the merge folded into this body as one catalog's duplicates (B01-7a) — see the
   * schema note on `absorbedFeatures`. Accepted here so the campaign that first carries it is not
   * refused; the import stores it once `importCanonical` spreads it.
   */
  absorbedFeatures: v.optional(
    v.array(
      v.object({
        source: literals(CLAIM_SOURCES),
        externalId: v.string(),
        areaSqM: v.number(),
      }),
    ),
  ),
  /**
   * The merge's overlap partners as catalog ids (B01-7b, D320) — see the schema note on
   * `duplicateOf`. Accepted here so the campaign that first carries it is not refused (the validator
   * is exact, so the deploy comes first); the import resolves and flags the pairs once
   * `importCanonical` reads it (B01-7b's Duplicates server).
   */
  duplicateOf: v.optional(
    v.array(
      v.object({
        osmId: v.optional(v.string()),
        nhdId: v.optional(v.string()),
        threeDhpId: v.optional(v.string()),
      }),
    ),
  ),
  // A genuinely-interior point + the D85 shape stats, measured by the ETL on the source geometry
  // before it was simplified. All optional: a body whose geometry defeats one of them still loads.
  interiorPoint: v.optional(latLng),
  shorelineM: v.optional(v.number()),
  longAxisM: v.optional(v.number()),
  longAxisBearingDeg: v.optional(v.number()),
  shortAxisM: v.optional(v.number()),
  fetchProfileM: v.optional(v.array(v.number())),
});

/**
 * The A06c shape stats as a patch fragment, `undefined` for anything the ETL couldn't measure.
 *
 * **Spread explicitly into both the insert and the update**, rather than relying on `...item`:
 * `importCanonical` patches a named field list on purpose (that discipline is what lets depth,
 * `curatedBoost` and the review/removal state survive a re-import), so a new field that isn't named
 * here simply never lands — silently, and only visibly as a column of blanks weeks later.
 *
 * Written as explicit `undefined`s rather than omitted keys so a re-import *clears* a stat the new
 * geometry can no longer support. A stale shoreline beside a fresh outline is worse than none.
 */
function shapeFields(item: {
  interiorPoint?: LatLng;
  shorelineM?: number;
  longAxisM?: number;
  longAxisBearingDeg?: number;
  shortAxisM?: number;
  fetchProfileM?: number[];
}) {
  return {
    interiorPoint: item.interiorPoint,
    shorelineM: item.shorelineM,
    longAxisM: item.longAxisM,
    longAxisBearingDeg: item.longAxisBearingDeg,
    shortAxisM: item.shortAxisM,
    fetchProfileM: item.fetchProfileM,
  };
}

/**
 * What the **merge** knew and the loader used to discard (A07a audit).
 *
 * Written as explicit `undefined`s rather than omitted keys, for the same reason `shapeFields` is:
 * a re-import must be able to *clear* a value the new evidence no longer supports. A stale
 * `confidence: high` beside a body whose second catalog just disappeared is worse than none, and a
 * stale `reviewReasons` would keep a moderator looking at a conflict that has since resolved.
 *
 * **The one asymmetry is `sourceAreaSqM`.** It is an area, and the D91 floor is decided on it, so
 * clearing it silently moves a body from "admitted at 1.0001 acres" to "unknown area" — which
 * `pruneBelowAreaFloor` treats as a keep. That is the safe direction, and it is the direction the
 * prune already takes for an unknown area, so the explicit `undefined` is correct here too.
 */
function mergeFields(
  item: {
    sourceAreaSqM?: number;
    inRegionFraction?: number;
    confidence?: { name: string; polygon: string; cls: string };
    reviewReasons?: string[];
  },
  honored: HonoredReasons = { reasons: item.reviewReasons as ReviewReason[] | undefined },
) {
  const reasons = honored.reasons;
  return {
    sourceAreaSqM: item.sourceAreaSqM,
    inRegionFraction: item.inRegionFraction,
    confidence: item.confidence as Doc<'waterBodies'>['confidence'],
    reviewReasons: reasons as Doc<'waterBodies'>['reviewReasons'],
    // Derived here rather than sent, so the stored scalar cannot disagree with the array it indexes
    // — two spellings of one fact is how a queue starts missing rows nothing can see are missing.
    reviewReason: primaryReviewReason(reasons),
    // Only when the honoring rule ran on a stored body: an insert has nothing settled to keep.
    ...('settled' in honored ? { reviewSettled: honored.settled } : {}),
  };
}

/** The incoming reasons after the honoring rule, and what it did to the stored settles (D306). */
type HonoredReasons = {
  reasons: ReviewReason[] | undefined;
  settled?: Doc<'waterBodies'>['reviewSettled'];
  held?: number;
  raised?: number;
  /**
   * The spelling a held name *Keep* kept, while the body still shows it: `nameFields` leaves it
   * shown over the record's `name`. Absent when no such settle holds.
   */
  keptName?: string;
  /**
   * The class a held class *Keep* kept, while the body still has it: the import leaves it as the
   * body's class over the record's ranked `type`. Absent when no such settle holds.
   */
  keptClass?: Doc<'waterBodies'>['type'];
};

/**
 * **A settled question holds until its evidence changes** (B01-7a, D306): the import's half of the
 * settle. Each incoming reason a moderator settled on this body is compared, by core's one rule
 * (`reviewEvidence`, through `evidenceOf`), against the evidence the body will carry once this record
 * lands — the record's catalog names, its class claims or, from an older loader that sends none, the
 * stored ones it keeps. The same evidence **holds** the settle: the reason is dropped (`held`), and
 * no task files. Different evidence **asks again**: the reason stays and its settle entry goes
 * (`raised`), so the task files anew. A settle made on *not recorded* evidence is asked again by the
 * first campaign that records it — once, since the settle that follows is made on what it brought.
 *
 * A settle whose reason the record doesn't raise is kept: the question is quiet, not answered
 * differently, and a later campaign that raises it again is held to it.
 *
 * **A held name *Keep* holds its spelling too** (`keptName`). The name evidence is the distinct
 * spellings alone, so a campaign whose ranking now prefers another of the same spellings is held,
 * and without this its `name` would replace the one the moderator kept. Only while the body still
 * shows the kept spelling: the import declines to overwrite a Keep, it never restores one a later
 * write (a Body console rename, or its clear) has replaced.
 *
 * **A held class *Keep* holds its class the same way** (`keptClass`): the class evidence is the claims
 * with their tokens, so a campaign whose ranking now picks another class from the same claims is held,
 * and without this its `type` would replace the class the moderator kept while the question read as
 * settled (D306: never asked again). Only while the body still has the kept class.
 */
function honorSettled(
  existing: Doc<'waterBodies'>,
  item: {
    reviewReasons?: string[];
    nameClaims?: { source: string; value: string }[];
    classClaims?: NonNullable<Doc<'waterBodies'>['classClaims']>;
    duplicateOf?: NonNullable<Doc<'waterBodies'>['duplicateOf']>;
    absorbedFeatures?: NonNullable<Doc<'waterBodies'>['absorbedFeatures']>;
    bbox?: Doc<'waterBodies'>['bbox'];
    surfaceAreaSqM?: number;
  },
): HonoredReasons {
  const incoming = item.reviewReasons as ReviewReason[] | undefined;
  const settledBefore = existing.reviewSettled ?? [];
  if (settledBefore.length === 0 || incoming === undefined || incoming.length === 0) {
    return { reasons: incoming, settled: existing.reviewSettled };
  }
  // The evidence as it will be stored: `nameFields` keeps only the record's catalog claims (a
  // moderator's own is no evidence; folding its repeated spellings changes no spelling), and the
  // class claims go through `classClaimFields` itself — one claim a catalog, bounded, the stored
  // ones kept when the record sends none. A settle is made on the stored claims, so comparing it
  // with the record's raw list would ask again, every campaign, any body whose record carries two
  // claims from one catalog.
  const after = {
    nameClaims: item.nameClaims as Doc<'waterBodies'>['nameClaims'],
    classClaims: classClaimFields(item).classClaims ?? existing.classClaims,
    // The duplicate reasons' evidence (B01-7b, GR10): the record's partners and folded-in features,
    // or — from an older loader that sends neither — the stored ones it keeps.
    duplicateOf: duplicateOfFields(item).duplicateOf ?? existing.duplicateOf,
    absorbedFeatures: absorbedFeatureFields(item).absorbedFeatures ?? existing.absorbedFeatures,
    // An orphan bay's (GR10): the outline as this record will store it — its box and area — so a
    // settled bay holds until its outline moves, rather than reading *unrecorded* every campaign.
    bbox: item.bbox ?? existing.bbox,
    surfaceAreaSqM: item.surfaceAreaSqM ?? existing.surfaceAreaSqM,
  };
  const reasons: ReviewReason[] = [];
  const dropped = new Set<ReviewReason>();
  let held = 0;
  let keptName: string | undefined;
  let keptClass: Doc<'waterBodies'>['type'] | undefined;
  for (const reason of incoming) {
    const entry = settledBefore.find((s) => s.reason === reason);
    if (entry === undefined || !isTaskReason(reason)) {
      reasons.push(reason);
    } else if (entry.evidence === evidenceOf(reason, after)) {
      held++;
      if (entry.keptName !== undefined && entry.keptName === existing.name) {
        keptName = entry.keptName;
      }
      if (entry.keptClass !== undefined && entry.keptClass === existing.type) {
        keptClass = entry.keptClass;
      }
    } else {
      reasons.push(reason);
      dropped.add(reason);
    }
  }
  const settled = settledBefore.filter((s) => !dropped.has(s.reason));
  return {
    reasons: reasons.length > 0 ? reasons : undefined,
    settled: settled.length > 0 ? settled : undefined,
    held,
    raised: dropped.size,
    ...(keptName !== undefined ? { keptName } : {}),
    ...(keptClass !== undefined ? { keptClass } : {}),
  };
}

/**
 * The catalogs' refusals as the import stores them (B01-7a, D307): a record's list replaces the
 * stored one, `[]` clears it, and a record without the field (an older loader's) keeps what's stored.
 * Bounded as the class claims are.
 */
function classRefusalFields(item: {
  classRefusals?: NonNullable<Doc<'waterBodies'>['classRefusals']>;
}): { classRefusals?: Doc<'waterBodies'>['classRefusals'] } {
  if (item.classRefusals === undefined) return {};
  return {
    classRefusals:
      item.classRefusals.length > 0
        ? item.classRefusals
            .slice(0, MAX_CLASS_CLAIMS)
            // The name rule's word is one of a fixed list; capped all the same, as every stored string.
            .map((r) =>
              r.word === undefined ? r : { ...r, word: r.word.slice(0, MAX_REFUSAL_WORD) },
            )
        : undefined,
  };
}

/** The longest name-rule word a refusal stores (B01-7b): the list's longest is 14 (`lobster pounds`). */
export const MAX_REFUSAL_WORD = 32;
/** The most absorbed features a body stores (the producer bounds them; this is the import's cap). */
export const MAX_ABSORBED_FEATURES = 32;

/**
 * The features the merge folded into a body, as the import stores them (B01-7a): a record's list
 * replaces the stored one (`[]` included: *none*, recorded), and a record without the field (an
 * older loader's) keeps what's stored, since absent means *not recorded*. Capped at
 * {@link MAX_ABSORBED_FEATURES}.
 */
function absorbedFeatureFields(item: {
  absorbedFeatures?: NonNullable<Doc<'waterBodies'>['absorbedFeatures']>;
}): { absorbedFeatures?: Doc<'waterBodies'>['absorbedFeatures'] } {
  if (item.absorbedFeatures === undefined) return {};
  return { absorbedFeatures: item.absorbedFeatures.slice(0, MAX_ABSORBED_FEATURES) };
}
// ⚠ `nameClaims` is deliberately NOT here. It belongs to `nameFields`, which merges the incoming
// claims with a moderator's stored pick — and both are spread into the same patch object, with
// `mergeFields` *after*. A copy here would win that spread and silently discard the override on
// every re-import, which is precisely the failure `nameFields` exists to prevent.

/** Why a flag was written, stored per partner beside it (`dedupEvidence`, B01-7b, GR4). */
export type DedupFlagEvidence = { reason: DedupReason; iou?: number };

/**
 * **Write one body's duplicate flag naming `others`** (B01-7b, GR4) — the one shape every flagging
 * path writes: the candidates unioned (a body may already carry another path's — both verdicts are
 * evidence), each named partner's `dedupEvidence` entry written with why it was flagged (the latest
 * path's verdict replaces an older entry for that partner; entries for partners it no longer lists
 * are pruned), and its status raised to `status` — never lowered from `near_certain`. A merged
 * tombstone is never dragged back into the queue. Its Inbox item re-keyed (a drawing's tab follows
 * its overlap, B01-5) and its Corpus tasks synced (its pairs filed, GR1).
 */
async function writeDuplicateFlag(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  others: readonly Id<'waterBodies'>[],
  evidence: DedupFlagEvidence,
  status: 'near_certain' | 'suspected_duplicate',
  /**
   * `sync: false`: the caller syncs the body's tasks itself once it is done writing it (the import
   * stamping a record's partners syncs the record once, after the last), and `written` carries the
   * flag as written for it. `cascade: false`: the partners' own syncs are the caller's too.
   */
  opts: { sync?: false; cascade?: false; written?: (fields: DedupFlagFields) => void } = {},
): Promise<boolean> {
  if (body.dedupStatus === 'merged') return false;
  const named = [...new Set(others)].filter((id) => id !== body._id);
  if (named.length === 0) return false;
  const partners = [...new Set([...(body.duplicateCandidateIds ?? []), ...named])];
  const fresh = new Set<Id<'waterBodies'>>(named);
  const entryFor = (otherId: Id<'waterBodies'>) => ({
    otherId,
    reason: evidence.reason,
    ...(evidence.iou !== undefined ? { iou: evidence.iou } : {}),
  });
  // Each entry keeps its place, a fresh verdict written over it there: a record stamping its
  // partners one at a time must not rotate the list, or the same flags would never read as the same.
  // One entry a partner (the first, should drift have stored two), for a partner still listed.
  const had = new Set<Id<'waterBodies'>>();
  const kept = (body.dedupEvidence ?? []).filter((e) => {
    if (!partners.includes(e.otherId) || had.has(e.otherId)) return false;
    had.add(e.otherId);
    return true;
  });
  const dedupEvidence = [
    ...kept.map((e) => (fresh.has(e.otherId) ? entryFor(e.otherId) : e)),
    ...named.filter((otherId) => !had.has(otherId)).map(entryFor),
  ];
  const patch = {
    dedupStatus: body.dedupStatus === 'near_certain' ? ('near_certain' as const) : status,
    duplicateCandidateIds: partners,
    dedupEvidence,
  };
  // The same flag again (a campaign re-asserting it, the backfill re-run) writes nothing.
  // Compared field by field: a stored object's keys come back in the backend's order, not ours.
  const entryKey = (e: { otherId: string; reason: string; iou?: number }) =>
    `${e.otherId}|${e.reason}|${e.iou ?? ''}`;
  const same =
    patch.dedupStatus === body.dedupStatus &&
    JSON.stringify(patch.duplicateCandidateIds) === JSON.stringify(body.duplicateCandidateIds) &&
    patch.dedupEvidence.map(entryKey).join(',') ===
      (body.dedupEvidence ?? []).map(entryKey).join(',');
  if (same) return false;
  await ctx.db.patch(body._id, patch);
  await rekey(ctx, bodySource(body._id));
  opts.written?.(patch);
  if (opts.sync !== false) {
    await syncBodyTasks(ctx, body._id, {
      body: { ...body, ...patch },
      ...(opts.cascade === false ? { cascade: false as const } : {}),
    });
  }
  return true;
}

/** A body's duplicate flag fields, as `writeDuplicateFlag` writes them. */
export type DedupFlagFields = Pick<
  Doc<'waterBodies'>,
  'dedupStatus' | 'duplicateCandidateIds' | 'dedupEvidence'
>;

/** A partner's catalog ids, as `duplicateOf` carries them (B01-7b). */
export type PartnerIds = { osmId?: string; nhdId?: string; threeDhpId?: string };

/** The most partners one record's stamping resolves: a group is at most six bodies. */
export const MAX_DUPLICATE_OF = DEDUP_GROUP_CAP;

/**
 * The one body a partner's catalog ids name: the first id (OSM, NHD, 3DHP) that resolves to exactly
 * one row — never a row the ids split across, which is a `conflict` the import flags on its own.
 * `null` when none resolves (a partner loading in a later batch, or never).
 *
 * **A tombstone, by the import's own rule** (B01-7b, D331, `followMergeRedirects`): a merged-away row
 * stands for the live body its merge chain ends at only when the partner's ids also name that body
 * itself — so a partner named by the folded half's id and the survivor's own is the survivor, and an
 * id the survivor and its tombstone both hold is one row, not a split. A tombstone named alone is
 * returned as itself, which the stamping drops as merged away (never flagged), as before.
 */
export async function resolvePartner(
  ctx: MutationCtx,
  ids: PartnerIds,
): Promise<Doc<'waterBodies'> | null> {
  // One id at a time, three rows at most (one is the answer; two are one only as a tombstone and its
  // survivor; a third is always a split, so two can't be taken for an answer when more hold the id).
  // A tombstone's merge chain is read too (`liveSurvivorOf`), so a partner named by a merged-away
  // row's id costs its survivor's outline as well.
  if (ids.osmId) {
    const rows = await ctx.db
      .query('waterBodies')
      .withIndex('by_osm_id', (q) => q.eq('osmId', ids.osmId))
      .take(PARTNER_ID_ROWS);
    const found = await partnerAmong(ctx, rows, ids);
    if (found !== null) return found;
  }
  if (ids.nhdId) {
    const rows = await ctx.db
      .query('waterBodies')
      .withIndex('by_nhd_id', (q) => q.eq('nhdId', ids.nhdId))
      .take(PARTNER_ID_ROWS);
    const found = await partnerAmong(ctx, rows, ids);
    if (found !== null) return found;
  }
  if (ids.threeDhpId) {
    const rows = await ctx.db
      .query('waterBodies')
      .withIndex('by_three_dhp_id', (q) => q.eq('threeDhpId', ids.threeDhpId))
      .take(PARTNER_ID_ROWS);
    const found = await partnerAmong(ctx, rows, ids);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Rows `resolvePartner` reads for one id: two can be one body (a tombstone and its survivor), so a
 * third is read to know no other row also holds it — the split the import's own lookup would see.
 */
const PARTNER_ID_ROWS = 3;

/**
 * The row one id's hits (at most {@link PARTNER_ID_ROWS}) stand for, as `resolvePartner` reads them:
 * one row is the answer — a tombstone its survivor, when the partner's ids name that survivor; two
 * rows are one only when one is a tombstone whose chain ends at the other; three are a split. Else
 * `null` (a split: the next id is asked).
 */
async function partnerAmong(
  ctx: MutationCtx,
  rows: Doc<'waterBodies'>[],
  ids: PartnerIds,
): Promise<Doc<'waterBodies'> | null> {
  const [first, second] = rows;
  if (first === undefined) return null;
  if (rows.length > 2) return null;
  if (second === undefined) {
    if (first.mergedIntoId === undefined) return first;
    const survivor = await liveSurvivorOf(ctx, first);
    return survivor !== null && namesBody(ids, survivor) ? survivor : first;
  }
  for (const [tomb, live] of [
    [first, second],
    [second, first],
  ] as const) {
    if (tomb.mergedIntoId === undefined || live.mergedIntoId !== undefined) continue;
    if ((await liveSurvivorOf(ctx, tomb))?._id === live._id) return live;
  }
  return null;
}

/**
 * The live row a tombstone's merge chain ends at, else `null` — the import's walk
 * (`survivorsOfTombstones`): at most {@link IMPORT_MERGE_HOPS} hops, a cycle or a missing row `null`.
 */
async function liveSurvivorOf(
  ctx: MutationCtx,
  tomb: Doc<'waterBodies'>,
): Promise<Doc<'waterBodies'> | null> {
  const seen = new Set<Id<'waterBodies'>>([tomb._id]);
  let at: Doc<'waterBodies'> | null = tomb;
  for (let hops = 0; at !== null && at.mergedIntoId !== undefined; hops++) {
    const next: Id<'waterBodies'> = at.mergedIntoId;
    if (hops >= IMPORT_MERGE_HOPS || seen.has(next)) return null;
    seen.add(next);
    at = await ctx.db.get(next);
  }
  return at === tomb ? null : at;
}

/** Whether a partner's ids name `body` by an id of its own. */
function namesBody(ids: PartnerIds, body: Doc<'waterBodies'>): boolean {
  return (
    (ids.osmId !== undefined && body.osmId === ids.osmId) ||
    (ids.nhdId !== undefined && body.nhdId === ids.nhdId) ||
    (ids.threeDhpId !== undefined && body.threeDhpId === ids.threeDhpId)
  );
}

/**
 * Whether `body` holds a settled `duplicate-candidate` on the evidence it carries now (D306): an
 * entry on `reviewSettled` for the reason whose evidence equals today's (`evidenceOf`, its stored
 * `duplicateOf`). A pair whose **both** halves hold one is not flagged again by the import or the
 * partner backfill (GR3): a moderator called them distinct, or merged and unmerged them, on these
 * facts.
 */
export function holdsDuplicateSettle(
  body: Pick<Doc<'waterBodies'>, 'reviewSettled' | 'duplicateOf'>,
): boolean {
  const entry = (body.reviewSettled ?? []).find((s) => s.reason === 'duplicate-candidate');
  return entry !== undefined && entry.evidence === evidenceOf('duplicate-candidate', body);
}

/** What one record's partner stamping did (B01-7b, GR3). */
export type StampOutcome = 'flagged' | 'alreadyFlagged' | 'held' | 'unresolved';

/**
 * **Flag `body` and the body `partnerIds` names as a pair** (B01-7b, GR3), as the import and the
 * partner backfill both do: the partner resolved by its catalog ids (`resolvePartner`), the pair held
 * when both halves hold a settled `duplicate-candidate` (D306), else each half flagged naming the
 * other (`import-overlap`, the merge's sweep: no IoU on the record), its status raised to
 * `suspected_duplicate`. A partner that is the body itself, merged away or gone is `unresolved`.
 */
export async function stampPartner(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  partnerIds: PartnerIds,
  opts: StampOpts = {},
): Promise<StampOutcome> {
  const partner = await resolvePartner(ctx, partnerIds);
  if (partner === null) return 'unresolved';
  return stampResolvedPair(ctx, body, partner, { reason: 'import-overlap' }, opts);
}

/**
 * How a stamp syncs: by default both halves' tasks are synced as each is flagged. `bodySync: false`
 * leaves the body's to the caller, who syncs it once after its last partner (the import), handed
 * each flag as written (`written`); the partner's sync is then the partner's alone (no cascade: the
 * body's own sync follows).
 */
export type StampOpts = { bodySync?: false; written?: (fields: DedupFlagFields) => void };

/**
 * {@link stampPartner}'s second half, for a caller that resolved both bodies itself (the partner
 * backfill, which carries the merge's IoU): held by a settle on both halves, else both flagged.
 */
export async function stampResolvedPair(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  partner: Doc<'waterBodies'>,
  evidence: DedupFlagEvidence,
  opts: StampOpts = {},
): Promise<StampOutcome> {
  // Only live bodies are flagged as a pair: see `flagAsDuplicates`.
  if (partner._id === body._id || goneBecause(partner) !== null || goneBecause(body) !== null) {
    return 'unresolved';
  }
  if (holdsDuplicateSettle(body) && holdsDuplicateSettle(partner)) return 'held';
  // The body flagged without a sync; the partner's sync files the pair (each half's tasks synced
  // once): its cascade syncs the body, unless the caller syncs the body itself after its last stamp.
  let bodyNow = body;
  const wroteA = await writeDuplicateFlag(
    ctx,
    body,
    [partner._id],
    evidence,
    'suspected_duplicate',
    {
      sync: false,
      written: (fields) => {
        bodyNow = { ...body, ...fields };
        opts.written?.(fields);
      },
    },
  );
  const wroteB = await writeDuplicateFlag(
    ctx,
    partner,
    [body._id],
    evidence,
    'suspected_duplicate',
    opts.bodySync === false ? { cascade: false } : {},
  );
  if (wroteA && !wroteB && opts.bodySync !== false) {
    await syncBodyTasks(ctx, body._id, { body: bodyNow });
  }
  return wroteA || wroteB ? 'flagged' : 'alreadyFlagged';
}

/**
 * The partners as the import stores them (B01-7b): a record's list replaces the stored one (`[]`
 * included: *none*, recorded — it clears no flag), and a record without the field (an older
 * loader's) keeps what's stored. Capped at {@link MAX_DUPLICATE_OF}.
 */
function duplicateOfFields(item: { duplicateOf?: PartnerIds[] }): {
  duplicateOf?: Doc<'waterBodies'>['duplicateOf'];
} {
  if (item.duplicateOf === undefined) return {};
  return { duplicateOf: item.duplicateOf.slice(0, MAX_DUPLICATE_OF) };
}

/**
 * Flag a set of rows as duplicates **of each other** — status *and* pointers (A07a, 2026-08-07), and
 * why (B01-7b: `evidence`, per partner).
 *
 * `importCanonical`'s `merge` and `conflict` branches both said, in a comment, *"Both sides are
 * marked so whichever a human opens shows the other"*. Only the first half was true: they patched
 * `dedupStatus` and never wrote `duplicateCandidateIds`, so opening either row showed nothing about
 * the other and the queue could not be worked at all.
 *
 * Measured on the run-7 load: **220 rows flagged `near_certain`, 0 carrying a partner**. That is not
 * only a UI gap — `resolveCampaignDuplicates` finds its survivor by walking
 * `duplicateCandidateIds`, so every one of them came back `no-surviving-partner`. The pass built to
 * clear this queue could not see a single pair in it.
 *
 * Additive: a row already pointing at something keeps that pointer. D36's match-on-create and this
 * are two independent systems reaching the same conclusion, and *both* verdicts are evidence — it is
 * exactly the agreement between them that made the last one-time resolution safe.
 */
async function flagAsDuplicates(
  ctx: MutationCtx,
  keys: readonly Id<'waterBodies'>[],
  /**
   * Why: a shared catalog id for every caller so far — the import's `merge` and `conflict` verdicts,
   * and `retireAbsorbedBodies`' pair a person must merge (the absorbed record's own id).
   */
  evidence: DedupFlagEvidence = { reason: 'catalog-id' },
): Promise<void> {
  // One Inbox batch (PR #170): each item the loop's sources touch is recounted once.
  await inboxBatch(ctx, async () => {
    const rows = (await Promise.all(keys.map((key) => ctx.db.get(key)))).filter(
      (row): row is Doc<'waterBodies'> => row !== null,
    );
    // Only live bodies are named (B01-7b): a flag naming a body merged away or removed is a pair no
    // one can decide, and when that body comes back nothing finds the body naming it.
    const live = rows.filter((row) => goneBecause(row) === null).map((row) => row._id);
    for (const row of rows) {
      await writeDuplicateFlag(ctx, row, live, evidence, 'near_certain');
    }
  });
}

/**
 * The stored name and the string search covers — **and a moderator's choice outranks the import.**
 *
 * `importCanonical` overwrites `name` on every touch, which is right for a value the catalogs own.
 * It is wrong the moment a human has picked between them: `/admin/water/$id` lets a moderator choose
 * `Lake Auburn` over NHD's `The Basin`, and a rule that re-imposed the authority ranking next
 * campaign would undo that choice silently, every campaign, for ever. Exactly the shape of the
 * `curatedBoost` and depth-override rules already in this file.
 *
 * The choice is recorded as a `nameClaims` entry with `source: 'user'`, so it needs no second column
 * and no flag to keep in step — **the override is the evidence**. `NAME_SOURCE_RANK` already ranks
 * `user` above every catalog.
 *
 * A Corpus *Keep* (B01-7a) writes no claim — it settles the question on the spelling shown — so
 * `keptName`, from a held settle (`honorSettled`), keeps that spelling over the record's `name`. A
 * pick still outranks it; it ends with the settle (an undo, or the question asked again).
 *
 * `searchText` is rebuilt from whichever name wins plus every other claim, so a moderator's pick
 * changes what is *displayed* and never what is *findable*. Losing a name to a preference would be
 * the same outage this whole field exists to end.
 */
function nameFields(
  existing: Doc<'waterBodies'> | undefined,
  item: { name: string; nameClaims?: { source: string; value: string }[] },
  keptName?: string,
) {
  // **`composeNameClaims`, not a single dedupe.** A moderator's pick has the same *value* as the
  // catalog claim it prefers, so deduping the two together deletes that catalog claim — and then
  // clearing the override restores the ranked name with no alias, losing the very name the pick was
  // made to keep. See `composeNameClaims`.
  const claims = composeNameClaims(
    (existing?.nameClaims ?? []).filter((c) => c.source === 'user') as NameClaim[],
    (item.nameClaims ?? []) as NameClaim[],
  );
  // A pick outranks everything; a held *Keep* (`honorSettled`'s `keptName`) outranks the ranking.
  const chosen = claims.find((c) => c.source === 'user')?.value ?? keptName ?? item.name;
  return {
    name: chosen,
    nameClaims: claims.length > 0 ? claims : undefined,
    // A moderator's aliases survive every import (they are the body's, not a catalog's) and stay
    // findable: the one builder every search reads (B01-3h).
    searchText: bodySearchTextFor({
      name: chosen,
      nameClaims: claims,
      moderatorAliases: existing?.moderatorAliases,
    }),
  };
}

/** The most class claims stored for a body — one per catalog, with room. */
export const MAX_CLASS_CLAIMS = 8;

/**
 * Each catalog's class claim as the import carries it (B01-3d): one per source (the first kept),
 * bounded. Omitted when the record carries none — an older loader's record, which leaves the stored
 * claims as they were rather than erasing them. Each claim's `token` and `areaSqM` (B01-7a) ride
 * through as the record sends them.
 */
function classClaimFields(item: { classClaims?: NonNullable<Doc<'waterBodies'>['classClaims']> }): {
  classClaims?: NonNullable<Doc<'waterBodies'>['classClaims']>;
} {
  if (item.classClaims === undefined) return {};
  const seen = new Set<string>();
  const claims = item.classClaims.filter((c) => {
    if (seen.has(c.source)) return false;
    seen.add(c.source);
    return true;
  });
  return { classClaims: claims.slice(0, MAX_CLASS_CLAIMS) };
}

/**
 * Did a canonical re-import actually move this body's outline? (A02)
 *
 * Cheap on purpose — four bbox floats, an area, and a vertex count, all of which the loader hands us
 * or the row already stores. It exists to keep `importCanonical` from paying for a polygon clip per
 * sub-area on every run regardless of whether anything changed; see the call site for why that cost
 * is the one worth guarding in this mutation.
 *
 * It errs toward "moved": any of the three differing runs the re-clip. Two different shorelines with
 * the same bbox, the same geodesic area **and** the same vertex count is not a thing an OSM extract
 * produces, and the cost of being wrong in that direction is a redundant clip rather than a stale
 * invariant.
 */
export function footprintMoved(
  existing: Pick<Doc<'waterBodies'>, 'bbox' | 'surfaceAreaSqM' | 'polygon'>,
  next: { bbox: Doc<'waterBodies'>['bbox']; surfaceAreaSqM?: number; polygon: unknown },
): boolean {
  const a = existing.bbox;
  const b = next.bbox;
  if (a.minLat !== b.minLat || a.minLng !== b.minLng) return true;
  if (a.maxLat !== b.maxLat || a.maxLng !== b.maxLng) return true;
  if (existing.surfaceAreaSqM !== next.surfaceAreaSqM) return true;
  return vertexCount(existing.polygon) !== vertexCount(next.polygon);
}

/** Total positions across every ring — a shape fingerprint that costs no geometry math. */
function vertexCount(geometry: unknown): number {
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

/**
 * Look up every stored row each of an incoming record's catalog ids resolves to (A07a / D93).
 *
 * One index read per id present, each on the id's **own** index. `osmId` deliberately does not go
 * through `by_external_id`: the two fields hold the same string today and D93 exists to end that
 * coincidence, so keying identity on the arrival field would re-create the bug one layer down — and
 * it did, in the first draft of this function, which silently returned no match for a body whose
 * `externalId` and `osmId` had diverged and would have inserted a duplicate.
 *
 * Returns the shape `resolveUpsert` consumes: the caller does the reads, the pure function makes the
 * decision, and that split is what lets `merge` and `conflict` be tested exhaustively without a
 * database.
 *
 * **`.collect()` and not `.unique()`.** A `unique()` here would *throw* on the one case the whole
 * design exists to detect — an id resolving to two rows — and turn a finding we want queued into a
 * failed batch.
 */
async function lookupByCatalogIds(
  ctx: MutationCtx,
  ids: { osmId?: string; nhdId?: string; threeDhpId?: string },
  /** Every row read, by id (B01-7b): the redirects below and the patch read them from here. */
  rows: Map<Id<'waterBodies'>, Doc<'waterBodies'>> = new Map(),
): Promise<IdMatch<Id<'waterBodies'>>[]> {
  const out: IdMatch<Id<'waterBodies'>>[] = [];
  const keep = (found: Doc<'waterBodies'>[]) => {
    for (const r of found) rows.set(r._id, r);
    return found.map((r) => r._id);
  };
  if (ids.osmId) {
    const found = await ctx.db
      .query('waterBodies')
      .withIndex('by_osm_id', (q) => q.eq('osmId', ids.osmId))
      .collect();
    out.push({ field: 'osmId', value: ids.osmId, keys: keep(found) });
  }
  if (ids.nhdId) {
    const found = await ctx.db
      .query('waterBodies')
      .withIndex('by_nhd_id', (q) => q.eq('nhdId', ids.nhdId))
      .collect();
    out.push({ field: 'nhdId', value: ids.nhdId, keys: keep(found) });
  }
  if (ids.threeDhpId) {
    const found = await ctx.db
      .query('waterBodies')
      .withIndex('by_three_dhp_id', (q) => q.eq('threeDhpId', ids.threeDhpId))
      .collect();
    out.push({ field: 'threeDhpId', value: ids.threeDhpId, keys: keep(found) });
  }
  return out;
}

/** The most `mergedIntoId` hops the import follows from a tombstone (as `resolveSurvivor`). */
export const IMPORT_MERGE_HOPS = 8;

/**
 * **The live row each matched tombstone's merge chain ends at** (B01-7b, D331), for
 * `followMergeRedirects`: `mergedIntoId` followed hop by hop, reading only a row the lookup didn't
 * (a survivor matched by another id costs nothing), at most {@link IMPORT_MERGE_HOPS} hops — a cycle,
 * a missing row or the cap is `null`, and the tombstone stays itself (the verdict stays a refusal).
 * Rows read are kept in `rows`, for the patch.
 */
async function survivorsOfTombstones(
  ctx: MutationCtx,
  rows: Map<Id<'waterBodies'>, Doc<'waterBodies'>>,
): Promise<Map<Id<'waterBodies'>, Id<'waterBodies'> | null>> {
  const out = new Map<Id<'waterBodies'>, Id<'waterBodies'> | null>();
  for (const row of [...rows.values()]) {
    if (row.mergedIntoId === undefined) continue;
    const seen = new Set<Id<'waterBodies'>>([row._id]);
    let at: Doc<'waterBodies'> | null = row;
    for (let hops = 0; at !== null && at.mergedIntoId !== undefined; hops++) {
      const next: Id<'waterBodies'> = at.mergedIntoId;
      if (hops >= IMPORT_MERGE_HOPS || seen.has(next)) {
        at = null;
        break;
      }
      seen.add(next);
      at = rows.get(next) ?? (await ctx.db.get(next));
      if (at !== null) rows.set(at._id, at);
    }
    out.set(row._id, at?._id ?? null);
  }
  return out;
}

/**
 * Internal, never client-callable: idempotently upsert a batch of canonical bodies (D14/D48/D93).
 * Load via `pnpm exec convex run` from the ETL (chunk batches for the mutation size limit).
 *
 * ## Keyed on the catalog ids, which is the change this phase exists to make
 *
 * It used to key on `(source, externalId)`. That worked while the corpus was one catalog and fails
 * the moment it is three: **an NHD feature would insert a duplicate of every OSM body we hold**,
 * because the pair can only express one identity and the NHD row's is not the OSM row's.
 * `resolveUpsert` (`@skating/core`) takes what each id resolved to and returns one of four verdicts:
 *
 *  - **insert** — no id matched. Mint a `waterBodyKey` and add it, `listed: true`.
 *  - **patch** — exactly one stored row. Update in place; **`_id` never moves**, which is what keeps
 *    user content attached and makes "change a lake's geometry source" a field write.
 *  - **merge** — two ids, two *different* rows. Reconciliation missed a duplicate. **Queued, never
 *    performed**: an automatic merge that is wrong is unrecoverable in a way a queued one is not.
 *  - **conflict** — one id, two rows. The corpus already violates its own uniqueness. Refuse.
 *
 * **`merge` and `conflict` do not throw and do not write.** They mark the rows for the D36 dedup
 * queue and are counted in the return value, because a batch of 150 must not be lost to one lake
 * whose identity is ambiguous — and because the ambiguity is itself a finding a moderator can act on.
 *
 * ## What a re-import still preserves
 *
 * `removed*` / `reviewStatus` / `dedupStatus` / `curatedBoost` / depth survive, with `listed`
 * re-derived through `isListed`, so a re-import **never resurrects a removed body** — above all a
 * landowner takedown (D48). Re-running on unchanged data is a no-op on the final state.
 */
export const importCanonical = internalMutation({
  // No `state` argument (D266): a body's states are its record's own, from the region rule. The
  // validator is exact, so a loader still passing the old extract tag is refused outright.
  args: {
    bodies: v.array(canonicalBody),
    /**
     * The campaign this load belongs to. Stamped on every row it inserts or patches, so step 6's
     * prune can ask "did the master list re-affirm this body?" without re-deriving any rule.
     */
    campaignId: v.optional(v.string()),
  },
  handler: async (ctx, { bodies, campaignId }) => {
    // A batch sized before the names lists: a re-clip's rebuild adds no reads here — deferred to its
    // own transaction, the body's row `capped` meanwhile (`lib/bodyNames`).
    setNamesAllowance(ctx, 0);
    // Every record's region answer first, before any write: one broken record refuses the batch.
    const statesByItem = bodies.map(regionStatesOf);
    let inserted = 0;
    let updated = 0;
    let landmarksRetired = 0;
    let queuedForMerge = 0;
    let conflicts = 0;
    // Ids a line found only on a merged-away row, moved to the survivor it patched (D331).
    let followedMerges = 0;
    // Out of region (D266): new bodies not inserted, stored ones kept as they are — both named.
    let outOfRegion = 0;
    let outOfRegionKept = 0;
    let keptByPin = 0;
    const outsideRegion: { externalId: string; waterBodyId: Id<'waterBodies'> | null }[] = [];
    let tooLong = 0;
    let tooManyBays = 0;
    // The honoring rule's two counts (D306): settled questions this batch held, and asked again.
    let settledHeld = 0;
    let raisedAgain = 0;
    const unresolved: { externalId: string; action: string; reason: string }[] = [];

    // The merge's partners (B01-7b, GR3): each a pair flagged once both halves are stored.
    const partners = { flagged: 0, alreadyFlagged: 0, held: 0, unresolved: 0 };

    // One Corpus task batch: each count row the batch's bodies move is written once, at its end.
    // A throw aborts the transaction, so no count can land without its tasks.
    const taskBatch = openTaskBatch(ctx);
    for (const [index, item] of bodies.entries()) {
      /**
       * The record's partners, flagged against the body just written: each resolved by its catalog
       * ids, so a partner loading in a later batch resolves the pair from its own side. Absent (an
       * older loader's record) stamps nothing; `[]` stamps nothing and clears nothing.
       */
      const stampRecordPartners = async (
        body: Doc<'waterBodies'>,
      ): Promise<DedupFlagFields | undefined> => {
        // The body as just written, kept in memory between its partners (its outline is never read
        // again); its tasks synced by the caller once, after the last.
        let now = body;
        let flagged: DedupFlagFields | undefined;
        for (const partnerIds of (item.duplicateOf ?? []).slice(0, MAX_DUPLICATE_OF)) {
          const outcome = await stampPartner(ctx, now, partnerIds, {
            bodySync: false,
            written: (fields) => {
              now = { ...now, ...fields };
              flagged = fields;
            },
          });
          partners[outcome]++;
        }
        return flagged;
      };
      const states = statesByItem[index] as string[];
      // A name or catalog id past its cap (B01-3h) skips the row, counted — never the campaign.
      const overCap =
        ([item.externalId, item.osmId, item.nhdId, item.threeDhpId, item.gnisId].some(
          (id) => id !== undefined && !externalIdFits(id),
        )
          ? 'a catalog id'
          : null) ??
        (nameTooLong(item.name, 'Its name') !== null ? 'its name' : null) ??
        ((item.nameClaims ?? []).some((c: { value: string }) => nameTooLong(c.value, '') !== null)
          ? 'a catalog’s name for it'
          : null);
      // Held rather than inlined: the `conflict` branch needs the same rows back, and re-reading
      // them would double the index reads in the heaviest mutation in the app.
      const rows = new Map<Id<'waterBodies'>, Doc<'waterBodies'>>();
      const looked = await lookupByCatalogIds(ctx, item, rows);
      // A merged-away row stands for its survivor (B01-7b, D331): a line carrying a folded row's id
      // finds the body it was folded into, once — never "two rows", never a flag naming its own half.
      const followed = followMergeRedirects(looked, await survivorsOfTombstones(ctx, rows));
      const matches = followed.matches;
      const verdict = resolveUpsert(
        { osmId: item.osmId, nhdId: item.nhdId, threeDhpId: item.threeDhpId },
        matches,
      );
      if (verdict.action === 'conflict') {
        conflicts++;
        unresolved.push({
          externalId: item.externalId,
          action: 'conflict',
          reason: verdict.reason,
        });
        // **A conflict must not become a deletion** (A07a second audit). This used to write nothing at
        // all, which was right about the *body* and catastrophic in combination with step 6: the rows
        // an id resolved ambiguously to never got a `lastCampaignId`, so `pruneNotInCampaign` then
        // saw two clean, unattached, un-reaffirmed rows and **deleted both** — resolving a
        // corpus-uniqueness violation by destroying the evidence of it.
        //
        // So the rows are marked for the same D36 queue a `merge` verdict uses. That is what the
        // dedup status is for, and it is also what the prune's protection list already honors.
        for (const match of matches) {
          await flagAsDuplicates(ctx, match.keys, { reason: 'catalog-id' });
        }
        continue;
      }

      if (verdict.action === 'merge') {
        // **Flag, never collapse.** D36's queue exists for exactly this decision and merging is a
        // moderator action. Both sides are marked so whichever a human opens shows the other.
        queuedForMerge++;
        await flagAsDuplicates(ctx, [verdict.into, ...verdict.absorb], { reason: 'catalog-id' });
        unresolved.push({
          externalId: item.externalId,
          action: 'merge',
          reason: `${verdict.matchedBy.join('+')} resolve to ${1 + verdict.absorb.length} rows`,
        });
        continue;
      }

      // Past a cap (B01-3h), after the conflict and merge safeguards above have flagged what they
      // flag (Greptile on #131): the row is skipped, counted — and a body it matches is re-affirmed
      // with nothing else taken from the record, or step 6's prune would read the skip as the
      // catalogs dropping it.
      if (overCap !== null) {
        tooLong++;
        unresolved.push({
          externalId: item.externalId.slice(0, MAX_EXTERNAL_ID_CHARS),
          action: 'skipped',
          reason: `${overCap} is past its cap`,
        });
        if (verdict.action === 'patch' && campaignId) {
          await ctx.db.patch(verdict.key, { lastCampaignId: campaignId });
        }
        continue;
      }

      const existing =
        verdict.action === 'patch'
          ? (rows.get(verdict.key) ?? (await ctx.db.get(verdict.key)))
          : null;
      // A moderator's pinned towns outrank the rule (B01-3g): their states are the body's too, and a
      // pinned body is never read as out of region.
      const pins = existing?.moderatorTownKeys ?? [];
      const pinned = pins.some((k) => stateOfSubdivision(k) !== null);
      const outside = states.length === 0 && !pinned;
      if (states.length === 0 && pinned) keptByPin++;
      if (outside) {
        outsideRegion.push({ externalId: item.externalId, waterBodyId: existing?._id ?? null });
        console.log(
          `importCanonical: ${item.externalId} reaches into no loaded town — ` +
            (existing ? 'kept with its stored states' : 'not inserted'),
        );
        if (!existing) {
          outOfRegion++;
          continue;
        }
        outOfRegionKept++;
      }

      // A lake whose moved shore would re-fit more chord bays than one transaction can (B01-7c):
      // the line is refused before any write, the lake keeps its old shore (its bays still fit it),
      // and the run names it — never a timeout that fails the whole batch. Re-affirmed as a cap's skip is.
      const bays =
        existing !== null && footprintMoved(existing, item)
          ? await subAreasForBody(ctx, existing._id)
          : undefined;
      const chordBays =
        existing !== null && bays !== undefined && bays.length > 0
          ? chordRederivationsOf(bays, {
              ...existing,
              polygon: item.polygon,
              bbox: item.bbox,
            } as never)
          : 0;
      if (existing !== null && chordBays > CHORD_REDERIVES_PER_LOAD_LINE) {
        tooManyBays++;
        unresolved.push({
          externalId: item.externalId.slice(0, MAX_EXTERNAL_ID_CHARS),
          action: 'skipped',
          reason: chordLoadRefusal(existing.name, chordBays),
        });
        if (campaignId) await ctx.db.patch(existing._id, { lastCampaignId: campaignId });
        continue;
      }

      if (existing) {
        // Patch geometry/name/area + re-derived scores; removed*/reviewStatus/dedupStatus/
        // curatedBoost are preserved. Score uses the new area + the *preserved* admin boost (D49).
        //
        // **The richness term is carried, not re-read** (B01-7b, D332). Reading put-ins and reports
        // per body would put two index reads on every row of the heaviest mutation in the app, so the
        // import used to reset the score to area + boost — and every body with put-ins, depth or
        // activity drew later on the map, and its Corpus tasks sorted low, until `backfillCells` ran
        // (n7-4: 14,199 scores, 499 tasks). The stored score already holds the term the last
        // backfill read: it rides forward with the new area (`rescoreKeepingRichness`, no reads),
        // and `backfillCells` — the campaign's last pass — corrects it where richness itself moved.
        const scores = rescoreKeepingRichness(existing, {
          surfaceAreaSqM: item.surfaceAreaSqM,
          // A06f/A07b: the standing fields (`removedAt`, `publicAccess`, `dormant`) all survive because
          // this patch names its fields and does not name them — but the *rung* is derived, so
          // omitting it here would preserve a dormancy and quietly put the body back on the
          // browsable ladder on the next campaign. Worse than a stale score, because a moderator
          // made some of these by hand.
          active: isActive(existing),
        });
        await queueLibraryRefresh(ctx, [existing._id]);
        // A settled question holds until its evidence changes (D306).
        const honored = honorSettled(existing, item);
        settledHeld += honored.held ?? 0;
        raisedAgain += honored.raised ?? 0;
        let patch: Partial<Doc<'waterBodies'>>;
        // Assigned inside the call, so every writer guard reading this patch's literal still sees it.
        await ctx.db.patch(
          existing._id,
          // biome-ignore lint/suspicious/noAssignInExpressions: the literal stays in the call, where the writer guards read its keys.
          (patch = {
            // `name` + `nameClaims` + `searchText` together, because a moderator's pick outranks the
            // import and the three must never disagree. See `nameFields`.
            ...nameFields(existing, item, honored.keptName),
            // A moderator's class outranks the catalogs' (B01-3d), as a moderator's name does, and a
            // held class *Keep* outranks the ranking (`keptClass`); the import's own ranking is kept
            // beside it, for a clear to put back.
            type: existing.moderatorClass ?? honored.keptClass ?? item.type,
            baseClass: item.type,
            ...classClaimFields(item),
            ...classRefusalFields(item),
            ...absorbedFeatureFields(item),
            ...duplicateOfFields(item),
            // **`source` is deliberately NOT patched, and it is not the same question as
            // `geometrySource`** (second audit, 2026-08-06 — noted because this was "fixed" and then
            // un-fixed within the hour).
            //
            // The audit flagged that a body first imported from OSM and now drawn by NHD keeps
            // `source: 'osm'` for ever, which reads like staleness. It is not: **`source` and
            // `externalId` are one pair**, describing where this row *arrived* from, and `externalId`
            // cannot move — the contour tiles are stamped with it (D93). Patching `source` alone
            // separates the pair, and `richnessFor` reads exactly that pair to find a body's contour
            // coverage — so "correcting" it would look up `('nhd', 'way/123')`, match nothing, and
            // silently drop `hasContours` from the A06c §4.2 prominence score of every body whose geometry
            // source changed.
            //
            // Whose outline we drew is `geometrySource`, which IS patched, three lines down. The two
            // disagreeing is the design working, not drift.
            polygon: item.polygon,
            bbox: item.bbox,
            centroid: item.centroid,
            representativePoint: item.centroid,
            surfaceAreaSqM: item.surfaceAreaSqM,
            // Out of region: kept as stored, never relabeled out of the map (see `regionStatesOf`).
            // The rule's ingredient kept apart from the pins; out of region, the stored one stands.
            // No town holds its shore: the stored rule half stands, pinned or not.
            ...regionStatesFields(states.length === 0 ? ruleStatesOf(existing) : states, pins),
            ...scores,
            ...shapeFields(item),
            ...mergeFields(item, honored),
            // Stamped on every touch, so step 6 can find the rows this campaign never mentioned.
            // Left alone when the caller names no campaign: a partial load must not make the whole
            // corpus look re-affirmed by a run that only saw one state.
            ...(campaignId ? { lastCampaignId: campaignId } : {}),
            // **Every id the record asserts, and nothing it merely fails to mention.** The old rule
            // withheld `nhdId` entirely so a reconciliation survived a re-import; that was right when
            // an incoming record was one catalog's view, and too strict now that the merge resolves
            // all three ids before emitting — it would freeze the corpus at whatever the first
            // reconciliation guessed. Overwriting unconditionally is the opposite error and a far
            // worse one; see `assertedCatalogIds`.
            ...assertedCatalogIds(item),
          }),
        );
        // An id the line found only on a tombstone now lives on this body (D331): off the tombstone,
        // so each catalog id is on one row — the live one — and the next campaign finds it there.
        for (const r of followed.redirected) {
          if (r.to !== existing._id) continue;
          await ctx.db.patch(r.from, { [r.field]: undefined });
          followedMerges++;
        }
        // The merge's partners flagged against it first (B01-7b), so its tasks sync once, after.
        const flagged = await stampRecordPartners({
          ...existing,
          ...duplicateOfFields(item),
          ...('settled' in honored ? { reviewSettled: honored.settled } : {}),
        });
        // Its Corpus tasks follow its reasons and its pairs: filed, refreshed, or left. Handed the
        // fields they read as just written, so an outline near 1 MiB isn't read twice.
        await syncBodyTasks(ctx, existing._id, {
          body: {
            ...existing,
            ...nameFields(existing, item, honored.keptName),
            type: existing.moderatorClass ?? honored.keptClass ?? item.type,
            ...classClaimFields(item),
            ...scores,
            ...mergeFields(item, honored),
            // The ids the patch asserted: a task's search text carries them.
            ...assertedCatalogIds(item),
            // The outline as patched: an orphan bay whose outline moved is measured again (D322).
            bbox: item.bbox,
            surfaceAreaSqM: item.surfaceAreaSqM,
            ...flagged,
          },
        });
        // Re-derive listing from the preserved fields (removed stays removed, D48) and re-cell the
        // body against its new geometry + prominence (A01).
        await syncWaterBodyCells(ctx, existing._id, {
          bbox: item.bbox,
          minVisibleZoom: scores.minVisibleZoom,
          listed: isListed(existing),
          // As just patched, so an outline near 1 MiB isn't read back for its shape and map rows
          // (D359, B01-3x).
          shape: { ...existing, ...patch },
        });
        // A re-import can refine a shoreline under a hand-drawn bay, and Decision 10's "inside its
        // parent by construction" has to survive the parent changing shape — otherwise it decays into
        // "was true when it was drawn."
        //
        // **Gated on the outline having actually moved, because the clip is the expensive thing in
        // this mutation.** Champlain's polygon is 10,755 vertices and carries nine bays; a clip
        // against it is comfortable alone and blows a mutation's 1s budget at a dozen (measured in
        // the A02 curation session), and the ETL loads Champlain as a near-solo batch precisely
        // because it's already the heaviest row in the feed. Re-running the loader on unchanged data
        // is documented as a no-op, and an unconditional re-clip would have made it an increasingly
        // expensive one — worse with every bay drawn. The check is `footprintMoved`: identical bbox
        // and identical geodesic area means OSM handed us the same shoreline, and a containment
        // answer that was true a moment ago is still true.
        const outlineMoved = footprintMoved(existing, item);
        // The geometry facts' rule is the outline stamp (every coordinate), not the clip's cheaper
        // check: a reshape at the same vertex count, box and area still moves them (B01-3c).
        const stampMoved =
          outlineStamp(existing) !==
          outlineStamp({ polygon: item.polygon as never, bbox: item.bbox });
        if (stampMoved) {
          // Its touching bodies and places were computed for the old outline (B01-3b). Its places
          // come from the outline alone since D266, so an interior point moving marks nothing.
          await markGeoStale(ctx, [existing._id]);
        }
        if (outlineMoved) {
          // The lake as it now stands — its new outline and box, which a bay kept as drawn is held
          // to — and what moved it: this campaign, and the shore it replaced (B01-7c, GR20, GR21).
          const resynced = await reclipSubAreasToParent(
            ctx,
            existing._id,
            { ...existing, polygon: item.polygon, bbox: item.bbox },
            undefined,
            {
              kind: 'campaign',
              ...(campaignId !== undefined ? { campaignId } : {}),
              shoreBefore: existing.polygon as unknown as Polygon | MultiPolygon,
            },
            bays,
          );
          // Only when a bay actually moved: membership changed, so the stamps did. Gating on this
          // keeps an ETL batch from scheduling one job per body it touched.
          if (resynced.reclipped > 0 || resynced.delisted > 0) {
            await scheduleRestamp(ctx, existing._id);
          }
          // A chord bay re-derived against the new shore may have grown onto a same-named label
          // and retired it (D202); the run reports how many, since no person took that action.
          landmarksRetired += resynced.landmarksRetired;
        }
        updated++;
      } else {
        const now = Date.now();
        // No boost on import, and **active**: a fresh canonical body is on the map until the next
        // season rollover asks whether anyone skated it, or until `seedStanding` is re-run after the
        // campaign (A07b). Inserting dormant would have made every fixture-seeded test body invisible
        // and every new-region import a season of dead map; the rollover is the honest clock.
        const scores = scoreFields({ surfaceAreaSqM: item.surfaceAreaSqM, active: true });
        const waterBodyKey = `wb_${crypto.randomUUID()}`;
        let doc: WithoutSystemFields<Doc<'waterBodies'>>;
        // Assigned inside the call, so every writer guard reading this insert's literal still sees it.
        const id = await ctx.db.insert(
          'waterBodies',
          // biome-ignore lint/suspicious/noAssignInExpressions: the literal stays in the call, where the writer guards read its keys.
          (doc = {
            ...nameFields(undefined, item),
            type: item.type,
            baseClass: item.type,
            ...classClaimFields(item),
            ...classRefusalFields(item),
            ...absorbedFeatureFields(item),
            ...duplicateOfFields(item),
            source: item.source,
            externalId: item.externalId,
            // **Minted at insert, so no row is ever without one.** `mintWaterBodyKeys` exists to
            // backfill the rows that predate the field; a body created after it should not need that
            // pass to have run, or the corpus acquires a second class of row whose tile stamp is
            // pending. Same `wb_` prefix and opaque UUID (D93).
            waterBodyKey,
            // Identity alongside the key. Set here so a fresh import needs no backfill to be
            // reconcilable, and so the day `externalId` stops being an OSM id, this still is one.
            ...catalogIds(item),
            polygon: item.polygon,
            bbox: item.bbox,
            centroid: item.centroid,
            representativePoint: item.centroid,
            surfaceAreaSqM: item.surfaceAreaSqM,
            ...regionStatesFields(states, []),
            ...scores,
            ...shapeFields(item),
            ...mergeFields(item),
            // Stamped on every touch, so step 6 can find the rows this campaign never mentioned.
            // Left alone when the caller names no campaign: a partial load must not make the whole
            // corpus look re-affirmed by a run that only saw one state.
            ...(campaignId ? { lastCampaignId: campaignId } : {}),
            dedupStatus: 'clean' as const, // default (D36)
            createdAt: now,
          }),
        );
        // The merge's partners flagged against it first (B01-7b): a new body settled nothing yet.
        const flagged = await stampRecordPartners({
          _id: id,
          dedupStatus: 'clean',
          ...duplicateOfFields(item),
        } as Doc<'waterBodies'>);
        // A new body's reasons file their tasks (nothing settled on it yet), and its pairs, from the
        // fields they read as just written.
        await syncBodyTasks(ctx, id, {
          body: {
            ...nameFields(undefined, item),
            type: item.type,
            ...classClaimFields(item),
            ...scores,
            ...mergeFields(item),
            // Its ids, as inserted: a task's search text carries them.
            externalId: item.externalId,
            waterBodyKey,
            ...catalogIds(item),
            source: item.source,
            dedupStatus: 'clean',
            ...flagged,
          },
        });
        await syncWaterBodyCells(ctx, id, {
          bbox: item.bbox,
          minVisibleZoom: scores.minVisibleZoom,
          listed: true,
          // The body as inserted (D359, B01-3x).
          shape: doc,
        });
        await queueLibraryRefresh(ctx, [id]);
        await markGeoStale(ctx, [id]);
        inserted++;
      }
    }
    await taskBatch.close();
    // `unresolved` is capped: a batch is 150 bodies and a pathological run could make every one of
    // them ambiguous, but the *counts* are what the loader reports and the samples are for a human
    // reading a run row. Twenty is enough to recognize a pattern and small enough to never dominate
    // the return value.
    return {
      inserted,
      updated,
      queuedForMerge,
      conflicts,
      /** Catalog ids found only on a merged-away row, moved to the survivor patched (D331). */
      followedMerges,
      landmarksRetired,
      /** New bodies in no loaded town, not inserted (D266). */
      outOfRegion,
      /** Stored bodies a re-import places in no loaded town: patched, their states kept (D266). */
      outOfRegionKept,
      /** Stored bodies the rule places in no town, held in region by a moderator's pin. */
      keptByPin,
      /** Both, named — capped as `unresolved` is. */
      outsideRegion: outsideRegion.slice(0, 20),
      /** Rows skipped for a name or catalog id past its cap (B01-3h). */
      tooLong,
      /** Lines refused for a lake with more chord bays to re-fit than one load can take (B01-7c). */
      tooManyBays,
      /** Settled questions the batch's records raised on unchanged evidence: held, no task (D306). */
      settledHeld,
      /** Settled questions raised on changed evidence: asked again, a task filed anew (D306). */
      raisedAgain,
      /**
       * The records' merge partners (B01-7b): pairs flagged, already flagged, held by a settle on
       * both halves (D306), and partners no stored body resolves yet (a later batch, or never).
       */
      partners,
      unresolved: unresolved.slice(0, 20),
    };
  },
});

/**
 * Backfill `osmId` / `geometrySource` onto rows imported before those fields existed (A06b follow-up).
 *
 * Pure restatement — every value is derived from `source` and `externalId`, which the row already
 * carries — so this is idempotent, order-independent, and safe to re-run against a corpus that is
 * still changing underneath it. That last property is the point: it can run alongside the depth,
 * elevation and wind passes without any of them having to know about it.
 *
 * **It writes no `nhdId`.** Reconciliation is a geometric question (`polygonIoU` against NHD, never
 * point containment — see the schema note), and it belongs in its own pass with its own evidence.
 * This one only says what we already knew and had nowhere to put.
 *
 * Paginated for the same byte-budget reason as `pruneBelowAreaFloor`: a page is bounded by polygon
 * bytes long before document count, and one page containing Lake Champlain carries ~0.3 MiB in a
 * single row.
 */
/**
 * Count the corpus, one page at a time — **the campaign baseline** (A07a).
 *
 * Every "how much did this add" claim in the A07a plan is measured against the post-prune corpus size,
 * and that number has been quoted as *"~21,000"* with a note that it is unconfirmed. There was no
 * cheap way to establish it: a one-off query cannot scan ~21,000 rows inside Convex's 16 MB read cap
 * (a body averages 1.8 KB and the large ones are far bigger), and no counting function existed.
 *
 * So this is paged and resumable, in the same shape as `backfillCatalogIds` — hand back the cursor
 * and the running totals, call it until `isDone`. It is a **query**, so it writes nothing and can be
 * run against a live corpus mid-campaign without interfering.
 *
 * **It counts the fields the campaign actually reasons about**, not just rows: how many bodies carry
 * each catalog id (so the reconciliation's progress is visible), how many are listed, and the
 * per-state split (so a regional claim can be checked).
 *
 * **Contour coverage is deliberately absent.** It lives in the `contourCoverage` side table rather
 * than on the body — a property of the tileset, not of the lake — so counting it here would mean a
 * second scan inside a function whose whole job is to walk `waterBodies` once. Ask that table.
 */
/** Square meters in an acre — local, so this query needs no extra import. */
const SQ_M_PER_ACRE_LOCAL = 4046.8564224;

/**
 * The area a *rule* was decided on, which is not always the area we draw.
 *
 * `surfaceAreaSqM` is measured from the simplified polygon; `sourceAreaSqM` is the number the
 * admission floor actually ran against, and they differ by a fraction of a percent. Corpus-wide,
 * **126 bodies sit in the straddle band** — admitted on one measure, below the bar on the other.
 *
 * `pruneBelowAreaFloor` already prefers `sourceAreaSqM` for exactly this reason (see the schema note:
 * a body admitted at 1.0001 acres and stored at 0.9999 was added by every import and deleted by
 * every prune, forever). The census did **not**, and so it reported four unnamed wetlands in a
 * 30–50 acre band that a 50-acre rule should have refused — all four measuring 49.7–50.0 acres
 * stored and ≥50.0 at source. Nothing was wrong with the corpus; the instrument was reading a
 * different number from the rule it was auditing.
 *
 * A census that can report a rule violation which did not happen is worse than no census, because
 * the next person spends a day on it. Same input as the rule, or do not band by it.
 */
function ruleAreaSqM(body: {
  surfaceAreaSqM?: number;
  sourceAreaSqM?: number;
}): number | undefined {
  return body.sourceAreaSqM ?? body.surfaceAreaSqM;
}

/** One area band's depth tally — see `DEPTH_AREA_BANDS`. */
interface DepthBandTally {
  /** Bodies in the band. */
  total: number;
  /** …carrying any depth at all. */
  withDepth: number;
  /** …whose depth came from someone putting an instrument in the water (D68). */
  withMeasuredDepth: number;
  /** …that are wetland, which no bathymetry source models. Kept separate so the band's own
   *  denominator can be read with them excluded, which is the only honest reading. */
  wetland: number;
}

/**
 * Area bands for the depth census, in acres — **the denominator "depth is 24.2%" is missing**.
 *
 * Every global depth source has a floor: HydroLAKES and GLOBathy start at **10 ha (24.7 acres)** and
 * LAGOS-US at 1 ha. So a corpus-wide percentage silently averages bands where near-total coverage is
 * achievable against bands where *no source exists at all*, and reports the result as one number
 * that no decision can be taken from. `24.71` is a band edge on purpose: it is the HydroLAKES floor,
 * so the two bands either side of it answer "how well is the join doing" and "is there any source"
 * respectively, rather than blending them.
 *
 * This is the same correction the campaign has now made four times — the depth join's
 * `8,517 / 40,260`, the matcher error rate, the corroboration rate, and this. Report `covered /
 * inScope` and name what was walked past.
 */
const DEPTH_AREA_BANDS: readonly (readonly [label: string, minAcres: number])[] = [
  ['1000+', 1000],
  ['250-1000', 250],
  ['100-250', 100],
  ['50-100', 50],
  ['24.71-50', 24.71],
  ['10-24.71', 10],
  ['5-10', 5],
  ['1-5', 1],
  ['<1', 0],
] as const;

/** The band an area falls in. Bands are descending, so the first match is the tightest. */
function depthAreaBand(acres: number): string {
  for (const [label, min] of DEPTH_AREA_BANDS) {
    if (acres >= min) return label;
  }
  return '<1';
}

export const corpusStats = internalQuery({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    running: v.optional(v.any()),
  },
  handler: async (ctx, { cursor, batchSize, running }) => {
    // 200 keeps a page well inside the byte cap even where the corpus is all Champlain-sized
    // polygons — the A06c depth loader blew 16 MB at a batch of 25 by not thinking about this.
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    const prior = (running ?? {}) as {
      total?: number;
      listed?: number;
      withOsmId?: number;
      withNhdId?: number;
      withGeometrySource?: number;
      withDepth?: number;
      withMeasuredDepth?: number;
      byDepthSource?: Record<string, number>;
      withElevation?: number;
      withWindRose?: number;
      byState?: Record<string, number>;
      byType?: Record<string, number>;
      unnamedWetlandBands?: Record<string, number>;
      depthByAreaBand?: Record<string, DepthBandTally>;
    };
    const byState: Record<string, number> = { ...(prior.byState ?? {}) };
    const byType: Record<string, number> = { ...(prior.byType ?? {}) };
    const unnamedWetlandBands: Record<string, number> = { ...(prior.unnamedWetlandBands ?? {}) };
    const depthByAreaBand: Record<string, DepthBandTally> = Object.fromEntries(
      Object.entries(prior.depthByAreaBand ?? {}).map(([band, tally]) => [band, { ...tally }]),
    );
    // **Which rung, not just whether.** A corpus-wide `withDepth` cannot see the campaign's largest
    // effect: 2,887 bodies whose depth moved from a random forest to somebody's depth sounder without
    // the count changing at all. D3 makes that distinction a product surface, so the census has to
    // carry it or the only visible number understates the work by an order of magnitude.
    const byDepthSource: Record<string, number> = { ...(prior.byDepthSource ?? {}) };
    let total = prior.total ?? 0;
    let listed = prior.listed ?? 0;
    let withOsmId = prior.withOsmId ?? 0;
    let withNhdId = prior.withNhdId ?? 0;
    let withGeometrySource = prior.withGeometrySource ?? 0;
    let withDepth = prior.withDepth ?? 0;
    let withMeasuredDepth = prior.withMeasuredDepth ?? 0;
    let withElevation = prior.withElevation ?? 0;
    let withWindRose = prior.withWindRose ?? 0;

    for (const body of page.page) {
      total++;
      if (isListed(body)) listed++;
      if (body.osmId) withOsmId++;
      if (body.nhdId) withNhdId++;
      if (body.geometrySource) withGeometrySource++;
      if (body.maxDepthM !== undefined || body.meanDepthM !== undefined) {
        withDepth++;
        // Per MEASUREMENT, because D68 makes provenance per measurement: a body routinely carries a
        // measured max beside a modeled mean, and counting it once would have to pick one.
        for (const source of [body.maxDepthSource, body.meanDepthSource]) {
          if (source === undefined) continue;
          byDepthSource[source] = (byDepthSource[source] ?? 0) + 1;
        }
        const measured =
          (body.maxDepthSource !== undefined && isMeasuredDepthSource(body.maxDepthSource)) ||
          (body.meanDepthSource !== undefined && isMeasuredDepthSource(body.meanDepthSource));
        if (measured) withMeasuredDepth++;
      }
      if (body.elevationM !== undefined) withElevation++;
      if (body.windRose) withWindRose++;
      byType[body.type] = (byType[body.type] ?? 0) + 1;
      // **Depth, against a denominator that can be acted on.** See `DEPTH_AREA_BANDS`: a single
      // corpus-wide percentage averages bands where a source exists against bands where none does.
      {
        const ruleArea = ruleAreaSqM(body);
        if (ruleArea !== undefined) {
          const band = depthAreaBand(ruleArea / SQ_M_PER_ACRE_LOCAL);
          depthByAreaBand[band] ??= { total: 0, withDepth: 0, withMeasuredDepth: 0, wetland: 0 };
          const tally = depthByAreaBand[band];
          tally.total++;
          if (isWetlandClass(body.type)) tally.wetland++;
          if (body.maxDepthM !== undefined || body.meanDepthM !== undefined) {
            tally.withDepth++;
            if (
              (body.maxDepthSource !== undefined && isMeasuredDepthSource(body.maxDepthSource)) ||
              (body.meanDepthSource !== undefined && isMeasuredDepthSource(body.meanDepthSource))
            ) {
              tally.withMeasuredDepth++;
            }
          }
        }
      }
      // **The unnamed-wetland size distribution, because D96 is the rule most likely to be re-tuned.**
      // "Omit unnamed wetland" removes 96% of the class, and whether that is the right trade depends
      // on how much of it is big — which no whole-corpus aggregate answers. Banded here so a
      // threshold can be chosen against the real distribution rather than a sample, which is how the
      // first projection of this prune came out 40% low.
      // **`isWetlandClass`, not `type === 'marsh'`.** The D109 migration renames this value, and a
      // literal comparison would not fail — it would return zero for every band, which reads exactly
      // like "there is no unnamed wetland left" for the one rule most likely to be re-tuned.
      // **`ruleAreaSqM`, not `surfaceAreaSqM`** — this bands by the number D96's rule was decided
      // on. Reading the stored area instead reported four bodies in a 30–50 acre band that a
      // 50-acre rule should have refused, none of which was a real violation. See `ruleAreaSqM`.
      const wetlandBandArea = ruleAreaSqM(body);
      if (isWetlandClass(body.type) && body.name.length === 0 && wetlandBandArea !== undefined) {
        const acres = wetlandBandArea / SQ_M_PER_ACRE_LOCAL;
        if (acres >= 5) {
          const band =
            acres >= 100
              ? '100+'
              : acres >= 50
                ? '50-100'
                : acres >= 30
                  ? '30-50'
                  : acres >= 25
                    ? '25-30'
                    : acres >= 10
                      ? '10-25'
                      : '5-10';
          unnamedWetlandBands[band] = (unnamedWetlandBands[band] ?? 0) + 1;
        }
      }
      // A border-spanning body counts once per state it touches, so these sum above `total` — which
      // is correct and is why they are reported separately rather than as a partition.
      for (const state of body.states ?? []) byState[state] = (byState[state] ?? 0) + 1;
    }

    return {
      running: {
        total,
        listed,
        withOsmId,
        withNhdId,
        withGeometrySource,
        withDepth,
        withMeasuredDepth,
        byDepthSource,
        withElevation,
        withWindRose,
        byState,
        byType,
        unnamedWetlandBands,
        depthByAreaBand,
      },
      scanned: page.page.length,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Page the corpus out for offline reconciliation — campaign step 2 (A07a).
 *
 * **Geometry included, which is why this is paged at 100 rather than 500.** A body averages 1.8 KB
 * but Champlain's polygon alone is 10,755 vertices, and Convex caps a transaction at 16 MB of reads
 * as well as 4,096 documents — the A06c depth loader blew the byte cap at a batch of 25 by reasoning
 * only about the document count.
 *
 * Returns the minimum reconciliation needs: the key to write back to, the OSM id for the ledger, the
 * name for a human reading the review queue, and the polygon. **Not** the scores, cells or provenance
 * — this is one pass to get the geometry local, after which the matching iterates offline.
 */
export const listForReconcile = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(200, Math.max(1, batchSize ?? 100));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    return {
      bodies: page.page.map((b) => ({
        key: b._id,
        externalId: b.externalId,
        name: b.name,
        polygon: b.polygon,
      })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Apply the OSM ↔ NHD reconciliation — campaign step 2's write half (A07a, D93).
 *
 * ## Why a match and a duplicate group are handled differently
 *
 * **A collapsed group must NOT receive the `nhdId`.** When two of our bodies both match one NHD
 * feature, writing that id to both would put the corpus into precisely the state `resolveUpsert`
 * refuses to work with — one identifier resolving to two rows — and the next import would return
 * `conflict` for a lake we ourselves broke. So the id is withheld and the pair goes to the dedup
 * queue instead.
 *
 * That is not a consolation prize: **the duplicate is the finding**. OSM cannot see that
 * `way/150404999` and `relation/2602300` are both Long Pond; NHD can, because both land on one
 * `Permanent_Identifier`. Fifty-five such groups exist, and the `nhdId` becomes writable on whichever
 * row survives the merge.
 *
 * `near_certain` rather than `suspected_duplicate` because the evidence is unusually strong: two
 * independent catalogs, plus a geometric proof that the two bodies overlap each other (to both
 * clear 0.5 IoU against one candidate, each must cover more than half of it). D36's queue exists for
 * exactly this decision, and merging is a moderator action, never an import's.
 *
 * ## What it will not overwrite
 *
 * An existing `nhdId` is left alone — it was either set by a later reconciliation or by hand, and both
 * outrank a restatement. A body already marked `merged` keeps that status; re-opening a settled merge
 * from an import would undo a moderator.
 */
export const importReconciliation = internalMutation({
  args: {
    matches: v.optional(v.array(v.object({ key: v.id('waterBodies'), nhdId: v.string() }))),
    duplicateGroups: v.optional(v.array(v.array(v.id('waterBodies')))),
  },
  handler: async (ctx, { matches, duplicateGroups }) => {
    let idWritten = 0;
    let idAlreadySet = 0;
    let missing = 0;
    for (const { key, nhdId } of matches ?? []) {
      const body = await ctx.db.get(key);
      if (!body) {
        missing++;
        continue;
      }
      if (body.nhdId !== undefined) {
        idAlreadySet++;
        continue;
      }
      await ctx.db.patch(key, { nhdId });
      // A task's search text carries the body's ids.
      await syncBodyTasks(ctx, key, { body: { ...body, nhdId } });
      idWritten++;
    }

    let flagged = 0;
    let flagSkipped = 0;
    // One Inbox batch (PR #170): each item the loop's sources touch is recounted once.
    await inboxBatch(ctx as MutationCtx, async () => {
      for (const group of duplicateGroups ?? []) {
        const present = (await Promise.all(group.map((id) => ctx.db.get(id)))).filter(
          (b): b is NonNullable<typeof b> => b !== null,
        );
        if (present.length < 2) {
          flagSkipped++;
          continue;
        }
        for (const body of present) {
          // Only live bodies are named (B01-7b): see `flagAsDuplicates`.
          const others = present
            .filter((o) => o._id !== body._id && goneBecause(o) === null)
            .map((o) => o._id);
          // Union rather than replace: a body may already have candidates from the D36 create-time
          // check, and dropping those would lose a signal a moderator has not acted on yet. A merged
          // body keeps its status (`writeDuplicateFlag` answers `false`).
          const wrote = await writeDuplicateFlag(
            ctx,
            body,
            others,
            { reason: 'reconciliation' },
            'near_certain',
          );
          if (wrote) flagged++;
          else flagSkipped++;
        }
      }
    });

    return { idWritten, idAlreadySet, missing, flagged, flagSkipped };
  },
});

/**
 * Mint a `waterBodyKey` for every body that lacks one — campaign step 4 (A07a / D93).
 *
 * **Never overwrites.** A key that already exists is the identity other things have already been
 * stamped with; re-minting it would be the exact failure the field exists to prevent.
 *
 * `wb_` prefix on an opaque UUID. The prefix costs three bytes and buys the thing an opaque id
 * otherwise loses: when one turns up in a tile stamp, a log line or an export, you can tell what
 * kind of thing it points at without a lookup.
 *
 * Paged and idempotent like the other backfills, so an interrupted run resumes rather than restarts.
 */

/**
 * Recompute `searchText` across the corpus — **the repair pass** (A07a; B01-3h).
 *
 * It was written as step 3 of the four `searchText` had to come through (widen, deploy, backfill,
 * narrow): the field shipped optional, this filled 25,052 rows, the index moved off `name`, and the
 * field became required. That last step means **no row can lack a `searchText` any more**, so this
 * can no longer be a fill.
 *
 * What it still is, and why it stays: a *stale* value is reachable in exactly one way — a change to
 * the one builder (`bodySearchTextFor`: the name, the catalogs' claims, a moderator's aliases), after
 * which every stored string is one rule behind. Every writer of an ingredient rebuilds it in its own
 * transaction (`packages/guards`' `searchTextWriters.test.ts` holds them to it), so this is only for
 * that day — B01-3h's change to the rule moved only bodies with moderator aliases.
 *
 * **Operator-run, one page a call** (`chain: true` schedules the next page with the same arguments
 * and logs each cursor to resume from). Dry by default: a dry run reads and counts and writes
 * nothing. A page is sized by its real bytes under a cap a worst-case outline fits in (`capped`), so
 * a page of the heaviest bodies still reads; a pass that moved nowhere stops. Each stale body is
 * written in its own nested transaction (D258): one that fails is reported by id and skipped, never
 * fatal. Two operators running it at once is harmless — each body's text is recomputed from the body
 * as it stands, so the later write is the same write — but it is wasted reading; don't.
 */
export const backfillSearchText = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    /** Actually write. Absent / false ⇒ count only, the same dry-by-default rule the prunes use. */
    apply: v.optional(v.boolean()),
    /** Schedule the next page with the same arguments until the corpus is done. */
    chain: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, batchSize, apply, chain }) => {
    const reads = new ReadBudget();
    const rows = Math.min(SEARCH_TEXT_PAGE, Math.max(1, Math.floor(batchSize ?? SEARCH_TEXT_PAGE)));
    const page = await reads.capped(SEARCH_TEXT_PAGE_BYTES, rows, () =>
      ctx.db.query('waterBodies').paginate({
        cursor: cursor ?? null,
        numItems: rows,
        maximumBytesRead: SEARCH_TEXT_PAGE_BYTES,
      }),
    );

    let written = 0;
    let alreadyCorrect = 0;
    let withAliases = 0;
    let deferred = 0;
    const failed: Id<'waterBodies'>[] = [];
    let resume: string | null = page.continueCursor;

    for (const [i, body] of page.page.entries()) {
      if (bodyAliasesFor(body as BodyNames).length > 0) withAliases++;
      if (body.searchText === bodySearchTextFor(body as BodyNames)) {
        alreadyCorrect++;
        continue;
      }
      if (apply !== true) {
        written++;
        continue;
      }
      if (!(await affords(ctx, SEARCH_TEXT_ITEM))) {
        // Out of room for another write: the rest of the page is the next call's, from this body.
        deferred = page.page.length - i;
        resume = cursor ?? null;
        break;
      }
      const one = await runIsolated<boolean>(
        ctx,
        internal.waterBodies.writeSearchTextOne,
        { waterBodyId: body._id },
        SEARCH_TEXT_ITEM.limits,
      );
      if (!one.ok) {
        console.error(`backfillSearchText: ${body._id} failed (${one.errorClass}); skipped`);
        failed.push(body._id);
        continue;
      }
      if (one.value) written++;
      else alreadyCorrect++;
    }

    // A page that wrote nothing and read nothing new would only repeat itself.
    const moved = resume !== (cursor ?? null) || written > 0;
    const isDone = page.isDone && deferred === 0;
    if (!isDone) {
      console.log(`backfillSearchText: resume from ${JSON.stringify(resume)}`);
      if (chain === true && moved) {
        await ctx.scheduler.runAfter(0, internal.waterBodies.backfillSearchText, {
          ...(resume !== null ? { cursor: resume } : {}),
          ...(batchSize !== undefined ? { batchSize } : {}),
          ...(apply !== undefined ? { apply } : {}),
          chain,
        });
      }
    }

    return {
      applied: apply === true,
      scanned: page.page.length,
      written,
      alreadyCorrect,
      // Every body with an alias of either kind — a run reporting 0 after a campaign means the
      // ETL's claims never landed, which is otherwise invisible until someone searches for a name.
      withAliases,
      failed,
      deferred,
      stopped: !isDone && !moved,
      cursor: resume,
      isDone,
    };
  },
});

/** Bodies one repair page reads at most; the byte cap usually binds first. */
const SEARCH_TEXT_PAGE = 200;
/** A repair page's real-byte cap: room for the heaviest outline (1 MiB) several times over. */
const SEARCH_TEXT_PAGE_BYTES = 6 * MiB;
/** One body's rewrite, isolated: a re-read of the body (its outline) and one patch. */
const SEARCH_TEXT_ITEM: ItemBudget = {
  limits: { bytesRead: 2 * MiB, documentsRead: 4, databaseQueries: 4, documentsWritten: 1 },
  reserve: { bytesRead: 256 * 1024, documentsRead: 10, databaseQueries: 10, documentsWritten: 2 },
};

/**
 * One body's search text, recomputed from the body as it stands and written if it differs — the
 * repair pass's isolated item. Returns whether it wrote.
 */
export const writeSearchTextOne = internalMutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const body = await ctx.db.get(waterBodyId);
    if (!body) return false;
    const searchText = bodySearchTextFor(body as BodyNames);
    if (body.searchText === searchText) return false;
    await ctx.db.patch(waterBodyId, { searchText });
    return true;
  },
});

/**
 * A light projection for the D97 audit: what each body is, what it is called, and which catalog
 * rows it is tied to — **without the polygon** (A07a).
 *
 * Separate from `listForReconcile`, which carries geometry and therefore pages at 100. The audit's
 * questions are about *attributes* — how much of `other` could borrow a class from NHD, whether a
 * name keyword agrees with the catalog's own type — and answering them a hundred rows at a time
 * because of polygons nobody reads would be the expensive way to be slow.
 */
export const listForClassificationAudit = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(2000, Math.max(1, batchSize ?? 1000));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    return {
      rows: page.page.map((b) => ({
        type: b.type,
        name: b.name,
        // The join key back to the offline artifacts — `.scratch/corpus.ndjson` carries the polygons
        // this projection deliberately omits, and an audit that needs geometry (bay containment,
        // say) joins the two rather than paging 18,383 polygons a hundred at a time.
        externalId: b.externalId ?? null,
        nhdId: b.nhdId ?? null,
        acres: Math.round((b.surfaceAreaSqM ?? 0) / 4046.8564224),
        // Depth rides along because the class rules now read it: an unnamed body deep enough to be
        // unambiguously a lake is promoted out of `unclassified` rather than waiting for a moderator.
        maxDepthM: b.maxDepthM ?? null,
        meanDepthM: b.meanDepthM ?? null,
        // Elevation separates a tidal bay from a lake bay better than geometry does: the ocean is at
        // zero and every lake in the region is not.
        elevationM: b.elevationM ?? null,
      })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

export const backfillWaterBodyKeys = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    // Held to `backfillCells`' page: each minted key re-syncs the body's Corpus tasks, the same
    // per-body sync a dense page of that pass is refused on past 200.
    const numItems = Math.min(
      BACKFILL_CELLS_MAX_PAGE,
      Math.max(1, batchSize ?? BACKFILL_CELLS_MAX_PAGE),
    );
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    let minted = 0;
    let alreadySet = 0;
    for (const body of page.page) {
      if (body.waterBodyKey !== undefined) {
        alreadySet++;
        continue;
      }
      const waterBodyKey = `wb_${crypto.randomUUID()}`;
      await ctx.db.patch(body._id, { waterBodyKey });
      // A task's search text carries the body's ids.
      await syncBodyTasks(ctx, body._id, { body: { ...body, waterBodyKey } });
      minted++;
    }
    return {
      minted,
      alreadySet,
      scanned: page.page.length,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

export const backfillCatalogIds = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    let patched = 0;
    let alreadySet = 0;
    let noExternalId = 0;
    for (const body of page.page) {
      const want = deriveCatalogIds(body);
      if (Object.keys(want).length === 0) {
        noExternalId++;
        continue;
      }
      // Never overwrite. A value already present was either set by a later import or by a
      // reconciliation, and both outrank a restatement of what the row shipped with.
      const patch: Record<string, unknown> = {};
      if (want.osmId !== undefined && body.osmId === undefined) patch.osmId = want.osmId;
      if (want.nhdId !== undefined && body.nhdId === undefined) patch.nhdId = want.nhdId;
      if (body.geometrySource === undefined && want.geometrySource !== undefined) {
        patch.geometrySource = want.geometrySource;
      }
      if (Object.keys(patch).length === 0) {
        alreadySet++;
        continue;
      }
      await ctx.db.patch(body._id, patch);
      patched++;
    }
    return {
      patched,
      alreadySet,
      noExternalId,
      scanned: page.page.length,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * The most bodies one `backfillCells` page walks, and its default (B01-7b). A body whose score moves
 * re-syncs its open Corpus tasks in the same transaction (`rankFollowsScore`), so a dense page — every
 * body holding every reason task and five pairs — is refused on index ranges between 200 and 250
 * bodies in the harness (`scoreRanks.test.ts`); 100 keeps twice the margin, called by the CLI or by
 * hand. It was 200 by default and 500 at most before the re-rank.
 */
export const BACKFILL_CELLS_MAX_PAGE = 100;

/**
 * Internal migration (run via `pnpm exec convex run`) that re-derives a body's D49 prominence and
 * rebuilds its cell rows (A01) — the path from the old centroid index to the ladder grid, and the
 * repair path for any body whose scores predate a scoring change.
 *
 * **Paginated, deliberately.** Its predecessor `collect()`-ed the whole table and re-inserted a
 * centroid-index point per body, which read far past Convex's 4,096-reads/mutation cap on anything
 * bigger than the handful of user-created bodies — so the canonical corpus had to be backfilled by
 * re-running the ETL loader instead. That stopped being viable at Phase 02b's ~116k bodies. This
 * walks a `cursor` in bounded batches; the caller loops until `isDone`, and each batch is its own
 * transaction, so an interrupted run resumes rather than restarting.
 *
 * **Run `bodyGeo:backfillMapRows` first** (B01-3x): a re-celled body passes the map writer, and a body
 * with no current map row costs a coarse outline cut and two outline writes — work the map backfill
 * pages smaller for the 1 s limit.
 */
export const backfillCells = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    // Each body costs a `by_body` read plus up to 4 cell writes, so a few hundred per batch sits
    // comfortably inside the mutation's read/write budget with room for a re-cell of every row.
    const numItems = Math.min(
      BACKFILL_CELLS_MAX_PAGE,
      Math.max(1, batchSize ?? BACKFILL_CELLS_MAX_PAGE),
    );
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    // Bodies whose score or zoom moved (B01-7b): the campaign's pass row counts them.
    let rescored = 0;
    for (const body of page.page) {
      // The A06c §4.2 richness term is applied HERE and nowhere else — see `richnessFor` for why, and the
      // warning in `importCanonical` for the ordering that makes it correct.
      const richness = await richnessFor(ctx, body);
      const scores = scoreFields({
        richness,
        surfaceAreaSqM: body.surfaceAreaSqM,
        curatedBoost: body.curatedBoost,
        active: isActive(body),
      });
      const patch: Partial<Doc<'waterBodies'>> = {};
      if (body.displayScore !== scores.displayScore) patch.displayScore = scores.displayScore;
      if (body.minVisibleZoom !== scores.minVisibleZoom)
        patch.minVisibleZoom = scores.minVisibleZoom;
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(body._id, patch);
        rescored++;
        // Its open tasks rank by this score (B01-7b): kept true in this transaction.
        if (patch.displayScore !== undefined) {
          await rankFollowsScore(ctx, body._id, { ...body, ...patch });
        }
      }
      await syncWaterBodyCells(ctx, body._id, {
        bbox: body.bbox,
        minVisibleZoom: scores.minVisibleZoom,
        listed: isListed(body),
        shape: body,
      });
    }
    return {
      reindexed: page.page.length,
      rescored,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Copy `centroid` → `representativePoint` on rows written before the rename (A06c-1).
 *
 * **The transition window in one job.** Convex validates the schema against existing data on push,
 * and dev holds 116,070 rows that predate the new field, so the rename cannot be a single atomic
 * step: `representativePoint` ships optional, every writer sets both, this fills the backlog, and a
 * later change makes it required and drops `centroid`.
 *
 * Paginated for the same reason `backfillCells` is — the whole table cannot be read in one
 * transaction. Idempotent: a row that already has the field is skipped, so re-running costs reads
 * and no writes.
 *
 * Covers all three tables that carried the misnamed field.
 */
export const backfillRepresentativePoint = internalMutation({
  args: {
    table: literals(['waterBodies', 'waterBodySubAreas', 'adminAreas'] as const),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, { table, cursor, batchSize }) => {
    const numItems = Math.min(1000, Math.max(1, batchSize ?? 500));
    const page = await ctx.db.query(table).paginate({ cursor: cursor ?? null, numItems });
    let filled = 0;
    for (const row of page.page) {
      if (row.representativePoint !== undefined) continue;
      await ctx.db.patch(row._id, { representativePoint: row.centroid });
      // A body's label anchor can fall back to it (B01-3x): its map row follows.
      if (table === 'waterBodies') {
        await syncMapRowOfBody(ctx, {
          ...(row as Doc<'waterBodies'>),
          representativePoint: row.centroid,
        });
      }
      filled++;
    }
    return { scanned: page.page.length, filled, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Is anything at all attached to this body — and if so, what?
 *
 * Every table here holds a **human** act against a specific lake: a report, a hazard, a bounty, a
 * put-in, a favorite, a recorded track, a moderator's body feature. A body with any of them is not
 * a puddle no matter what it measures, and deleting it would orphan the row rather than tidy the
 * corpus. Returns the first table that claims it, for the run summary; `null` means unattached.
 *
 * **Two queue tables are deliberately absent.** `recurrenceQueue` and `notificationQueue` have no
 * by-body index — but both are *derived*: a queue row exists only because a hazard, report or bounty
 * for that body exists, all three of which are checked here. No hazard ⇒ no recurrence row to strand.
 */
export async function bodyAttachmentKind(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<string | null> {
  const report = await ctx.db
    .query('reports')
    .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (report) return 'reports';
  const hazard = await ctx.db
    .query('hazards')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (hazard) return 'hazards';
  const recurrence = await ctx.db
    .query('hazardRecurrence')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (recurrence) return 'hazardRecurrence';
  const bounty = await ctx.db
    .query('bounties')
    .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (bounty) return 'bounties';
  const activity = await ctx.db
    .query('gpsActivities')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (activity) return 'gpsActivities';
  const favorite = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (favorite) return 'waterBodyFavorites';
  const putIn = await ctx.db
    .query('putIns')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (putIn) return 'putIns';
  const feature = await ctx.db
    .query('bodyFeatures')
    .withIndex('by_water_body_active', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (feature) return 'bodyFeatures';
  const subArea = await ctx.db
    .query('waterBodySubAreas')
    .withIndex('by_parent', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (subArea) return 'waterBodySubAreas';
  const gateEvent = await ctx.db
    .query('bountyGateEvents')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (gateEvent) return 'bountyGateEvents';
  return null;
}

/**
 * Demote the canonical bodies the D91 floor would never have imported — **paginated, dry by
 * default, and refusing anything with a claim on it.**
 *
 * The rule (`belongsInCorpus`, `@skating/core`) governs what a *future* import writes; it cannot
 * reach the rows already stored, because `importCanonical` upserts and never deletes. This is the
 * other half: one pass that brings the stored corpus into agreement with the rule, driven from
 * `pnpm --filter @skating/etl prune-floor`.
 *
 * **Since A07b this demotes rather than deletes** (founder call, 2026-09-16: a body the rules refuse
 * *"shouldn't leave our database entirely"*). A refused body becomes dormant with reason
 * `not_in_campaign`: on no push surface, drawn only when zoomed in on, and reachable — so the
 * skater who finds it learns why it is not on the active map and can ask for it back. The D91
 * campaign that deleted 102,000 rows ran before this change; those live in the archives and come
 * back one at a time through the request path. `deleted` in the return value is kept as the
 * field name so the ETL wrapper's tallies do not change shape; it now counts demotions.
 *
 * **It runs dry unless `apply` is true.** The tallies are identical either way, so the operator sees
 * exactly what a real run would do before it does it.
 *
 * A body is demoted only when it fails the floor **and** nothing else speaks for it:
 *  - `source: 'user'` is never touched — a skater drew it from a track they recorded (Phase 08).
 *  - `surfaceAreaSqM` absent ⇒ kept. The field is optional; "we can't measure it" is not "it's
 *    small", and a silent delete on a missing number is how you lose Champlain to a schema gap.
 *  - `curatedBoost` set ⇒ kept. An admin promoted it by hand (D49); that outranks a threshold.
 *  - `dedupStatus !== 'clean'`, or any merge pointer ⇒ kept. Reads follow the survivor (D36) and
 *    there is no index from a survivor back to the rows that name it, so a merge target must not
 *    vanish underneath them.
 *  - `removedAt` set ⇒ kept. A soft-delist is an admin act with a reason attached (D48), sometimes a
 *    landowner takedown; deleting the row destroys the record of the takedown along with the body.
 *  - anything attached to it (`bodyAttachmentKind`) ⇒ kept, and named in the summary.
 *
 * Cell rows go through `syncWaterBodyCells` with `listed: false` rather than a hand-rolled delete, so
 * the one tested path that maintains the A01 index stays the only thing that writes to it.
 */
export const pruneBelowAreaFloor = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    /** Actually delete. Absent / false ⇒ count only, write nothing. */
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, batchSize, apply }) => {
    // A body carries its polygon, so a page is bounded by the transaction's **byte** budget long
    // before its document count, and the ceiling has to hold for the worst page rather than the
    // average one: most bodies are a few KB, but a page that happens to contain Lake Champlain
    // carries ~0.3 MiB in one row. 500 measured comfortably inside the limits on the five-state
    // corpus (a candidate also costs ≤ 10 index probes for attachments and ≤ 5 writes to delete),
    // and the cap is what keeps a caller from turning a slow pass into a failed transaction.
    const numItems = Math.min(500, Math.max(1, batchSize ?? 100));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    const kept = {
      clearsFloor: 0,
      areaUnknown: 0,
      userCreated: 0,
      curated: 0,
      dedupOrMerged: 0,
      delisted: 0,
      attached: 0,
      alreadyDormant: 0,
    };
    const attachedBy: Record<string, number> = {};
    let deleted = 0;

    for (const body of page.page) {
      // **The area the import decided on, not the one we draw.** `surfaceAreaSqM` is measured from
      // the simplified polygon; the floor was applied to the source geometry. They differ by a
      // fraction of a percent, which is enough to make a body just over a bar in one measure and
      // just under it in the other — so the import added it and this deleted it, every campaign,
      // forever. `sourceAreaSqM` is that number; the fallback is for rows written before it existed.
      const floorArea = body.sourceAreaSqM ?? body.surfaceAreaSqM;
      if (floorArea === undefined) {
        kept.areaUnknown++;
        continue;
      }
      if (
        belongsInCorpus({
          name: body.name,
          type: body.type,
          surfaceAreaSqM: floorArea,
          includedByRequest: body.includedByRequest,
        })
      ) {
        kept.clearsFloor++;
        continue;
      }
      if (body.source === 'user') {
        kept.userCreated++;
        continue;
      }
      if ((body.curatedBoost ?? 0) !== 0) {
        kept.curated++;
        continue;
      }
      if (
        body.dedupStatus !== 'clean' ||
        body.mergedIntoId !== undefined ||
        (body.duplicateCandidateIds?.length ?? 0) > 0
      ) {
        kept.dedupOrMerged++;
        continue;
      }
      if (body.removedAt !== undefined) {
        kept.delisted++;
        continue;
      }
      const attachment = await bodyAttachmentKind(ctx, body._id);
      if (attachment !== null) {
        kept.attached++;
        attachedBy[attachment] = (attachedBy[attachment] ?? 0) + 1;
        continue;
      }

      // Already dormant on any account ⇒ nothing to do, and not counted as a demotion.
      if (!isActive(body)) {
        kept.alreadyDormant++;
        continue;
      }

      if (apply === true) {
        await demoteBody(ctx, body, { reason: 'not_in_campaign' });
      }
      deleted++;
    }

    return {
      applied: apply === true,
      scanned: page.page.length,
      deleted,
      kept,
      attachedBy,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Demote the stored bodies the campaign's master list did **not** re-affirm — campaign step 6 (A07a;
 * demote-not-delete since A07b, see `pruneBelowAreaFloor` for the founder call).
 *
 * ## The gap this closes, and why the two existing prunes cannot
 *
 * `importCanonical` upserts and never deletes. So after a re-import the corpus is the **union** of
 * what the master list says and whatever was there before — and the two sets do not contain each
 * other: 18,383 stored against 27,074 merged, with real rows on both sides of the difference.
 *
 * Every stored body the new rules now refuse survives that load forever:
 *
 * - a body the ocean veto now catches (a Great Lake, an unnamed 100,000-acre polygon);
 * - a body outside the region mask, or in New York below I-84 (D111);
 * - an unnamed wetland under the 50-acre bar D96 settled after it was imported;
 * - a `salt_pool` or a river that the old classifier dropped into `other` and the new one refuses.
 *
 * **`pruneBelowAreaFloor` can find none of them**, because it only ever asks about area, and
 * `pruneOutsideCoverage` only about a polygon you hand it. This asks the one question that covers
 * every case at once: *did this campaign's master list re-affirm this body?*
 *
 * ## Membership is asserted by the loader, not inferred here
 *
 * `importCanonical` stamps `lastCampaignId` on every row it inserts or patches. A row whose stamp is
 * not the campaign we just ran is a row the master list did not contain — which is exactly the
 * statement we want, and it needs no geometry, no reclassification and no second copy of the rules.
 * Getting it from the data rather than re-deriving it is also what keeps this pass from disagreeing
 * with the import at the edges, which is the failure D97 named: *one deleter, one reporter.*
 *
 * ## Every protection `pruneBelowAreaFloor` honors, honored identically
 *
 * A body carrying user content is **never** deleted, whatever the master list says — that is D93's
 * closing rule and it is the reason the whole campaign patches in place. `source: 'user'`, a
 * `curatedBoost`, a soft-delist, a dedup or merge pointer, `includedByRequest` (A07b's whole point),
 * and any attachment all keep a row. The shared predicate is `protectedFromPrune`, so the two passes
 * cannot drift.
 *
 * **Dry by default**, like both of its siblings: the tallies are identical either way.
 */
export const pruneNotInCampaign = internalMutation({
  args: {
    /** The campaign whose master list defines membership. Required — there is no sane default. */
    campaignId: v.string(),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    apply: v.optional(v.boolean()),
    /**
     * How much of a page this pass is allowed to delete before it refuses — **the blast radius**
     * (A07a second audit).
     *
     * The prune's whole premise is that a row the campaign did not stamp is a row the master list did
     * not contain. That premise fails silently in one specific, likely way: `load.ts` deliberately
     * survives isolated batch failures (`MAX_CONSECUTIVE_BATCH_FAILURES = 5`), and every body in a
     * failed batch of ~150 is left unstamped. Nothing distinguishes those from bodies the rules now
     * refuse, so a load that reported success with three failed batches would hand this pass 450 real
     * lakes to delete, named twenty at a time in a summary nobody reads to the end.
     *
     * A whole-corpus replacement is not what step 6 is for — the expected deletion is the difference
     * between two master lists, which is a few percent. So a page that is mostly deletions is
     * evidence the premise broke, and the pass stops and says so.
     *
     * **Check the load's run row first.** This is the mechanical backstop, not the check: `load.ts`
     * records `batchFailures`, and a non-zero count there means do not run this at all.
     */
    maxDeleteFraction: v.optional(v.number()),
  },
  handler: async (ctx, { campaignId, cursor, batchSize, apply, maxDeleteFraction }) => {
    if (campaignId.trim().length === 0) {
      throw new ConvexError('pruneNotInCampaign: campaignId must not be empty');
    }
    const deleteCap =
      maxDeleteFraction === undefined
        ? DEFAULT_MAX_DELETE_FRACTION
        : Math.min(1, Math.max(0, maxDeleteFraction));
    // **Bounded by READS, not by bytes — and the first version got this wrong** (A07a, found by
    // running it 2026-08-07).
    //
    // `pruneBelowAreaFloor`'s page limit is about polygon bytes, and this mutation inherited the
    // number without inheriting the arithmetic. The binding constraint here is different:
    // `bodyAttachmentKind` runs on every body the campaign did **not** re-affirm and costs **10
    // index reads** (reports, hazards, recurrence, bounties, tracks, favorites, put-ins, features,
    // sub-areas, gate events). Convex allows 4,096 reads per execution, so a page of 500 whose rows
    // are mostly deletion candidates asks for 5,000+ and dies:
    //
    // ```
    // Uncaught Error: Too many reads in a single function execution (limit: 4096)
    //     at async bodyAttachmentKind
    // ```
    //
    // It is the worst shape of limit to advertise, because it depends on the *data* rather than the
    // page: the first page of the real run had 11 candidates and sailed through at 500, so an
    // operator learns that 500 works and then hits the wall somewhere in the middle of a campaign,
    // where the un-reaffirmed rows happen to cluster.
    //
    // 250 leaves the worst case — every row on the page a candidate — at 2,750 reads.
    const numItems = Math.min(PRUNE_MAX_PAGE, Math.max(1, batchSize ?? 100));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    const kept = {
      reaffirmed: 0,
      userCreated: 0,
      curated: 0,
      includedByRequest: 0,
      dedupOrMerged: 0,
      delisted: 0,
      attached: 0,
      alreadyDormant: 0,
    };
    const attachedBy: Record<string, number> = {};
    /** Named, not just counted — a deletion nobody can inspect is one nobody can veto. */
    const sample: { name: string; externalId?: string; acres: number }[] = [];
    /**
     * Classified first, deleted second — so the blast-radius guard can see the whole page.
     *
     * The first version deleted inline, which meant a page that turned out to be 90% deletions had
     * already destroyed 90% of itself by the time anything could object.
     */
    const doomed: Doc<'waterBodies'>[] = [];

    for (const body of page.page) {
      if (body.lastCampaignId === campaignId) {
        kept.reaffirmed++;
        continue;
      }
      if (body.source === 'user') {
        kept.userCreated++;
        continue;
      }
      if (body.includedByRequest === true) {
        kept.includedByRequest++;
        continue;
      }
      // **A boost of zero is not a curation decision** (2026-08-07), and this used to read
      // `!== undefined`, which meant the field merely being *present* shielded a body from every
      // future prune. `pruneBelowAreaFloor` — written first — already had it right, so the two
      // passes disagreed about what "curated" means, which is the drift this codebase exists to
      // object to.
      //
      // Measured on dev: of 20 boosted bodies, 16 carry a real `0.3` and 4 carry a no-op `0`. Two of
      // those four were **South Bay** and **Half Moon Cove** on Cobscook Bay — tidal water the salt
      // veto had correctly refused, surviving two campaigns on a value that changes nothing about
      // how they draw.
      //
      // A **negative** boost is still a real decision (an admin demoting a body), which is why the
      // test is `!== 0` rather than `> 0`.
      if ((body.curatedBoost ?? 0) !== 0) {
        kept.curated++;
        continue;
      }
      if (
        body.dedupStatus !== 'clean' ||
        body.mergedIntoId !== undefined ||
        (body.duplicateCandidateIds?.length ?? 0) > 0
      ) {
        kept.dedupOrMerged++;
        continue;
      }
      if (body.removedAt !== undefined) {
        kept.delisted++;
        continue;
      }
      const attachment = await bodyAttachmentKind(ctx, body._id);
      if (attachment !== null) {
        kept.attached++;
        attachedBy[attachment] = (attachedBy[attachment] ?? 0) + 1;
        continue;
      }

      if (!isActive(body)) {
        kept.alreadyDormant++;
        continue;
      }

      if (sample.length < PRUNE_SAMPLE_CAP) {
        sample.push({
          name: body.name,
          externalId: body.externalId,
          acres: Math.round((body.surfaceAreaSqM ?? 0) / SQ_M_PER_ACRE_LOCAL),
        });
      }
      doomed.push(body);
    }

    const deleted = doomed.length;
    const fraction = page.page.length === 0 ? 0 : deleted / page.page.length;
    // **The guard fires in both modes**, so a dry run reports the refusal instead of quietly
    // printing a number the operator would then apply. It does **not** fire on a page too small for
    // a fraction to mean anything: three rows of which two are unstamped is 67% and no evidence at
    // all, and a guard that cries wolf on the tail page of every run is one somebody switches off.
    if (page.page.length >= PRUNE_GUARD_MIN_PAGE && fraction > deleteCap) {
      throw new ConvexError(
        `pruneNotInCampaign: ${deleted} of ${page.page.length} rows on this page are not in ` +
          `campaign "${campaignId}" (${Math.round(fraction * 100)}% > ${Math.round(deleteCap * 100)}%). ` +
          'That is a whole-corpus replacement, not a difference between two master lists — check the ' +
          'load run row for failed batches before raising maxDeleteFraction.',
      );
    }

    if (apply === true) {
      for (const body of doomed) {
        await demoteBody(ctx, body, { reason: 'not_in_campaign' });
      }
    }

    return {
      applied: apply === true,
      scanned: page.page.length,
      deleted,
      deleteFraction: Math.round(fraction * 1000) / 1000,
      kept,
      attachedBy,
      sample,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * The largest page `pruneNotInCampaign` will take — **derived from the read budget, not chosen**.
 *
 * `bodyAttachmentKind` costs 10 index reads per un-reaffirmed body and Convex allows 4,096 per
 * execution, so the worst case (every row a candidate) is `10 × n + n`. At 250 that is 2,750; at the
 * 500 this used to allow, it is 5,500 and the mutation dies mid-campaign. See the handler.
 */
const PRUNE_MAX_PAGE = 250;

/**
 * Bodies named per page by `pruneNotInCampaign` — **all of them, not a sample**.
 *
 * This was 20, which made a dry run a *sample* of what it would delete rather than a manifest of it.
 * The docstring's own justification is *"a deletion nobody can inspect is one nobody can veto"*, and
 * you cannot veto what you were not shown: at ~21 deletions per page on the real run, a cap of 20 was
 * quietly withholding the tail of most pages.
 *
 * Set to the page ceiling so every candidate on a page is named. The cost is a return value of at
 * most 250 short objects — about 20 KB, for the one call in this campaign whose output somebody is
 * meant to read line by line before saying yes.
 */
const PRUNE_SAMPLE_CAP = PRUNE_MAX_PAGE;

/**
 * The default blast radius for `pruneNotInCampaign` — **a third of a page**.
 *
 * Set against what step 6 is actually for: the difference between two master lists. The last measured
 * gap was 18,383 stored against ~25,500 in the list with neither containing the other, so the
 * expected deletion is single-digit percent and clusters (out-of-region residue, a class the veto now
 * refuses). A page where a third of the rows went unstamped is not that shape — it is a load that did
 * not finish, and the founder's own framing for the corpus applies: trim later, never delete on
 * absence of evidence.
 *
 * Raise it deliberately, per invocation, once the load's run row shows zero failed batches.
 */
const DEFAULT_MAX_DELETE_FRACTION = 0.33;

/**
 * How many rows a page needs before its deletion *fraction* is evidence of anything.
 *
 * Twenty-five. Below that the ratio is dominated by its own denominator — a page of three rows of
 * which two are unstamped reads as 67% and means nothing — and the last page of any paginated run is
 * short by construction. A guard that fires on the tail of every campaign is a guard somebody
 * disables, which would cost more than the one it protects against.
 */
const PRUNE_GUARD_MIN_PAGE = 25;

/**
 * Demote water we no longer claim to cover — the corpus edge that is not the map's edge. (Deleted
 * until A07b; now dormant with reason `not_in_campaign`, like the other two prunes — see
 * `pruneBelowAreaFloor` for the founder call.)
 *
 * ## Why there is anything to delete
 *
 * Coverage and rendering used to be one decision because the basemap was a bbox extract whose
 * southern edge — 41.2°N, just above Manhattan — cut both off together. The map now renders all of
 * New York, and the corpus deliberately does not follow it down (founder, 2026-08-05): Poughkeepsie
 * should appear on the map, and we should not be telling anyone about the ice on Kensico Reservoir.
 * Splitting the two left this residue, everything imported between 41.2°N and the county line while
 * they were still one question.
 *
 * ## Why the shapes are an argument
 *
 * The first draft resolved each body's centroid through `adminAreas` and asked which county it was
 * in. That is the *right* question and the wrong way to ask it at corpus scale: a place resolution
 * reads town, county and state polygons, and a page dense with downstate bodies blew Convex's 16 MB
 * per-execution read budget however small the page got. Taking the polygons as an argument makes
 * the whole pass allocation-free — the caller reads `downstate-ny-coarse.geojson`, written by
 * `pnpm --filter @skating/admin-areas build-region` from the same TIGER counties the map's mask is
 * cut from, so the line in the corpus and the line on the map cannot drift apart.
 *
 * It also leaves this general: it prunes bodies inside whatever polygons it is handed, and the next
 * coverage change is a different file rather than a different mutation.
 *
 * ## What it will not delete
 *
 * Exactly what `pruneBelowAreaFloor` will not, and for the same reason: a coverage decision is about
 * *our* data, and a body someone has reported on, favorited, drawn a hazard on or created by hand
 * has stopped being only ours. Those are kept and named in the summary, so the residue is visible
 * rather than silently spared. Cell rows go through `syncWaterBodyCells` with `listed: false`, never
 * a hand-rolled delete, or the ladder grid keeps pointing at bodies that no longer load.
 *
 * **Dry by default.** `apply` absent counts and writes nothing, which is the mode to run first and
 * the mode a mistyped invocation lands in.
 */
export const pruneOutsideCoverage = internalMutation({
  args: {
    /** The areas to prune, as GeoJSON polygons — see above for where they come from. */
    exclude: v.array(geoJson),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    /** Actually delete. Absent / false ⇒ count only, write nothing. */
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, { exclude, cursor, batchSize, apply }) => {
    if (exclude.length === 0) throw new Error('pruneOutsideCoverage: no polygons to prune inside');
    // One bbox over the whole exclusion set, so a body nowhere near it costs four comparisons rather
    // than a point-in-polygon walk. Almost every body in a five-state corpus is nowhere near it.
    const boxes = exclude.map((polygon) => polygonBBox(polygon as Polygon | MultiPolygon));
    const gate = {
      minLng: Math.min(...boxes.map((b) => b.minLng)),
      minLat: Math.min(...boxes.map((b) => b.minLat)),
      maxLng: Math.max(...boxes.map((b) => b.maxLng)),
      maxLat: Math.max(...boxes.map((b) => b.maxLat)),
    };

    // Bounded by the transaction's byte budget, not its document count — see `pruneBelowAreaFloor`
    // for the worked reasoning.
    const numItems = Math.min(500, Math.max(1, batchSize ?? 100));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    const kept = { inCoverage: 0, userCreated: 0, attached: 0, alreadyDormant: 0 };
    const attachedBy: Record<string, number> = {};
    let deleted = 0;

    for (const body of page.page) {
      // `centroid` is `pointOnFeature` and can sit on the shoreline rather than inside the water
      // (see its own note), which for a county-scale test is close enough — a body straddling the
      // line is decided by whichever side its representative point landed, and either answer is
      // within the rule we are enforcing.
      const point = body.centroid;
      const near =
        point.lng >= gate.minLng &&
        point.lng <= gate.maxLng &&
        point.lat >= gate.minLat &&
        point.lat <= gate.maxLat;
      const inside =
        near &&
        exclude.some((polygon, i) => {
          const box = boxes[i];
          if (
            box === undefined ||
            point.lng < box.minLng ||
            point.lng > box.maxLng ||
            point.lat < box.minLat ||
            point.lat > box.maxLat
          ) {
            return false;
          }
          return pointInPolygon(point, polygon as Polygon | MultiPolygon);
        });
      if (!inside) {
        kept.inCoverage++;
        continue;
      }
      if (body.source === 'user') {
        kept.userCreated++;
        continue;
      }
      const attachment = await bodyAttachmentKind(ctx, body._id);
      if (attachment !== null) {
        kept.attached++;
        attachedBy[attachment] = (attachedBy[attachment] ?? 0) + 1;
        continue;
      }

      // Already dormant on any account ⇒ nothing to do, and not counted as a demotion.
      if (!isActive(body)) {
        kept.alreadyDormant++;
        continue;
      }

      if (apply === true) {
        await demoteBody(ctx, body, { reason: 'not_in_campaign' });
      }
      deleted++;
    }

    return {
      applied: apply === true,
      scanned: page.page.length,
      deleted,
      kept,
      attachedBy,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * How far our shoreline may differ from HydroLAKES' before the run says so (D85).
 *
 * **2×, and deliberately loose.** The two are measuring different polygons — different water mask,
 * different date, different resolution — so ordinary disagreement is expected and is not a finding.
 * This is a *broken-join* detector, not an accuracy bar: a factor of two on a lake big enough for
 * HydroLAKES to carry at all means we matched the wrong body or mishandled its rings.
 */
const SHORELINE_CROSS_CHECK_RATIO = 2;

// Bathymetry contour coverage (A06c-1 / A06c §4.2) is `contourCoverage.ts` (D371).

// ── Elevation (A06c §1.1) ───────────────────────────────────────────────────────────────────────

/**
 * Page the corpus for bodies whose elevation the DEM pass should look up.
 *
 * **Paginated and filtered server-side**, the `backfillCells` shape: 116,070 bodies cannot be
 * `.collect()`-ed, and the loader has no business deciding what to skip — the precedence rule lives
 * next to the write that enforces it, or the two drift.
 *
 * Two exclusions, and they are the difference between a resumable pass and a pass that redoes its
 * work every time it is interrupted:
 * - **`operator`-sourced rows are never returned**, so a moderator's value costs no quota and can
 *   never be overwritten by a race between the read and the write.
 * - **Rows already carrying a `dem_glo90` reading are skipped** unless `refresh` is set, so a
 *   re-run after a failure resumes rather than restarts. `refresh` exists for the day the DEM
 *   changes; it is not the normal path.
 *
 * Returns the point to sample — `interiorPoint` where the re-import has set one, `centroid`
 * otherwise. A DEM read on a bank is biased upward by the bank, which is the whole reason
 * `interiorPoint` exists.
 */
export const listNeedingElevation = internalQuery({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    refresh: v.optional(v.boolean()),
    /**
     * Only return bodies the canonical import would keep — `belongsInCorpus`, imported, not restated.
     * That predicate rather than the bare area floor, so a body admitted by request (A07b) gets its
     * elevation like any other; before A07a this pass was stricter than the prune, so a below-floor
     * body with a report on it would have survived forever with no elevation and nothing saying so.
     *
     * **Paging is free; API calls are not.** Open-Meteo's free tier counts each *coordinate* against
     * the quota, so a 100-coordinate request costs ~100 calls and a corpus-wide pass is ~12 days of
     * free-tier allowance. Scanning every body costs nothing, so the filter belongs here — between
     * the cheap read and the expensive lookup — rather than on the caller.
     *
     * **A boolean, not a threshold, and that is the point.** This was briefly a `minAreaSqM` number
     * with a comment saying it mirrored the import's rule. It drifted within hours: the rule became
     * `>= 5 acres OR (named AND >= 1 acre)` while the copy here still said `named OR >= 5 acres`,
     * which is strictly more permissive — it would have spent quota on sub-one-acre named bodies
     * that `pruneBelowAreaFloor` deletes. Importing the predicate makes "the current rule" true by
     * construction; a parameter invites a caller to invent a different floor.
     */
    importFloorOnly: v.optional(v.boolean()),
    /**
     * Also enrich bodies that are not active (A07b). Off by default: a dormant body is one nobody is
     * shown, and fetching elevation for 24,000 of them is exactly the cost the founder asked
     * trimming to save. A body that comes back is stamped `activatedAt`, and the next run picks it
     * up without this flag.
     */
    includeDormant: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, batchSize, refresh, importFloorOnly, includeDormant }) => {
    const numItems = Math.min(1000, Math.max(1, batchSize ?? 500));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    const belowFloor = (body: Doc<'waterBodies'>) =>
      !belongsInCorpus({
        name: body.name ?? '',
        surfaceAreaSqM: body.surfaceAreaSqM ?? 0,
        includedByRequest: body.includedByRequest,
      });
    let dormant = 0;
    const targets = page.page
      .filter((body) => {
        if (body.elevationSource === 'operator') return false;
        if (includeDormant !== true && !isActive(body)) {
          dormant++;
          return false;
        }
        if (importFloorOnly === true && belowFloor(body)) return false;
        return refresh === true || body.elevationM === undefined;
      })
      .map((body) => {
        const point = body.interiorPoint ?? body.representativePoint ?? body.centroid;
        return {
          waterBodyId: body._id,
          lat: point.lat,
          lng: point.lng,
          // **What the row already holds, so a source swap can be measured before it happens.**
          // D101 asks for the datum comparison *before* re-stamping — "a source swap that silently
          // changes a datum would move every decile in `regionStats` and look like a data-quality
          // improvement" — and the loader cannot compute a delta against a value it was never
          // handed. Free here: the document is already read.
          ...(body.elevationM !== undefined ? { storedElevationM: body.elevationM } : {}),
          ...(body.elevationSource !== undefined ? { storedSource: body.elevationSource } : {}),
          // **So a caller can scope to the bodies its question actually reaches.** The radar geocode
          // is the only path by which a wrong elevation gets in front of a skater, and it only ever
          // touches bodies above `SATELLITE_MIN_AREA_SQM` — 9,004 of 24,838. Free here: the document
          // is already read, and the alternative is a second pass to look up areas one at a time.
          ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
        };
      });
    return {
      targets,
      scanned: page.page.length,
      // Counted so a filtered run can say how much of the corpus it deliberately walked past —
      // otherwise "scanned 116,070, looked up 16,817" reads like a 14% failure rather than a 14%
      // target.
      belowFloor: importFloorOnly === true ? page.page.filter(belowFloor).length : 0,
      /** Walked past for not being active — the A07b saving, made visible in the run row. */
      dormant,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Write a batch of DEM elevations (A06c §1.1).
 *
 * **Re-checks the operator rung at write time** even though `listNeedingElevation` already filtered
 * on it. The read and the write are separate transactions and a 116k-body pass takes minutes, so a
 * moderator can set an override in between — and the failure mode of getting that wrong is silent:
 * the override simply disappears and nobody knows which lakes lost one.
 *
 * Implausible readings are counted and dropped rather than stored (`isPlausibleElevationM`), on the
 * same reasoning as the OSM depth tag's strict parse: a wrong number here renders as a fact.
 */
export const importElevations = internalMutation({
  args: {
    elevations: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        elevationM: v.number(),
        /**
         * The raster this reading came off (D104). Optional so a 3DEP row that answered without
         * them still lands — the elevation is the payload, and refusing it for missing metadata
         * would trade a real number for bookkeeping.
         */
        resolutionM: v.optional(v.number()),
        rasterId: v.optional(v.number()),
      }),
    ),
    /**
     * Which DEM these readings came from. **Required, and not defaulted**, because this mutation
     * used to hardcode `dem_glo90` — so the day the source changed, every 1 m LiDAR reading would
     * have been stamped as a 90 m Copernicus one and the D101 datum comparison would have had
     * nothing left to compare.
     */
    source: literals(ELEVATION_SOURCES),
  },
  handler: async (ctx, { elevations, source }) => {
    if (source === 'operator') {
      // A bulk import is by definition not a moderator typing a surveyed number, and letting it
      // claim that rung would make the one value the ladder protects unprotectable.
      throw new Error(
        'importElevations refuses the `operator` rung: it is a human override, set through the ' +
          'editor, and an import claiming it would be able to overwrite itself forever after.',
      );
    }
    let updated = 0;
    let operatorHeld = 0;
    let implausible = 0;
    let missing = 0;
    for (const { waterBodyId, elevationM, resolutionM, rasterId } of elevations) {
      const body = await ctx.db.get(waterBodyId);
      if (!body) {
        missing++;
        continue;
      }
      if (!canOverwriteElevation(body.elevationSource)) {
        operatorHeld++;
        continue;
      }
      if (!isPlausibleElevationM(elevationM)) {
        implausible++;
        continue;
      }
      await queueLibraryRefresh(ctx, [waterBodyId]);
      await ctx.db.patch(waterBodyId, {
        elevationM,
        elevationSource: source,
        // Written as `undefined` rather than skipped when absent, so a re-stamp from a source that
        // carries no raster metadata clears the previous source's — a stale 1 m label on a 90 m
        // reading is worse than no label.
        elevationResolutionM: resolutionM,
        elevationRasterId: rasterId,
      });
      updated++;
    }
    return { updated, operatorHeld, implausible, missing };
  },
});

/**
 * Take back an elevation we no longer believe (A07a-3 follow-up, 2026-08-26).
 *
 * > **Founder, 2026-08-26:** *"It sounds like we should build a path to fix elevations that appear
 * > implausible so that existing bodies with weird elevations can be properly overwritten?"*
 *
 * ## ⚠ Why `importElevations` could not already do this
 *
 * Every write path here is *additive*: a pass proposes a number and the ladder decides whether it
 * wins. That has no expression for **"the number we stored is not a water surface"**, because the
 * pass that reaches that conclusion produces no number to propose — it produces a refusal, and a
 * refusal was simply never sent. So a stored value outlives the rule that would now reject it, which
 * is how an unnamed body near Albany still carries **−10.62 m**: the dredged navigation channel to
 * Albany, which 3DEP mapped correctly and we read as a lake surface.
 *
 * Tightening a threshold therefore did nothing on its own. `isPlausibleElevationM` guards the door;
 * nothing swept the room.
 *
 * ## What it will not do
 *
 * **A moderator's value is untouchable**, on exactly the reasoning `canOverwriteElevation` already
 * encodes: a human who typed a surveyed number knows more than a DEM, and an automated sweep that
 * quietly reverted them would make the override worthless the next time a pass ran.
 *
 * ⚠ **And it does not decide anything.** The judgment lives in the pass — see `demIdentify`, where
 * a set of rasters is read for consensus and for whether that consensus is about water or about the
 * ground under it. This clears what it is told to clear and counts what it did. **The caller owns
 * the blast radius**: a service returning junk could refuse every point in the corpus, and the cap
 * that stops 25,000 elevations being wiped on a bad afternoon belongs where the total is known, not
 * in a mutation that only ever sees a batch of 200.
 */
export const retractElevations = internalMutation({
  args: {
    waterBodyIds: v.array(v.id('waterBodies')),
    /** Why, for the audit trail — e.g. `below-surface` or `disputed`. Never shown to a skater. */
    reason: v.string(),
  },
  handler: async (ctx, { waterBodyIds, reason }) => {
    let retracted = 0;
    let operatorHeld = 0;
    let alreadyEmpty = 0;
    let missing = 0;
    for (const waterBodyId of waterBodyIds) {
      const body = await ctx.db.get(waterBodyId);
      if (!body) {
        missing++;
        continue;
      }
      if (!canOverwriteElevation(body.elevationSource)) {
        operatorHeld++;
        continue;
      }
      if (body.elevationM === undefined) {
        alreadyEmpty++;
        continue;
      }
      // The raster metadata goes with the reading. A resolution and a raster id describing a number
      // that is no longer there would be provenance for nothing — and worse, would make the row look
      // stamped to anything counting coverage by `elevationSource`.
      await queueLibraryRefresh(ctx, [waterBodyId]);
      await ctx.db.patch(waterBodyId, {
        elevationM: undefined,
        elevationSource: undefined,
        elevationResolutionM: undefined,
        elevationRasterId: undefined,
      });
      retracted++;
    }
    return { retracted, operatorHeld, alreadyEmpty, missing, reason };
  },
});

// ── Winter wind rose (A06c §1.4b) ───────────────────────────────────────────────────────────────

/**
 * Page the corpus for bodies whose wind rose is worth fetching.
 *
 * **Only bodies that could ever use one.** The caption suppresses the wind clause below
 * `MIN_FETCH_CLAUSE_M`, so a body whose longest fetch is under that threshold would spend WIND
 * Toolkit requests on a number nothing will ever render. That filter is what turns a 116,070-body
 * pass into a few thousand — and the requests are the scarce resource here (10,000/day, one point
 * and one year each), not the storage.
 *
 * Returns the point to sample and the body's current rose state, so the loader can dedupe by grid
 * cell before spending anything.
 */
export const listNeedingWindRose = internalQuery({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    refresh: v.optional(v.boolean()),
    /** Minimum longest-fetch to qualify; defaults to the caption's own floor. */
    minFetchM: v.optional(v.number()),
    /**
     * The import rule, same predicate and same reason as `listNeedingElevation` — `belongsInCorpus`,
     * imported rather than restated. A rose costs five WIND Toolkit requests against a 10,000/day
     * allowance, and a body `pruneBelowAreaFloor` is about to delete is not worth one of them.
     *
     * Expected to change little — qualifying on fetch already selects big water — but "expected" is
     * not "measured", and the run reports `belowFloor` either way.
     */
    importFloorOnly: v.optional(v.boolean()),
    /** Also enrich bodies that are not active — see `listNeedingElevation` (A07b). */
    includeDormant: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { cursor, batchSize, refresh, minFetchM, importFloorOnly, includeDormant },
  ) => {
    const numItems = Math.min(1000, Math.max(1, batchSize ?? 500));
    const floor = minFetchM ?? MIN_FETCH_CLAUSE_M;
    let belowFloor = 0;
    let dormant = 0;
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    const targets = page.page
      .filter((body) => {
        if (!isListed(body)) return false;
        if (includeDormant !== true && !isActive(body)) {
          dormant++;
          return false;
        }
        if (!refresh && body.windRose !== undefined) return false;
        if (
          importFloorOnly === true &&
          !belongsInCorpus({
            name: body.name ?? '',
            surfaceAreaSqM: body.surfaceAreaSqM ?? 0,
            includedByRequest: body.includedByRequest,
          })
        ) {
          belowFloor++;
          return false;
        }
        const fetchProfileM = body.fetchProfileM;
        if (!fetchProfileM || fetchProfileM.length === 0) return false;
        return Math.max(...fetchProfileM) >= floor;
      })
      .map((body) => {
        const point = body.interiorPoint ?? body.representativePoint ?? body.centroid;
        return { waterBodyId: body._id, lat: point.lat, lng: point.lng };
      });
    return {
      targets,
      scanned: page.page.length,
      belowFloor,
      dormant,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Write a batch of winter wind roses.
 *
 * **Validates the rose shape server-side** rather than trusting the loader: a rose stored as raw
 * hour counts instead of frequencies is still sixteen plausible numbers, and it would scale every
 * exposure index by the hours sampled — which changes no ranking and breaks every threshold. See
 * `isPlausibleWindRose`.
 */
export const importWindRoses = internalMutation({
  args: {
    roses: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        /**
         * **Optional, and that is the point of the A07a-3 split.** A cell with too few winter hours
         * stores no rose — a percentage of a thin sample renders identically to one of a thick
         * sample — but its strong-wind *counts* are absolute and carry their own denominator, so
         * they are honest at any sample size. One of the two can arrive without the other.
         */
        rose: v.optional(v.array(v.number())),
        strongWindHours: v.optional(v.array(v.number())),
        /** Mean m/s per sector; `null` per sector with no readable speed. See the schema field. */
        meanWindMps: v.optional(v.array(v.union(v.number(), v.null()))),
        sampledWindHours: v.optional(v.number()),
        strongWindMinMps: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { roses }) => {
    let updated = 0;
    let malformed = 0;
    let missing = 0;
    for (const entry of roses) {
      const body = await ctx.db.get(entry.waterBodyId);
      if (!body) {
        missing++;
        continue;
      }
      const patch: Partial<Doc<'waterBodies'>> = {};
      if (entry.rose !== undefined) {
        if (!isPlausibleWindRose(entry.rose)) {
          malformed++;
          continue;
        }
        patch.windRose = entry.rose;
        patch.windRoseSource = 'wtk_2km';
      }
      const sustained = {
        strongWindHours: entry.strongWindHours,
        sampledWindHours: entry.sampledWindHours,
      };
      if (entry.strongWindHours !== undefined || entry.sampledWindHours !== undefined) {
        // **The three travel together or not at all.** Counts without their denominator cannot be
        // turned into a rate, and counts without the threshold they were taken at cannot be
        // compared across a corpus that has been re-derived — which `--min-mps` makes routine.
        if (!isPlausibleStrongWindHours(sustained) || entry.strongWindMinMps === undefined) {
          malformed++;
          continue;
        }
        patch.strongWindHours = entry.strongWindHours;
        patch.sampledWindHours = entry.sampledWindHours;
        patch.strongWindMinMps = entry.strongWindMinMps;
      }
      // Mean speed rides with the sustained-wind block but is validated separately: it has its own
      // denominator (hours with a readable speed) and can legitimately be absent when the counts
      // are present, so gating it on `isPlausibleStrongWindHours` would reject honest rows.
      if (entry.meanWindMps !== undefined) {
        if (!isPlausibleMeanWindMps(entry.meanWindMps)) {
          malformed++;
          continue;
        }
        patch.meanWindMps = entry.meanWindMps;
      }
      if (Object.keys(patch).length === 0) {
        malformed++;
        continue;
      }
      await ctx.db.patch(entry.waterBodyId, patch);
      await queueLibraryRefresh(ctx, [entry.waterBodyId]);
      updated++;
    }
    return { updated, malformed, missing };
  },
});

/** Create a user-contributed water body, queued for after-the-fact review (D14/D37). */
export const create = mutation({
  args: {
    name: v.string(),
    type: literals(WATER_BODY_CLASSES),
    /**
     * The recorded skate this body is derived from. **Required** — the geometry is computed
     * server-side from its trusted path, and the client cannot supply a polygon at all.
     */
    activityId: v.id('gpsActivities'),
    /** Set after the user has seen the ranked matches and answered "none of these" (D36). */
    confirmedNew: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    // Minors are read-only (D41) — mirror `reports.create`, so a minor can't push a public map
    // contribution attributed to them.
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot create water bodies');
    }
    const tooLong = nameTooLong(args.name, 'A lake’s name');
    if (tooLong !== null) throw new ConvexError(tooLong);

    // Path-only, enforced at the trust boundary (D14/D36, D37 "the server contract is the boundary").
    // There is no freehand drawing in this app and there is no argument by which a client can hand us
    // a shape: without a trusted path there's no proof of presence and no frame of reference for
    // scale or position, so a body derived from anything else would be a guess that then collects
    // other people's reports.
    const activity = await ctx.db.get(args.activityId);
    if (!activity) throw new ConvexError('Activity not found');
    if (activity.userId !== profile._id) throw new ConvexError('Not your activity');
    if (activity.path?.type !== 'LineString') {
      throw new ConvexError('That skate has no recorded path');
    }
    if (activity.waterBodyId !== undefined) {
      throw new ConvexError('That skate already resolved to a known lake');
    }

    const derived = pathToBody(activity.path as LineString);
    if (derived === null) {
      throw new ConvexError(
        "That recording is too short to map a new lake from — it didn't move far enough.",
      );
    }

    // Match on create (D36): score the derived shape against everything nearby and refuse to mint a
    // duplicate silently. The caller must have seen the ranked matches and said "none of these".
    const { status, matches } = await scoreAgainstNearby(ctx, {
      name: args.name,
      geometry: derived.polygon,
      centroid: derived.centroid,
      bbox: derived.bbox,
    });
    if (matches.length > 0 && args.confirmedNew !== true) {
      throw new ConvexError({
        code: 'possible_duplicate',
        message: 'This looks like water we already know about.',
        candidateIds: matches.map((m) => m.ref),
      });
    }
    // **A takedown cannot be re-drawn around** (A07b, D48's deferred edge (a)). Since removed bodies
    // are listed, the dedup above sees them; and however sure the skater is that this is new water,
    // minting a public body over a pond a landowner asked us to remove is the one outcome
    // `confirmedNew` must not be able to buy. The skate attaches to the removed body instead —
    // `NewWaterPrompt` offers it as a match — and the request path is how it comes back.
    for (const m of matches) {
      const candidate = await ctx.db.get(m.ref);
      if (candidate && standingOf(candidate).standing === 'removed') {
        throw new ConvexError({
          code: 'removed_water',
          message: 'This water was taken off the map. Your skate can still be recorded against it.',
          waterBodyId: m.ref,
        });
      }
    }

    // No boost on a new body, and active: it exists because somebody skated it (A07b).
    const scores = scoreFields({ surfaceAreaSqM: derived.surfaceAreaSqM, active: true });
    let doc: WithoutSystemFields<Doc<'waterBodies'>>;
    // Assigned inside the call, so every writer guard reading this insert's literal still sees it.
    const id = await ctx.db.insert(
      'waterBodies',
      // biome-ignore lint/suspicious/noAssignInExpressions: the literal stays in the call, where the writer guards read its keys.
      (doc = {
        name: args.name,
        // A user-drawn body has one name and no catalog claims — but `searchText` is required, so
        // that a row cannot exist which search is structurally unable to reach.
        searchText: bodySearchTextFor({ name: args.name }),
        type: args.type,
        source: 'user',
        polygon: derived.polygon,
        bbox: derived.bbox,
        centroid: derived.centroid,
        representativePoint: derived.centroid,
        surfaceAreaSqM: derived.surfaceAreaSqM,
        ...scores,
        createdByUserId: profile._id,
        reviewStatus: 'pending' as const, // auto-visible, review-after (D37)
        // The verdict is stamped even when the user confirmed it's new — that stamp is exactly what
        // feeds the Phase 07 moderator merge queue, which has had nothing flowing into it until now.
        dedupStatus: status,
        ...(matches.length > 0
          ? {
              duplicateCandidateIds: matches.map((m) => m.ref),
              // Why each was flagged (B01-7b, GR4): a drawing over a body we carry, with its overlap.
              dedupEvidence: matches.map((m) => ({
                otherId: m.ref,
                reason: 'create-overlap' as const,
                ...(m.iou !== null ? { iou: m.iou } : {}),
              })),
            }
          : {}),
        createdAt: now,
      }),
    );
    // A drawing in review files no pair (the Inbox decides it, GR2); synced so its approval's sync
    // has nothing to catch up on, and the writer stays the one door.
    await syncBodyTasks(ctx, id, { now });
    // Cell-index it for viewport lookups (A01); a pending user body is auto-visible (D37/D48), so it
    // lists immediately. A suspected/near-certain duplicate still lists: hiding it would take any
    // reports filed against it off the map on a machine's guess (D3).
    await syncWaterBodyCells(ctx, id, {
      bbox: derived.bbox,
      minVisibleZoom: scores.minVisibleZoom,
      listed: isListed({ reviewStatus: 'pending', dedupStatus: status }),
      // The body as inserted (D359, B01-3x).
      shape: doc,
    });
    // A skater's drawing waits on a moderator: its Inbox item (B01-5).
    await fileMember(ctx, bodySource(id), { now });
    // Bind the skate to the water it discovered, so the report flow can carry straight on.
    await ctx.db.patch(args.activityId, { waterBodyId: id });
    await queueLibraryRefresh(ctx, [id]);
    await markGeoStale(ctx, [id]);
    return id;
  },
});

/**
 * Score a proposed body against every listed body near it (D36) — the shared half of
 * `findMatchCandidates` (which shows the user the steer) and `create` (which stamps the verdict), so
 * the ranked list someone chose "none of these" against is provably the same list the stamp came from.
 */
export async function scoreAgainstNearby(
  ctx: QueryCtx,
  candidate: DedupShape,
): Promise<DedupClassification<Id<'waterBodies'>>> {
  const near = await listedBodiesNearCoord(ctx, candidate.centroid);
  const classified = classifyDedup(
    candidate,
    [...near.byId.values()].map((body) => ({
      ref: body._id,
      name: body.name,
      geometry: body.polygon as unknown as Polygon | MultiPolygon,
      centroid: body.centroid,
      bbox: body.bbox,
      // D36 prefers attaching to official data, so canonical bodies rank first among equals.
      official: body.source !== 'user',
    })),
  );
  // A partial read can't say the water is new: a duplicate it never reached would be minted
  // silently. It says suspected instead, so a moderator looks (its matches are the ones it found).
  if (near.truncated && classified.status === 'clean') {
    return { ...classified, status: 'suspected_duplicate' };
  }
  return classified;
}

/**
 * "Attach here?" — the ranked matches for the body a skate would create (D36).
 *
 * The **producer** the Phase 07 dedup queue has been waiting for. The client calls this before
 * `create`, shows the matches, and only sends `confirmedNew` once the user has explicitly rejected
 * all of them. Deriving the shape here (rather than taking one) means the preview is scored against
 * the *exact* geometry that would be stored.
 */
export const findMatchCandidates = query({
  args: { activityId: v.id('gpsActivities'), name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const profile = await requireProfile(ctx);
    const activity = await ctx.db.get(args.activityId);
    if (!activity) throw new ConvexError('Activity not found');
    if (activity.userId !== profile._id) throw new ConvexError('Not your activity');
    if (activity.path?.type !== 'LineString') {
      return { status: 'clean' as const, derivable: false, matches: [] };
    }
    const derived = pathToBody(activity.path as LineString);
    if (derived === null) return { status: 'clean' as const, derivable: false, matches: [] };

    const { status, matches } = await scoreAgainstNearby(ctx, {
      name: args.name ?? '',
      geometry: derived.polygon,
      centroid: derived.centroid,
      bbox: derived.bbox,
    });

    return {
      status,
      derivable: true,
      surfaceAreaSqM: derived.surfaceAreaSqM,
      matches: await Promise.all(
        matches.map(async (m) => {
          const body = await ctx.db.get(m.ref);
          return {
            waterBodyId: m.ref,
            name: body?.name ?? '',
            official: m.official,
            verdict: m.verdict,
            centroidDistanceM: Math.round(m.centroidDistanceM),
            // A dormant or removed match is still the water they skated (A07b): attaching to it is
            // the evidence that brings a shelved lake back, and the prompt says which it is.
            ...(body ? { standing: standingOf(body) } : {}),
          };
        }),
      ),
    };
  },
});

/** Moderator/admin: approve a pending user-created body + write the audit row (D37). */
export const approve = mutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'inbox.drawnBody');
    const actionId = await reviewDrawnBodyImpl(ctx, actor, {
      waterBodyId: args.waterBodyId,
      verdict: 'approved',
    });
    return {
      waterBodyId: args.waterBodyId,
      ...(await inboxDecisionResult(ctx, actor._id, bodySource(args.waterBodyId), actionId)),
    };
  },
});

/** A drawn body's review, as `approve`, `reject` and their undo (`return_to_review`) move it. */
export type DrawnReviewStatus = 'pending' | 'approved' | 'rejected';

/**
 * A drawn body's review status moved, its listing with it: the status patched, the cell index
 * re-synced to the new listing (approved and pending are listed, rejected is not, D48), and its bays'
 * cells with it — a bay is only reachable while the lake it names is (Decision 11). Then the audit row,
 * and the Inbox (B01-5): a review decides the drawing's item, stamped with that row; a return to
 * review reopens the item the undone review (`reopens`) decided.
 */
async function moveDrawnReview(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  body: Doc<'waterBodies'>,
  reviewStatus: DrawnReviewStatus,
  audit: Omit<AuditEntry, 'actorId' | 'targetType' | 'targetId'>,
  reopens?: Id<'moderationActions'>,
): Promise<Id<'moderationActions'>> {
  await ctx.db.patch(body._id, { reviewStatus });
  // A drawing's pairs are the Inbox's while it is in review and the Corpus's once reviewed (GR2):
  // approved, its pairs file; back in review (or rejected), they leave. No body handed: the sync
  // also asks the pairs a one-sided lister holds (B01-7b).
  await syncBodyTasks(ctx, body._id);
  // A lake it matched that is gone for now (or another drawing still in review) is remembered, so its
  // return asks about the pair.
  if (reviewStatus === 'approved') await keepMissedPairs(ctx, body._id);
  await syncWaterBodyCells(ctx, body._id, {
    bbox: body.bbox,
    minVisibleZoom: zoomSortKey(body),
    listed: isListed({ ...body, reviewStatus }),
    shape: { ...body, reviewStatus },
  });
  await syncCellsForParent(ctx, body._id, { ...body, reviewStatus });
  const actionId = await writeAudit(ctx, {
    ...audit,
    actorId: actor._id,
    targetType: 'waterbody',
    targetId: body._id,
  });
  if (reviewStatus === 'pending') {
    if (reopens !== undefined) await reopenItem(ctx, reopens);
    // A review from before the items were stamped: the drawing's member reopens all the same.
    await fileMember(ctx, bodySource(body._id));
  } else {
    await decideItem(ctx, bodySource(body._id), {
      actorId: actor._id,
      actionId,
      decision: reviewStatus,
    });
  }
  return actionId;
}

/**
 * D289 on a drawing: the staffer who drew it doesn't review it — the Inbox's own rule on its item, in
 * the rule's words. A drawing the backfill hasn't reached is filed first, so it gets the same answer.
 */
async function assertMayReview(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  body: Doc<'waterBodies'>,
  verdict: 'approved' | 'rejected',
): Promise<void> {
  const item = await itemToDecide(ctx, bodySource(body._id));
  if (item) {
    await assertInboxVerb(
      ctx,
      actor,
      item,
      verdict === 'approved' ? 'approveDrawn' : 'rejectDrawn',
    );
  }
}

/** A user-drawn body, or the refusal: only those enter review (D37). */
async function drawnBodyOf(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodies'>> {
  const body = await ctx.db.get(waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  // Only user-created bodies enter the review queue; approving canonical (OSM/NHD) bodies is
  // meaningless and would stamp a `reviewStatus` they shouldn't have.
  if (body.source !== 'user') {
    throw new ConvexError('Only user-created water bodies can be reviewed');
  }
  return body;
}

/** A drawing reviewed or merged already: no further review. */
function reviewedAlready(body: Doc<'waterBodies'>): boolean {
  return (
    body.reviewStatus !== 'pending' ||
    body.dedupStatus === 'merged' ||
    body.mergedIntoId !== undefined
  );
}

/**
 * Why reviewing a drawing again (the undo of a return to review) is refused to `viewerId`, or `null` —
 * the review's own rule, as `reviewDrawnBodyImpl` and `assertMayReview` ask it: reviewed or merged
 * already, or the viewer drew it (D289). For the undo's offer, so History offers what the write accepts.
 */
export function reviewAgainRefusal(
  body: Doc<'waterBodies'> | null,
  viewerId: Id<'profiles'>,
): string | null {
  if (!body) return 'The water body no longer exists.';
  if (reviewedAlready(body)) return DECIDED_REFUSAL;
  return body.createdByUserId === viewerId ? OWN_FILING_REFUSAL : null;
}

/**
 * **A drawn body's review** — `approve`'s and `reject`'s body, shared with the undo of a return to
 * review (which approves or rejects again, as the reviewed row had it). Only a pending body is
 * reviewed, so a rejection is never reversed by an approval and a re-approve writes no second row.
 * Returns the audit row.
 */
export async function reviewDrawnBodyImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { waterBodyId: Id<'waterBodies'>; verdict: 'approved' | 'rejected'; reason?: string },
): Promise<Id<'moderationActions'>> {
  const body = await drawnBodyOf(ctx, args.waterBodyId);
  // Idempotency + audit integrity: only a pending body can be reviewed, so we never reverse a
  // rejection or write duplicate audit rows on a re-approve. Reviewed (or merged) already: in the
  // Inbox rule's words, so the item and this write agree.
  if (reviewedAlready(body)) throw new ConvexError(DECIDED_REFUSAL);
  await assertMayReview(ctx, actor, body, args.verdict);
  const approved = args.verdict === 'approved';
  const now = Date.now();
  const actionId = await moveDrawnReview(ctx, actor, body, args.verdict, {
    action: approved ? 'approve_waterbody' : 'reject_waterbody',
    reason:
      args.reason?.trim() ||
      (approved ? 'Approved user-created water body' : 'Rejected user-created water body'),
    // When it was drawn, for a staffer's time to decide (People).
    metadata: { filedAt: body.createdAt },
    createdAt: now,
  });
  // The person who drew it hears the review (D285), held at the flush to this row: a return to review
  // inside the window drops it. The rejection's reason stays audit-facing.
  if (body.createdByUserId !== undefined) {
    await enqueueModeratorDecision(ctx, {
      recipientId: body.createdByUserId,
      deciderId: actor._id,
      trigger: {
        kind: 'request_decided',
        waterBodyId: body._id,
        outcome: args.verdict,
        actionId,
      },
      now,
    });
  }
  return actionId;
}

/**
 * Why a drawn body's review can't go back to pending now, or `null` — the one rule the undo's offer
 * and its write both ask. The review must still be the one the row made (a later review writes its
 * own row, which overtakes this one; this catches a change no row records), and the body must still
 * stand on its own: a merged drawing is unmerged first.
 */
export function returnToReviewRefusal(
  body: Doc<'waterBodies'> | null,
  from: 'approved' | 'rejected',
  /** Who would take it back: the person who drew it never decides it, an undo included (D289). */
  viewerId?: Id<'profiles'>,
): string | null {
  if (!body) return 'The water body no longer exists.';
  if (viewerId !== undefined && body.createdByUserId === viewerId) return OWN_FILING_REFUSAL;
  if (body.dedupStatus === 'merged') {
    return 'It has been merged into another body since, so it can’t go back to review.';
  }
  if (body.reviewStatus !== from) {
    return 'It has been reviewed again since, so this review can’t be taken back.';
  }
  return null;
}

/**
 * **A drawn body back to pending review** (`return_to_review`, B01-5): the undo of an approval or a
 * rejection — the old `RestoreGate` dead end fixed. Back in the queue, listed again as a pending body
 * is (its cells and its bays' re-synced). The row records the review it took back, so its own undo
 * approves or rejects again. Returns the audit row.
 */
export async function returnToReviewImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    waterBodyId: Id<'waterBodies'>;
    from: 'approved' | 'rejected';
    reason: string;
    /** The review row being undone: the Inbox item it decided reopens. */
    undoes: Id<'moderationActions'>;
  },
): Promise<Id<'moderationActions'>> {
  const body = await drawnBodyOf(ctx, args.waterBodyId);
  const why = returnToReviewRefusal(body, args.from, actor._id);
  if (why !== null) throw new ConvexError(why);
  return moveDrawnReview(
    ctx,
    actor,
    body,
    'pending',
    {
      action: 'return_to_review',
      reason: args.reason,
      metadata: { filedAt: body.createdAt, prev: { reviewStatus: args.from } },
      createdAt: Date.now(),
    },
    args.undoes,
  );
}

/**
 * Admin: soft-delist a body — curation or a landowner takedown (D48). Reversible (never a hard
 * delete): stamp `removed*`, write a `moderationActions` audit row. A re-import preserves this (see
 * `importCanonical`).
 *
 * **Since A07b a removed body keeps its cell rows** — it draws at the dormant rung, dimmed, with the
 * reason in the drawer, and is found by someone standing on it (so the landowner's own skate attaches
 * here rather than minting a fresh public body). What removal takes away is standing: search, every
 * push surface, the weather registry, and its bays' cells all go with it, through
 * `transitionStanding`.
 */
export const remove = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    reason: literals(REMOVAL_REASONS),
    /**
     * Why, in a person's own words — trimmed, refused past the audit-reason cap (D261,
     * `AUDIT_REASON_MAX`), and written beside the fixed reason so History and the removed lane read
     * it; the metadata keeps it whole.
     */
    note: v.optional(v.string()),
  },
  handler: async (ctx, { waterBodyId, reason, note }) => {
    const actor = await requireCapability(ctx, 'body.remove');
    const text = note?.trim();
    // The person's words are capped here: the line they go into is composed, which `writeAudit`
    // shortens to fit rather than refuses, so this is the one place a note too long is turned down.
    if (text !== undefined) checkedReason(text);
    return removeBodyImpl(ctx, actor, {
      waterBodyId,
      reason,
      ...(text !== undefined && text.length > 0 ? { note: text } : {}),
    });
  },
});

/**
 * `remove`'s body, shared with the undo of a restore (D226). `note` is the person's words, written
 * beside the fixed reason and kept in the row's metadata; `auditReason` replaces the generated reason
 * whole — an undo's own reason, which the mutation never passes.
 */
export async function removeBodyImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    waterBodyId: Id<'waterBodies'>;
    reason: RemovalReason;
    note?: string;
    auditReason?: string;
  },
): Promise<Id<'waterBodies'>> {
  const body = await ctx.db.get(args.waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  // Idempotency + no duplicate audit rows: only an on-map body can be removed.
  if (body.removedAt !== undefined) throw new ConvexError('Water body is already removed');

  const now = Date.now();
  await transitionStanding(
    ctx,
    body,
    { removedAt: now, removedByUserId: actor._id, removalReason: args.reason },
    { actorId: actor._id, audit: false, now },
  );
  // A removed body asks nothing: its Corpus tasks leave (`removed`), none decided by a person.
  await leaveBodyTasks(ctx, args.waterBodyId, 'removed', { now });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'remove',
    targetType: 'waterbody',
    targetId: args.waterBodyId,
    // Composed: a note at the cap and the fixed words beside it are shortened to fit, never refused
    // (the note was held to the cap where the person typed it; the metadata keeps it whole).
    reason:
      args.auditReason ??
      (args.note !== undefined
        ? composed`Removed from map (${args.reason}): ${checkedReason(args.note)}`
        : composed`Removed from map (${args.reason})`),
    metadata: {
      removalReason: args.reason,
      ...(args.note !== undefined ? { note: args.note } : {}),
      // The reason is a person's own words, whole (an undo's), never the composed sentence.
      ...(args.auditReason !== undefined ? { reasonIsOwn: true } : {}),
    },
    createdAt: now,
  });
  return args.waterBodyId;
}

/**
 * Admin: reverse a removal — clear `removed*`, bring the body back to active, audit the restore
 * (D48).
 *
 * **A restore is an activation** (A07b, founder call: *"restoring a body should trigger the whole
 * data backfill for that body, so that it has a full profile when it goes live"*). It clears any
 * stored dormancy too, re-scores with richness, re-cells, re-registers the weather cell and stamps
 * `activatedAt` — which is what the enrichment passes read to find bodies that came back since their
 * last run. A `none` access ruling under the removal still stands: that is a separate decision with
 * its own verb.
 */
export const restore = mutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.remove');
    return restoreBodyImpl(ctx, actor, args);
  },
});

/**
 * Why a removed body can't be restored, or `null`: one that is unlisted besides — rejected in review,
 * or merged into another — has no map to come back to, and `activateBody` would throw on it. Refused
 * with a sentence a toast can show, for `restore` and the undo of a removal alike (B01-7c).
 */
export function restoreRefusal(body: Doc<'waterBodies'>): string | null {
  if (body.reviewStatus === 'merged' || body.dedupStatus === 'merged') {
    return 'This body was merged into another, so it can’t come back on its own. Undo the merge, or restore the body it went into.';
  }
  if (body.reviewStatus === 'rejected') {
    return 'This body was rejected in review, so restoring it can’t put it back on the map. Undo the rejection first.';
  }
  return null;
}

/** `restore`'s body, shared with the undo of a removal (D226). `note` as in {@link removeBodyImpl}. */
export async function restoreBodyImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { waterBodyId: Id<'waterBodies'>; note?: string },
): Promise<Id<'waterBodies'>> {
  const body = await ctx.db.get(args.waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  if (body.removedAt === undefined) throw new ConvexError('Water body is not removed');
  const refused = restoreRefusal(body);
  if (refused !== null) throw new ConvexError(refused);

  const now = Date.now();
  await activateBody(ctx, body, {
    via: 'restore',
    actorId: actor._id,
    audit: false,
    now,
    extraPatch: { removedAt: undefined, removedByUserId: undefined, removalReason: undefined },
  });
  // Back on the map, its questions are live again: its reasons file their tasks anew.
  await syncBodyTasks(ctx, args.waterBodyId, { now });
  // A body it lists that is gone for now is remembered, so its return asks about the pair.
  await keepMissedPairs(ctx, args.waterBodyId, { now });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'restore',
    targetType: 'waterbody',
    targetId: args.waterBodyId,
    reason: args.note ?? 'Restored to the map',
    // What the removal said, so the restore's undo removes it for the same reason (D226).
    metadata: { prev: { removalReason: body.removalReason ?? 'other' } },
    createdAt: now,
  });
  return args.waterBodyId;
}

/**
 * Moderator: rule on whether a body can be lawfully reached (A06f).
 *
 * The three verdicts, and why the middle one is stored at all:
 * - `none` — no lawful way in. The body dims to half opacity and drops ~2 zoom levels. It stays on
 *   the map: someone may hold a key or an invitation, and deleting a real lake is a claim we have no
 *   business making. `remove` (D48) is the verb for a body that genuinely should go.
 * - `open` — reviewed, there *is* public access. Renders nothing. **Its whole job is the gate in
 *   `contentFlags.flag`**: a settled body stops being re-reported unless the next person says what
 *   changed. A dismissed flag alone couldn't do that — dismissal is a fact about one report, and this
 *   has to be a fact about the lake.
 * - `null` — clears back to unruled, and re-opens note-less reporting.
 *
 * **Ruling closes the queue job.** Every open `no_public_access` flag on the body is resolved in the
 * same transaction — `actioned` when the reporters were right, `dismissed` when they weren't — which
 * is what lets the queue group by body instead of showing five identical rows for one lake.
 */
export const setPublicAccess = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    verdict: v.union(literals(PUBLIC_ACCESS_VERDICTS), v.null()),
    note: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'access.rule');
    await setPublicAccessImpl(ctx, actor, args);
    return args.waterBodyId;
  },
});

/** A clear of a ruling that isn't there: nothing would change (D270) — the Inbox rule's words too. */
export const NO_RULING_TO_CLEAR = 'There is no ruling to clear.';

/**
 * `setPublicAccess`'s body, shared with its undo (D226), which rules `prev` again, and with the Inbox's
 * ruling (`inboxWrites.ruleAccess`). Returns the ruling's audit row: written before the reports close,
 * so each report's Inbox member is stamped with it and the ruling's undo reopens them (B01-5).
 */
export async function setPublicAccessImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    verdict,
    note,
    reason,
  }: {
    waterBodyId: Id<'waterBodies'>;
    verdict: (typeof PUBLIC_ACCESS_VERDICTS)[number] | null;
    note?: string;
    reason?: string;
  },
): Promise<Id<'moderationActions'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');
    // Clearing a ruling that isn't there would change nothing (D270): refused, nothing written.
    if (verdict === null && body.publicAccess === undefined) {
      throw new ConvexError(NO_RULING_TO_CLEAR);
    }

    const trimmedNote = note?.trim();
    if (trimmedNote && trimmedNote.length > MAX_PUBLIC_ACCESS_NOTE_LENGTH) {
      throw new ConvexError(
        `Keep the note under ${MAX_PUBLIC_ACCESS_NOTE_LENGTH} characters — it renders inline on the lake.`,
      );
    }

    const now = Date.now();
    const next =
      verdict === null
        ? undefined
        : {
            verdict,
            decidedAt: now,
            decidedByUserId: actor._id,
            ...(trimmedNote ? { note: trimmedNote } : {}),
          };

    // The standing is derived from the verdict (A07b): `none` makes the body dormant — the dormant
    // rung, no push surface, out of the weather registry — and `open` is the founder's "confirm
    // public access activates": it clears a stored dormancy as well, since a moderator who has just
    // established that the public may go there has answered the retention question too. Clearing
    // (`null`) simply re-derives from whatever else is on the row. All three go through
    // `transitionStanding`, so the score, the cells, the bays and the registry move together and
    // the audit row below is the one record of it.
    //
    // The dormancy an `open` ruling clears goes on the audit row, so its undo can shelve the body
    // again for the reason it had (D226). A `none` ruling's dormancy is derived from the ruling and
    // never stored, so it comes back with the ruling itself.
    const activates = verdict === 'open' && isListed(body);
    const clearedDormancy = activates ? body.dormant : undefined;
    if (activates) {
      await activateBody(ctx, body, {
        via: 'access_confirmed',
        actorId: actor._id,
        audit: false,
        now,
        extraPatch: { publicAccess: next },
      });
    } else {
      await transitionStanding(
        ctx,
        body,
        { publicAccess: next },
        { actorId: actor._id, audit: false, now },
      );
    }

    // Ruling on the lake resolves the reports about it. `actioned` says the reporters were right;
    // `dismissed` says they weren't. Clearing the verdict leaves them open — the question is once
    // again unsettled, and the queue should say so.
    //
    // Through `closeFlag`, not a bare patch: each reporter was told "it's with the moderators", and
    // this is the moment they hear back (A08 `content_flag_resolved`) — and the ruling counts toward
    // the Phase 07-2 disposition chart like any other resolution. Both were missed when this path
    // patched the rows itself, because both were built after it.
    const resolution = verdict === 'none' ? 'actioned' : verdict === 'open' ? 'dismissed' : null;
    const open = resolution
      ? await ctx.db
          .query('contentFlags')
          .withIndex('by_target_status_reason', (q) =>
            q
              .eq('targetType', 'waterbody')
              .eq('targetId', waterBodyId as string)
              .eq('status', 'open')
              .eq('reason', 'no_public_access'),
          )
          // Bounded: past this many open reports the rest stay open in the item for the next ruling.
          .take(RULING_REPORTS_READ)
      : [];

    // The ruling's row first, so each report it closes is stamped with it (its Inbox member, and
    // through it the item's decision) — the ruling's undo reopens exactly those.
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_public_access',
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason: reason?.trim() || describePublicAccessChange(verdict, trimmedNote, open.length),
      metadata: {
        publicAccess: next ?? null,
        prev: {
          publicAccess: body.publicAccess ?? null,
          ...(clearedDormancy !== undefined ? { dormant: clearedDormancy } : {}),
        },
      },
      createdAt: now,
    });
    if (resolution) {
      // Paged, one Inbox batch a page (`closeFlagsUnder`): the body's Access item recounted once a
      // page, each report's hold and the counters moved once; no row per report — the ruling's names
      // them.
      await closeFlagsUnder(ctx, actor, open, {
        resolution,
        decision: resolution === 'actioned' ? 'ruled_closed' : 'ruled_accessible',
        reason: '',
        defaulted: false,
        now,
        lead: actionId,
        perFlagRows: false,
      });
    }
    // Reports the ruling left open (a clear) now read against the new ruling: *New* or *Disputes*.
    await refreshItemTab(ctx, `access:${waterBodyId}`, { now });
    return actionId;
  }
}

/** The most open access reports one ruling reads and closes. */
export const RULING_REPORTS_READ = 1_000;

/** A citation, not a paragraph — it renders inline on the lake. Matches the depth-note ceiling. */
const MAX_PUBLIC_ACCESS_NOTE_LENGTH = 160;

function describePublicAccessChange(
  verdict: 'none' | 'open' | null,
  note: string | undefined,
  resolved: number,
): string {
  const head =
    verdict === 'none'
      ? 'Marked as having no public access'
      : verdict === 'open'
        ? 'Reviewed — public access confirmed'
        : 'Cleared the public-access ruling';
  const reports = resolved > 0 ? `, closing ${resolved} report${resolved === 1 ? '' : 's'}` : '';
  return `${head}${reports}${note ? ` (${note})` : ''}`;
}

/**
 * How many distinct people have an open "no public access" report on this body, for the drawer.
 *
 * The count is the open-row count and nothing else: `contentFlags` dedups to one open flag per
 * (flagger, target), so the rows *are* the distinct people. That is the whole reason this rides the
 * flag table rather than a purpose-built votes table.
 *
 * Public — an unconfirmed report shows as "3 people have reported…" to everyone, which is the
 * annotate half of the design. What it does *not* do is change any pixel on the map for anyone but
 * the reporters themselves.
 */
export const pendingAccessReportCount = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const rows = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_status_reason', (q) =>
        q
          .eq('targetType', 'waterbody')
          .eq('targetId', waterBodyId as string)
          .eq('status', 'open')
          .eq('reason', 'no_public_access'),
      )
      .take(MAX_ACCESS_REPORTS_COUNTED);
    return rows.length;
  },
});

/**
 * A read bound, not a claim about the world: past this the drawer says "50+" and a moderator has long
 * since had the job at the top of the queue. Nothing downstream branches on the exact number.
 */
const MAX_ACCESS_REPORTS_COUNTED = 50;

/**
 * Moderator: reject a user-drawn body (D37) — the third arm of the review triad beside `approve` and
 * the D36 `merge`. Mirrors `approve`'s guards (user-source, still-pending), flips `reviewStatus` to
 * `rejected` (which `isListed` treats as unlisted), drops its cell rows so it leaves the
 * map, and audits `reject_waterbody`.
 */
export const reject = mutation({
  args: { waterBodyId: v.id('waterBodies'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'inbox.drawnBody');
    const actionId = await reviewDrawnBodyImpl(ctx, actor, {
      waterBodyId: args.waterBodyId,
      verdict: 'rejected',
      ...(args.reason !== undefined ? { reason: args.reason } : {}),
    });
    return {
      waterBodyId: args.waterBodyId,
      ...(await inboxDecisionResult(ctx, actor._id, bodySource(args.waterBodyId), actionId)),
    };
  },
});

/**
 * Moderator: merge a duplicate water body into a survivor (D36) — the missing dedup mutation. Re-points
 * **every** body-keyed child (`reports`/`hazards`/`bounties`/`bodyFeatures`/`putIns`/
 * `waterBodyFavorites`/`waterBodySubAreas`/`bodyLandmarks`) from the loser to the survivor, then soft-tombstones the loser
 * (`dedupStatus: merged` + `mergedIntoId`) so read paths follow the chain to the survivor and
 * `isListed` drops it off the map. Never a hard delete (reversible in spirit with the D15/D33 ethos);
 * audits `merge_waterbody` with the re-pointed counts.
 *
 * Favorites and put-ins were initially left behind on the theory that a dedup loser is always a bare
 * user-drawn duplicate; they're re-pointed as of the 2026-07-24 review, because stranding them on a
 * tombstone silently drops official put-ins, loses hidden-put-in suppression, and cuts favoriters off
 * from drive-time matching and report notifications for a lake they still care about.
 *
 * `notificationQueue` rows are deliberately left alone — they're transient (drained within hours by the
 * flush cron) and carry a `coalesceKey` baked from the old id, so re-pointing them would break
 * coalescing for no lasting benefit.
 */
export const merge = mutation({
  args: {
    survivorId: v.id('waterBodies'),
    loserId: v.id('waterBodies'),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { survivorId, loserId, reason }) => {
    const actor = await requireCapability(ctx, 'corpus.duplicates');
    if (survivorId === loserId) throw new ConvexError(MERGE_SELF_REFUSAL);
    const survivor = await ctx.db.get(survivorId);
    const loser = await ctx.db.get(loserId);
    if (!survivor || !loser) throw new ConvexError(MERGE_GONE_REFUSAL);
    const refused = mergePairRefusal(survivor, loser, actor._id);
    if (refused !== null) throw new ConvexError(refused.refusal);
    // Past one transaction it is refused here, before any write, by the preview's own answer (fork 3).
    await assertMergeFits(ctx, loser, survivor);
    const { actionId } = await mergeBodyInto(ctx, {
      survivor,
      loser,
      actorId: actor._id,
      reason: reason?.trim() || composed`Merged into ${survivor.name}`,
    });
    return {
      survivorId,
      ...(await mergeResult(ctx, actor._id, actionId)),
    };
  },
});

/**
 * What a merge answers (B01-5d): the merge's own row, the one the toast's Undo undoes, and whether
 * this viewer can undo it now, read by the undo engine's own rule — as every decision answers.
 */
export type MergeResult = { actionId: Id<'moderationActions'> } & (
  | { undoable: true; undoNeedsReason: boolean }
  | { undoable: false }
);

async function mergeResult(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  actionId: Id<'moderationActions'>,
): Promise<MergeResult> {
  // A nested query in this transaction (as `lib/decisionResult` asks it): it reads the row just written.
  const offer = await ctx.runQuery(internal.moderation.undoOfferForRow, { actorId, actionId });
  return { actionId, ...offer };
}

/** Refuse a merge past one transaction's budget, in the preview's words (`lib/mergeLoad`). */
export async function assertMergeFits(
  ctx: MutationCtx,
  loser: Doc<'waterBodies'>,
  survivor: Doc<'waterBodies'>,
  /** The caller measured the drawing's share of its survivor in this transaction (the Inbox's merge). */
  opts: { overlap?: boolean } = {},
): Promise<void> {
  // With its code beside the sentence (R10-D): a Drawn lever never asks the weight (its `can` stays
  // cheap), so this refusal is the one place the web learns the merge is too heavy.
  if ((await mergeLoadOf(ctx, loser, survivor, opts)).tooBig) {
    throw new ConvexError({ message: MERGE_TOO_BIG, code: 'tooBig' as MergeRefusalCode });
  }
}

/** A merge of a body into itself. */
export const MERGE_SELF_REFUSAL = 'Cannot merge a water body into itself';
/** A merge whose survivor or loser no longer exists. */
export const MERGE_GONE_REFUSAL = 'Water body not found';

/**
 * Why a merge is refused, where a client must tell one refusal from another without reading its
 * words (B01-5d, as the Inbox's `canCode`): the Shape tab disables *Merge* on any, and draws the
 * sentence beside it.
 */
export type MergeRefusalCode =
  | 'capability'
  | 'sameBody'
  | 'gone'
  | 'survivorMerged'
  | 'loserMerged'
  | 'ownDrawing'
  | 'unmerging'
  | 'listsOverCap'
  | 'tooBig';

/** A merge refused: the write's sentence, word for word, and its code. */
export type MergeRefusal = { refusal: string; code: MergeRefusalCode };

/**
 * **Why this pair can't be merged by this viewer, or `null`** — the one rule `merge` refuses by and
 * the Shape tab's preview (`bodyConsole.mergePreview`) answers with, so the preview never offers a
 * merge the write refuses. In order:
 *
 * - a survivor that is itself merged: the operator picks the live canonical body, which also keeps
 *   the merge chain a single hop; and a loser merged already;
 * - D289: a drawing still in review is the Inbox's item, and the staffer who drew it doesn't decide
 *   it — by merging it from here either — in the Inbox rule's words;
 * - an unmerge still running on either body (`lib/unmergeState`, R10-A);
 * - the lists: the survivor holds the union of both bodies' moderator-held lists, or the merge does
 *   not happen (B01-3g, `mergedModeratorLists`).
 *
 * The weight is the other refusal, asked after this one (`assertMergeFits`, `lib/mergeLoad`).
 */
export function mergePairRefusal(
  survivor: Doc<'waterBodies'>,
  loser: Doc<'waterBodies'>,
  viewerId: Id<'profiles'>,
  /**
   * A fold (Make a bay, Demote to landmark, Fold into existing bay): the orphan's lists don't move
   * onto the lake (the governor's ruling, B01-7b — the child carries the names), so their union's cap
   * is no refusal of it.
   */
  opts: { fold?: boolean } = {},
): MergeRefusal | null {
  if (survivor._id === loser._id) return { refusal: MERGE_SELF_REFUSAL, code: 'sameBody' };
  if (survivor.mergedIntoId !== undefined || survivor.dedupStatus === 'merged') {
    return {
      refusal: 'Survivor is itself merged — pick the canonical body',
      code: 'survivorMerged',
    };
  }
  if (loser.dedupStatus === 'merged' || loser.mergedIntoId !== undefined) {
    return { refusal: 'Water body is already merged', code: 'loserMerged' };
  }
  const own = ownDrawingRefusal(loser, viewerId);
  if (own !== null) return { ...own };
  // An unmerge still running on either body (R10-A): its later pages move rows back from the
  // survivor, and a merge in between would strand them there for good.
  if (unmergeRunningOn(survivor) !== null || unmergeRunningOn(loser) !== null) {
    return { refusal: UNMERGING_REFUSAL, code: 'unmerging' };
  }
  if (opts.fold === true) return null;
  const lists = mergedModeratorLists(survivor, [loser]).refusal;
  return lists === null ? null : { refusal: lists, code: 'listsOverCap' };
}

/**
 * What a body merge changed, row by row — written to `auditSnapshots` beside its `merge_waterbody`
 * row (D226, B01 §11) for the unmerge §4 owes.
 *
 * - `moved`: every child row re-pointed from the loser (`waterBodyId` is the body it had);
 * - `deletedFavorites`: favorites dropped because the user already had the survivor — by the id of
 *   the survivor's favorite they duplicated, never the person (an unmerge reads the owner and the bay
 *   off that row; once it is gone, unfavorited or erased with the account (D33), there is nothing to
 *   put back, and the snapshot names no one);
 * - `subAreasBefore` / `landmarksBefore`: the bays and labels the moves could change, whole, as
 *   they stood (the loser's bays; both lakes' landmarks); `subAreasDelisted` and `landmarksAfter`
 *   say which of them the merge delisted, moved, folded or retired;
 * - `dedupBefore`: the duplicate flags on the loser and every partner whose flag the merge cleared.
 */
export interface MergeChangeSet {
  survivorId: Id<'waterBodies'>;
  loserId: Id<'waterBodies'>;
  dedupBefore: {
    id: Id<'waterBodies'>;
    dedupStatus: Doc<'waterBodies'>['dedupStatus'];
    duplicateCandidateIds: Id<'waterBodies'>[] | null;
    mergedIntoId: Id<'waterBodies'> | null;
    /**
     * A partner's evidence as it stood (B01-7b), so the unmerge puts back the entry for the loser
     * even where a later flag write pruned it. Absent on a change set from before it was recorded.
     */
    dedupEvidence?: NonNullable<Doc<'waterBodies'>['dedupEvidence']> | null;
  }[];
  moved: {
    table:
      | 'reports'
      | 'hazards'
      | 'bounties'
      | 'bodyFeatures'
      | 'putIns'
      | 'waterBodyFavorites'
      | 'waterBodyRequests'
      | 'corpusPlaceNames'
      | 'contentFlags';
    id: string;
    waterBodyId: Id<'waterBodies'>;
  }[];
  deletedFavorites: {
    id: Id<'waterBodyFavorites'>;
    keptFavoriteId: Id<'waterBodyFavorites'>;
    createdAt: number;
  }[];
  subAreasBefore: ReturnType<typeof snapshotDoc<Doc<'waterBodySubAreas'>>>[];
  subAreasDelisted: Id<'waterBodySubAreas'>[];
  landmarksBefore: ReturnType<typeof snapshotDoc<Doc<'bodyLandmarks'>>>[];
  landmarksAfter: {
    id: Id<'bodyLandmarks'>;
    waterBodyId: Id<'waterBodies'>;
    removed: boolean;
    mergedIntoId?: Id<'bodyLandmarks'>;
  }[];
  /** Both bodies' pinned towns before the merge folded the loser's into the survivor (B01-3g). */
  pinsBefore?: { survivor: string[]; loser: string[] };
  /** Both bodies' moderator-held lists before the merge took their union (B01-3g), for the unmerge. */
  listsBefore?: Record<
    'survivor' | 'loser',
    { pins: string[]; aliases: string[]; links: { label: string; url: string }[] }
  >;

  // ── Version 2 (B01-5d): everything the unmerge needs. The seam S4a writes and S4b reads; a
  // change set without `version: 2` is refused by the unmerge, said in its dialog first. ──────────

  /** 2 from B01-5d. Absent: a merge recorded before it, which the unmerge refuses. */
  version?: 2;
  /**
   * The rows the merge wrote beside its own: automatic bay delists (`remove`), landmarks retired as
   * bays (`promote_landmark`), folds and over-cap retirements. The unmerge marks each undone.
   */
  sideActions?: Id<'moderationActions'>[];
  /** Each partner's dedup fields as the merge left them, so a flag changed since is told apart. */
  dedupAfter?: MergeChangeSet['dedupBefore'];
  /** The survivor's own bays the merge's re-clip changed, as they stood before it. */
  survivorSubAreasBefore?: ReturnType<typeof snapshotDoc<Doc<'waterBodySubAreas'>>>[];
  /** The loser's review status before (a drawing's `pending`), and whether its Inbox item was decided. */
  loserReview?: {
    reviewStatus: Doc<'waterBodies'>['reviewStatus'] | null;
    decidedItem: boolean;
  };
  /**
   * The founding skates the merge moved (ruled in, B01-5d fork 2), with both of their body fields;
   * `null` is a field the skate didn't have (S4b, R10: an absent list comes back absent).
   */
  movedActivities?: {
    id: Id<'gpsActivities'>;
    waterBodyId: Id<'waterBodies'> | null;
    waterBodyIds: Id<'waterBodies'>[] | null;
  }[];
  /**
   * Each bay and landmark the merge changed, field by field (S4b, R10): the fields it wrote, with the
   * values it left (`set`), and the fields it removed (`absent`). The unmerge puts back only these,
   * from the before-images, and only while each still holds what the merge wrote — never the row.
   */
  rowsAfter?: MergeRowAfter[];
  /**
   * Each changed bay's side row (`subAreaRefits`, GR20) the merge's re-derivation replaced or wrote,
   * as it stood before (`row: null`: the bay had none). A bay the unmerge puts back gets its row back
   * with it, so the review it restores reads its own record and never the undone merge's. Absent on a
   * change set from before it was recorded (the unmerge then leaves the row as the merge wrote it).
   */
  refitRowsBefore?: {
    subAreaId: Id<'waterBodySubAreas'>;
    row: ReturnType<typeof snapshotDoc<Doc<'subAreaRefits'>>> | null;
  }[];
}

/** One row's fields as the merge left them (`MergeChangeSet.rowsAfter`). */
export type MergeRowAfter = {
  table: 'waterBodySubAreas' | 'bodyLandmarks';
  id: string;
  set: Record<string, unknown>;
  absent: string[];
};

/** The fields `after` differs from `before` in — what a merge wrote to one row (S4b, R10). */
function rowAfterOf(
  table: MergeRowAfter['table'],
  before: { _id: string } & object,
  after: object | null,
): MergeRowAfter | null {
  if (after === null) return null;
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  const absent: string[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (k === '_id' || k === '_creationTime') continue;
    if (a[k] === undefined) {
      if (b[k] !== undefined) absent.push(k);
    } else if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      set[k] = a[k];
    }
  }
  return Object.keys(set).length > 0 || absent.length > 0
    ? { table, id: before._id, set, absent }
    : null;
}

function dedupFieldsOf(body: Doc<'waterBodies'>): MergeChangeSet['dedupBefore'][number] {
  return {
    id: body._id,
    dedupStatus: body.dedupStatus,
    duplicateCandidateIds: body.duplicateCandidateIds ?? null,
    mergedIntoId: body.mergedIntoId ?? null,
  };
}

/**
 * Re-target what was asked of a merged-away body to its survivor: every request on it, its open place
 * names, and its open and in-review flags. A flag whose flagger already has an open or in-review flag
 * on the survivor, for any reason, stays where it is (one open flag per person per target is the flag
 * table's own rule), and is counted. Returns the ids moved, for the merge's change set.
 */
export async function retargetAsks(
  ctx: MutationCtx,
  loserId: Id<'waterBodies'>,
  survivorId: Id<'waterBodies'>,
  /**
   * A merge refuses a group past the cap rather than leave its rest behind (B01-5d, fork 3); the
   * repair of old merges takes what it can and runs again.
   */
  overCap: 'refuse' | 'leave' = 'leave',
): Promise<{
  requests: Id<'waterBodyRequests'>[];
  placeNames: Id<'corpusPlaceNames'>[];
  flags: Id<'contentFlags'>[];
  flagsLeft: number;
}> {
  // One batch: each item the moved asks and reports leave or join is recounted once.
  return inboxBatch(ctx, () => retargetEach(ctx, loserId, survivorId, overCap));
}

/**
 * Whether `flaggerId` already has an open flag on the survivor — of any reason: the
 * table's rule is one open flag per (flagger, target), whatever it says, so a loser's flag by them
 * stays where it is. A point read per open status (`by_target_flagger_status_origin`'s four-field
 * prefix), never a scan of the survivor's flags — which grew with every flag moved onto it, so N flags
 * read N² rows (R11), and a survivor's unrelated flags were read once per loser flag. The merge's own
 * test, which the Shape tab's preview asks too.
 */
export async function flaggedOnSurvivor(
  ctx: QueryCtx,
  survivorId: Id<'waterBodies'>,
  flaggerId: Id<'profiles'>,
): Promise<boolean> {
  for (const status of OPEN_FLAG_STATUSES) {
    const hit = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_flagger_status_origin', (q) =>
        q
          .eq('targetType', 'waterbody')
          .eq('targetId', survivorId)
          .eq('flaggerId', flaggerId)
          .eq('status', status),
      )
      .first();
    if (hit !== null) return true;
  }
  return false;
}

/**
 * The survivor's favorite that a loser favorite duplicates — the same person, the same bay (or the
 * lake itself) — or `null`. Favorites are one row per user × body × bay, so the merge drops the loser's
 * copy rather than move it. One point read on the uniqueness key; the merge's own test, which the
 * Shape tab's preview asks too.
 */
export async function favoriteTwinOn(
  ctx: QueryCtx,
  fav: Pick<Doc<'waterBodyFavorites'>, 'userId' | 'subAreaId'>,
  survivorId: Id<'waterBodies'>,
): Promise<Doc<'waterBodyFavorites'> | null> {
  return ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user_water_body_sub_area', (q) =>
      q.eq('userId', fav.userId).eq('waterBodyId', survivorId).eq('subAreaId', fav.subAreaId),
    )
    .unique();
}

async function retargetEach(
  ctx: MutationCtx,
  loserId: Id<'waterBodies'>,
  survivorId: Id<'waterBodies'>,
  overCap: 'refuse' | 'leave',
): Promise<{
  requests: Id<'waterBodyRequests'>[];
  placeNames: Id<'corpusPlaceNames'>[];
  flags: Id<'contentFlags'>[];
  flagsLeft: number;
}> {
  // One past the cap, so a merge knows a group would leave some behind and refuses instead.
  const n = overCap === 'refuse' ? RETARGET_CAP + 1 : RETARGET_CAP;
  const within = <T>(rows: T[]): T[] => {
    if (rows.length > RETARGET_CAP) throw new ConvexError(MERGE_TOO_BIG);
    return rows;
  };
  const requests: Id<'waterBodyRequests'>[] = [];
  for (const kind of REQUEST_KINDS) {
    for (const status of REQUEST_STATUSES) {
      const rows = within(
        await ctx.db
          .query('waterBodyRequests')
          .withIndex('by_water_body', (q) =>
            q.eq('waterBodyId', loserId).eq('kind', kind).eq('status', status),
          )
          .take(n),
      );
      for (const r of rows) {
        await ctx.db.patch(r._id, { waterBodyId: survivorId });
        // An open ask's question is now the survivor's: it joins that item (B01-5).
        await rekey(ctx, requestSource(r._id));
        requests.push(r._id);
      }
    }
  }
  const names = within(
    await ctx.db
      .query('corpusPlaceNames')
      .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', loserId).eq('status', 'open'))
      .take(n),
  );
  for (const n of names) await ctx.db.patch(n._id, { waterBodyId: survivorId });
  const flags: Id<'contentFlags'>[] = [];
  let flagsLeft = 0;
  for (const status of OPEN_FLAG_STATUSES) {
    const rows = within(
      await ctx.db
        .query('contentFlags')
        .withIndex('by_target_status_reason', (q) =>
          q.eq('targetType', 'waterbody').eq('targetId', loserId).eq('status', status),
        )
        .take(n),
    );
    for (const f of rows) {
      if (await flaggedOnSurvivor(ctx, survivorId, f.flaggerId)) {
        flagsLeft++;
        continue;
      }
      await ctx.db.patch(f._id, { targetId: survivorId });
      // An access report on the survivor now: it joins that body's item (B01-5).
      await rekey(ctx, flagSource(f._id));
      flags.push(f._id);
    }
  }
  return { requests, placeNames: names.map((n) => n._id), flags, flagsLeft };
}

/** Bodies one repair page re-targets. */
const RETARGET_PAGE = 10;

/**
 * **The repair for bodies merged before a merge moved their asks**: each merged body's requests,
 * open place names and open flags re-targeted to its survivor (followed through the chain), a page
 * of merged bodies at a time, chaining itself. Idempotent — a body with nothing left on it is a
 * no-op — and bounded by the merged bodies, read through `by_dedup_status`.
 */
export const retargetMergedAsks = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('waterBodies')
      .withIndex('by_dedup_status', (q) => q.eq('dedupStatus', 'merged'))
      .paginate({ cursor: cursor ?? null, numItems: RETARGET_PAGE });
    let moved = 0;
    for (const loser of page.page) {
      const survivor = await resolveSurvivor(ctx, loser._id);
      if (!survivor || survivor._id === loser._id) continue;
      const asks = await retargetAsks(ctx, loser._id, survivor._id);
      const n = asks.requests.length + asks.placeNames.length + asks.flags.length;
      if (n > 0) await queueLibraryRefresh(ctx, [survivor._id]);
      moved += n;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.waterBodies.retargetMergedAsks, {
        cursor: page.continueCursor,
      });
    }
    return { moved, isDone: page.isDone };
  },
});

/** Merged-away rows one repair page reads. */
export const MERGED_AWAY_REPAIR_PAGE = 10;

/**
 * **The repair for a body flagged as a duplicate of its own merged-away half** (B01-7b, D331) — the
 * flag a load declining a survivor's own line left (Divol Pond, n7-4). For each merged-away row
 * (`by_dedup_status`, `merged`), followed to its live survivor: a flag naming it on that survivor, or
 * on a partner it listed, is cleared by `clearDuplicateFlag` — the rule a merge clears its pair's
 * other end by. Catalog ids are left where they are: the next load moves an id from a tombstone to
 * its survivor when the survivor's own line carries it (`followMergeRedirects`), on the catalogs'
 * evidence rather than this job's.
 *
 * **Dry by default** (`apply: true` writes); ten a page (each clearing at most its survivor and the
 * partners it listed, `DEDUP_GROUP_CAP`), the next page's `cursor` returned
 * (dry or applied: never self-scheduling, so a dry run is a read). Idempotent. A tombstone whose
 * chain dead-ends is named and left.
 */
export const repairMergedAway = internalMutation({
  args: { apply: v.optional(v.boolean()), cursor: v.optional(v.string()) },
  handler: async (ctx, { apply, cursor }) => {
    const page = await ctx.db
      .query('waterBodies')
      .withIndex('by_dedup_status', (q) => q.eq('dedupStatus', 'merged'))
      .paginate({ cursor: cursor ?? null, numItems: MERGED_AWAY_REPAIR_PAGE });
    const flagsCleared: { body: string; name: string; tombstone: string }[] = [];
    const deadEnds: string[] = [];
    for (const tomb of page.page) {
      // Merged with no pointer: a chain that ends before it starts, named like any other dead end.
      if (tomb.mergedIntoId === undefined) {
        deadEnds.push(tomb._id);
        continue;
      }
      const survivor = await resolveSurvivor(ctx, tomb._id);
      if (survivor === null || survivor._id === tomb._id || survivor.mergedIntoId !== undefined) {
        deadEnds.push(tomb._id);
        continue;
      }
      const named: Doc<'waterBodies'>[] = [survivor];
      for (const id of tomb.duplicateCandidateIds ?? []) {
        if (id === survivor._id) continue;
        const partner = await ctx.db.get(id);
        if (partner !== null && partner.dedupStatus !== 'merged') named.push(partner);
      }
      for (const body of named) {
        if (!(body.duplicateCandidateIds ?? []).includes(tomb._id)) continue;
        flagsCleared.push({ body: body._id, name: body.name, tombstone: tomb._id });
        if (apply === true) {
          const now = (await ctx.db.get(body._id)) as Doc<'waterBodies'>;
          await clearDuplicateFlag(ctx, now, new Set([tomb._id]));
        }
      }
    }
    return {
      applied: apply === true,
      scanned: page.page.length,
      flagsCleared,
      deadEnds,
      isDone: page.isDone,
      cursor: page.continueCursor,
    };
  },
});

/**
 * Fold one body into another: re-point every child, tombstone the loser, audit it.
 *
 * **Extracted from `merge` so the ETL cannot grow a second, subtly different version** (A07a-3). The
 * import path needs exactly this — see `retireAbsorbedBodies` — and the parts that are easy to omit
 * when reimplementing are the ones that lose data silently: a stranded `bodyFeature` known-hazard
 * pin, a suppressed put-in whose suppression is forgotten, a favoriter cut off from drive-time
 * matching, a hand-drawn sub-area left on a tombstone. None of those throw.
 *
 * `actorId` is **optional, and absent means the system acted** — the precedent is A05c/D80's
 * auto-merge, and the schema note on `moderationActions.actorId` argues it: naming a human who took
 * no action is worse than an honest absence, and "no actor" already reads as "automatic" everywhere
 * it is rendered.
 *
 * The caller validates. This does the work.
 *
 * **A merge that decides a Corpus task** (B01-7b, GR6): `decides` names the task the merge is the
 * answer to (a pair's *Keep A* / *Keep B*, an orphan bay's fold) — decided with the merge's own row
 * rather than left `merged` with the loser's other tasks. It takes an `actorId`: a decision is a
 * person's. `metadata` joins the merge row's own (a fold's record, `metadata.fold`, which the unmerge
 * reads). Every other caller passes neither, and the merge is as it was.
 */
export async function mergeBodyInto(
  ctx: MutationCtx,
  {
    survivor,
    loser,
    actorId,
    reason,
    decides,
    metadata,
  }: {
    survivor: Doc<'waterBodies'>;
    loser: Doc<'waterBodies'>;
    actorId?: Id<'profiles'>;
    reason: AuditReasonOrText;
    /** Decide this task with the merge's row instead of leaving it. */
    decides?: { taskId: Id<'corpusTasks'>; decision: CorpusTaskDecision };
    /** Joined into the merge row's metadata: a fold's record (D321). */
    metadata?: { fold?: FoldRecord };
  },
): Promise<{ repointed: Record<string, number>; actionId: Id<'moderationActions'> }> {
  const survivorId = survivor._id;
  const loserId = loser._id;
  if (decides !== undefined && actorId === undefined) {
    throw new Error('mergeBodyInto: a merge that decides a task takes the person deciding it');
  }
  // The task as it stands before the syncs below leave the loser's questions (`merged`): `decideTask`
  // decides it with the merge's row once that row exists.
  const decidedTask = decides !== undefined ? await ctx.db.get(decides.taskId) : null;
  // The instant the merge began: its side rows (a bay it delisted, a label it retired) are found by
  // their targets among rows written from here on (`sideActionsOf`).
  const startedAt = Date.now();
  // A skater's drawing still in review is decided by this merge (B01-5d): `reviewStatus: 'merged'`,
  // its Inbox item decided with this merge's row, the drawer told. Any other loser keeps its status.
  const decidesDrawing = loser.source === 'user' && loser.reviewStatus === 'pending';
  // A merge reads both bodies' children whole: its names rebuilds add no reads to it — both bodies'
  // rows are made `capped` now and rebuilt in transactions of their own (`lib/bodyNames`).
  setNamesAllowance(ctx, 0);
  // The survivor holds the union of both bodies' moderator-held lists, or the merge does not happen
  // (B01-3g): refused before any write, never truncated. The caller that offers or runs a merge asks
  // the same function first (`mergedModeratorLists`). **A fold moves none** (the governor's ruling,
  // B01-7b): Make a bay, Demote to landmark and Fold into existing bay leave the orphan's aliases,
  // pins and links on its tombstone — the child bay or landmark carries its names — so the lake's
  // lists stay its own, and the change set records nothing taken from the loser.
  const fold = metadata?.fold !== undefined;
  const lists = fold
    ? {
        refusal: null,
        pins: survivor.moderatorTownKeys ?? [],
        aliases: survivor.moderatorAliases ?? [],
        links: survivor.referenceLinks ?? [],
      }
    : mergedModeratorLists(survivor, [loser]);
  if (lists.refusal !== null) throw new ConvexError(lists.refusal);
  {
    // Re-point every child from loser → survivor. Merge is a rare manual action on a typically-small
    // dedup loser, so a bounded `collect()` per child table is acceptable (cf. `listPendingReview`).
    // Unrolled per table so each `withIndex` keeps its exact type (Convex index builders are per-table).
    const reports = await ctx.db
      .query('reports')
      .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', loserId))
      .collect();
    const hazards = await ctx.db
      .query('hazards')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))
      .collect();
    const bounties = await ctx.db
      .query('bounties')
      .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', loserId))
      .collect();
    // A merge loser is normally a user-drawn suspected-duplicate with no promoted features, but a
    // stranded known-hazard feature would be a safety false-negative — so re-point these too.
    const features = await ctx.db
      .query('bodyFeatures')
      .withIndex('by_water_body_active', (q) => q.eq('waterBodyId', loserId))
      .collect();
    // Put-ins carry `official` (accurate, priority-styled) and `hidden` (moderator suppression that has
    // to outlive re-clustering, decision #7) rows — both are silent safety/quality losses if stranded.
    const putIns = await ctx.db
      .query('putIns')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))
      .collect();
    for (const child of [...reports, ...hazards, ...bounties, ...features, ...putIns]) {
      await ctx.db.patch(child._id, { waterBodyId: survivorId });
    }
    // What was asked of the loser moves with it (B01-3b): every request (the founder's ruling), and
    // the open place names and open flags — so a later decision refreshes the survivor's row, and its
    // History shows them. Recorded in the change set, for the unmerge.
    const asks = await retargetAsks(ctx, loserId, survivorId, 'refuse');
    // The bay join mirrors the report's body (A09); the bays themselves move to the survivor below,
    // so the `subAreaId` on each row stays valid and only the body needs following. A loser's reports
    // join only the loser's own bays, so the joins are read **once a bay** — a range each — and each
    // patched to the survivor (R12: a range a report, as `mirrorReportSubAreas` reads them, made the
    // reports the merge's slowest rows). The patch leaves the index's key as it was.
    for (const bay of await ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_parent', (q) => q.eq('waterBodyId', loserId))
      .collect()) {
      for await (const join of ctx.db
        .query('reportSubAreas')
        .withIndex('by_sub_area_moderation_skate_end', (q) => q.eq('subAreaId', bay._id))) {
        if (join.waterBodyId === loserId) await ctx.db.patch(join._id, { waterBodyId: survivorId });
      }
    }

    // Favorites are one row per user × body × bay (`by_user_water_body_sub_area` is the uniqueness
    // key), so a user who favorited BOTH bodies would end up with a duplicate pair. Re-point when
    // they only had the loser; drop the loser row when the survivor is already favorited. A bay
    // favorite follows its bay, which `repointSubAreasOnMerge` moves to the survivor below — the
    // triple stays unique because the bay's id does not change.
    const favorites = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))
      .collect();
    let favoritesRepointed = 0;
    let favoritesDeduped = 0;
    const repointedFavoriteIds: Id<'waterBodyFavorites'>[] = [];
    const deletedFavorites: MergeChangeSet['deletedFavorites'] = [];
    for (const fav of favorites) {
      const existing = await favoriteTwinOn(ctx, fav, survivorId);
      if (existing) {
        await ctx.db.delete(fav._id);
        deletedFavorites.push({
          id: fav._id,
          keptFavoriteId: existing._id,
          createdAt: fav.createdAt,
        });
        favoritesDeduped++;
      } else {
        await ctx.db.patch(fav._id, { waterBodyId: survivorId });
        repointedFavoriteIds.push(fav._id);
        favoritesRepointed++;
      }
    }

    // The skates recorded on the loser move too (B01-5d, fork 2 ruled (B)): a merged drawing's founding
    // skate is its only evidence, and the per-lake tracks and dormancy read it by its body. Both of its
    // body fields, as they stood, for the unmerge; the loser in a multi-body skate's list becomes the
    // survivor, once. (A skate whose primary body is another lake, with the loser only in its list,
    // can't be found by index and stays as it is.)
    const activities = await ctx.db
      .query('gpsActivities')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))
      .collect();
    const movedActivities: NonNullable<MergeChangeSet['movedActivities']> = [];
    for (const a of activities) {
      movedActivities.push({
        id: a._id,
        waterBodyId: a.waterBodyId ?? null,
        waterBodyIds: a.waterBodyIds ?? null,
      });
      await ctx.db.patch(a._id, {
        waterBodyId: survivorId,
        ...(a.waterBodyIds !== undefined
          ? {
              waterBodyIds: [
                ...new Set(a.waterBodyIds.map((id) => (id === loserId ? survivorId : id))),
              ],
            }
          : {}),
      });
    }

    // What the bay and landmark moves are about to change, as it stood — the unmerge's starting
    // point (D226). The loser's bays all move (and some are re-clipped or delisted on the way); the
    // landmarks of *both* lakes can change, since a moved label folds into the survivor's twin.
    const subAreasBefore = await ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_parent', (q) => q.eq('waterBodyId', loserId))
      .collect();
    // The survivor's own bays too: the re-clip below holds **every** listed bay of the survivor to its
    // outline, not only the moved ones (B01-5d), so a changed one is put back by the unmerge.
    const survivorSubAreasBefore = await ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_parent', (q) => q.eq('waterBodyId', survivorId))
      .collect();
    const landmarksBefore = [
      ...(await landmarksForBody(ctx, loserId)),
      ...(await landmarksForBody(ctx, survivorId)),
    ];
    // Each live chord bay's side row (GR20) as it stood: the re-clip's re-derivation can replace it,
    // and the unmerge puts it back with the bay. Only a chord bay's re-derivation writes one.
    const refitRowBefore = new Map<string, Awaited<ReturnType<typeof refitRowOf>>>();
    for (const bay of [...subAreasBefore, ...survivorSubAreasBefore]) {
      if (bay.mouth === undefined || bay.removedAt !== undefined) continue;
      refitRowBefore.set(bay._id, await refitRowOf(ctx, bay._id));
    }

    // Named sub-areas move too (Decision 11). Leaving them would strand hand-drawn curation on a
    // tombstone whose `isListed` is permanently false — unreachable from the map and the editor, yet
    // still named on every report this merge just moved to the survivor. Re-clipped against the
    // survivor's outline on the way, since near-identical is what made these a duplicate pair.
    const subAreas = await repointSubAreasOnMerge(ctx, loserId, survivor, actorId);
    // Landmarks too (D202), after the bays: folded into the survivor's twins, then checked against
    // the survivor's bays — the merged set of both lakes' — for a label a bay now names.
    const landmarks = await repointLandmarksOnMerge(
      ctx,
      loserId,
      survivorId,
      actorId,
      subAreas.repointed > 0,
    );

    const repointed = {
      reports: reports.length,
      hazards: hazards.length,
      bounties: bounties.length,
      bodyFeatures: features.length,
      putIns: putIns.length,
      favorites: favoritesRepointed,
      favoritesDeduped,
      subAreas: subAreas.repointed,
      subAreasDelisted: subAreas.delisted,
      landmarks: landmarks.repointed,
      landmarksFolded: landmarks.folded,
      landmarksOverCap: landmarks.overCap,
      landmarksRetiredAsBay: landmarks.retiredAsBay,
      landmarkIdsTrimmed: landmarks.idsTrimmed,
      gpsActivities: activities.length,
    };

    // A moderator's lists move to the survivor (B01-3g): each the union, the survivor's own first —
    // the pins with the states they feed, and its facts' pinned half, in this transaction. The
    // loser's pins and aliases go with them (a merged-away body carries neither; its links stay on the
    // tombstone, which nothing reads), all kept in the change set for the unmerge. Recorded in the change set either way.
    const listsBefore = {
      survivor: {
        pins: survivor.moderatorTownKeys ?? [],
        aliases: survivor.moderatorAliases ?? [],
        links: survivor.referenceLinks ?? [],
      },
      // A fold takes nothing from the orphan (above): recorded as nothing taken, so the unmerge
      // neither strips the lake nor re-writes the tombstone's own lists, which never left it.
      loser: fold
        ? { pins: [], aliases: [], links: [] }
        : {
            pins: loser.moderatorTownKeys ?? [],
            aliases: loser.moderatorAliases ?? [],
            links: loser.referenceLinks ?? [],
          },
    };
    const pinsBefore = { survivor: listsBefore.survivor.pins, loser: listsBefore.loser.pins };
    const pins = lists.pins;
    if (pinsBefore.loser.length > 0) {
      const pinsPatch = {
        moderatorTownKeys: pins,
        ...regionStatesFields(ruleStatesOf(survivor), pins),
      };
      await ctx.db.patch(survivorId, pinsPatch);
      // The survivor's states moved with its pins: its map row too (B01-3x).
      await syncMapRowOfBody(ctx, { ...survivor, ...pinsPatch });
      await refreshPinnedFacts(ctx, survivorId, pins);
    }
    if (listsBefore.loser.aliases.length > 0) {
      // Absent when empty, as `setAliasesImpl` stores it; and the search string with them, in this
      // patch, as every alias writer keeps it (`bodySearchTextFor`).
      const aliases = lists.aliases.length > 0 ? lists.aliases : undefined;
      await ctx.db.patch(survivorId, {
        moderatorAliases: aliases,
        searchText: bodySearchTextFor({ ...survivor, moderatorAliases: aliases }),
      });
    }
    if (listsBefore.loser.links.length > 0) {
      await ctx.db.patch(survivorId, { referenceLinks: lists.links });
    }

    // Soft-tombstone the loser: reads chase `mergedIntoId` to the survivor; `isListed` treats
    // `merged` as unlisted, so drop its cell rows too. Its pins went to the survivor: none left.
    await ctx.db.patch(loserId, {
      dedupStatus: 'merged',
      mergedIntoId: survivorId,
      // A drawing in review is decided by the merge, so the legacy list and the Shape tab agree.
      ...(decidesDrawing ? { reviewStatus: 'merged' as const } : {}),
      ...(pinsBefore.loser.length > 0
        ? { moderatorTownKeys: undefined, ...regionStatesFields(ruleStatesOf(loser), []) }
        : {}),
      // Its aliases moved to the survivor too: off the tombstone, whose search text a hit follows to
      // the survivor — else a carried alias the survivor's moderator removes would still find it.
      // The change set keeps them, for the unmerge.
      ...(listsBefore.loser.aliases.length > 0
        ? {
            moderatorAliases: undefined,
            searchText: bodySearchTextFor({ ...loser, moderatorAliases: undefined }),
          }
        : {}),
    });
    // The loser's Corpus tasks leave with it (`merged`); the survivor's re-derive from its facts.
    await syncBodyTasks(ctx, loserId);
    await syncBodyTasks(ctx, survivorId);
    // Its pass tasks are its pass's (B01-7d, GR35): its pins' follow them to the survivor, its
    // patterns' leave `gone` — re-synced in a job of their own.
    await schedulePassResync(ctx, [loserId]);
    // …and clear the flag at the **other end of the pair**, which nothing used to do. A07a's
    // reconciliation flags every member of a duplicate group mutually, so the survivor is normally
    // itself `near_certain` naming the body just merged — a candidate `merge` would now refuse as
    // "already merged". Left alone, every merge cleared one card and left a permanent, unclearable
    // one behind, and the queue could never reach zero. Only the loser is resolved here: a survivor
    // with other live candidates stays flagged, which is correct for a group of three.
    const resolved = new Set<Id<'waterBodies'>>([loserId]);
    const partnersBefore: MergeChangeSet['dedupBefore'] = [];
    for (const id of new Set([survivorId, ...(loser.duplicateCandidateIds ?? [])])) {
      if (id === loserId) continue;
      const partner = await ctx.db.get(id);
      if (!partner) continue;
      partnersBefore.push({
        ...dedupFieldsOf(partner),
        dedupEvidence: partner.dedupEvidence ?? null,
      });
      await clearDuplicateFlag(ctx, partner, resolved);
    }
    // Each partner as the merge left it, so the unmerge tells a flag changed since from one it cleared.
    const dedupAfter: MergeChangeSet['dedupBefore'] = [];
    for (const before of partnersBefore) {
      const after = await ctx.db.get(before.id);
      if (after) dedupAfter.push(dedupFieldsOf(after));
    }
    await syncWaterBodyCells(ctx, loserId, {
      bbox: loser.bbox,
      minVisibleZoom: zoomSortKey(loser),
      listed: isListed({ ...loser, dedupStatus: 'merged' }),
      shape: loser,
    });
    // **Both map cards move, so both are recomputed (A06c §5).** A merge re-points the loser's reports
    // and hazards onto the survivor, which is a change to the survivor's counts with no report or
    // hazard mutation to hang the recompute on — the one shape `lib/bodySummary.ts`'s write-path
    // coverage cannot see. Left alone, the survivor understates its activity until the six-hourly
    // sweep, on a lake that just absorbed another's whole history.
    //
    // The loser is recomputed too. Its card never draws (a merged body is unlisted), but leaving a
    // stale summary on the row means an unmerge would restore a body advertising reports that no
    // longer belong to it.
    await recomputeBodySummary(ctx, survivorId);
    await recomputeBodySummary(ctx, loserId);
    // The loser leaves the map: its facts go, and its neighbors' lists drop it (B01-3b).
    await markGeoStale(ctx, [loserId]);
    // A merge is a moderator's action on the survivor too: its *Changed* moves (the loser leaves the
    // library). On the stamp's one rule, so a deferred or failed refresh above can't lose it.
    if (actorId !== undefined) await stampChanged(ctx, survivorId, Date.now());
    const actionId = await writeAudit(ctx, {
      ...(actorId !== undefined ? { actorId } : {}),
      action: 'merge_waterbody',
      targetType: 'waterbody',
      targetId: loserId,
      reason,
      metadata: {
        // The caller's record first, so it can never stand in for the merge's own keys.
        ...(metadata ?? {}),
        survivorId,
        repointed,
        changeSet: true,
        // The twins whose combined catalog ids passed their total (B01-3j), named.
        ...(landmarks.idsTrimmedOn.length > 0
          ? { landmarkIdsTrimmedOn: landmarks.idsTrimmedOn }
          : {}),
      },
      createdAt: Date.now(),
    });
    // The task this merge answers is decided with its row (B01-7b, GR6) — never left `merged`.
    if (decides !== undefined && decidedTask !== null && actorId !== undefined) {
      await decideTask(ctx, {
        task: decidedTask,
        decision: decides.decision,
        actionId,
        actorId,
      });
    }
    // A skater's drawing merged into a known body is decided `merged` in the Inbox (B01-5), **after**
    // the merge's row and with it, so the item's decision and its member's close name the merge — the
    // unmerge reopens it by re-filing the drawing. Any other loser was never an Inbox item, and the
    // reconcile files nothing for it.
    const decided = await decideItem(ctx, bodySource(loserId), {
      decision: 'merged',
      actionId,
      ...(actorId ? { actorId } : {}),
    });
    const decidedItem = decided === 'closed' || decided === 'filed';
    // The person who drew it hears it (D285), held at the flush to this row: an unmerge inside the
    // window drops it. Whatever its review — in review, or approved already (R10-B, ruled): an
    // approval's own message is dropped at its flush once the body is merged away, so the merge's is
    // the one that tells them. A person's merge only — the ETL's merges are no one's decision — and
    // never the decider themself (`enqueueModeratorDecision`).
    const toldOfMerge =
      loser.source === 'user' &&
      (loser.reviewStatus === 'pending' || loser.reviewStatus === 'approved');
    if (toldOfMerge && actorId !== undefined && loser.createdByUserId !== undefined) {
      await enqueueModeratorDecision(ctx, {
        recipientId: loser.createdByUserId,
        deciderId: actorId,
        trigger: { kind: 'request_decided', waterBodyId: loserId, outcome: 'merged', actionId },
      });
    }
    // **Every row this merge moved or deleted, in the same transaction (D226, B01 §11).** The counts
    // above say how much; this says which, so the unmerge §4 owes can put each row back. A merge
    // recorded before this existed has only the counts, and the merge dialog says so.
    const changeSet: MergeChangeSet = {
      survivorId,
      loserId,
      dedupBefore: [dedupFieldsOf(loser), ...partnersBefore],
      moved: [
        ...reports.map((row) => ({ table: 'reports' as const, id: row._id })),
        ...hazards.map((row) => ({ table: 'hazards' as const, id: row._id })),
        ...bounties.map((row) => ({ table: 'bounties' as const, id: row._id })),
        ...features.map((row) => ({ table: 'bodyFeatures' as const, id: row._id })),
        ...putIns.map((row) => ({ table: 'putIns' as const, id: row._id })),
        ...repointedFavoriteIds.map((id) => ({ table: 'waterBodyFavorites' as const, id })),
        ...asks.requests.map((id) => ({ table: 'waterBodyRequests' as const, id })),
        ...asks.placeNames.map((id) => ({ table: 'corpusPlaceNames' as const, id })),
        ...asks.flags.map((id) => ({ table: 'contentFlags' as const, id })),
      ].map((row) => ({ ...row, waterBodyId: loserId })),
      deletedFavorites,
      subAreasBefore: subAreasBefore.map(snapshotDoc),
      subAreasDelisted: [],
      landmarksBefore: landmarksBefore.map(snapshotDoc),
      landmarksAfter: [],
      ...(pinsBefore.survivor.length > 0 || pinsBefore.loser.length > 0 ? { pinsBefore } : {}),
      listsBefore,
      // Version 2 (B01-5d): what the unmerge needs that version 1 left out.
      version: 2,
      sideActions: [],
      dedupAfter,
      survivorSubAreasBefore: [],
      loserReview: { reviewStatus: loser.reviewStatus ?? null, decidedItem },
      movedActivities,
      rowsAfter: [],
    };
    // Each changed bay and landmark, field by field, as the merge left it (S4b, R10).
    const noteAfter = (row: MergeRowAfter | null) => {
      if (row !== null) changeSet.rowsAfter?.push(row);
    };
    for (const before of survivorSubAreasBefore) {
      const after = await ctx.db.get(before._id);
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        changeSet.survivorSubAreasBefore?.push(snapshotDoc(before));
        noteAfter(rowAfterOf('waterBodySubAreas', before, after));
      }
    }
    for (const before of subAreasBefore) {
      const after = await ctx.db.get(before._id);
      if (before.removedAt === undefined && after?.removedAt !== undefined) {
        changeSet.subAreasDelisted.push(before._id);
      }
      noteAfter(rowAfterOf('waterBodySubAreas', before, after));
    }
    // Each changed bay's side row the merge replaced or wrote, as it stood before.
    changeSet.refitRowsBefore = [];
    for (const after of changeSet.rowsAfter ?? []) {
      if (after.table !== 'waterBodySubAreas' || !refitRowBefore.has(after.id)) continue;
      const subAreaId = after.id as Id<'waterBodySubAreas'>;
      const before = refitRowBefore.get(subAreaId) ?? null;
      if (!sameJson(before, await refitRowOf(ctx, subAreaId))) {
        changeSet.refitRowsBefore.push({
          subAreaId,
          row: before === null ? null : snapshotDoc(before),
        });
      }
    }
    // Which labels the moves changed, re-read only where a change can be (R12): every one of the
    // loser's, and of the survivor's only the twins they folded into and those retired by this merge
    // (removed from its start, by a range with that lower bound) — not a read by id of every label
    // of both lakes, which on a lake at the cap was 1,500 calls. The same entries, in the same order.
    const afterOf = new Map<string, Doc<'bodyLandmarks'>>();
    const twins = new Set<string>();
    for (const before of landmarksBefore) {
      if (before.waterBodyId !== loserId) continue;
      const after = await ctx.db.get(before._id);
      if (!after) continue;
      afterOf.set(after._id, after);
      if (after.mergedIntoId !== undefined) twins.add(after.mergedIntoId);
    }
    for (const retired of await ctx.db
      .query('bodyLandmarks')
      .withIndex('by_water_body_removed', (q) =>
        q.eq('waterBodyId', survivorId).gte('removedAt', startedAt),
      )
      .collect()) {
      afterOf.set(retired._id, retired);
    }
    for (const before of landmarksBefore) {
      if (before.waterBodyId !== loserId && !afterOf.has(before._id) && twins.has(before._id)) {
        const twin = await ctx.db.get(before._id);
        if (twin) afterOf.set(twin._id, twin);
      }
    }
    for (const before of landmarksBefore) {
      const after = afterOf.get(before._id);
      if (after && JSON.stringify(after) !== JSON.stringify(before)) {
        noteAfter(rowAfterOf('bodyLandmarks', before, after));
        changeSet.landmarksAfter.push({
          id: after._id,
          waterBodyId: after.waterBodyId,
          removed: after.removedAt !== undefined,
          ...(after.mergedIntoId !== undefined ? { mergedIntoId: after.mergedIntoId } : {}),
        });
      }
    }
    changeSet.sideActions = await sideActionsOf(ctx, {
      startedAt,
      actorId,
      subAreas: [
        ...changeSet.subAreasDelisted,
        ...survivorSubAreasBefore
          .filter((b) => b.removedAt === undefined)
          .map((b) => b._id)
          .filter((id) => changeSet.survivorSubAreasBefore?.some((x) => x.id === id) ?? false),
      ],
      landmarks: changeSet.landmarksAfter
        .filter((a) => a.removed)
        .map((a) => a.id)
        .filter((id) => landmarksBefore.some((b) => b._id === id && b.removedAt === undefined)),
    });
    await writeSnapshot(ctx, actionId, changeSet);
    // The loser's reports and hazards now belong to the survivor, so their sub-area stamps have to be
    // recomputed against the survivor's bays — the old stamps were resolved against a different set.
    await scheduleRestamp(ctx, survivorId);
    // And so does the survivor's cross-season recurrence (A05c / §3.4): it just gained a winter's worth
    // of sightings that were clustered against a different lake, and the loser's stored clusters would
    // otherwise sit ranked in the operator queue on a tombstoned body, linking nowhere. Scheduled
    // rather than run inline — the merge is already a fan-out over every body-keyed child, and one
    // more full pass inside it is the transaction size nobody wants to debug.
    await ctx.scheduler.runAfter(0, internal.recurrence.enqueueBody, { waterBodyId: survivorId });
    await ctx.scheduler.runAfter(0, internal.recurrence.enqueueBody, { waterBodyId: loserId });
    // The Bodies library moved with the two summary recomputes above: they run after every row the
    // merge moves and after the loser's tombstone, so the loser left the library and the survivor
    // was re-read with the loser's reports, put-ins and landmarks.
    return { repointed, actionId };
  }
}

/** The audit rows a side write leaves on one target in one merge: a delist, or a fold and a retirement. */
const SIDE_ROWS_PER_TARGET = 3;

/**
 * **The rows a merge wrote beside its own** (B01-5d, change set `version: 2`): each bay it delisted
 * (`remove`, automatic — a name clash or a failed re-clip) and each label it folded, retired over the
 * cap or retired as a bay (`remove` / `promote_landmark`). The helpers that write them are shared
 * with every other bay and label write, so they're found here by target, not threaded back: the newest
 * rows on each target this merge changed, written from the merge's own start by its actor. Bounded by
 * the targets the merge already read whole, a few rows each.
 */
async function sideActionsOf(
  ctx: MutationCtx,
  args: {
    startedAt: number;
    actorId: Id<'profiles'> | undefined;
    subAreas: Id<'waterBodySubAreas'>[];
    landmarks: Id<'bodyLandmarks'>[];
  },
): Promise<Id<'moderationActions'>[]> {
  const out: Id<'moderationActions'>[] = [];
  const targets = [
    ...args.subAreas.map((id) => ({ targetType: 'waterBodySubArea' as const, targetId: id })),
    ...args.landmarks.map((id) => ({ targetType: 'bodyLandmark' as const, targetId: id })),
  ];
  for (const { targetType, targetId } of targets) {
    const rows = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', targetType).eq('targetId', targetId))
      .order('desc')
      .take(SIDE_ROWS_PER_TARGET);
    for (const row of rows) {
      if (row.createdAt < args.startedAt || row.actorId !== args.actorId) continue;
      if (row.action !== 'remove' && row.action !== 'promote_landmark') continue;
      out.push(row._id);
    }
  }
  return out;
}

/** One survivor's moderator-held lists as they stand by now in a retire pass, merges included. */
const takenListsV = v.object({
  key: v.string(),
  pins: v.array(v.string()),
  aliases: v.array(v.string()),
  links: v.array(v.object({ label: v.string(), url: v.string() })),
});
type TakenLists = Infer<typeof takenListsV>;

/**
 * Retire the rows the merge absorbed — **the half of `osm→osm` that was missing** (A07a-3, D136).
 *
 * ## The defect this closes
 *
 * `importCanonical` is an **upsert**. It writes what the merge emitted and never deletes a row that
 * *stopped* being emitted. So when D136's lane decided `relation/3165273` and `way/235156742` are
 * one lake, the corpus kept both: the survivor was updated, and the absorbed row sat there, listed,
 * `dedupStatus: clean`, indistinguishable from a real body. `Mud Pond Swamp` stayed in the corpus
 * twice **after** the lane built to collapse it had run.
 *
 * `pruneNotInCampaign` could not see them either, and that is the subtle half. It deletes rows the
 * campaign did not stamp — but a campaign re-run under its **own id** re-stamps nothing and unstamps
 * nothing, so a row that dropped out between two runs of `n7-3-20260809` still carries that id and
 * reads as current. The only mechanism that would have caught this is blinded by the ordinary act of
 * re-running a campaign.
 *
 * ## Why the evidence comes from the merge, not from an inference
 *
 * `absorbedIds` was computed by `mergeGroup`, written to `master.ndjson`, and **consumed by
 * nothing**. That is the third time this campaign has found the same shape — the wind lane requested
 * `windspeed_10m` on 5,225 requests and read only the direction; the bathymetry join computed a
 * crosswalk verdict and dropped it from the record it wrote. *A measurement that reaches no artifact
 * is not a measurement.*
 *
 * The merge **knows** these rows are duplicates: it put both features in one group and picked a
 * representative. Re-deriving that later from a campaign stamp is strictly weaker evidence about a
 * strictly destructive action. So this takes the pairs directly.
 *
 * ## What it will not do
 *
 * - **It never deletes.** `mergeBodyInto` soft-tombstones the loser and re-points every child, so a
 *   report, track, hazard, favorite, put-in or hand-drawn sub-area on an absorbed row survives on
 *   the survivor. A deletion here would be silent data loss on rows a skater may have used.
 * - **It never merges into a tombstone, and never re-merges.** Both are skipped and counted, which
 *   is what makes the pass idempotent — re-running a campaign must not walk a merge chain.
 * - **It never acts on a pair it cannot fully resolve.** An absent absorbed row is the *expected*
 *   steady state (it was retired by an earlier run, or never existed), not an error.
 *
 * `apply` defaults to **false**: this reports what it would do and changes nothing, like every other
 * destructive pass in the campaign.
 */
export const retireAbsorbedBodies = internalMutation({
  args: {
    pairs: v.array(
      v.object({
        survivor: v.object({ source: v.string(), externalId: v.string() }),
        absorbed: v.object({ source: v.string(), externalId: v.string() }),
      }),
    ),
    campaignId: v.optional(v.string()),
    apply: v.optional(v.boolean()),
    /**
     * `source:externalId` of every row **already retired by an earlier batch of the same pass**.
     *
     * ⚠ **The in-handler dedup below is per-call, and the caller batches.** Two merge-group keys can
     * resolve to the same document — `Divol Pond` arrives as both an OSM key and an NHD one — and
     * within one call the `handled` set catches that. Split across a batch boundary it did not, so
     * the DRY RUN counted the row twice while the apply (which sees a tombstone the second time)
     * counted it once. *A dry run that does not predict the apply is worse than no dry run*, and
     * that claim was only true inside a batch until this argument existed.
     *
     * Keyed on the **resolved** row's own `source:externalId`, not on the input ref, which is what
     * makes it work across differing keys: both of Divol Pond's pairs resolve to the same document
     * and therefore to the same string. `retiredKeys` in the return value is what to feed back.
     */
    alreadyRetired: v.optional(v.array(v.string())),
    /**
     * **The moderator-held lists each survivor holds by now in this pass** (B01-3g) — its own and
     * every absorbed row's, merged as the merge itself merges them — keyed on the resolved row's
     * `source:externalId` and fed back from the last batch's `taken`, so the cap check reads the
     * lists a survivor would hold by now whatever the batch boundaries: a dry run, where nothing
     * merged and the survivor re-reads as it was, then predicts the apply exactly. Under `--apply`
     * the survivor already holds them, and a union is idempotent. Only non-empty lists are carried;
     * an empty one adds nothing to a union.
     */
    taken: v.optional(v.array(takenListsV)),
  },
  handler: async (ctx, { pairs, campaignId, apply, alreadyRetired, taken: carriedIn }) => {
    /**
     * Resolve a merge-group key to the row that actually holds it.
     *
     * ⚠ **`(source, externalId)` is not enough, and assuming it was produced a misleading skip.**
     * D93 mints our own key and `resolveUpsert` resolves an import by **catalog id**, so a body
     * first seen under one key and later merged under another keeps its original `externalId` while
     * carrying the new group's `osmId` / `nhdId` / `threeDhpId`. `Ripple Pond` is stored as
     * `osm:way/1327067961` and carries `osmId: way/1228071699` — so a lookup for the survivor
     * `way/1228071699` found nothing, and the pass reported *"survivor not in the corpus"* for 15
     * pairs that were **already correctly merged into one row**.
     *
     * With the catalog-id fallback both halves of such a pair resolve to the same document and the
     * self-pair guard below reports it as what it is. The fallback cannot cause a wrong retirement:
     * every path still ends at that guard.
     */
    const byKey = async (ref: { source: string; externalId: string }) => {
      const direct = await ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) =>
          q
            .eq('source', ref.source as Doc<'waterBodies'>['source'])
            .eq('externalId', ref.externalId),
        )
        .unique();
      if (direct) return direct;
      if (ref.source === 'osm') {
        return await ctx.db
          .query('waterBodies')
          .withIndex('by_osm_id', (q) => q.eq('osmId', ref.externalId))
          .first();
      }
      if (ref.source === 'nhd') {
        return await ctx.db
          .query('waterBodies')
          .withIndex('by_nhd_id', (q) => q.eq('nhdId', ref.externalId))
          .first();
      }
      if (ref.source === '3dhp') {
        return await ctx.db
          .query('waterBodies')
          .withIndex('by_three_dhp_id', (q) => q.eq('threeDhpId', ref.externalId))
          .first();
      }
      return null;
    };

    const skipped: Record<string, number> = {};
    // **Named, not just counted.** The first version tallied skips and named only the retirements,
    // which is exactly the asymmetry the drop ledger and the reject list exist to prevent: "15
    // skipped — survivor not in the corpus" is a number nobody can work. A skip here means a
    // duplicate row STAYS in the corpus, so it is at least as worth naming as a retirement.
    const skippedSamples: { pair: string; why: string }[] = [];
    const skip = (why: string, pair: string) => {
      skipped[why] = (skipped[why] ?? 0) + 1;
      if (skippedSamples.length < 25) skippedSamples.push({ pair, why });
    };
    const retired: { absorbed: string; into: string; name: string }[] = [];
    // **One row is retired once, even when two pairs point at it.** With the catalog-id fallback
    // above, two different merge-group keys can resolve to the same document — `Divol Pond` arrives
    // as both an OSM key and an NHD one. Under `--apply` the second attempt would harmlessly skip as
    // `already merged`, but the DRY RUN would count it, and a dry run that does not predict the
    // apply is worse than no dry run.
    //
    // Seeded from `alreadyRetired` so this holds **across the caller's batches too**, not only within
    // one call — the resolved key rather than the input ref, so differing keys for one row collapse.
    const handled = new Set<Id<'waterBodies'>>();
    const handledKeys = new Set<string>(alreadyRetired ?? []);
    const keyOf = (b: Doc<'waterBodies'>) => `${b.source}:${b.externalId}`;
    // The lists each survivor holds by now in this pass — across the caller's batches (`taken`), so
    // the cap check reads what it would hold by then, in a dry run too (see the argument's note).
    const takenBy = new Map<string, TakenLists>((carriedIn ?? []).map((t) => [t.key, t] as const));
    const sideOf = (key: string): MergeListSide => {
      const t = takenBy.get(key);
      return {
        name: '',
        moderatorTownKeys: t?.pins ?? [],
        moderatorAliases: t?.aliases ?? [],
        referenceLinks: t?.links ?? [],
      };
    };

    /** Pairs this call had no room left for (R10-C): sent back, as given, for the next call. */
    const deferred: typeof pairs = [];
    let mergedHere = 0;
    let timeHere = 0;
    for (const pair of pairs) {
      const label = `${pair.absorbed.source}:${pair.absorbed.externalId} → ${pair.survivor.source}:${pair.survivor.externalId}`;
      const absorbed = await byKey(pair.absorbed);
      // The steady state, not a failure: an earlier run already retired it, or it was never a row.
      if (!absorbed) {
        skip('absorbed row does not exist', label);
        continue;
      }
      if (absorbed.dedupStatus === 'merged') {
        skip('already merged', label);
        continue;
      }
      const survivor = await byKey(pair.survivor);
      if (!survivor) {
        // Refuse rather than guess. Retiring a row whose survivor is missing would strand its
        // content with nowhere to re-point it, which is the one outcome worse than a duplicate.
        skip('survivor not in the corpus', label);
        continue;
      }
      if (survivor._id === absorbed._id) {
        skip('survivor and absorbed are the same row', label);
        continue;
      }
      // A survivor retired by an earlier pair of this pass is merged by now under `--apply`; the dry
      // run, where it re-reads unmerged, reads the same off the pass's own record, or it would fold
      // a row into a body the apply has already tombstoned.
      if (
        survivor.mergedIntoId !== undefined ||
        handled.has(survivor._id) ||
        handledKeys.has(keyOf(survivor))
      ) {
        skip('survivor is itself merged', label);
        continue;
      }
      if (handled.has(absorbed._id) || handledKeys.has(keyOf(absorbed))) {
        skip('already retired by an earlier pair in this pass', label);
        continue;
      }
      // A merge that can't hold both bodies' moderator-set lists is a person's call, never a
      // truncation: the pair is skipped and named, and the batch goes on (B01-3g).
      const held = mergedModeratorLists(survivor, [
        sideOf(keyOf(survivor)),
        sideOf(keyOf(absorbed)),
        absorbed,
      ]);
      if (held.refusal !== null) {
        skip('their moderator-set lists together pass a cap, so a person merges them', label);
        // Put the pair in front of that person: the duplicate queue, where the card shows why it
        // can't merge as it stands (applied runs only; a dry run writes nothing).
        if (apply === true) await flagAsDuplicates(ctx, [survivor._id, absorbed._id]);
        continue;
      }
      // An unmerge still running on either body (R10-A): its later pages move rows back from the
      // survivor, and an absorb in between would strand them — skipped and named, as a person's merge
      // is refused. The next pass takes the pair once the unmerge is done.
      if (unmergeRunningOn(survivor) !== null || unmergeRunningOn(absorbed) !== null) {
        skip('an unmerge is still running on one of them', label);
        continue;
      }
      // The merge's weight (R10-C), from the one function a person's merge asks (`lib/mergeLoad`): a
      // body too heavy for one transaction is skipped, named and put in front of a person — never a
      // batch that dies on it — in the dry run too, so the dry run predicts the apply.
      const load = await mergeLoadOf(ctx, absorbed, survivor);
      if (load.tooBig) {
        skip('too much moves for one transaction, so a person merges them', label);
        if (apply === true) await flagAsDuplicates(ctx, [survivor._id, absorbed._id]);
        continue;
      }
      // And the batch as a whole stays inside one transaction: a merge starts only while this one's
      // whole estimate still fits what the transaction has left (live metrics, as `inboxBatch`'s
      // closers ask). Past that, this pair and the rest go back to the caller, untouched, to send
      // again — never retired here, never counted as skipped. The call's first merge always runs: the
      // weight check above already holds it to a whole transaction, so every call advances.
      if (
        apply === true &&
        mergedHere > 0 &&
        (!(await roomFor(ctx, load.cost)) || timeHere + load.cost.timeMs > THRESHOLDS.timeMs)
      ) {
        deferred.push(...pairs.slice(pairs.indexOf(pair)));
        break;
      }
      // What the survivor holds now — merged under its own name, as the merge merges, so an alias
      // the merge drops for matching that name is never carried into a later cap check. The absorbed
      // row's lists live on in the survivor's; it is never a side of a pair again this pass.
      takenBy.set(keyOf(survivor), {
        key: keyOf(survivor),
        pins: held.pins,
        aliases: held.aliases,
        links: held.links,
      });
      takenBy.delete(keyOf(absorbed));
      handled.add(absorbed._id);
      handledKeys.add(keyOf(absorbed));
      retired.push({
        absorbed: keyOf(absorbed),
        into: keyOf(survivor),
        name: absorbed.name || '(unnamed)',
      });
      if (apply === true) {
        const campaign = campaignId ? ` (${campaignId})` : '';
        mergedHere++;
        // Execution time has no live metric: the call's merges are summed against the one budget.
        timeHere += load.cost.timeMs;
        await mergeBodyInto(ctx, {
          survivor,
          loser: absorbed,
          reason: composed`Absorbed by the merge${campaign}: one catalog published this lake twice and D136's same-source lane collapsed it into ${survivor.name || 'the survivor'}.`,
        });
      }
    }

    return {
      applied: apply === true,
      scanned: pairs.length,
      retired: retired.length,
      // Named rather than only counted: a retirement you cannot look up is a deletion nobody can check.
      samples: retired.slice(0, 20),
      // **Uncapped, unlike `samples`, because this one is machinery rather than a report.** The
      // caller feeds it back as the next batch's `alreadyRetired`, so truncating it would silently
      // re-open the cross-batch double-count at whatever `--batch` exceeds the sample cap.
      retiredKeys: retired.map((r) => r.absorbed),
      // Fed back as the next batch's `taken`, uncapped for the same reason; non-empty lists only.
      taken: [...takenBy.values()].filter(
        (t) => t.pins.length + t.aliases.length + t.links.length > 0,
      ),
      skipped,
      skippedSamples,
      /**
       * Pairs this call had no room left for in its transaction (R10-C), as given, untouched: the
       * caller sends them again. Empty on a dry run, which merges nothing.
       */
      deferred,
    };
  },
});

/**
 * Whether the transaction still has room for a merge's projected spend on every axis Convex limits
 * (live metrics), keeping the same quarter of each limit back the estimate keeps (`lib/mergeLoad`).
 */
async function roomFor(ctx: MutationCtx, cost: MergeCost): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  const fits = (left: number, k: keyof typeof TX_LIMITS) =>
    left >= cost[k] + (1 - SAFETY) * TX_LIMITS[k];
  return (
    fits(m.bytesRead.remaining, 'bytesRead') &&
    fits(m.bytesWritten.remaining, 'bytesWritten') &&
    fits(m.documentsRead.remaining, 'documentsRead') &&
    fits(m.documentsWritten.remaining, 'documentsWritten') &&
    fits(m.databaseQueries.remaining, 'databaseQueries')
  );
}

/**
 * Public: a single water body for its detail view (D47). **Follows `mergedIntoId` to the survivor**
 * (D36) so a deep link to a merged duplicate lands on the canonical body. Returns a discriminated
 * result so the UI can tell apart the three cases:
 *  - `null` — no such body (or a merge chain into a deleted survivor);
 *  - `{ available: false }` — it exists but is unlisted (removed/rejected), so a friendly
 *    "not available" state shows instead of a blank (vs. the `null` not-found);
 *  - `{ available: true, body }` — a listed body to render.
 *
 * Takes a **string**, because it is the first read of the id in a `/water/$id` link: a mistyped one
 * is `null` like any other lake that isn't there, where `v.id` would refuse the call and crash the
 * page. Reads keyed on the same link wait for this one's answer.
 */
export const get = query({
  args: { waterBodyId: v.string() },
  handler: async (ctx, args) => {
    const waterBodyId = ctx.db.normalizeId('waterBodies', args.waterBodyId);
    if (waterBodyId === null) return null;
    let body = await ctx.db.get(waterBodyId);
    // Resolve the merge chain to the survivor; bounded hops guard a pathological cycle (D36).
    for (let hops = 0; body?.mergedIntoId !== undefined && hops < 8; hops++) {
      body = await ctx.db.get(body.mergedIntoId);
    }
    if (!body) return null;
    // Unlisted (rejected / merged-and-unresolvable) is the only "unavailable" now: a removed or
    // dormant body is returned whole, and the clients read `standingOf(body)` to say why it is not
    // on the active map and offer the way back (A07b). Hiding the row was how a skater got
    // "unavailable" with no reason and no recourse.
    if (!isListed(body)) return { available: false as const };
    return { available: true as const, body };
  },
});

/**
 * **A lake's own IANA zone (A10-10, D478)**, for the report sheet alone: what a photo's zone-less
 * capture time is read in to place it along the skater's track. Its own query, not a field on
 * `get`: it reads the weather archive, and every lake page holds `get` — a weather write for the
 * cell (the daily refresh patches its rows) would otherwise re-run that hot query for everyone
 * looking at the lake. Only the sheets subscribe here. Follows a merge to the survivor as `get`
 * does; `null` for no such body, an unlisted one, or one whose weather nobody has read yet.
 */
export const timeZone = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    let body = await ctx.db.get(waterBodyId);
    for (let hops = 0; body?.mergedIntoId !== undefined && hops < 8; hops++) {
      body = await ctx.db.get(body.mergedIntoId);
    }
    if (!body || !isListed(body)) return null;
    return lakeTimeZone(ctx, body);
  },
});

/** One lake's towns and counties: its survivor's after a merge, none for an unlisted lake. */
async function placeOfListed(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<LakePlaceNames> {
  let body = await ctx.db.get(waterBodyId);
  for (let hops = 0; body?.mergedIntoId !== undefined && hops < 8; hops++) {
    body = await ctx.db.get(body.mergedIntoId);
  }
  return body && isListed(body) ? placeNamesFor(ctx, body._id) : { towns: [], counties: [] };
}

/**
 * **The towns and counties a lake is in**, so the report sheet can say which of two lakes of one name
 * was picked (`lakePlace`, D573). Its own query and not a field on `get`, as `timeZone` is: only the
 * sheet asks. Follows a merge to the survivor; empty for an unlisted lake, or one whose places aren't
 * on file.
 */
export const placeOf = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: (ctx, { waterBodyId }): Promise<LakePlaceNames> => placeOfListed(ctx, waterBodyId),
});

/**
 * `placeOf`'s towns alone: what the sheet asked before D573. Kept for a tab still open on that
 * build, which would lose its sheet to a query that isn't there; nothing in the repo calls it.
 */
export const townsOf = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<string[]> =>
    (await placeOfListed(ctx, waterBodyId)).towns,
});

/**
 * Moderator: set a body's `curatedBoost` (D49), recompute `displayScore` + `minVisibleZoom`, re-insert
 * its cell rows so the new zoom prominence takes effect, and write a `moderationActions` row.
 * (D37, refined 2026-07-23: curation is a moderator content lever, not admin-only.)
 */
export const setCuratedBoost = mutation({
  args: { waterBodyId: v.id('waterBodies'), curatedBoost: v.number() },
  handler: async (ctx, { waterBodyId, curatedBoost }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setCuratedBoostImpl(ctx, actor, { waterBodyId, curatedBoost });
  },
});

/**
 * `setCuratedBoost`'s body, shared with its undo (D226). The undo may put back *no* boost
 * (`undefined`), which the mutation's argument can't say; `reason` is an undo's own.
 */
export async function setCuratedBoostImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    curatedBoost,
    reason,
  }: { waterBodyId: Id<'waterBodies'>; curatedBoost: number | undefined; reason?: string },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    // Through `transitionStanding` (A07b): richness is read for the same reason `setPublicAccess`
    // reads it — one body under a moderator's hand — and the cell rows are restamped with the new
    // `minVisibleZoom`, which is part of `by_cell`'s range (A01). A **positive** boost on a body the
    // machine set dormant brings it back: a curated boost is a standing human decision (it is what
    // `retainsActive` honors), and a moderator boosting a lake the season cron shelved has plainly
    // decided it belongs on the map.
    const reactivates =
      curatedBoost !== undefined && curatedBoost > 0 && reactivatesOnEvidence(body);
    if (reactivates) {
      await activateBody(ctx, body, {
        via: 'moderator',
        actorId: actor._id,
        audit: false,
        extraPatch: { curatedBoost },
      });
    } else {
      await transitionStanding(ctx, body, { curatedBoost }, { audit: false });
    }
    const after = await ctx.db.get(waterBodyId);
    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_curated_boost',
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason:
        reason ??
        (curatedBoost === undefined
          ? 'Cleared curatedBoost'
          : composed`Set curatedBoost to ${curatedBoost}`),
      metadata: {
        curatedBoost: curatedBoost ?? null,
        minVisibleZoom: after?.minVisibleZoom,
        // The boost it replaced, and — when this boost brought a shelved body back — the dormancy
        // it cleared, so the undo can shelve it again (D226).
        prev: {
          curatedBoost: body.curatedBoost ?? null,
          ...(reactivates && body.dormant !== undefined ? { dormant: body.dormant } : {}),
        },
      },
      createdAt: Date.now(),
    });
    return waterBodyId;
  }
}

// ── A moderator's aliases and class (B01-3d) ───────────────────────────────────────────────────

/** The most aliases a moderator adds to a body, and the longest one (core's `textCaps`). */
export { MAX_MODERATOR_ALIAS_CHARS, MAX_MODERATOR_ALIASES, MAX_MODERATOR_TOWNS };

/**
 * A moderator's aliases, normalized once at the edge: each trimmed (inner whitespace collapsed), the
 * empty dropped, de-duplicated case-insensitively against the display name and each other (the first
 * spelling kept). Refused past {@link MAX_MODERATOR_ALIASES} or with one past
 * {@link MAX_MODERATOR_ALIAS_CHARS} — never cut silently.
 */
export function normalizeModeratorAliases(aliases: readonly string[], name: string): string[] {
  const seen = new Set<string>([name.trim().toLocaleLowerCase('en-US')]);
  const out: string[] = [];
  for (const raw of aliases) {
    const alias = raw.replace(/\s+/g, ' ').trim();
    if (alias === '') continue;
    if (alias.length > MAX_MODERATOR_ALIAS_CHARS) {
      throw new ConvexError(`An alias is at most ${MAX_MODERATOR_ALIAS_CHARS} characters`);
    }
    const key = alias.toLocaleLowerCase('en-US');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  if (out.length > MAX_MODERATOR_ALIASES) {
    throw new ConvexError(`A body carries at most ${MAX_MODERATOR_ALIASES} moderator aliases`);
  }
  return out;
}

/**
 * The body a moderator edits, refused when it was merged away (its survivor is the one to edit); a
 * removed body stays editable. The one gate every B01-3d write on a body shares.
 */
export async function editableBody(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodies'>> {
  const body = await ctx.db.get(waterBodyId);
  const refused = editRefusal(body);
  if (refused !== null || body === null) throw new ConvexError(refused ?? 'Water body not found');
  return body;
}

/** Why {@link editableBody} refuses this body (missing, or merged away), or `null`. */
export function editRefusal(body: Doc<'waterBodies'> | null): string | null {
  if (!body) return 'Water body not found';
  if (body.dedupStatus === 'merged') {
    return 'This body was merged into another — edit the body it was merged into';
  }
  return null;
}

/** Moderator: set a body's own aliases (B01-3d) — an empty list clears them. */
export const setAliases = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    aliases: v.array(v.string()),
    /** The list this edit was built on: refused, with the current list, if it moved. */
    expected: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { waterBodyId, aliases, expected }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setAliasesImpl(ctx, actor, {
      waterBodyId,
      aliases,
      ...(expected !== undefined ? { expected } : {}),
    });
  },
});

/** `setAliases`'s body, shared with its undo (D226): the undo is this write of the previous list. */
export async function setAliasesImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    aliases,
    reason,
    expected,
  }: {
    waterBodyId: Id<'waterBodies'>;
    aliases: readonly string[];
    expected?: readonly string[];
    reason?: string;
  },
): Promise<Id<'waterBodies'>> {
  const body = await editableBody(ctx, waterBodyId);
  assertListUnchanged(body.moderatorAliases ?? [], expected, 'this body’s aliases');
  const next = normalizeModeratorAliases(aliases, body.name);
  const prev = body.moderatorAliases ?? [];
  // The search text is rebuilt with them — skater search finds a body by a moderator's alias
  // (B01-3h), through the one builder every search reads.
  await ctx.db.patch(waterBodyId, {
    moderatorAliases: next.length > 0 ? next : undefined,
    searchText: bodySearchTextFor({ ...body, moderatorAliases: next }),
  });
  // A task's search text carries every name the body is found by.
  await syncBodyTasks(ctx, waterBodyId, {
    body: { ...body, moderatorAliases: next.length > 0 ? next : undefined },
  });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_aliases',
    targetType: 'waterbody',
    targetId: waterBodyId,
    reason:
      reason ??
      (next.length === 0
        ? 'Cleared the moderator aliases'
        : composed`Set ${next.length} alias${next.length === 1 ? '' : 'es'}`),
    metadata: { moderatorAliases: next, prev: { moderatorAliases: prev } },
    createdAt: Date.now(),
  });
  return waterBodyId;
}

/** The region rule's states as a body stores them: `regionStates`, else (no pin ever) `states`. */
export function ruleStatesOf(body: Pick<Doc<'waterBodies'>, 'regionStates' | 'states'>): string[] {
  return body.regionStates ?? body.states ?? [];
}

/**
 * **The one builder of a body's stored `states`** (B01-3g, D266): the rule's ingredient kept as
 * `regionStates`, and `states` rebuilt from it and the pinned towns (`effectiveStates`). Every writer
 * of either ingredient — the import, the pin's write and its undo, a merge — patches through this, in
 * its own transaction, so skater search, the library and the console all read the states at once.
 */
export function regionStatesFields(
  regionStates: readonly string[],
  pinnedTownKeys: readonly string[],
): { regionStates: string[]; states: string[] } {
  return {
    regionStates: [...regionStates],
    states: effectiveStates(regionStates, pinnedTownKeys),
  };
}

/**
 * Moderator: **hold a body in region, in the towns named** (B01-3g, D266) — the founder's
 * determination where the shoreline rule alone would put a body out (two bodies kept by hand sit
 * just under its 25 m). Stable boundary keys (`tiger/<GEOID>` of a county subdivision); an empty list
 * clears the pin. A whole-list write: `expected` is the list the edit was built on.
 */
export const setModeratorTowns = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    townKeys: v.array(v.string()),
    /** The list this edit was built on: refused, with the current list, if it moved. */
    expected: v.optional(v.array(v.string())),
    /**
     * Why. Required (nonblank) when the write removes any pin — a takeaway (D226); optional when it
     * only adds, defaulted then and marked so. Trimmed; refused past the audit-reason cap (D261).
     */
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { waterBodyId, townKeys, expected, reason }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    // The person's words, refused past the cap before anything is read. `writeAudit` holds the same
    // plain string to the same cap, so this is the early refusal, not the only one; an undo's own
    // reason never trips either — `runUndo` fits the line it composes to the cap before passing it.
    const trimmed = reason?.trim();
    if (trimmed !== undefined) checkedReason(trimmed);
    return setModeratorTownsImpl(ctx, actor, {
      waterBodyId,
      townKeys,
      ...(expected !== undefined ? { expected } : {}),
      ...(trimmed !== undefined ? { reason: trimmed } : {}),
    });
  },
});

/**
 * `setModeratorTowns`'s body, shared with its undo (D226). A key must name a county subdivision of a
 * loaded state, and — for a person's pick — a town row loaded now; an undo puts back exactly the list
 * it replaced (`restoring`), even a key whose town has since gone, which the facts then show as
 * missing rather than dropping it. The body's `states` and its facts' pinned towns are rebuilt in
 * the same transaction; the computed towns don't depend on pins and stay as they are.
 */
export async function setModeratorTownsImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    townKeys,
    expected,
    reason,
    restoring = false,
  }: {
    waterBodyId: Id<'waterBodies'>;
    townKeys: readonly string[];
    expected?: readonly string[];
    reason?: string;
    restoring?: boolean;
  },
): Promise<Id<'waterBodies'>> {
  const body = await editableBody(ctx, waterBodyId);
  const prev = body.moderatorTownKeys ?? [];
  const moved = listChangedRefusal(prev, expected, 'this body’s pinned towns');
  if (moved !== null) {
    // Who moved it, for the Names tab's toast (*Sarah changed this body's pins a moment ago*): the
    // newest pin write's actor — never the machine's, which writes no pins.
    const last = await ctx.db
      .query('moderationActions')
      .withIndex('by_target_action', (q) =>
        q
          .eq('targetType', 'waterbody')
          .eq('targetId', waterBodyId)
          .eq('action', 'set_moderator_towns'),
      )
      .order('desc')
      .first();
    const by = last?.actorId === undefined ? null : await ctx.db.get(last.actorId);
    throw new ConvexError({
      code: 'list_changed',
      message: moved,
      current: [...prev],
      ...(by !== null ? { by: by.displayName } : {}),
    });
  }
  const next = [...new Set(townKeys.map((k) => k.trim()).filter((k) => k !== ''))];
  if (next.length > MAX_MODERATOR_TOWNS) {
    throw new ConvexError(`A body is pinned in at most ${MAX_MODERATOR_TOWNS} towns`);
  }
  for (const key of next) {
    if (stateOfSubdivision(key) === null) {
      throw new ConvexError(`${key} is not a town of a loaded state`);
    }
    if (restoring || prev.includes(key)) continue;
    // A "not defined" water unit is never listed as a town (`bodyGeo.placesFrom`), so a pin on one
    // would show neither as pinned nor as missing — refused, as a person's pick.
    if (isUndefinedSubdivision(key)) {
      throw new ConvexError(`${key} is open water between towns, not a town`);
    }
    const town = await ctx.db
      .query('adminAreas')
      .withIndex('by_external_id', (q) => q.eq('externalId', key))
      .first();
    if (town === null || town.level !== 'town') {
      throw new ConvexError(`No loaded town has the key ${key}`);
    }
  }
  // The same towns again change nothing, so nothing is written — no audit row, no undo (D270).
  if (next.length === prev.length && next.every((key, i) => key === prev[i])) return waterBodyId;
  // Removing any pin takes a body out of a town (and maybe a state's filter): a takeaway, so it asks
  // why (D226) — the same refusal every reason-required write gives. Only adding is a give: the
  // reason is optional, defaulted and marked so (History leaves a defaulted line out). The rule is
  // the undo policy's, so the write and its undo give one answer.
  const said = reasonFor(
    reason,
    UNDO_POLICY.set_moderator_towns.takesAway({ from: prev, to: next }),
    next.length === 0
      ? 'Cleared the pinned towns'
      : `Pinned in ${next.length} town${next.length === 1 ? '' : 's'}`,
  );
  // The pins and the states they feed, together; the facts' pinned half in the same transaction.
  const townsPatch = {
    moderatorTownKeys: next.length > 0 ? next : undefined,
    ...regionStatesFields(ruleStatesOf(body), next),
  };
  await ctx.db.patch(waterBodyId, townsPatch);
  // The map row carries the states (B01-3x).
  await syncMapRowOfBody(ctx, { ...body, ...townsPatch });
  // The towns' names for History's line (*pinned the body in Hartford*), as they stand at the write:
  // the old facts name what came out, the new ones what went in (a key naming no loaded town, none).
  const named = (facts: Pick<Doc<'bodyGeoFacts'>, 'pinnedTowns'> | null) =>
    new Map((facts?.pinnedTowns ?? []).map((p) => [p.key, townName(p)]));
  const before = named(
    await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first(),
  );
  await refreshPinnedFacts(ctx, waterBodyId, next);
  const after = named(
    await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first(),
  );
  const townsOf = (keys: string[], names: Map<string, string>) =>
    keys.map((key) => ({ key, name: names.get(key) ?? null }));
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_moderator_towns',
    targetType: 'waterbody',
    targetId: waterBodyId,
    reason: said.reason,
    metadata: {
      moderatorTownKeys: next,
      prev: { moderatorTownKeys: prev },
      added: townsOf(
        next.filter((k) => !prev.includes(k)),
        after,
      ),
      removed: townsOf(
        prev.filter((k) => !next.includes(k)),
        before,
      ),
      ...(said.defaulted ? { reasonDefaulted: true } : {}),
    },
    createdAt: Date.now(),
  });
  return waterBodyId;
}

/**
 * The class an override set before `baseClass` was kept displaced: what the newest override's audit
 * row recorded the body had (one bounded indexed read). `undefined` with no override to clear.
 *
 * Never the first class claim: the merge ranks the catalogs' classes by its own order (and demotes an
 * unnamed bay with no parent), so the first claim is often not the class the import stored.
 */
async function classBeforeOverride(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
): Promise<Doc<'waterBodies'>['type'] | undefined> {
  if (body.moderatorClass === undefined) return undefined;
  const rows = await ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q.eq('targetType', 'waterbody').eq('targetId', body._id).eq('action', 'set_class'),
    )
    .order('desc')
    .take(MAX_CLASS_HISTORY_READ);
  const first = rows.find(
    (r) =>
      (r.metadata as { prev?: { moderatorClass?: unknown } } | undefined)?.prev?.moderatorClass ===
      null,
  );
  return (first?.metadata as { prev?: { type?: Doc<'waterBodies'>['type'] } } | undefined)?.prev
    ?.type;
}

/** `set_class` rows read back looking for the class before the override. */
const MAX_CLASS_HISTORY_READ = 20;

/** Moderator: set a body's class (B01-3d) — `null` returns it to the catalogs' ranking. */
export const setClass = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    bodyClass: v.union(literals(WATER_BODY_CLASSES), v.null()),
  },
  handler: async (ctx, { waterBodyId, bodyClass }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setClassImpl(ctx, actor, { waterBodyId, bodyClass });
  },
});

/**
 * `setClass`'s body, shared with its undo: the moderator's class is its own fact (`moderatorClass`),
 * never a catalog claim, and `type` follows it; clearing puts back the class without a moderator's
 * (`baseClass` — the import's ranking, kept on every touch; on a body no import touched, the class
 * the first override displaced, kept here). The audit row records both so the undo is this write of
 * the previous state.
 *
 * **Every class a person sets passes here** (the Body console, the Class conflicts and Orphan bays
 * decisions, an undo), so a class moved to anything but bay answers the body's open orphan-bay
 * question with this row, in this person's name (`settleOrphanOnReclass`, Co39): `reclassed` when
 * *Not a bay* asks (`orphan: 'reclassed'`), else `reclassed_elsewhere`.
 */
export async function setClassImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    bodyClass,
    catalogClass,
    reason,
    orphan = 'reclassed_elsewhere',
  }: {
    waterBodyId: Id<'waterBodies'>;
    bodyClass: Doc<'waterBodies'>['type'] | null;
    /** The class to put back on a clear, when the undo knows it (the class before the override). */
    catalogClass?: Doc<'waterBodies'>['type'];
    /** How an orphan-bay question this reclass answers is decided (Co39): *Not a bay*'s own word. */
    orphan?: 'reclassed' | 'reclassed_elsewhere';
    reason?: string;
  },
): Promise<Id<'waterBodies'>> {
  const body = await editableBody(ctx, waterBodyId);
  const prev = { moderatorClass: body.moderatorClass ?? null, type: body.type };
  // With no moderator's class, `type` is the class without one — kept, so a clear can put it back
  // even on a body no import keeps it for (a drawn one).
  const baseClass = body.baseClass ?? (body.moderatorClass === undefined ? body.type : undefined);
  const restored =
    bodyClass ?? baseClass ?? catalogClass ?? (await classBeforeOverride(ctx, body)) ?? body.type;
  await ctx.db.patch(waterBodyId, {
    type: restored,
    moderatorClass: bodyClass ?? undefined,
    ...(body.baseClass === undefined && baseClass !== undefined ? { baseClass } : {}),
  });
  // The map draws the class (B01-3x): its row follows.
  await syncMapRowOfBody(ctx, { ...body, type: restored });
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_class',
    targetType: 'waterbody',
    targetId: waterBodyId,
    reason:
      reason ??
      (bodyClass === null ? 'Cleared the class override' : composed`Set the class to ${bodyClass}`),
    metadata: { moderatorClass: bodyClass, type: restored, prev },
    createdAt: Date.now(),
  });
  if (restored !== body.type) {
    await settleOrphanOnReclass(ctx, {
      waterBodyId,
      to: restored,
      actionId,
      actorId: actor._id,
      decision: orphan,
    });
  }
  return waterBodyId;
}

/**
 * Moderator: set a body's operator-entered reference links (A06c Workstream §2.7).
 *
 * The one link in the phase that is stored rather than derived, because no algorithm turns a lake's
 * name into its association's URL. Everything else in the drawer's link list is computed at render
 * time from the row (P2/D71) and has no writer at all.
 *
 * **The scheme check is re-run here and that is not redundant with the editor's.** The client check
 * exists so an operator sees the error without a round trip; this one exists because a mutation is
 * the trust boundary and a client check is a suggestion. An `href` is an execution context, so a
 * stored `javascript:` URL would run for every visitor to the lake page.
 *
 * Passing an empty array clears the list, which is the only way to remove the last link — there is
 * deliberately no separate delete mutation for a field whose whole value is a handful of rows.
 */
export const setReferenceLinks = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    links: v.array(v.object({ label: v.string(), url: v.string() })),
    /** The list this edit was built on (B01-3d): refused, with the current list, if it moved. */
    expected: v.optional(v.array(v.object({ label: v.string(), url: v.string() }))),
  },
  handler: async (ctx, { waterBodyId, links, expected }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setReferenceLinksImpl(ctx, actor, {
      waterBodyId,
      links,
      ...(expected !== undefined ? { expected } : {}),
    });
  },
});

/** `setReferenceLinks`'s body, shared with its undo (D226); `reason` is an undo's own. */
export async function setReferenceLinksImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    links,
    expected,
    reason,
  }: {
    waterBodyId: Id<'waterBodies'>;
    links: { label: string; url: string }[];
    expected?: { label: string; url: string }[];
    reason?: string;
  },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');
    assertListUnchanged(
      (body.referenceLinks ?? []).map((l) => ({ label: l.label, url: l.url })),
      expected,
      'this body’s reference links',
    );
    if (links.length > MAX_REFERENCE_LINKS) {
      throw new ConvexError(
        `A body carries at most ${MAX_REFERENCE_LINKS} reference links — this is an association or two, not a directory.`,
      );
    }
    // Only a URL this edit introduces is held to the cap: an undo puts back links the row had, and
    // an edit around a link stored past a cap added since keeps it (B01-3h).
    const undoing = isUndoing(ctx);
    const stored = new Set((body.referenceLinks ?? []).map((l) => l.url.trim()));
    for (const link of links) {
      const error = referenceLinkError(link, {
        capUrl: !undoing && !stored.has(link.url.trim()),
      });
      if (error) throw new ConvexError(error);
    }

    const trimmed = links.map((link) => ({ label: link.label.trim(), url: link.url.trim() }));
    await ctx.db.patch(waterBodyId, { referenceLinks: trimmed });
    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_reference_links',
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason:
        reason ??
        (trimmed.length === 0
          ? 'Cleared the reference links'
          : composed`Set ${trimmed.length} reference link${trimmed.length === 1 ? '' : 's'}`),
      // **`prev` alongside the new value (A06c §6.1).** An audit row that records only what a field *became*
      // can answer "who changed this" and never "changed it from what", which is most of what someone
      // reading the timeline actually wants. Same convention as `setDepth`.
      metadata: { referenceLinks: trimmed, prev: { referenceLinks: body.referenceLinks ?? [] } },
      createdAt: Date.now(),
    });
    return waterBodyId;
  }
}

/**
 * Moderator: override whether a body offers the Copernicus satellite link (A06c Workstream 4, D70/D75).
 *
 * **The writer the schema field had been promising and did not have.** `satelliteImageryAvailable`
 * has read `satelliteImagery` since A06c-2 and the field's own comment says "an operator's correction
 * takes effect immediately with no redeploy" — but nothing wrote it, so the only way to correct a
 * body was to hand-edit the row in the Convex dashboard. A documented escape hatch with no handle is
 * worse than no escape hatch: it is a promise the surface silently fails to keep.
 *
 * **`auto` clears the field rather than storing the word**, which is the schema's own rule — never
 * persist a derivation, only the exception to it. That matters beyond tidiness: absent means "follow
 * `SATELLITE_MIN_AREA_SQM`", so a body left on `auto` tracks the threshold if we ever move it, while
 * a stored `'auto'` would be indistinguishable in the data from a deliberate one and would have to be
 * migrated by hand the day the constant changes.
 *
 * Survives re-import for free: `importCanonical` patches a named field list and does not name this
 * one, the same way `curatedBoost` and `referenceLinks` survive.
 */
export const setSatelliteImagery = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    mode: literals(SATELLITE_IMAGERY_MODES),
  },
  handler: async (ctx, { waterBodyId, mode }) => {
    const actor = await requireCapability(ctx, 'body.water');
    return setSatelliteImageryImpl(ctx, actor, { waterBodyId, mode });
  },
});

/** `setSatelliteImagery`'s body, shared with its undo (D226); `reason` is an undo's own. */
export async function setSatelliteImageryImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    mode,
    reason,
  }: {
    waterBodyId: Id<'waterBodies'>;
    mode: (typeof SATELLITE_IMAGERY_MODES)[number];
    reason?: string;
  },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    const before = satelliteImageryAvailable(body);
    // `undefined` for `auto` — a patch with an explicit `undefined` removes the field in Convex,
    // which is exactly the "store only the exception" rule above.
    await ctx.db.patch(waterBodyId, { satelliteImagery: mode === 'auto' ? undefined : mode });
    const after = satelliteImageryAvailable({ ...body, satelliteImagery: mode });

    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_satellite_imagery',
      targetType: 'waterbody',
      targetId: waterBodyId,
      // The verdict, not the mode: "off" and "auto" can mean the same thing on a small pond, and the
      // line a person reads in the timeline should say what changed for the skater.
      reason:
        reason ??
        (mode === 'auto'
          ? composed`Satellite link back to automatic (now ${after ? 'offered' : 'withheld'})`
          : composed`Satellite link forced ${mode} (was ${before ? 'offered' : 'withheld'})`),
      metadata: {
        satelliteImagery: mode,
        available: after,
        prev: { satelliteImagery: body.satelliteImagery ?? 'auto', available: before },
      },
      createdAt: Date.now(),
    });
    return waterBodyId;
  }
}

/**
 * Moderator: set a body's weather **sample points** (D56 §5) — the writer the schema field and
 * `lib/sampling.ts` have been waiting for since Phase 10 shipped them with no mutation at all.
 *
 * Weather doesn't vary below Open-Meteo's grid, so every body samples at its centroid by default and
 * only the genuinely multi-cell giants need more — Champlain is ~200 km end to end, and one sample
 * at its middle says nothing useful about the ice at either end. The suggestion grid is computed
 * client-side in the lake editor from the polygon it already has (`@skating/core`'s
 * `suggestSamplePoints`); this is the trust boundary that decides what gets stored.
 *
 * **Every point is validated to lie on the water, and that is the whole safety argument.** A point on
 * land returns a real forecast for the wrong surface — the one way this feature can silently produce
 * a wrong answer rather than no answer, which is exactly the failure mode the app spends its effort
 * avoiding. An empty array clears back to the centroid default.
 */
export const setWeatherSamplePoints = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    points: v.array(latLng),
    /** The points this edit was built on: refused, with the current points, if they moved. */
    expected: v.optional(v.array(latLng)),
  },
  handler: async (ctx, { waterBodyId, points, expected }) => {
    const actor = await requireCapability(ctx, 'body.water');
    return setWeatherSamplePointsImpl(ctx, actor, {
      waterBodyId,
      points,
      ...(expected !== undefined ? { expected } : {}),
    });
  },
});

/**
 * Why a grid of sample points is refused on this body as it stands, or `null` — one rule for the
 * write and for whether its undo is offered (B01-3d): too many points, or one off the outline (an
 * outline redrawn or re-imported since can leave a recorded grid on land).
 */
export function samplePointsRefusal(body: Doc<'waterBodies'>, points: LatLng[]): string | null {
  if (points.length > MAX_SUGGESTED_SAMPLE_POINTS) {
    return `A body can carry at most ${MAX_SUGGESTED_SAMPLE_POINTS} sample points — each one is a forecast fetch and a cache row.`;
  }
  const polygon = body.polygon as unknown as Polygon | MultiPolygon;
  const offWater = points.findIndex((point) => !pointInPolygon(point, polygon));
  if (offWater < 0) return null;
  const bad = points[offWater];
  return `Sample point ${offWater + 1} (${bad?.lat.toFixed(4)}, ${bad?.lng.toFixed(4)}) isn't on ${body.name}. A point on land returns a real forecast for the wrong surface.`;
}

/**
 * `setWeatherSamplePoints`'s body, shared with its undo (D226). The grid it replaces goes to
 * `auditSnapshots` rather than the audit row — a list of points is the row's whole budget twice over.
 */
export async function setWeatherSamplePointsImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    points,
    reason,
    expected,
  }: { waterBodyId: Id<'waterBodies'>; points: LatLng[]; expected?: LatLng[]; reason?: string },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');
    assertListUnchanged(
      (body.weatherSamplePoints ?? []).map((p) => ({ lat: p.lat, lng: p.lng })),
      expected?.map((p) => ({ lat: p.lat, lng: p.lng })),
      'this body’s weather sample points',
    );
    const refused = samplePointsRefusal(body, points);
    if (refused !== null) throw new ConvexError(refused);

    // Empty clears the field rather than storing `[]`, so `nearestSamplePoint`'s "absent ⇒ centroid"
    // default is the one code path for "this body doesn't need a grid".
    await ctx.db.patch(waterBodyId, {
      weatherSamplePoints: points.length > 0 ? points : undefined,
    });
    const prevPoints = body.weatherSamplePoints ?? [];
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_weather_sample_points',
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason:
        reason ??
        (points.length > 0
          ? composed`Set ${points.length} weather sample point${points.length === 1 ? '' : 's'}`
          : 'Cleared weather sample points (back to the centroid default)'),
      // The count of the grid it replaced; the grid itself is the snapshot (D226).
      metadata: { count: points.length, prev: { count: prevPoints.length, snapshot: true } },
      createdAt: Date.now(),
    });
    await writeSnapshot(ctx, actionId, { weatherSamplePoints: prevPoints });
    return waterBodyId;
  }
}

/**
 * Moderator: type in a body's depth — rung 1 of the D68 ladder (A06a).
 *
 * This is the path for a state-agency survey read off a chart (NH Fish & Game, VT ANR) or firsthand local
 * knowledge, and it **outranks every automated source**: the depth ETL refuses to overwrite an
 * `operator`-sourced value, so a correction here is durable across re-imports and re-runs.
 *
 * **Each measurement is three-state, and that is the whole design of this mutation** (review fix,
 * 2026-07-31). A field the moderator did not touch must arrive as `undefined` and be left *exactly* as it
 * was, rung included. The first cut took a plain `v.number()` per field and stamped `operator` on
 * everything it received — so a form that pre-filled a HydroLAKES mean and saved a max the moderator did
 * know relabeled a 90 m-DEM estimate as a survey reading: the public caption lost its `~`, and the value
 * became permanently immune to ETL correction. Provenance you can launder by accident is not provenance.
 *
 *  - **absent** — leave the measurement and its rung untouched, whatever they are.
 *  - **a number** — the moderator's own reading. Stored at rung `operator`.
 *  - **`null`** — an explicit *rejection*: the number goes, the `operator` rung **stays** as a tombstone,
 *    and `winsLadder` therefore refuses to let any import refill it. "A human looked at HydroLAKES' 14 m
 *    and says it is wrong" is a durable claim about the lake, and it has to outlive the next ETL run or
 *    it isn't worth making. Reversible via `clearDepthOverride`, which drops the tombstone and lets the
 *    import back in.
 *
 * The invariant this replaces — *never provenance without a number* — was protecting the caption, not the
 * row, and it still holds where it matters: `describeLakeDepth` renders nothing without a number, so a
 * tombstone is invisible to skaters and legible to the ladder, which is exactly the split we want.
 *
 * `sourceNote` is the **evidence** behind the claim (D68 amendment, founder call) and it is **public** —
 * it replaces the `operator` rung's own label in the skater-facing caption, because "entered by a
 * moderator" is attribution in name only. Optional rather than required: a moderator who simply knows the
 * pond has nothing to cite, and forcing the field would only produce "local knowledge" typed by rote —
 * whereas an absent note falls back to the honest "entered by a moderator", which correctly says we don't
 * know where the number came from. `null` clears it; absent leaves it alone, like the depths.
 */
export const setDepth = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    meanDepthM: v.optional(v.union(v.number(), v.null())),
    maxDepthM: v.optional(v.union(v.number(), v.null())),
    sourceNote: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { waterBodyId, meanDepthM, maxDepthM, sourceNote }) => {
    const actor = await requireCapability(ctx, 'body.water');
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    for (const [label, value] of [
      ['Mean', meanDepthM],
      ['Max', maxDepthM],
    ] as const) {
      if (value === undefined || value === null) continue;
      if (!Number.isFinite(value) || value <= 0) {
        throw new ConvexError(`${label} depth must be a positive number of meters.`);
      }
      if (value > MAX_PLAUSIBLE_DEPTH_M) {
        throw new ConvexError(
          `${label} depth of ${value} m is deeper than any lake in the region (Seneca, the deepest, is ~188 m) — if you're reading a chart in feet, divide by 3.28.`,
        );
      }
    }

    // The resulting pair, which is what the cross-field check has to run against: an untouched field
    // keeps whatever the row already held, so "mean 30 typed against an existing max of 6" is caught
    // just as a single save of both would be.
    const nextMean = meanDepthM === undefined ? body.meanDepthM : (meanDepthM ?? undefined);
    const nextMax = maxDepthM === undefined ? body.maxDepthM : (maxDepthM ?? undefined);
    // The one cross-field check worth making: a mean deeper than the max is a transposition, and it
    // would flip `isShallowDepth` (which prefers the mean) to the wrong answer on a real lake.
    if (nextMean !== undefined && nextMax !== undefined && nextMean > nextMax) {
      throw new ConvexError(
        `Mean depth (${nextMean} m) can't exceed max depth (${nextMax} m) — the two look transposed.`,
      );
    }

    const trimmedNote = sourceNote === null ? null : sourceNote?.trim();
    if (typeof trimmedNote === 'string' && trimmedNote.length > MAX_DEPTH_NOTE_LENGTH) {
      throw new ConvexError(
        `Source note is ${trimmedNote.length} characters; keep it under ${MAX_DEPTH_NOTE_LENGTH} — it renders inline on the lake, so it wants to be a citation, not a paragraph.`,
      );
    }

    const patch: Partial<Doc<'waterBodies'>> = {};
    if (meanDepthM !== undefined) {
      patch.meanDepthM = meanDepthM ?? undefined;
      patch.meanDepthSource = 'operator'; // number ⇒ the reading; null ⇒ the tombstone
    }
    if (maxDepthM !== undefined) {
      patch.maxDepthM = maxDepthM ?? undefined;
      patch.maxDepthSource = 'operator';
    }

    // A note can never outlive the claim it substantiates: once no operator *number* remains, it goes.
    // Otherwise a body would keep asserting "NH Fish & Game, 1998" beside numbers from a global model.
    const nextMeanSource = patch.meanDepthSource ?? body.meanDepthSource;
    const nextMaxSource = patch.maxDepthSource ?? body.maxDepthSource;
    const hasOperatorNumber =
      (nextMean !== undefined && nextMeanSource === 'operator') ||
      (nextMax !== undefined && nextMaxSource === 'operator');
    const nextNote = !hasOperatorNumber
      ? undefined
      : trimmedNote === undefined
        ? body.depthSourceNote
        : trimmedNote || undefined;
    if (nextNote !== body.depthSourceNote) patch.depthSourceNote = nextNote;

    if (Object.keys(patch).length === 0) return waterBodyId; // a save that touched nothing

    await writeDepth(ctx, actor, {
      body,
      patch,
      reason: describeDepthChange(meanDepthM, maxDepthM, nextNote),
      metadata: { meanDepthM: nextMean, maxDepthM: nextMax },
    });
    return waterBodyId;
  },
});

// ── A moderator's choice of depth source (B01-3d) ──────────────────────────────────────────────

/**
 * A body's depth choices for one measure: every candidate the ladder kept, or — for a body whose
 * depths loaded before candidates were kept — the stored winner alone. One rule for what the Water
 * tab offers and what `chooseDepthSource` accepts.
 */
export function depthChoicesOf(
  body: Doc<'waterBodies'>,
  measure: 'mean' | 'max',
): { source: DepthSource; valueM: number }[] {
  const kept = (body.depthCandidates ?? []).filter((c) => c.measure === measure);
  const stored =
    measure === 'mean'
      ? { source: body.meanDepthSource, valueM: body.meanDepthM }
      : { source: body.maxDepthSource, valueM: body.maxDepthM };
  const out = kept.map((c) => ({ source: c.source, valueM: c.valueM }));
  if (
    stored.source !== undefined &&
    stored.valueM !== undefined &&
    stored.source !== 'operator' &&
    !out.some((c) => c.source === stored.source)
  ) {
    out.push({ source: stored.source, valueM: stored.valueM });
  }
  return out.sort((a, b) => DEPTH_SOURCE_RANK[a.source] - DEPTH_SOURCE_RANK[b.source]);
}

/**
 * Moderator: choose which source a body's mean or max depth reads from (B01-3d, `body.water`) —
 * `source: null` hands the measure back to the ladder (the best-ranked candidate that leaves the mean
 * no deeper than the max; none, and the value stays until the next load decides). A depth is a fact
 * about the lake's basin; choosing one says nothing about ice.
 */
export const chooseDepthSource = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    measure: literals(['mean', 'max']),
    source: v.union(literals(DEPTH_SOURCES), v.null()),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.water');
    return chooseDepthSourceImpl(ctx, actor, args);
  },
});

/**
 * What choosing `source` for a measure settles on the body as it stands, or why it is refused — one
 * rule for the write and for whether its undo is offered (B01-3d): a typed (operator) depth; a source
 * with no value for the measure (a loader run can take one away); a value that would leave the mean
 * deeper than the max. A hand-back (`null`) takes the best-ranked candidate the pair allows, as the
 * ladder settles it — the best-ranked alone could be the one the ladder dropped for inverting the
 * pair, which would refuse the hand-back (and the undo of a first choice) on a body the ladder had
 * settled.
 */
export function depthChoiceOutcome(
  body: Doc<'waterBodies'>,
  measure: 'mean' | 'max',
  source: DepthSource | null,
): { pick: { source: DepthSource; valueM: number } | null } | { refusal: string } {
  const storedSource = measure === 'mean' ? body.meanDepthSource : body.maxDepthSource;
  if (storedSource === 'operator') {
    return { refusal: 'A moderator typed this depth — clear it before choosing a source' };
  }
  const choices = depthChoicesOf(body, measure);
  const other = measure === 'mean' ? body.maxDepthM : body.meanDepthM;
  // Whether a value keeps the pair valid — a mean never deeper than the max.
  const pairHolds = (valueM: number) =>
    other === undefined || (measure === 'mean' ? valueM <= other : other <= valueM);
  const pick =
    source === null
      ? (choices.find((c) => pairHolds(c.valueM)) ?? null)
      : (choices.find((c) => c.source === source) ?? null);
  if (source !== null && pick === null)
    return { refusal: 'That source has no depth for this body' };
  if (pick !== null && !pairHolds(pick.valueM)) {
    return { refusal: 'That depth would leave the mean deeper than the max' };
  }
  return { pick };
}

/**
 * `chooseDepthSource`'s body, shared with its undo (the same write of the previous choice). Refused:
 * a merged-away body; a measure an operator typed (clear it first — the operator rung outranks every
 * source); a source with no candidate for the measure; a choice that would leave the mean deeper than
 * the max.
 */
export async function chooseDepthSourceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    measure,
    source,
    reason,
  }: {
    waterBodyId: Id<'waterBodies'>;
    measure: 'mean' | 'max';
    source: DepthSource | null;
    reason?: string;
  },
): Promise<Id<'waterBodies'>> {
  const body = await editableBody(ctx, waterBodyId);
  const storedSource = measure === 'mean' ? body.meanDepthSource : body.maxDepthSource;
  const settled = depthChoiceOutcome(body, measure, source);
  if ('refusal' in settled) throw new ConvexError(settled.refusal);
  const { pick } = settled;
  const valueField = measure === 'mean' ? 'meanDepthM' : 'maxDepthM';
  const sourceField = measure === 'mean' ? 'meanDepthSource' : 'maxDepthSource';
  const prev = {
    choice: body.depthChoice?.[measure] ?? null,
    valueM: (measure === 'mean' ? body.meanDepthM : body.maxDepthM) ?? null,
    source: storedSource ?? null,
  };
  const choice = { ...(body.depthChoice ?? {}) };
  if (source === null) delete choice[measure];
  else choice[measure] = source;
  // A body whose depths loaded before candidates were kept holds its winners only on the depth
  // fields: kept as candidates before a choice replaces one, so handing back or undoing restores
  // them (Greptile on #126).
  const kept = [...(body.depthCandidates ?? [])];
  for (const m of ['mean', 'max'] as const) {
    const storedValue = m === 'mean' ? body.meanDepthM : body.maxDepthM;
    const stored = m === 'mean' ? body.meanDepthSource : body.maxDepthSource;
    if (
      stored !== undefined &&
      stored !== 'operator' &&
      storedValue !== undefined &&
      !kept.some((c) => c.measure === m && c.source === stored)
    ) {
      kept.push({ measure: m, source: stored, valueM: storedValue });
    }
  }
  const depthPatch = {
    ...(kept.length > 0 ? { depthCandidates: kept } : {}),
    ...(pick !== null ? { [valueField]: pick.valueM, [sourceField]: pick.source } : {}),
    depthChoice: choice.mean === undefined && choice.max === undefined ? undefined : choice,
  };
  await ctx.db.patch(waterBodyId, depthPatch);
  // The side list draws the max depth (B01-3x): the map row follows.
  await syncMapRowOfBody(ctx, { ...body, ...depthPatch });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'choose_depth_source',
    targetType: 'waterbody',
    targetId: waterBodyId,
    reason:
      reason ??
      (source === null
        ? composed`Handed the ${measure} depth back to the ladder`
        : composed`Chose ${source} for the ${measure} depth`),
    metadata: { measure, choice: source, valueM: pick?.valueM ?? null, prev },
    createdAt: Date.now(),
  });
  return waterBodyId;
}

/** The depth fields a `set_lake_depth` row records as `prev`, and its undo puts back. */
export type DepthFields = Pick<
  Doc<'waterBodies'>,
  'meanDepthM' | 'meanDepthSource' | 'maxDepthM' | 'maxDepthSource' | 'depthSourceNote'
>;

const DEPTH_FIELD_KEYS = [
  'meanDepthM',
  'meanDepthSource',
  'maxDepthM',
  'maxDepthSource',
  'depthSourceNote',
] as const satisfies readonly (keyof DepthFields)[];

/**
 * A body's depth fields as a plain record, an absent field as `null` — the form a `set_lake_depth`
 * row stores its `after` in (an audit row's metadata drops `undefined`), and the form the undo
 * compares the body against.
 */
export function depthStateOf(
  fields: Partial<DepthFields>,
): Record<(typeof DEPTH_FIELD_KEYS)[number], string | number | null> {
  return Object.fromEntries(DEPTH_FIELD_KEYS.map((k) => [k, fields[k] ?? null])) as Record<
    (typeof DEPTH_FIELD_KEYS)[number],
    string | number | null
  >;
}

/**
 * The one write of a body's depth fields — `setDepth`, `clearDepthOverride` and their undo (D226)
 * all land here, so each writes the same `set_lake_depth` row with the same `prev`.
 */
export async function writeDepth(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    body,
    patch,
    reason,
    metadata,
  }: {
    body: Doc<'waterBodies'>;
    patch: Partial<DepthFields>;
    reason: AuditReasonOrText;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await ctx.db.patch(body._id, patch);
  // The side list draws the max depth (B01-3x): the map row follows.
  await syncMapRowOfBody(ctx, { ...body, ...patch });
  const prev = Object.fromEntries(
    DEPTH_FIELD_KEYS.map((k) => [k, body[k]]),
  ) as Partial<DepthFields>;
  // What the body's depth reads after this write — every field, the patched over the unpatched. The
  // depth also changes with no audit row (the A06a import refills a released measurement), so the
  // undo compares the body against this to see a write the audit log can't show it.
  const after = depthStateOf({ ...prev, ...patch });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_lake_depth',
    targetType: 'waterbody',
    targetId: body._id,
    reason,
    // Before *and* after. The audit row is the only place a prior value survives a patch, so a log
    // that records just the new number can answer "who changed this" and never "changed it from what".
    metadata: { ...metadata, prev, after },
    createdAt: Date.now(),
  });
}

/**
 * Put a body's depth fields back exactly as a `set_lake_depth` row's `prev` recorded them — the undo
 * of a reading, a rejection or a release (D226), rung and citation included, through {@link writeDepth}.
 * Only while the body still reads `expected` (the undone row's `after`): a depth the import has
 * rewritten since is refused, not thrown away.
 */
export async function restoreDepthImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    fields,
    expected,
    reason,
  }: {
    waterBodyId: Id<'waterBodies'>;
    fields: Partial<DepthFields>;
    expected: Partial<DepthFields>;
    reason: string;
  },
): Promise<void> {
  const body = await ctx.db.get(waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  if (JSON.stringify(depthStateOf(body)) !== JSON.stringify(depthStateOf(expected))) {
    throw new ConvexError(
      'The depth has changed since (an import or another edit); set it again rather than undo',
    );
  }
  await writeDepth(ctx, actor, {
    body,
    // Every field named, so one the prior state lacked is cleared rather than left.
    patch: {
      meanDepthM: fields.meanDepthM,
      meanDepthSource: fields.meanDepthSource,
      maxDepthM: fields.maxDepthM,
      maxDepthSource: fields.maxDepthSource,
      depthSourceNote: fields.depthSourceNote,
    },
    reason,
    metadata: { meanDepthM: fields.meanDepthM, maxDepthM: fields.maxDepthM },
  });
}

/**
 * How many rows per reason the counter will read before giving up and saying "more".
 *
 * **A cap, stated rather than hidden.** An exact total means reading every queued row *with its
 * polygon* on every page load, which is the shape of read-cap failure this codebase keeps meeting.
 * `50+` is as useful to a moderator as `2,010` and costs a bounded read — but it is reported as
 * `capped: true` rather than as a number that quietly stops growing, because a count that silently
 * plateaus reads as progress.
 *
 * **50, not the console's 200** (B01-3p). Convex counts nothing without reading it, and a queued row
 * is a whole body: at 200 the six reasons read 1,206 bodies, one reason after another — 1.1–1.4 s on
 * dev, on the Overview's every load. At 50 they read at most 306, all six at once. A count past the
 * cap is the queue's floor, and says so ("50+"). An exact count is a stored counter kept by the
 * writers of `reviewReason` (a schema change, owed).
 */
export const REVIEW_COUNT_CAP = 50;

/**
 * How much is left, per reason — **capped, and honest about being capped**.
 *
 * It touches up to `REVIEW_COUNT_CAP` + 1 per reason (B01-3p: 50, every reason at once). Its page,
 * `/admin/water/review`, and the paged list beside it retired with B01-7b (every reason has a Corpus
 * lane); the Overview's Corpus card still reads it while the lanes' tasks are being filed.
 */
export const reviewQueueCounts = query({
  args: {},
  handler: async (ctx) => {
    await requireCapability(ctx, 'corpus.read');
    const counts: Record<string, { count: number; capped: boolean; advisory: boolean }> = {};
    // Every reason at once (B01-3p): six reads in one round, not six after another. Least prominent
    // first (the index's ascending score), so the rows read are the small ponds, not the big lakes.
    const read = await Promise.all(
      REVIEW_REASONS.map((reason) =>
        ctx.db
          .query('waterBodies')
          .withIndex('by_review_reason', (q) => q.eq('reviewReason', reason))
          .take(REVIEW_COUNT_CAP + 1),
      ),
    );
    for (const [k, reason] of REVIEW_REASONS.entries()) {
      const rows = read[k] ?? [];
      counts[reason] = {
        count: Math.min(rows.length, REVIEW_COUNT_CAP),
        capped: rows.length > REVIEW_COUNT_CAP,
        // Separated at the source rather than in the UI: "what is broken" and "what could be better"
        // are different questions, and one number answering both is what made 2,010 unopenable.
        advisory: isAdvisoryReviewReason(reason),
      };
    }
    return counts;
  },
});

/**
 * Moderator: choose which publisher's name a body displays (A07a).
 *
 * ## Why this needs a mutation rather than a text field
 *
 * `NAME_SOURCE_RANK` stores the most *authoritative* name — `gnis > nhd > 3dhp > osm` — and that rule
 * is right and costs 463 bodies their local name. Auburn, Maine's own water supply is stored as
 * `The Basin`, because that is NHD's `gnis_name`, while everyone including OSM calls it `Lake
 * Auburn`. The moderator is picking between claims the catalogs actually made, not typing a name,
 * so the argument is **which claim wins**, and a free-text field would invite inventing a third.
 *
 * ## The pick has to survive the next campaign
 *
 * `importCanonical` rewrites `name` on every touch. Left alone, the authority ranking would re-impose
 * `The Basin` on the next run — silently, every run, for ever. The choice is therefore stored as a
 * `nameClaims` entry with `source: 'user'`, which `nameFields` merges *ahead* of the incoming
 * catalog claims. **The override is the evidence**: no second column, nothing to keep in step.
 * Same shape as `curatedBoost` and the depth override, and `NAME_SOURCE_RANK` already ranks `user`
 * first for exactly this day.
 *
 * ## Choosing a name never costs a name
 *
 * `searchText` is rebuilt from the winner **plus every other claim**, so the refused name stays
 * findable. What displays and what is searchable are different questions, and conflating them is the
 * outage this whole field exists to end.
 *
 * ## The one case free text is right: nobody named it at all
 *
 * 19,610 of NHD's bodies in our region carry no name from any publisher, and some of them are
 * places the community skates by a name of its own — Low Plains in Elkins, the valley season
 * opener in a group leader's journal, is an unnamed 8 ha NHD row (founder call, 2026-09-21). The
 * objection to free text is that it invents a *third* name beside two attributed ones; on a row
 * with **zero** catalog claims there is no first, and the moderator's word is the only attribution
 * there will be. So a body with no catalog claim accepts a typed name, stored as the same `user`
 * claim a pick would be — it outranks every future campaign the same way, and Clear returns the
 * row to nameless. The moment a catalog does publish a name for the row, the picker rule applies
 * again and the typed one is one of the claims to pick between. A skater-drawn body is *not* this
 * case: it has a name and no claim to restore it from, so the free-text path skips it.
 */
export const setWaterBodyName = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    /**
     * One of the body's existing claims — or, on a row with no catalog claim at all, the community's
     * name as free text (see the module note). `null` clears the override back to the ranked
     * default, which for a community-named row is nameless.
     */
    name: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { waterBodyId, name }) => {
    const actor = await requireCapability(ctx, 'body.identity');
    return setWaterBodyNameImpl(ctx, actor, { waterBodyId, name });
  },
});

/**
 * A renamed body's shape row follows its name (D359): the one write of a shape field that moves no cell
 * row, so it calls the shape writer itself rather than through `syncWaterBodyCells`. **Its holders are
 * marked** (D364): each stores its name beside its ring. The writer marks them when it moves the row's
 * name or removes the row; marked here only where it could not — a body with no row yet (before the
 * backfill), or a row already saying the new name — so a lake held by hundreds never starts two
 * fan-outs for one rename.
 */
async function renameShape(ctx: MutationCtx, body: Doc<'waterBodies'>, name: string) {
  const { did, before } = await syncWaterBodyShapeDiff(
    ctx,
    body._id,
    isListed(body) ? { ...body, name } : null,
  );
  const writerMarked = before !== null && before.name !== name && did !== 'same';
  if (name !== body.name && !writerMarked) await markHolders(ctx, body._id);
}

/**
 * `setWaterBodyName`'s body, shared with its undo (D226). Every row records `prev.overridden` — whether
 * the name it replaced was a moderator's claim — since the undo of a pick is a clear when it wasn't,
 * and a pick of the old name when it was. `reason` is an undo's own.
 */
export async function setWaterBodyNameImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    name,
    reason,
  }: { waterBodyId: Id<'waterBodies'>; name: string | null; reason?: string },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    // **Split before deduping, never after.** A stored row holds the moderator's claim *and* the
    // catalog claim it mirrors, with the same value — so deduping the combined list drops the
    // catalog one, and Clear then restores the ranked name with no alias. Same trap
    // `composeNameClaims` exists for, one layer up.
    const stored = (body.nameClaims ?? []) as NameClaim[];
    const catalog = distinctNameClaims(stored.filter((c) => c.source !== 'user'));
    const claims = composeNameClaims(
      stored.filter((c) => c.source === 'user'),
      catalog,
    );
    // Whether the name being replaced is a moderator's claim — what the undo needs (D226).
    const overridden = claims.some((c) => c.source === 'user');

    if (name === null) {
      // Back to whatever the catalogs rank first. Nothing to do if no override was ever set —
      // returning quietly rather than throwing, because a double-click on Clear is not an error.
      // A community-named row (no catalog claim) goes back to nameless, not to the typed name.
      if (!claims.some((c) => c.source === 'user')) return waterBodyId;
      const restored = catalog[0]?.value ?? '';
      await ctx.db.patch(waterBodyId, {
        name: restored,
        nameClaims: catalog.length > 0 ? catalog : undefined,
        searchText: bodySearchTextFor({
          name: restored,
          nameClaims: catalog,
          moderatorAliases: body.moderatorAliases,
        }),
      });
      // A name conflict's tab is read from the shown name against the claims: it follows at once.
      await syncBodyTasks(ctx, waterBodyId, {
        body: { ...body, name: restored, nameClaims: catalog.length > 0 ? catalog : undefined },
      });
      await renameShape(ctx, body, restored);
      await writeAudit(ctx, {
        actorId: actor._id,
        action: 'set_water_body_name',
        targetType: 'waterbody',
        targetId: waterBodyId,
        reason:
          reason ??
          (restored
            ? composed`Cleared the name override; back to "${restored}"`
            : 'Cleared the community name; back to unnamed (no catalog claim)'),
        metadata: { name: restored, prev: { name: body.name, overridden } },
        createdAt: Date.now(),
      });
      return waterBodyId;
    }

    const chosen = name.trim();
    // **Must be a claim some publisher actually made** — unless no publisher made one. The whole
    // value of this field is that every name on the row is traceable to a source; accepting free
    // text beside catalog claims would put an unattributable string in the one place that promises
    // attribution — and it is also how a typo becomes the stored name of a lake with no way to
    // tell it from a real variant. On a row with no catalog claim at all the moderator *is* the
    // source (see the module note), and the audit row names them.
    //
    // A skater-drawn body (`source: 'user'`) also has no catalog claim, but it has a name its
    // author typed and no claim row to restore it from — so it is not this path's to rename. The
    // rule is "nameless, or named only by a community claim": that keeps a typo in a community
    // name fixable while leaving a drawn body's name where the editor put it.
    const communityNamed =
      catalog.length === 0 && (!body.name || claims.some((c) => c.source === 'user'));
    if (communityNamed) {
      if (chosen.length === 0) throw new ConvexError('A name is required');
      const tooLong = isUndoing(ctx) ? null : nameTooLong(chosen, 'A lake’s name');
      if (tooLong !== null) throw new ConvexError(tooLong);
      const next = composeNameClaims([{ source: 'user', value: chosen }], catalog);
      await ctx.db.patch(waterBodyId, {
        name: chosen,
        nameClaims: next,
        searchText: bodySearchTextFor({
          name: chosen,
          nameClaims: next,
          moderatorAliases: body.moderatorAliases,
        }),
      });
      await syncBodyTasks(ctx, waterBodyId, { body: { ...body, name: chosen, nameClaims: next } });
      await renameShape(ctx, body, chosen);
      await writeAudit(ctx, {
        actorId: actor._id,
        action: 'set_water_body_name',
        targetType: 'waterbody',
        targetId: waterBodyId,
        reason:
          reason ??
          (body.name
            ? composed`Community name "${chosen}" instead of "${body.name}" (no catalog claim)`
            : composed`Community name "${chosen}" for an unnamed body (no catalog claim)`),
        metadata: { name: chosen, source: 'user', prev: { name: body.name, overridden } },
        createdAt: Date.now(),
      });
      return waterBodyId;
    }
    const match = claims.find((c) => c.value.toLowerCase() === chosen.toLowerCase());
    if (match === undefined) {
      throw new ConvexError(
        `"${chosen}" is not one of this body's recorded names (${
          claims.map((c) => `${c.value} [${c.source}]`).join(', ') || 'none'
        }). Pick a claim rather than typing a new name.`,
      );
    }

    // The moderator's claim first, then every catalog claim — including the one just chosen, under
    // its original source, so the audit trail still shows who published it.
    const next = composeNameClaims([{ source: 'user', value: match.value }], catalog);
    await ctx.db.patch(waterBodyId, {
      name: match.value,
      nameClaims: next,
      searchText: bodySearchTextFor({
        name: match.value,
        nameClaims: next,
        moderatorAliases: body.moderatorAliases,
      }),
    });
    await syncBodyTasks(ctx, waterBodyId, {
      body: { ...body, name: match.value, nameClaims: next },
    });
    await renameShape(ctx, body, match.value);
    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'set_water_body_name',
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason:
        reason ?? composed`Display "${match.value}" (${match.source}) instead of "${body.name}"`,
      metadata: { name: match.value, source: match.source, prev: { name: body.name, overridden } },
      createdAt: Date.now(),
    });
    return waterBodyId;
  }
}

/**
 * Moderator: drop an `operator` rung entirely, handing the measurement back to the import (A06a).
 *
 * The counterpart to `setDepth`'s tombstone, and the reason a rejection is safe to make: rung 1 is
 * durable *by design*, so without a release there would be no way back short of a database edit. Clears
 * the value **and** its source for the named measurements, so the next ETL run fills them normally.
 *
 * Only ever touches `operator`-sourced measurements — asking to release a HydroLAKES value is a no-op
 * rather than an error, since the thing being released is the override, not the number.
 */
export const clearDepthOverride = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    measurements: v.array(literals(['mean', 'max'] as const)),
  },
  handler: async (ctx, { waterBodyId, measurements }) => {
    const actor = await requireCapability(ctx, 'body.water');
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    const patch: Partial<Doc<'waterBodies'>> = {};
    const released: string[] = [];
    if (measurements.includes('mean') && body.meanDepthSource === 'operator') {
      patch.meanDepthM = undefined;
      patch.meanDepthSource = undefined;
      released.push('mean');
    }
    if (measurements.includes('max') && body.maxDepthSource === 'operator') {
      patch.maxDepthM = undefined;
      patch.maxDepthSource = undefined;
      released.push('max');
    }
    if (released.length === 0) return waterBodyId;
    // Nothing operator-sourced is left to cite, so the citation goes with it.
    patch.depthSourceNote = undefined;

    await writeDepth(ctx, actor, {
      body,
      patch,
      reason: composed`Released the operator override on ${released.join(' and ')} depth — the import may refill it`,
      metadata: { released },
    });
    return waterBodyId;
  },
});

/** A citation, not a paragraph — it renders inline under the depth on the lake drawer. */
const MAX_DEPTH_NOTE_LENGTH = 160;

function describeDepthChange(
  meanDepthM: number | null | undefined,
  maxDepthM: number | null | undefined,
  sourceNote?: string,
): string {
  const parts: string[] = [];
  const describe = (label: string, value: number | null | undefined) => {
    if (value === undefined) return; // untouched — saying nothing about it is the honest log line
    parts.push(value === null ? `rejected the ${label} depth` : `${label} ${value} m`);
  };
  describe('mean', meanDepthM);
  describe('max', maxDepthM);
  if (parts.length === 0) return 'Cleared depth';
  // The note goes in the audit reason as well as on the row: the moderation log is where you look to ask
  // "who claimed this and on what basis", and a reason that omits the basis makes you go and diff the row.
  return `Set depth: ${parts.join(', ')}${sourceNote ? ` (${sourceNote})` : ''}`;
}

/**
 * Idempotently stamp depths from the A06a ETL, honoring the D68 ladder (internal, never client-callable).
 *
 * Two rules the loader enforces rather than trusting its input for:
 *  - **an `operator` value is never overwritten.** A moderator typed a survey in; a re-run of a global
 *    modeled join must not quietly undo that. This is the durability half of D68's top rung.
 *  - **a worse rung never displaces a better one**, per measurement. So the pipeline can be re-run with
 *    sources in any order, or with one source added later, and converges on the same answer — the same
 *    property `importCanonical` has and for the same reason (these runs get interrupted and resumed).
 */
export const importDepths = internalMutation({
  args: {
    depths: v.array(
      v.object({
        source: literals(WATER_BODY_SOURCES),
        externalId: v.string(),
        meanDepthM: v.optional(v.number()),
        meanDepthSource: v.optional(literals(DEPTH_SOURCES)),
        maxDepthM: v.optional(v.number()),
        maxDepthSource: v.optional(literals(DEPTH_SOURCES)),
      }),
    ),
  },
  handler: async (ctx, { depths }) => {
    let updated = 0;
    let unmatched = 0;
    let skipped = 0;
    let operatorHeld = 0;
    let inverted = 0;
    const rejects: { key: string; reason: string }[] = [];
    const ladder: LadderMoves = {};
    for (const item of depths) {
      const body = await ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) =>
          q.eq('source', item.source).eq('externalId', item.externalId),
        )
        .unique();
      if (!body) {
        unmatched++;
        continue;
      }
      const outcome = await applyDepthLadder(ctx, body, item);
      noteLadderMove(ladder, outcome.from, outcome.to);
      if (outcome.changed) updated++;
      else skipped++;
      if (outcome.operatorHeld) {
        operatorHeld++;
        rejects.push({
          key: item.externalId,
          reason: `a moderator owns this depth on "${body.name}" — released via the lake editor`,
        });
      }
      for (const bad of outcome.rejectedValues) {
        rejects.push({ key: item.externalId, reason: `implausible depth (${bad} m), not stored` });
      }
      for (const clash of outcome.inversions) {
        inverted++;
        rejects.push({ key: item.externalId, reason: `contradictory pair on ${clash}` });
      }
    }
    return {
      updated,
      unmatched,
      skipped,
      operatorHeld,
      inverted,
      rejects,
      ladder: settledLadder(ladder),
    };
  },
});

/**
 * Count one body's move on the depth ladder (fork 3 (b)): off its old rung (−1) and onto its new one
 * (+1), nothing when its stored source didn't change. Summed over a batch, a body moved twice in it
 * nets out to its first rung and its last.
 */
export function noteLadderMove(
  ladder: LadderMoves,
  from: DepthSource | null,
  to: DepthSource | null,
): void {
  if (from === to) return;
  if (from !== null) ladder[from] = (ladder[from] ?? 0) - 1;
  if (to !== null) ladder[to] = (ladder[to] ?? 0) + 1;
}

/** A batch's moves as the two depth writes return them: a rung that netted to nothing left out. */
export function settledLadder(ladder: LadderMoves): LadderMoves {
  const out: LadderMoves = {};
  for (const source of DEPTH_SOURCES) {
    const n = ladder[source];
    if (n !== undefined && n !== 0) out[source] = n;
  }
  return out;
}

/** An offered depth pair with its provenance, as either depth entry point hands it to the ladder. */
interface OfferedDepths {
  meanDepthM?: number;
  meanDepthSource?: DepthSource;
  maxDepthM?: number;
  maxDepthSource?: DepthSource;
}

/** What the ladder did with one body's offer — enough for the loader to itemize its run. */
interface LadderOutcome {
  changed: boolean;
  /**
   * The body's stored depth source before and after (core's `storedDepthSource`: its max depth's,
   * else its mean's) — what the run's *This run* column counts as a move off one rung and onto
   * another (fork 3 (b)). Read only; nothing written depends on it.
   */
  from: DepthSource | null;
  to: DepthSource | null;
  /** A measurement an operator owns (a reading *or* a rejection) refused this offer. */
  operatorHeld: boolean;
  /** An offered number that wasn't a plausible depth, per measurement, with the value that failed. */
  rejectedValues: string[];
  /** A mean-over-max contradiction the ladder resolved, described for the run log. */
  inversions: string[];
}

/**
 * Apply the D68 ladder to one body. **The single place the ladder is enforced** — both depth entry
 * points (`by_external_id` and the spatial match) go through here, so "an operator value is never
 * overwritten" is one rule in one function rather than a convention two mutations each have to remember.
 *
 * It is also where an offered *number* is sanity-checked, for the same reason (review fix, 2026-07-31).
 * The transform drops non-positive values and the `-9999` sentinel, but the transform is not the write
 * boundary and a third-party column with a different fill value (`-999`, `9999`) is a version bump away.
 * `setDepth` has refused implausible depths since day one; the automated path had nothing, which put the
 * weaker guard on the input nobody reads before it lands.
 *
 * **And it is where the pair is kept consistent** (Greptile, PR #33). The ladder resolves each
 * measurement independently — that is D68 working as designed, since mean and max routinely come from
 * different rungs — but *independently resolved* is not the same as *jointly valid*. Two sources that
 * matched slightly different lakes, or two models that disagree, can each win their own slot and leave
 * `mean 30 m` beside `max 6 m`: impossible for one basin, displayed to skaters as fact, and worse than
 * cosmetic because `isShallowDepth` prefers the mean, so the contradicted number is the one that decides
 * the safety classification. See `resolveInversion`.
 */
async function applyDepthLadder(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  offered: OfferedDepths,
): Promise<LadderOutcome> {
  const patch: Partial<Doc<'waterBodies'>> = {};
  const rejectedValues: string[] = [];
  const inversions: string[] = [];
  let operatorHeld = false;
  // Every plausible offer is kept as a candidate (B01-3d), whatever the ladder does with it.
  const candidates = [...(body.depthCandidates ?? [])];
  const noteCandidate = (measure: 'mean' | 'max', source: DepthSource, valueM: number) => {
    const at = candidates.findIndex((c) => c.measure === measure && c.source === source);
    if (at >= 0) {
      if (candidates[at]?.valueM === valueM) return;
      candidates[at] = { measure, source, valueM };
    } else candidates.push({ measure, source, valueM });
    patch.depthCandidates = candidates;
  };

  const consider = (
    label: 'mean' | 'max',
    value: number | undefined,
    source: DepthSource | undefined,
    existing: DepthSource | undefined,
  ): { valueM: number; source: DepthSource } | undefined => {
    if (value === undefined || source === undefined) return undefined;
    const plausible = Number.isFinite(value) && value > 0 && value <= MAX_PLAUSIBLE_DEPTH_M;
    if (plausible) noteCandidate(label, source, value);
    // A moderator chose this measure's source: only that source moves it (its fresher value), and an
    // operator's rung still holds it — reported, and an implausible value refused, as on the ladder.
    const chosen = body.depthChoice?.[label];
    const admitted =
      chosen === undefined
        ? winsLadder(source, existing)
        : source === chosen && existing !== 'operator';
    if (!admitted) {
      if (existing === 'operator') operatorHeld = true;
      return undefined;
    }
    if (!plausible) {
      rejectedValues.push(`${label} ${value}`);
      return undefined;
    }
    return { valueM: value, source };
  };

  const mean = consider('mean', offered.meanDepthM, offered.meanDepthSource, body.meanDepthSource);
  if (mean) {
    patch.meanDepthM = mean.valueM;
    patch.meanDepthSource = mean.source;
  }
  const max = consider('max', offered.maxDepthM, offered.maxDepthSource, body.maxDepthSource);
  if (max) {
    patch.maxDepthM = max.valueM;
    patch.maxDepthSource = max.source;
  }

  // The pair this write would leave behind, incumbents included — an inversion is just as reachable by
  // one measurement landing beside an older one as by a record carrying both.
  const drop = resolveInversion(
    { applied: mean, storedM: body.meanDepthM, storedSource: body.meanDepthSource },
    { applied: max, storedM: body.maxDepthM, storedSource: body.maxDepthSource },
    body.name,
    inversions,
  );
  // Dropping is the same write whether the loser arrived in this offer or was already stored: clear the
  // value *and* its rung. For an incumbent that is a retraction rather than a refusal — deliberate,
  // since leaving it keeps an impossible pair on display and in the classifier, and clearing the rung
  // lets a later run refill it once the sources agree. `winsLadder` guarantees it is never an operator's.
  if (drop === 'mean') {
    patch.meanDepthM = undefined;
    patch.meanDepthSource = undefined;
  } else if (drop === 'max') {
    patch.maxDepthM = undefined;
    patch.maxDepthSource = undefined;
  }

  // A new candidate alone is stored, but is not a changed depth: the run's counts and the library
  // refresh follow the depth itself, as before candidates were kept (B01-3d).
  const depthChanged = Object.keys(patch).some((k) => k !== 'depthCandidates');
  const from = storedDepthSource(body);
  if (Object.keys(patch).length === 0) {
    return { changed: false, from, to: from, operatorHeld, rejectedValues, inversions };
  }
  await ctx.db.patch(body._id, patch);
  if (depthChanged) await queueLibraryRefresh(ctx, [body._id]);
  // The side list draws the max depth (B01-3x): the map row follows.
  if (depthChanged) await syncMapRowOfBody(ctx, { ...body, ...patch });
  // The pair as written: a key in the patch set to `undefined` is a cleared measure.
  const to = storedDepthSource({ ...body, ...patch });
  return { changed: depthChanged, from, to, operatorHeld, rejectedValues, inversions };
}

/** One measurement as the pair check sees it: what would be written, or what is already there. */
interface PairSide {
  applied?: { valueM: number; source: DepthSource };
  storedM?: number;
  storedSource?: DepthSource;
}

/**
 * Decide which half of a contradictory depth pair to drop, or `null` when the pair is fine.
 *
 * A mean can never exceed a max **in one basin**, so an inverted pair is not a rounding disagreement —
 * it is proof that one of the two numbers describes something else: a different lake the geometric join
 * landed on, or a model whose shoreline differs enough to change the answer. One of them is wrong and we
 * cannot tell which from the numbers alone, so the ladder decides it the way it decides everything else.
 *
 * **The better-ranked measurement wins**, because that is what the ladder means: a measured LAGOS-US max
 * beats a modeled HydroLAKES mean that contradicts it, in either direction of arrival. When the loser is
 * an incumbent it is *retracted* — deliberately, since leaving it would keep the impossible pair on
 * display and feeding the classifier, and clearing its rung lets a later run refill it once the sources
 * agree. An `operator` value can never be the loser: `winsLadder` has already refused any offer that
 * would contradict one.
 *
 * **On a tie the mean goes**, which is the conservative half of the choice rather than an arbitrary one.
 * The mean *wins* the shallow classification when present (`isShallowDepth`), so dropping it routes the
 * body through the generous `SHALLOW_MAX_DEPTH_M` fallback instead — the direction that keeps a shallow
 * lake classified shallow when we are least sure (D69's asymmetry: a false positive makes a warning
 * linger, a false negative loses the signal outright).
 */
function resolveInversion(
  meanSide: PairSide,
  maxSide: PairSide,
  bodyName: string,
  inversions: string[],
): 'mean' | 'max' | null {
  const resolve = (side: PairSide) =>
    side.applied ??
    (side.storedM !== undefined ? { valueM: side.storedM, source: side.storedSource } : undefined);
  const nextMean = resolve(meanSide);
  const nextMax = resolve(maxSide);
  if (!nextMean || !nextMax || nextMean.valueM <= nextMax.valueM) return null;

  // A measurement carrying no source at all ranks worst — it has nothing to argue with.
  const rank = (source?: DepthSource) =>
    source === undefined ? Number.MAX_SAFE_INTEGER : DEPTH_SOURCE_RANK[source];
  const dropped = rank(nextMean.source) < rank(nextMax.source) ? 'max' : 'mean';
  inversions.push(
    `"${bodyName}": mean ${nextMean.valueM} m (${nextMean.source ?? 'no source'}) exceeds max ` +
      `${nextMax.valueM} m (${nextMax.source ?? 'no source'}) — dropped the ${dropped}`,
  );
  return dropped;
}

/**
 * Whether an incoming source may replace the one already stored. A better *or equal* rank wins, so
 * re-running the same source with a corrected value updates rather than silently no-ops — which is the
 * behavior you want when a source republishes, and the reason this isn't a strict `<`.
 *
 * An `operator` rung blocks every import **whether or not it carries a number**: a measurement cleared
 * through `setDepth` keeps its rung as a tombstone, which is how "a human read HydroLAKES' 14 m and says
 * it's wrong" survives the next run. `clearDepthOverride` is the way back.
 */
function winsLadder(incoming: DepthSource, existing?: DepthSource): boolean {
  if (existing === undefined) return true;
  if (existing === 'operator') return incoming === 'operator';
  return DEPTH_SOURCE_RANK[incoming] <= DEPTH_SOURCE_RANK[existing];
}

/**
 * How far apart two areas may be and still be believed to describe the same lake. HydroLAKES, LAGOS-US
 * and OSM each draw a shoreline from a different water mask at a different date, so exact agreement is
 * not on offer — but an order-of-magnitude disagreement means the point landed on the wrong body, which
 * is the one failure mode of a spatial join that produces a *wrong* answer instead of no answer. 4× is
 * deliberately loose: a false reject costs one lake its depth, a false accept stamps a 40 m lake's
 * depth onto the pond next door and quietly tells the decay model that pond is deep.
 */
const DEPTH_MATCH_AREA_RATIO = 4;

/**
 * How far outside our shoreline a *survey's* representative point may fall and still be that lake.
 *
 * Zero for a single depth reading (`matchAndImportDepths`), and deliberately not zero here. The two
 * differ in what is being placed. A reading is a point and could genuinely belong to the pond across
 * the road, so it must land inside. A survey's representative point is its **deepest** measurement —
 * the furthest point in the lake from any shore — so a point that lands 9 m outside our polygon is
 * never the pond next door; it is two agencies drawing the same shoreline from different imagery on
 * different dates.
 *
 * Measured, not guessed: of 54 lakes the zero buffer rejected, 7 sit 0–9 m outside a polygon carrying
 * the same lake's name (Burncoat Park Pond at 0 m, Wat-Tuh Lake at 1 m, Middle Pond at 2 m). The next
 * band out begins at 126 m and is where wrong answers start — Goodwin Pond, 7 acres, reaching
 * Mooselookmeguntic Lake at 16,213. 25 m clears the first group with an order of magnitude to spare
 * and cannot reach the second.
 *
 * **This is only safe because the area gate above actually runs.** It did not, for the whole of the
 * first bathymetry build: the caller never sent `areaSqM`, so every ratio test was skipped and a
 * buffer would have had nothing behind it. Do not widen this without checking that gate is live.
 */
const BATHYMETRY_APPROACH_M = 25;

/**
 * The catalog-identity fields an import can assert, from the row it is importing.
 *
 * Only ever what the *importer* knows: an OSM import knows the lake's OSM id and that it drew OSM's
 * polygon, and knows nothing about NHD. `nhdId` is written by reconciliation, never by import —
 * keeping it out of here is what stops a re-import erasing it.
 */
/**
 * The identity fields an incoming record carries, **taken from the payload rather than derived**
 * (A07a / D93).
 *
 * This used to infer `osmId` from `source === 'osm' && externalId`, which is `externalId` doing the
 * identity job all over again — the exact conflation D93 exists to undo. A merged record knows all
 * three of its catalog ids because the merge worked them out; the import's job is to write them
 * down, not to guess one of them back from where the row happened to arrive.
 *
 * **On insert every field is written; on patch, only the ones the record actually asserts** — see
 * `assertedCatalogIds`. The asymmetry is deliberate and it is a safety property, not tidiness.
 *
 * ⚠ **`geometrySource` falls back to `source`, never to nothing.** The schema says absent means "the
 * same as `source`", so leaving it undefined is technically correct and practically a trap: a later
 * reader has to know that rule to interpret the column, and D92's whole point is that the two can
 * diverge. Write it down.
 */
/**
 * Derive `osmId` / `nhdId` / `geometrySource` from `source` + `externalId` — **for the backfill of
 * legacy rows only.**
 *
 * This is the rule `catalogIds` used to apply to every import, and it is exactly the conflation
 * D93 exists to undo — so it is deliberately *not* shared with the import path any more. It survives
 * because a row written before the identity fields existed genuinely has nowhere else to get them
 * from: `source: 'osm'` plus an `externalId` that is an OSM id is real evidence, just weaker than an
 * assertion from the merge.
 *
 * ⚠ **Do not call this from `importCanonical`.** An incoming record states its own identity; guessing
 * one back from where the row happened to arrive is how `externalId` ended up doing three jobs.
 */
function deriveCatalogIds(item: { source: string; externalId?: string }): {
  osmId?: string;
  nhdId?: string;
  geometrySource?: 'osm' | 'nhd' | '3dhp' | 'user';
} {
  if (item.source === 'osm' && item.externalId) {
    return { osmId: item.externalId, geometrySource: 'osm' };
  }
  if (item.source === 'nhd' && item.externalId) {
    return { nhdId: item.externalId, geometrySource: 'nhd' };
  }
  return {};
}

interface IncomingIds {
  source: string;
  externalId?: string;
  osmId?: string;
  nhdId?: string;
  threeDhpId?: string;
  gnisId?: string;
  geometrySource?: (typeof GEOMETRY_SOURCES)[number];
}

function catalogIds(item: IncomingIds) {
  return {
    osmId: item.osmId,
    nhdId: item.nhdId,
    threeDhpId: item.threeDhpId,
    gnisId: item.gnisId,
    geometrySource:
      item.geometrySource ?? (item.source as (typeof GEOMETRY_SOURCES)[number] | undefined),
  };
}

/**
 * The same ids, **with the absent ones omitted rather than set to `undefined`** — the update path.
 *
 * ## Why a re-import may not clear an id it does not mention
 *
 * The obvious rule is "the incoming record is authoritative, write all of it", and it is wrong here
 * in a way that is expensive exactly once. The merge resolves all three ids before emitting, so a
 * *complete* record asserting no `nhdId` really does mean "this lake has no NHD counterpart" — but
 * nothing in this mutation can tell a complete record from a partial one. Load a single state's OSM
 * lane by itself, or an older export, and an overwriting rule silently wipes every reconciliation in
 * the corpus. That is 18,383 rows of geometric work, destroyed by a load that reported success.
 *
 * So: **an id present is an assertion and overwrites; an id absent is silence and changes nothing.**
 * A wrong `nhdId` is corrected by the next merge that asserts a different one, which is the case that
 * actually happens. Withdrawing an id entirely — asserting that a match was wrong and has no
 * replacement — is rare, consequential, and deliberately not something an import can do in passing;
 * it is a moderator action, and `reconcileAudit` is where it would be found.
 *
 * `geometrySource` follows the same rule for the same reason: D92's per-lake override is a decision
 * someone made, and an import that has no opinion about geometry must not erase one that does.
 */
function assertedCatalogIds(item: IncomingIds): Record<string, string> {
  const all = catalogIds(item);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * How much of a survey a body must hold to be called the lake that was surveyed.
 *
 * A half, and the half is doing real work in both directions. **Not higher**, because our shoreline
 * and the agency's disagree at the edges — near-shore soundings routinely fall outside our polygon,
 * and an OSM outline that under-draws a lake would fail a 0.8 test while being the right lake.
 * **Not lower**, because a bay holds a few percent of its lake's survey and must lose to the lake;
 * anything under a half means most of what was measured is somewhere else.
 *
 * It is a *fraction*, never a count, which is what makes it work on Maine's sparse surveys: a lake
 * with nine soundings and a lake with ninety thousand are judged the same way.
 */
const MIN_SURVEY_CONTAINMENT = 0.5;

/**
 * Spatially match a batch of source lakes to our bodies and stamp their depths (internal; the A06a ETL's
 * load stage). The global sources are keyed to their **own** lake ids — `Hylak_id`, `lagoslakeid` — so
 * there is no join key to our OSM corpus and the join has to be geometric.
 *
 * The match runs **here rather than in the ETL** because the spatial index lives here: resolving ~8k
 * source lakes against the cell index costs ~8k small indexed lookups, where doing it locally would
 * mean exporting all 116,070 bodies with their polygons first. It reuses `listedBodiesNearCoord` — the
 * degenerate one-box viewport read A01 built for coord→lake resolution — so the depth join and the "you
 * are at Lake X" hint agree by construction about which body a point is on.
 *
 * **Every rejection is counted and named**, because an ETL that silently matches 60% of its input looks
 * exactly like one that matched all of it.
 */
export const matchAndImportDepths = internalMutation({
  args: {
    lakes: v.array(
      v.object({
        // The source's own id, echoed back in the per-lake outcome so a run can be diffed/resumed.
        key: v.string(),
        point: latLng,
        areaSqM: v.optional(v.number()),
        meanDepthM: v.optional(v.number()),
        meanDepthSource: v.optional(literals(DEPTH_SOURCES)),
        maxDepthM: v.optional(v.number()),
        maxDepthSource: v.optional(literals(DEPTH_SOURCES)),
        /** HydroLAKES' own shoreline in meters — D85's cross-check. Compared, logged, never stored. */
        shorelineM: v.optional(v.number()),
        /** The source's own name, corroboration for a proximity match only. Never stored. */
        name: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { lakes }) => {
    let updated = 0;
    let unmatched = 0;
    /** Matched by proximity rather than containment — a weaker claim, so it is counted apart. */
    let matchedByProximity = 0;
    /** A body was in range but nothing corroborated it. Distinct from "nothing here". */
    let proximityUnconfirmed = 0;
    let areaRejected = 0;
    let shorelineCompared = 0;
    let shorelineDisagreed = 0;
    let skipped = 0;
    let noAreaGate = 0;
    let operatorHeld = 0;
    let inverted = 0;
    const rejects: { key: string; reason: string }[] = [];
    const ladder: LadderMoves = {};

    for (const [index, lake] of lakes.entries()) {
      const near = await listedBodiesNearCoord(ctx, lake.point, undefined, {
        share: lakes.length - index,
      });
      const partial = loaderLookupPartial(near, lakes.length);
      if (partial !== null) {
        rejects.push({ key: lake.key, reason: partial });
        continue;
      }
      const byId = near.byId;
      // Containment first, then a corroborated proximity fallback — see `matchDepthSource`, which
      // owns the rule and the reasoning. The zero-buffer rule this replaced was right about the
      // danger ("a point just off one shoreline claiming the body across the road") and wrong about
      // the cost: it lost 40% of the prominent bodies to source polygons drawn on a different date.
      // The fallback is held to a strictly tighter standard than containment, never a looser one.
      const match = matchDepthSource(
        { point: lake.point, areaSqM: lake.areaSqM, name: lake.name },
        [...byId.values()].map((b) => ({
          ref: b._id,
          polygon: b.polygon as unknown as Polygon | MultiPolygon,
          surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
          name: b.name,
        })),
        { areaRatioLimit: DEPTH_MATCH_AREA_RATIO },
      );

      if (match.matched === null) {
        // Name the body we declined. A rejection an operator can act on says *which* lake it looked
        // at and how the two areas compared; a bare ratio is a number to squint at.
        const declined = match.nearest ? byId.get(match.nearest) : undefined;
        const named = declined
          ? ` with "${declined.name}": ${Math.round(declined.surfaceAreaSqM ?? 0)} m² vs ${Math.round(lake.areaSqM ?? 0)} m²`
          : '';
        if (match.reason === 'area_mismatch') {
          areaRejected++;
          rejects.push({
            key: lake.key,
            reason: `area mismatch${named} (${match.detail ?? ''})`,
          });
        } else if (match.reason === 'proximity_unconfirmed') {
          proximityUnconfirmed++;
          rejects.push({
            key: lake.key,
            reason: `body within range but unconfirmed${named} — ${match.detail ?? ''}`,
          });
        } else {
          unmatched++;
          rejects.push({ key: lake.key, reason: 'no listed body at or near this point' });
        }
        continue;
      }

      const body = byId.get(match.matched);
      if (!body) {
        unmatched++;
        rejects.push({ key: lake.key, reason: 'matched body vanished mid-batch' });
        continue;
      }
      if (match.method === 'proximity') matchedByProximity++;
      // Same accounting as before: an area gate that could not run is counted, never silent.
      if (match.areaRatio === undefined) noAreaGate++;

      // ── D85's free cross-check: HydroLAKES' Shore_len against our own shoreline ──────────────
      //
      // **Log the comparison; store ours.** HydroLAKES' polygon is a different water mask at a
      // different date and its own resolution, so a disagreement does not say who is right. What it
      // does say is whether our number is in the right neighborhood — a 2× gap on a known lake
      // means the join or the ring handling is broken, and that is worth catching at load time
      // rather than in a screenshot.
      //
      // Only fires where both exist: HydroLAKES' 10 ha floor covers ~7% of the corpus, so a silent
      // absence here is the norm and not a finding.
      if (
        typeof body.shorelineM === 'number' &&
        body.shorelineM > 0 &&
        typeof lake.shorelineM === 'number' &&
        lake.shorelineM > 0
      ) {
        shorelineCompared++;
        const ratio = Math.max(
          body.shorelineM / lake.shorelineM,
          lake.shorelineM / body.shorelineM,
        );
        if (ratio > SHORELINE_CROSS_CHECK_RATIO) {
          shorelineDisagreed++;
          rejects.push({
            key: lake.key,
            reason:
              `shoreline cross-check on "${body.name}": ours ${Math.round(body.shorelineM / 1000)} km vs ` +
              `HydroLAKES ${Math.round(lake.shorelineM / 1000)} km (${ratio.toFixed(1)}×) — not stored, check the ring handling`,
          });
        }
      }

      const outcome = await applyDepthLadder(ctx, body, lake);
      noteLadderMove(ladder, outcome.from, outcome.to);
      if (outcome.changed) updated++;
      else skipped++;
      if (outcome.operatorHeld) {
        operatorHeld++;
        rejects.push({
          key: lake.key,
          reason: `a moderator owns this depth on "${body.name}" — released via the lake editor`,
        });
      }
      for (const bad of outcome.rejectedValues) {
        rejects.push({
          key: lake.key,
          reason: `implausible depth (${bad} m) for "${body.name}", not stored`,
        });
      }
      for (const clash of outcome.inversions) {
        inverted++;
        rejects.push({ key: lake.key, reason: `contradictory pair on ${clash}` });
      }
    }
    return {
      updated,
      unmatched,
      matchedByProximity,
      proximityUnconfirmed,
      shorelineCompared,
      shorelineDisagreed,
      areaRejected,
      skipped,
      noAreaGate,
      operatorHeld,
      inverted,
      rejects,
      ladder: settledLadder(ladder),
    };
  },
});

/**
 * Resolve a batch of source lakes to our bodies, for the A06b bathymetry ETL (internal; read-only).
 *
 * Sibling to `matchAndImportDepths` above, over the same corpus and the same candidate lookup — but
 * **not the same resolver**, and the difference is load-bearing rather than incidental.
 *
 * That function places a *reading*: one depth, one point, and the most specific body containing it is
 * the right answer, so it ranks smallest-area-first and uses a zero buffer. This one places a
 * *survey*: thousands of soundings describing a whole basin, where the most specific body containing
 * the deepest point is very often a **bay** of the lake that was actually surveyed. Ranking those the
 * same way put every acre of Moosehead Lake onto North Bay, 1.6% of the water the survey covers.
 *
 * So this ranks largest-first (`bodiesCoveringPoint`), bounds the answer by the survey's own footprint
 * rather than by an unsigned area disagreement, and returns the whole containment chain instead of a
 * winner — because a lake's isobaths belong to the lake *and* to the bays drawn inside it. Someone
 * skating the bay is skating the lake.
 *
 * What comes back also carries two things a depth stamp doesn't need:
 *
 * - **The body's `externalId`.** Contour tiles carry it per feature so the client can filter to the
 *   open lake (D81). It is the OSM id rather than the Convex `_id` on purpose: `_id` changes if a row
 *   is ever recreated, and re-tiling five states because a re-import churned ids is not a thing we
 *   should be one accident away from. `externalId` is what `importCanonical` upserts on, so it
 *   survives re-imports by construction.
 * - **The polygon.** The sounding lanes need the shoreline as a depth-0 boundary constraint (§Maine
 *   step 3), and the contour lanes need it to clip. Returning it here is what keeps the ETL from
 *   needing its own copy of the corpus.
 *
 * A **query**, not a mutation: this resolves, it doesn't write. The rung-1 depth write is a separate
 * call, so a run can inspect its own join before changing anything — which matters more than usual
 * here, because a bad join silently attributes one lake's basin to another.
 */
export const matchBathymetryLakes = internalQuery({
  args: {
    lakes: v.array(
      v.object({
        /** The source's own lake id (`au_id`, `PALIS_ID`, `MIDAS`, a VT lake name), echoed back. */
        key: v.string(),
        point: latLng,
        /**
         * A deterministic sample of the survey's own measurements — what the containment gate is
         * measured against. Optional only because the validator cannot require what an older caller
         * won't send; omitting it runs the join ungated, which the ETL counts and reports.
         */
        samplePoints: v.optional(v.array(latLng)),
        /**
         * The NHD `Permanent_Identifier` the **publisher** says this survey belongs to (A07a-3).
         *
         * Maine publishes a MIDAS → NHD crosswalk (`MaineDEP_Lakes_Data/MapServer/3`), which
         * resolves **5,611 of 5,803** MIDAS numbers and therefore 98.1% of the sounding sets. Where
         * it is present it settles a question geometry has to guess at: which of several adjacent
         * bodies the state meant. Caribou Lake arriving as Ripogenus (15.7× the area) and Fahi Pond
         * as Mud Pond (22.3×) are both this failure.
         *
         * ⚠ **Evidence, never gospel — D95's whole premise.** *"The state's lake id is evidence, not
         * gospel; where it disagrees with geography, geography wins."* So this only ever **promotes
         * a body the survey already covers**; it can never introduce one the soundings are not in,
         * and it cannot rescue a key that fails the containment gate. A crosswalk that points
         * somewhere the survey isn't is a *finding* — MIDAS 870 is filed as a 59-acre pond and holds
         * 17,922 soundings spanning 348 km — and it is reported as one rather than acted on.
         */
        nhdId: v.optional(v.string()),
      }),
    ),
    /** Omit the polygon when only the identity is wanted — a coverage count, say. */
    includePolygon: v.optional(v.boolean()),
  },
  handler: async (ctx, { lakes, includePolygon = true }) => {
    interface Resolved {
      waterBodyId: Id<'waterBodies'>;
      externalId?: string;
      source: string;
      name: string;
      surfaceAreaSqM?: number;
      states?: string[];
      polygon?: unknown;
    }
    const matches: Array<
      Resolved & {
        key: string;
        alsoCovers: Resolved[];
        /**
         * Whether the publisher's crosswalk agreed with the geometry, where one was supplied.
         *
         * Counted by the ETL rather than acted on: `disagreed` means the state's key points at a
         * body this survey is not in, which is either a broken key (MIDAS 870) or a broken polygon,
         * and both deserve a number rather than a silent resolution.
         */
        crosswalk?: 'confirmed' | 'promoted' | 'disagreed';
      }
    > = [];
    const rejects: { key: string; reason: string }[] = [];

    for (const [index, lake] of lakes.entries()) {
      const near = await listedBodiesNearCoord(ctx, lake.point, undefined, {
        share: lakes.length - index,
      });
      const partial = loaderLookupPartial(near, lakes.length);
      if (partial !== null) {
        rejects.push({ key: lake.key, reason: partial });
        continue;
      }
      const byId = near.byId;
      // **Every** body covering the point, largest first — not the nearest one. See
      // `bodiesCoveringPoint`: a survey placed by smallest-area lands on a lake's bay instead of the
      // lake, and Moosehead Lake proved it by arriving as North Bay.
      const covering = bodiesCoveringPoint(
        lake.point,
        [...byId.values()].map((b) => ({
          ref: b._id,
          polygon: b.polygon as unknown as Polygon | MultiPolygon,
          surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
        })),
        BATHYMETRY_APPROACH_M,
      );
      if (covering.length === 0) {
        rejects.push({
          key: lake.key,
          reason: `no listed body within ${BATHYMETRY_APPROACH_M} m of this point`,
        });
        continue;
      }

      // **Which of these bodies is the lake that was surveyed?** Answered by asking how much of the
      // survey each one actually holds — see `containedFraction` for why the area comparison this
      // replaces could not answer it, and cost 68 correct lakes when it tried.
      //
      // A survey that sent no sample disables the gate rather than failing it, exactly as a missing
      // `areaSqM` used to: unmeasurable is not evidence of a bad match. That path is a caller bug and
      // is counted by the ETL, not silently tolerated.
      const sample = lake.samplePoints ?? [];
      const scored = covering.map((hit) => ({
        ...hit,
        held:
          sample.length > 0 ? containedFraction(sample, byId.get(hit.ref)?.polygon as Polygon) : 1,
      }));
      // Most of the survey first; ties (including the no-sample case) fall back to the largest body,
      // which is the containment answer for a bay-vs-lake pair when we cannot measure it.
      scored.sort((a, b) => b.held - a.held || b.surfaceAreaSqM - a.surfaceAreaSqM);

      const eligible = scored.filter((h) => h.held >= MIN_SURVEY_CONTAINMENT);
      if (eligible.length === 0) {
        const best = scored[0];
        rejects.push({
          key: lake.key,
          reason:
            `no body here holds the survey: best is "${byId.get(best?.ref as Id<'waterBodies'>)?.name ?? '?'}" ` +
            `with ${((best?.held ?? 0) * 100).toFixed(0)}% of ${sample.length} sampled measurements ` +
            `(need ${MIN_SURVEY_CONTAINMENT * 100}%)`,
        });
        continue;
      }

      const resolve = (id: Id<'waterBodies'>): Resolved | undefined => {
        const body = byId.get(id);
        if (!body) return undefined;
        return {
          waterBodyId: body._id,
          externalId: body.externalId,
          source: body.source,
          name: body.name,
          surfaceAreaSqM: body.surfaceAreaSqM,
          states: body.states,
          ...(includePolygon ? { polygon: body.polygon } : {}),
        };
      };

      // ── The publisher's own id, where it agrees with the survey ────────────
      //
      // **A promotion within `eligible`, never a substitution for it.** Everything here has already
      // cleared `MIN_SURVEY_CONTAINMENT`, so the crosswalk is only ever choosing *between bodies the
      // soundings are genuinely in* — which is the case geometry cannot settle, and the case
      // Caribou/Ripogenus and Fahi/Mud both are. It cannot admit a body the survey misses, and it
      // cannot rescue a rejected key: those are D95's re-key lane, and that lane is deliberately
      // gated on the containment test failing.
      //
      // The disagreement is recorded rather than silently resolved. A crosswalk pointing outside the
      // survey means the state's key is wrong (MIDAS 870) or our polygon is, and both are findings.
      // **Three outcomes, not two, because "agreed" was two different facts wearing one word.**
      // `confirmed` is the crosswalk naming the body geometry had already chosen — corroboration,
      // and worth knowing, but it changed nothing. `promoted` is the crosswalk actually moving the
      // answer, which is the only one that is a *correction*. Reporting them together would let a
      // number that is mostly corroboration read as mostly repair.
      let crosswalkOutcome: 'confirmed' | 'promoted' | 'disagreed' | undefined;
      let eligibleOrdered = eligible;
      if (lake.nhdId !== undefined && lake.nhdId.length > 0) {
        const claimed = await ctx.db
          .query('waterBodies')
          .withIndex('by_nhd_id', (q) => q.eq('nhdId', lake.nhdId))
          .first();
        const named = claimed ? eligible.find((h) => h.ref === claimed._id) : undefined;
        if (named) {
          crosswalkOutcome = named.ref === eligible[0]?.ref ? 'confirmed' : 'promoted';
          eligibleOrdered = [named, ...eligible.filter((h) => h.ref !== named.ref)];
        } else {
          crosswalkOutcome = 'disagreed';
        }
      }

      // The body holding most of the survey — the lake, not one of its bays.
      const primaryHit = eligibleOrdered[0];
      const primary = primaryHit ? resolve(primaryHit.ref) : undefined;
      if (!primaryHit || !primary) {
        rejects.push({ key: lake.key, reason: 'body vanished between lookup and resolve' });
        continue;
      }

      // **The bays**, taken from the full chain rather than from `eligible`: a bay is by definition
      // far smaller than the lake that was surveyed, so the gate that picks the lake excludes exactly
      // the bodies we want here. What qualifies is being covered by the survey and nested inside the
      // body it resolved to — which is why this filters on the *primary's* area rather than its own.
      //
      // Same-size neighbors are included on purpose: two OSM polygons for one lake (a cross-border
      // duplicate, most often) are a real case, and both should draw rather than one of them
      // rendering flat beside the other.
      const alsoCovers = covering
        .filter((h) => h.ref !== primaryHit.ref && h.surfaceAreaSqM <= primaryHit.surfaceAreaSqM)
        .map((h) => resolve(h.ref))
        .filter((r): r is Resolved => r !== undefined);

      matches.push({
        key: lake.key,
        ...primary,
        alsoCovers,
        ...(crosswalkOutcome ? { crosswalk: crosswalkOutcome } : {}),
      });
    }

    return { matches, rejects };
  },
});

/**
 * Internal seed (run via `pnpm exec convex run`, no auth) — the Phase 02b re-seed of the community
 * favorites list. For each `{ name, boost, state? }`: find *listed* bodies whose name matches
 * (search index, then exact case-insensitive), disambiguate a repeated name by the optional `state`
 * hint else the **largest-area** body (the one people mean — Lake George NY over the MA reservoir),
 * set `curatedBoost` + recompute `displayScore`/`minVisibleZoom` + re-index. Mirrors
 * `setCuratedBoost`'s core minus the admin auth + audit row — Phase 07 lifts per-body boost editing
 * into the admin UI with proper auditing. Returns what was boosted + names that matched nothing.
 */
export const applyCuratedBoostSeed = internalMutation({
  args: {
    seed: v.array(v.object({ name: v.string(), boost: v.number(), state: v.optional(v.string()) })),
  },
  handler: async (ctx, { seed }) => {
    const applied: Array<{
      name: string;
      id: Id<'waterBodies'>;
      states: string[];
      areaSqM: number;
      minVisibleZoom: number;
    }> = [];
    const notFound: string[] = [];
    for (const { name, boost, state } of seed) {
      const candidates = (
        await ctx.db
          .query('waterBodies')
          .withSearchIndex('search_name', (s) => s.search('searchText', name))
          .take(50)
      ).filter((b) => b.name.toLowerCase() === name.toLowerCase() && isListed(b));
      // A malformed `state` hint (typo, non-code) is ignored rather than silently matching nothing,
      // so it falls back to largest-area disambiguation instead of quietly picking the wrong body.
      const stateHint = state && isKnownStateCode(state) ? state : undefined;
      const target =
        (stateHint ? candidates.find((b) => b.states?.includes(stateHint)) : undefined) ??
        candidates.sort((a, b) => (b.surfaceAreaSqM ?? 0) - (a.surfaceAreaSqM ?? 0))[0];
      if (!target) {
        notFound.push(name);
        continue;
      }
      // Through the same transition `setCuratedBoost` uses (A07b): a seeded boost on a body the
      // machine shelved brings it back — with `activatedAt`, the weather cell and the audit row —
      // rather than leaving a boosted lake at the dormant rung where the rollover never revisits it.
      const scored =
        boost > 0 && reactivatesOnEvidence(target)
          ? await activateBody(ctx, target, {
              via: 'moderator',
              audit: false,
              extraPatch: { curatedBoost: boost },
            }).then(() => ctx.db.get(target._id))
          : (await transitionStanding(ctx, target, { curatedBoost: boost }, { audit: false })).body;
      applied.push({
        name,
        id: target._id,
        states: target.states ?? [],
        areaSqM: target.surfaceAreaSqM ?? 0,
        minVisibleZoom: scored?.minVisibleZoom ?? MIN_VISIBLE_ZOOM_FLOOR,
      });
    }
    return { applied, notFound };
  },
});

/**
 * **The map's cell walk over `waterBodyCells`, one copy** (A01) — pass 1 of the map's tile read
 * ({@link mapRowsCoveringBox}) and of the old neighbor search's tiles: the rungs and cells covering
 * the box, each candidate with its `minVisibleZoom`. The walk's rules are `lib/cellScan.ts`'.
 * (Coord resolution and bay holders read the geo index instead since Ma214: `lib/geoNear.ts`.)
 */
export async function scanBodyCells(
  ctx: QueryCtx,
  box: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  opts: { zoom?: number; limit: number; maxRows?: number },
) {
  const { zoom, limit } = opts;
  return scanCells<Id<'waterBodies'>>(
    box,
    WATER_BODY_LADDER,
    {
      maxCellsPerLevel: MAX_CELLS_PER_LEVEL,
      cellBudget: CELL_SCAN_BUDGET,
      rowBudget: Math.min(opts.maxRows ?? CELL_ROW_SCAN_BUDGET, CELL_ROW_SCAN_BUDGET),
      minRowsPerCell: MIN_ROWS_PER_CELL,
      limit,
    },
    { ...(zoom !== undefined ? { zoom } : {}), label: 'waterBodyCells' },
    async (cell, probe, atZoom) => {
      const rows = await ctx.db
        .query('waterBodyCells')
        .withIndex('by_cell', (q) => {
          const atCell = q.eq('z', cell.z).eq('x', cell.x).eq('y', cell.y);
          return atZoom === undefined ? atCell : atCell.lte('minVisibleZoom', atZoom);
        })
        .take(probe);
      return rows.map((row) => ({ ref: row.waterBodyId, minVisibleZoom: row.minVisibleZoom }));
    },
  );
}

/** The bodies one map tile hands the map at most (B01-3x): the old viewport's render budget, a tile. */
export const MAP_TILE_LIMIT = DEFAULT_VIEWPORT_LIMIT;

/** One body as {@link mapRowsCoveringBox} returns it: its map row, and the body when it had none. */
export interface CoveringMapRow {
  id: Id<'waterBodies'>;
  row: MapRowFields;
  /** The body, read whole because no map row exists yet (before `bodyGeo:backfillMapRows`). */
  body: Doc<'waterBodies'> | null;
}

/**
 * **The map's viewport answer as map rows, reading no body** (B01-3x, D381) — the old whole-body
 * viewport read's cell walk at `zoom` ({@link scanBodyCells}), its ranking, box and listing test and
 * its limit, so the same bodies in the same order (`mapTiles.test.ts` holds it to that read, kept
 * as the suite's oracle in `test/oldNearRead.ts`); each read from its `waterBodyMapRows` row (under half a kilobyte) where the old pass read
 * the whole body. A body with no row yet (before the backfill) is read whole and cut by the same rule,
 * so a missing row costs bytes, never a body. A row exists only while its body is listed.
 */
export async function mapRowsCoveringBox(
  ctx: QueryCtx,
  box: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  opts: { zoom: number; limit: number },
): Promise<{ rows: CoveringMapRow[]; truncated: boolean; rowsRead: number }> {
  const scan = await scanBodyCells(ctx, box, opts);
  const hydrated = await hydrateRanked(
    rankCandidates(scan.candidates),
    opts.limit,
    async (waterBodyId): Promise<(CoveringMapRow & { listed: boolean }) | null> => {
      const row = await mapRowFor(ctx, waterBodyId);
      if (row !== null) return { id: waterBodyId, row: mapRowOfRow(row), body: null, listed: true };
      const body = await ctx.db.get(waterBodyId);
      if (body === null) return null;
      return { id: waterBodyId, row: mapRowOf(body), body, listed: isListed(body) };
    },
    (hit) => hit.listed && bboxIntersects(hit.row.bbox, box),
  );
  return {
    rows: hydrated.kept.map(({ listed: _, ...hit }) => hit),
    truncated: scan.truncated || hydrated.truncated,
    rowsRead: scan.rowsRead,
  };
}

/** Default parking/approach buffer for coord→lake resolution (Phase 02a §6.2 offline flush + map-open framing).
 *  ~300 m covers a lakeside lot / approach so opening from the car still resolves the lake (S1).
 *  Tunable — Phase 07 lifts it behind admin controls, same "don't bury constants" principle as the
 *  displayScore curve (D37). */
export const AUTOSELECT_BUFFER_M = 300;

/**
 * The widest buffer `resolveBodyForCoord` reads at: {@link AUTOSELECT_BUFFER_M}, the default. Every
 * client passes that or the admit's 50 m (`ADMIT_KNOWN_WATER_MARGIN_M`), and the box is drawn at the
 * buffer, so a wider one would let an anonymous caller choose the read's size (about 1,000 index
 * ranges at 5 km, 3,000 at 50 km, where 300 m reads about 135).
 */
export const RESOLVE_BUFFER_MAX_M = AUTOSELECT_BUFFER_M;

/**
 * The buffer `resolveBodyForCoord` reads at: the caller's, at most {@link RESOLVE_BUFFER_MAX_M};
 * `null` for a negative or non-finite one, which names no body (as it always has: no water lies
 * within a negative distance), rather than a throw a map's `useQuery` would surface as a crash.
 */
export function resolveBuffer(bufferMeters: number | undefined): number | null {
  if (bufferMeters === undefined) return AUTOSELECT_BUFFER_M;
  if (!Number.isFinite(bufferMeters) || bufferMeters < 0) return null;
  return Math.min(bufferMeters, RESOLVE_BUFFER_MAX_M);
}

/**
 * Public: resolve a GPS coord to the listed water body it's on / nearest to within a parking-approach
 * buffer. The server side of the **Phase 02a §6.2 offline flush** for a *coord-only* draft — a report captured
 * off a lake the device hadn't cached, so the client couldn't auto-select it locally (see the mobile
 * body cache). One geo-index lookup over a box the buffer's size (`resolveCoordToBody`; the buffer
 * clamped to {@link RESOLVE_BUFFER_MAX_M}, so the client can't widen the read), ranked with the shared
 * `nearestBodyForPoint` (buffered `pointInPolygon`, smaller-area tie-break). Returns the (already
 * survivor-listed) body id + name, or null when nothing is within the buffer or the lookup can't vouch
 * for its answer. Also usable online for a "you're at Lake X" hint.
 */
export const resolveBodyForCoord = query({
  args: { coord: latLng, bufferMeters: v.optional(v.number()) },
  handler: async (ctx, { coord, bufferMeters }) => {
    const buffer = resolveBuffer(bufferMeters);
    if (buffer === null) return null;
    const body = await resolveCoordToBody(ctx, coord, buffer);
    return body === null ? null : { waterBodyId: body._id, name: body.name };
  },
});

/**
 * The body `resolveBodyForCoord` names: the nearest within `bufferMeters` (inside first, then
 * nearest, then smallest) — only when the lookup vouches for it (`lib/geoNear`'s `vouchedNearest`).
 * A partial read could have missed the pond the coord is on and reached the lake beside it, so not
 * sure is no body, and the client asks the person. The box is the buffer itself: every body within
 * it has a box meeting it (core's ruler), so a wider box would only read bodies the pick can't use —
 * and in dense water, spend the budget that lets the read finish.
 */
export async function resolveCoordToBody(
  ctx: QueryCtx,
  coord: { lat: number; lng: number },
  bufferMeters: number,
): Promise<Doc<'waterBodies'> | null> {
  const near = await listedBodiesNearCoord(ctx, coord, bufferMeters);
  const { body, sure } = vouchedNearest(near, bufferMeters);
  return sure ? body : null;
}

/**
 * Half-width (degrees) of the box searched around a coord, ~1.1 km — comfortably wider than the
 * `AUTOSELECT_BUFFER_M` parking-approach buffer the caller then measures against, so the ranking
 * step never has to reject a candidate the lookup should have offered it.
 */
const NEAR_COORD_MARGIN_DEG = 0.01;

/**
 * The listed bodies worth testing a single coord against — the candidate lookup shared by
 * `resolveBodyForCoord` and the Phase 08 track resolver (D44).
 *
 * One small box, **no zoom cutoff** — a body you are standing on must be found however unprominent
 * it is. Read from the geo index since Ma214 (`lib/geoNear.ts`): every listed body whose box meets
 * the box, the box tested on each index row, so only those are read whole — where the map's cells,
 * which carry no box, read every body filed in a cell the box touched. When not `truncated`, every
 * listed body whose box meets, most prominent first (that read's answer wherever it was complete).
 * The coord's own cells are read first, so every body whose box contains it is kept
 * (`pointComplete`) unless the transaction itself is nearly spent. Bounded by what the transaction
 * has left: a caller making several lookups in one transaction passes `share` (the lookups it still
 * runs), and never throws on the read's account. **A `truncated` answer is not the nearest body
 * there is**: resolve through `lib/geoNear`'s `vouchedNearest` (or `vouches`), and take the "no
 * body" path when it is not sure. Its predecessor needed
 * a second tier scanning every `isLarge` body (Champlain's centroid is nowhere near most of its
 * shoreline); a bbox-covering index makes size a non-issue, so that scan is gone.
 */
export async function listedBodiesNearCoord(
  ctx: QueryCtx,
  coord: { lat: number; lng: number },
  /**
   * How far from `coord` a body may be and still be a candidate, in meters.
   *
   * **Pass this whenever you know it.** Convex has no projection — reading a candidate reads its
   * whole document, `polygon` included — so the box's *area* is the read bill (every body whose
   * box meets it is read whole), and the default margin is ~1,113 m because that is what coord→lake
   * resolution needs. A caller testing 250 m that accepts the default reads **20× the area it
   * needs**; one testing 30 m reads **1,377×**.
   *
   * That is not hypothetical. A06d's parking pass ran 95,294 lookups on the default and spent
   * **104.95 GB of database I/O — 1.1 MB per lot** — enough to disable the deployment, because
   * Champlain's ~300 KB polygon was re-read for every lot within a kilometer of it.
   *
   * Safe to tighten to exactly the radius you test: the lookup matches on **bbox**
   * intersection, and a polygon within *r* of a point always has a bbox within *r* of it. Omit it
   * only when you genuinely want the resolution-grade net.
   */
  marginMeters?: number,
  /** How many lookups this transaction still runs, this one included (`lib/geoNear`). */
  opts: { share?: number } = {},
): Promise<NearCoord> {
  // Longitude degrees shrink with latitude, so the two axes are converted separately — a symmetric
  // degree margin is ~40% wider in latitude than longitude at 44°N, which is harmless when it is
  // generous and a missed body when it is tight.
  const latMargin =
    marginMeters === undefined ? NEAR_COORD_MARGIN_DEG : marginMeters / METERS_PER_DEG_LAT;
  const lngMargin =
    marginMeters === undefined
      ? NEAR_COORD_MARGIN_DEG
      : marginMeters / (METERS_PER_DEG_LAT * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));

  const box = {
    minLat: coord.lat - latMargin,
    maxLat: coord.lat + latMargin,
    minLng: coord.lng - lngMargin,
    maxLng: coord.lng + lngMargin,
  };
  const near = await listedBodiesMeetingBox(ctx, box, {
    limit: DEFAULT_VIEWPORT_LIMIT,
    point: coord,
    ...opts,
  });
  if (near.truncated) {
    // Never where: the point may be where somebody is standing (D535).
    console.warn(
      `listedBodiesNearCoord stopped early with ${near.byId.size} candidates (${near.bound}${near.pointComplete ? ', the bodies under it whole' : ''}); a nearer body may have been missed (A01, Ma214).`,
    );
  }
  const reachMeters =
    METERS_PER_DEG_LAT *
    Math.min(latMargin, lngMargin * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));
  return { ...near, coord, box, reachMeters };
}

/**
 * **A loader's lookup that came back partial** (Ma214): `null` when it is complete. When the
 * lookup's share of the transaction is what ran out and the batch is more than one lake, it throws —
 * a smaller batch reads on, so the operator lowers it, as before (worded as the read limit the
 * bathymetry join already halves its batch on). Otherwise — one lake, or a column or limit no fresh
 * transaction reads past — the reason a reject records: never "no listed body here", which would
 * claim water is absent that the read never reached.
 */
export function loaderLookupPartial(near: NearCoord, batch: number): string | null {
  if (!near.truncated) return null;
  if (near.bound === 'transaction' && batch > 1) {
    throw new Error(
      `listedBodiesNearCoord: a batch of ${batch} lookups read too much data for one transaction near ${near.coord.lat},${near.coord.lng}; lower the batch (Ma214)`,
    );
  }
  return 'lookup partial: more listed bodies near this point than one lookup reads';
}

/**
 * Public: full-text search listed water bodies by name for the map's search box. Uses the
 * `search_name` search index (typo-tolerant, prefix match on the last term) and refines out
 * unlisted bodies (removed / rejected / merged) in JS — `listed` is a *derived* predicate, not a
 * stored field, so it can't be a search `filterField` (same reason the cell walk refines in JS).
 * Overfetches (`max * 4`) so the post-refine count stays stable. That page is in the index's order,
 * which knows nothing of standing, so a common name's dormant namesakes can fill it: the active lakes
 * are read apart, from the library's light rows (`activeBodiesNamed`); `searchByNameImpl` states what
 * one search reads at most. Returns the light fields a result row needs; selecting a
 * result navigates to `/water/:id`, which handles the map fly-to + detail.
 * A <2-char query returns nothing (skip a pointless index scan).
 */
export const searchByName = query({
  args: {
    query: v.string(),
    limit: v.optional(v.number()),
    /**
     * Drop the sub-area half of the merge (A02). Default `false` — a skater's box wants both, since
     * they don't know or care which table their bay lives in.
     *
     * It exists for callers whose destination is a *body*: `/admin/water`'s "open a lake" box routes
     * into the per-lake editor, and a bay has no editor of its own. Without this it would filter the
     * bay rows out client-side — **after** they had already claimed their reserved slots — so
     * searching a lake with named bays would silently return fewer lakes than it was asked for.
     */
    bodiesOnly: v.optional(v.boolean()),
    /**
     * Say the towns and counties each hit is in (`SearchHit.towns`, `SearchHit.counties`), which is
     * what tells two lakes of one name apart (D573): it reads one more document a hit.
     */
    towns: v.optional(v.boolean()),
  },
  handler: (ctx, args) => searchByNameImpl(ctx, args),
});

/**
 * As much of what's typed as a search reads: longer than any lake with its town and state. The query
 * is public, and ranking tries every split of the words, so a pasted page would hold the server.
 */
const MAX_SEARCH_CHARS = 120;
/** Merged-away hits one search resolves to their survivors at most — a read of the survivor each. */
const SURVIVOR_READS = 8;
/**
 * Active library rows one search ranks — about 1 KB each, no outline. On dev's corpus (2026-12-25)
 * every active lake going by a common name was in the first 27 (*Long Pond*, 24 of them).
 */
const ACTIVE_NAME_ROWS = 64;
/**
 * Rows each read of the places takes when the town can be asked for on its own (`placeAsks`): one for
 * all the words, and at most two for the parts that may be the town. More lakes than nearly any town has.
 */
const PLACE_PART_ROWS = 32;
/** Hops one merged-away hit follows to its survivor — the chain bound `getById` reads by. */
const MERGE_HOPS = 8;

/** `names` trimmed, blanks and the shown `name` dropped, each once — case and space aside. */
function otherNames(name: string, names: readonly string[]): string[] {
  const seen = new Set([name.trim().toLowerCase()]);
  const out: string[] = [];
  for (const raw of names) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (value === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/**
 * `searchByName`'s body. A body is found by its name, its catalogs' names and a moderator's aliases —
 * `searchText`, built by `bodySearchTextFor`, the one rule every search reads (B01-3h). A hit says
 * which of its other names matched (`matchedAlias`) when its shown name doesn't; how a result shows
 * that is the clients' call. A hit on a body merged away stands for its survivor (once, if listed);
 * a removed or rejected body is found by no name.
 *
 * The lakes of a typed town are read apart from those named, whatever their standing (`lakesThere`, which
 * states its own reads, on top of these).
 *
 * What fills the page, and in what order, is `rankLakes`' call. Documents read at most, for a page of
 * `max`: `4 * max` bodies, `ACTIVE_NAME_ROWS` library rows found by name, and by place as many again or
 * three times `PLACE_PART_ROWS`, `PLACE_PART_ROWS` more by county where more than a word was typed, the
 * `max` bodies they name, `SURVIVOR_READS`, and `4 * max` bays with a parent each; with `towns`, one
 * more a hit.
 */
export async function searchByNameImpl(
  ctx: QueryCtx,
  {
    query,
    limit,
    bodiesOnly,
    towns,
  }: { query: string; limit?: number; bodiesOnly?: boolean; towns?: boolean },
): Promise<SearchHit[]> {
  {
    const term = query.trim().slice(0, MAX_SEARCH_CHARS).trim();
    if (term.length < 2) return [];
    const max = Math.min(Math.max(limit ?? 8, 1), 20);
    const raw = await ctx.db
      .query('waterBodies')
      .withSearchIndex('search_name', (s) => s.search('searchText', term))
      .take(max * 4);
    const there = await lakesThere(ctx, term, max, raw);
    // Sub-areas share the box (A02/D60). Searching a bay must reach it: S2 found Malletts under ten
    // spellings, and the northeast arm of Champlain is "the Inland Sea" — a name sharing no token
    // with anything the body index holds. Merged rather than a second box, because a skater typing
    // "malletts" doesn't know or care which table the answer lives in.
    //
    // Collected apart and given a share of the page by `rankLakes`: appended after the bodies, a
    // bay was dropped whenever they filled it.
    const subAreaHits = bodiesOnly ? [] : await searchSubAreas(ctx, term, max);
    const { bodies: active, places } = await activeBodiesNamed(ctx, term, max, raw);

    const results: SearchHit[] = [];
    const shown = new Map<string, SearchHit>();
    // A name a merged-away duplicate was found by, carried onto its survivor's hit.
    const carry = (into: SearchHit, names: readonly string[]) => {
      const aliases = otherNames(into.name, [...(into.aliases ?? []), ...names]);
      if (aliases.length > 0) into.aliases = aliases;
    };
    let survivorReads = 0;
    // The active lakes first, so a page of dormant namesakes never decides whether they are seen; a
    // body in both is one hit.
    for (const hit of [...active, ...there.bodies, ...raw]) {
      // A merged-away duplicate's names are its survivor's now: the hit stands for the survivor, the
      // names it was found by carried as its aliases. The chain is followed as `getById` follows it
      // (a survivor merged away since), one read a hop, a few a search; a survivor already on the
      // page takes the names with no read.
      let body: Doc<'waterBodies'> | null = hit;
      const foundBy: string[] = [];
      for (
        let hops = 0;
        body !== null && body.dedupStatus === 'merged' && body.mergedIntoId !== undefined;
        hops++
      ) {
        foundBy.push(body.name, ...bodyAliasesFor(body as BodyNames));
        const into: Id<'waterBodies'> = body.mergedIntoId;
        const already = shown.get(into);
        if (already) carry(already, foundBy);
        if (already || hops >= MERGE_HOPS || survivorReads >= SURVIVOR_READS) {
          body = null;
          break;
        }
        survivorReads++;
        body = await ctx.db.get(into);
      }
      if (!body) continue;
      const already = shown.get(body._id);
      if (already) {
        carry(already, foundBy);
        continue;
      }
      if (!isListed(body)) continue;
      // A removed body is map-only (founder call, 2026-09-16): findable by someone standing on it,
      // never by someone typing its name. A dormant one is searchable, and says so (A07b, D575).
      const standing = standingOf(body);
      if (standing.standing === 'removed') continue;
      const aliases = otherNames(body.name, [...bodyAliasesFor(body as BodyNames), ...foundBy]);
      const result: SearchHit = {
        kind: 'body',
        _id: body._id,
        waterBodyId: body._id,
        name: body.name,
        ...(aliases.length > 0 ? { aliases } : {}),
        type: body.type,
        centroid: body.centroid,
        bbox: body.bbox,
        states: body.states ?? [],
        ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
        ...(standing.standing !== 'active' ? { inactive: true } : {}),
      };
      results.push(result);
      shown.set(body._id, result);
    }

    const located = new Map(places);
    for (const row of await rowsToPlace(ctx, results, there.rows)) {
      located.set(row.waterBodyId, { towns: row.towns, counties: row.counties });
    }
    const page = rankLakes(
      [...results, ...subAreaHits].map((hit) => candidateOf(hit, located)),
      term,
      max,
    ).map((hit) => withMatchedAlias(hit, term, located));
    if (!towns) return page;
    return Promise.all(
      page.map(async (hit) => ({ ...hit, ...(await placeNamesFor(ctx, hit.waterBodyId)) })),
    );
  }
}

/**
 * **The lakes in a typed town, whatever their standing, best first** (D605) — at most `max`. Most of the
 * corpus is dormant, so the one lake of a name in a town usually is too, and by its name alone it's lost
 * among its namesakes. A town whose name is a word of a state's ("York") is asked for in each of the
 * other states as well (`placeReads`). The row only picks, as in `activeBodiesNamed`.
 *
 * Past one word a county may have been typed beside a name ("Long Pond Kennebec"), and the lakes there
 * are asked for by name and county too, whatever their standing (D575), from the counties' own text
 * as `activeBodiesNamed` asks for the active ones. A read of the places holds a name's lakes in every
 * county, and at a common name it is full before it reaches the dormant pond of the one typed.
 *
 * Library rows read at most: three times `PLACE_PART_ROWS`, or `ACTIVE_NAME_ROWS` where no part of what
 * was typed stands out as the town; for each part that's a word of a state's, `PLACE_PART_ROWS` more
 * in each of the other states; and past one word `PLACE_PART_ROWS` by county. Then the `max` bodies
 * they name, and in `rowsToPlace` a row for each dormant hit not among them.
 */
async function lakesThere(
  ctx: QueryCtx,
  term: string,
  max: number,
  held: readonly Doc<'waterBodies'>[],
): Promise<{ bodies: Doc<'waterBodies'>[]; rows: Doc<'bodyLibraryRows'>[] }> {
  const asks = placeReads(term);
  // No part of it stands out as the town, so all of it is the one ask of every lake.
  const oneAsk = asks.filter((ask) => ask.state === null).length === 1;
  const read = await Promise.all([
    ...asks.map(({ text, state }) =>
      ctx.db
        .query('bodyLibraryRows')
        .withSearchIndex('search_place', (s) =>
          s.search('placeText', text).eq('scope', state ?? SCOPE_ALL),
        )
        .take(oneAsk && state === null ? ACTIVE_NAME_ROWS : PLACE_PART_ROWS),
    ),
    pastOneWord(term)
      ? ctx.db
          .query('bodyLibraryRows')
          .withSearchIndex('search_county', (s) =>
            s.search('countyText', term).eq('scope', SCOPE_ALL),
          )
          .take(PLACE_PART_ROWS)
      : [],
  ]);
  const found = read.flat().filter((row) => row.lane !== 'removed');
  const rows = [...new Map(found.map((row) => [row.waterBodyId, row])).values()];
  const picked = rankLakes(
    rows.map((row) => ({
      hit: row,
      names: [row.name, ...row.aliases],
      states: row.states,
      ...townsOn(row.towns),
      ...countiesOn(row.counties),
      areaSqM: row.areaSqM,
      inactive: row.lane !== 'active',
      placeOnly: true,
    })),
    term,
    max,
  );
  const byId = new Map(held.map((body) => [body._id, body]));
  const bodies = await Promise.all(
    picked.map(async (row) => byId.get(row.waterBodyId) ?? (await ctx.db.get(row.waterBodyId))),
  );
  return { bodies: bodies.filter((body) => body !== null), rows };
}

/** More than a word, as the ranking counts them: split at anything but a letter or a digit. */
function pastOneWord(term: string): boolean {
  return /[\p{L}\p{N}][^\p{L}\p{N}]+[\p{L}\p{N}]/u.test(term);
}

/** The library rows that say where the lakes found are: those read already, and each other dormant hit's. */
async function rowsToPlace(
  ctx: QueryCtx,
  hits: readonly SearchHit[],
  read: readonly Doc<'bodyLibraryRows'>[],
): Promise<Doc<'bodyLibraryRows'>[]> {
  const have = new Set(read.map((row) => row.waterBodyId));
  const rest = await Promise.all(
    hits
      .filter((hit) => hit.inactive === true && !have.has(hit.waterBodyId))
      .map((hit) =>
        ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', hit.waterBodyId).eq('scope', SCOPE_ALL))
          .first(),
      ),
  );
  return [...read, ...rest.filter((row) => row !== null)];
}

/**
 * **The active lakes the typed name finds, best first** — at most `max`. The body index can't be asked
 * for standing (it is derived), but the console's library row stores it as `lane`, a filter field of
 * its own search index, with the names and the area and without the outline. The row only picks: each
 * body is then read, so its standing and names are the live ones and nothing of the console's reaches
 * a skater. A row not yet refreshed, or missing, leaves the body to the index page.
 *
 * The rows are asked by name, and by name and place together, which is what finds the one Pleasant Lake
 * in New London, or the lakes of a town typed alone. Where a part of what's typed may be the town, that
 * part is asked for by itself too, so a lake is reached past dozens of its name (`placeAsks`). The towns
 * they carry go back, since they are what the ranking reads a typed place against.
 *
 * Past one word they are asked by name and county too ("Long Pond Kennebec"), from a text of their own:
 * a county is a place beside a name, and never a search by itself. The counties go back with the towns.
 */
async function activeBodiesNamed(
  ctx: QueryCtx,
  term: string,
  max: number,
  held: readonly Doc<'waterBodies'>[],
): Promise<{ bodies: Doc<'waterBodies'>[]; places: PlacesFound }> {
  const byPlace = (text: string, rows: number) =>
    ctx.db
      .query('bodyLibraryRows')
      .withSearchIndex('search_place', (s) =>
        s.search('placeText', text).eq('scope', SCOPE_ALL).eq('lane', 'active'),
      )
      .take(rows);
  const byCounty = pastOneWord(term)
    ? ctx.db
        .query('bodyLibraryRows')
        .withSearchIndex('search_county', (s) =>
          s.search('countyText', term).eq('scope', SCOPE_ALL).eq('lane', 'active'),
        )
        .take(PLACE_PART_ROWS)
    : [];
  const parts = placeAsks(term);
  const [named, ...placed] = await Promise.all([
    ctx.db
      .query('bodyLibraryRows')
      .withSearchIndex('search_text', (s) =>
        s.search('searchText', term).eq('scope', SCOPE_ALL).eq('lane', 'active'),
      )
      .take(ACTIVE_NAME_ROWS),
    byPlace(term, parts.length > 0 ? PLACE_PART_ROWS : ACTIVE_NAME_ROWS),
    ...parts.map((part) => byPlace(part, PLACE_PART_ROWS)),
    byCounty,
  ]);
  const byName = new Set(named.map((row) => row._id));
  const rows = [...new Map([...named, ...placed.flat()].map((row) => [row._id, row])).values()];
  const picked = rankLakes(
    rows.map((row) => ({
      hit: row,
      names: [row.name, ...row.aliases],
      states: row.states,
      ...townsOn(row.towns),
      ...countiesOn(row.counties),
      areaSqM: row.areaSqM,
      placeOnly: !byName.has(row._id),
    })),
    term,
    max,
  );
  const byId = new Map(held.map((body) => [body._id, body]));
  const out: Doc<'waterBodies'>[] = [];
  for (const row of picked) {
    const body = byId.get(row.waterBodyId) ?? (await ctx.db.get(row.waterBodyId));
    if (body) out.push(body);
  }
  return {
    bodies: out,
    places: new Map(
      rows.map((r) => [r.waterBodyId, { towns: r.towns, counties: r.counties }] as const),
    ),
  };
}

/** The towns and counties on each library row a search read: a lake not here had no row read. */
type PlacesFound = ReadonlyMap<
  Id<'waterBodies'>,
  { towns: readonly string[] | undefined; counties: readonly string[] | undefined }
>;

/**
 * A row's towns, and whether they are the answer. A row from before it carried them has none, and one
 * written before the lake's towns were worked out has an empty list: neither says it isn't in a town.
 */
function townsOn(towns: readonly string[] | undefined) {
  return { towns: towns ?? [], townsKnown: towns !== undefined && towns.length > 0 };
}

/**
 * A row's counties, and whether they are the answer. A row from before it carried them has none, and
 * neither has a lake whose county isn't on file: neither says the lake is in no county that's typed.
 */
function countiesOn(counties: readonly string[] | undefined) {
  return {
    counties: counties ?? [],
    countiesKnown: counties !== undefined && counties.length > 0,
  };
}

/**
 * Where a hit is, as the ranking reads it. A bay's lake may lie in towns the bay doesn't touch, so its
 * lake's aren't read as its own; a dormant lake's are `rowsToPlace`'s. An active lake whose row wasn't
 * among those read is taken to be somewhere else: the reads for the town and the county didn't find it.
 */
function whereOf(hit: SearchHit, places: PlacesFound) {
  if (hit.kind === 'subArea') {
    return { states: hit.states, ...townsOn(undefined), ...countiesOn(undefined) };
  }
  const read = places.has(hit.waterBodyId) || hit.inactive === true;
  if (!read) {
    return { states: hit.states, towns: [], townsKnown: true, counties: [], countiesKnown: true };
  }
  const found = places.get(hit.waterBodyId);
  return { states: hit.states, ...townsOn(found?.towns), ...countiesOn(found?.counties) };
}

function candidateOf(hit: SearchHit, places: PlacesFound): LakeCandidate<SearchHit> {
  return {
    hit,
    names: [hit.name, ...(hit.aliases ?? [])],
    ...whereOf(hit, places),
    areaSqM: hit.surfaceAreaSqM,
    inactive: hit.inactive ?? false,
    bay: hit.kind === 'subArea',
  };
}

/** The hit, saying which of its other names matched when its shown one doesn't: additive. */
function withMatchedAlias(hit: SearchHit, term: string, places: PlacesFound): SearchHit {
  const alias = matchedAliasOf([hit.name, ...(hit.aliases ?? [])], whereOf(hit, places), term);
  return alias === undefined ? hit : { ...hit, matchedAlias: alias };
}

/** One row in the merged search box — a lake, or a named bay that tells you which lake it's in. */
type SearchHit = {
  kind: 'body' | 'subArea';
  /** The row's own id — a `waterBodies` id for a body hit, a `waterBodySubAreas` id for a bay. */
  _id: string;
  /** Where selecting it navigates: a sub-area hit opens its **parent's** page (D60 — the bay is a
   *  name on the lake, not a page of its own), framed on the bay's own bbox. */
  waterBodyId: Id<'waterBodies'>;
  name: string;
  /** Set for a sub-area hit only — renders as "Malletts Bay — in Lake Champlain". */
  parentName?: string;
  /**
   * The row's other names — a bay's spelling variants; a body's catalog names and moderator aliases
   * (`bodyAliasesFor`), and a merged-away duplicate's names it was found by — so an alias match
   * ranks as the exact match it is.
   */
  aliases?: string[];
  /** The other name that matched what was typed, when the shown name didn't (B01-3h). Additive. */
  matchedAlias?: string;
  /** Set when the body is dormant (A07b) — a list keeps the result under its line for those, or
   *  badges it "Inactive" (D575), and it ranks after every active lake whose name matches as closely. */
  inactive?: boolean;
  type: Doc<'waterBodies'>['type'];
  centroid: Doc<'waterBodies'>['centroid'];
  /** The frame to fly to. **The bay's own**, not the parent's — searching Malletts Bay shouldn't
   *  frame you on 200 km of Lake Champlain, which is the whole reason the bay is nameable. */
  bbox: Doc<'waterBodies'>['bbox'];
  states: string[];
  /**
   * The towns the lake is in (a bay hit's are its lake's), only when asked for: a document a hit that
   * most boxes shouldn't pay for on every keystroke. Empty where they aren't on file.
   */
  towns?: string[];
  /** Its counties, with `towns` and on the same terms: what a lake in many towns says in their place. */
  counties?: string[];
  /**
   * The row's own water area, m² (B03 §11: "Reservoir · NH · 1,143 acres") — the bay's for a bay
   * hit. Absent on a body whose area was never measured.
   */
  surfaceAreaSqM?: number;
};

/**
 * Named-sub-area hits for the merged search box, refined on **both** listings.
 *
 * The parent check is the load-bearing half and easy to forget: `isListed` is derived, not stored,
 * so it can't be a search `filterField` on either table — and a bay whose lake was taken down must
 * not be reachable through a search box when it isn't reachable through the map (Decision 11). Same
 * `max * 4` overfetch as the body search, on the same assumption: unlisted rows are a small
 * fraction of the index.
 */
async function searchSubAreas(ctx: QueryCtx, term: string, max: number): Promise<SearchHit[]> {
  const raw = await ctx.db
    .query('waterBodySubAreas')
    .withSearchIndex('search_subarea', (s) => s.search('searchText', term))
    .take(max * 4);
  const hits: SearchHit[] = [];
  for (const subArea of raw) {
    if (subArea.removedAt !== undefined) continue;
    const parent = await ctx.db.get(subArea.waterBodyId);
    // Active, not merely listed (A07b): a bay is a name on a lake we push, and a bay of a dormant or
    // removed lake is not reachable from the map either (`subAreaListed`).
    if (!parent || !isActive(parent)) continue;
    hits.push({
      kind: 'subArea',
      _id: subArea._id,
      waterBodyId: parent._id,
      name: subArea.name,
      parentName: parent.name,
      ...(subArea.aliases !== undefined ? { aliases: subArea.aliases } : {}),
      type: parent.type,
      centroid: subArea.centroid,
      bbox: subArea.bbox,
      states: parent.states ?? [],
      surfaceAreaSqM: subArea.surfaceAreaSqM,
    });
    if (hits.length >= max) break;
  }
  return hits;
}

/** Moderator/admin: the after-the-fact review queue of pending user bodies (D37). */
export const listPendingReview = query({
  args: {},
  handler: async (ctx) => {
    await requireCapability(ctx, 'inbox.read');
    // A moderator queue is meant to be short; if it isn't, showing a bounded page beats failing the
    // whole screen, and the log says the queue is running away (A01).
    return takeCapped(
      ctx.db
        .query('waterBodies')
        .withIndex('by_review_status', (q) => q.eq('reviewStatus', 'pending')),
      REVIEW_QUEUE_CAP,
      'waterBodies.listPendingReview',
    );
  },
});

/**
 * Drop `resolved` from one body's candidate list, and unflag it if nothing live is left.
 *
 * Shared by the Duplicates lane's *Not duplicates* and `merge` because both leave the *other* end of
 * a pair holding a flag that points at a decision already made — the bug that made this queue
 * un-emptiable: merging B into A tombstoned B and left A `near_certain`, naming a candidate that
 * `merge` now refuses as "already merged". Fifty merges cleared fifty cards and left fifty behind.
 * The body's Corpus tasks follow (its pairs with the dropped candidates leave), and its Inbox item
 * is re-keyed.
 */
export async function clearDuplicateFlag(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  resolved: ReadonlySet<Id<'waterBodies'>>,
) {
  const remaining: Id<'waterBodies'>[] = [];
  for (const id of body.duplicateCandidateIds ?? []) {
    if (id === body._id || resolved.has(id)) continue;
    const other = await ctx.db.get(id);
    if (other && other.dedupStatus !== 'merged') remaining.push(id);
  }
  // Its `dedupEvidence` is kept: an entry is read only for a partner still listed, and the merge's
  // change set records no evidence, so an unmerge putting the flag back finds its reason still here.
  // The next flag written for the body prunes entries for partners it no longer lists.
  const patch = {
    duplicateCandidateIds: remaining.length > 0 ? remaining : undefined,
    ...(remaining.length === 0 && body.dedupStatus !== 'merged'
      ? { dedupStatus: 'clean' as const }
      : {}),
  };
  await ctx.db.patch(body._id, patch);
  // A drawing whose last candidate went moves back to *New water* (B01-5).
  await rekey(ctx, bodySource(body._id));
  // Its pairs with the dropped candidates leave (B01-7b); handed the flags just written.
  await syncBodyTasks(ctx, body._id, { body: { ...body, ...patch } });
}

/**
 * **Resolve the duplicate pairs the campaign already answered** — a one-time pass (A07a, 2026-08-07).
 *
 * ## What it is for, and why it is not the moderator merge
 *
 * Step 6's prune spared 61 bodies carrying a dedup pointer, on the rule that a body under human
 * review is not deleted out from under the person reviewing it. Every one of them turned out to be
 * the **losing half of an OSM duplicate pair** — Long Pond, Lovell Lake, Duncan Lake among them, the
 * pairs this phase opens by naming. Two independent systems had reached the same verdict: D36's
 * geometric match-on-create flagged them, and the A07a merge collapsed each pair onto one body through
 * NHD's shared `Permanent_Identifier`. The queue's 61 cards were pre-answered.
 *
 * `merge` is the right tool when there is content to move and a pointer worth keeping: it re-points
 * every child and leaves a `mergedIntoId` tombstone so reads chase the survivor. **Neither applies
 * here.** These are ETL rows with *zero* user content — measured, all ten attachment types, before
 * this function was written — so a merge would move nothing and the tombstone would preserve a
 * pointer nobody holds. The founder's call: remove the rows.
 *
 * ## The three things it refuses to do
 *
 * 1. **It never deletes a body carrying user content.** The ten attachment types `bodyAttachmentKind`
 *    knows are re-checked per body, and anything with a report, hazard, bounty, favorite, put-in,
 *    track, feature, sub-area, recurrence row or gate event is skipped and named. That check is not
 *    inherited from the prune: the prune tests `dedupOrMerged` *before* `attached`, so these 61 short
 *    circuited out of it and had never been attachment-checked at all.
 * 2. **It never deletes a body whose survivor is not in the corpus.** The justification for deleting
 *    is "the lake still exists under another row", so the pass verifies exactly that — a
 *    `duplicateCandidateIds` partner carrying this campaign's stamp. A pair where *both* halves are
 *    orphans is a lake the master list refused outright; that is the prune's business, not this
 *    function's, and it is reported rather than swept up.
 * 3. **It never deletes a body a contour tileset points at**, unless told to. `bathymetryCoverage` is
 *    keyed on `(source, externalId)` rather than `waterBodyId`, so no `waterBodyId` check can see it
 *    — five of the 61 carry one, and in every case the *survivor* does not, because the A06b join
 *    matched the survey to the duplicate. Deleting them is what lets the next join find the right
 *    body; `includeCoverageReferenced` is the deliberate opt-in.
 *
 * **Dry by default**, and it names every row in all four outcomes rather than counting them.
 */
/**
 * Resolve the `merge` verdicts a load declined — **survivor chosen by the arrival key** (A07a).
 *
 * ## Why `resolveCampaignDuplicates` cannot do this
 *
 * That pass answers a different question. Its survivor is *"the partner this campaign re-affirmed"*,
 * which works when the master list still emits both halves and one of them wins. Here the master
 * list emits **one record carrying both catalog ids**, so `resolveUpsert` returns `merge`, nothing
 * is written, and **neither** stored row is re-affirmed. Run 7 produced 110 of these — every one a
 * pair the gazetteer fix correctly collapsed, met by a corpus still holding both halves.
 *
 * ## The rule, and why it is this one
 *
 * The survivor is the stored row whose `externalId` equals the incoming record's. That is not a
 * tie-break, it is the identity D93 already settled: `externalId` is the *arrival key*, it is what
 * contour tiles are stamped with, and it is the id of whichever catalog drew the outline we are
 * about to store. Keeping any other row would leave the corpus stamped with a key no tile resolves.
 *
 * **Deterministic, and it refuses rather than guesses.** No survivor matching the key, a loser
 * carrying user content, or a loser a `bathymetryCoverage` row points at — each is skipped by name.
 * The pass never picks "the bigger one" or "the older one", because a wrong automatic merge is
 * unrecoverable in a way a queued one is not (D36/D93).
 *
 * **Dry by default**, like every other deleting pass here, and it names every row it would remove.
 */
export const resolveIncomingMergeDuplicates = internalMutation({
  args: {
    /** The identity fields of records the loader declined — `unresolved.ndjson`, as emitted. */
    records: v.array(
      v.object({
        externalId: v.string(),
        osmId: v.optional(v.string()),
        nhdId: v.optional(v.string()),
        threeDhpId: v.optional(v.string()),
      }),
    ),
    apply: v.optional(v.boolean()),
    /** Also delete a loser a contour tileset points at — see `resolveCampaignDuplicates`'s rule 3. */
    includeCoverageReferenced: v.optional(v.boolean()),
  },
  handler: async (ctx, { records, apply, includeCoverageReferenced }) => {
    const deleted: {
      name: string;
      externalId?: string;
      acres: number;
      survivor: string;
      /** Fields the survivor had none of and took from the row about to be deleted. */
      inherited?: string[];
    }[] = [];
    const skipped: { externalId: string; reason: string; detail?: string }[] = [];
    let alreadyResolved = 0;

    // One Inbox batch (PR #170): each item the loop's sources touch is recounted once.
    await inboxBatch(ctx as MutationCtx, async () => {
      for (const record of records) {
        const rows = new Map<Id<'waterBodies'>, Doc<'waterBodies'>>();
        for (const [index, id] of [record.osmId, record.nhdId, record.threeDhpId].entries()) {
          if (id === undefined) continue;
          const indexName = (['by_osm_id', 'by_nhd_id', 'by_three_dhp_id'] as const)[index];
          const field = (['osmId', 'nhdId', 'threeDhpId'] as const)[index];
          if (indexName === undefined || field === undefined) continue;
          const hits = await ctx.db
            .query('waterBodies')
            // biome-ignore lint/suspicious/noExplicitAny: three index names, one loop, same shape.
            .withIndex(indexName, (q: any) => q.eq(field, id))
            .take(4);
          for (const hit of hits) rows.set(hit._id, hit);
        }
        if (rows.size <= 1) {
          // The load has since written it, or a previous run of this pass already resolved it.
          alreadyResolved++;
          continue;
        }

        const all = [...rows.values()];
        const survivor = all.find((r) => r.externalId === record.externalId);
        if (survivor === undefined) {
          skipped.push({
            externalId: record.externalId,
            reason: 'no-row-carries-the-arrival-key',
            detail: all.map((r) => r.externalId ?? '(none)').join(' / '),
          });
          continue;
        }

        for (const loser of all) {
          if (loser._id === survivor._id) continue;
          const attachment = await bodyAttachmentKind(ctx, loser._id);
          if (attachment !== null) {
            skipped.push({
              externalId: record.externalId,
              reason: 'loser-is-attached',
              detail: `${loser.name || '(unnamed)'}: ${attachment}`,
            });
            continue;
          }
          // The loser's own (catalog, id) pair, as every coverage reader asks it (D371).
          if (includeCoverageReferenced !== true && (await hasContourCoverage(ctx, loser))) {
            skipped.push({
              externalId: record.externalId,
              reason: 'loser-has-contour-coverage',
              detail: loser.externalId,
            });
            continue;
          }
          // **Carry the enrichment the survivor lacks, before deleting the row that holds it.**
          //
          // Measured on run 7's 109 losers: 9 carry a depth and 5 an elevation. None is
          // operator-set — they are all `lagos_us`, `globathy` and `hydrolakes_modeled` — so the
          // depth pass would re-stamp them. But "a later pass will recompute it" is an assumption,
          // and this one is doing real work: the join matches a source lake to a body by containment
          // and area ratio, and the survivor's outline is not the loser's. A pair of rows that a
          // moderator merged by hand would carry the values across, so this does too.
          //
          // Only where the survivor has nothing — a value it already holds was chosen by its own
          // rung of the D68 ladder and outranks anything inherited from a row we are deleting.
          const inherit: Record<string, unknown> = {};
          /**
           * Copy `field` when the survivor has none — and **omit an undefined companion rather than
           * writing one**, because in Convex an explicit `undefined` is a *clear*, not a no-op. A
           * value gets its provenance or it gets nothing; it never gets the other row's silence.
           */
          const take = (field: keyof Doc<'waterBodies'>) => {
            if (survivor[field] === undefined && loser[field] !== undefined) {
              inherit[field] = loser[field];
            }
          };
          // A value the survivor already holds was chosen by its own rung of the D68 ladder and
          // outranks anything inherited from a row we are deleting — so each of these is gated on the
          // survivor having nothing, and a source rides along only with the measurement it describes.
          if (survivor.maxDepthM === undefined) {
            take('maxDepthM');
            if (inherit.maxDepthM !== undefined) take('maxDepthSource');
          }
          if (survivor.meanDepthM === undefined) {
            take('meanDepthM');
            if (inherit.meanDepthM !== undefined) take('meanDepthSource');
          }
          take('depthSourceNote');
          if (survivor.elevationM === undefined) {
            take('elevationM');
            if (inherit.elevationM !== undefined) take('elevationSource');
          }
          if (survivor.windRose === undefined) {
            take('windRose');
            if (inherit.windRose !== undefined) take('windRoseSource');
          }
          // **Decisions, not measurements — and the reason they are here is that losing one is worse
          // than losing a modeled depth.** A curated boost is an operator saying this lake matters;
          // `includedByRequest` is A07b's override saying it exists *despite* a corpus rule. Both
          // survive every prune by design, and deleting the row that carries one would revoke a human
          // judgment with no trace. Neither is present on run 7's losers — which is exactly why it
          // is cheap to be right about now rather than after the first one appears.
          if ((survivor.curatedBoost ?? 0) === 0 && (loser.curatedBoost ?? 0) !== 0) {
            inherit.curatedBoost = loser.curatedBoost;
          }
          if (survivor.includedByRequest !== true && loser.includedByRequest === true) {
            inherit.includedByRequest = true;
          }
          const inherited = Object.keys(inherit);
          if (inherited.length > 0 && apply === true) {
            await ctx.db.patch(survivor._id, inherit as Partial<Doc<'waterBodies'>>);
            // A depth can be inherited, and the side list draws it (B01-3x).
            await syncMapRowOfBody(ctx, {
              ...survivor,
              ...(inherit as Partial<Doc<'waterBodies'>>),
            });
          }

          deleted.push({
            ...(inherited.length > 0 ? { inherited } : {}),
            name: loser.name || '(unnamed)',
            externalId: loser.externalId,
            acres: Math.round((loser.surfaceAreaSqM ?? 0) / SQ_M_PER_ACRE_LOCAL),
            survivor: survivor.externalId ?? String(survivor._id),
          });
          if (apply === true) {
            // Unlist before deleting, exactly as both prunes do: the cell rows are a separate table
            // and a deleted body whose cells survive is a viewport hit that resolves to nothing.
            await syncWaterBodyCells(ctx, loser._id, {
              bbox: loser.bbox,
              minVisibleZoom: loser.minVisibleZoom ?? MIN_VISIBLE_ZOOM_FLOOR,
              listed: false,
              shape: loser,
            });
            await ctx.db.delete(loser._id);
            // Its Corpus tasks leave with it (`deleted`).
            await leaveBodyTasks(ctx, loser._id, 'deleted');
            await queueLibraryRefresh(ctx, [loser._id]);
            await markGeoStale(ctx, [loser._id]);
          }
        }

        // The survivor keeps no pointer at a row that no longer exists.
        if (apply === true) {
          await ctx.db.patch(survivor._id, {
            dedupStatus: 'clean',
            duplicateCandidateIds: undefined,
          });
          await rekey(ctx, bodySource(survivor._id));
          await queueLibraryRefresh(ctx, [survivor._id]);
        }
      }
    });

    return {
      applied: apply === true,
      considered: records.length,
      alreadyResolved,
      deletedCount: deleted.length,
      deleted,
      skipped,
    };
  },
});

export const resolveCampaignDuplicates = internalMutation({
  args: {
    /** The campaign whose master list decides which half of a pair survives. */
    campaignId: v.string(),
    apply: v.optional(v.boolean()),
    /** Also delete rows a `bathymetryCoverage` row points at — see the docstring's rule 3. */
    includeCoverageReferenced: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { campaignId, apply, includeCoverageReferenced, limit }) => {
    if (campaignId.trim().length === 0) {
      throw new ConvexError('resolveCampaignDuplicates: campaignId must not be empty');
    }
    const flagged = await ctx.db
      .query('waterBodies')
      .withIndex('by_dedup_status', (q) => q.eq('dedupStatus', 'near_certain'))
      .take(Math.min(200, Math.max(1, limit ?? 120)));

    const deleted: { name: string; externalId?: string; acres: number; survivor: string }[] = [];
    const skipped: { name: string; externalId?: string; reason: string; detail?: string }[] = [];

    for (const body of flagged) {
      // Re-affirmed rows are the survivors, not the losers — they are the whole point.
      if (body.lastCampaignId === campaignId) continue;
      const label = body.name || '(unnamed)';
      const acres = Math.round((body.surfaceAreaSqM ?? 0) / SQ_M_PER_ACRE_LOCAL);

      const attachment = await bodyAttachmentKind(ctx, body._id);
      if (attachment !== null) {
        skipped.push({
          name: label,
          externalId: body.externalId,
          reason: 'attached',
          detail: attachment,
        });
        continue;
      }

      // The survivor: a candidate partner this campaign re-affirmed.
      let survivor: Doc<'waterBodies'> | null = null;
      for (const id of body.duplicateCandidateIds ?? []) {
        const partner = await ctx.db.get(id);
        if (partner?.lastCampaignId === campaignId) {
          survivor = partner;
          break;
        }
      }
      if (survivor === null) {
        skipped.push({ name: label, externalId: body.externalId, reason: 'no-surviving-partner' });
        continue;
      }

      // The body's own (catalog, id) pair, as every coverage reader asks it (D371).
      if (includeCoverageReferenced !== true && (await hasContourCoverage(ctx, body))) {
        skipped.push({
          name: label,
          externalId: body.externalId,
          reason: 'bathymetry-coverage',
          detail: `survivor ${survivor.externalId ?? survivor._id} has none`,
        });
        continue;
      }

      deleted.push({
        name: label,
        externalId: body.externalId,
        acres,
        survivor: `${survivor.name || '(unnamed)'} ${survivor.externalId ?? survivor._id}`,
      });
      if (apply !== true) continue;

      // Clear the flag at the OTHER end of the pair before the row goes, or the survivor is left
      // pointing at an id that no longer loads — the dangling reference `merge` learned to avoid.
      await clearDuplicateFlag(ctx, survivor, new Set([body._id]));
      await syncWaterBodyCells(ctx, body._id, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? MIN_VISIBLE_ZOOM_FLOOR,
        listed: false,
        shape: body,
      });
      await ctx.db.delete(body._id);
      // Its Corpus tasks leave with it (`deleted`).
      await leaveBodyTasks(ctx, body._id, 'deleted');
      await queueLibraryRefresh(ctx, [body._id]);
      await markGeoStale(ctx, [body._id]);
    }

    return {
      applied: apply === true,
      scanned: flagged.length,
      deleted: deleted.length,
      skipped: skipped.length,
      skippedBy: skipped.reduce<Record<string, number>>((acc, s) => {
        acc[s.reason] = (acc[s.reason] ?? 0) + 1;
        return acc;
      }, {}),
      deletedRows: deleted,
      skippedRows: skipped,
    };
  },
});

/**
 * Mark a body as **wanted, whatever the rules say** — A07b's primitive, seeded early (2026-08-07).
 *
 * ## Why this exists before A07b does
 *
 * `includedByRequest` is already read in three places — `belongsInCorpus` short-circuits on it,
 * and both prunes protect it — and until now **nothing could set it**. A field every deletion path
 * honors and no path writes is a rule that cannot actually be used, and the campaign produced the
 * first body that needs it: a 5-acre unnamed wetland near Albany carrying an **active `open_water`
 * hazard**. D96 refuses it (an unnamed wetland needs fifty acres) and it is right to; but somebody
 * stood on that ice and marked open water, which is exactly the evidence A07b's request path is meant
 * to act on.
 *
 * Without this the body survives only because the prune spares anything with an attachment — a
 * technicality that gets re-proposed for deletion every single campaign and has to be re-argued
 * every time. The flag turns it into a decision somebody made once.
 *
 * **Keyed by catalog id, not by Convex `_id`**, so an operator can name the body the way every
 * other artifact in this phase names it, and so the same command is re-runnable across a re-import.
 * Audited like every other moderator-scale write, because it overrides a corpus rule.
 */
export const setIncludedByRequest = internalMutation({
  args: {
    /** Whose decision this is — every write that overrides a corpus rule is attributable. */
    actorUserId: v.id('profiles'),
    osmId: v.optional(v.string()),
    nhdId: v.optional(v.string()),
    included: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { actorUserId, osmId, nhdId, included, reason }) => {
    if (osmId === undefined && nhdId === undefined) {
      throw new ConvexError('setIncludedByRequest: name the body by osmId or nhdId');
    }
    const matches = await lookupByCatalogIds(ctx, { osmId, nhdId });
    const keys = [...new Set(matches.flatMap((m) => m.keys))];
    if (keys.length === 0) throw new ConvexError('setIncludedByRequest: no body carries that id');
    if (keys.length > 1) {
      // The same refusal `resolveUpsert` makes: an id resolving to two rows is a corpus-level
      // finding, and guessing which one somebody meant would bury it.
      throw new ConvexError(
        `setIncludedByRequest: that id resolves to ${keys.length} bodies — resolve the duplicate first`,
      );
    }
    const key = keys[0] as Id<'waterBodies'>;
    const body = await ctx.db.get(key);
    if (!body) throw new ConvexError('setIncludedByRequest: body not found');
    await setIncludedByRequestImpl(ctx, actorUserId, { body, included, reason });
    return { waterBodyId: key, name: body.name, includedByRequest: included };
  },
});

/**
 * `setIncludedByRequest`'s body, shared with its undo (D226), which puts `prev` back. Records the
 * flag it replaced; withdrawing it changes nothing about standing, so neither does the undo of a
 * keep that activated a shelved body.
 */
export async function setIncludedByRequestImpl(
  ctx: MutationCtx,
  actorUserId: Id<'profiles'>,
  { body, included, reason }: { body: Doc<'waterBodies'>; included: boolean; reason?: string },
): Promise<void> {
  const key = body._id;
  // Keeping a body by request is also an activation when the machine had shelved it (A07b): a
  // request is precisely the evidence `not_in_campaign` yields to, and an operator running this
  // against an inactive body means "put it back". Withdrawing the flag changes nothing about
  // standing — the next prune or rollover is the honest place for that.
  if (included && reactivatesOnEvidence(body)) {
    await activateBody(ctx, body, {
      via: 'request',
      actorId: actorUserId,
      audit: false,
      extraPatch: { includedByRequest: true },
    });
  } else {
    await ctx.db.patch(key, { includedByRequest: included ? true : undefined });
  }
  await writeAudit(ctx, {
    actorId: actorUserId,
    action: 'set_included_by_request',
    targetType: 'waterbody',
    targetId: key,
    reason:
      reason?.trim() ||
      (included
        ? 'Kept in the corpus by request, against the admission rules'
        : 'No longer kept by request'),
    metadata: {
      includedByRequest: included,
      prev: { includedByRequest: body.includedByRequest === true },
    },
    createdAt: Date.now(),
  });
}

/**
 * One page of the **full** map-card walk (A06c Workstream 5) — the backfill and the repair, no
 * longer the cron's tick.
 *
 * **The counts decay with no write to hang the decay on.** Every other path that touches
 * `summary` is an event — a report created, a hazard archived, a moderator hiding something — but a
 * report simply *aging out* of the 14-day window is not an event anywhere in the system. The hourly
 * cron (`sweepDueBodySummaries`) catches that from `bodySummaryRefreshes`; this walk is what fills
 * that table for cards written before it existed, since every recompute here records its card's
 * next refresh.
 *
 * Recomputes only bodies that **have** a summary, but reads every body to find them — ~25,000
 * documents, polygons included, ~84 MB. That is why it is no longer the six-hourly tick.
 */
export const sweepBodySummaries = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    // **50, and this is a byte budget rather than a row budget.** Convex caps a transaction at
    // **16 MB of reads**, not just 4,096 rows, and a `waterBodies` doc carries its `polygon` —
    // ~300 KB for Champlain against a 1.8 KB average. A page is not a random sample of that
    // distribution either: the import writes in catalog order, so large lakes arrive together.
    // The depth loader learned this the expensive way, blowing the byte cap at batch 8 of 1,611
    // with a size chosen against the row cap. 50 leaves an order of magnitude of headroom even on
    // a page that is all Champlains.
    const numItems = Math.min(200, Math.max(1, batchSize ?? 50));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    let swept = 0;
    for (const body of page.page) {
      if (!body.summary) continue; // no card, nothing to decay
      // Hand the row we already read straight through — see `recomputeBodySummary`'s `known`.
      await recomputeBodySummary(ctx, body._id, Date.now(), body, false);
      swept++;
    }
    return { cursor: page.continueCursor, isDone: page.isDone, swept, scanned: page.page.length };
  },
});

/** The campaign id the full walk records under — its `succeeded` row marks the backfill done. */
export const SUMMARY_BACKFILL_CAMPAIGN = 'body-summary-refresh-backfill';

/**
 * How long a `running` backfill row is trusted before the hourly tick treats it as a dead action
 * and walks again. A full walk is ~500 pages of 50 — minutes, not an hour.
 */
const SUMMARY_BACKFILL_STALE_MS = 2 * 60 * 60 * 1000;

/**
 * How long after a failed walk the tick waits before walking again — the old six-hourly cadence,
 * so a walk that keeps failing costs what the old sweep did rather than six times it.
 */
const SUMMARY_BACKFILL_RETRY_MS = 6 * 60 * 60 * 1000;

/** Bodies the due sweep recomputes per transaction at most — each in its own nested one (D258). */
const DUE_SUMMARY_BATCH = 50;

/**
 * One card's recompute, isolated (D258): its body's window of Reports and active hazards. Generous
 * for any real lake; a card whose recompute reads past it fails like a throw and is counted.
 */
const CARD_ITEM: ItemBudget = {
  limits: { bytesRead: 8 * MiB, documentsRead: 2000, databaseQueries: 100, documentsWritten: 50 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 100, databaseQueries: 50, documentsWritten: 50 },
};

/**
 * One batch of the due sweep: recompute every card whose `bodySummaryRefreshes.refreshAt` had passed
 * when the run began, oldest first, each in its own nested transaction.
 *
 * **Reads only what is due.** One range on `by_parked_refresh_at` — parked cards left out, bounded
 * below — then one body per due row. Each recompute moves its row past `now` or deletes it
 * (`summaryRefreshAt` is always later than `now`), and so does a failure: **one card that can't be
 * recomputed never holds up the rest** (D258). It is counted on its row (`lib/attempts`) and moved
 * just past the run's cutoff, so the run tries it once; three failures in a row park it — out of the
 * range, its card left as it last was (never cleared: that would drop its hazards), listed by the
 * Machinery read, tried again by the daily retry.
 */
export const refreshDueBodySummaries = internalMutation({
  args: { batchSize: v.optional(v.number()), cutoff: v.optional(v.number()) },
  handler: async (
    ctx,
    { batchSize, cutoff: runCutoff },
  ): Promise<{ refreshed: number; failed: number; parked: number; more: boolean }> => {
    const numItems = Math.min(200, Math.max(1, batchSize ?? DUE_SUMMARY_BATCH));
    const now = Date.now();
    const cutoff = runCutoff ?? now;
    let refreshed = 0;
    let failed = 0;
    let parked = 0;
    for (let n = 0; ; n++) {
      if (n >= numItems || !(await affords(ctx, CARD_ITEM))) {
        return { refreshed, failed, parked, more: true };
      }
      const row = await ctx.db
        .query('bodySummaryRefreshes')
        .withIndex('by_parked_refresh_at', (q) =>
          q.eq('parkedAt', undefined).gte('refreshAt', 0).lte('refreshAt', cutoff),
        )
        .first();
      if (!row) return { refreshed, failed, parked, more: false };
      const one = await runIsolated<null>(
        ctx,
        internal.waterBodies.refreshOneBodySummary,
        { waterBodyId: row.waterBodyId, now },
        CARD_ITEM.limits,
      );
      if (one.ok) {
        refreshed++;
        continue;
      }
      failed++;
      if ((await recordCardFailure(ctx, row, one.errorClass, now, { cutoff })) === 'parked') {
        parked++;
        console.error(`waterBodies.refreshDueBodySummaries: parked the card of ${row.waterBodyId}`);
      }
    }
  },
});

/** One card's recompute as its own nested transaction (D258). */
export const refreshOneBodySummary = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), now: v.number() },
  handler: (ctx, { waterBodyId, now }): Promise<null> =>
    asItem(waterBodyId, async () => {
      await recomputeBodySummary(ctx, waterBodyId, now, undefined, false);
      return null;
    }),
});

/**
 * Record a failed recompute on the card's refresh row (`lib/attempts`): one more in a row, its class,
 * moved just past the run's cutoff; parked at the third. The daily retry leaves it parked, re-stamped.
 */
export async function recordCardFailure(
  ctx: MutationCtx,
  row: Doc<'bodySummaryRefreshes'>,
  errorClass: string,
  now: number,
  opts: { cutoff?: number; byDailyRetry?: boolean },
): Promise<'failed' | 'parked'> {
  const { next, parked } = failedAttempt(
    {
      attempts: row.attempts,
      errorClass: row.lastErrorClass,
      parkedAt: row.parkedAt,
      retriedAt: row.retriedAt,
    },
    errorClass,
    now,
    opts.byDailyRetry,
  );
  await ctx.db.patch(row._id, {
    attempts: next.attempts,
    lastErrorClass: next.errorClass,
    parkedAt: next.parkedAt,
    retriedAt: next.retriedAt,
    ...(opts.cutoff !== undefined ? { refreshAt: Math.max(row.refreshAt, opts.cutoff + 1) } : {}),
  });
  await mirrorFailure(ctx, 'cards', row.waterBodyId, next, now);
  return parked ? 'parked' : 'failed';
}

/**
 * Whether the full walk has filled `bodySummaryRefreshes` on this deployment: `done`, `running`
 * (a walk started recently), `backoff` (the last walk failed recently), or `needed`.
 */
export const summaryBackfillState = internalQuery({
  args: {},
  handler: async (ctx): Promise<'done' | 'running' | 'backoff' | 'needed'> => {
    const runs = await ctx.db
      .query('importRuns')
      .withIndex('by_campaign', (q) => q.eq('campaignId', SUMMARY_BACKFILL_CAMPAIGN))
      .order('desc')
      .take(20);
    if (runs.some((run) => run.status === 'succeeded')) return 'done';
    const latest = runs[0];
    const now = Date.now();
    if (latest?.status === 'running' && now - latest.startedAt < SUMMARY_BACKFILL_STALE_MS) {
      return 'running';
    }
    if (
      latest?.status === 'failed' &&
      now - (latest.finishedAt ?? latest.startedAt) < SUMMARY_BACKFILL_RETRY_MS
    ) {
      return 'backoff';
    }
    return 'needed';
  },
});

/**
 * Walk every page of the corpus, recomputing every card — recorded as the backfill run.
 *
 * Shared by the manual action and the cron's first tick on a deployment that has never run it, so
 * there is one walk and one run row however it was started.
 */
async function walkAllBodySummaries(ctx: ActionCtx): Promise<{ swept: number; pages: number }> {
  const runId = await ctx.runMutation(internal.importRuns.start, {
    kind: 'body_summary_backfill',
    label: 'map summary cards: full walk (fills the refresh table)',
    campaignId: SUMMARY_BACKFILL_CAMPAIGN,
    deployment: process.env.CONVEX_CLOUD_URL ?? 'unknown',
    stages: [
      {
        name: 'walk',
        detail:
          'sweepBodySummaries — every body with a summary is recomputed and its next refresh recorded',
      },
    ],
  });
  try {
    let cursor: string | undefined;
    let isDone = false;
    let swept = 0;
    let scanned = 0;
    let pages = 0;
    // 24,953 bodies at 50 a page is ~500 pages, so the ceiling is a runaway guard rather than a
    // budget — it must sit above a full walk or the walk would silently stop half way.
    while (!isDone && pages < 2000) {
      const page: { cursor: string; isDone: boolean; swept: number; scanned: number } =
        await ctx.runMutation(
          internal.waterBodies.sweepBodySummaries,
          cursor === undefined ? {} : { cursor },
        );
      cursor = page.cursor;
      isDone = page.isDone;
      swept += page.swept;
      scanned += page.scanned;
      pages++;
    }
    await ctx.runMutation(internal.importRuns.finish, {
      runId,
      status: isDone ? 'succeeded' : 'failed',
      counts: [
        { name: 'scanned', value: scanned },
        { name: 'swept', value: swept },
        { name: 'pages', value: pages },
      ],
      ...(isDone ? {} : { error: `stopped at the ${pages}-page guard before the last page` }),
    });
    return { swept, pages };
  } catch (err) {
    await ctx.runMutation(internal.importRuns.finish, {
      runId,
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
      notes: ['Partial walk — re-run; every recompute is idempotent.'],
    });
    throw err;
  }
}

/**
 * The full walk, by hand: `pnpm exec convex run waterBodies:sweepAllBodySummaries`.
 *
 * The backfill for `bodySummaryRefreshes` (the hourly tick also runs it once on its own, on a
 * deployment with no `succeeded` walk), and the repair if the table is ever suspected of missing a
 * card. An action because it pages, and Convex allows exactly one paginated query per function —
 * the same constraint `regionStats:recompute` works around the same way.
 */
export const sweepAllBodySummaries = internalAction({
  args: {},
  handler: async (ctx): Promise<{ swept: number; pages: number }> => walkAllBodySummaries(ctx),
});

const sweepDueBodySummariesArgs = {};

/**
 * The cron entry point: refresh the cards that time has changed — **and only those.**
 *
 * Until the full walk has succeeded once on this deployment, cards written before
 * `bodySummaryRefreshes` existed have no row, and a due-only sweep would never age them out. So the
 * first tick walks everything (recording the run that marks the backfill done), a tick that finds
 * that walk still running — or failed within the last six hours — sweeps what is already due, and
 * every tick after a successful walk reads only due rows.
 *
 * (Its body is exported as `sweepDueBodySummariesHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function sweepDueBodySummariesHandler(ctx: ActionCtx): Promise<{
  mode: 'walk' | 'due';
  refreshed: number;
  batches: number;
  cronReport: CronReport;
}> {
  // What the tick changed (D400): a run only when it refreshed a card, its mode in
  // words, never a body's name.
  const report = (mode: 'walk' | 'due', refreshed: number, batches: number) => ({
    mode,
    refreshed,
    batches,
    cronReport: cronReportOf(
      ANALYTICS_COUNTS['sweep body summaries'],
      { refreshed, batches },
      {
        detail:
          mode === 'walk'
            ? 'Walked every body once, on a fresh deployment'
            : 'Refreshed the map cards that time changed',
      },
    ),
  });
  const state = await ctx.runQuery(internal.waterBodies.summaryBackfillState, {});
  if (state === 'needed') {
    const { swept, pages } = await walkAllBodySummaries(ctx);
    return report('walk', swept, pages);
  }
  let refreshed = 0;
  let batches = 0;
  let more = true;
  // The run's cutoff (D258): a card that fails is moved just past it, so the run tries it once.
  const cutoff = Date.now();
  // Each batch moves every row it read past `cutoff`, so this ends; the guard is for a bug, not a
  // budget — 200 batches is 10,000 cards due in one hour, fifty times today's whole set.
  while (more && batches < 200) {
    const batch: { refreshed: number; more: boolean } = await ctx.runMutation(
      internal.waterBodies.refreshDueBodySummaries,
      { cutoff },
    );
    refreshed += batch.refreshed;
    more = batch.more;
    batches++;
  }
  return report('due', refreshed, batches);
}

export const sweepDueBodySummaries = internalAction({
  args: sweepDueBodySummariesArgs,
  handler: sweepDueBodySummariesHandler,
});

/**
 * Named bodies, paged, for the destination seeding script (A06c §2.3a/§4).
 *
 * **Named only.** A curated destination has a name by definition, so the unnamed ~92% of the corpus
 * can never match one — and filtering here rather than in the script is the difference between the
 * loader reading a few thousand rows and reading all 24,953. Returns the small field set the matcher
 * actually reads: shipping polygons through would make this a hundred-megabyte pass for a job that
 * compares strings and one coordinate.
 */
export const listNamedForSeeding = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    // **A byte budget, not a row budget** — same reasoning as `sweepBodySummaries`. The projection
    // below is small, but `paginate` reads whole documents *before* it runs: a page of 1,000 bodies
    // drags 1,000 polygons through the 16 MB read cap to return a name and a coordinate. 200 is the
    // page size; the cheapness of the *return* value is a separate win and not a substitute.
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    const bodies = page.page
      .filter((body) => body.name !== undefined && isListed(body))
      .map((body) => ({
        _id: body._id,
        name: body.name,
        states: body.states,
        surfaceAreaSqM: body.surfaceAreaSqM,
        curatedBoost: body.curatedBoost,
        // Read by `seed-destinations --verify-imagery` so an operator's `off` doesn't get reported
        // as the area threshold's doing (A06e Workstream 4).
        satelliteImagery: body.satelliteImagery,
        interiorPoint: body.interiorPoint,
        representativePoint: body.representativePoint,
        centroid: body.centroid,
        bbox: body.bbox,
      }));
    return { bodies, cursor: page.continueCursor, isDone: page.isDone };
  },
});

// ── The merge's dev proof (B01-5d) ───────────────────────────────────────────────────────────────

/** Rows of one kind the census reads for one body, at most — past it, the kind says so. */
const CENSUS_CAP = 500;

/**
 * A geometry-facts row's own bookkeeping — its stale mark and its retry state — as against a fact it
 * holds (`computedAt` and everything computed).
 */
const GEO_MARKS = new Set([
  '_id',
  '_creationTime',
  'waterBodyId',
  'staleAt',
  'attempts',
  'errorClass',
  'parkedAt',
  'retriedAt',
  'checkedAt',
]);

/**
 * **A derived fact by meaning** (the dev proof's ruling, B01-5d): a fact never computed and one
 * computed over nothing say the same, so the census reads them alike — and a merge's round trip,
 * which recomputes what it touches, never differs from the state before on that alone. Three such
 * facts, each written where none stood by a recompute over nothing:
 *
 * - a body's `summary` (`recomputeBodySummary`): absent reads as the card over no reports and no
 *   hazards, `{ recentReportCount: 0, topHazardTypes: [] }` (its `updatedAt` a time, not a fact);
 * - a short name list with no names and not capped (`refreshBodyNames` inserts one): read as absent;
 * - a geometry-facts row holding only its marks (`markGeoStale` inserts one, owed its first
 *   computation either way): read as absent.
 *
 * Every other derived row starts absent only while it is unbuilt (a library row) or follows a rule
 * that gives the same answer both times (cells follow listing; a counter at zero reads as absent):
 * those stay compared strictly. `table` names the row's table; `null` means "read as absent".
 */
export function byMeaning(
  table: string,
  row: Record<string, unknown>,
): Record<string, unknown> | null {
  if (table === 'waterBodies') {
    const summary = row.summary as { recentReportCount?: number } | null | undefined;
    if (summary !== undefined && summary !== null) return row;
    return { ...row, summary: { recentReportCount: 0, topHazardTypes: [] } };
  }
  // A short name list, known by its shape (its table is named by its own module alone).
  if (Array.isArray(row.landmarks) && Array.isArray(row.bays) && typeof row.capped === 'boolean') {
    const empty = row.capped !== true && row.landmarks.length === 0 && row.bays.length === 0;
    return empty ? null : row;
  }
  if (table === 'bodyGeoFacts') {
    return Object.keys(row).every((k) => GEO_MARKS.has(k)) ? null : row;
  }
  return row;
}

/** `value` with every object's keys sorted, so two reads of the same state serialize identically. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/**
 * **The dev proof's census** (B01-5d, *The dev proof*): each body's own row and every row that hangs
 * off it — the children a merge moves (reports, hazards, bounties, known features, launches,
 * favorites, asks, place names, flags, bays, landmarks, skates) and the stored facts it recomputes
 * (cells, the shape row, the bays' cells, the short name list, the library rows, the geometry facts,
 * the report–bay join, its Inbox items) — as one canonical JSON string: rows sorted by id, keys
 * sorted. Run before a merge and after its unmerge, the two are `diff`ed with the round-trip test's
 * exclusions (`updatedAt`, `changedAt`, re-created favorites' ids). Read-only and bounded: each kind
 * to `CENSUS_CAP` rows a body, a kind past it marked `capped` — a census of a body that big proves
 * nothing, and says so.
 */
export const mergeProofCensus = internalQuery({
  args: { ids: v.array(v.id('waterBodies')) },
  handler: async (ctx, { ids }): Promise<string> => {
    const db = ctx.db;
    const out: Record<string, unknown> = {};
    for (const id of ids) {
      const kinds: Record<string, { rows: unknown[]; capped: boolean }> = {};
      const put = (name: string, rows: { _id: string }[]) => {
        kinds[name] = {
          rows: [...rows].sort((a, b) => (a._id < b._id ? -1 : 1)).slice(0, CENSUS_CAP),
          capped: rows.length > CENSUS_CAP,
        };
      };
      const n = CENSUS_CAP + 1;
      const reports = await db
        .query('reports')
        .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', id))
        .take(n);
      put('reports', reports);
      put(
        'hazards',
        await db
          .query('hazards')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'bounties',
        await db
          .query('bounties')
          .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'bodyFeatures',
        await db
          .query('bodyFeatures')
          .withIndex('by_water_body_active', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'putIns',
        await db
          .query('putIns')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'waterBodyFavorites',
        await db
          .query('waterBodyFavorites')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'waterBodyRequests',
        await db
          .query('waterBodyRequests')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'corpusPlaceNames',
        await db
          .query('corpusPlaceNames')
          .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'contentFlags',
        await db
          .query('contentFlags')
          .withIndex('by_target', (q) => q.eq('targetType', 'waterbody').eq('targetId', id))
          .take(n),
      );
      const bays = await db
        .query('waterBodySubAreas')
        .withIndex('by_parent', (q) => q.eq('waterBodyId', id))
        .take(n);
      put('waterBodySubAreas', bays);
      const bayCells: { _id: string }[] = [];
      for (const bay of bays.slice(0, CENSUS_CAP)) {
        bayCells.push(
          ...(await db
            .query('waterBodySubAreaCells')
            .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay._id))
            .take(64)),
        );
      }
      put('waterBodySubAreaCells', bayCells);
      put(
        'bodyLandmarks',
        await db
          .query('bodyLandmarks')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'gpsActivities',
        await db
          .query('gpsActivities')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      const joins: { _id: string }[] = [];
      for (const r of reports.slice(0, CENSUS_CAP)) {
        joins.push(
          ...(await db
            .query('reportSubAreas')
            .withIndex('by_report', (q) => q.eq('reportId', r._id))
            .take(16)),
        );
      }
      put('reportSubAreas', joins);
      put(
        'waterBodyCells',
        await db
          .query('waterBodyCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      // Its shape row (D359): goes and comes back with its cells.
      put(
        'waterBodyShapes',
        await db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      // The short list of names, read through its own module (the one that may name its table) —
      // one with no names reads as none (`byMeaning`).
      const names = await bodyNamesRow(ctx, id);
      const meant = names ? byMeaning('names', names as never) : null;
      put('bodyNames', meant ? [meant as { _id: string }] : []);
      put(
        'bodyLibraryRows',
        await db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .take(n),
      );
      put(
        'bodyGeoFacts',
        (
          await db
            .query('bodyGeoFacts')
            .withIndex('by_body', (q) => q.eq('waterBodyId', id))
            .take(n)
        ).filter((row) => byMeaning('bodyGeoFacts', row as never) !== null),
      );
      const items: { _id: string }[] = [];
      for (const key of [`drawn:${id}`, `access:${id}`]) {
        items.push(
          ...(await db
            .query('inboxItems')
            .withIndex('by_key', (q) => q.eq('key', key))
            .take(16)),
        );
      }
      put('inboxItems', items);
      const body = await db.get(id);
      out[id] = { body: body ? byMeaning('waterBodies', body as never) : null, ...kinds };
    }
    return JSON.stringify(canonical(out));
  },
});
