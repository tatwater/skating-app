import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **The skate door's reads are bounded** (B09 §7.1): with no signal the door reaches the tab's
 * *Try again*, or opens without what it couldn't read, and never waits on a read forever. The
 * native pieces (Convex, the stores, the location) are stubbed; the put-in lookup is a read that
 * never answers.
 */
const wire = vi.hoisted(() => ({
  queries: [] as string[],
  mutations: [] as string[],
  answers: {} as Record<string, () => Promise<unknown>>,
}));
vi.mock('./convex', () => ({
  convex: {
    query: vi.fn((fn: unknown) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      wire.queries.push(name);
      const answer = wire.answers[name];
      return answer ? answer() : new Promise(() => {});
    }),
    mutation: vi.fn(async (fn: unknown) => {
      wire.mutations.push(getFunctionName(fn as Parameters<typeof getFunctionName>[0]));
      return null;
    }),
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id' }));
vi.mock('expo-location', () => ({}));
vi.mock('./bodyCache', () => ({ resolveCachedBody: () => null }));
vi.mock('./draftStore', () => ({
  getDraft: () => null,
  getTrack: () => null,
  saveImportedTrack: vi.fn(),
}));
vi.mock('./dwellTracker', () => ({ getSuggestedSkateWindow: () => ({}) }));
vi.mock('./sheetStore', () => ({ getSheet: () => null }));

import { openDoor } from './sheetDoors';
import { SKATE_DOOR_READ_MS } from './watchSkates';

const NOW = Date.UTC(2027, 0, 16, 17);
const postable = {
  state: 'postable',
  activityId: 'k17skate',
  provider: 'garmin',
  credit: 'Garmin fēnix 8',
  startTime: NOW - 2 * 3600_000,
  endTime: NOW - 3600_000,
  waterBodyId: 'lake1',
  track: {
    path: {
      coordinates: [
        [-72.1, 43.6],
        [-72.2, 43.7],
      ],
    },
    times: [NOW - 2 * 3600_000, NOW - 3600_000],
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  wire.queries = [];
  wire.mutations = [];
  wire.answers = { 'deliveries:skateForSheet': async () => postable };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the skate door', () => {
  it('opens the sheet without a put-in when the put-in lookup never answers', async () => {
    let settled: unknown = 'pending';
    void openDoor({ skate: 'k17skate', at: '1' }, undefined, NOW).then((sheet) => {
      settled = sheet;
    });
    await vi.advanceTimersByTimeAsync(SKATE_DOOR_READ_MS);
    expect(wire.queries).toContain('accessPoints:accessForBody');
    expect(settled).not.toBe('pending');
    const sheet = settled as { reports: { sheet: { scalars: Record<string, unknown> } }[] };
    expect(sheet.reports[0]?.sheet.scalars.point).toEqual({ lat: 43.6, lng: -72.1 });
    expect(sheet.reports[0]?.sheet.scalars.putInId).toBeUndefined();
  });

  it('stamps the opened sheet once, and a gone skate never', async () => {
    void openDoor({ skate: 'k17skate', at: '1' }, undefined, NOW);
    await vi.advanceTimersByTimeAsync(SKATE_DOOR_READ_MS);
    expect(wire.mutations).toEqual(['skateInvitations:markSkateSheetOpened']);

    wire.mutations = [];
    wire.answers = {
      'deliveries:skateForSheet': async () => ({ state: 'gone' }),
      'gpsActivities:listMine': async () => [],
    };
    const closed = await openDoor({ skate: 'k17gone', at: '2' }, undefined, NOW);
    expect(closed).toMatchObject({ toList: true });
    expect(wire.mutations).toEqual([]);
  });

  it('reaches Try again when the server never answers', async () => {
    wire.answers = {};
    const opening = openDoor({ skate: 'k17skate', at: '1' }, undefined, NOW);
    const failed = expect(opening).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(SKATE_DOOR_READ_MS);
    await failed;
  });
});

describe('the edit door', () => {
  const stored = {
    _id: 'rep-1',
    waterBodyId: 'lake1',
    skateEndTime: NOW,
    iceTypes: [],
    surfaceTags: [],
    photoIds: [],
    hazardIdsCreated: [],
    point: { lat: 43.6, lng: -72.1 },
  };
  const scalarsOf = async (over: object) => {
    wire.answers = {
      'reports:get': async () => ({ ...stored, ...over }),
      'posts:getForReport': async () => null,
      'waterBodies:get': async () => null,
    };
    const sheet = await openDoor({ edit: 'rep-1' }, undefined, NOW);
    return (sheet as { reports: { sheet: { scalars: Record<string, unknown> } }[] }).reports[0]
      ?.sheet.scalars;
  };

  it('opens with the spot they placed and the line about it (D742)', async () => {
    const line = 'I parked at the bend.';
    expect(await scalarsOf({ pointPlaced: true, gettingOnNote: line })).toMatchObject({
      point: stored.point,
      accessNote: line,
    });
  });

  it('never takes the lake’s middle, kept where nobody placed a spot, for one they did', async () => {
    expect(await scalarsOf({})).not.toHaveProperty('point');
  });
});
