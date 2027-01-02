import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { landmarkPoint, type SheetLandmark } from './landmarkWhere';
import { validateReportInput } from './report';
import {
  emptySheet,
  type LocatedFieldKey,
  type ReportSheetState,
  reviveSheetState,
  type SheetAction,
  selectedChips,
  selectedValues,
  setAsideWords,
  sheetFromReport,
  sheetReducer,
  sheetTakenOffByVantage,
  toReportInput,
} from './reportSheet';
import { pinGroundOf, sightingPinHints, WHOLE_LAKE_PIN_HINT } from './sightingHazards';
import { ICE_TYPES, OBSERVED_FROM, SECTORS, SIGHTINGS, SURFACE_TAGS } from './types';
import { isWholeLakeOpen, type Where, whereCoversBody } from './where';
import {
  answersElsewhere,
  deselectEveryPlace,
  nextAfterSkip,
  nextToAnswer,
  samePlaceAs,
  whereCardsFor,
  whereLineWords,
  whereMarkText,
} from './whereCards';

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
    };
    let cards = whereCardsFor(state, 'sightings', dispatch, words);
    cards[0]?.onChange({ sector: 'S' });
    const added = whereCardsFor(state, 'sightings', dispatch, words)[0]?.onAnotherPlace?.();
    expect(added).toBe('sightings:open#2');
    cards = whereCardsFor(state, 'sightings', dispatch, words);
    expect(cards.map((c) => [c.id, c.label, c.question])).toEqual([
      ['sightings:open', 'Open water', 'Where was the open water?'],
      ['sightings:open#2', 'Open water (2)', 'Where else was the open water?'],
    ]);
    cards[1]?.onChange({ sector: 'N' });
    expect(whereMarkText(state, 'sightings', 'open')).toBe('◆ S +1');
    expect(toReportInput(state).sightings).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { sector: 'N' } },
    ]);
    cards[0]?.onChange(undefined);
    // Its place taken off again, it says nothing beside the other.
    expect(whereMarkText(state, 'sightings', 'open')).toBe('◆ N');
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
      state: () => state,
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
    expect(offered('on_ice', 'open', WHOLE)).toBe(false);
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

  it('said from the shore, and then they were on the ice: it doesn’t look chosen, and is back if they weren’t', () => {
    const s = seen('shore', [{ type: 'open', where: WHOLE }]);
    const from = (key: string) =>
      s.dispatch({ type: 'select', field: 'observedFrom', key, value: key });
    from('on_ice');
    expect(s.cards()[0]?.where).toBeUndefined();
    expect(whereLineWords(s.cards())).toBe('1 of 1 to answer');
    from('shore');
    expect(s.cards()[0]?.where).toEqual(WHOLE);
    from('on_ice');
    s.cards()[0]?.onChange({ sector: 'N' });
    expect(s.said()).toEqual([{ type: 'open', where: { sector: 'N' } }]);
  });

  it('is what the line that opens the question says', () => {
    const line = (...sightings: { type: string; where?: Where }[]) =>
      whereLineWords(seen('shore', sightings).cards());
    expect(line({ type: 'open', where: WHOLE })).toBe('The whole lake. Change it');
    expect(line({ type: 'open', where: { sector: 'N' } })).toBe('All placed. Change one');
    expect(line({ type: 'open' }, { type: 'frozen', where: { sector: 'N' } })).toBe(
      '1 of 2 to answer',
    );
    // Of ice, it's a place like any other.
    expect(line({ type: 'frozen', where: WHOLE })).toBe('All placed. Change one');
    // Under it, a line that says one has no place in the report: this doesn't say they're all placed.
    const left = (...sightings: { type: string; where?: Where }[]) =>
      whereLineWords(seen('shore', sightings).cards(), true);
    expect(left({ type: 'open', where: { sector: 'N' } })).toBe('Change one');
    expect(left({ type: 'open', where: WHOLE })).toBe('The whole lake. Change it');
    expect(left({ type: 'open' })).toBe('1 of 1 to answer');
  });

  it('takes *Great* off as any look from shore does, and says each thing once (D703)', () => {
    let s = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'select',
      field: 'quality',
      key: 'great',
      value: 'great',
    });
    s = sheetReducer(s, { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' });
    s = sheetReducer(s, {
      type: 'select',
      field: 'sightings',
      key: 'open',
      value: { type: 'open', where: WHOLE },
    });
    expect(sheetTakenOffByVantage(s)).toBe(
      'How was it? no longer says Great, since you weren’t out on the ice.',
    );
    const input = toReportInput(s);
    expect(input.skateQuality).toBeUndefined();
    expect(input.sightings).toEqual([{ type: 'open', where: WHOLE }]);
    expect(
      sightingPinHints([{ type: 'open', where: WHOLE }], pinGroundOf(null), true, setAsideWords(s)),
    ).toEqual([WHOLE_LAKE_PIN_HINT]);
  });

  it('is the one place there is: the others go, and there’s no other to add', () => {
    const s = seen('shore', [
      { type: 'open', where: { sector: 'N' } },
      { type: 'frozen', where: { sector: 'S' } },
      { type: 'open', where: SPOT },
    ]);
    expect(s.cards()[0]?.onAnotherPlace).toBeDefined();
    s.cards()[0]?.onChange(WHOLE);
    expect(s.said()).toEqual([{ type: 'open', where: WHOLE }]);
    expect(s.cards()[0]?.onAnotherPlace).toBeUndefined();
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

  it('puts aside whatever else can’t be so, and has it back when it’s pressed again', () => {
    for (const type of ['skim', 'frozen', 'snow_covered']) {
      const was = [
        { type: 'open' },
        { type, where: { sector: 'N' as const } },
        { type, where: { sector: 'E' as const } },
      ];
      const s = seen('shore', was);
      s.cards()[0]?.onChange(WHOLE);
      expect(s.said()).toEqual([{ type: 'open', where: WHOLE }]);
      s.cards()[0]?.onChange(undefined);
      expect(s.said()).toEqual(was);
    }
  });

  it('comes off for anything else said after it, and open water is as it was before', () => {
    for (const type of ['skim', 'frozen', 'snow_covered']) {
      const choose = { type: 'select', field: 'sightings', key: type, value: { type } } as const;
      const s = seen('shore', [{ type: 'open' }]);
      s.cards()[0]?.onChange(WHOLE);
      s.dispatch(choose);
      expect(s.said()).toEqual([{ type: 'open' }, { type }]);
      expect(s.cards()[0]?.unanswered).toBe(true);
      // Put aside with a place, it has that place again.
      const placed = [
        { type: 'open', where: { sector: 'S' as const } },
        { type, where: { sector: 'N' as const } },
      ];
      const t = seen('shore', placed);
      t.cards()[0]?.onChange(WHOLE);
      t.dispatch(choose);
      expect(t.said()).toEqual(placed);
    }
  });

  it('read out of their writing beside ice, it isn’t taken, and never over what they’ve pressed', () => {
    const read = (values: { type: string; where?: Where }[]) =>
      ({
        type: 'applyExtraction',
        seq: 1,
        floors: { sightings: 0.5 },
        fields: {
          sightings: values.map((value) => ({
            key: value.type,
            value,
            confidence: 1,
            evidence: { start: 0, end: 1, text: 'x' },
          })),
        },
      }) as unknown as SheetAction;
    const both = [{ type: 'open', where: WHOLE }, { type: 'frozen' }];
    const s = seen('shore', []);
    s.dispatch(read(both));
    expect(s.said()).toEqual([{ type: 'open' }, { type: 'frozen' }]);
    const pressed = seen('shore', [{ type: 'skim' }]);
    pressed.dispatch(read(both));
    expect(pressed.said()).toEqual([{ type: 'skim' }]);
    // Offered by then, and pressed: it's their answer, and the other steps aside.
    pressed.dispatch({ type: 'select', field: 'sightings', key: 'open' });
    expect(pressed.said()).toEqual([{ type: 'open', where: WHOLE }]);
    pressed.cards()[0]?.onChange(undefined);
    expect(pressed.said()).toEqual(expect.arrayContaining([{ type: 'skim' }, { type: 'open' }]));
  });

  it('a report that holds both some other way keeps them until something else is said', () => {
    const both = [{ type: 'open', where: WHOLE }, { type: 'frozen' }, { type: 'skim' }];
    const sheet = emptySheet(0, 'wb1');
    const state = {
      ...sheet,
      fields: {
        ...sheet.fields,
        sightings: {
          ...sheet.fields.sightings,
          chips: both.map((value) => ({ key: value.type, value, tier: 'solid' as const })),
        },
      },
    } as ReportSheetState;
    const off = sheetReducer(state, { type: 'deselect', field: 'sightings', key: 'skim' });
    expect(selectedValues(off, 'sightings')).toEqual(both.slice(0, 2));
    const more = sheetReducer(off, {
      type: 'select',
      field: 'sightings',
      key: 'snow_covered',
      value: { type: 'snow_covered' },
    });
    expect(selectedValues(more, 'sightings')).toEqual([
      { type: 'open' },
      { type: 'frozen' },
      { type: 'snow_covered' },
    ]);
  });

  it('is never said beside anything else, whatever is pressed, and nothing chosen has two of a key', () => {
    const keys = ['open', 'open#2', 'skim', 'frozen', 'snow_covered'] as const;
    const step = fc.oneof(
      fc.constantFrom(...keys).map(
        (key) =>
          ({
            type: 'select',
            field: 'sightings',
            key,
            value: { type: key.split('#')[0] },
          }) as SheetAction,
      ),
      fc
        .constantFrom(...keys)
        .map((key) => ({ type: 'deselect', field: 'sightings', key }) as SheetAction),
      fc
        .tuple(
          fc.constantFrom(...keys),
          fc.constantFrom<Where | undefined>(WHOLE, { sector: 'N' }, undefined),
        )
        .map(
          ([key, where]) =>
            ({
              type: 'setWhere',
              field: 'sightings',
              key,
              ...(where !== undefined ? { where } : {}),
            }) as SheetAction,
        ),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 16 }), (steps) => {
        const state = steps.reduce(sheetReducer, emptySheet(0, 'wb1'));
        const said = selectedValues(state, 'sightings');
        if (said.some(isWholeLakeOpen)) expect(said).toHaveLength(1);
        const all = state.fields.sightings.chips.map((c) => c.key);
        expect(new Set(all).size).toBe(all.length);
      }),
    );
  });

  it('says what it put aside, and only when there was something', () => {
    const words = (sightings: { type: string; where?: Where }[], from = 'shore') => {
      const s = seen('shore', sightings);
      s.cards()[0]?.onChange(WHOLE);
      s.dispatch({ type: 'select', field: 'observedFrom', key: from, value: from });
      return setAsideWords(s.state());
    };
    expect(words([{ type: 'open' }])).toBeNull();
    const aside =
      'Your other answers are set aside. Press “The whole lake” again to bring them back.';
    expect(words([{ type: 'open', where: { sector: 'N' } }])).toBe(aside);
    expect(words([{ type: 'open' }, { type: 'frozen' }])).toBe(aside);
    // From the ice it's no answer, and that line isn't there.
    expect(words([{ type: 'open' }, { type: 'frozen' }], 'on_ice')).toBeNull();
  });

  it('open water taken off leaves what else they saw, and none of its own places', () => {
    const s = seen('shore', [
      { type: 'open', where: { sector: 'N' } },
      { type: 'frozen', where: { sector: 'S' } },
      { type: 'open', where: SPOT },
    ]);
    s.cards()[0]?.onChange(WHOLE);
    s.dispatch({ type: 'deselect', field: 'sightings', key: 'open' });
    expect(s.said()).toEqual([{ type: 'frozen', where: { sector: 'S' } }]);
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

describe('a card answered, skipped and answered again', () => {
  type Said = { type: string; where?: Where };
  const spot = (lat: number): Where => ({
    point: { coord: { lat, lng: -73.3 }, radiusMeters: 75 },
  });

  /** A sheet with these on it, from the shore, and what its cards do to it. */
  function sheetWith(
    field: 'sightings' | 'iceTypes' | 'surfaceTags',
    said: readonly Said[],
    lake: Parameters<typeof samePlaceAs>[2] = null,
  ) {
    let state = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'select',
      field: 'observedFrom',
      key: 'shore',
      value: 'shore',
    });
    const dispatch = (a: SheetAction) => {
      state = sheetReducer(state, a);
    };
    const keys = new Map<string, number>();
    for (const value of said) {
      const n = (keys.get(value.type) ?? 0) + 1;
      keys.set(value.type, n);
      const key = n === 1 ? value.type : `${value.type}#${n}`;
      dispatch({ type: 'select', field, key, value });
    }
    const cards = () => whereCardsFor(state, field, dispatch, { label: (t) => t }, lake);
    return {
      dispatch,
      cards,
      card: (key: string) => cards().find((c) => c.key === key),
      chips: () => state.fields[field].chips,
      said: () => selectedValues(state, field),
    };
  }

  it('Skip takes back a place pressed just now, and keeps the one that was there', () => {
    const s = sheetWith('sightings', [{ type: 'open' }, { type: 'skim', where: { sector: 'N' } }]);
    const fresh = s.card('open');
    fresh?.onChange(spot(44.5));
    expect(s.card('open')?.where).toEqual(spot(44.5));
    fresh?.putBack();
    const earlier = s.card('skim');
    earlier?.onChange({ sector: 'S', extent: 'patches' });
    earlier?.putBack();
    expect(s.said()).toEqual([{ type: 'open' }, { type: 'skim', where: { sector: 'N' } }]);
  });

  it('with nothing pressed it changes nothing at all', () => {
    const s = sheetWith('iceTypes', [{ type: 'black_ice', where: { sector: 'N' } }]);
    const before = s.chips();
    s.card('black_ice')?.putBack();
    expect(s.chips()).toBe(before);
  });

  it('words of theirs still to be confirmed still are', () => {
    let state = sheetReducer(emptySheet(0, 'wb1'), {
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
    const dispatch = (a: SheetAction) => {
      state = sheetReducer(state, a);
    };
    const card = () => whereCardsFor(state, 'sightings', dispatch, { label: (t) => t })[0];
    const opened = card();
    opened?.onChange({ words: 'east side', sector: 'N' });
    expect(card()?.unanswered).toBe(false);
    opened?.putBack();
    expect(card()).toMatchObject({ unanswered: true, where: { words: 'east side' } });
  });

  it('one more place that never got one isn’t left as a card with no way out', () => {
    const s = sheetWith('sightings', [{ type: 'open', where: { sector: 'N' } }]);
    s.card('open')?.onAnotherPlace?.();
    const added = s.card('open#2');
    added?.onChange(spot(44.5));
    added?.putBack();
    expect(s.said()).toEqual([{ type: 'open', where: { sector: 'N' } }]);
    // The first is the kind itself: a card skipped is never the chip taken off.
    const bare = sheetWith('iceTypes', [{ type: 'black_ice' }]);
    bare.card('black_ice')?.putBack();
    expect(bare.said()).toEqual([{ type: 'black_ice' }]);
  });

  it('the whole lake, and what it put aside, are as they were either way round', () => {
    const both: Said[] = [{ type: 'open', where: { sector: 'N' } }, { type: 'skim' }];
    const s = sheetWith('sightings', both);
    const opened = s.card('open');
    opened?.onChange({ extent: 'whole' });
    expect(s.said()).toHaveLength(1);
    opened?.putBack();
    expect(s.said()).toEqual(both);
    // Opened on the whole lake, some of it picked, and skipped: pressed off, it's still what it put aside.
    s.card('open')?.onChange({ extent: 'whole' });
    const whole = s.card('open');
    whole?.onChange({ sector: 'S' });
    expect(s.said()).toHaveLength(2);
    whole?.putBack();
    expect(s.said()).toEqual([{ type: 'open', where: { extent: 'whole' } }]);
    s.card('open')?.onChange(undefined);
    expect(s.said()).toEqual(both);
  });

  const place = fc.record(
    {
      extent: fc.constantFrom('whole' as const, 'mostly' as const, 'patches' as const),
      subAreaId: fc.constantFrom('b1', 'b2'),
      sector: fc.constantFrom(...SECTORS),
      words: fc.constantFrom('by the barn', 'past the point'),
      point: fc.constantFrom(spot(44.5).point, spot(44.6).point),
    },
    { requiredKeys: [] },
  );
  const answer = fc.option(
    place.map((w) => (Object.keys(w).length === 0 ? undefined : (w as Where))),
    { nil: undefined },
  );

  it('whatever was pressed, Skip leaves every answer as it found it', () => {
    fc.assert(
      fc.property(
        answer,
        answer,
        fc.array(answer, { minLength: 1, maxLength: 5 }),
        fc.constantFrom('sightings' as const, 'iceTypes' as const),
        (first, other, presses, field) => {
          const [one, two] = field === 'sightings' ? ['open', 'skim'] : ['black_ice', 'glass'];
          // A whole lake open and ice seen there can't both be on a sheet to begin with.
          const whole =
            field === 'sightings' && isWholeLakeOpen({ type: 'open', where: first as Where });
          const s = sheetWith(field, [
            ...(whole ? [] : [{ type: two as string, ...(other ? { where: other } : {}) }]),
            { type: one as string, ...(first ? { where: first } : {}) },
          ]);
          const before = s.said();
          const opened = s.card(one as string);
          for (const where of presses) s.card(one as string)?.onChange(where);
          opened?.putBack();
          expect(s.said()).toHaveLength(before.length);
          for (const v of before) expect(s.said()).toContainEqual(v);
        },
      ),
    );
  });

  it('both places can be said: the one that went is this card’s again, and the new one has its own', () => {
    const s = sheetWith('iceTypes', [
      { type: 'black_ice', where: { sector: 'N', words: 'by the barn' } },
    ]);
    const was = s.card('black_ice')?.where;
    s.card('black_ice')?.onChange({ sector: 'S', words: 'by the barn', extent: 'patches' });
    expect(s.card('black_ice')?.onAnotherPlace?.(was)).toBe('iceTypes:black_ice#2');
    // The words were typed for the first.
    expect(s.said()).toEqual([
      { type: 'black_ice', where: { sector: 'N', words: 'by the barn' } },
      { type: 'black_ice', where: { sector: 'S', extent: 'patches' } },
    ]);
    // Words that are the new one's own stay with it.
    s.card('black_ice#2')?.onChange({ sector: 'E', words: 'off the dock' });
    s.card('black_ice#2')?.onAnotherPlace?.({ sector: 'S' });
    expect(s.card('black_ice#3')?.where).toEqual({ sector: 'E', words: 'off the dock' });
  });

  describe('the same place as the last answer', () => {
    const BEACH: SheetLandmark = {
      _id: 'lm1',
      name: 'the beach',
      kind: 'beach',
      point: { lat: 44.5, lng: -73.3 },
      aliases: [],
      prominence: 1,
    };
    const square = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-73.3, 44.5],
          [-73.2, 44.5],
          [-73.2, 44.6],
          [-73.3, 44.6],
          [-73.3, 44.5],
        ],
      ],
    };
    const lake = { polygon: square, silhouette: null, bays: [], landmarks: [BEACH] };

    it('is offered to a card with none, from the one before it that has one, by its name', () => {
      const s = sheetWith('iceTypes', [
        { type: 'black_ice', where: { sector: 'N', extent: 'patches' } },
        { type: 'snow_ice' },
        { type: 'grey_ice' },
      ]);
      expect(samePlaceAs(s.cards(), 'iceTypes:grey_ice', lake)).toEqual({
        label: 'Same place as the black_ice',
        where: { sector: 'N' },
      });
      expect(samePlaceAs(s.cards(), 'iceTypes:black_ice', lake)).toBeNull();
      expect(samePlaceAs(s.cards(), 'nowhere', lake)).toBeNull();
      // Only a press fills it in, and with something said there's nothing to offer.
      expect(s.card('grey_ice')?.where).toBeUndefined();
      s.card('grey_ice')?.onChange({ extent: 'mostly' });
      expect(samePlaceAs(s.cards(), 'iceTypes:grey_ice', lake)).toBeNull();
    });

    it('quotes a word that isn’t a thing, and never offers a card its own place back', () => {
      const s = sheetWith('surfaceTags', [
        { type: 'smooth', where: { sector: 'N' } },
        { type: 'glass' },
      ]);
      expect(samePlaceAs(s.cards(), 'surfaceTags:glass', lake)?.label).toBe(
        'Same place as “smooth”',
      );
      s.card('glass')?.onChange({ sector: 'N' });
      s.card('glass')?.onAnotherPlace?.();
      // The smooth place is the glass's already.
      expect(samePlaceAs(s.cards(), 'surfaceTags:glass#2', lake)).toBeNull();
    });

    it('words are a place, unless they’re still to confirm; the whole lake isn’t one', () => {
      const s = sheetWith('sightings', [
        { type: 'skim', where: { words: 'by the barn' } },
        { type: 'open' },
      ]);
      expect(samePlaceAs(s.cards(), 'sightings:open', lake)).toEqual({
        label: 'Same place as the skim',
        where: { words: 'by the barn' },
      });
      const wide = sheetWith('iceTypes', [
        { type: 'black_ice', where: { extent: 'mostly' } },
        { type: 'snow_ice' },
      ]);
      expect(samePlaceAs(wide.cards(), 'iceTypes:snow_ice', lake)).toBeNull();
      const unsure = wide.cards().map((c) => ({
        ...c,
        unanswered: true,
        where: c.key === 'black_ice' ? { words: 'east side' } : undefined,
      }));
      expect(samePlaceAs(unsure, 'iceTypes:snow_ice', lake)).toBeNull();
    });

    it('for open water, a landmark’s name still has its water to mark, and a spot on land isn’t offered', () => {
      const named = { point: landmarkPoint(BEACH, 75) };
      const s = sheetWith('sightings', [{ type: 'skim', where: named }, { type: 'open' }], lake);
      const same = samePlaceAs(s.cards(), 'sightings:open', lake);
      expect(same?.where).toEqual(named);
      s.card('open')?.onChange(same?.where);
      expect(s.card('open')?.unanswered).toBe(true);
      const ashore = { point: { coord: { lat: 44.55, lng: -73.35 }, radiusMeters: 75 } };
      const dry = sheetWith('sightings', [
        { type: 'snow_covered', where: ashore },
        { type: 'open' },
      ]);
      expect(samePlaceAs(dry.cards(), 'sightings:open', lake)).toBeNull();
      const wet = { point: { coord: { lat: 44.55, lng: -73.25 }, radiusMeters: 75 } };
      const out = sheetWith('sightings', [{ type: 'snow_covered', where: wet }, { type: 'open' }]);
      expect(samePlaceAs(out.cards(), 'sightings:open', lake)?.where).toEqual(wet);
    });

    it('never brings how much of it there was', () => {
      fc.assert(
        fc.property(answer, (where) => {
          const s = sheetWith('iceTypes', [
            { type: 'black_ice', ...(where ? { where } : {}) },
            { type: 'snow_ice' },
          ]);
          const same = samePlaceAs(s.cards(), 'iceTypes:snow_ice', null);
          expect(same?.where ?? {}).not.toHaveProperty('extent');
          expect(s.card('snow_ice')?.where).toBeUndefined();
        }),
      );
    });
  });
});

describe('one more place, left empty (D724)', () => {
  const WORDS: Record<LocatedFieldKey, readonly string[]> = {
    sightings: SIGHTINGS,
    iceTypes: ICE_TYPES,
    surfaceTags: SURFACE_TAGS,
  };

  /** A sheet somebody presses their way down, as either app's cards have it. */
  function pressing(from: string | undefined, field: LocatedFieldKey, types: readonly string[]) {
    let state = emptySheet(0, 'wb1');
    const dispatch = (a: SheetAction) => {
      state = sheetReducer(state, a);
    };
    if (from !== undefined)
      dispatch({ type: 'select', field: 'observedFrom', key: from, value: from });
    for (const type of types) dispatch({ type: 'select', field, key: type, value: { type } });
    const cards = () => whereCardsFor(state, field, dispatch, { label: (t) => t });
    return { dispatch, cards, state: () => state };
  }

  it.each([
    ['surfaceTags', 'smooth', undefined],
    ['iceTypes', 'black_ice', 'on_ice'],
    ['sightings', 'open', 'shore'],
    ['sightings', 'frozen', 'secondhand'],
    ['sightings', 'skim', 'on_ice'],
  ] as const)(
    'of %s: %s is posted once, where it was, and the count is of one',
    (field, type, from) => {
      const s = pressing(from, field, [type]);
      s.cards()[0]?.onChange({ sector: 'N' });
      s.cards()[0]?.onAnotherPlace?.();
      expect(s.cards().map((c) => [c.unanswered, c.spare])).toEqual([
        [false, false],
        [false, true],
      ]);
      expect(whereLineWords(s.cards())).toBe('All placed. Change one');
      expect(whereMarkText(s.state(), field, type)).toBe('◆ N');
      expect(toReportInput(s.state())[field]).toEqual([{ type, where: { sector: 'N' } }]);
      // *Done* takes it off, as *Skip* does.
      s.cards()[1]?.putBack();
      expect(s.cards()).toHaveLength(1);
    },
  );

  it('with no place on either it’s still the one answer, and still to say', () => {
    const s = pressing('shore', 'iceTypes', ['black_ice']);
    s.cards()[0]?.onChange({ sector: 'N' });
    s.cards()[0]?.onAnotherPlace?.();
    s.cards()[0]?.onChange(undefined);
    expect(s.cards().map((c) => c.spare)).toEqual([false, true]);
    expect(whereLineWords(s.cards())).toBe('1 of 1 to answer');
    expect(toReportInput(s.state()).iceTypes).toEqual([{ type: 'black_ice' }]);
  });

  it('a draft or a report kept with one opens and posts without it', () => {
    const s = pressing('secondhand', 'sightings', ['frozen']);
    s.cards()[0]?.onChange({ sector: 'N' });
    s.cards()[0]?.onAnotherPlace?.();
    const kept = reviveSheetState(JSON.parse(JSON.stringify(s.state())) as ReportSheetState);
    expect(selectedChips(kept, 'sightings').map((c) => c.key)).toEqual(['frozen']);
    const only = [{ type: 'frozen', where: { sector: 'N' } }];
    expect(toReportInput(kept).sightings).toEqual(only);
    expect(reviveSheetState(kept)).toBe(kept);

    const stored = sheetFromReport(
      {
        waterBodyId: 'wb1',
        skateEndTime: 1_000,
        sightings: [{ type: 'frozen' }, { type: 'frozen', where: { sector: 'N' } }],
        surfaceTags: ['smooth', { type: 'smooth', where: { sector: 'S' } }, 'rough'],
      },
      2_000,
    );
    expect(toReportInput(stored).sightings).toEqual(only);
    expect(toReportInput(stored).surfaceTags).toEqual([
      { type: 'smooth', where: { sector: 'S' } },
      { type: 'rough' },
    ]);
  });

  const SPOT = { point: { coord: { lat: 44.5, lng: -73.3 }, radiusMeters: 75 } };
  const answer = fc.constantFrom<Where>(
    { sector: 'N' },
    { sector: 'S', extent: 'patches' },
    { subAreaId: 'b1' },
    SPOT,
    { words: 'by the barn' },
    { extent: 'mostly' },
  );
  const press = fc.oneof(
    fc.record({ do: fc.constant('place' as const), at: fc.nat(4), where: answer }),
    fc.record({
      do: fc.constantFrom(
        'open' as const,
        'clear' as const,
        'another' as const,
        'skip' as const,
        'done' as const,
        'both' as const,
        'same' as const,
      ),
      at: fc.nat(4),
    }),
  );
  const field = fc.constantFrom('sightings' as const, 'iceTypes' as const, 'surfaceTags' as const);

  it('no presses end with a report that claims more of the lake than was picked', () => {
    fc.assert(
      fc.property(
        field.chain((f) =>
          fc.record({
            f: fc.constant(f),
            types: fc.uniqueArray(fc.constantFrom(...WORDS[f]), { minLength: 1, maxLength: 3 }),
          }),
        ),
        fc.constantFrom(undefined, ...OBSERVED_FROM),
        fc.array(press, { maxLength: 14 }),
        ({ f, types }, from, presses) => {
          const s = pressing(from, f, types);
          // Every place they picked, of each word: "Keep both" may leave off words that were the other's.
          const picked = new Map(types.map((t) => [t, new Set<string>()]));
          const key = ({ words: _theirs, ...where }: Where) =>
            JSON.stringify(Object.entries(where).sort(([a], [b]) => (a < b ? -1 : 1)));
          let opened = s.cards()[0];
          let took: Where | undefined;
          for (const p of presses) {
            const all = s.cards();
            const card = all[p.at % all.length];
            if (card === undefined) break;
            const give = (where: Where) => {
              took = card.where;
              picked.get(card.type)?.add(key(where));
              card.onChange(where);
            };
            if (p.do === 'place') give(p.where);
            else if (p.do === 'open') opened = card;
            else if (p.do === 'clear') card.onChange(undefined);
            else if (p.do === 'another') card.onAnotherPlace?.();
            else if (p.do === 'skip') opened?.putBack();
            else if (p.do === 'done') {
              if (card.spare) card.putBack();
            } else if (p.do === 'both') {
              if (took !== undefined && picked.get(card.type)?.has(key(took)))
                card.onAnotherPlace?.(took);
            } else {
              const same = samePlaceAs(all, card.id, null);
              if (same !== null) give(same.where);
            }

            const posted = (toReportInput(s.state())[f] ?? []) as { type: string; where?: Where }[];
            expect(new Set(posted.map((c) => c.type))).toEqual(new Set(types));
            for (const type of types) {
              const its = posted.filter((c) => c.type === type);
              // All of the lake is said only where nothing less was, and once.
              if (its.some((c) => c.where === undefined)) expect(its).toHaveLength(1);
              const given = selectedChips(s.state(), f).filter(
                (c) => c.value.type === type && c.value.where !== undefined,
              );
              expect(its.filter((c) => c.where !== undefined)).toHaveLength(given.length);
              for (const { where } of its)
                if (where !== undefined) expect(picked.get(type)).toContain(key(where));
            }

            // What an app from before this sends comes out of the server's check the same, made or changed.
            const old = {
              ...toReportInput({ ...s.state(), waterBodyId: 'wb1' }),
              skateEndTime: 1_000,
              [f]: selectedChips(s.state(), f).map((c) => c.value),
            };
            const taken = validateReportInput(old, { now: 2_000 });
            if (taken.ok) expect(taken.normalized[f] ?? []).toEqual(posted);
            else
              expect(from === undefined || posted.some((c) => whereCoversBody(c.where))).toBe(true);
          }
        },
      ),
    );
  });
});

describe('the card Done goes on to', () => {
  const card = (id: string, unanswered: boolean) => ({ id, where: undefined, unanswered });
  const on = (ids: string, id: string) =>
    // A capital is one with its place.
    nextToAnswer(
      [...ids].map((c) => card(c.toLowerCase(), c === c.toLowerCase())),
      id,
    )?.id ?? null;

  it('the next one still to answer, round to one before it, and none to close', () => {
    expect(on('Abc', 'a')).toBe('b');
    expect(on('ABc', 'a')).toBe('c');
    expect(on('aBC', 'b')).toBe('a');
    expect(on('ABC', 'a')).toBeNull();
    expect(on('A', 'a')).toBeNull();
  });

  it('Skip goes on from the card as it was found, never round to one that’s answered', () => {
    /** The card skipped as its question found it: whatever was pressed on it since is put back. */
    const skip = (ids: string, id: string, found: boolean) => {
      const cards = [...ids].map((c) => card(c.toLowerCase(), c === c.toLowerCase()));
      return nextAfterSkip(cards, id, [card(id, found)])?.id ?? null;
    };
    expect(skip('Abc', 'c', true)).toBeNull();
    expect(skip('AbC', 'c', true)).toBeNull();
    expect(skip('abc', 'b', true)).toBe('c');
    expect(skip('aBc', 'a', true)).toBe('c');
    expect(skip('aBC', 'b', false)).toBe('a');
    // All of the lake set the other one aside, and it's back once that's taken back.
    const at = (c: ReturnType<typeof card>, where?: Where) => ({ ...c, where });
    const whole = at(card('a', false), { extent: 'whole' });
    expect(nextAfterSkip([whole], 'a', [at(card('a', true)), at(card('b', true))])?.id).toBe('b');
    // And the other way: put back to all of the lake, it takes the other one with it again.
    const north = at(card('a', false), { sector: 'N' });
    expect(nextAfterSkip([north, at(card('b', true))], 'a', [whole])).toBeNull();
    // One that wasn't there when its question opened is the one in the list.
    expect(nextAfterSkip([card('a', true), card('b', true)], 'a', [])?.id).toBe('b');
  });

  it('left unanswered it only goes on, so pressing Done over and over always ends', () => {
    expect(on('ab', 'a')).toBe('b');
    expect(on('ab', 'b')).toBeNull();
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }), fc.nat(), (left, n) => {
        const cards = left.map((unanswered, i) => card(String(i), unanswered));
        let at: string | undefined = String(n % cards.length);
        for (let pressed = 0; at !== undefined; pressed++) {
          expect(pressed).toBeLessThanOrEqual(cards.length + 1);
          at = nextToAnswer(cards, at)?.id;
        }
      }),
    );
  });

  it('a card with no word on it goes by whether it has a place', () => {
    const plain = [
      { id: 'a', where: { sector: 'N' as const } },
      { id: 'b', where: undefined },
    ];
    expect(nextToAnswer(plain, 'a')?.id).toBe('b');
  });
});

describe('the same place as an answer further up or down the sheet', () => {
  const sheetWith = (...actions: SheetAction[]) =>
    actions.reduce(sheetReducer, emptySheet(0, 'wb1'));
  const said = (field: LocatedFieldKey | 'thickness', key: string, value: object): SheetAction =>
    ({ type: 'select', field, key, value }) as SheetAction;
  const offered = (
    state: ReportSheetState,
    here: Parameters<typeof answersElsewhere>[1],
    card: { id: string; marksWater?: boolean },
  ) =>
    samePlaceAs(
      [{ label: 'This', where: undefined, ...card }],
      card.id,
      null,
      answersElsewhere(state, here, null),
    );
  const all = sheetWith(
    said('sightings', 'open', { type: 'open', where: { sector: 'E' } }),
    said('iceTypes', 'black_ice', { type: 'black_ice', where: { sector: 'N' } }),
    said('surfaceTags', 'smooth', { type: 'smooth', where: { sector: 'S', extent: 'mostly' } }),
    said('thickness', 'reading:1', { method: 'measured', valueCm: 10.16, where: { sector: 'W' } }),
  );

  it('the nearest one before it, then the last of those after it, and only its place', () => {
    expect(offered(all, ['thickness'], { id: 't' })).toEqual({
      label: 'Same place as “Smooth”',
      where: { sector: 'S' },
    });
    expect(offered(all, ['iceTypes', 'surfaceTags'], { id: 'i' })?.label).toBe(
      'Same place as the open water',
    );
    expect(offered(all, ['sightings'], { id: 's' })).toEqual({
      label: 'Same place as the 4″ measurement',
      where: { sector: 'W' },
    });
  });

  it('a card of its own before it comes first, and one with no place is passed over', () => {
    const own = [
      { id: 'a', label: 'Black ice', where: { sector: 'N' as const } },
      { id: 'b', label: 'Snow ice', where: undefined },
    ];
    expect(samePlaceAs(own, 'b', null, answersElsewhere(all, ['iceTypes'], null))?.where).toEqual({
      sector: 'N',
    });
    const bare = sheetWith(said('iceTypes', 'black_ice', { type: 'black_ice' }));
    expect(offered(bare, ['thickness'], { id: 't' })).toBeNull();
    expect(answersElsewhere(emptySheet(0, 'wb1'), ['sightings'], null)).toEqual([]);
  });
});
