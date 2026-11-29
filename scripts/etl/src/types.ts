/**
 * Shared ETL types: the raw OSM feature shape `osmium export` emits, and the canonical
 * body record the transform produces (mirroring `waterBodies.importCanonical`).
 */

import type { BBox, LatLng, WaterBodyClass } from '@skating/core';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';

/**
 * Properties of a water feature exported by `osmium export -a type,id` (see README): the OSM
 * tags flat (`natural`, `water`, `name`, …) plus the `@type`/`@id` attributes we key
 * `externalId` on. `@id` is numeric in osmium's output; we accept a string too, defensively.
 */
export type OsmWaterProperties = Record<string, unknown> & {
  '@type'?: string;
  '@id'?: number | string;
};

/**
 * A water feature from the convert stage. osmium normalizes every area to a `MultiPolygon`
 * (and we accept a `Polygon` too), but the geometry is typed as the full `Geometry` union so
 * the transform can *defensively* reject anything non-area at runtime — this is raw OSM.
 */
export type OsmWaterFeature = Feature<Geometry, OsmWaterProperties>;

/**
 * A canonical OSM body ready for `waterBodies.importCanonical`. Mirrors that mutation's
 * `canonicalBody` validator exactly — `source` is always `'osm'` this phase (rivers/NHD later).
 */
export interface CanonicalBody {
  /**
   * Which catalog this record arrived from. **No longer half the upsert key** (A07a / D93) — the
   * ids below are — but still stored, because "where did this row come from" is a real question.
   */
  source: 'osm' | 'nhd' | '3dhp';
  /**
   * The arrival key, retained through one full campaign because the A06b contour tiles are stamped
   * with it and D93 retires it only once every consumer reads `waterBodyKey`.
   */
  externalId: string;
  /**
   * **What this lake is, in each catalog that knows it** — the actual upsert key. At least one
   * must be present or `importCanonical` refuses the record rather than inventing an identity.
   */
  osmId?: string;
  nhdId?: string;
  threeDhpId?: string;
  /** Proposes candidates, never decides identity — 92 GNIS ids fan out across several NHD bodies. */
  gnisId?: string;
  /** Whose outline `polygon` is (D92); absent means "the same as `source`". */
  geometrySource?: 'osm' | 'nhd' | '3dhp' | 'user';
  /**
   * The states this body is in — the merge's region rule (D266, `statesFor`), always present on a
   * merged record: `[]` is out of region. Absent means the producer never decided, and the loader
   * refuses the file (the OSM lane leaves it unset, and there is no `--state` tag any more).
   */
  states?: string[];
  name: string;
  type: WaterBodyClass;
  polygon: Polygon | MultiPolygon;
  bbox: BBox;
  centroid: LatLng;
  surfaceAreaSqM: number;
  /**
   * The area the **admission decision** was made on — the source geometry, before simplification.
   *
   * `surfaceAreaSqM` above is measured from the stored polygon, because that is what we draw. The
   * floor is applied to the source, because that is the more accurate measure. The two differ by well
   * under a percent, and that was enough to matter: `pruneBelowAreaFloor` reads the *stored* number,
   * so a body admitted at 1.0001 acres and stored at 0.9999 was added by every import and deleted by
   * every prune — the exact drift the "one floor, in core" rule exists to prevent, arriving through
   * the one door it did not cover.
   */
  sourceAreaSqM?: number;
  /**
   * What share of the outline lies inside our five states, in `[0, 1]` (A07a audit).
   *
   * The region clip admits on a **single** in-region vertex, which is what keeps Beau Lake — most of
   * which is in Québec. The cost is that the corpus holds bodies that are mostly somewhere else and
   * nothing said so. Recorded, not acted on: it is the number a future rule would be set against.
   */
  inRegionFraction?: number;
  /**
   * How well corroborated each attribute is (D110) — `high` / `medium` / `low` / `none`.
   *
   * Computed by `@skating/core`'s `scoreBody` and, until the A07a audit, **discarded**: the merge
   * tallied the distribution into three lines of terminal output and stored nothing, so a fully
   * tested core module had no consumer and the review queue it feeds could never be opened.
   */
  confidence?: { name: string; polygon: string; cls: string };
  /**
   * Why this body wants a human — `class-conflict`, `name-conflict`, `bay-without-parent`,
   * `same-source-duplicate`. Empty is the normal case and is omitted rather than stored empty.
   */
  reviewReasons?: string[];
  /**
   * **Every publisher's name for this water, the losers included** (A07a).
   *
   * `chooseName` stores one by authority (`gnis > nhd > 3dhp > osm`) and, until now, the merge threw
   * the rest away — which cost 463 bodies their local name and left them unsearchable under it, the
   * fixture being Auburn's water supply stored as NHD's `The Basin` while OSM calls it `Lake
   * Auburn`. The claims carry their source because that is what a moderator picking between them
   * needs to know, and because a moderator's own choice is stored as one with `source: 'user'`.
   *
   * `sources` (B01-7a): every catalog publishing the spelling, `source` (the top-ranked) first — so
   * the Name conflicts lane can say three catalogs agree. Stored only from the campaign that first
   * carries it; no backfill can recover it.
   */
  nameClaims?: { source: string; value: string; sources?: string[] }[];
  /**
   * Every catalog's class for this water (B01-3d), stored for the Names tab's per-catalog lines —
   * with the catalog's own token (`nhd:fcode=46600`) and that feature's area (B01-7a).
   */
  classClaims?: { source: string; value: string; token?: string; areaSqM?: number }[];
  /**
   * **The catalogs that refused this water outright** while another classed it (B01-7a): each
   * refusing feature's own token (`osm:natural=water`) and area. The merge emits it on every record,
   * `[]` when none refused, so the import can tell "none" from "not recorded" (absent). Read by the
   * Contested as water lane (D307); the merge kept it only in its run stats before.
   */
  classRefusals?: {
    source: string;
    token: string;
    areaSqM?: number;
    /**
     * Why it was refused (B01-7b, D330): `catalog`, the catalog's own class; `name`, our name rule
     * refused the catalog's copy for `word` (`pit`, `brook`) while the catalog was silent — `token`
     * is then the catalog's plain tag. Absent on a record from before it was emitted.
     */
    basis?: 'catalog' | 'name';
    word?: string;
  }[];
  /**
   * **The features the merge folded into this body** as one catalog's duplicates (B01-7a, D310):
   * each absorbed member's catalog, its id as `absorbed.ndjson` names it (`refOf`), and its area —
   * at most 32 (`masterList.ABSORBED_FEATURES_MAX`). The merge emits it on every record, `[]` when
   * the body absorbed nothing, so the import replaces a stale list; absent only from a record that
   * can't know (the OSM-only lane's), and the import then keeps what is stored.
   */
  absorbedFeatures?: { source: string; externalId: string; areaSqM: number }[];
  /**
   * **The merge's overlap partners** (B01-7b, D320): each other kept body the duplicate sweep found
   * overlapping this one, as that body's catalog ids (`catalogIdsOf`, the ids the import stores) — so
   * the import resolves the pair by `by_osm_id` / `by_nhd_id` / `by_three_dhp_id`, whichever batch
   * the partner loads in. The merge emits it on every record, `[]` when none; absent is an older
   * loader's record, and the import keeps what is stored.
   */
  duplicateOf?: { osmId?: string; nhdId?: string; threeDhpId?: string }[];
  /**
   * A point genuinely inside the water (A06c) — see `waterBodies.interiorPoint`. Absent only when
   * the geometry has no locatable interior, which is a body the transform is about to skip anyway.
   */
  interiorPoint?: LatLng;
  /**
   * Derived shape stats (A06c Workstream 1), measured on the **pre-simplification** geometry per
   * D85. Each is independently optional: a degenerate ring costs one field, not the feature.
   */
  shorelineM?: number;
  longAxisM?: number;
  longAxisBearingDeg?: number;
  shortAxisM?: number;
  fetchProfileM?: number[];
}

/**
 * A depth carried opportunistically off an OSM `depth` / `maxdepth` tag (A06a rung 7), shaped for
 * `waterBodies.importDepths` — which keys on `source` + `externalId`, exactly what we have here.
 *
 * Kept **separate from `CanonicalBody`** rather than folded into it, because the two have different
 * ladders: `importCanonical` overwrites its field list every run (upstream OSM is authoritative for a
 * name and a shoreline), while a depth must go through the D68 ladder and lose to every better source.
 * Two streams, two mutations, one pass over the same input.
 */
export interface OsmDepthRecord {
  source: 'osm';
  externalId: string;
  meanDepthM?: number;
  meanDepthSource?: 'osm_tag';
  maxDepthM?: number;
  maxDepthSource?: 'osm_tag';
}
