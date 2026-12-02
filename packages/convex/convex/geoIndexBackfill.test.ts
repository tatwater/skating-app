/**
 * **The geo index's backfill and audit** (`geoIndex:backfillGeoCells`, `geoIndex:auditGeoCells`): the
 * backfill fills every listed body's rows from its shape row, dry runs counting what a real run writes,
 * a re-run writing nothing, resuming from a cursor, and — with `checkBoxes` — counting the bodies whose
 * outline pokes out of their stored box; the audit finding each kind of disagreement.
 */

import { type BBox, geoCellsFor } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import {
  GEO_AUDIT_KINDS,
  type GeoAuditKind,
  type GeoAuditPage,
  type GeoAuditPass,
} from './geoIndex';
import { syncWaterBodyCells } from './lib/cellIndex';
import { GEO_ROWS_TAKE } from './lib/geoCells';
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
  vi.restoreAllMocks();
});

const offAudit = () => {
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
};

const rect = (b: BBox): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [b.minLng, b.minLat],
      [b.maxLng, b.minLat],
      [b.maxLng, b.maxLat],
      [b.minLng, b.maxLat],
      [b.minLng, b.minLat],
    ],
  ],
});

const around = (lng: number, lat: number, r: number): BBox => ({
  minLng: lng - r,
  maxLng: lng + r,
  minLat: lat - r,
  maxLat: lat + r,
});

/** Bodies as a write path makes them; `boxes[k]`'s outline is `outlines[k]` when given. */
async function seed(t: T, boxes: BBox[], outlines: BBox[] = []): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (const [k, bbox] of boxes.entries()) {
      const id = await ctx.db.insert('waterBodies', {
        name: `Pond ${k}`,
        searchText: `pond ${k}`,
        type: 'lakePond',
        source: 'osm',
        polygon: rect(outlines[k] ?? bbox),
        bbox,
        centroid: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
        states: ['VT'],
        dedupStatus: 'clean',
        createdAt: NOW,
        minVisibleZoom: 10,
      });
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, id, { bbox, minVisibleZoom: 10, listed: true, shape: body });
      ids.push(id);
    }
    return ids;
  });
}

const BOXES = Array.from({ length: 7 }, (_, k) =>
  around(-72.5 + k * 0.13, 44 + (k % 3) * 0.07, k % 2 === 0 ? 0.002 : 0.03),
);
const ROWS = BOXES.reduce((n, b) => n + geoCellsFor(b).length, 0);

/** The geo index as it stood before the deploy: empty. */
const wipe = (t: T) =>
  t.run(async (ctx) => {
    for (const r of await ctx.db.query('waterBodyGeoCells').collect()) await ctx.db.delete(r._id);
  });

const geoRows = (t: T) => t.run((ctx) => ctx.db.query('waterBodyGeoCells').collect());

/** The last page's logged total, as a run's caller reads it. */
function lastTotal(log: { mock: { calls: unknown[][] } }): string {
  const said = log.mock.calls
    .map((c) => String(c[0]))
    .filter((s) => s.startsWith('backfillGeoCells'));
  return said.at(-1) ?? '';
}

describe('the backfill', () => {
  test('dry counts what a real run writes; a re-run writes nothing', async () => {
    const t = harness();
    await seed(t, BOXES);
    await wipe(t);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dry = await t.mutation(internal.geoIndex.backfillGeoCells, { dryRun: true });
    expect(dry).toMatchObject({
      isDone: true,
      examined: BOXES.length,
      inserted: ROWS,
      deleted: 0,
      patched: 0,
      same: 0,
    });
    expect(await geoRows(t)).toEqual([]);
    expect(lastTotal(log)).toMatch(
      new RegExp(
        `^backfillGeoCells \\(dry run\\): examined 7, same 0, inserted ${ROWS}, deleted 0, patched 0, bytesRead \\d+`,
      ),
    );
    // For real, a page of two at a time, chained to the end: the same counts.
    const first = await t.mutation(internal.geoIndex.backfillGeoCells, { pageSize: 2 });
    expect(first.isDone).toBe(false);
    await t.finishAllScheduledFunctions(() => {});
    expect(lastTotal(log)).toMatch(
      new RegExp(`^backfillGeoCells: examined 7, same 0, inserted ${ROWS}, deleted 0, patched 0, `),
    );
    expect(await geoRows(t)).toHaveLength(ROWS);
    const again = await t.mutation(internal.geoIndex.backfillGeoCells, {});
    expect(again).toMatchObject({ examined: 7, same: 7, inserted: 0, deleted: 0, patched: 0 });
    expect(again.bytesRead).toBeGreaterThan(0);
    expect(again.bytesWritten).toBe(0);
  });

  test('resumes from a cursor, and fixes a moved box and a stray row on the way', async () => {
    const t = harness();
    const ids = await seed(t, BOXES);
    await wipe(t);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    // The seed's own scheduled work done first, so the backfill's chain is all that is scheduled.
    await t.finishAllScheduledFunctions(() => {});
    await t.mutation(internal.geoIndex.backfillGeoCells, { pageSize: 3 });
    // The chain's next page, as a run stopped there would resume it.
    const next = (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).find(
      (s) => s.name.includes('backfillGeoCells') && s.state.kind === 'pending',
    );
    const args = (Array.isArray(next?.args) ? next?.args[0] : next?.args) as {
      cursor: string;
      tally: unknown;
    };
    expect(typeof args.cursor).toBe('string');
    await t.run(async (ctx) => {
      if (next) await ctx.scheduler.cancel(next._id);
    });
    expect(await geoRows(t)).toHaveLength(
      BOXES.slice(0, 3).reduce((n, b) => n + geoCellsFor(b).length, 0),
    );
    // Meanwhile a written row goes stale and a second row appears (neither ever written so).
    await t.run(async (ctx) => {
      const [r] = await ctx.db
        .query('waterBodyGeoCells')
        .withIndex('by_body', (q) => q.eq('waterBodyId', ids[0] as Id<'waterBodies'>))
        .collect();
      if (r) {
        await ctx.db.patch(r._id, { bbox: { ...r.bbox, minLat: r.bbox.minLat - 1 } });
        await ctx.db.insert('waterBodyGeoCells', {
          waterBodyId: r.waterBodyId,
          z: r.z,
          x: r.x,
          y: r.y,
          bbox: r.bbox,
        });
      }
    });
    const resumed = await t.mutation(internal.geoIndex.backfillGeoCells, {
      cursor: args.cursor,
      pageSize: 3,
      tally: args.tally as never,
    });
    expect(resumed.isDone).toBe(false);
    await t.finishAllScheduledFunctions(() => {});
    expect(await geoRows(t)).toHaveLength(ROWS + 1);
    // A second run from the start mends what the resumed one passed.
    expect(await t.mutation(internal.geoIndex.backfillGeoCells, {})).toMatchObject({
      examined: 7,
      same: 6,
      deleted: 1,
      patched: 1,
      inserted: 0,
    });
    expect(await geoRows(t)).toHaveLength(ROWS);
    expect(lastTotal(log)).toContain('examined 7, same 6, inserted 0, deleted 1, patched 1');
  });

  test('every page logs, before its work, the argument that resumes the run there; each call returns its cursor', async () => {
    const t = harness();
    await seed(t, BOXES);
    await wipe(t);
    await t.finishAllScheduledFunctions(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const first = await t.mutation(internal.geoIndex.backfillGeoCells, { pageSize: 3 });
    expect(first).toMatchObject({ isDone: false, examined: 3 });
    expect(typeof first.continueCursor).toBe('string');
    await t.finishAllScheduledFunctions(() => {});
    const pages = log.mock.calls
      .map((c) => String(c[0]))
      .filter((s) => s.startsWith('backfillGeoCells: page from'));
    expect(pages).toHaveLength(3);
    expect(pages[0]).toBe(`backfillGeoCells: page from the start; resume with '{"pageSize":3}'`);
    // The third page's line: the second page's cursor and the six bodies before it.
    const third = /resume with '(.*)'$/.exec(pages[2] ?? '')?.[1] ?? '';
    const arg = JSON.parse(third) as {
      cursor: string;
      pageSize: number;
      tally: { examined: number };
    };
    expect(arg.cursor).toEqual(expect.any(String));
    expect(arg.pageSize).toBe(3);
    expect(arg.tally.examined).toBe(6);
    expect(pages[2]).toContain(`page from ${arg.cursor};`);
  });

  test('a page that throws logs where it stopped and ends the chain; its logged argument resumes it to the same total', async () => {
    const t = harness();
    // Two pages of eight.
    const boxes = Array.from({ length: 16 }, (_, k) =>
      around(-72.5 + k * 0.05, 44 + (k % 3) * 0.07, 0.002),
    );
    const ids = await seed(t, boxes);
    await wipe(t);
    await t.finishAllScheduledFunctions(() => {});
    offAudit();
    // The second page's eight bodies made world-sized on their shape rows only: the writer refuses a
    // box filed under more cells than it reads back, so the page throws at its first.
    const giant: BBox = { minLat: -85, maxLat: 85, minLng: -180, maxLng: 179.99 };
    expect(geoCellsFor(giant).length).toBeGreaterThan(GEO_ROWS_TAKE);
    const shapeOf = (id: Id<'waterBodies'>) =>
      t.run((ctx) =>
        ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first(),
      );
    const setBox = (id: Id<'waterBodies'>, bbox: BBox) =>
      t.run(async (ctx) => {
        const s = await ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
        if (s) await ctx.db.patch(s._id, { bbox });
      });
    for (const id of ids.slice(8)) {
      expect(await shapeOf(id)).not.toBeNull();
      await setBox(id, giant);
    }
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await t.mutation(internal.geoIndex.backfillGeoCells, { pageSize: 8 });
    await t.finishAllScheduledFunctions(() => {});
    const stopped = err.mock.calls
      .map((c) => String(c[0]))
      .filter((s) => s.startsWith('backfillGeoCells: stopped at'));
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatch(/refused rather than filed/);
    // The chain ended there: no total, and only the first page's rows written.
    expect(lastTotal(log)).toMatch(/^backfillGeoCells: page from /);
    expect(await geoRows(t)).toHaveLength(
      boxes.slice(0, 8).reduce((n, b) => n + geoCellsFor(b).length, 0),
    );
    const resume = /resume with '(.*)'$/.exec(stopped[0] ?? '')?.[1] ?? '';
    // The run's last log line names the same resume point.
    expect(lastTotal(log)).toContain(`resume with '${resume}'`);
    const arg = JSON.parse(resume) as {
      cursor: string;
      pageSize: number;
      tally: { examined: number; inserted: number };
    };
    expect(arg.tally).toMatchObject({ examined: 8 });
    // The cause mended, the logged argument resumes the run to the total an unbroken run reads.
    for (const [k, id] of ids.entries()) if (k >= 8) await setBox(id, boxes[k] as BBox);
    await t.mutation(internal.geoIndex.backfillGeoCells, arg as never);
    await t.finishAllScheduledFunctions(() => {});
    const rows = boxes.reduce((n, b) => n + geoCellsFor(b).length, 0);
    expect(lastTotal(log)).toMatch(
      new RegExp(
        `^backfillGeoCells: examined 16, same 0, inserted ${rows}, deleted 0, patched 0, `,
      ),
    );
    expect(await geoRows(t)).toHaveLength(rows);
  });

  test('checkBoxes counts a body whose outline pokes out of its stored box, dry or not', async () => {
    const t = harness();
    const inside = BOXES.slice(0, 3);
    const short = around(-71.2, 44.5, 0.01);
    // Its outline reaches a little past its box's east edge, as an unchecked import could leave it.
    const ids = await seed(
      t,
      [...inside, short],
      [...inside, { ...short, maxLng: short.maxLng + 0.001 }],
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const dryRun of [true, false]) {
      const out = await t.mutation(internal.geoIndex.backfillGeoCells, {
        dryRun,
        checkBoxes: true,
      });
      expect(out).toMatchObject({
        isDone: true,
        examined: 4,
        same: 4,
        boxChecked: 4,
        boxShort: 1,
        noOutline: 0,
        boxShortIds: [ids[3]],
      });
      expect(lastTotal(log)).toContain('boxChecked 4, boxShort 1, noOutline 0');
      expect(lastTotal(log)).toContain(`short: ${ids[3]}`);
    }
    // Without it, no outline is read and nothing is counted.
    expect(await t.mutation(internal.geoIndex.backfillGeoCells, {})).toMatchObject({
      boxChecked: 0,
      boxShort: 0,
    });
    expect(lastTotal(log)).not.toContain('boxShort');
  });

  test('checkBoxes counts a listed body with no full outline', async () => {
    const t = harness();
    const [a] = await seed(t, BOXES.slice(0, 1));
    offAudit();
    await t.run(async (ctx) => {
      const o = await ctx.db
        .query('waterBodyOutlines')
        .withIndex('by_body_lod', (q) =>
          q.eq('waterBodyId', a as Id<'waterBodies'>).eq('lod', 'full'),
        )
        .first();
      if (o) await ctx.db.delete(o._id);
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(
      await t.mutation(internal.geoIndex.backfillGeoCells, { checkBoxes: true, pageSize: 1_000 }),
    ).toMatchObject({ examined: 1, boxChecked: 0, noOutline: 1 });
  });

  test('checkBoxes counts a full outline cut under another stamp, and checks no box against it', async () => {
    const t = harness();
    const [a] = await seed(t, BOXES.slice(0, 2));
    offAudit();
    await t.run(async (ctx) => {
      const o = await ctx.db
        .query('waterBodyOutlines')
        .withIndex('by_body_lod', (q) =>
          q.eq('waterBodyId', a as Id<'waterBodies'>).eq('lod', 'full'),
        )
        .first();
      if (o) await ctx.db.patch(o._id, { stamp: 'an older outline' });
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(
      await t.mutation(internal.geoIndex.backfillGeoCells, { checkBoxes: true, dryRun: true }),
    ).toMatchObject({
      examined: 2,
      boxChecked: 1,
      boxShort: 0,
      outlineBehind: 1,
      noOutline: 0,
      boxShortIds: [a],
    });
    expect(lastTotal(log)).toContain('boxChecked 1, boxShort 0, noOutline 0, outlineBehind 1');
  });
});

/** Every page of one audit pass, summed as its caller sums them. */
async function audit(t: T, pass: GeoAuditPass, pageSize = 2) {
  const counts = Object.fromEntries(GEO_AUDIT_KINDS.map((k) => [k, 0])) as Record<
    GeoAuditKind,
    number
  >;
  const samples: GeoAuditPage['samples'] = [];
  let examined = 0;
  let cursor: string | undefined;
  for (;;) {
    const page: GeoAuditPage = await t.query(internal.geoIndex.auditGeoCells, {
      pass,
      pageSize,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    examined += page.examined;
    for (const k of GEO_AUDIT_KINDS) counts[k] += page.counts[k];
    samples.push(...page.samples);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return { counts, samples, examined };
}

const none = Object.fromEntries(GEO_AUDIT_KINDS.map((k) => [k, 0]));

describe('the audit', () => {
  test('reads zero over rows the writer wrote', async () => {
    const t = harness();
    await seed(t, BOXES);
    expect(await audit(t, 'geo')).toEqual({ counts: none, samples: [], examined: ROWS });
    expect(await audit(t, 'shapes')).toEqual({
      counts: none,
      samples: [],
      examined: BOXES.length,
    });
    expect(await audit(t, 'bodies')).toEqual({
      counts: none,
      samples: [],
      examined: BOXES.length,
    });
  });

  test('the bodies pass finds a listed body the other passes cannot see, and passes over an unlisted one', async () => {
    const t = harness();
    const [shapeless, behind, removed] = (await seed(t, BOXES.slice(0, 3))) as [
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
    ];
    offAudit();
    await t.run(async (ctx: MutationCtx) => {
      const shapeOf = (id: Id<'waterBodies'>) =>
        ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
      // Bare writes, as no write path makes them: a listed body's shape row and geo rows gone (as
      // before the shape backfill reached it), another's shape box moved, and an unlisted body with
      // no shape row (as every unlisted body is).
      const s = await shapeOf(shapeless);
      if (s) await ctx.db.delete(s._id);
      for (const r of await ctx.db
        .query('waterBodyGeoCells')
        .withIndex('by_body', (q) => q.eq('waterBodyId', shapeless))
        .collect())
        await ctx.db.delete(r._id);
      const b = await shapeOf(behind);
      if (b) await ctx.db.patch(b._id, { bbox: { ...b.bbox, maxLat: b.bbox.maxLat + 0.01 } });
      await ctx.db.patch(removed, { reviewStatus: 'rejected' });
      const r = await shapeOf(removed);
      if (r) await ctx.db.delete(r._id);
    });
    // The paging passes see nothing of the shapeless body.
    expect((await audit(t, 'shapes')).samples.map((x) => x.waterBodyId)).not.toContain(shapeless);
    expect((await audit(t, 'geo')).samples.map((x) => x.waterBodyId)).not.toContain(shapeless);
    const bodies = await audit(t, 'bodies', 1);
    expect(bodies.counts).toEqual({ ...none, listedNoShape: 1, shapeBoxBehind: 1 });
    expect(bodies.samples).toEqual([
      { kind: 'listedNoShape', waterBodyId: shapeless },
      { kind: 'shapeBoxBehind', waterBodyId: behind },
    ]);
    expect(bodies.examined).toBe(3);
    expect(JSON.stringify(bodies)).not.toMatch(/Pond/);
  });

  test('finds each kind of disagreement, with sample ids and no names', async () => {
    const t = harness();
    const ids = await seed(t, BOXES);
    const [gone, unlisted, rowless, wrongCell, boxBehind, missing, extra] = ids as [
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
      Id<'waterBodies'>,
    ];
    const cells = (k: number) => geoCellsFor(BOXES[k] as BBox).length;
    offAudit();
    await t.run(async (ctx: MutationCtx) => {
      const rows = (id: Id<'waterBodies'>) =>
        ctx.db
          .query('waterBodyGeoCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .collect();
      // Bare writes, as no write path makes them.
      await ctx.db.delete(gone);
      await ctx.db.patch(unlisted, { reviewStatus: 'rejected' });
      const shape = await ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', rowless))
        .first();
      if (shape) await ctx.db.delete(shape._id);
      const [w] = await rows(wrongCell);
      if (w) await ctx.db.patch(w._id, { x: w.x + 7 });
      const [b] = await rows(boxBehind);
      if (b) await ctx.db.patch(b._id, { bbox: { ...b.bbox, maxLng: b.bbox.maxLng + 0.1 } });
      const [m] = await rows(missing);
      if (m) await ctx.db.delete(m._id);
      const [e] = await rows(extra);
      if (e) {
        await ctx.db.insert('waterBodyGeoCells', {
          waterBodyId: extra,
          z: e.z,
          x: e.x,
          y: e.y,
          bbox: e.bbox,
        });
      }
    });
    const geo = await audit(t, 'geo');
    expect(geo.counts).toEqual({
      ...none,
      bodyGone: cells(0),
      bodyUnlisted: cells(1),
      noShapeRow: cells(2),
      wrongCell: 1,
      boxBehind: 1,
    });
    const shapes = await audit(t, 'shapes');
    expect(shapes.counts).toEqual({ ...none, missingCell: 2, extraRow: 2 });
    expect(new Set(shapes.samples.map((s) => `${s.kind} ${s.waterBodyId}`))).toEqual(
      new Set([
        `missingCell ${wrongCell}`,
        `extraRow ${wrongCell}`,
        `missingCell ${missing}`,
        `extraRow ${extra}`,
      ]),
    );
    expect(new Set(geo.samples.map((s) => s.waterBodyId))).toEqual(
      new Set([gone, unlisted, rowless, wrongCell, boxBehind]),
    );
    // Ids only: no name reaches a sample.
    expect(JSON.stringify([geo, shapes])).not.toMatch(/Pond/);
  });

  test('keeps at most twenty samples a page', async () => {
    const t = harness();
    const ids = await seed(
      t,
      Array.from({ length: 22 }, (_, k) => around(-72.5 + k * 0.05, 44.3, 0.002)),
    );
    offAudit();
    await t.run(async (ctx) => {
      for (const id of ids) {
        const s = await ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
        if (s) await ctx.db.patch(s._id, { bbox: around(-60, 30, 0.002) });
      }
    });
    const page = await t.query(internal.geoIndex.auditGeoCells, { pass: 'shapes' });
    expect(page.counts.missingCell).toBe(22);
    expect(page.counts.extraRow).toBe(22);
    expect(page.samples).toHaveLength(20);
  });
});
