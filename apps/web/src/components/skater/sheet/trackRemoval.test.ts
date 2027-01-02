import {
  type DraftPhoto,
  openPostSheet,
  type PostSheet,
  type SheetAction,
  type SheetReport,
  selectedValues,
  sheetReducer,
  toPostDraft,
  updateReport,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spotOf, withSpot } from '@/lib/accidentSpot';
import { addDifferentLake } from './AnotherReport';
import { seedFromFile, seedFromTrack } from './GpxImport';
import { removalWords } from './RemoveTrack';
import { lakeIsTracks, setReportBody } from './sheetModel';
import { withoutTrack } from './trackRemoval';
import { reportForTrack } from './trackReport';

const NOW = Date.UTC(2026, 0, 15, 18);
const HOUR = 3_600_000;
const PLAN = { startTime: NOW - 3 * HOUR, endTime: NOW - HOUR };
const mascoma = { waterBodyId: 'mascoma', name: 'Mascoma Lake' };
let minted = 0;
const mint = () => `m-${++minted}`;

const first = (p: PostSheet) => p.reports[0] as SheetReport;
const blank = () => openPostSheet('page', {}, NOW, mint);
const onMascoma = () => {
  const p = blank();
  return setReportBody(p, first(p).id, mascoma);
};
const act = (p: PostSheet, ...actions: SheetAction[]) =>
  updateReport(p, first(p).id, (r) => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) }));
const withFile = (p: PostSheet, lake: typeof mascoma | null = mascoma) =>
  seedFromFile(p, first(p).id, 'act', PLAN, lake);
const off = (p: PostSheet) => withoutTrack(p, first(p).id, () => 'new-key');
const photo = (id: string, over: Partial<DraftPhoto>): DraftPhoto => ({
  id,
  fullUri: id,
  thumbUri: id,
  placeOnMap: true,
  coord: { lat: 43.6, lng: -72.1 },
  ...over,
});

const good: SheetAction = { type: 'select', field: 'quality', key: 'good', value: 'good' };
const chosenEnd: SheetAction = {
  type: 'select',
  field: 'endTime',
  key: 'chosen',
  value: { ms: NOW - 2 * HOUR, precision: 'minute' },
};
const start = (value: number): SheetAction => ({
  type: 'setScalar',
  key: 'skateStartTime',
  value,
});
const black = (key: string, sector?: string): SheetAction => ({
  type: 'select',
  field: 'iceTypes',
  key,
  value: { type: 'black', ...(sector ? { where: { sector } } : {}) },
});

describe('taking a file’s track off its report (`withoutTrack`)', () => {
  it('on a lake they picked: the track and its times go, and the lake can be changed again', () => {
    const before = act(onMascoma(), good, black('black', 'N'));
    const seeded = withFile(before);
    expect(lakeIsTracks(first(seeded))).toBe(true);
    const after = off(seeded);
    expect(first(after)).toEqual(first(before));
    expect(lakeIsTracks(first(after))).toBe(false);
    expect(after.dirty).toBe(true);
  });

  it('puts back what the report was started with from the lake before, unless they’ve said since', () => {
    const DAY = 24 * HOUR;
    const shore: SheetAction = {
      type: 'select',
      field: 'observedFrom',
      key: 'shore',
      value: 'shore',
    };
    const post = act(onMascoma(), shore, { type: 'pickEndDay', ms: NOW - 2 * DAY });
    const { post: two, reportId } = addDifferentLake(post, NOW, mint);
    const on = reportForTrack(
      two,
      reportId,
      { activityId: 'act', plan: PLAN, lake: mascoma },
      { timeZone: 'America/New_York', now: NOW, mint },
    );
    if (typeof on === 'string') throw new Error(on);
    const second = (p: PostSheet) => p.reports.find((r) => r.id === reportId) as SheetReport;
    const landed = seedFromFile(on.post, reportId, 'act', PLAN, mascoma);
    expect(selectedValues(second(landed).sheet, 'observedFrom')).toEqual([]);
    const begun = second(two).sheet;
    const back = second(withoutTrack(landed, reportId, mint)).sheet;
    expect(selectedValues(back, 'observedFrom')).toEqual(['shore']);
    expect(back.endDayMs).toBe(begun.endDayMs);
    const told = updateReport(landed, reportId, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, { ...shore, key: 'on_ice', value: 'on_ice' } as SheetAction),
    }));
    expect(
      selectedValues(second(withoutTrack(told, reportId, mint)).sheet, 'observedFrom'),
    ).toEqual(['on_ice']);
  });

  it('keeps an end and a start they gave, before the file or since', () => {
    const before = act(onMascoma(), chosenEnd, start(NOW - 4 * HOUR));
    expect(first(off(withFile(before)))).toEqual(first(before));
    const moved = first(off(act(withFile(onMascoma()), start(NOW - 2 * HOUR))));
    expect(moved.sheet.scalars.skateStartTime).toBe(NOW - 2 * HOUR);
    expect(moved.sheet.touchedScalars.skateStartTime).toBe(true);
    expect(moved.sheet.fields.endTime).toMatchObject({ chips: [], touched: false });
  });

  it('unplaces the photos the track placed, and leaves the author’s own', () => {
    const before = withFile(onMascoma());
    const p = updateReport(before, first(before).id, (r) => ({
      ...r,
      photos: [photo('track', { placement: 'track' }), photo('hand', { placement: 'hand' })],
    }));
    const [byTrack, byHand] = first(off(p)).photos;
    expect(byTrack).toMatchObject({ placeOnMap: false, unplacedByApp: true });
    expect(byTrack?.coord).toBeUndefined();
    expect(byHand).toEqual(photo('hand', { placement: 'hand' }));
  });

  it('takes the track’s spot from one that says where it was taken, on the map or off it (D746)', () => {
    const before = withFile(onMascoma());
    const bank = { lat: 43.5, lng: -72.15 };
    const along = { fileCoord: bank, coord: { lat: 43.65, lng: -72.15 } };
    const p = updateReport(before, first(before).id, (r) => ({
      ...r,
      photos: [
        photo('on', { ...along, placeOnMap: true, placement: 'track' }),
        photo('off', { ...along, placeOnMap: false, placement: 'off' }),
      ],
    }));
    const [on, offIt] = first(off(p)).photos;
    expect(on).toMatchObject({ coord: bank, placeOnMap: false, unplacedByApp: true });
    expect(on?.placement).toBeUndefined();
    expect(offIt).toMatchObject({ coord: bank, placeOnMap: false, placement: 'off' });
  });

  it('a track on no lake we know: the lake they picked stays', () => {
    const p = withFile(blank(), null);
    const picked = setReportBody(p, first(p).id, mascoma);
    expect(first(off(picked)).sheet.waterBodyId).toBe('mascoma');
  });

  it('a lake the track brought goes with it, and every place on it, and no other answer', () => {
    let p = withFile(blank());
    expect(first(p).sheet.waterBodyId).toBe('mascoma');
    p = act(
      p,
      good,
      black('black', 'N'),
      black('black#2', 'S'),
      {
        type: 'select',
        field: 'thickness',
        key: 'r1',
        value: { method: 'drilled', valueCm: 10, where: { sector: 'N' } },
      },
      {
        type: 'select',
        field: 'thickness',
        key: 'r2',
        value: { method: 'drilled', valueCm: 12, where: { sector: 'S' } },
      },
      { type: 'select', field: 'accessConditions', key: 'plowed_in', value: 'plowed_in' },
      { type: 'suggest', field: 'surfaceTags', source: 'peer', values: [{ key: 'x', value: {} }] },
      { type: 'setScalar', key: 'putInId', value: 'launch' },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
      { type: 'setScalar', key: 'accessNote', value: 'Icy' },
      { type: 'setScalar', key: 'point', value: { lat: 1, lng: 2 } },
      { type: 'setScalar', key: 'hazardIds', value: ['h1'] },
      { type: 'setScalar', key: 'snowDepthCm', value: 3 },
      { type: 'answerPassed', hazardId: 'h2', verdict: 'still_there' },
    );
    p = updateReport(p, first(p).id, (r) => ({
      ...withSpot(r, { coord: { lat: 1, lng: 2 }, key: 'k' }),
      bundleCandidateIds: ['h2'],
      unbundledHazardIds: ['h3'],
      sentPinIds: ['pin'],
      photos: [photo('own', {})],
    }));
    const id = first(p).id;
    const report = first(off(p));
    expect(report.id).toBe(id);
    // A hazard drawn from it stays on the last lake's map: this isn't the report it was drawn in.
    expect(report.idempotencyKey).toBe('new-key');
    expect(report.sheet.waterBodyId).toBeUndefined();
    expect(report.bodyName).toBeUndefined();
    expect(spotOf(report)).toBeUndefined();
    expect(report).toMatchObject({ bundleCandidateIds: [], unbundledHazardIds: [] });
    expect(report.sentPinIds).toBeUndefined();
    expect(report.photos[0]?.placeOnMap).toBe(false);
    expect(report.sheet.scalars).toEqual({
      notes: '',
      photoIds: [],
      hazardIds: [],
      passedVerdicts: {},
      snowDepthCm: 3,
    });
    const { fields } = report.sheet;
    expect(fields.quality.chips).toHaveLength(1);
    expect(fields.iceTypes.chips.map((c) => c.value)).toEqual([{ type: 'black' }]);
    expect(fields.thickness.chips.map((c) => c.value)).toEqual([
      { method: 'drilled', valueCm: 10 },
      { method: 'drilled', valueCm: 12 },
    ]);
    expect(fields.accessConditions.chips).toEqual([]);
    expect(fields.surfaceTags.chips).toEqual([]);
  });

  it('is never brought back by an attempt that failed with it on', () => {
    const seeded = withFile(onMascoma());
    const attempt = toPostDraft(seeded, 'pending', NOW);
    expect(attempt.reports[0]?.activityId).toBe('act');
    const [again] = toPostDraft(off(seeded), 'pending', NOW, attempt).reports;
    expect(again?.activityId).toBeUndefined();
  });

  it('leaves a watch’s skate, and a report with no track, alone', () => {
    const p = onMascoma();
    const watch = seedFromTrack(p, first(p).id, 'skate', PLAN, mascoma);
    expect(off(watch)).toBe(watch);
    expect(off(p)).toBe(p);
  });

  it('undoes exactly what the file did, whatever was answered before it', () => {
    const answer = fc.constantFrom<SheetAction>(
      good,
      chosenEnd,
      start(NOW - 4 * HOUR),
      black('black'),
      { type: 'setScalar', key: 'notes', value: 'Cold' },
      { type: 'pickEndDay', ms: NOW },
      { type: 'selectThicknessBand', band: '4_6' },
    );
    fc.assert(
      fc.property(fc.array(answer, { maxLength: 6 }), fc.boolean(), (answers, picked) => {
        const before = act(picked ? onMascoma() : blank(), ...answers);
        const after = first(off(withFile(before)));
        const { idempotencyKey: _key, ...left } = after;
        const { idempotencyKey: _was, ...had } = first(before);
        expect(left).toEqual(had);
      }),
    );
  });
});

describe('what Remove track says goes', () => {
  const said = (p: PostSheet) => removalWords(first(p));

  it('names the times and the photos only when the track gave them', () => {
    expect(said(withFile(act(onMascoma(), chosenEnd)))).toBe(
      'Its line comes off the map. The lake stays, and so do your answers.',
    );
    const p = withFile(onMascoma());
    const placed = updateReport(p, first(p).id, (r) => ({
      ...r,
      photos: [photo('t', { placement: 'track' })],
    }));
    expect(said(placed)).toBe(
      'Its line comes off the map, along with the times it filled in and the places it gave your photos. The lake stays.',
    );
  });

  it('says the lake goes when the track picked it', () => {
    const picked = 'It also picked Mascoma Lake, so you’ll choose the lake again.';
    const times = 'Its line comes off the map, along with the times it filled in.';
    const own = withFile(blank());
    expect(said(own)).toBe(`${times} ${picked}`);
    expect(said(act(own, good))).toBe(`${times} ${picked} Your answers stay.`);
    const launch: SheetAction = { type: 'setScalar', key: 'putInId', value: 'launch' };
    const goes = 'What was about Mascoma Lake goes: where you got on.';
    expect(said(act(own, launch))).toBe(`${times} ${picked} ${goes}`);
    expect(said(act(own, launch, good))).toBe(
      `${times} ${picked} ${goes} The rest of your answers stay.`,
    );
  });
});

/** A record kept before *Remove track* has no note of what the file did, and reads as it did. */
it('a sheet stored before this has nothing to remove', () => {
  const { fileTrack: _none, ...old } = first(withFile(onMascoma()));
  const p = { ...onMascoma(), reports: [old] };
  expect(off(p)).toBe(p);
});
