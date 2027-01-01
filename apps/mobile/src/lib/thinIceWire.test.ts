import {
  type PostDraft,
  type PostSheet,
  type SheetAction,
  sheetReducer,
  updateReport,
} from '@skating/core';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The optional answers about thin ice (D502), all the way from the sheet to the wire: saved with no
 * signal, opened again, posted from the queue, and opened and saved as an edit. Each step has a list
 * of fields somewhere, and a field missing from one is lost without a word. The native pieces are
 * stubbed; the drafts go through JSON as they do on the phone.
 */
const phone = vi.hoisted(() => ({
  drafts: new Map<string, string>(),
  offline: false,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  report: null as Record<string, unknown> | null,
}));
vi.mock('./convex', () => ({
  convex: {
    query: vi.fn(async (fn: unknown) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      return name === 'reports:get' ? phone.report : null;
    }),
    mutation: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      if (phone.offline) throw new Error('Network request failed');
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      phone.calls.push({ name, args });
      return name === 'posts:create' ? { postId: 'post-1', reportIds: ['rep-1'] } : 'ok';
    }),
  },
}));
let minted = 0;
vi.mock('expo-crypto', () => ({ randomUUID: () => `id-${++minted}` }));
vi.mock('expo-location', () => ({}));
vi.mock('../components/photoPipeline', () => ({ uploadToStorage: vi.fn() }));
vi.mock('./draftPhotos', () => ({
  isPersistedUri: () => true,
  persistDraftPhoto: vi.fn(),
  deleteDraftPhotoFiles: vi.fn(),
}));
vi.mock('./draftStore', () => ({
  getDraft: (id: string) => {
    const row = phone.drafts.get(id);
    return row ? JSON.parse(row) : null;
  },
  saveDraft: (d: PostDraft) => void phone.drafts.set(d.id, JSON.stringify(d)),
  listDrafts: () => [...phone.drafts.values()].map((row) => JSON.parse(row)),
  deleteDraft: (id: string) => void phone.drafts.delete(id),
  getHazardItem: () => null,
  listHazardItems: () => [],
  saveHazardItem: vi.fn(),
  deleteHazardItem: vi.fn(),
  getTrack: () => null,
  listTracks: () => [],
  saveTrack: vi.fn(),
  deleteTrack: vi.fn(),
  saveImportedTrack: vi.fn(),
}));
vi.mock('./bodyCache', () => ({ resolveCachedBody: () => null }));
vi.mock('./dwellTracker', () => ({ getSuggestedSkateWindow: () => ({}) }));
vi.mock('./trackPoints', () => ({
  phonePlacementKnown: () => undefined,
  queuedPlacementKnown: () => undefined,
}));

import { flushDrafts } from './flushService';
import { postSheet, saveSheetAsDraft, saveSheetEdit } from './sheetActions';
import { openDoor } from './sheetDoors';
import { tapGear, tapReach } from './thinIceSheet';

const NOW = Date.now();
const answers = tapGear(tapReach(undefined, 'near_shore'), 'throw_rope');

const act = (post: PostSheet, ...actions: SheetAction[]) =>
  updateReport(post, post.reports[0]?.id ?? '', (r) => ({
    ...r,
    sheet: actions.reduce(sheetReducer, r.sheet),
  }));
async function open(params: Parameters<typeof openDoor>[0]): Promise<PostSheet> {
  const post = await openDoor(params, undefined, NOW);
  if (post === null || !('reports' in post)) throw new Error('the door did not open');
  return post;
}
/** A finished sheet on thin ice, with a spot that only didn't hold and the answers given. */
const thinSheet = async () =>
  act(
    await open({}),
    { type: 'setBody', waterBodyId: 'wb1' },
    {
      type: 'select',
      field: 'endTime',
      key: 'picked',
      value: { ms: NOW - 3_600_000, precision: 'minute' },
    },
    { type: 'select', field: 'quality', key: 'great', value: 'great' },
    { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
    {
      type: 'select',
      field: 'suitability',
      key: 'beginner_friendly',
      value: 'beginner_friendly',
    },
    { type: 'selectThicknessBand', band: 'under_2' },
    {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: { method: 'estimated', supportable: false, where: { sector: 'N' } },
    },
    { type: 'setScalar', key: 'thinIceContext', value: answers },
  );
const sent = (name: string) => phone.calls.find((c) => c.name === name)?.args;

beforeEach(() => {
  phone.drafts.clear();
  phone.calls = [];
  phone.offline = false;
  phone.report = null;
});

describe('the answers about thin ice', () => {
  it('survive a saved draft and its reopening, and post', async () => {
    const saved = await saveSheetAsDraft(await thinSheet(), NOW);
    const reopened = await open({ draft: saved.draftId });
    expect(reopened.reports[0]?.sheet.scalars.thinIceContext).toEqual(answers);
    await postSheet(reopened, NOW);
    expect(sent('posts:create')?.reports).toMatchObject([
      { thinIceContext: answers, suitability: 'experienced_only', skateQuality: 'great' },
    ]);
  });

  it('wait out no signal in the queue, with the spot that only didn’t hold', async () => {
    phone.offline = true;
    expect(await postSheet(await thinSheet(), NOW)).toEqual({ kind: 'queued' });
    phone.offline = false;
    await flushDrafts();
    const [report] = (sent('posts:create')?.reports ?? []) as {
      thinIceContext: unknown;
      iceThickness: { readings: unknown[] };
    }[];
    expect(report?.thinIceContext).toEqual(answers);
    expect(report?.iceThickness.readings).toContainEqual({
      method: 'estimated',
      supportable: false,
      where: { sector: 'N' },
    });
    expect(phone.drafts.size).toBe(0);
  });

  it('come back on an edit, go out with it, and go when the ice wasn’t thin', async () => {
    phone.report = {
      _id: 'rep-1',
      waterBodyId: 'wb1',
      skateEndTime: NOW - 3_600_000,
      iceTypes: [{ type: 'black_ice' }],
      surfaceTags: [],
      suitability: 'experienced_only',
      iceThickness: { readings: [{ method: 'measured', valueCm: 3.81 }] },
      thinIceContext: answers,
      point: { lat: 44, lng: -72 },
      photoIds: [],
      hazardIdsCreated: [],
    };
    const post = await open({ edit: 'rep-1' });
    expect(post.reports[0]?.sheet.scalars.thinIceContext).toEqual(answers);
    await saveSheetEdit(post, NOW);
    expect(sent('reports:update')?.thinIceContext).toEqual(answers);

    phone.calls = [];
    const corrected = act(post, {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: { method: 'measured', valueCm: 12.7 },
    });
    await saveSheetEdit(corrected, NOW);
    expect(sent('reports:update')).toBeDefined();
    expect(sent('reports:update')).not.toHaveProperty('thinIceContext');
  });
});

describe('a photo’s spot and who put it there (D746)', () => {
  it('goes from the phone’s queue: the person’s own pin says so, the app’s doesn’t', async () => {
    const coord = { lat: 44, lng: -72 };
    const photo = (id: string) => ({ id, fullUri: `${id}:full`, thumbUri: `${id}:thumb` });
    const post = await thinSheet();
    phone.offline = true;
    await postSheet(
      updateReport(post, post.reports[0]?.id ?? '', (r) => ({
        ...r,
        photos: [
          {
            ...photo('mine'),
            coord,
            placeOnMap: true,
            placement: 'hand' as const,
            spotPicked: true as const,
          },
          { ...photo('app'), coord, placeOnMap: true },
        ],
      })),
      NOW,
    );
    phone.offline = false;
    await flushDrafts();
    const [mine, app] = phone.calls.filter((c) => c.name === 'photos:create').map((c) => c.args);
    expect(mine).toMatchObject({ coord, placeOnMap: true, placedByHand: true });
    expect(app).toMatchObject({ coord, placeOnMap: true });
    expect(app).not.toHaveProperty('placedByHand');
  });
});
