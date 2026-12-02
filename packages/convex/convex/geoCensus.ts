/**
 * **The neighbor index's census** — before the geo index's gate is set, how crowded each listed body's
 * neighbor search would be over it: for every body, its candidates (listed bodies whose box meets its
 * padded box, from `waterBodyGeoCells`) and its survivors (the candidates the exact prune keeps against
 * its own `full` outline) — exactly what the search reads and ranks (`bodyGeo.ts` `readGeoCandidates`
 * and core's `rankNeighbors`), so a body the census counts capped at T is one the search stores
 * capped. It confirms the founder's T (`NEIGHBOR_TESTED`) with real numbers: the capped share at
 * T = 12, 24, 32 and 48.
 *
 * **Read-only and paged.** It reads the gate's precondition, so it runs whatever the gate says, and
 * writes nothing: one page of `waterBodyShapes` (the listed bodies) a call, each body's geo rows a
 * column plan at a time and its `full` outline row, chaining itself by cursor (the tally rides in the
 * scheduled arguments) until the shape rows end, then logs — ids and counts only:
 *
 *   pnpm convex run geoCensus:run '{"watch": ["<Webster Lake id>", "<Giles Pond id>"]}'
 *
 * **What it reads**: a shape row (about 1.1 KB), the body's geo rows (about 150 B each — a pond's plan
 * reads a few dozen, Champlain's a few hundred) and its own `full` outline (a pond's few KB to
 * Champlain's ~290 KB): about 10–20 KB a body, so ~0.25–0.5 GB over dev's 25k listed bodies. It logs
 * what it measured (`bytes`, every query's own `getTransactionMetrics`).
 */

import { NEIGHBOR_TESTED, rankNeighbors } from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { type Infer, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Id } from './_generated/dataModel';
import { internalAction, internalQuery } from './_generated/server';
import { readGeoCandidates } from './bodyGeo';
import { paddedBox } from './lib/bodyGeo';
import { outlineRowFor } from './lib/mapRows';

/** Shape rows (listed bodies) one census page reads. */
export const CENSUS_PAGE = 50;
/** Bodies measured at once. */
const CENSUS_CONCURRENCY = 6;
/** A run hands on to a fresh one before an action's limit. */
const CENSUS_RUN_MS = 4 * 60_000;
/** The tested counts the capped share is reported at (T's candidates; `NEIGHBOR_TESTED` among them). */
export const CENSUS_T = [12, 24, 32, 48] as const;
/** The largest searches the log names. */
export const CENSUS_TOP = 20;
/** Bodies a `watch` names at most. */
export const CENSUS_WATCH_MAX = 25;

const countV = v.object({
  waterBodyId: v.id('waterBodies'),
  candidates: v.number(),
  survivors: v.number(),
});
type Count = Infer<typeof countV>;

const tallyV = v.object({
  bodies: v.number(),
  candidates: v.number(),
  survivors: v.number(),
  /** Bodies with more survivors than each of {@link CENSUS_T}, in its order. */
  capped: v.array(v.number()),
  /** Bodies by survivor count, sparse, ascending. */
  histogram: v.array(v.object({ survivors: v.number(), bodies: v.number() })),
  /** The {@link CENSUS_TOP} most survivors, most first, ties by id. */
  largest: v.array(countV),
  /** The watched bodies, as each was measured. */
  watch: v.array(countV),
  /** Listed bodies with no `full` outline row matching their shape row: counted, not measured. */
  noOutline: v.number(),
  /** Bytes every query of the census read, and how many geo candidate calls it made. */
  bytes: v.number(),
  geoCalls: v.number(),
  pages: v.number(),
});
export type CensusTally = Infer<typeof tallyV>;

function emptyTally(): CensusTally {
  return {
    bodies: 0,
    candidates: 0,
    survivors: 0,
    capped: CENSUS_T.map(() => 0),
    histogram: [],
    largest: [],
    watch: [],
    noOutline: 0,
    bytes: 0,
    geoCalls: 0,
    pages: 0,
  };
}

const bySurvivors = (a: Count, b: Count) =>
  b.survivors - a.survivors ||
  (a.waterBodyId < b.waterBodyId ? -1 : a.waterBodyId > b.waterBodyId ? 1 : 0);

/** One body's count folded into the tally. */
function add(t: CensusTally, c: Count, watched: ReadonlySet<string>): void {
  t.bodies++;
  t.candidates += c.candidates;
  t.survivors += c.survivors;
  for (const [k, cap] of CENSUS_T.entries())
    if (c.survivors > cap) t.capped[k] = (t.capped[k] ?? 0) + 1;
  const bin = t.histogram.find((h) => h.survivors === c.survivors);
  if (bin) bin.bodies++;
  else {
    t.histogram.push({ survivors: c.survivors, bodies: 1 });
    t.histogram.sort((a, b) => a.survivors - b.survivors);
  }
  t.largest = [...t.largest, c].sort(bySurvivors).slice(0, CENSUS_TOP);
  if (watched.has(c.waterBodyId)) t.watch.push(c);
}

/** One page of the listed bodies: each one's id, box and outline stamp. */
export const censusPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), numItems: v.number() },
  handler: async (ctx, { cursor, numItems }) => {
    const page = await ctx.db
      .query('waterBodyShapes')
      .paginate({ cursor, numItems: Math.min(CENSUS_PAGE, Math.max(1, Math.floor(numItems))) });
    return {
      bodies: page.page.map((r) => ({ waterBodyId: r.waterBodyId, bbox: r.bbox, stamp: r.stamp })),
      cursor: page.continueCursor,
      isDone: page.isDone,
      bytes: (await ctx.meta.getTransactionMetrics()).bytesRead.used,
    };
  },
});

/** A body's own `full` outline row, when it was cut from the outline its shape row names. */
export const censusOutline = internalQuery({
  args: { waterBodyId: v.id('waterBodies'), stamp: v.string() },
  handler: async (ctx, { waterBodyId, stamp }) => {
    const row = await outlineRowFor(ctx, waterBodyId, 'full');
    const bytes = (await ctx.meta.getTransactionMetrics()).bytesRead.used;
    return { polygon: row !== null && row.stamp === stamp ? row.polygon : null, bytes };
  },
});

const runRef = makeFunctionReference<'action', CensusArgs, CensusResult>('geoCensus:run');

const censusArgs = {
  /** Where the next page of shape rows starts; absent at the start. */
  cursor: v.optional(v.string()),
  /** Bodies whose counts the log names (dev passes Webster Lake and Giles Pond). */
  watch: v.optional(v.array(v.id('waterBodies'))),
  /** The tally so far, carried from run to run. */
  tally: v.optional(tallyV),
  /** Test seams: shape rows a page, and the run's time before it hands on. */
  pageSize: v.optional(v.number()),
  runMs: v.optional(v.number()),
};
type CensusArgs = {
  cursor?: string;
  watch?: Id<'waterBodies'>[];
  tally?: CensusTally;
  pageSize?: number;
  runMs?: number;
};
type CensusResult = { done: boolean; tally: CensusTally };

/**
 * **Run the census** — see the module comment. Each run measures pages while its time lasts, then
 * hands the cursor and the tally to a fresh run; the last logs the summary and answers it.
 */
export const run = internalAction({
  args: censusArgs,
  handler: async (ctx, args): Promise<CensusResult> => {
    const watch = args.watch ?? [];
    if (watch.length > CENSUS_WATCH_MAX)
      throw new Error(`at most ${CENSUS_WATCH_MAX} watched bodies`);
    const watched = new Set<string>(watch);
    const tally = args.tally ?? emptyTally();
    const started = Date.now();
    const budget = args.runMs ?? CENSUS_RUN_MS;
    let cursor: string | null = args.cursor ?? null;
    for (;;) {
      const page = await ctx.runQuery(censusPageRef, {
        cursor,
        numItems: args.pageSize ?? CENSUS_PAGE,
      });
      tally.pages++;
      tally.bytes += page.bytes;
      for (let i = 0; i < page.bodies.length; i += CENSUS_CONCURRENCY) {
        const counts = await Promise.all(
          page.bodies.slice(i, i + CENSUS_CONCURRENCY).map(async (b) => {
            const outline = await ctx.runQuery(censusOutlineRef, {
              waterBodyId: b.waterBodyId,
              stamp: b.stamp,
            });
            tally.bytes += outline.bytes;
            if (outline.polygon === null) return null;
            const padded = paddedBox(b.bbox);
            const read = await readGeoCandidates(ctx, padded);
            tally.bytes += read.bytes;
            tally.geoCalls += read.calls;
            const rank = rankNeighbors(
              [...read.found.values()].map((f) => ({ id: f.waterBodyId, bbox: f.bbox })),
              b.waterBodyId,
              padded,
              outline.polygon as unknown as Polygon | MultiPolygon,
            );
            return {
              waterBodyId: b.waterBodyId,
              candidates: rank.candidates,
              survivors: rank.survivors,
            };
          }),
        );
        for (const c of counts) {
          if (c === null) tally.noOutline++;
          else add(tally, c, watched);
        }
      }
      if (page.isDone) {
        console.info(`geoCensus: done ${JSON.stringify(summary(tally))}`);
        return { done: true, tally };
      }
      cursor = page.cursor;
      if (Date.now() - started >= budget) {
        await ctx.scheduler.runAfter(0, runRef, {
          cursor,
          tally,
          ...(args.watch === undefined ? {} : { watch: args.watch }),
          ...(args.pageSize === undefined ? {} : { pageSize: args.pageSize }),
          ...(args.runMs === undefined ? {} : { runMs: args.runMs }),
        });
        console.info(`geoCensus: ${tally.bodies} bodies so far, handing on`);
        return { done: false, tally };
      }
    }
  },
});

const censusPageRef = makeFunctionReference<
  'query',
  { cursor: string | null; numItems: number },
  {
    bodies: {
      waterBodyId: Id<'waterBodies'>;
      bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number };
      stamp: string;
    }[];
    cursor: string;
    isDone: boolean;
    bytes: number;
  }
>('geoCensus:censusPage');
const censusOutlineRef = makeFunctionReference<
  'query',
  { waterBodyId: Id<'waterBodies'>; stamp: string },
  { polygon: unknown; bytes: number }
>('geoCensus:censusOutline');

/** The log line: the tally with the capped share at each T, and the founder's T named. */
export function summary(t: CensusTally) {
  return {
    ...t,
    T: NEIGHBOR_TESTED,
    cappedShare: Object.fromEntries(
      CENSUS_T.map((cap, k) => [cap, t.bodies === 0 ? 0 : (t.capped[k] ?? 0) / t.bodies]),
    ),
    bytesPerBody: t.bodies === 0 ? 0 : Math.round(t.bytes / t.bodies),
  };
}
