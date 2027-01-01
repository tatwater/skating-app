import { describe, expect, it } from 'vitest';
import { landmarkPoint, type SheetLandmark } from './landmarkWhere';
import { emptySheet, type SheetAction, sheetReducer, toReportInput } from './reportSheet';
import { SECTORS } from './types';
import type { Where } from './where';
import { deselectEveryPlace, whereCardsFor, whereMarkText } from './whereCards';

describe('the mark on a chip', () => {
  it('says each part of the water in words or as the ring letters it, never as it is stored', () => {
    const marks = SECTORS.map((sector) =>
      whereMarkText(
        sheetReducer(emptySheet(0, 'wb1'), {
          type: 'select',
          field: 'surfaceTags',
          key: 'smooth',
          value: { type: 'smooth', where: { sector } },
        }),
        'surfaceTags',
        'smooth',
      ),
    );
    expect(marks).toEqual([
      ...['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((s) => `◆ ${s}`),
      '◆ middle',
      '◆ near shore',
      '◆ back of the bay',
      '◆ mouth of the bay',
    ]);
  });
});

describe('whereCardsFor — the where cards both sheets render (Greptile P2 on #82)', () => {
  it('one card per place, numbered by type; another place is one more card; deselect takes them all', () => {
    let state = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'select',
      field: 'sightings',
      key: 'open',
      value: { type: 'open' },
    });
    const dispatch = (a: SheetAction) => {
      state = sheetReducer(state, a);
    };
    const words = {
      label: (t: string) => (t === 'open' ? 'Still open' : t),
      question: () => 'Where?',
    };
    let cards = whereCardsFor(state, 'sightings', dispatch, words);
    cards[0]?.onChange({ sector: 'S' });
    const added = whereCardsFor(state, 'sightings', dispatch, words)[0]?.onAnotherPlace();
    expect(added).toBe('sightings:open#2');
    cards = whereCardsFor(state, 'sightings', dispatch, words);
    expect(cards.map((c) => [c.id, c.label, c.question])).toEqual([
      ['sightings:open', 'Still open', 'Where?'],
      ['sightings:open#2', 'Still open (2)', 'Where?'],
    ]);
    cards[1]?.onChange({ sector: 'N' });
    expect(whereMarkText(state, 'sightings', 'open')).toBe('◆ S +1');
    expect(toReportInput(state).sightings).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { sector: 'N' } },
    ]);
    cards[0]?.onChange(undefined);
    expect(whereMarkText(state, 'sightings', 'open')).toBe('◇ +1');
    deselectEveryPlace(state, 'sightings', 'open', dispatch);
    expect(whereCardsFor(state, 'sightings', dispatch, words)).toEqual([]);
  });
});

describe('what is still to answer', () => {
  const THOMPSONS: SheetLandmark = {
    _id: 'lm1',
    name: 'Thompson’s Point',
    kind: 'point',
    point: { lat: 44.5, lng: -73.3 },
    aliases: [],
    prominence: 5,
  };
  const lake = { landmarks: [THOMPSONS] };
  const named: Where = { point: landmarkPoint(THOMPSONS, 75) };
  const card = (field: 'sightings' | 'surfaceTags', type: string, where?: Where) => {
    const state = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'select',
      field,
      key: type,
      value: { type, ...(where ? { where } : {}) },
    });
    const [made] = whereCardsFor(state, field, () => {}, { label: (t) => t }, lake);
    return {
      unanswered: made?.unanswered,
      marksWater: made?.marksWater,
      mark: whereMarkText(state, field, type, lake),
    };
  };

  it('a landmark’s name is the whole answer, but for water somebody could go into', () => {
    expect(card('surfaceTags', 'smooth', named)).toEqual({
      unanswered: false,
      marksWater: false,
      mark: '◆',
    });
    expect(card('sightings', 'snow_covered', named).unanswered).toBe(false);
    for (const type of ['open', 'skim']) {
      expect(card('sightings', type, named)).toEqual({
        unanswered: true,
        marksWater: true,
        mark: '◇',
      });
    }
  });

  it('marked, in a bay, or said in words, it’s answered', () => {
    for (const where of [
      { point: { coord: { lat: 44.51, lng: -73.3 }, radiusMeters: 75 } },
      { ...named, subAreaId: 'b1' },
      { subAreaId: 'b1' },
      { words: 'off the red barn' },
    ] satisfies Where[]) {
      expect(card('sightings', 'open', where)).toMatchObject({ unanswered: false, mark: '◆' });
    }
    expect(card('sightings', 'open')).toMatchObject({ unanswered: true, mark: '◇' });
  });

  it('words we put there for them, from their own writing, are still to answer', () => {
    const state = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'applyExtraction',
      seq: 1,
      floors: { sightings: 0.5 },
      fields: {
        sightings: [
          {
            key: 'open',
            value: { type: 'open', where: { sector: 'E' } },
            confidence: 0.9,
            evidence: { start: 0, end: 9, text: 'east side' },
          },
        ],
      },
      tooLong: { lake: true, bayIds: [] },
    });
    const [made] = whereCardsFor(state, 'sightings', () => {}, { label: (t) => t }, lake);
    expect(made).toMatchObject({ unanswered: true, where: { words: 'east side' } });
    expect(whereMarkText(state, 'sightings', 'open', lake)).toBe('◇');
  });
});
