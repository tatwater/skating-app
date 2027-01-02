import {
  editedAccess,
  openPostSheet,
  type PostSheet,
  postSheetForEdit,
  sheetReducer,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import { spotOf } from './accidentSpot';
import { addAccident, openWebDoor, restoreMatchesDoor } from './sheetDoors';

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
    query: vi.fn(
      async (fn: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => {
        if (getFunctionName(fn) === 'accessAlerts:forReportEdit') return { conditions: [] };
        if ('reportId' in args)
          return answers.post?.postId !== undefined ? answers.post : answers.report;
        if ('waterBodyId' in args) return answers.body;
        return null;
      },
    ),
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

  it.each([
    ['malformed or another table’s, refused by the server', () => Promise.reject(new Error('no'))],
    ['malformed or missing, answered with nothing', () => Promise.resolve(null)],
    ['a hidden lake’s', () => Promise.resolve({ available: false })],
  ])('an id that is %s opens the blank Post', async (_, answer) => {
    const convex = { query: vi.fn(answer) } as unknown as ConvexReactClient;
    const post = await openWebDoor(convex, { body: 'nonsense' }, false, NOW);
    expect(post?.door).toBe('page');
    expect(post?.reports).toHaveLength(1);
    expect(post?.reports[0]?.sheet.waterBodyId).toBeUndefined();
    expect(post?.reports[0]?.sheet.scalars.showPutIn).toBe(false);
  });

  it('waits out a dropped connection, whose read is held rather than refused, and keeps the lake', async () => {
    let answer: (lake: unknown) => void = () => {};
    const held = new Promise((resolve) => {
      answer = resolve;
    });
    const convex = { query: () => held } as unknown as ConvexReactClient;
    const opened = vi.fn();
    const opening = openWebDoor(convex, { body: 'wb1' }, undefined, NOW).then(opened);
    await new Promise((r) => setTimeout(r, 0));
    expect(opened).not.toHaveBeenCalled();
    answer({ available: true, body: { name: 'Lake Morey' } });
    await opening;
    expect(opened.mock.calls[0]?.[0].reports[0].sheet.waterBodyId).toBe('wb1');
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
        // Three `reportId` queries: the Report, its Post's words, and what was found getting on.
        const asked = (convex.query as ReturnType<typeof vi.fn>).mock.calls.length;
        if (asked === 4) return { conditions: ['icy_lot'], note: 'Spikes help.' };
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
              parkingAreaId: 'lot-1',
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
    expect(post?.reports[0]?.sheet.scalars.parkingAreaId).toBe('lot-1');
    // What they found there is theirs to change, and unchanged it isn't sent.
    expect(post?.reports[0]?.sheet.fields.accessConditions.chips[0]?.value).toBe('icy_lot');
    expect(post?.reports[0]?.sheet.scalars.accessNote).toBe('Spikes help.');
    expect(post && editedAccess(post)).toBeUndefined();
    expect(post?.mode).toHaveProperty('access');
  });

  it('an edit door opens with the line about a spot they placed (D742)', async () => {
    let asked = 0;
    const convex = {
      query: async () => {
        asked += 1;
        if (asked === 1)
          return {
            _id: 'rep-1',
            waterBodyId: 'wb1',
            skateEndTime: NOW,
            iceTypes: [],
            surfaceTags: [],
            photoIds: [],
            hazardIdsCreated: [],
            point: { lat: 43.9, lng: -72.1 },
            pointPlaced: true,
            gettingOnNote: 'I parked at the bend.',
          };
        return asked === 4 ? { conditions: [] } : null;
      },
    } as unknown as ConvexReactClient;
    const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
    expect(post?.reports[0]?.sheet.scalars.accessNote).toBe('I parked at the bend.');
    // Left alone, nothing of it is sent as found at a launch.
    expect(post && editedAccess(post)).toBeUndefined();
  });

  it('an edit door that can’t read what was filed at the launch opens, and leaves that alone', async () => {
    let asked = 0;
    const convex = {
      query: async () => {
        asked += 1;
        if (asked === 1)
          return {
            _id: 'rep-1',
            waterBodyId: 'wb1',
            skateEndTime: NOW,
            iceTypes: [],
            surfaceTags: [],
            photoIds: [],
            hazardIdsCreated: [],
          };
        throw new Error('no');
      },
    } as unknown as ConvexReactClient;
    const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
    expect(post?.mode).not.toHaveProperty('access');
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

  it('an edit door draws a put-in only where the author placed one', async () => {
    const point = { lat: 43.9, lng: -72.1 };
    const pointOf = async (over: object) => {
      const report = {
        _id: 'rep-1',
        waterBodyId: 'wb1',
        skateEndTime: NOW,
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        hazardIdsCreated: [],
        point,
        ...over,
      };
      const convex = fakeConvex({
        report,
        body: { available: true, body: { name: 'Lake Morey' } },
      });
      const post = await openWebDoor(convex, { edit: 'rep-1' }, undefined, NOW);
      return post?.reports[0]?.sheet.scalars.point;
    };
    // The lake's middle, stored for a report that gave no point: nobody put in there.
    expect(await pointOf({})).toBeUndefined();
    expect(await pointOf({ pointPlaced: true })).toEqual(point);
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
    expect(restoreMatchesDoor(openPostSheet('page', {}, NOW, mint), {})).toBe(true);
    expect(restoreMatchesDoor({ ...onMorey(), dirty: true }, {})).toBe(true);
    expect(restoreMatchesDoor(onMorey(), { body: 'wb1' })).toBe(true);
  });

  it('a bare door starts on no lake: one its page filled in, untouched, does not answer it', () => {
    expect(restoreMatchesDoor(onMorey(), {})).toBe(false);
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

describe('an edit of a report that says someone went through the ice', () => {
  const ACCIDENT = { who: ['companion'], at: NOW, outcome: 'hurt', whyWeak: ['current'] };
  const bbox = { minLat: 43.6, maxLat: 43.8, minLng: -72.4, maxLng: -72.2 };
  const editing = (pins: Record<string, unknown>) =>
    ({
      query: vi.fn(
        async (fn: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => {
          if (getFunctionName(fn) === 'accessAlerts:forReportEdit') return { conditions: [] };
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
        },
      ),
    }) as unknown as ConvexReactClient;

  it('carries what was told, and knows the spot already on the map', async () => {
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

  it('has no spot yet with no such pin', async () => {
    const post = await openWebDoor(editing({ 'h-other': { bbox } }), { edit: 'rep-1' }, true, NOW);
    expect(spotOf(post?.reports[0] as PostSheet['reports'][number])).toBeUndefined();
  });
});

describe('adding the accident section', () => {
  const { sheet } = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint)
    .reports[0] as PostSheet['reports'][number];

  it('adding it twice changes nothing', () => {
    const once = addAccident(sheet);
    expect(once.scalars.accident).toEqual({ who: [] });
    expect(addAccident(once)).toBe(once);
  });

  it('takes back the end time the sheet chose by itself, and keeps one the author chose', () => {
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
