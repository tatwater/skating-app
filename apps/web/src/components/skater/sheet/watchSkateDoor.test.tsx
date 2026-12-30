import { api } from '@skating/convex/api';
import { openPostSheet, reportEndMs, sheetReducer, updateReport } from '@skating/core';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSheetTracksForTests, sheetTracks } from '@/lib/sheetTracks';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { lakeIsTracks } from './sheetModel';
import { markSkateSheetOpened } from './skateSheetOpened';
import {
  openSkateDoor,
  type PostableSkate,
  readSkate,
  type SkateForSheet,
  skateRefusal,
  skateTimedPoints,
  skateWindow,
  withWatchSkate,
} from './watchSkateDoor';

const START = Date.UTC(2027, 0, 16, 14, 30);
const END = START + 2 * 3_600_000;

const skate = (over: Partial<PostableSkate> = {}): PostableSkate =>
  ({
    state: 'postable',
    activityId: 'act1',
    provider: 'garmin',
    credit: 'Garmin fēnix 8',
    startTime: START,
    endTime: END,
    waterBodyId: 'mascoma',
    track: {
      path: {
        type: 'LineString',
        coordinates: [
          [-72.1, 43.6],
          [-72.11, 43.61],
          [-72.12, 43.62],
        ],
      },
      times: [START, START + 3_600_000, END],
    },
    ...over,
  }) as PostableSkate;

/** A client that answers by function name, and counts what it was asked. */
function fakeClient(answers: Record<string, unknown>) {
  const query = vi.fn(async (ref: unknown, _args?: unknown) => {
    const name = getFunctionName(ref as never);
    const a = answers[name];
    if (a instanceof Error) throw a;
    return a;
  });
  const mutation = vi.fn(async () => null);
  return { query, mutation } as unknown as {
    query: typeof query;
    mutation: typeof mutation;
  } & Parameters<typeof openSkateDoor>[0];
}

const mascoma = { available: true, body: { name: 'Mascoma Lake' } };

beforeEach(() => resetSheetTracksForTests());

describe('skateTimedPoints', () => {
  it('pairs every point with its time', () => {
    expect(skateTimedPoints(skate().track)).toEqual([
      { lat: 43.6, lng: -72.1, t: START },
      { lat: 43.61, lng: -72.11, t: START + 3_600_000 },
      { lat: 43.62, lng: -72.12, t: END },
    ]);
  });

  it('is nothing for a skate with no track, or times that don’t line up with it', () => {
    expect(skateTimedPoints(null)).toEqual([]);
    const track = skate().track;
    expect(skateTimedPoints(track && { ...track, times: [START] })).toEqual([]);
  });
});

describe('withWatchSkate', () => {
  const blank = () => openPostSheet('activity', {}, END + 60_000, () => crypto.randomUUID());

  it('links the skate, seeds its lake and times, and holds its timed points for photos', () => {
    const post = blank();
    const id = post.reports[0]?.id as string;
    const next = withWatchSkate(post, id, skate(), 'Mascoma Lake');
    const report = next.reports[0];
    expect(report?.activityId).toBe('act1');
    expect(report?.sheet.waterBodyId).toBe('mascoma');
    expect(report?.bodyName).toBe('Mascoma Lake');
    expect(report && reportEndMs(report)).toBe(END);
    expect(report?.sheet.scalars.skateStartTime).toBe(START);
    expect(sheetTracks().act1).toHaveLength(3);
    expect(sheetTracks().act1?.[1]).toEqual({
      lat: 43.61,
      lng: -72.11,
      timestamp: START + 3_600_000,
    });
  });

  it('brings the lake and times alone for a skate kept without a track: nothing to place along', () => {
    const post = blank();
    const id = post.reports[0]?.id as string;
    const next = withWatchSkate(post, id, skate({ track: null }), 'Mascoma Lake');
    expect(next.reports[0]?.sheet.waterBodyId).toBe('mascoma');
    expect(sheetTracks().act1).toBeUndefined();
    // The lake is only the nearest one, so it can still be changed. One a track is on can't.
    expect(lakeIsTracks(next.reports[0] as never)).toBe(false);
    const tracked = withWatchSkate(post, id, skate(), 'Mascoma Lake');
    expect(lakeIsTracks(tracked.reports[0] as never)).toBe(true);
  });

  it('leaves the lake to be picked when its name can’t be read', () => {
    const post = blank();
    const id = post.reports[0]?.id as string;
    const next = withWatchSkate(post, id, skate(), null);
    expect(next.reports[0]?.sheet.waterBodyId).toBeUndefined();
    expect(next.reports[0]?.activityId).toBe('act1');
  });

  it('gives a skate with no end after its start its start as the end, and no start the sheet would refuse', () => {
    for (const endTime of [undefined, START, START - 1]) {
      const post = blank();
      const id = post.reports[0]?.id as string;
      const report = withWatchSkate(post, id, skate({ endTime }), 'Mascoma Lake').reports[0];
      expect(report && reportEndMs(report)).toBe(START);
      expect(report?.sheet.scalars.skateStartTime).toBeUndefined();
      expect(report?.sheet.touchedScalars.skateStartTime).toBeUndefined();
    }
    expect(skateWindow({ startTime: START, endTime: END })).toEqual({
      startTime: START,
      endTime: END,
      hasStart: true,
    });
  });

  it('keeps a start the author already chose, even for a skate with no end', () => {
    const post = blank();
    const id = post.reports[0]?.id as string;
    const chosen = updateReport(post, id, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'skateStartTime', value: START - 5 }),
    }));
    const report = withWatchSkate(chosen, id, skate({ endTime: undefined }), null).reports[0];
    expect(report?.sheet.scalars.skateStartTime).toBe(START - 5);
  });
});

describe('skateRefusal', () => {
  it('says each state that can’t start a report in its own words', () => {
    expect(skateRefusal({ state: 'gone' })).toEqual({ words: SKATE_DOOR_WORDS.gone });
    expect(
      skateRefusal({ state: 'posted', reportId: 'r1' } as SkateForSheet & { state: 'posted' }),
    ).toEqual({
      words: SKATE_DOOR_WORDS.posted,
      reportId: 'r1',
    });
    expect(skateRefusal({ state: 'tooOld' })).toEqual({ words: SKATE_DOOR_WORDS.tooOld });
    expect(SKATE_DOOR_WORDS.tooOld).toMatch(/within seven days/);
  });
});

describe('readSkate', () => {
  it('reads the skate whole, and a read that fails is said as such, never as gone', async () => {
    const ok = fakeClient({ 'deliveries:skateForSheet': skate() });
    expect(await readSkate(ok, 'act1')).toEqual(skate());
    expect(ok.query.mock.calls[0]?.[1]).toEqual({ activityId: 'act1' });
    const down = fakeClient({ 'deliveries:skateForSheet': new Error('offline') });
    expect(await readSkate(down, 'act1')).toEqual({ state: 'failed' });
    // A mangled link's id is refused by the validator: gone, never "try again".
    const mangled = fakeClient({
      'deliveries:skateForSheet': new Error(
        'ArgumentValidationError: Value does not match validator. Path: .activityId',
      ),
    });
    expect(await readSkate(mangled, 'abc')).toEqual({ state: 'gone' });
  });
});

describe('openSkateDoor', () => {
  it('opens an untouched Post on the skate and stamps it opened, once', async () => {
    const convex = fakeClient({
      'deliveries:skateForSheet': skate(),
      'waterBodies:get': mascoma,
    });
    const opened = await openSkateDoor(convex, 'act1', false, END + 60_000);
    expect(opened.kind).toBe('sheet');
    if (opened.kind !== 'sheet') return;
    expect(opened.sheet.door).toBe('activity');
    expect(opened.sheet.dirty).toBe(false);
    expect(opened.sheet.reports).toHaveLength(1);
    expect(opened.sheet.reports[0]?.activityId).toBe('act1');
    expect(opened.sheet.reports[0]?.bodyName).toBe('Mascoma Lake');
    expect(opened.sheet.reports[0]?.sheet.scalars.showPutIn).toBe(false);
    expect(convex.mutation).toHaveBeenCalledTimes(1);
    expect(convex.mutation).toHaveBeenCalledWith(api.skateInvitations.markSkateSheetOpened, {
      activityId: 'act1',
    });
  });

  it('opens with no lake when the lake can’t be read, for the person to pick', async () => {
    const convex = fakeClient({
      'deliveries:skateForSheet': skate(),
      'waterBodies:get': new Error('offline'),
    });
    const opened = await openSkateDoor(convex, 'act1', undefined, END + 60_000);
    expect(opened.kind === 'sheet' && opened.sheet.reports[0]?.sheet.waterBodyId).toBeUndefined();
    const unlisted = fakeClient({
      'deliveries:skateForSheet': skate({ waterBodyId: undefined }),
    });
    const bare = await openSkateDoor(unlisted, 'act1', undefined, END + 60_000);
    expect(bare.kind === 'sheet' && bare.sheet.reports[0]?.bodyName).toBeUndefined();
    expect(unlisted.query).toHaveBeenCalledTimes(1);
  });

  it('opens nothing, holds no track and stamps nothing for a door left while it read', async () => {
    const convex = fakeClient({
      'deliveries:skateForSheet': skate(),
      'waterBodies:get': mascoma,
    });
    expect(await openSkateDoor(convex, 'act1', undefined, END, () => false)).toEqual({
      kind: 'left',
    });
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(sheetTracks().act1).toBeUndefined();
  });

  it.each([
    [{ state: 'gone' }, { words: SKATE_DOOR_WORDS.gone }],
    [
      { state: 'posted', reportId: 'r1' },
      { words: SKATE_DOOR_WORDS.posted, reportId: 'r1' },
    ],
    [{ state: 'tooOld' }, { words: SKATE_DOOR_WORDS.tooOld }],
    [new Error('offline'), { words: SKATE_DOOR_WORDS.failed }],
  ])('opens nothing, and stamps nothing, for %o', async (answer, refusal) => {
    const convex = fakeClient({ 'deliveries:skateForSheet': answer });
    expect(await openSkateDoor(convex, 'act1', undefined, END)).toEqual({
      kind: 'refused',
      refusal,
    });
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});

describe('markSkateSheetOpened', () => {
  it('calls the reminders’ own mutation, and never lets a failed stamp reach the person', async () => {
    expect(getFunctionName(api.skateInvitations.markSkateSheetOpened)).toBe(
      'skateInvitations:markSkateSheetOpened',
    );
    const mutation = vi.fn(async () => {
      throw new Error('no such function');
    });
    expect(() => markSkateSheetOpened({ mutation } as never, 'act1')).not.toThrow();
    await Promise.resolve();
    expect(mutation).toHaveBeenCalledWith(api.skateInvitations.markSkateSheetOpened, {
      activityId: 'act1',
    });
  });
});
