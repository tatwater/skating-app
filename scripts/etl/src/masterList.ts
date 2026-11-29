/**
 * **The master list, as a decision rather than a script** (A07a, second intake audit 2026-08-06).
 *
 * ## Why this file exists
 *
 * `merge.ts` was excluded from coverage as *"`main()` + `spawnSync` + the report"*, and by the time
 * the second audit reached it that description covered a 1,098-line file whose middle 300 lines
 * decided every row in the corpus: the order of the bay rule against the region clip, the GNIS rescue
 * that admits 306 bodies, the confidence claim assembly, and the emit stage. `mergeRules.ts` had been
 * extracted from it once already — and the extraction stopped at the *rules*, leaving the
 * **orchestration** untested, which is where the ordering bugs live.
 *
 * This is the rest of that extraction. The rule is the one the vitest config states: *if a file holds
 * a decision, extract the decision.* What remains in `merge.ts` is `osmium`, `ogr2ogr`, readline,
 * `writeFileSync` and the printed report; everything that decides whether a lake exists is here, pure,
 * and takes its inputs as arguments.
 *
 * ## The pipeline, in the order it runs, and why each step is where it is
 *
 * ```
 *  match     3 geometric lanes + the NAME lane            → pairs
 *  group     union-find over every pair                   → one group per lake
 *  merge     veto → class → name → geometry               → one body per group
 *  bay       an arm of a larger body becomes a SUB-AREA   → not a body at all
 *  region    the merged outline, against the five states  → out-of-region
 *  downstate NY below I-84 (D111)                         → not covered
 *  salt      inside water a catalog calls the sea       → refused (founder, no salt water)
 *  gnis      a gazetteer name, BEFORE the floor           → admits 306 bodies
 *  floor     D96's four admission rules                   → the corpus
 *  sweep     overlapping survivors                        → duplicate-candidate, queued
 * ```
 *
 * Every step's output is accounted for: `groups == bodies + subAreas + dropped`, asserted here rather
 * than printed, because the first audit found that the report's proudest claim ("every number
 * balances") held only from the grouping stage onward.
 */

import {
  belongsInCorpus,
  type ClaimSource,
  fetchOrigin,
  isNearMiss,
  mergeReviewReasons,
  nameDropWord,
  needsAttention,
  type ReconcileCandidate,
  type ReviewReason,
  reconcileOne,
  refusalFamily,
  sameName,
  scoreBody,
  settledClassDissent,
  settledWetlandDissent,
  type WaterBodyClass,
} from '@skating/core';
import { simplifyForStorage } from '@skating/core/polygonStorage';
import {
  attachGazetteerIds,
  type Boundary,
  bayParent,
  catalogIdsOf,
  cellsFor,
  classDissentSettled,
  DUPLICATE_SWEEP_MIN_IOU,
  type DuplicatePair,
  dropReason,
  type Feature,
  type GnisPoint,
  greatLakeMask,
  greatLakeParent,
  idFromKey,
  inDownstate,
  index,
  inRegion,
  inRegionFraction,
  isFreshwaterException,
  isTidalByElevation,
  isTidalCandidate,
  type Merged,
  mergeGroupWithReason,
  nameClaimsOf,
  nameMatchPairs,
  overlapDuplicates,
  overrideGeometryForContainedBays,
  polygonClaims,
  type RefusalReason,
  refereedDuplicatePairs,
  resolveGnisNames,
  SALT_MIN_CONTAINMENT,
  SQ_M_PER_ACRE,
  saltContainment,
  saltMask,
  statesFor,
  type TownLayer,
  Union,
} from './mergeRules';
import { toCanonicalBody } from './transform';
import type { CanonicalBody } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// What comes out
// ─────────────────────────────────────────────────────────────────────────────

/** A merged body that survived every filter, plus what we learned deciding that. */
export type KeptBody = Merged & {
  confidence: { name: string; polygon: string; cls: string };
  reviewReasons: ReviewReason[];
  inRegionFraction: number;
  /** The gazetteer's own Feature ID, where no catalog in the group asserted one (D105). */
  gnisIdFromGazetteer?: string | undefined;
  /** Other kept bodies this one overlaps — the duplicate sweep's finding. */
  duplicateOf?: string[] | undefined;
  /**
   * Every publisher's name for this water, winner first, each with every catalog publishing its
   * spelling (B01-7a) — see `nameClaimsOf`.
   */
  nameClaims: { source: ClaimSource; value: string; sources?: ClaimSource[] }[];
  /**
   * Every catalog's class for this water (B01-3d): what the Names tab shows per catalog — with the
   * catalog's own token (`nhd:fcode=46600`, the member's `sourceToken`) and that feature's area
   * (B01-7a), which the merge held and dropped before.
   */
  classClaims: ClassClaim[];
  /**
   * The catalogs that **refused** this water outright while another classed it (B01-7a): each
   * refusing member's own token and area, at most {@link CLASS_REFUSALS_MAX}. `[]` when none refused.
   * Kept only in the run stats before; stored now so the Contested lane can read which catalog
   * refused, with what token (D307).
   */
  classRefusals: ClassRefusal[];
};

/** One catalog's class for a body, as the merge kept it (B01-7a: with its token and area). */
export type ClassClaim = {
  source: ClaimSource;
  value: WaterBodyClass;
  token: string;
  areaSqM: number;
};

/**
 * One catalog's outright refusal of a body another catalog classed (B01-7a) — and on what basis
 * (B01-7b, D330): `catalog`, the catalog's own class refused it; `name`, our name rule refused the
 * catalog's copy for `word` while the catalog itself was silent (`token` is then its plain tag).
 */
export type ClassRefusal = {
  source: ClaimSource;
  token: string;
  areaSqM: number;
  basis: 'catalog' | 'name';
  word?: string;
};

/**
 * A refusing member's basis: `name` when the ladder's token is our name rule's drop (`name:…` with
 * no class — the catalog was silent), with the word `NAME_DROP` matched in its name; else `catalog`.
 */
export function basisOf(m: Pick<Feature, 'token' | 'name'>): Pick<ClassRefusal, 'basis' | 'word'> {
  if (!m.token.startsWith('name:')) return { basis: 'catalog' };
  const word = nameDropWord(m.name);
  return { basis: 'name', ...(word !== undefined ? { word } : {}) };
}

/**
 * The refusals kept on one body — the schema's "at most eight, as the class claims". A group is a
 * handful of features; one refused by more than eight would be a chained merge, and its first eight
 * say as much as all of them.
 */
export const CLASS_REFUSALS_MAX = 8;

/** The absorbed features kept on one body — the import's `MAX_ABSORBED_FEATURES` (D310). */
export const ABSORBED_FEATURES_MAX = 32;

/**
 * The members the merge folded into `k` (`absorbedIds`), as the record carries them (D310): each one's
 * catalog, its id exactly as `absorbed.ndjson` names it (`refOf` splits `${source}:${id}` at the first
 * colon, so the id is the member's own), and its area — the first {@link ABSORBED_FEATURES_MAX}.
 */
export function absorbedFeaturesOf(
  k: Pick<KeptBody, 'members' | 'absorbedIds'>,
): { source: ClaimSource; externalId: string; areaSqM: number }[] {
  const absorbed = new Set(k.absorbedIds);
  return k.members
    .filter((m) => absorbed.has(`${m.source}:${m.id}`))
    .slice(0, ABSORBED_FEATURES_MAX)
    .map((m) => ({ source: m.source, externalId: m.id, areaSqM: m.areaSqM }));
}

/**
 * A bay that is an arm of a body we keep — **a sub-area, not a body** (founder, 2026-08-06).
 *
 * Carries the parent's *catalog* ids rather than a Convex id, because the loader resolves the
 * parent the same way `importCanonical` resolves anything else: by the ids on the record. It also
 * carries its own ids, so a bay promoted to a body later (or demoted from one) is traceable.
 */
export interface SubAreaCandidate {
  key: string;
  name: string;
  parentKey: string;
  parentIds: { osmId?: string; nhdId?: string; threeDhpId?: string; gnisId?: string };
  areaSqM: number;
  polygon: Merged['polygon'];
  bbox: Merged['bbox'];
  sources: string[];
}

/** A group that did not become a body, named rather than counted. */
export interface DroppedBody {
  key: string;
  name: string;
  cls: string;
  acres: number;
  /** The stage that refused it — a `RefusalReason`, a region cut, or a floor rule. */
  reason: string;
  sources: string[];
}

export interface LaneStats {
  matched: number;
  ambiguous: number;
  none: number;
  nearMiss: number;
  /**
   * The targets geometry could not separate — **named, not just counted**.
   *
   * An `ambiguous` verdict writes no pair, so the target stays a singleton group and enters the
   * corpus as a body distinct from the one it may well be a duplicate of.
   */
  ambiguousIds: string[];
}

export interface MasterListStats {
  features: number;
  groups: number;
  refused: Map<RefusalReason, number>;
  refusedSamples: Map<RefusalReason, string[]>;
  outOfRegion: number;
  belowI84: number;
  saltWater: number;
  /**
   * Of the salt refusals, how many the **elevation referee** took rather than the spatial veto.
   *
   * Counted apart because the two are different instruments answering the same question: one is a
   * federal estuary polygon covering the body, the other is a 1 m DEM reading at its interior point.
   * A single `saltWater` total could not say which moved, and they move for different reasons — the
   * first when a catalog redraws, the second when the corpus does.
   */
  tidalByElevation: number;
  subAreas: number;
  gnisNamed: number;
  gnisRescued: number;
  droppedByFloor: Map<string, number>;
  confidence: { name: Map<string, number>; cls: Map<string, number>; polygon: Map<string, number> };
  queue: Map<string, number>;
  queued: number;
  backlog: number;
  duplicatePairs: number;
  /**
   * Bodies **one catalog explicitly refused and another explicitly classified** — measured,
   * because nothing else can see them (second audit, 2026-08-06).
   *
   * `chooseClass` lets a real class beat a drop, and that rule is load-bearing: it is the 123-body
   * rescue the whole merge exists for, where OSM tags a body `wetland=marsh` and NHD calls the same
   * polygon `LakePond`. But it also means an *explicit* disagreement resolves silently — and
   * `scoreBody` cannot flag it either, because a refusal contributes `cls: null` and the scorer only
   * sees the non-null claims. So the two catalogs contradicting each other outright is currently
   * the one conflict that reaches nobody.
   *
   * The fixture is **Lac Saint-François**, 87,927 acres of the St. Lawrence on the NY/Québec border:
   * OSM tags it `water=lake` (and `salt=no`), 3DHP publishes it as `featuretype = 1 River`. It is in
   * the corpus as a `lakePond`, and it is the third-largest body in it.
   *
   * Counted rather than queued, deliberately, and that is D96's own discipline applied again: NHD
   * drops 43% of its reservoirs by FCODE (sewage treatment, settling, cooling), so promoting this to
   * a review reason without knowing the volume could bury the queue. Measure, then decide.
   */
  classDissent: number;
  /**
   * The dissents our own rules deliberately overrule — `flowing` and `engineered`. See
   * `settledClassDissent`. Counted rather than queued, and watched: a sharp move here means a
   * catalog changed shape, the same tripwire `settledWetland` provides one layer up.
   */
  classDissentSettled: number;
  /**
   * Of `classDissentSettled`, the ones only D330 settles: our own name rule refused a catalog's copy
   * and every catalog that classed it agrees on still water (`settledNameDrop`). 0 before B01-7b.
   */
  classDissentSettledByName: number;
  /**
   * The dissents nobody has ruled on — **the ones that become a review reason.**
   *
   * This is the number the queue is sized by, and the reason the split was worth doing: 354 rows of
   * "two catalogs disagree" is not workable, where the residue after subtracting the known
   * patterns is.
   */
  classDissentUnsettled: number;
  classDissentSamples: string[];
  /**
   * `classDissent`, **split by which catalog code did the refusing** (A07a-2, founder 2026-08-08).
   *
   * The count above says 354 bodies are contested and nothing more, which is not enough to decide
   * whether they belong in a review queue. The class-conflict queue met exactly this problem and was
   * settled exactly this way: joining every one of its 652 rows to the NHD FTYPE behind it split
   * them into **520 where the federal catalog says LakePond and OSM says wetland** — the 123-body
   * rescue, settled rather than contested — and **132 where the federal catalog is the dissenter**,
   * which are real. 652 → 162.
   *
   * Keyed `<refusing sourceToken> → <class kept>`, because both halves matter: NHD dropping 43% of
   * its reservoirs by FCODE is a systematic property of *that code*, and a queue built without
   * knowing which codes are systematic buries the cases that are not.
   */
  classDissentByToken: Map<string, number>;
  /**
   * Every flagged duplicate pair with its IoU — the input to the `RECONCILE_MIN_IOU` question.
   *
   * 287 of the surviving pairs sit at 0.30–0.49, below the 0.5 merge bar and above this sweep's
   * 0.3. Whether that band is *one lake drawn twice* or *a bay beside its parent* is the open
   * question, and it cannot be answered from a count. See `DuplicatePair`.
   */
  duplicatePairList: DuplicatePair[];
  /**
   * Groups where a federal open-water class beat an OSM `wetland` tag — **resolved rather than
   * queued**, and counted here because it is (founder, 2026-08-07).
   *
   * 520 of run 6's 652 `class-conflict` rows, measured by joining every one to its NHD FTYPE. See
   * `settledWetlandDissent`: this is the 123-body rescue, and asking a moderator to confirm it 520
   * times is the 1,437-row mistake `RECONCILABLE_CLASS_PAIRS` already had to undo once.
   *
   * **The number is the point.** If it moves sharply between runs, a catalog has changed under us
   * — and the original 123-body deletion went unnoticed precisely because the rule that caused it
   * left no count behind.
   */
  settledWetland: number;
  /**
   * Bays kept as bodies because their parent is a **Great Lake we deliberately do not carry**.
   *
   * Eleven on run 6, and they are not marginal: Chaumont Bay is 9,169 acres and Black River Bay
   * 4,455. See `greatLakeParent`. Counted rather than silent because the number is a direct
   * consequence of the choice not to store Erie and Ontario — if it ever moves, that choice moved.
   */
  greatLakeArms: number;
  /**
   * Kept bodies with **at least one member** a still-water name rescued from a flowing refusal
   * (founder, 2026-08-09) — see `classifyWaterBody`'s rung 2.
   *
   * Counted for the reason the 123-body wetland deletion went unnoticed for a year: the rule that
   * changes a corpus has to leave a number behind.
   *
   * ⚠ **This is not the number of bodies the rung added, and the first run proved the gap is
   * large.** It counted **46** while the corpus grew by **13**: in the other 33 groups a *different*
   * member already carried a class, so the body existed either way and the rescue only changed how
   * it was classified. Both numbers are worth having and they answer different questions — this one
   * is "how often does the rung fire", the manifest delta is "what did it cost the corpus" — but
   * reading this one as the second is the misleading-denominator shape this campaign keeps
   * correcting. The honest headline is the delta.
   *
   * Detected from the member's own tokens rather than by re-deciding the name: the rung is the only
   * way a member can carry a `name:` token **and** a flowing `sourceToken`, because the ordinary
   * name-keyword rung fires on silence and silence is never `flowing`.
   */
  stillWaterRescued: number;
  stillWaterRescuedSamples: string[];
  /**
   * Lakes re-drawn from the catalog that contains their own named bay — **D92's per-lake
   * `geometrySource` override, applied on evidence** (founder, 2026-08-07).
   *
   * D92 settled OSM as the default on a *tie-break* (63.2% of lakes scored identically; OSM won for
   * the cheaper pipeline) and asked for an override *"where the default loses by a margin"*. A
   * polygon that contains a named arm of the lake, against one that does not, is that margin.
   *
   * Counted and sampled because a silently changed outline is the one thing this must not be.
   */
  geometryOverridden: number;
  geometryOverriddenSamples: string[];
  /**
   * GNIS ids the gazetteer supplied to features that carried none — **before** the lanes ran.
   *
   * The number matters because it is the precondition for `RECONCILE_MIN_IOU_WITH_GNIS`, a bar
   * `reconcile.ts` recorded as having *"fired zero times"*. If this is 0, the 0.3 bar is dead again
   * and every pair it would have merged is back in the duplicate queue. See `attachGazetteerIds`.
   */
  gazetteerIdsAttached: number;
  lanes: { label: string; stats: LaneStats }[];
  nameLane: { pairs: number; ambiguous: string[] };
  matcher: { onlyNhd: number; onlyDhp: number; nhdHits: number; dhpHits: number };
}

export interface MasterList {
  bodies: KeptBody[];
  subAreas: SubAreaCandidate[];
  dropped: DroppedBody[];
  stats: MasterListStats;
}

/** Samples kept per refusal reason. Enough to recognize a pattern, small enough for a run row. */
export const REFUSAL_SAMPLE_CAP = 5;
/** Samples of the one conflict nothing else can see. See `MasterListStats.classDissent`. */
export const CLASS_DISSENT_SAMPLE_CAP = 10;
/** Samples of lakes re-drawn by D92's override. Small — the whole set is single digits. */
export const GEOMETRY_OVERRIDE_SAMPLE_CAP = 10;
/** Samples kept per lane of targets geometry could not separate. Each is a possible duplicate. */
export const AMBIGUOUS_SAMPLE_CAP = 10;
/** Samples of bodies a still-water name rescued from a flowing refusal. */
export const STILL_WATER_SAMPLE_CAP = 10;

// ─────────────────────────────────────────────────────────────────────────────
// Matching
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How much two features from the **same** catalog must overlap before we call them one lake.
 *
 * ## Why a same-source lane exists at all
 *
 * The three geometric lanes are `3dhp→nhd`, `osm→nhd` and `osm→3dhp`. Nothing matched OSM against
 * itself, and OSM is the one catalog that routinely publishes a lake twice: a multipolygon
 * **relation** and its own outer **way** are both tagged, both valid, and both arrive as features.
 * Neither cross-catalog lane can see it, so where NHD carries no counterpart — which is the normal
 * case for wetland — both halves shipped as separate corpus rows.
 *
 * Measured on the 2026-08-09 corpus, `overlapDuplicates` (exhaustive over the kept set) found **37
 * OSM–OSM pairs, 18 of them at IoU ≥ 0.6, two at IoU 1.000**, every one of them wetland. `Mud Pond
 * Swamp` was in the corpus twice.
 *
 * ## Why the bar is 0.9 and not `RECONCILE_MIN_IOU`
 *
 * Cross-catalog overlap is two independent publishers agreeing about a shoreline, which is real
 * evidence. **Same-catalog overlap is not** — it is one publisher's data disagreeing with itself,
 * and the innocent explanation (a chain of ponds, a bay tagged separately, a reservoir over its
 * river) is at least as likely as the duplicate. So this lane is deliberately not tuned to catch as
 * many as possible: it collapses only what is mechanically certain and leaves the rest in the review
 * queue, where a same-source overlap has always belonged (founder, 2026-08-09).
 *
 * At 0.9 two features share nine tenths of their area. A relation and its outer ring score 1.000; a
 * bay against its parent, or two neighbors in a chain, are far below it — `RECONCILE_MIN_IOU`'s own
 * docstring puts a bay "typically well under 0.3 of its parent".
 *
 * ⚠ **`minIouWithGnis` must be raised with it, and that is not cosmetic.** `decideMatch` lowers the
 * bar to `RECONCILE_MIN_IOU_WITH_GNIS` (0.3) whenever both sides assert the same GNIS id — sound for
 * two catalogs, and actively wrong here: two OSM features sharing a GNIS id are most often a lake
 * and its own named arm, both tagged with the place name. Leaving that bar at 0.3 would merge
 * exactly the pairs this lane is built to leave alone.
 */
export const SAME_SOURCE_MIN_IOU = 0.9;

/** What a lane may override about the matcher. */
export interface MatchLaneOptions {
  /** The overlap bar. Defaults to `RECONCILE_MIN_IOU`. */
  minIou?: number;
  /** The bar when both sides assert one GNIS id. Defaults to `RECONCILE_MIN_IOU_WITH_GNIS`. */
  minIouWithGnis?: number;
  /**
   * Drop the target from its own candidate set — required whenever `targets` and `candidates` are
   * the same array, or every feature matches itself at IoU 1.0 and the lane returns nothing else.
   */
  excludeSelf?: boolean;
  /**
   * Targets between progress reports. Defaults to `LANE_PROGRESS_EVERY`.
   *
   * Exists because a 20,000-target cadence is unreachable from a test — the callback is dead code as
   * far as any fixture is concerned, and "never invoked" and "broken" look identical from here.
   */
  progressEvery?: number;
  /** Called once per target: the run logger's beat, counted by {@link beatEvery} (D341). */
  onTarget?: () => void;
}

/**
 * Items between the beats a long loop offers the run logger. Its own clock decides whether a beat
 * reports (at most once a minute), so this only bounds the cost of building the label.
 */
export const BEAT_EVERY = 250;

/**
 * A counter offering `beat` a label — `stage 2: OSM ↔ NHD · 12,000 of 40,000` — every
 * {@link BEAT_EVERY} items. With no `beat` it is a no-op, which keeps this module pure: the merge
 * passes its run logger in, a test passes a spy.
 */
export function beatEvery(
  beat: ((label: string) => void) | undefined,
  label: string,
  total: number,
): () => void {
  if (beat === undefined) return () => undefined;
  let n = 0;
  return () => {
    if (++n % BEAT_EVERY === 0) {
      beat(`${label} · ${n.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`);
    }
  };
}

/**
 * Targets between progress lines. A lane walks tens of thousands of features against a spatial grid
 * and takes minutes; silence for that long reads as a hang.
 */
export const LANE_PROGRESS_EVERY = 20_000;

/** Match every feature in `targets` against `candidates`, returning id→id pairs and a tally. */
export function matchLane(
  targets: readonly Feature[],
  candidates: readonly Feature[],
  onProgress?: (done: number, total: number) => void,
  options: MatchLaneOptions = {},
): {
  pairs: [string, string][];
  stats: LaneStats;
  iou: Map<string, number>;
  grid: Map<string, Feature[]>;
} {
  const grid = index(candidates);
  const pairs: [string, string][] = [];
  const iou = new Map<string, number>();
  const stats: LaneStats = { matched: 0, ambiguous: 0, none: 0, nearMiss: 0, ambiguousIds: [] };
  // A same-source lane is symmetric: a↔b is found once from each side. The union-find would absorb
  // the repeat harmlessly, but `stats.matched` and the reported pair list would both read double.
  const seenPairs = new Set<string>();
  const reconcileOptions = {
    ...(options.minIou !== undefined ? { minIou: options.minIou } : {}),
    ...(options.minIouWithGnis !== undefined ? { minIouWithGnis: options.minIouWithGnis } : {}),
  };
  const progressEvery = options.progressEvery ?? LANE_PROGRESS_EVERY;
  let done = 0;
  for (const target of targets) {
    if (++done % progressEvery === 0) onProgress?.(done, targets.length);
    options.onTarget?.();
    const nearby = new Map<string, Feature>();
    for (const cell of cellsFor(target.bbox)) {
      for (const c of grid.get(cell) ?? []) nearby.set(c.id, c);
    }
    if (options.excludeSelf) nearby.delete(target.id);
    if (nearby.size === 0) {
      stats.none++;
      continue;
    }
    const outcome = reconcileOne(
      target,
      [...nearby.values()] as unknown as ReconcileCandidate[],
      reconcileOptions,
    );
    if (outcome.verdict === 'matched') {
      const canonical =
        target.id < outcome.id ? `${target.id}|${outcome.id}` : `${outcome.id}|${target.id}`;
      if (seenPairs.has(canonical)) continue;
      seenPairs.add(canonical);
      stats.matched++;
      pairs.push([target.id, outcome.id]);
      iou.set(`${target.id}|${outcome.id}`, outcome.iou);
    } else if (outcome.verdict === 'ambiguous') {
      stats.ambiguous++;
      if (stats.ambiguousIds.length < AMBIGUOUS_SAMPLE_CAP) {
        stats.ambiguousIds.push(
          `${target.id} ↔ ${outcome.candidates
            .slice(0, 3)
            .map((c) => `${c.id}@${c.iou.toFixed(2)}`)
            .join(' / ')}`,
        );
      }
    } else {
      stats.none++;
      if (isNearMiss(outcome)) stats.nearMiss++;
    }
  }
  return { pairs, stats, iou, grid };
}

// ─────────────────────────────────────────────────────────────────────────────
// The master list
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Decimal places in an elevation-archive key — **must match `COORDINATE_KEY_PLACES`** in
 * `scripts/lake-depth/src/epqs.ts`, which is what wrote the archive.
 *
 * Restated rather than imported because the two packages do not depend on each other, and a lookup
 * that silently misses is the failure mode here: every candidate would come back `undefined` and the
 * referee would quietly do nothing at all. `merge.ts` asserts the archive resolves for a known body
 * before the run starts, so a drift fails loudly instead.
 */
export const ELEVATION_KEY_PLACES = 5;

/** The archive key for a body's interior point — the same point `toCanonicalBody` stores. */
export function elevationKeyFor(polygon: Merged['polygon']): string {
  const point = fetchOrigin(polygon);
  if (point === null) return '';
  return `${point.lat.toFixed(ELEVATION_KEY_PLACES)},${point.lng.toFixed(ELEVATION_KEY_PLACES)}`;
}

export interface MasterListInput {
  osm: readonly Feature[];
  nhd: readonly Feature[];
  dhp: readonly Feature[];
  gnisGrid: Map<string, GnisPoint[]>;
  boundaryGrid: Map<string, Boundary[]>;
  downstate: readonly Boundary[];
  /**
   * 3DEP elevation by coordinate key — the tidal referee's evidence (D104 archive).
   *
   * Optional, and an empty map is a legitimate state: a merge run with no archive present simply
   * gets no elevation referee and falls back to the spatial salt veto alone. That is the honest
   * degradation — better than refusing to run, and better than pretending a missing reading means
   * "not tidal", which is what a default would do.
   */
  elevation?: ReadonlyMap<string, number>;
  /**
   * The **town layer** is deliberately not here: `statesFor` runs in `emitCanonicalBodies`, where
   * the record is built, and nothing in the admission decision reads a state code. Passing a layer
   * this function never consults would read as though it did.
   */
  log?: (message: string) => void;
  /**
   * The run logger's beat (D341): offered a label at each stage and every {@link BEAT_EVERY} items
   * of each long loop, so a merge that never flushed stays visibly alive. Optional, like `log`.
   */
  beat?: (label: string) => void;
}

/**
 * Three catalogs in, one master list out.
 *
 * Pure: every input is data and the only side effect is the optional `log`. That is what lets the
 * ordering — which is where this pipeline's bugs have all lived — be pinned by a fixture test rather
 * than discovered in a twenty-minute run.
 */
export function buildMasterList(input: MasterListInput): MasterList {
  const { gnisGrid, boundaryGrid, downstate } = input;
  const elevation = input.elevation ?? new Map<string, number>();
  const log = input.log ?? (() => undefined);
  const beat = input.beat;
  /** A stage's line, which is also a beat. */
  const stage = (label: string) => {
    log(label);
    beat?.(label);
  };

  // ── Stage 0: the gazetteer settles the IDS, before anything matches ───────
  //
  // **Ids only, never names** — the naming lane still runs after the merge, where its ambiguity rule
  // can compare bodies rather than features. See `attachGazetteerIds` for why the two halves cannot
  // run at the same time, and for the 126 pairs the old ordering cost.
  beat?.('stage 0: GNIS ids from the gazetteer');
  const osmIds = attachGazetteerIds(input.osm, gnisGrid);
  const nhdIds = attachGazetteerIds(input.nhd, gnisGrid);
  const dhpIds = attachGazetteerIds(input.dhp, gnisGrid);
  const osm = osmIds.features;
  const nhd = nhdIds.features;
  const dhp = dhpIds.features;
  const gazetteerIdsAttached = osmIds.attached + nhdIds.attached + dhpIds.attached;
  log(
    `stage 0: ${gazetteerIdsAttached.toLocaleString()} GNIS ids attached from the gazetteer ` +
      '(the 0.3 matching bar is now reachable)',
  );

  // ── Stage 1–3: the geometric lanes ────────────────────────────────────────
  // The federal pair first: 3DHP re-publishes NHD across the whole Northeast, so collapsing them
  // before either meets OSM is what keeps `independentVoices` from counting one source twice.
  stage('stage 1: NHD ↔ 3DHP…');
  const federal = matchLane(dhp, nhd, (d, t) => log(`  3dhp→nhd: ${d} / ${t}`), {
    onTarget: beatEvery(beat, 'stage 1: NHD ↔ 3DHP', dhp.length),
  });
  stage('stage 2: OSM ↔ NHD…');
  const osmNhd = matchLane(osm, nhd, (d, t) => log(`  osm→nhd: ${d} / ${t}`), {
    onTarget: beatEvery(beat, 'stage 2: OSM ↔ NHD', osm.length),
  });
  stage('stage 3: OSM ↔ 3DHP…');
  const osmDhp = matchLane(osm, dhp, (d, t) => log(`  osm→3dhp: ${d} / ${t}`), {
    onTarget: beatEvery(beat, 'stage 3: OSM ↔ 3DHP', osm.length),
  });

  // ── Stage 3b: OSM against itself, at a much higher bar ────────────────────
  //
  // The lane the first three could not cover. A multipolygon relation and its own outer way are one
  // lake published twice, and no cross-catalog lane sees it when NHD carries no counterpart —
  // which is the normal case for wetland, and every pair this found is wetland. See
  // `SAME_SOURCE_MIN_IOU` for why the bar is 0.9 rather than 0.5, and why the GNIS bar moves with it.
  stage('stage 3b: OSM ↔ OSM (same-source duplicates)…');
  const osmSelf = matchLane(osm, osm, (d, t) => log(`  osm→osm: ${d} / ${t}`), {
    minIou: SAME_SOURCE_MIN_IOU,
    minIouWithGnis: SAME_SOURCE_MIN_IOU,
    excludeSelf: true,
    onTarget: beatEvery(beat, 'stage 3b: OSM ↔ OSM', osm.length),
  });
  log(`  ${osmSelf.pairs.length.toLocaleString()} same-source pair(s) collapse into one body`);

  // ── Stage 4: the name lane ────────────────────────────────────────────────
  // What the area-ratio ceiling cannot reach. See `nameMatchPairs` — overlap is still required, so a
  // Mud Pond in Maine can never match a Mud Pond in New York.
  stage('stage 4: OSM ↔ NHD by name…');
  const geometricallyMatched = new Set(osmNhd.pairs.map(([a]) => a));
  const named = nameMatchPairs(osm, osmNhd.grid, geometricallyMatched, sameName);
  log(`  ${named.pairs.length.toLocaleString()} name matches the geometry bar had refused`);

  // ── Our own error rate, measured ──────────────────────────────────────────
  //
  // 3DHP and NHD are the same polygons here, so an OSM body that one lane matched and the other
  // missed is **our** matcher erring — the only false-negative estimate available without
  // hand-labeling.
  //
  // **Both sides must be restricted to dual-published features, and only one of them was** (second
  // audit, 2026-08-06). The first version of this measured 15.53% and was corrected to restrict the
  // NHD side to features 3DHP also publishes — but left the 3DHP side unrestricted, so every OSM
  // body matching a 3DHP feature **NHD has no counterpart for** was counted as our error when it is
  // 3DHP's coverage. The asymmetry showed in the output and was the giveaway: 7 one way against 512
  // the other, over two catalogs that are the same data.
  const dualPublishedNhd = new Set(federal.pairs.map(([, nhdId]) => nhdId));
  const dualPublishedDhp = new Set(federal.pairs.map(([dhpId]) => dhpId));
  const eligible = new Set(
    osmNhd.pairs.filter(([, nhdId]) => dualPublishedNhd.has(nhdId)).map(([a]) => a),
  );
  const dhpHits = new Set(
    osmDhp.pairs.filter(([, dhpId]) => dualPublishedDhp.has(dhpId)).map(([a]) => a),
  );
  const onlyNhd = [...eligible].filter((a) => !dhpHits.has(a)).length;
  const onlyDhp = [...dhpHits].filter((a) => !eligible.has(a)).length;

  // ── Grouping ──────────────────────────────────────────────────────────────
  const iou = new Map([...federal.iou, ...osmNhd.iou, ...osmDhp.iou, ...osmSelf.iou]);
  const union = new Union();
  // **The refereed pairs join alongside the lanes' own**, not as a later correction. Nine pairs the
  // 2.4M soundings confirmed are one lake drawn twice — see `REFEREED_DUPLICATES` for why the
  // threshold did NOT move with them. Joining here means the class, name and geometry rules see one
  // group and decide its content normally; the table asserts identity and nothing else.
  const refereed = refereedDuplicatePairs();
  for (const [a, b] of [
    ...federal.pairs,
    ...osmNhd.pairs,
    ...osmDhp.pairs,
    ...osmSelf.pairs,
    ...named.pairs,
    ...refereed,
  ]) {
    union.join(a, b);
  }
  log(`  ${refereed.length} refereed duplicate pair(s) joined on sounding evidence`);

  const all = [...osm, ...nhd, ...dhp];
  // **The three id namespaces must not collide**, and nothing used to say so. They happen not to
  // today — `way/…`, an NHD GUID or bare numeric, and 3DHP's `I…` — but `Union`, the group map and
  // the IoU map all share one flat string space, so a future source whose ids look like another's
  // would chain unrelated lakes with no error at all.
  const byId = new Map<string, Feature>();
  for (const f of all) {
    const clash = byId.get(f.id);
    if (clash && clash.source !== f.source) {
      throw new Error(
        `id namespace collision: ${f.source}:${f.id} and ${clash.source}:${clash.id} share one id`,
      );
    }
    byId.set(f.id, f);
  }
  const groups = new Map<string, Feature[]>();
  for (const f of all) {
    const root = union.find(f.id);
    const g = groups.get(root);
    if (g) g.push(f);
    else groups.set(root, [f]);
  }
  log(
    `grouped ${all.length.toLocaleString()} features into ${groups.size.toLocaleString()} bodies`,
  );

  // ── The salt mask ─────────────────────────────────────────────────────────
  // Built from features already in memory: the federal lanes carry SeaOcean / Estuary / Ocean rows
  // with `cls: null` rather than dropping them, which is what makes this free.
  const salt = saltMask([...nhd, ...dhp]);
  const saltGrid = index(salt);
  log(`  ${salt.length} federal salt-water polygons for the tidal veto`);

  // ── Merge ─────────────────────────────────────────────────────────────────
  const stats: MasterListStats = {
    features: all.length,
    groups: groups.size,
    refused: new Map(),
    refusedSamples: new Map(),
    outOfRegion: 0,
    belowI84: 0,
    saltWater: 0,
    tidalByElevation: 0,
    subAreas: 0,
    gnisNamed: 0,
    gnisRescued: 0,
    droppedByFloor: new Map(),
    confidence: { name: new Map(), cls: new Map(), polygon: new Map() },
    queue: new Map(),
    queued: 0,
    backlog: 0,
    duplicatePairs: 0,
    classDissent: 0,
    classDissentSettled: 0,
    classDissentSettledByName: 0,
    classDissentUnsettled: 0,
    classDissentSamples: [],
    classDissentByToken: new Map(),
    duplicatePairList: [],
    settledWetland: 0,
    greatLakeArms: 0,
    stillWaterRescued: 0,
    stillWaterRescuedSamples: [],
    geometryOverridden: 0,
    geometryOverriddenSamples: [],
    gazetteerIdsAttached,
    lanes: [
      { label: '3dhp→nhd', stats: federal.stats },
      { label: 'osm→nhd', stats: osmNhd.stats },
      { label: 'osm→3dhp', stats: osmDhp.stats },
      // Reported beside the others so `matched` here is directly comparable — and so a run where it
      // drops to zero says the lane stopped firing, rather than saying nothing at all.
      { label: `osm→osm @${SAME_SOURCE_MIN_IOU}`, stats: osmSelf.stats },
    ],
    nameLane: { pairs: named.pairs.length, ambiguous: named.ambiguous },
    matcher: { onlyNhd, onlyDhp, nhdHits: eligible.size, dhpHits: dhpHits.size },
  };
  const dropped: DroppedBody[] = [];

  const describe = (members: readonly Feature[], name: string, cls: string, areaSqM: number) => ({
    key: members[0] ? `${members[0].source}:${members[0].id}` : '(empty)',
    name,
    cls,
    acres: Math.round(areaSqM / SQ_M_PER_ACRE),
    sources: members.map((m) => `${m.source}:${m.id}`),
  });

  const merged: Merged[] = [];
  const mergeBeat = beatEvery(beat, 'merging groups', groups.size);
  for (const members of groups.values()) {
    mergeBeat();
    const { body, reason } = mergeGroupWithReason(members);
    if (body !== null) {
      merged.push(body);
      continue;
    }
    const refusal = reason ?? 'empty';
    stats.refused.set(refusal, (stats.refused.get(refusal) ?? 0) + 1);
    const bucket = stats.refusedSamples.get(refusal) ?? [];
    const first = members[0];
    if (bucket.length < REFUSAL_SAMPLE_CAP) {
      const acres = Math.round((first?.areaSqM ?? 0) / SQ_M_PER_ACRE);
      bucket.push(
        `${first?.source}:${first?.id} ${first?.name || '(unnamed)'} ${acres}ac [${members
          .map((f) => f.sourceToken)
          .join(',')}]`,
      );
      stats.refusedSamples.set(refusal, bucket);
    }
    dropped.push({
      ...describe(members, first?.name ?? '', 'refused', first?.areaSqM ?? 0),
      reason: refusal,
    });
  }

  // ── Phase 01: the geographic cuts ──────────────────────────────────────────
  //
  // Split from the admission floor below so the gazetteer can be resolved over the whole surviving
  // set at once — see `resolveGnisNames`. A name decides admission, so it has to be settled before
  // the floor, and it cannot be settled body-by-body.
  const survivors: {
    group: Merged;
    cls: WaterBodyClass;
    bayWithoutParent: boolean;
    parent: Merged | undefined;
  }[] = [];
  const kept: KeptBody[] = [];
  /** Bodies whose class dissent nothing explains — they become a review reason after the sweep. */
  const unsettledDissent = new Set<string>();
  /**
   * What each survivor needs in order to have its review reasons computed — held **beside** the
   * bodies rather than on them, because `duplicate-candidate` cannot be decided until the whole
   * surviving set exists, and stashing scratch fields on a record that is about to be serialized is
   * how a `_scores` key ends up in the corpus.
   */
  const pending = new Map<
    string,
    {
      scores: Parameters<typeof mergeReviewReasons>[0]['confidence'];
      bayWithoutParent: boolean;
      bayParentKey?: string;
    }
  >();
  // ── D92's per-lake override, on evidence ──────────────────────────────────
  //
  // Before anything asks which lake a bay belongs to, correct the lakes we are drawing from the
  // wrong catalog: a stored outline that excludes its own named arm, where a member outline
  // contains it. Runs *first* so every later stage — the bay rule, the region clip, the floor, the
  // emit — reads one outline, and the loader clips against the same one the parent test accepted.
  const regeometried = overrideGeometryForContainedBays(merged);
  stats.geometryOverridden = regeometried.length;
  stats.geometryOverriddenSamples = regeometried
    .slice(0, GEOMETRY_OVERRIDE_SAMPLE_CAP)
    .map((m) => `${m.name} ${m.from}→${m.to} (contains ${m.bay})`);
  if (regeometried.length > 0) {
    log(`  ${regeometried.length} lake(s) re-drawn from the catalog that contains their own bay`);
  }

  // The bay rule needs the whole merged set, so it runs here rather than in the classifier.
  const bayGrid = index(merged.filter((m) => m.cls !== 'bay'));
  // **The parents we deliberately do not carry.** Built from the same features already in memory as
  // `saltMask`, and for the mirror reason: the Great Lakes are refused as bodies but their geometry
  // still answers a question. See `greatLakeMask`.
  const greatLakes = greatLakeMask([...nhd, ...dhp]);
  const greatLakeGrid = index(greatLakes);
  log(`  ${greatLakes.length} Great Lake polygons for the arm rule`);

  const vetoBeat = beatEvery(beat, 'the region, salt and bay rules', merged.length);
  for (const group of merged) {
    vetoBeat();
    let cls = group.cls;
    // A bay is an arm OF something. With a parent it is a sub-area (A02); without one we cannot
    // support the claim at all, so it is demoted and queued — Half Moon Cove is the fixture.
    const parent = cls === 'bay' ? bayParent(group, bayGrid) : undefined;
    // **A bay whose only parent is a Great Lake keeps the class and stays a body** (founder,
    // 2026-08-07). It is not parentless — its parent is one we chose not to carry, and demoting
    // Chaumont Bay's 9,169 acres to `unclassified` records our storage decision as a fact about the
    // water. Checked only when `bayParent` found nothing, so an arm of a real corpus body is still a
    // sub-area and this can never outrank that.
    const greatLake =
      cls === 'bay' && parent === undefined ? greatLakeParent(group, greatLakeGrid) : undefined;
    if (greatLake !== undefined) stats.greatLakeArms++;
    const bayWithoutParent = cls === 'bay' && parent === undefined && greatLake === undefined;
    // **A named bay with no parent stays a bay, and stays a BODY** (founder, 2026-08-07).
    //
    // It used to be demoted to `unclassified`, on the reasoning that without a parent we cannot
    // support the claim. But the claim a *name* makes is its own: `Paugus Bay` is 1,241 acres of
    // named water on Winnipesaukee that no catalog draws inside anything, and storing it as
    // `unclassified` records our matching failure as a fact about the lake. Unnamed, we have nothing
    // to go on and the demotion stands.
    //
    // ⚠ It is still queued `bay-without-parent`. Keeping the class is not the same as claiming to
    // know what it is an arm of.
    if (bayWithoutParent && group.name.length === 0) cls = 'unclassified';

    // The region clip, applied to the merged body rather than to a lane.
    if (!inRegion(group, boundaryGrid)) {
      stats.outOfRegion++;
      dropped.push({
        ...describe(group.members, group.name, cls, group.areaSqM),
        key: group.key,
        reason: 'out-of-region',
      });
      continue;
    }

    // In one of our five states and still not ours — D111.
    if (inDownstate(group, downstate)) {
      stats.belowI84++;
      dropped.push({
        ...describe(group.members, group.name, cls, group.areaSqM),
        key: group.key,
        reason: 'ny-below-i84',
      });
      continue;
    }

    // **No salt water** (founder, 2026-08-06). Asked spatially rather than by group membership,
    // because the token veto only fires when the federal estuary polygon lands in the group — and
    // one estuary against forty OSM coves never does. See `saltContainment`.
    // The allow-list is checked first and reads the *merged* name, so a body NHD leaves unnamed is
    // still rescued by whichever catalog named it. See `FRESHWATER_ALLOW_LIST` — two lakes dammed
    // above a tidal inlet of the same name, which no threshold can separate from the salt ponds
    // sitting either side of them.
    // **The elevation referee, for what the federal polygons cannot see** (founder, 2026-08-08).
    //
    // The spatial veto above asks "is this body inside water a federal catalog calls the sea",
    // which settles 941 bodies and says nothing about the ones those polygons never cover — Salt
    // Bay, The Pool at Biddeford, 100 Acre Cove. Tested against 4,794 `NHDArea` polygons, only 3
    // hit. So the second question is one no catalog had to answer: **how high is it?** Tidal water
    // is at sea level by definition; Paugus Bay is a 153 m arm of Winnipesaukee.
    //
    // Runs after the containment test, because containment is the stronger claim — a federal
    // estuary polygon covering the body is direct evidence, where elevation is an inference from a
    // DEM. Both are gated on the same allow-list.
    const tidal =
      !isFreshwaterException(group.name) && isTidalCandidate(group.members, cls)
        ? isTidalByElevation(elevationKeyFor(group.polygon), elevation)
        : undefined;
    if (tidal === true) stats.tidalByElevation++;

    if (
      !isFreshwaterException(group.name) &&
      (tidal === true || saltContainment(group, saltGrid) >= SALT_MIN_CONTAINMENT)
    ) {
      stats.saltWater++;
      stats.refused.set('salt-water', (stats.refused.get('salt-water') ?? 0) + 1);
      const bucket = stats.refusedSamples.get('salt-water') ?? [];
      if (bucket.length < REFUSAL_SAMPLE_CAP) {
        bucket.push(
          `${group.key} ${group.name || '(unnamed)'} ${Math.round(group.areaSqM / SQ_M_PER_ACRE)}ac`,
        );
        stats.refusedSamples.set('salt-water', bucket);
      }
      dropped.push({
        ...describe(group.members, group.name, cls, group.areaSqM),
        key: group.key,
        // Named apart from the containment refusal: one is a federal polygon covering the body,
        // the other is a DEM reading. If either count moves sharply, they moved for different
        // reasons and a single `salt-water` label could not say which.
        reason: tidal === true ? 'salt-water-elevation' : 'salt-water',
      });
      continue;
    }

    survivors.push({ group, cls, bayWithoutParent, parent });
  }

  // ── Phase 02a: the gazetteer, resolved across ALL survivors at once ─────────
  //
  // **GNIS runs BEFORE the floor**, and that ordering is the whole point of the lane: D96 admits a
  // named wetland at five acres and refuses an unnamed one under fifty, so a gazetteer name does not
  // relabel a body — it decides whether the body exists.
  //
  // **And it resolves globally, which is why the loop is split in two.** Asked per body, the lane's
  // ambiguity rule only caught *many points → one body*; the mirror case let one point in a cluster
  // of ponds name each of them independently, and the run found **963 GNIS ids on more than one body
  // under the same name** — six different ponds all called "Twinings Pond". See `resolveGnisNames`.
  beat?.('naming from the gazetteer');
  const gnisNames = resolveGnisNames(
    survivors.filter((s) => s.group.name.length === 0).map((s) => s.group),
    gnisGrid,
  );

  // ── Phase 03: the admission floor, and what survives it ────────────────────
  const floorBeat = beatEvery(beat, 'the admission floor', survivors.length);
  for (const { group, cls, bayWithoutParent, parent } of survivors) {
    floorBeat();
    let name = group.name;
    let namedByGnis = false;
    let gnisIdFromGazetteer: string | undefined;
    if (name.length === 0) {
      const found = gnisNames.get(group.key);
      if (found !== undefined && found.name.length > 0) {
        name = found.name;
        gnisIdFromGazetteer = found.featureId;
        namedByGnis = true;
        stats.gnisNamed++;
        if (!belongsInCorpus({ name: '', surfaceAreaSqM: group.areaSqM, type: cls })) {
          stats.gnisRescued++;
        }
      }
    }

    if (!belongsInCorpus({ name, surfaceAreaSqM: group.areaSqM, type: cls })) {
      // `name`, not `group.name` — the refusal was decided against the GNIS-augmented name.
      const reason = dropReason({ name, cls, areaSqM: group.areaSqM });
      stats.droppedByFloor.set(reason, (stats.droppedByFloor.get(reason) ?? 0) + 1);
      dropped.push({
        ...describe(group.members, name, cls, group.areaSqM),
        key: group.key,
        reason,
      });
      continue;
    }

    // See `MasterListStats.stillWaterRescued`. Counted after the floor, so the number is bodies in
    // the corpus rather than features that happened to be rescued and then dropped for size.
    if (
      group.members.some(
        (m) =>
          m.cls !== null &&
          m.token.startsWith('name:') &&
          refusalFamily(m.sourceToken) === 'flowing',
      )
    ) {
      stats.stillWaterRescued++;
      if (stats.stillWaterRescuedSamples.length < STILL_WATER_SAMPLE_CAP) {
        stats.stillWaterRescuedSamples.push(
          `${group.key} ${name} ${Math.round(group.areaSqM / SQ_M_PER_ACRE)}ac → ${cls}`,
        );
      }
    }

    // Each member's own token and area ride on its claim (B01-7a): the token is the catalog's
    // (`sourceToken`), not the ladder's, since the board names what the catalog published.
    const classClaims: ClassClaim[] = group.members
      .filter((m) => m.cls !== null)
      .map((m) => ({
        source: m.source,
        value: m.cls as WaterBodyClass,
        token: m.sourceToken,
        areaSqM: m.areaSqM,
      }));
    // The refusing members, kept rather than tallied (B01-7a, D307): the dissent stats below count
    // them; the body now carries them.
    // Each with its basis (B01-7b, D330): a refusal our own name rule made says so, with its word.
    const classRefusals: ClassRefusal[] = group.members
      .filter((m) => m.cls === null)
      .slice(0, CLASS_REFUSALS_MAX)
      .map((m) => ({ source: m.source, token: m.sourceToken, areaSqM: m.areaSqM, ...basisOf(m) }));
    // Counted before `scoreBody` swallows it — see `MasterListStats.settledWetland`.
    if (settledWetlandDissent(classClaims)) stats.settledWetland++;
    const scores = scoreBody({
      names: [
        ...group.members.filter((m) => m.name).map((m) => ({ source: m.source, value: m.name })),
        ...(namedByGnis ? [{ source: 'gnis' as ClaimSource, value: name }] : []),
      ],
      polygons: polygonClaims(group, iou),
      classes: classClaims,
      depths: [],
    });
    for (const k of ['name', 'cls', 'polygon'] as const) {
      stats.confidence[k].set(scores[k], (stats.confidence[k].get(scores[k]) ?? 0) + 1);
    }
    if (needsAttention(scores)) stats.backlog++;
    // One catalog refused this outright while another named a class. See `classDissent`.
    if (group.members.some((m) => m.cls === null) && group.members.some((m) => m.cls !== null)) {
      stats.classDissent++;
      // **Triaged, not just counted** (founder, 2026-08-08). 354 rows is a number, not a queue —
      // nobody can work it without knowing which are our own rules firing correctly. `flowing` is
      // the impoundment case D96 already settles in our favor; `engineered` is NHD dropping 43% of
      // its reservoirs by purpose code. What is left is a contradiction nobody has ruled on.
      const refusals = group.members
        .filter((m) => m.cls === null)
        .map((m) => ({ token: m.sourceToken, ...basisOf(m) }));
      // Our own name rule's refusals, settled where the catalogs agree it is still water (D330).
      const settled = classDissentSettled({ refusals, bodyName: name, classClaims });
      if (settled && !settledClassDissent(refusals.map((r) => r.token))) {
        stats.classDissentSettledByName++;
      }
      if (settled) stats.classDissentSettled++;
      else {
        stats.classDissentUnsettled++;
        unsettledDissent.add(group.key);
      }
      // **Which code refused, not just that something did.** A count cannot distinguish "NHD drops
      // 43% of its reservoirs by FCODE" — systematic, settled, and no business in a queue — from a
      // catalog genuinely contradicting another about what a body is. Tallied per refusing token
      // so the split is a measurement rather than a guess, exactly as the class-conflict queue's
      // 652 → 162 was arrived at.
      for (const refuser of group.members.filter((m) => m.cls === null)) {
        const key = `${refuser.sourceToken} → ${cls}`;
        stats.classDissentByToken.set(key, (stats.classDissentByToken.get(key) ?? 0) + 1);
      }
      if (stats.classDissentSamples.length < CLASS_DISSENT_SAMPLE_CAP) {
        stats.classDissentSamples.push(
          `${group.key} ${name || '(unnamed)'} ${Math.round(group.areaSqM / SQ_M_PER_ACRE)}ac ` +
            `kept ${cls}, refused by [${group.members
              .filter((m) => m.cls === null)
              .map((m) => m.sourceToken)
              .join(',')}]`,
        );
      }
    }

    kept.push({
      ...group,
      cls,
      name,
      confidence: { name: scores.name, polygon: scores.polygon, cls: scores.cls },
      // Filled in after the sweep below, which needs the whole surviving set.
      reviewReasons: [],
      gnisIdFromGazetteer,
      // The losing names, kept. `namedByGnis` rather than `name`, so the gazetteer is only credited
      // where it actually supplied the name rather than where it merely agreed with a catalog.
      nameClaims: nameClaimsOf(group.members, namedByGnis ? name : undefined),
      classClaims,
      classRefusals,
      inRegionFraction: inRegionFraction(group, boundaryGrid),
    });
    pending.set(group.key, {
      scores,
      bayWithoutParent,
      ...(parent ? { bayParentKey: parent.key } : {}),
    });
  }

  // ── Bays become sub-areas, but only of a parent that survived ─────────────
  //
  // A bay whose parent was itself refused — out of region, or salt — has nothing to be an arm of, so
  // it falls back to the no-parent branch: demoted and queued, exactly as if the grid had never found
  // one. Emitting a sub-area pointing at a body the loader will never create is the one outcome that
  // must not happen, because it fails at load time rather than here.
  const keptKeys = new Set(kept.map((k) => k.key));
  const bodies: KeptBody[] = [];
  const subAreas: SubAreaCandidate[] = [];
  const byKey = new Map(kept.map((k) => [k.key, k]));
  for (const body of kept) {
    const state = pending.get(body.key);
    const parentKey = state?.bayParentKey;
    if (parentKey === undefined || !keptKeys.has(parentKey)) {
      if (parentKey !== undefined && state) {
        // The parent did not survive: this is a bay without a parent after all — so it takes the
        // **same** branch as one whose parent was never found, rather than a stricter one.
        //
        // ⚠ It used to demote unconditionally, which contradicted the rule twenty lines up: a named
        // bay the grid never found a parent for keeps `bay` (the Paugus Bay call, founder
        // 2026-08-07), while a named bay whose parent was found and *then* refused — for being out
        // of region, tidal, or under the floor — was relabeled `unclassified`. Those are the same
        // epistemic position, "a named arm of something we do not carry", and the answer was being
        // decided by which way the parent happened to die.
        //
        // Unnamed, we still have nothing to go on and the demotion stands.
        if (body.name.length === 0) body.cls = 'unclassified';
        state.bayWithoutParent = true;
      }
      bodies.push(body);
      continue;
    }
    const parent = byKey.get(parentKey);
    subAreas.push({
      key: body.key,
      name: body.name,
      parentKey,
      parentIds: catalogIdsOf(parent?.members ?? [], parent?.gnisIdFromGazetteer),
      areaSqM: body.areaSqM,
      // **Simplified, like every other geometry we store** (D48) — and this was emitting the raw
      // source outline. A sub-area's polygon is a stored render payload under the same ~5 m rule and
      // the same 8,192-element cap as a body's, so the artifact was wrong on its own terms; it also
      // made the loader's clip run at full resolution against a parent that is, by construction, one
      // of the largest bodies in the corpus. Spencer Bay against Moosehead timed the mutation out at
      // its 1-second limit.
      polygon: simplifyForStorage(body.polygon),
      bbox: body.bbox,
      sources: body.members.map((m) => `${m.source}:${m.id}`),
    });
    stats.subAreas++;
  }

  // ── The duplicate sweep ───────────────────────────────────────────────────
  const duplicates = overlapDuplicates(bodies, DUPLICATE_SWEEP_MIN_IOU, sameName);
  stats.duplicatePairs = duplicates.pairs.length;
  stats.duplicatePairList = duplicates.pairs;
  for (const body of bodies) {
    const overlaps = duplicates.byKey.get(body.key);
    if (overlaps) body.duplicateOf = overlaps;
    const state = pending.get(body.key);
    if (state === undefined) throw new Error(`no pending state for kept body ${body.key}`);
    body.reviewReasons = mergeReviewReasons({
      confidence: state.scores,
      bayWithoutParent: state.bayWithoutParent,
      sameSourceDuplicate: body.sameSourceDuplicate,
      overlapDuplicate: overlaps !== undefined,
      classDissent: unsettledDissent.has(body.key),
    });
    if (body.reviewReasons.length > 0) {
      stats.queued++;
      for (const r of body.reviewReasons) stats.queue.set(r, (stats.queue.get(r) ?? 0) + 1);
    }
  }

  // ── The balance the first audit found missing in the middle ───────────────
  //
  // The lane ledgers assert `seen == kept + dropped` and the emit stage asserts
  // `kept == emitted + emitFailed`. Between them sat the stage that makes every admission decision,
  // and it asserted nothing: a `continue` added anywhere in the loop above would have removed lakes
  // from the corpus and from the report at the same time, which is precisely the shape of failure
  // that cannot be noticed from a summary.
  const accounted = bodies.length + subAreas.length + dropped.length;
  if (accounted !== groups.size) {
    throw new Error(
      `master list does not balance: ${bodies.length} bodies + ${subAreas.length} sub-areas + ` +
        `${dropped.length} dropped = ${accounted}, against ${groups.size} groups`,
    );
  }

  return { bodies, subAreas, dropped, stats };
}

// ─────────────────────────────────────────────────────────────────────────────
// The emit stage
// ─────────────────────────────────────────────────────────────────────────────

/** A partner's catalog ids, as `CanonicalBody.duplicateOf` carries them (B01-7b). */
export type PartnerIds = { osmId?: string; nhdId?: string; threeDhpId?: string };

/** The most partners a record names: a duplicate group is at most six bodies (the import's cap). */
export const DUPLICATE_OF_MAX = 6;

/** A kept body's catalog ids as a partner names them: the ids the import stores, never GNIS. */
export function partnerIdsOf(k: Pick<KeptBody, 'members' | 'gnisIdFromGazetteer'>): PartnerIds {
  const { osmId, nhdId, threeDhpId } = catalogIdsOf(k.members, k.gnisIdFromGazetteer);
  return {
    ...(osmId ? { osmId } : {}),
    ...(nhdId ? { nhdId } : {}),
    ...(threeDhpId ? { threeDhpId } : {}),
  };
}

/**
 * **The sweep's partners as catalog ids** (B01-7b, GR3): each key in `duplicateOf` that names a kept
 * body with at least one catalog id, in the sweep's order, at most {@link DUPLICATE_OF_MAX}. `[]`
 * when the body overlaps none — the merge's answer, which the import tells from *not recorded*.
 */
export function duplicateOfIds(
  k: Pick<KeptBody, 'duplicateOf'>,
  idsByKey: ReadonlyMap<string, PartnerIds>,
): PartnerIds[] {
  const out: PartnerIds[] = [];
  for (const key of k.duplicateOf ?? []) {
    const ids = idsByKey.get(key);
    if (ids === undefined || Object.keys(ids).length === 0) continue;
    out.push(ids);
    if (out.length === DUPLICATE_OF_MAX) break;
  }
  return out;
}

export interface EmitResult {
  emitted: CanonicalBody[];
  emittedKeys: Set<string>;
  failures: Map<string, number>;
  failureKeys: string[];
}

/** Bodies named when the geometry transform refused them. */
export const EMIT_FAILURE_SAMPLE_CAP = 10;

/**
 * Turn kept bodies into the records `importCanonical` stores.
 *
 * Separate from `buildMasterList` only so the two can be read apart; it is called immediately after
 * and is covered by the same fixture test, because the wire contract — which fields reach Convex — is
 * exactly what the first audit found broken (`states` was emitted, declared, and absent from the
 * validator, so every batch would have been rejected).
 */
export function emitCanonicalBodies(
  kept: readonly KeptBody[],
  towns: TownLayer,
  /** The run logger's beat (D341), offered every {@link BEAT_EVERY} bodies. */
  beat?: (label: string) => void,
): EmitResult {
  const emitted: CanonicalBody[] = [];
  const emittedKeys = new Set<string>();
  const failures = new Map<string, number>();
  const failureKeys: string[] = [];
  const emitBeat = beatEvery(beat, 'emitting bodies', kept.length);
  // Each kept body's catalog ids, so a record names its overlap partners by the ids the import
  // resolves them by (B01-7b, D320) — never by the master list's keys, which Convex doesn't store.
  const idsByKey = new Map(kept.map((k) => [k.key, partnerIdsOf(k)]));
  for (const k of kept) {
    emitBeat();
    try {
      const record = toCanonicalBody({
        source: k.geometrySource as 'osm' | 'nhd' | '3dhp',
        // The arrival key stays the id of whichever catalog drew the outline, so the existing
        // contour tile stamps keep resolving through one more campaign (D93).
        externalId: idFromKey(k.key),
        name: k.name,
        type: k.cls,
        geometry: k.polygon,
        geometrySource: k.geometrySource as 'osm' | 'nhd' | '3dhp',
        // **Measured on the source geometry, which is the number the floor was decided on.**
        sourceAreaSqM: k.areaSqM,
        inRegionFraction: k.inRegionFraction,
        confidence: k.confidence as never,
        reviewReasons: k.reviewReasons,
        nameClaims: k.nameClaims,
        classClaims: k.classClaims,
        classRefusals: k.classRefusals,
        absorbedFeatures: absorbedFeaturesOf(k),
        duplicateOf: duplicateOfIds(k, idsByKey),
        ...catalogIdsOf(k.members, k.gnisIdFromGazetteer),
      });
      emitted.push({
        ...record,
        // **The region rule's answer (D266), on the outline the import stores** — the one the
        // geometry facts measure, so the record's states and the console's towns come from the same
        // shoreline (the source outline can put a near-threshold body on the other side of 25 m).
        // Always present: `[]` is out of region, which the import refuses to insert, and
        // `toCanonicalBody` drops an empty list — which the loader would refuse as "no states".
        states: statesFor({ polygon: record.polygon, bbox: record.bbox }, towns),
      });
      emittedKeys.add(k.key);
    } catch (err) {
      // A body whose geometry defeats the transform is one body, not the run.
      const reason = err instanceof Error ? err.message.slice(0, 60) : String(err);
      failures.set(reason, (failures.get(reason) ?? 0) + 1);
      if (failureKeys.length < EMIT_FAILURE_SAMPLE_CAP) failureKeys.push(k.key);
    }
  }
  return { emitted, emittedKeys, failures, failureKeys };
}
