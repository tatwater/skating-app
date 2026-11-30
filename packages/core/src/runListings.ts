/**
 * **Which page each run kind lists on** (B01-8d, D351; the founder's fork 1 ruling): one exhaustive
 * table, keyed by every `importRuns.kind`, so a kind added without naming its page fails the Convex
 * package's guard (`runListings.test.ts` there holds this table's keys to `IMPORT_RUN_KINDS`, which
 * core can't import). The old imports page retired with B01-8d-2, so every kind names one of the
 * Machinery pages runs list on.
 *
 * - **Corpus**: the campaign and what shapes which bodies exist and where they stand —
 *   `CORPUS_RUN_KINDS` (the campaign's passes, and the email mention counts, B01-7c), and the season's standing rollover and the TIGER
 *   areas load, which sit beside `standing_seed` and the region masks (fork 1 (a)).
 * - **Enrichment**: everything else — the loaders that add facts to a body after the campaign, and
 *   the leftovers under a chip ({@link chipOfKind}): the archive fetches and the R2 mirrors
 *   (*archive*) and the map summary backfill (*derived*).
 * - **Summer aerial** (B05-3, D365; the founder, 2026-11-29: *"B for now, maybe C eventually"*):
 *   the summer aerial's three stage kinds, listed on their own Machinery entry, where each build is
 *   drawn whole from its stage rows (core's `aerialBuild`). They sat on Enrichment under *derived*
 *   from 2026-11-28 until then.
 *
 * A campaign's own pass (a row with a parent) lists on no page: it draws inside its campaign
 * ({@link listingOf}).
 */

/** A Machinery page a run lists on. */
export type RunListing = 'corpus' | 'enrichment' | 'aerial';

/** Every `importRuns.kind` and the page its runs list on. */
export const RUN_LISTING: Readonly<Record<string, RunListing>> = {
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
  prominence_backfill: 'corpus',
  dedup_resolve: 'corpus',
  seed_destinations: 'corpus',
  // The email mention counts (B01-7c, GR29): a derived run by hand about the corpus's names, never a
  // campaign pass — it lists on Corpus with no pass, as `seed_destinations` does.
  mention_counts: 'corpus',
  // Corpus too, though no campaign runs them (fork 1 (a)): where bodies stand, and the areas they
  // sit in.
  standing_rollover: 'corpus',
  admin_areas: 'corpus',
  // Enrichment: the facts added to a body once it exists.
  osm_depths: 'enrichment',
  lake_depth: 'enrichment',
  elevation: 'enrichment',
  wind_climate: 'enrichment',
  bathymetry_coverage: 'enrichment',
  bathymetry_join: 'enrichment',
  bathymetry_build: 'enrichment',
  bathymetry_tiles: 'enrichment',
  access_parking: 'enrichment',
  access_put_ins: 'enrichment',
  region_stats: 'enrichment',
  // Enrichment, under a chip (`RUN_CHIPS`).
  raw_archive: 'enrichment',
  r2_mirror: 'enrichment',
  body_summary_backfill: 'enrichment',
  // Summer aerial (B05-3): a build's stages, drawn whole on their own entry.
  aerial_select: 'aerial',
  aerial_tiles: 'aerial',
  aerial_assemble: 'aerial',
};

/** A kind's page, or `null` for a kind this table doesn't name (own keys only: never `toString`). */
export function pageOfKind(kind: string): RunListing | null {
  return Object.hasOwn(RUN_LISTING, kind) ? (RUN_LISTING[kind] as RunListing) : null;
}

/**
 * The page a run lists on: its kind's, or `null` for a campaign's own pass (it draws inside its
 * campaign) and for a kind the table doesn't name. What `importRuns.listedInOf` stores.
 */
export function listingOf(kind: string, hasParent: boolean): RunListing | null {
  return hasParent ? null : pageOfKind(kind);
}

/** The chip a leftover kind's rows carry in Enrichment's list, beside the topic. */
export type RunChip = 'archive' | 'derived';

/**
 * The leftover kinds and their chip (fork 1 (a)). Every key lists on Enrichment (the Convex guard
 * holds it).
 */
export const RUN_CHIPS: Readonly<Record<string, RunChip>> = {
  raw_archive: 'archive',
  r2_mirror: 'archive',
  body_summary_backfill: 'derived',
};

/** A kind's chip, or `null` for a kind that carries none (own keys only). */
export function chipOfKind(kind: string): RunChip | null {
  return Object.hasOwn(RUN_CHIPS, kind) ? (RUN_CHIPS[kind] as RunChip) : null;
}
