import {
  type AccidentInput,
  accidentPinType,
  type HazardQueueItem,
  hazardCenterPoint,
  type PostDraft,
  type PostSheet,
  pointRadiusShape,
  type SheetAction,
  sheetReducer,
  updateReport,
} from '@skating/core';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Someone went through the ice, from the sheet to the wire** (D503): the spot is one pin on the map
 * whichever goes first, whatever the signal does, and through a restart; and the section survives a
 * saved draft and the queue. The native pieces are stubbed, and both queues go through JSON as they do
 * on the phone.
 */
const phone = vi.hoisted(() => ({
  drafts: new Map<string, string>(),
  hazards: new Map<string, string>(),
  offline: false,
  /** Calls that land on the server and whose answer never comes back. */
  loseAnswer: new Set<string>(),
  refuse: new Map<string, unknown>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  report: null as Record<string, unknown> | null,
  /** The server's own pins, one per idempotency key. */
  pins: new Map<string, string>(),
}));
vi.mock('./convex', () => ({
  convex: {
    query: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      if (phone.offline) throw new Error('Network request failed');
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      if (name === 'reports:get') return phone.report;
      if (name === 'hazards:get')
        return args.hazardId === 'hz-went'
          ? { _id: 'hz-went', wentThroughAt: 1 }
          : { _id: args.hazardId };
      return null;
    }),
    mutation: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      if (phone.offline) throw new Error('Network request failed');
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      const refusal = phone.refuse.get(name);
      if (refusal !== undefined) throw refusal;
      phone.calls.push({ name, args });
      let answer: unknown = 'ok';
      if (name === 'posts:create') answer = { postId: 'post-1', reportIds: ['rep-1'] };
      if (name === 'hazards:create') {
        const key = args.idempotencyKey as string;
        if (!phone.pins.has(key)) phone.pins.set(key, `hz-${phone.pins.size + 1}`);
        answer = phone.pins.get(key);
      }
      if (phone.loseAnswer.delete(name)) throw new Error('Network request failed');
      return answer;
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
const read = (rows: Map<string, string>, id: string) => {
  const row = rows.get(id);
  return row ? JSON.parse(row) : null;
};
const all = (rows: Map<string, string>) => [...rows.values()].map((row) => JSON.parse(row));
vi.mock('./draftStore', () => ({
  getDraft: (id: string) => read(phone.drafts, id),
  saveDraft: (d: PostDraft) => void phone.drafts.set(d.id, JSON.stringify(d)),
  listDrafts: () => all(phone.drafts),
  deleteDraft: (id: string) => void phone.drafts.delete(id),
  getHazardItem: (id: string) => read(phone.hazards, id),
  listHazardItems: () => all(phone.hazards),
  saveHazardItem: (i: HazardQueueItem) => void phone.hazards.set(i.id, JSON.stringify(i)),
  deleteHazardItem: (id: string) => void phone.hazards.delete(id),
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

import {
  accidentPinState,
  accidentSpotOf,
  pinsHeldElsewhere,
  placedSpotFor,
  withAccidentSpot,
} from './accidentPin';
import {
  keepDrawnSpot,
  putSpotOnMap,
  removeAccidentSection,
  spotLeftOff,
} from './accidentPinActions';
import { reportToWaitOn } from './accidentSheet';
import { getHazardItem, listDrafts, listHazardItems } from './draftStore';
import { flushDrafts } from './flushService';
import { postSheet, saveSheetAsDraft, saveSheetEdit } from './sheetActions';
import { doorHref, doorKey, openDoor } from './sheetDoors';
import { getSheet, setSheet, updateSheet } from './sheetStore';

const NOW = Date.now();
const HOUR = 3_600_000;
const WENT_IN = NOW - 2 * HOUR;
const SPOT = pointRadiusShape({ lat: 44.1, lng: -72.4 }, 50);
const ELSEWHERE = pointRadiusShape({ lat: 44.2, lng: -72.5 }, 50);
const told: AccidentInput = {
  who: ['me'],
  at: WENT_IN,
  outcome: 'serious',
  whyWeak: ['rotten'],
  rescue: 'The Example Pond fire department',
};

const openSheet = () => {
  const post = getSheet();
  if (post === null) throw new Error('no sheet is open');
  return post;
};
const first = () => {
  const report = openSheet().reports[0];
  if (report === undefined) throw new Error('no report');
  return report;
};
const act = (...actions: SheetAction[]) =>
  updateSheet((post) =>
    updateReport(post, first().id, (r) => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) })),
  );
async function door(params: Parameters<typeof openDoor>[0]): Promise<PostSheet> {
  const post = await openDoor(params, undefined, NOW);
  if (post === null || !('reports' in post)) throw new Error('the door did not open');
  setSheet(post);
  return post;
}
/** The accident's door on Example Pond, told and with its spot tapped. */
async function sheetWithSpot(accident: AccidentInput = told) {
  await door({ body: 'pond', name: 'Example Pond', accident: '1' });
  act({ type: 'setScalar', key: 'accident', value: accident });
  keepDrawnSpot(first().id, SPOT);
}
const state = () => {
  const spot = accidentSpotOf(first().sheet);
  return accidentPinState(spot, spot && 'pinId' in spot ? getHazardItem(spot.pinId) : null);
};
const sent = (name: string) => phone.calls.filter((c) => c.name === name).map((c) => c.args);
const posted = () => (sent('posts:create')[0]?.reports ?? []) as Record<string, unknown>[];
/** What the restart leaves: the two queues, and no sheet. */
const restart = () => setSheet(null);
/** The section's look for a spot already placed, as it runs when it opens. */
function takeUpPlacedSpot(own: Parameters<typeof placedSpotFor>[0]['own'] = []) {
  const { id } = first();
  const spot = placedSpotFor({
    waterBodyId: 'pond',
    items: listHazardItems(),
    own,
    around: NOW,
    taken: pinsHeldElsewhere(listDrafts(), getSheet(), id),
  });
  updateSheet((p) =>
    updateReport(p, id, (r) => ({ ...r, sheet: withAccidentSpot(r.sheet, spot) }), { quiet: true }),
  );
  return spot;
}

beforeEach(() => {
  phone.drafts.clear();
  phone.hazards.clear();
  phone.pins.clear();
  phone.loseAnswer.clear();
  phone.refuse.clear();
  phone.calls = [];
  phone.offline = false;
  phone.report = null;
  setSheet(null);
});

describe('the spot, put on the map now', () => {
  it('goes at once with when it was, and the report carries the same pin', async () => {
    await sheetWithSpot();
    expect(state()).toBe('drawn');
    expect(await putSpotOnMap(first().id)).toMatchObject({ kind: 'posted' });
    expect(state()).toBe('onMap');
    expect(sent('hazards:create')).toMatchObject([
      {
        type: 'thawed_rotten',
        wentThroughAt: WENT_IN,
        capturedAt: WENT_IN,
        waterBodyId: 'pond',
      },
    ]);
    expect(await postSheet(openSheet(), NOW)).toEqual({ kind: 'posted', reportId: 'rep-1' });
    expect(sent('hazards:create')).toHaveLength(1);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('is on the phone before it is sent, and says nothing of the map until it lands', async () => {
    phone.offline = true;
    await sheetWithSpot();
    const going = putSpotOnMap(first().id);
    expect(listHazardItems()).toHaveLength(1);
    expect(await going).toMatchObject({ kind: 'kept' });
    expect(state()).toBe('waiting');
    // Tapped again, it is still the one pin.
    expect(await putSpotOnMap(first().id)).toMatchObject({ kind: 'kept' });
    phone.offline = false;
    await flushDrafts();
    expect(state()).toBe('onMap');
    expect(await putSpotOnMap(first().id)).toMatchObject({ kind: 'posted' });
    await postSheet(openSheet(), NOW);
    expect(sent('hazards:create')).toHaveLength(1);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('says nothing of how anyone is', async () => {
    await sheetWithSpot();
    await putSpotOnMap(first().id);
    expect(JSON.stringify(sent('hazards:create'))).not.toMatch(/outcome|serious|rescue|fire/);
  });

  it('is one pin when the answer to the first send is lost', async () => {
    phone.loseAnswer.add('hazards:create');
    await sheetWithSpot();
    expect(await putSpotOnMap(first().id)).toMatchObject({ kind: 'kept' });
    await postSheet(openSheet(), NOW);
    const keys = sent('hazards:create').map((a) => a.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
    expect(phone.pins.size).toBe(1);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('refused, is not on the map, not in the queue, and doesn’t hold the report', async () => {
    phone.refuse.set('hazards:create', new ConvexError('That lake was removed.'));
    await sheetWithSpot();
    expect(await putSpotOnMap(first().id)).toEqual({
      kind: 'refused',
      message: 'That lake was removed.',
    });
    expect(listHazardItems()).toEqual([]);
    expect(state()).toBe('drawn');
    expect(await postSheet(openSheet(), NOW)).toMatchObject({ kind: 'posted' });
    expect(listHazardItems()).toEqual([]);
  });

  it('stays where it is once it has been placed', async () => {
    await sheetWithSpot();
    keepDrawnSpot(first().id, ELSEWHERE);
    await putSpotOnMap(first().id);
    keepDrawnSpot(first().id, SPOT);
    expect(accidentSpotOf(first().sheet)).toMatchObject({ shape: ELSEWHERE });
    expect(sent('hazards:create')).toMatchObject([{ geometry: { coordinates: [-72.5, 44.2] } }]);
  });

  it('refused with the post, then moved: posting again sends where it is now', async () => {
    phone.refuse.set('hazards:create', new ConvexError('That spot is on land.'));
    phone.refuse.set('posts:create', new ConvexError('Not now.'));
    await sheetWithSpot();
    await postSheet(openSheet(), NOW);
    expect(state()).toBe('refused');
    phone.refuse.clear();
    phone.calls.length = 0;
    keepDrawnSpot(first().id, ELSEWHERE);
    expect(state()).toBe('drawn');
    expect(listHazardItems()).toEqual([]);
    expect(await postSheet(openSheet(), NOW)).toMatchObject({ kind: 'posted' });
    expect(sent('hazards:create')).toMatchObject([{ geometry: { coordinates: [-72.5, 44.2] } }]);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('can go before the lake is named, and finds it from where it is', async () => {
    phone.offline = true;
    await door({ accident: '1' });
    keepDrawnSpot(first().id, SPOT);
    await putSpotOnMap(first().id);
    const [row] = listHazardItems();
    expect(row).toMatchObject({ coord: hazardCenterPoint(SPOT.geometry) });
    expect(row).not.toHaveProperty('waterBodyId');
  });
});

describe('the spot, left for the report', () => {
  it('goes before the report, which carries it', async () => {
    phone.offline = true;
    await sheetWithSpot();
    expect(await postSheet(openSheet(), NOW)).toEqual({ kind: 'queued' });
    phone.offline = false;
    await flushDrafts();
    expect(phone.calls.map((c) => c.name)).toEqual(['hazards:create', 'posts:create']);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
    expect(phone.drafts.size).toBe(0);
  });

  it('goes with the last answers given, though it was already waiting', async () => {
    phone.offline = true;
    await sheetWithSpot({ who: ['me'] });
    await putSpotOnMap(first().id);
    act({ type: 'setScalar', key: 'accident', value: told });
    await postSheet(openSheet(), NOW);
    phone.offline = false;
    await flushDrafts();
    expect(sent('hazards:create')).toMatchObject([
      { type: accidentPinType(told), wentThroughAt: WENT_IN },
    ]);
  });

  it('isn’t brought back once its author has deleted it', async () => {
    phone.offline = true;
    await sheetWithSpot();
    await putSpotOnMap(first().id);
    phone.hazards.clear();
    await postSheet(openSheet(), NOW);
    phone.offline = false;
    await flushDrafts();
    expect(sent('hazards:create')).toEqual([]);
    expect(posted()).toHaveLength(1);
  });

  it('refused, it doesn’t hold the report, and is still there to say why', async () => {
    phone.refuse.set('hazards:create', new ConvexError('Your hazard posting has been restricted'));
    await sheetWithSpot();
    expect(await postSheet(openSheet(), NOW)).toMatchObject({ kind: 'posted' });
    expect(posted()[0]).not.toHaveProperty('attachHazardIds');
    expect(spotLeftOff(openSheet())).toBe(true);
    expect(listHazardItems()).toMatchObject([
      { status: 'error', errorMessage: 'Your hazard posting has been restricted' },
    ]);
  });
});

describe('the spot, drawn on an edit', () => {
  /** The published report open to edit, with no spot of its own, and one tapped now. */
  async function editWithSpot() {
    phone.report = published();
    await door({ edit: 'rep-1' });
    updateSheet((p) =>
      updateReport(p, first().id, (r) => ({ ...r, sheet: withAccidentSpot(r.sheet, undefined) })),
    );
    keepDrawnSpot(first().id, SPOT);
  }

  it('goes to the map first, and the report takes it', async () => {
    await editWithSpot();
    await saveSheetEdit(openSheet(), NOW);
    expect(phone.calls.map((c) => c.name)).toEqual(['hazards:create', 'reports:update']);
    expect(sent('reports:update')[0]?.attachHazardIds).toEqual(['hz-1']);
    expect(spotLeftOff(openSheet())).toBe(false);
  });

  it('put on the map already, it is taken all the same', async () => {
    await editWithSpot();
    await putSpotOnMap(first().id);
    await saveSheetEdit(openSheet(), NOW);
    expect(sent('hazards:create')).toHaveLength(1);
    expect(sent('reports:update')[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('stays one pin when the words are refused and saved again', async () => {
    phone.refuse.set('reports:update', new ConvexError('Say who went in.'));
    await editWithSpot();
    await expect(saveSheetEdit(openSheet(), NOW)).rejects.toThrow('Say who went in.');
    expect(state()).toBe('onMap');
    phone.refuse.clear();
    await saveSheetEdit(openSheet(), NOW);
    expect(sent('hazards:create')).toHaveLength(1);
    expect(sent('reports:update')[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('refused, it doesn’t hold the edit', async () => {
    phone.refuse.set('hazards:create', new ConvexError('That lake was removed.'));
    await editWithSpot();
    await saveSheetEdit(openSheet(), NOW);
    expect(sent('reports:update')[0]).not.toHaveProperty('attachHazardIds');
    expect(spotLeftOff(openSheet())).toBe(true);
  });
});

describe('the app closed in between', () => {
  it('finds a spot still on the phone, and the report takes it', async () => {
    phone.offline = true;
    await sheetWithSpot({ who: ['me'] });
    await putSpotOnMap(first().id);
    restart();
    await door({ body: 'pond', accident: '1' });
    act({ type: 'setScalar', key: 'accident', value: told });
    expect(takeUpPlacedSpot()).toMatchObject({ placed: true, waterBodyId: 'pond' });
    expect(state()).toBe('waiting');
    await postSheet(openSheet(), NOW);
    phone.offline = false;
    await flushDrafts();
    expect(sent('hazards:create')).toHaveLength(1);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('finds one the server already has', async () => {
    await door({ body: 'pond', accident: '1' });
    act({ type: 'setScalar', key: 'accident', value: told });
    const own = [
      { _id: 'hz-7', firstReportedAt: WENT_IN, wentThroughAt: WENT_IN },
      { _id: 'hz-ridge', firstReportedAt: NOW },
      { _id: 'hz-old', firstReportedAt: NOW - 60 * HOUR, wentThroughAt: NOW - 60 * HOUR },
    ];
    expect(takeUpPlacedSpot(own)).toEqual({ hazardId: 'hz-7', waterBodyId: 'pond' });
    expect(state()).toBe('onMap');
    await postSheet(openSheet(), NOW);
    expect(sent('hazards:create')).toEqual([]);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-7']);
  });

  it('leaves one another report waiting to send already has', async () => {
    phone.offline = true;
    await sheetWithSpot();
    await postSheet(openSheet(), NOW);
    restart();
    await door({ body: 'pond', accident: '1' });
    expect(takeUpPlacedSpot()).toBeUndefined();
  });
});

describe('its door', () => {
  it('is a door of its own on the same lake, and opens on the section', async () => {
    const { at: _at, ...params } = doorHref({ body: 'pond', accident: '1' }).params;
    expect(params).toEqual({ body: 'pond', accident: '1' });
    expect(doorKey(params)).not.toBe(doorKey({ body: 'pond' }));
    const post = await door(params);
    expect(first().sheet.scalars.accident).toEqual({ who: [] });
    expect(post.dirty).toBe(false);
  });

  it('changes nothing about a saved draft', async () => {
    await door({ body: 'pond' });
    const saved = await saveSheetAsDraft(openSheet(), NOW);
    await door({ draft: saved.draftId, accident: '1' });
    expect(first().sheet.scalars.accident).toBeUndefined();
    expect(await openDoor({ draft: 'gone', accident: '1' }, undefined, NOW)).toBeNull();
  });
});

describe('the section', () => {
  it('is saved for later, opened again and posted, with nothing on the map till then', async () => {
    await sheetWithSpot();
    const saved = await saveSheetAsDraft(openSheet(), NOW);
    expect(listHazardItems()).toEqual([]);
    restart();
    await door({ draft: saved.draftId });
    expect(first().sheet.scalars.accident).toEqual(told);
    expect(state()).toBe('drawn');
    expect(reportToWaitOn(openSheet())).toBe(first().id);
    await postSheet(openSheet(), NOW);
    expect(posted()).toMatchObject([
      { accident: told, skateEndTime: WENT_IN, attachHazardIds: ['hz-1'] },
    ]);
    expect(sent('hazards:create')).toHaveLength(1);
  });

  it('keeps its own pin out of the saved hazard choices when the draft opens', async () => {
    phone.offline = true;
    await sheetWithSpot();
    await putSpotOnMap(first().id);
    const saved = await saveSheetAsDraft(openSheet(), NOW);
    expect(listDrafts()[0]?.reports[0]?.hazardRefs).toHaveLength(1);
    restart();
    await door({ draft: saved.draftId });
    expect(first().savedHazardRefs).toBeUndefined();
    expect(state()).toBe('waiting');
  });

  it('opens a draft from before there was one', async () => {
    await door({ body: 'pond', name: 'Example Pond' });
    const saved = await saveSheetAsDraft(openSheet(), NOW);
    restart();
    await door({ draft: saved.draftId });
    expect(first().sheet.scalars.accident).toBeUndefined();
    expect(accidentSpotOf(first().sheet)).toBeUndefined();
  });

  it('refused by the server, parks the report with its words, as any other is', async () => {
    phone.refuse.set('posts:create', new ConvexError('Say who went in.'));
    await sheetWithSpot();
    expect(await postSheet(openSheet(), NOW)).toEqual({
      kind: 'refused',
      message: 'Say who went in.',
    });
    expect(listDrafts()).toMatchObject([{ status: 'error', errorMessage: 'Say who went in.' }]);
    // Fixed and posted again, the pin that went the first time is the one it carries.
    phone.refuse.clear();
    await postSheet(openSheet(), NOW);
    expect(sent('hazards:create')).toHaveLength(1);
    expect(posted()[0]?.attachHazardIds).toEqual(['hz-1']);
  });

  it('comes back on an edit with its pin, goes out with it, and can be taken off', async () => {
    phone.report = published();
    await door({ edit: 'rep-1' });
    expect(first().sheet.scalars.accident).toEqual(told);
    expect(accidentSpotOf(first().sheet)).toEqual({ hazardId: 'hz-went' });
    // It is out already, so nobody is asked to wait.
    expect(reportToWaitOn(openSheet())).toBeNull();
    await saveSheetEdit(openSheet(), NOW);
    expect(sent('reports:update')).toMatchObject([{ accident: told }]);
    expect(sent('hazards:create')).toEqual([]);

    phone.calls = [];
    expect(removeAccidentSection(first().id)).toBe(true);
    await saveSheetEdit(openSheet(), NOW);
    expect(sent('reports:update')).toMatchObject([{ accident: null }]);
  });
});

describe('Remove', () => {
  it('takes back a spot still on this phone', async () => {
    phone.offline = true;
    await sheetWithSpot();
    await putSpotOnMap(first().id);
    expect(removeAccidentSection(first().id)).toBe(false);
    expect(listHazardItems()).toEqual([]);
    expect(first().sheet.scalars.accident).toBeUndefined();
  });

  it('leaves one on the map, and says so', async () => {
    await sheetWithSpot();
    await putSpotOnMap(first().id);
    expect(removeAccidentSection(first().id)).toBe(true);
    expect(accidentSpotOf(first().sheet)).toBeUndefined();
  });

  it('has nothing to say about a spot only drawn, or none', async () => {
    await sheetWithSpot();
    expect(removeAccidentSection(first().id)).toBe(false);
    expect(removeAccidentSection('gone')).toBe(false);
    expect(await putSpotOnMap(first().id)).toBeNull();
  });
});

/** A published report of it, as its author reads it. */
function published(): Record<string, unknown> {
  return {
    _id: 'rep-1',
    waterBodyId: 'pond',
    skateEndTime: WENT_IN,
    iceTypes: [],
    surfaceTags: [],
    accident: { ...told, rescue: { text: told.rescue, updatedAt: NOW } },
    point: { lat: 44, lng: -72 },
    photoIds: [],
    hazardIdsCreated: ['hz-ridge', 'hz-went'],
  };
}
