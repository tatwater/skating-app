import type { convexTest as ConvexTest } from 'convex-test';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Doc, Id } from './convex/_generated/dataModel';
import { sameShape, shapeOf, shapeOfRow } from './convex/lib/bodyShapes';
import { isListed } from './convex/lib/listing';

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
    for (const id of new Set([...celled, ...rows.keys()])) {
      const body = await ctx.db.get(id as Id<'waterBodies'>);
      const listed = body !== null && isListed(body);
      // A fixture's own write: the cell index is out of step with the body as well.
      if (listed !== celled.has(id)) continue;
      const row = rows.get(id);
      if (!listed && row !== undefined) out.push(`a shape row for a body unlisted or gone (${id})`);
      if (listed && row === undefined) out.push(`a listed body with no shape row (${body.name})`);
      if (listed && row !== undefined && !sameShape(shapeOfRow(row), shapeOf(body))) {
        out.push(`a shape row behind its body (${body.name})`);
      }
    }
    return out;
  });
  if (wrong.length > 0) {
    throw new Error(`The shape rows disagree with their bodies (D359): ${wrong.join('; ')}`);
  }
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
