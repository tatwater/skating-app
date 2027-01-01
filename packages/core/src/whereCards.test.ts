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
      label: (t: string) => (t === 'open' ? 'Open water' : t),
      question: () => 'Where?',
    };
    let cards = whereCardsFor(state, 'sightings', dispatch, words);
    cards[0]?.onChange({ sector: 'S' });
    const added = whereCardsFor(state, 'sightings', dispatch, words)[0]?.onAnotherPlace?.();
    expect(added).toBe('sightings:open#2');
    cards = whereCardsFor(state, 'sightings', dispatch, words);
    expect(cards.map((c) => [c.id, c.label, c.question])).toEqual([
      ['sightings:open', 'Open water', 'Where?'],
      ['sightings:open#2', 'Open water (2)', 'Where?'],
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

describe('the whole lake (D695)', () => {
  const WHOLE: Where = { extent: 'whole' };
  const SPOT: Where = {
    point: { coord: { lat: 44.5, lng: -73.3 }, radiusMeters: 75, name: 'the spring' },
  };
  const label = { label: (t: string) => t };

  /** A sheet with these things seen, and its cards as they stand. */
  function seen(from: string | null, sightings: { type: string; where?: Where }[]) {
    let state = emptySheet(0, 'wb1');
    const dispatch = (a: SheetAction) => {
      state = sheetReducer(state, a);
    };
    if (from !== null) dispatch({ type: 'select', field: 'observedFrom', key: from, value: from });
    const count = new Map<string, number>();
    for (const value of sightings) {
      const n = (count.get(value.type) ?? 0) + 1;
      count.set(value.type, n);
      dispatch({
        type: 'select',
        field: 'sightings',
        key: n === 1 ? value.type : `${value.type}#${n}`,
        value,
      });
    }
    return {
      dispatch,
      cards: () => whereCardsFor(state, 'sightings', dispatch, label),
      said: () => toReportInput(state).sightings,
      mark: (type = 'open') => whereMarkText(state, 'sightings', type),
    };
  }

  it('is offered for open water alone, and not to somebody on the ice', () => {
    const offered = (from: string | null, type: string, where?: Where) =>
      seen(from, [{ type, ...(where ? { where } : {}) }]).cards()[0]?.offersWholeLake;
    expect(offered('shore', 'open')).toBe(true);
    expect(offered('secondhand', 'open')).toBe(true);
    expect(offered(null, 'open')).toBe(true);
    expect(offered('on_ice', 'open')).toBe(false);
    for (const type of ['skim', 'frozen', 'snow_covered'])
      expect(offered('shore', type)).toBe(false);
    // Said from the shore, and then they were on the ice after all: it's still there to take back.
    expect(offered('on_ice', 'open', WHOLE)).toBe(true);
    const ice = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'select',
      field: 'iceTypes',
      key: 'black_ice',
      value: { type: 'black_ice' },
    });
    expect(whereCardsFor(ice, 'iceTypes', () => {}, label)[0]?.offersWholeLake).toBe(false);
  });

  it('is an answer, but from the ice, where a part of the lake is still to say', () => {
    const shore = seen('shore', [{ type: 'open', where: WHOLE }]);
    expect(shore.cards()[0]?.unanswered).toBe(false);
    expect(shore.mark()).toBe('◆ whole lake');
    const onIce = seen('on_ice', [{ type: 'open', where: WHOLE }]);
    expect(onIce.cards()[0]?.unanswered).toBe(true);
    expect(onIce.mark()).toBe('◇');
  });

  it('is the one place there is: the others go, and there’s no other to add', () => {
    const s = seen('shore', [
      { type: 'open', where: { sector: 'N' } },
      { type: 'frozen', where: { sector: 'S' } },
      { type: 'open', where: SPOT },
    ]);
    expect(s.cards()[0]?.onAnotherPlace).toBeDefined();
    s.cards()[0]?.onChange(WHOLE);
    expect(s.said()).toEqual([
      { type: 'open', where: WHOLE },
      { type: 'frozen', where: { sector: 'S' } },
    ]);
    const [open, frozen] = s.cards();
    expect(open?.onAnotherPlace).toBeUndefined();
    expect(frozen?.onAnotherPlace).toBeDefined();
  });

  it('pressed again, every place is back as it was', () => {
    const was = [
      { type: 'open', where: { words: 'off the red barn' } },
      { type: 'open', where: SPOT },
    ];
    for (const i of [0, 1]) {
      const s = seen('shore', was);
      s.cards()[i]?.onChange(WHOLE);
      expect(s.said()).toEqual([{ type: 'open', where: WHOLE }]);
      // Said twice over, what was there before it is still what comes back.
      s.cards()[0]?.onChange(WHOLE);
      s.cards()[0]?.onChange(undefined);
      expect(s.said()).toEqual(was);
      expect(s.cards().map((c) => c.id)).toEqual(['sightings:open', 'sightings:open#2']);
    }
  });

  it('another place instead brings back the other places, and the words typed for this one', () => {
    const s = seen('shore', [
      { type: 'open', where: { words: 'off the red barn', sector: 'E' } },
      { type: 'open', where: SPOT },
    ]);
    s.cards()[0]?.onChange(WHOLE);
    s.cards()[0]?.onChange({ sector: 'N' });
    expect(s.said()).toEqual([
      { type: 'open', where: { sector: 'N', words: 'off the red barn' } },
      { type: 'open', where: SPOT },
    ]);
    s.cards()[0]?.onChange(WHOLE);
    s.cards()[0]?.onChange({ words: 'by the dam' });
    expect(s.said()?.[0]).toEqual({ type: 'open', where: { words: 'by the dam' } });
  });

  it('open water taken off takes what was put aside with it', () => {
    const s = seen('shore', [
      { type: 'open', where: { sector: 'N' } },
      { type: 'open', where: SPOT },
    ]);
    s.cards()[0]?.onChange(WHOLE);
    s.dispatch({ type: 'deselect', field: 'sightings', key: 'open' });
    s.dispatch({ type: 'select', field: 'sightings', key: 'open', value: { type: 'open' } });
    s.cards()[0]?.onChange(WHOLE);
    s.cards()[0]?.onChange(undefined);
    expect(s.said()).toEqual([{ type: 'open' }]);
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
