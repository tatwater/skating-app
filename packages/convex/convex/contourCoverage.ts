/**
 * **Bathymetry contour coverage** (A06c-1 / A06c §4.2; the refresh is D370) — which lakes the A06b
 * contour tileset draws, as `bathymetryCoverage` rows, and what each contour search covered, as
 * `bathymetrySearches` rows.
 *
 * Driven by `scripts/bathymetry`'s `coverage` loader, which reads the built contours, and in this
 * order:
 *
 * 1. **`catalogs`** — the corpus's catalog(s) for each external id the tiles carry. The tiles are
 *    stamped with the id alone (`contourBodyKey`), and an NHD and a 3DHP id can both look like a
 *    GUID, so the catalog is read from the corpus, never inferred from the id's shape.
 * 2. **`page`** — the rows the table holds now, so the loader can diff. A dry run stops here.
 * 3. **`recordSearches`** — what was searched and the day each dataset was captured.
 * 4. **`add`**, every batch, then **`clear`**, every batch: the difference, adds first.
 *
 * **Never a clear-then-refill** (D370). The table is read live — the console's Bathy switch, the
 * Bodies library, the merge and prune guards — so a refresh that emptied it first left lakes reading
 * *no contours* for as long as the refill took, and a run that died there left them so.
 */

import {
  CONTOUR_CATALOG_LOOKUP_MAX,
  CONTOUR_COVERAGE_PAGE,
  CONTOUR_COVERAGE_WRITE_MAX,
  type CoverageRef,
  coverageRefKey,
  searchDayMs,
  searchDayProblem,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { CANONICAL_SOURCES } from './lib/enums';
import { literals } from './lib/validators';

const MiB = 1024 * 1024;

/**
 * What one id's lookup can cost at most: a probe of each catalog, each returning at most one body
 * document of at most 1 MiB (its outline).
 */
const PER_ID = { bytes: 3 * MiB, documents: 3, queries: 3 };

/** Whether this query can afford one more id's lookup, measured as the backend counts it. */
async function canLookUpAnother(ctx: QueryCtx): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  return (
    m.bytesRead.remaining >= PER_ID.bytes &&
    m.documentsRead.remaining >= PER_ID.documents &&
    m.databaseQueries.remaining >= PER_ID.queries
  );
}

const refValidator = v.object({
  source: literals(CANONICAL_SOURCES),
  externalId: v.string(),
});

/**
 * **Which catalog(s) the corpus holds each external id in** — read-only, for the coverage loader.
 *
 * At most {@link CONTOUR_CATALOG_LOOKUP_MAX} ids a call, refused past it. Each id is an exact
 * `by_external_id` probe of each catalog — three index ranges and at most three body documents. No
 * slimmer row carries a body's catalog and external id, so the probe returns the whole document,
 * outline included; on dev the 2,287 contoured lakes' documents average about 6 KB and the largest is
 * 269 KB, so a call of 50 reads well under 1 MiB. The guard is for the worst case the limits allow
 * (a 1 MiB document each): before every id after the first, the query checks what it has left, and
 * hands back the ids it didn't reach as `rest` for the loader to send again. The first id is always
 * read, so every call moves the list on.
 *
 * An id with no body in any catalog comes back with no catalogs — the loader counts it unmatched
 * and writes nothing for it. A body merged away, removed or dormant still counts: the tiles draw
 * its id, the rows are what the merge and prune guards protect it by, and it is still that lake.
 */
export const catalogs = internalQuery({
  args: { externalIds: v.array(v.string()) },
  handler: (ctx, { externalIds }) => lookUpCatalogs(ctx, externalIds),
});

/** One id's catalogs: each catalog holding a body under it, and whether that body was merged away. */
export type CatalogMatch = { source: CoverageRef['source']; mergedAway: boolean };

/** {@link catalogs}' work, on any query context (its test starves the budget). */
export async function lookUpCatalogs(
  ctx: QueryCtx,
  externalIds: readonly string[],
): Promise<{ found: { externalId: string; catalogs: CatalogMatch[] }[]; rest: string[] }> {
  if (externalIds.length > CONTOUR_CATALOG_LOOKUP_MAX) {
    throw new ConvexError(
      `A catalog lookup takes at most ${CONTOUR_CATALOG_LOOKUP_MAX} ids (got ${externalIds.length})`,
    );
  }
  const found: { externalId: string; catalogs: CatalogMatch[] }[] = [];
  let done = 0;
  for (const externalId of externalIds) {
    if (done > 0 && !(await canLookUpAnother(ctx))) break;
    done++;
    const matches: CatalogMatch[] = [];
    for (const source of CANONICAL_SOURCES) {
      const body = await ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', source).eq('externalId', externalId))
        .first();
      if (body !== null) matches.push({ source, mergedAway: body.mergedIntoId !== undefined });
    }
    found.push({ externalId, catalogs: matches });
  }
  return { found, rest: externalIds.slice(done) };
}

/**
 * **The coverage rows, a page at a time** — read-only, for the loader's diff. A row is two short
 * strings, so a page of {@link CONTOUR_COVERAGE_PAGE} is a few hundred KB at most. One `.paginate()`.
 */
export const page = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const result = await ctx.db
      .query('bathymetryCoverage')
      .paginate({ cursor, numItems: CONTOUR_COVERAGE_PAGE });
    return {
      rows: result.page.map((r) => ({ source: r.source, externalId: r.externalId })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

function checkBatch(rows: readonly CoverageRef[], what: string): void {
  if (rows.length > CONTOUR_COVERAGE_WRITE_MAX) {
    throw new ConvexError(
      `A coverage ${what} takes at most ${CONTOUR_COVERAGE_WRITE_MAX} rows (got ${rows.length})`,
    );
  }
  if (rows.some((r) => r.externalId.trim() === '' || r.externalId !== r.externalId.trim())) {
    throw new ConvexError(
      `A coverage ${what} needs each row's external id, not blank and without surrounding spaces`,
    );
  }
}

/**
 * The Bodies library's bathymetry fact moves only for a body whose coverage changed, resolved to
 * bodies by a job of its own: each is a read of the body's outline.
 */
async function queueMoved(ctx: MutationCtx, moved: CoverageRef[]): Promise<void> {
  if (moved.length > 0) {
    await ctx.scheduler.runAfter(0, internal.bodyLibrary.queueByExternalId, { refs: moved });
  }
}

/**
 * **Add coverage rows** the table lacks — at most {@link CONTOUR_COVERAGE_WRITE_MAX} a call. Each
 * pair is probed first, so a retried batch, a re-run, or a pair the table already holds never makes
 * a second row: a pair is one row, always. Adds only — a refresh clears with {@link clear}, after
 * every add.
 */
export const add = internalMutation({
  args: { rows: v.array(refValidator) },
  handler: async (ctx, { rows }) => {
    checkBatch(rows, 'add');
    const moved: CoverageRef[] = [];
    const seen = new Set<string>();
    let already = 0;
    for (const { source, externalId } of rows) {
      const key = coverageRefKey({ source, externalId });
      const existing = seen.has(key)
        ? true
        : (await ctx.db
            .query('bathymetryCoverage')
            .withIndex('by_external_id', (q) => q.eq('source', source).eq('externalId', externalId))
            .first()) !== null;
      seen.add(key);
      if (existing) {
        already++;
        continue;
      }
      await ctx.db.insert('bathymetryCoverage', { source, externalId });
      moved.push({ source, externalId });
    }
    await queueMoved(ctx, moved);
    return { inserted: moved.length, already };
  },
});

/** The rows one pair can hold — one, by `add`'s probe; a few more are read only to clear strays. */
const ROWS_PER_PAIR = 4;

/**
 * **Clear coverage rows** — every row of each pair, at most {@link CONTOUR_COVERAGE_WRITE_MAX}
 * pairs a call. The loader sends only pairs its refresh no longer wants, and only after its every
 * add has landed.
 */
export const clear = internalMutation({
  args: { rows: v.array(refValidator) },
  handler: async (ctx, { rows }) => {
    checkBatch(rows, 'clear');
    const moved: CoverageRef[] = [];
    let cleared = 0;
    for (const { source, externalId } of rows) {
      const held = await ctx.db
        .query('bathymetryCoverage')
        .withIndex('by_external_id', (q) => q.eq('source', source).eq('externalId', externalId))
        .take(ROWS_PER_PAIR);
      for (const row of held) await ctx.db.delete(row._id);
      if (held.length > 0) moved.push({ source, externalId });
      cleared += held.length;
    }
    await queueMoved(ctx, moved);
    return { cleared };
  },
});

/** Contour datasets one run records at most. */
export const BATHYMETRY_SEARCHES_PER_RUN = 20;

/** The rows read to see whether a (dataset, state, day) is on record already. */
const SEARCHES_PER_STATE_DAY = 200;

/**
 * **Record what a coverage run searched** (B01-3c): each contour dataset's name (at most 120
 * characters), the states it covers (two-letter codes, at most ten) and **the day the dataset was
 * captured** (`YYYY-MM-DD`, D370) — never the run's own time, which says nothing about the data. The
 * day is stored as its UTC midnight; it must be a real date, no earlier than 2000 and no later than
 * today.
 *
 * Written by the loader **before** any coverage write: a dataset's capture day is true whether or
 * not the run that records it finishes, so a run that dies still leaves its search on record. And
 * idempotent: a (dataset, state, day) already on record is not written twice, so a re-run adds
 * nothing.
 */
export const recordSearches = internalMutation({
  args: {
    searched: v.array(
      v.object({ label: v.string(), states: v.array(v.string()), day: v.string() }),
    ),
  },
  handler: async (ctx, { searched }) => {
    // Refused past the bounds, never silently cut (Greptile on #122).
    if (searched.length > BATHYMETRY_SEARCHES_PER_RUN) {
      throw new ConvexError(
        `A run records at most ${BATHYMETRY_SEARCHES_PER_RUN} searched datasets`,
      );
    }
    const now = Date.now();
    const checked = searched.map((s) => {
      const label = s.label.trim();
      const states = [
        ...new Set(s.states.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c))),
      ];
      if (label === '' || states.length === 0) {
        throw new ConvexError('A searched dataset needs a name and at least one state');
      }
      if (label.length > 120 || states.length > 10) {
        throw new ConvexError(
          'A searched dataset’s name is at most 120 characters, and it covers at most 10 states',
        );
      }
      const problem = searchDayProblem(s.day, now);
      if (problem !== null) {
        throw new ConvexError(`A searched dataset’s capture day: ${problem}`);
      }
      return { label, states, searchedAt: searchDayMs(s.day) as number };
    });
    let recorded = 0;
    let already = 0;
    for (const { label, states, searchedAt } of checked) {
      for (const state of states) {
        // The datasets one state has on record for one day: a handful, so a bounded read sees them all.
        const same = await ctx.db
          .query('bathymetrySearches')
          .withIndex('by_state_searched', (q) => q.eq('state', state).eq('searchedAt', searchedAt))
          .take(SEARCHES_PER_STATE_DAY);
        if (same.some((r) => r.label === label)) {
          already++;
          continue;
        }
        await ctx.db.insert('bathymetrySearches', { label, state, searchedAt });
        recorded++;
      }
    }
    return { recorded, already };
  },
});
