import { openPostSheet, type PostSheet, postSheetForEdit, sheetReducer } from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { describe, expect, it, vi } from 'vitest';
import { spotOf } from './accidentSpot';
import { addAccident, joinAccident, openWebDoor, restoreMatchesDoor } from './sheetDoors';

const NOW = Date.UTC(2026, 0, 10, 20);
let seq = 0;
const mint = () => `id-${++seq}`;

/** A Convex client that answers from a table of canned results, keyed by the query's arg shape. */
function fakeConvex(answers: {
  report?: unknown;
  post?: Record<string, unknown>;
  body?: unknown;
}): ConvexReactClient {
  return {
    query: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
      if ('reportId' in args)
        return answers.post?.postId !== undefined ? answers.post : answers.report;
      if ('waterBodyId' in args) return answers.body;
      return null;
    }),
  } as unknown as ConvexReactClient;
}

describe('openWebDoor', () => {
  it('a lake door opens one Report on it, with the author put-in default applied', async () => {
    const convex = fakeConvex({ body: { available: true, body: { name: 'Lake Morey' } } });
    const post = await openWebDoor(convex, { body: 'wb1' }, false, NOW);
    expect(post?.door).toBe('body');
    expect(post?.reports).toHaveLength(1);
    expect(post?.reports[0]?.sheet.waterBodyId).toBe('wb1');
    expect(post?.reports[0]?.bodyName).toBe('Lake Morey');
    expect(post?.reports[0]?.sheet.scalars.showPutIn).toBe(false);
  });

  it('a lake door with the name in the URL asks nothing of the server', async () => {
    const convex = fakeConvex({});
    const post = await openWebDoor(convex, { body: 'wb1', name: 'Morey' }, undefined, NOW);
    expect(post?.reports[0]?.bodyName).toBe('Morey');
    expect(convex.query).not.toHaveBeenCalled();
  });

  it('no params is a blank Post — the words lead and the lake is picked in the console', async () => {
    const post = await openWebDoor(fakeConvex({}), {}, undefined, NOW);
    expect(post?.door).toBe('page');
    expect(post?.reports[0]?.sheet.waterBodyId).toBeUndefined();
  });

  it('an edit door seeds from the published Report and its Post, and saves rather than posts', async () => {
    const convex = {
      query: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
        if (args.waterBodyId) return { available: true, body: { name: 'Lake Morey' } };
        // Two `reportId` queries: the Report, then its Post's words.
        return (convex.query as ReturnType<typeof vi.fn>).mock.calls.length === 1
          ? {
              _id: 'rep-1',
              waterBodyId: 'wb1',
              skateEndTime: NOW,
              iceTypes: ['black_ice'],
              surfaceTags: [],
              photoIds: [],
              hazardIdsCreated: [],
              point: { lat: 43.9, lng: -72.1 },
              notes: 'Glass.',
            }
          : { postId: 'post-1', title: 'Morey', body: 'Words.' };
      }),
    } as unknown as ConvexReactClient;
    const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
    expect(post?.mode).toMatchObject({ kind: 'edit', reportId: 'rep-1', postId: 'post-1' });
    // What the published Report already holds rides with the edit, so a cap never traps it (B07).
    expect(post?.mode).toMatchObject({ held: { iceTypes: 1, notes: 6 } });
    expect(post?.title).toBe('Morey');
    expect(post?.reports[0]?.sheet.scalars.notes).toBe('Glass.');
  });

  it('an edit door carries what the author said about being out on thin ice', async () => {
    const thinIceContext = { reach: 'near_shore', gear: ['ice_claws'], company: 'with_others' };
    const convex = fakeConvex({
      report: {
        _id: 'rep-1',
        waterBodyId: 'wb1',
        skateEndTime: NOW,
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        hazardIdsCreated: [],
        iceThickness: { readings: [{ valueCm: 3.175, method: 'measured' }] },
        thinIceContext,
      },
      body: { available: true, body: { name: 'Lake Morey' } },
    });
    const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
    expect(post?.reports[0]?.sheet.scalars.thinIceContext).toEqual(thinIceContext);
  });

  it('a Report that is gone, or not the viewer’s, is null rather than a blank console', async () => {
    const convex = { query: vi.fn(async () => null) } as unknown as ConvexReactClient;
    expect(await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW)).toBeNull();
  });
});

describe('restoreMatchesDoor', () => {
  const onMorey = (): PostSheet =>
    openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);

  it('a restored create answers a bare door, and the lake door it is about', () => {
    expect(restoreMatchesDoor(onMorey(), {})).toBe(true);
    expect(restoreMatchesDoor(onMorey(), { body: 'wb1' })).toBe(true);
  });

  it('a skate door keeps a draft already on that skate, or any touched one, and replaces an untouched one', () => {
    const onSkate = openPostSheet('activity', { activityId: 'a1' }, NOW, mint);
    expect(restoreMatchesDoor(onSkate, { skate: 'a1' })).toBe(true);
    expect(restoreMatchesDoor(onMorey(), { skate: 'a1' })).toBe(false);
    expect(restoreMatchesDoor({ ...onMorey(), dirty: true }, { skate: 'a1' })).toBe(true);
    const editing = { ...onSkate, mode: { kind: 'edit' as const, reportId: 'r1' } };
    expect(restoreMatchesDoor(editing, { skate: 'a1' })).toBe(false);
  });

  it('a different lake in the URL wins over an untouched restore', () => {
    expect(restoreMatchesDoor(onMorey(), { body: 'wb2' })).toBe(false);
  });

  /**
   * The case that costs real work: change the lake in the console, hand off to the map to draw a
   * hazard, come back — and the `?body=` in the address bar names a lake the Post is no longer
   * about. A URL is a door, not a command.
   */
  it('never overrules a sheet the author has touched', () => {
    expect(restoreMatchesDoor({ ...onMorey(), dirty: true }, { body: 'wb2' })).toBe(true);
  });

  it('but a dirty edit is still only its own Report’s', () => {
    const edit = postSheetForEdit(
      { reportId: 'rep-1', waterBodyId: 'wb1', skateEndTime: NOW, photoIds: [] },
      null,
      NOW,
      mint,
    );
    expect(restoreMatchesDoor({ ...edit, dirty: true }, { edit: 'rep-2' })).toBe(false);
  });

  it('an edit door only accepts that Report’s own sheet', () => {
    const edit = postSheetForEdit(
      { reportId: 'rep-1', waterBodyId: 'wb1', skateEndTime: NOW, photoIds: [] },
      null,
      NOW,
      mint,
    );
    expect(restoreMatchesDoor(edit, { edit: 'rep-1' })).toBe(true);
    expect(restoreMatchesDoor(edit, { edit: 'rep-2' })).toBe(false);
    // …and a create is never served to an edit door, nor an edit to a create door.
    expect(restoreMatchesDoor(onMorey(), { edit: 'rep-1' })).toBe(false);
    expect(restoreMatchesDoor(edit, {})).toBe(false);
  });
});

describe('Someone went through the ice, as a door', () => {
  const ACCIDENT = { who: ['companion'], at: NOW, outcome: 'hurt', whyWeak: ['current'] };
  const bbox = { minLat: 43.6, maxLat: 43.8, minLng: -72.4, maxLng: -72.2 };
  const editing = (pins: Record<string, unknown>) =>
    ({
      query: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
        if (args.waterBodyId) return { available: true, body: { name: 'Example Pond' } };
        if (args.hazardId) {
          const pin = pins[args.hazardId as string];
          if (pin instanceof Error) throw pin;
          return pin ?? null;
        }
        return {
          _id: 'rep-1',
          waterBodyId: 'wb1',
          skateEndTime: NOW,
          iceTypes: [],
          surfaceTags: [],
          photoIds: [],
          hazardIdsCreated: Object.keys(pins),
          accident: ACCIDENT,
        };
      }),
    }) as unknown as ConvexReactClient;

  it('opens a new report on that section, on the lake or before there is one', async () => {
    const convex = fakeConvex({ body: { available: true, body: { name: 'Example Pond' } } });
    const onLake = await openWebDoor(convex, { body: 'wb1', accident: true }, false, NOW);
    const sheet = onLake?.reports[0]?.sheet;
    expect(onLake?.reports[0]?.bodyName).toBe('Example Pond');
    expect(sheet?.waterBodyId).toBe('wb1');
    expect(sheet?.scalars).toMatchObject({ accident: { who: [] }, showPutIn: false });
    expect(Object.values(sheet?.collapsed ?? {}).every(Boolean)).toBe(true);
    const anywhere = await openWebDoor(convex, { accident: true }, undefined, NOW);
    expect(anywhere?.reports[0]?.sheet.scalars.accident).toEqual({ who: [] });
    expect(anywhere?.reports[0]?.sheet.waterBodyId).toBeUndefined();
  });

  it('an edit carries what was told, and knows the spot already on the map', async () => {
    const convex = editing({
      'h-gone': new Error('offline'),
      'h-other': { bbox },
      'h-pin': { bbox, wentThroughAt: NOW },
    });
    const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
    const report = post?.reports[0] as PostSheet['reports'][number];
    expect(report.sheet.scalars.accident).toEqual(ACCIDENT);
    const spot = spotOf(report);
    expect(spot?.hazardId).toBe('h-pin');
    expect(spot?.coord.lat).toBeCloseTo(43.7);
    expect(spot?.coord.lng).toBeCloseTo(-72.3);
  });

  it('an edit with no such pin has no spot yet', async () => {
    const post = await openWebDoor(editing({ 'h-other': { bbox } }), { edit: 'rep-1' }, true, NOW);
    expect(spotOf(post?.reports[0] as PostSheet['reports'][number])).toBeUndefined();
  });

  it('keeps a draft somebody has written in, and replaces one nobody has', () => {
    const post = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint);
    expect(restoreMatchesDoor({ ...post, dirty: true }, { accident: true })).toBe(true);
    expect(restoreMatchesDoor(post, { body: 'wb1', accident: true })).toBe(false);
  });
});

describe('joining a report already going', () => {
  const on = (waterBodyId?: string): PostSheet =>
    openPostSheet(
      'body',
      waterBodyId === undefined ? {} : { waterBodyId, bodyName: `Lake ${waterBodyId}` },
      NOW,
      mint,
    );
  const door = async (body?: string) =>
    (await openWebDoor(
      fakeConvex({ body: { available: true, body: { name: 'Example Pond' } } }),
      { ...(body === undefined ? {} : { body }), accident: true },
      undefined,
      NOW,
    )) as PostSheet;

  it('adds the section to the report on that lake, and keeps everything in it', async () => {
    const kept = { ...on('wb1'), title: 'A long day' };
    const joined = joinAccident(kept, await door('wb1'));
    expect(joined).toMatchObject({ reportId: kept.reports[0]?.id, added: true });
    expect(joined.post.title).toBe('A long day');
    expect(joined.post.reports).toHaveLength(1);
    expect(joined.post.reports[0]?.sheet.scalars.accident).toEqual({ who: [] });
    // Asked for again, there's nothing to add.
    expect(joinAccident(joined.post, await door('wb1'))).toEqual({
      post: joined.post,
      reportId: joined.reportId,
      added: false,
    });
  });

  it('gives the lake to a report that has none', async () => {
    const joined = joinAccident(on(), await door('wb1'));
    expect(joined.post.reports).toHaveLength(1);
    expect(joined.post.reports[0]).toMatchObject({ bodyName: 'Example Pond' });
    expect(joined.post.reports[0]?.sheet.waterBodyId).toBe('wb1');
  });

  it('is a second report when the draft is about another lake', async () => {
    const opened = await door('wb2');
    const joined = joinAccident(on('wb1'), opened);
    expect(joined.post.reports.map((r) => r.sheet.waterBodyId)).toEqual(['wb1', 'wb2']);
    expect(joined).toMatchObject({ reportId: opened.reports[0]?.id, added: true });
    expect(joined.post.dirty).toBe(true);
  });

  it('goes on the first report when no lake was named', async () => {
    const kept = on('wb1');
    const joined = joinAccident(kept, await door());
    expect(joined).toMatchObject({ reportId: kept.reports[0]?.id, added: true });
    expect(joined.post.reports[0]?.bodyName).toBe('Lake wb1');
  });

  it('adding it twice changes nothing', () => {
    const once = addAccident((on('wb1').reports[0] as PostSheet['reports'][number]).sheet);
    expect(addAccident(once)).toBe(once);
  });

  it('takes back the end time the sheet chose by itself, and keeps one the author chose', () => {
    const { sheet } = on('wb1').reports[0] as PostSheet['reports'][number];
    const now = { ms: Date.UTC(2027, 0, 9, 17), precision: 'minute' as const };
    const end = (key: string, defaulted?: true) =>
      addAccident(
        sheetReducer(sheet, {
          type: 'select',
          field: 'endTime',
          key,
          value: now,
          ...(defaulted ? { defaulted } : {}),
        }),
      ).fields.endTime.chips;
    expect(end('pinned', true)).toEqual([]);
    expect(end('pinned')).toHaveLength(1);
    expect(end('chosen')).toHaveLength(1);
  });
});
