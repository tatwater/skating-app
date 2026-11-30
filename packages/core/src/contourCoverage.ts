/**
 * **The contour coverage refresh's shared rules** (D370): how the loader (`scripts/bathymetry`'s
 * `coverage`) and the server (`convex/contourCoverage.ts`) agree on what one row is, how a refresh
 * moves the table from the rows it has to the rows it wants, and what a dataset's search day is.
 *
 * A coverage row is a **(catalog, external id) pair** — the lake's own catalog, never a guess. The
 * contour tiles are stamped with the external id alone (`contourBodyKey`), so the loader asks the
 * corpus which catalog each id belongs to and files the row there; the four readers (the Body
 * console's Bathy switch, the Bodies library, the ranking's richness term and the merge/prune
 * guards) look up a body's own pair, exactly.
 */

/** The catalogs a water body can arrive from (`CANONICAL_SOURCES` in the Convex schema). */
export const CONTOUR_CATALOGS = ['osm', 'nhd', '3dhp'] as const;
export type ContourCatalog = (typeof CONTOUR_CATALOGS)[number];

/** One coverage row: a lake by its catalog and its id there. */
export interface CoverageRef {
  source: ContourCatalog;
  externalId: string;
}

/** External ids one catalog lookup takes at most (each is up to three body reads). */
export const CONTOUR_CATALOG_LOOKUP_MAX = 50;

/** Rows one coverage write (an add or a clear) takes at most. */
export const CONTOUR_COVERAGE_WRITE_MAX = 400;

/** Rows one page of the coverage listing returns. A row is two short strings. */
export const CONTOUR_COVERAGE_PAGE = 2_000;

/** A pair as one string, for sets and maps. */
export function coverageRefKey(ref: CoverageRef): string {
  return `${ref.source}\u0001${ref.externalId}`;
}

/** What a refresh does: the rows it adds, the rows it clears, and how many already match. */
export interface CoveragePlan {
  insert: CoverageRef[];
  clear: CoverageRef[];
  unchanged: number;
}

function distinct(refs: readonly CoverageRef[]): Map<string, CoverageRef> {
  const out = new Map<string, CoverageRef>();
  for (const r of refs) out.set(coverageRefKey(r), { source: r.source, externalId: r.externalId });
  return out;
}

const byKey = (a: CoverageRef, b: CoverageRef) => {
  const ka = coverageRefKey(a);
  const kb = coverageRefKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

/**
 * **The refresh as a difference** (D370): add what the table lacks, then clear what it holds and
 * shouldn't. Run in that order — every add before any clear — a reader never sees a lake that is
 * covered both before and after go uncovered, a run that dies leaves a superset of one of the two
 * sets, and a re-run from wherever it died computes the rest. Both lists are distinct and sorted, so
 * the same inputs always give the same batches.
 */
export function planCoverageRefresh(
  current: readonly CoverageRef[],
  wanted: readonly CoverageRef[],
): CoveragePlan {
  const have = distinct(current);
  const want = distinct(wanted);
  const insert = [...want].filter(([k]) => !have.has(k)).map(([, r]) => r);
  const clear = [...have].filter(([k]) => !want.has(k)).map(([, r]) => r);
  return {
    insert: insert.sort(byKey),
    clear: clear.sort(byKey),
    unchanged: want.size - insert.length,
  };
}

/** `items` in runs of at most `size`, in order. */
export function inBatches<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error(`inBatches: size ${size}`);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ── The search day ───────────────────────────────────────────────────────────────────────────

/** The earliest search day a run may record. */
export const EARLIEST_SEARCH_DAY = '2000-01-01';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/**
 * A search day (`YYYY-MM-DD`, a real calendar date) as its UTC midnight, or `null` when it isn't
 * one. A day is stored as its UTC midnight and shown in UTC, so it reads as the same day in every
 * time zone.
 */
export function searchDayMs(day: string): number | null {
  const m = DAY.exec(day);
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  // `Date.UTC` rolls 2026-02-30 over to 2 March; a real date comes back as itself.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

/** The UTC day an instant falls on, as `YYYY-MM-DD`. */
export function searchDayOf(ms: number): string {
  return new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Why a search day can't be recorded, or `null` when it can: a real calendar date, no earlier than
 * {@link EARLIEST_SEARCH_DAY} and no later than today (UTC) — a dataset can't have been captured
 * tomorrow.
 */
export function searchDayProblem(day: string, now: number): string | null {
  const ms = searchDayMs(day);
  if (ms === null) return `${day} is not a date (YYYY-MM-DD)`;
  if (ms < (searchDayMs(EARLIEST_SEARCH_DAY) as number)) {
    return `${day} is before ${EARLIEST_SEARCH_DAY}`;
  }
  if (ms > (searchDayMs(searchDayOf(now)) as number)) return `${day} is in the future`;
  return null;
}
