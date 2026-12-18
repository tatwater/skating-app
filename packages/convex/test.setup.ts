import { geoCellsFor, sameMapRow } from '@skating/core';
import type { convexTest as ConvexTest } from 'convex-test';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Doc, Id } from './convex/_generated/dataModel';
import type { MutationCtx } from './convex/_generated/server';
import { sameShape, shapeOf, shapeOfRow } from './convex/lib/bodyShapes';
import { isListed } from './convex/lib/listing';
import { mapRowOf, mapRowOfRow, outlineGeomOf } from './convex/lib/mapRows';

/**
 * **Every test runs on a deployment that states `production`** (B07 §2.3): the tier the suite was
 * written against (it ran with no deployment URL, which read as production before the tier), and the
 * one where every cron runs. Set on `process.env` itself, not stubbed, so a test's
 * `vi.unstubAllEnvs()` restores it; a test of another tier stubs `DEPLOYMENT_TIER` for its own
 * duration. The default isn't loosened to get here: a deployment with no tier still reads as none.
 */
process.env.DEPLOYMENT_TIER = 'production';

/**
 * Default every test to a benign, **offline** Open-Meteo response. `reports.create` now schedules weather
 * actions (conditions auto-fill §7a, contradiction eval §7b), and convex-test flushes pending scheduled
 * functions during later `t.*` calls — so without this a report created in an unrelated test would fire a
 * real network fetch (flaky, rate-limited). An empty `hourly.time` makes those actions fail open
 * harmlessly. Tests that exercise weather override this with their own `vi.stubGlobal('fetch', …)`.
 */
function stubOfflineFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ hourly: { time: [] } }), { status: 200 })),
  );
}

/**
 * Every harness a test created, so its scheduled work can be drained before the test is torn down.
 * A mutation that schedules (`waterBodies.merge` → `recurrence.enqueueBody` → …) in a test that stops
 * at its assertions leaves that chain running in the background, past the end of the test and
 * sometimes the file. Vitest 5 fails the run when such a straggler logs after the worker has closed
 * (`EnvironmentTeardownError: Closing rpc while "onUserConsoleLog" was pending`), and one that
 * outlives the offline stub above could reach the real network.
 */
const harnesses = vi.hoisted(() => new Set<ReturnType<typeof ConvexTest>>());

vi.mock('convex-test', async (importOriginal) => {
  const actual = await importOriginal<typeof import('convex-test')>();
  return {
    ...actual,
    convexTest: (...args: Parameters<typeof actual.convexTest>) => {
      const t = actual.convexTest(...args);
      harnesses.add(t);
      return t;
    },
  };
});

beforeEach(() => {
  stubOfflineFetch();
  shapeAuditOff.off = false;
});

/**
 * **Every test leaves the shape rows true** (D359): for every body whose cell rows match its listing — a
 * listed body with cell rows, or an unlisted or deleted one with none, which is every body a write path
 * leaves, since `syncWaterBodyCells` writes both — a listed body has a `waterBodyShapes` row that says
 * what the body says, and an unlisted or deleted one has none. The shape writer runs from every write
 * of a body's name, score, outline, box or listing; a path that writes one and misses it leaves a row
 * behind, which the neighbor search would read for a body it no longer describes. This is the net
 * that catches it, over every path the suite drives. A body whose cell rows disagree with its listing
 * was written by a test's own fixture (a bare patch or delete), never by a write path, and is passed
 * over: the cell index is out of step there too. A test that corrupts a row on purpose (the drift
 * repair's own) says so with `globalThis.__shapeAuditOff = true` for its own duration.
 */
const shapeAuditOff = vi.hoisted(() => {
  const flag = { off: false };
  Object.defineProperty(globalThis, '__shapeAuditOff', {
    configurable: true,
    get: () => flag.off,
    set: (v: boolean) => {
      flag.off = v;
    },
  });
  return flag;
});

async function auditShapes(t: ReturnType<typeof ConvexTest>): Promise<void> {
  const wrong = await t.run(async (ctx) => {
    const out: string[] = [];
    const celled = new Set<string>();
    for (const cell of await ctx.db.query('waterBodyCells').collect()) celled.add(cell.waterBodyId);
    const rows = new Map<string, Doc<'waterBodyShapes'>>();
    for (const row of await ctx.db.query('waterBodyShapes').collect()) {
      if (rows.has(row.waterBodyId)) out.push(`two shape rows for one body (${row.waterBodyId})`);
      rows.set(row.waterBodyId, row);
    }
    const mapRows = new Map<string, Doc<'waterBodyMapRows'>>();
    for (const row of await ctx.db.query('waterBodyMapRows').collect()) {
      if (mapRows.has(row.waterBodyId)) out.push(`two map rows for one body (${row.waterBodyId})`);
      mapRows.set(row.waterBodyId, row);
    }
    const outlines = new Map<string, Doc<'waterBodyOutlines'>[]>();
    for (const row of await ctx.db.query('waterBodyOutlines').collect()) {
      outlines.set(row.waterBodyId, [...(outlines.get(row.waterBodyId) ?? []), row]);
    }
    // Each body read once, for both audits: a second read would pass the transaction's read limit
    // with a few giants in the world.
    const bodies = new Map<string, Doc<'waterBodies'> | null>();
    const bodyOf = async (id: string) => {
      if (!bodies.has(id)) bodies.set(id, await ctx.db.get(id as Id<'waterBodies'>));
      return bodies.get(id) ?? null;
    };
    for (const id of new Set([...celled, ...rows.keys(), ...mapRows.keys(), ...outlines.keys()])) {
      const body = await bodyOf(id);
      const listed = body !== null && isListed(body);
      // A fixture's own write: the cell index is out of step with the body as well.
      if (listed !== celled.has(id)) continue;
      const row = rows.get(id);
      if (!listed && row !== undefined) out.push(`a shape row for a body unlisted or gone (${id})`);
      if (listed && row === undefined) out.push(`a listed body with no shape row (${body.name})`);
      if (listed && row !== undefined && !sameShape(shapeOfRow(row), shapeOf(body))) {
        out.push(`a shape row behind its body (${body.name})`);
      }
      // **And its map row and outlines** (B01-3x): the same lifecycle, the map's cut of the same body.
      const mapRow = mapRows.get(id);
      const lods = outlines.get(id) ?? [];
      if (!listed && (mapRow !== undefined || lods.length > 0)) {
        out.push(`a map row or outline for a body unlisted or gone (${id})`);
      }
      if (listed && mapRow === undefined) out.push(`a listed body with no map row (${body.name})`);
      if (listed && mapRow !== undefined) {
        const want = mapRowOf(body);
        const have = mapRowOfRow(mapRow);
        if (!sameMapRow(have, want)) {
          const keys = [
            ...new Set([...Object.keys(have), ...Object.keys(want)]),
          ] as (keyof typeof want)[];
          const fields = keys.filter((k) => !sameMapRow(have, { ...have, [k]: want[k] }));
          out.push(`a map row behind its body (${body.name}: ${fields.join(', ')})`);
        }
        const byLod = new Map(lods.map((o) => [o.lod, o]));
        if (lods.length !== 2 || byLod.size !== 2) {
          out.push(`a listed body without its two outlines (${body.name})`);
        }
        for (const o of lods) {
          if (o.stamp !== want.stamp)
            out.push(`an outline behind its body (${body.name}, ${o.lod})`);
        }
        const full = byLod.get('full');
        if (
          full !== undefined &&
          JSON.stringify(full.polygon) !== JSON.stringify(outlineGeomOf(body))
        ) {
          out.push(`a full outline that is not the body's (${body.name})`);
        }
      }
    }
    out.push(...(await geoCellsWrong(ctx, celled, bodyOf)));
    return out;
  });
  if (wrong.length > 0) {
    throw new Error(
      `The shape, map or geo rows disagree with their bodies (D359, B01-3x): ${wrong.join('; ')}`,
    );
  }
}

/**
 * **And the neighbor search's own index** (`waterBodyGeoCells`, `lib/geoCells.ts`): a listed body's geo
 * rows are exactly the cells `geoCellsFor(bbox)` names, one each, each carrying its box; an unlisted or
 * gone body has none. The same lifecycle as the shape row, from the same writer, and the same pass over
 * a fixture's own write (a body whose cell rows disagree with its listing).
 */
async function geoCellsWrong(
  ctx: MutationCtx,
  celled: Set<string>,
  bodyOf: (id: string) => Promise<Doc<'waterBodies'> | null>,
): Promise<string[]> {
  const out: string[] = [];
  const rows = new Map<string, Doc<'waterBodyGeoCells'>[]>();
  for (const row of await ctx.db.query('waterBodyGeoCells').collect()) {
    rows.set(row.waterBodyId, [...(rows.get(row.waterBodyId) ?? []), row]);
  }
  const key = (c: { z: number; x: number; y: number }) => `${c.z}/${c.x}/${c.y}`;
  for (const id of new Set([...celled, ...rows.keys()])) {
    const body = await bodyOf(id);
    const listed = body !== null && isListed(body);
    if (listed !== celled.has(id)) continue;
    const have = rows.get(id) ?? [];
    if (!listed) {
      if (have.length > 0) out.push(`a geo row for a body unlisted or gone (${id})`);
      continue;
    }
    const want = geoCellsFor(body.bbox).map(key).sort();
    const got = have.map(key).sort();
    if (want.join(' ') !== got.join(' ')) {
      out.push(
        `geo rows not its box's cells (${body.name}: ${got.join(' ')} for ${want.join(' ')})`,
      );
    }
    const b = body.bbox;
    const boxed = (r: Doc<'waterBodyGeoCells'>) =>
      r.bbox.minLat === b.minLat &&
      r.bbox.minLng === b.minLng &&
      r.bbox.maxLat === b.maxLat &&
      r.bbox.maxLng === b.maxLng;
    if (!have.every(boxed)) out.push(`a geo row's box behind its body (${body.name})`);
  }
  return out;
}

/**
 * The drain finishes the test's own scheduled work — a decline's sibling pages, their deliveries —
 * so it runs on the test's own budget, not vitest's 10 s hook default: a heavy test given minutes
 * gives its continuations minutes too (one timed out at 10 s on CI while the test had 450 s). The
 * hook's own timeout is off (`0`) and the drain races the test's timeout instead, so a runaway
 * still fails, at the bound its test declared.
 */
afterEach(async (ctx) => {
  // Offline again first: a test's own teardown may have unstubbed its fetch.
  stubOfflineFetch();
  // A test file's own afterEach (which restores real timers) runs before this setup hook, so there
  // is no fake clock to advance: the drain yields real event-loop turns until the zero-delay chains
  // settle, and anything scheduled further out lapses with the test, as it always has.
  // A drain that throws (a runaway chain past convex-test's iteration cap, or past the test's
  // timeout) fails this test, but must not leave its harness behind to fail every later test in the
  // file the same way.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const budget = ctx.task.timeout;
    const drain = (async () => {
      for (const t of harnesses) await t.finishAllScheduledFunctions(() => {});
      if (!shapeAuditOff.off) for (const t of harnesses) await auditShapes(t);
    })();
    // A test with no timeout (`0`) gives its drain none either.
    if (!(budget > 0 && Number.isFinite(budget))) await drain;
    else
      await Promise.race([
        drain,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(new Error(`Draining this test's scheduled work passed its own ${budget} ms.`)),
            budget,
          );
        }),
      ]);
  } finally {
    clearTimeout(timer);
    harnesses.clear();
    vi.unstubAllGlobals();
  }
}, 0);
