/**
 * **Which page each run kind lists on** (B01-8d, the founder's fork 1 ruling): one exhaustive table,
 * keyed by every `importRuns.kind`, so a kind added without naming its page fails the Convex
 * package's guard (`runListings.test.ts` there holds this table's keys to `IMPORT_RUN_KINDS`, which
 * core can't import).
 *
 * **What it says today (B01-8d-1):** the thirteen corpus kinds (B01-7c added `mention_counts`) list
 * under Machinery › Corpus — exactly `CORPUS_RUN_KINDS`, which `importRuns.listedInOf` reads, so the two can't disagree — and every
 * other kind is still seen only on the old `/admin/imports` page (`'imports'`). B01-8d-2 retires that
 * page and narrows this table to {@link RunListing}: `standing_rollover` and `admin_areas` move to
 * Corpus, everything else to Enrichment (the archive fetches, the mirrors and the summary backfill
 * with an *archive* or *derived* chip), `listedIn` widens to match, and `listedInOf` reads this
 * table instead of `CORPUS_RUN_KINDS`.
 *
 * A campaign's own pass (a row with a parent) lists on no page: it draws inside its campaign.
 */

/** A Machinery page a run lists on. Enrichment's rows arrive in B01-8d-2. */
export type RunListing = 'corpus' | 'enrichment';

/** Where a kind's runs can be seen: a Machinery page, or (until B01-8d-2) the old imports page. */
export type RunPage = RunListing | 'imports';

/** Every `importRuns.kind` and the page its runs list on. */
export const RUN_LISTING: Readonly<Record<string, RunPage>> = {
  // Corpus: `CORPUS_RUN_KINDS`, the campaign and what shapes which bodies exist.
  corpus_campaign: 'corpus',
  region_masks: 'corpus',
  corpus_merge: 'corpus',
  canonical_water: 'corpus',
  sub_area_seed: 'corpus',
  landmark_match: 'corpus',
  landmark_seed: 'corpus',
  floor_prune: 'corpus',
  standing_seed: 'corpus',
  absorbed_retire: 'corpus',
  dedup_resolve: 'corpus',
  seed_destinations: 'corpus',
  // The email mention counts (B01-7c, GR29): a derived run by hand about the corpus's names, never a
  // campaign pass — it lists on Corpus with no pass, as `seed_destinations` does.
  mention_counts: 'corpus',
  // Seen only on `/admin/imports` until B01-8d-2 lists them.
  standing_rollover: 'imports',
  admin_areas: 'imports',
  osm_depths: 'imports',
  lake_depth: 'imports',
  elevation: 'imports',
  wind_climate: 'imports',
  bathymetry_coverage: 'imports',
  bathymetry_join: 'imports',
  bathymetry_build: 'imports',
  bathymetry_tiles: 'imports',
  access_parking: 'imports',
  access_put_ins: 'imports',
  region_stats: 'imports',
  body_summary_backfill: 'imports',
  raw_archive: 'imports',
  r2_mirror: 'imports',
  // The summer aerial's stages (B05): no Machinery page yet; where they list is B01-8d-2's call
  // (Enrichment as *derived*, or with Imagery, since they write no body).
  aerial_select: 'imports',
  aerial_tiles: 'imports',
  aerial_assemble: 'imports',
};

/** A kind's page, or `null` for a kind this table doesn't name (own keys only: never `toString`). */
export function pageOfKind(kind: string): RunPage | null {
  return Object.hasOwn(RUN_LISTING, kind) ? (RUN_LISTING[kind] as RunPage) : null;
}
