import {
  type DraftPhoto,
  openReport,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  sheetSightingKey,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { withSpot } from '@/lib/accidentSpot';
import { lakeChangeWords, withoutLake } from './offItsLake';

const NOW = Date.UTC(2027, 0, 10, 18);
const HOUR = 3_600_000;
let n = 0;
const report = (...actions: SheetAction[]): SheetReport => {
  const r = openReport({ waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, () => `id-${n++}`);
  return { ...r, sheet: actions.reduce(sheetReducer, r.sheet) };
};
const reading = (key: string, sector?: 'N' | 'S'): SheetAction => ({
  type: 'select',
  field: 'thickness',
  key,
  value: { method: 'drilled', valueCm: 10, ...(sector ? { where: { sector } } : {}) },
});
const photo = (placeOnMap: boolean): DraftPhoto => ({
  id: `p-${placeOnMap}`,
  fullUri: 'f',
  thumbUri: 't',
  placeOnMap,
});

describe('a Report off its lake (`withoutLake`)', () => {
  it('keeps when, how long, how it was, the ice, the words and the weather they gave', () => {
    const conditions = { airTempC: -4, source: 'user' as const };
    const r = report(
      {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: NOW - HOUR, precision: 'minute' },
      },
      { type: 'setScalar', key: 'skateStartTime', value: NOW - 3 * HOUR },
      { type: 'setScalar', key: 'conditions', value: conditions },
      { type: 'setScalar', key: 'notes', value: 'Cold and quiet' },
      { type: 'setScalar', key: 'thicknessScope', value: 'everywhere_tested' },
      { type: 'select', field: 'quality', key: 'good', value: 'good' },
      { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
      reading('r1'),
    );
    const { waterBodyId: _id, ...said } = r.sheet;
    expect(withoutLake(r, 'new').sheet).toEqual(said);
  });

  it('a reading that loses its spot isn’t then said to be from everywhere', () => {
    const scope: SheetAction = {
      type: 'setScalar',
      key: 'thicknessScope',
      value: 'everywhere_tested',
    };
    const off = withoutLake(report(scope, reading('r1', 'N')), 'new').sheet;
    expect(off.scalars.thicknessScope).toBeUndefined();
    expect(off.touchedScalars).toEqual({});
    expect(off.fields.thickness.chips.map((c) => c.value)).toEqual([
      { method: 'drilled', valueCm: 10 },
    ]);
  });
});

describe('what changing the lake is said to do', () => {
  it('names nothing when nothing is about a place', () => {
    expect(lakeChangeWords(report(reading('r1')))).toBe(
      'Your answers come with you: when you were out, how it was, the ice, your words, and your photos. Nothing you’ve said is about a place on Mascoma Lake, so nothing goes.',
    );
    expect(lakeChangeWords({ ...report(), bodyName: undefined, photos: [photo(false)] })).toMatch(
      /on that lake, so nothing goes\.$/,
    );
  });

  it('names each thing that goes, and that readings keep their numbers', () => {
    const all = report(
      { type: 'setScalar', key: 'putInId', value: 'launch' },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
      { type: 'select', field: 'accessConditions', key: 'plowed_in', value: 'plowed_in' },
      {
        type: 'select',
        field: 'iceTypes',
        key: 'black_ice',
        value: { type: 'black_ice', where: { sector: 'N' } },
      },
      { type: 'answerPassed', hazardId: 'h', verdict: 'still_there' },
      reading('r1', 'N'),
      reading('r2', 'S'),
    );
    const words = lakeChangeWords({
      ...withSpot(all, { coord: { lat: 1, lng: 2 }, key: 'k' }),
      photos: [photo(true)],
    });
    expect(words).toContain(
      'What was about Mascoma Lake goes: where you got on, where you parked, what you said about getting on, which part of the lake you saw things on, the spot where someone went through, your answers about its hazards, and where your photos are on its map.',
    );
    expect(words).toContain(
      'The 2 thicknesses you measured at spots there keep their numbers and lose their spots.',
    );
  });

  it('which of its hazards a sighting was goes too', () => {
    const seen = {
      type: 'open' as const,
      where: { point: { coord: { lat: 43.65, lng: -72.15 }, radiusMeters: 75 } },
    };
    const r = report(
      { type: 'select', field: 'sightings', key: 'open', value: seen },
      { type: 'answerSame', sighting: sheetSightingKey(seen) as string, hazardId: 'hz' },
    );
    expect(lakeChangeWords(r)).toContain('and your answers about its hazards.');
    expect(withoutLake(r, 'new').sheet.scalars).not.toHaveProperty('sameAs');
  });

  it('says one thing alone, and one reading', () => {
    const words = lakeChangeWords(
      report({ type: 'setScalar', key: 'accessNote', value: 'Icy' }, reading('r1', 'N')),
    );
    expect(words).toContain('What was about Mascoma Lake goes: what you said about getting on.');
    expect(words).toMatch(/The thickness you measured at a spot there keeps its number/);
  });

  it.each([
    ['point', { type: 'setScalar', key: 'point', value: { lat: 1, lng: 2 } }, 'where you got on'],
    [
      'a hazard drawn',
      { type: 'setScalar', key: 'hazardIds', value: ['h'] },
      'your answers about its hazards',
    ],
  ] as [string, SheetAction, string][])('says %s', (_what, action, said) => {
    expect(lakeChangeWords(report(action))).toContain(`goes: ${said}.`);
  });
});
