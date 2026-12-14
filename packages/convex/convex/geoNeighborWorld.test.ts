/**
 * **The neighbor index's proof over a dev-shaped world** (`test/geoWorld.ts`): the completeness oracle
 * beside the equality one, and what a search reads.
 *
 * Equality alone (stored = a fresh recompute) passed on main while 83% of dev's searches were capped:
 * a search that drops a neighbor drops it the same way twice. The oracle here needs no index: for
 * every listed body it ranks every other listed body by core's `rankNeighbors` and runs the touching
 * test itself, and the stored answer must be exactly that — every body that touches it is a stored
 * neighbor unless it is capped, and it is capped exactly when more than T bodies survive the prune.
 *
 * - Over the geo index, every listed body stores the brute-force answer — the Webster pond included,
 *   which the map's cells' search (deleted by the narrow, Ma213) stored capped with no neighbors.
 * - What a search reads, per body: the candidate read, the tested candidates' rows and outlines,
 *   every byte the backend would count.
 */

import { NEIGHBOR_TESTED, rankNeighbors } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  type BruteAnswer,
  bruteForce,
  cappedShareAt,
  devShapedWorld,
  oracleBodies,
  writeWorld,
} from '../test/geoWorld';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import { readGeoCandidates } from './bodyGeo';
import { markGeoStale, paddedBox } from './lib/bodyGeo';
import { shapeRowOf } from './lib/bodyShapes';
import { outlineRowFor } from './lib/mapRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Every stale body recomputed, run after run, until none is due. */
async function computeAll(t: T): Promise<void> {
  for (let k = 0; k < 60; k++) {
    const run = await t.action(internal.bodyGeo.computeDue, {});
    expect(run.failed).toBe(0);
    if (run.done) return;
  }
  throw new Error('still due after sixty runs');
}

async function world(t: T, seed = 7) {
  const w = devShapedWorld(seed);
  const ids = await writeWorld((fn) => t.run(fn), w.bodies, NOW);
  return { ...w, ids };
}

/** What every listed body stores, by id. */
async function stored(
  t: T,
): Promise<Map<string, { neighbors: string[]; capped: boolean; marksV?: number }>> {
  const rows = await t.run((ctx) => ctx.db.query('bodyGeoFacts').collect());
  return new Map(
    rows.map((r) => [
      r.waterBodyId as string,
      {
        neighbors: (r.neighbors ?? []).map((n) => n.waterBodyId as string),
        capped: r.neighborsCapped ?? false,
        ...(r.marksV !== undefined ? { marksV: r.marksV } : {}),
      },
    ]),
  );
}

/** Where a stored answer parts from the brute-force one: the completeness oracle's findings. */
interface Finding {
  body: string;
  /** A body that touches it is not a stored neighbor, and it is not capped. */
  missed: string[];
  /** Stored capped with no more than T survivors, or uncapped with more. */
  cappedWrong: boolean;
  /** The stored neighbors are not the brute-force ones, in order. */
  differs: boolean;
}

function oracle(
  answers: ReadonlyMap<string, BruteAnswer>,
  got: ReadonlyMap<string, { neighbors: string[]; capped: boolean }>,
): Finding[] {
  const out: Finding[] = [];
  for (const [id, want] of answers) {
    const have = got.get(id) ?? { neighbors: [], capped: false };
    const missed = have.capped ? [] : want.touching.filter((c) => !have.neighbors.includes(c));
    const cappedWrong = have.capped !== want.survivors > NEIGHBOR_TESTED;
    const differs = JSON.stringify(have.neighbors) !== JSON.stringify(want.neighbors);
    if (missed.length > 0 || cappedWrong || differs)
      out.push({ body: id, missed, cappedWrong, differs });
  }
  return out;
}

const runnerOf = (t: T) => ({ runQuery: t.query.bind(t) as unknown as ActionCtx['runQuery'] });

describe('the completeness oracle over a dev-shaped world', () => {
  test('over the geo index every body stores the brute-force answer, the Webster pond included', {
    timeout: 900_000,
  }, async () => {
    const t = harness();
    const w = await world(t);
    const hub = w.ids[w.roles.hub] as string;
    const pond = w.ids[w.roles.pond] as string;
    const longLake = w.ids[w.roles.longLake] as string;
    await computeAll(t);
    const docs = await t.run(async (ctx) => Promise.all(w.ids.map((id) => ctx.db.get(id))));
    const answers = bruteForce(oracleBodies(docs));
    // The pond under the crowded z6 cell, which the map's cells' search (deleted by the narrow) stored
    // capped with no neighbors: one body, the hub, within its reach.
    expect(answers.get(pond)).toMatchObject({ neighbors: [hub], survivors: 1, capped: false });

    // Every listed body's stored answer is the brute-force one, exactly; and a recompute agrees.
    await t.run((ctx) => markGeoStale(ctx, w.ids));
    await computeAll(t);
    const now = await stored(t);
    expect(oracle(answers, now)).toEqual([]);
    for (const a of now.values()) expect(a.marksV).toBe(2);
    // Capped only where the crowd is real: the long lake, more ponds within reach than T.
    const cappedNow = [...now.entries()].filter(([, a]) => a.capped).map(([id]) => id);
    expect(cappedNow).toEqual([longLake]);
    expect(answers.get(longLake)?.survivors).toBeGreaterThan(NEIGHBOR_TESTED);
    // The prune's case, by construction rather than by the ranking the search shares: the round
    // lake's survivors are its shore ponds alone — not the ponds toward its box's corners, 170 m or
    // more off its water — so it is uncapped with fewer than T of them. From a corner pond's side the
    // prune runs the other way (the lake's box against the pond's outline): the lake's box holds the
    // pond, so the lake survives and is tested, and doesn't touch.
    const round = w.ids[w.roles.roundLake] as string;
    expect(answers.get(round)).toMatchObject({
      survivors: w.roles.roundShore.length,
      capped: false,
    });
    expect(answers.get(round)?.candidates).toBe(
      w.roles.roundShore.length + w.roles.roundCorners.length,
    );
    expect(now.get(round)?.capped).toBe(false);
    for (const k of w.roles.roundCorners) {
      expect(answers.get(w.ids[k] as string)).toMatchObject({ survivors: 1, neighbors: [] });
    }
    const shares = cappedShareAt(answers, [12, 24, 32, 48]);
    expect(shares[32]).toBe(1 / answers.size);
    expect(shares[48]).toBe(0);
  });
});

describe('what one search reads', () => {
  test('per body: the candidate read, the tested rows and outlines', {
    timeout: 900_000,
  }, async () => {
    const t = harness();
    const w = await world(t, 11);
    const runner = runnerOf(t);
    const docs = (await t.run(async (ctx) =>
      Promise.all(w.ids.map((id) => ctx.db.get(id))),
    )) as Doc<'waterBodies'>[];
    const bytesOf = (fn: Parameters<T['run']>[0]) =>
      t.run(async (ctx) => {
        await fn(ctx);
        return (await ctx.meta.getTransactionMetrics()).bytesRead.used;
      });
    const geo: number[] = [];
    for (const body of docs) {
      const padded = paddedBox(body.bbox);
      // The geo path: the candidate read (paged columns), the tested ones' shape rows, and the full
      // outline row of each (every body here is small enough to test whole).
      const read = await readGeoCandidates(runner, padded);
      const rank = rankNeighbors(
        [...read.found.values()].map((f) => ({ id: f.waterBodyId, bbox: f.bbox })),
        body._id,
        padded,
        body.polygon as unknown as Polygon,
      );
      const rows = await bytesOf(async (ctx) => {
        for (const { id } of rank.tested as { id: Id<'waterBodies'> }[]) {
          await shapeRowOf(ctx, id);
          await outlineRowFor(ctx, id, 'full');
        }
      });
      geo.push(read.bytes + rows);
    }
    const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
    const at = (xs: number[], q: number) => sorted(xs)[Math.floor((xs.length - 1) * q)] as number;
    // A typical search reads a few kilobytes of index rows and the outlines it tests (the map's read
    // it replaced hydrated the crowded cell's prominent lakes).
    expect(at(geo, 0.5)).toBeLessThan(20_000);
    expect(Math.max(...geo)).toBeLessThan(400_000);
  });
});
