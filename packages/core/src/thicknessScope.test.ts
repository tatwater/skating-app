import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateReportInput } from './report';
import {
  emptySheet,
  type ReportSheetState,
  type SheetAction,
  sheetFromReport,
  sheetReducer,
  sheetScopeChoices,
  sheetTakenOffByVantage,
  sheetThicknessScope,
  toReportInput,
} from './reportSheet';
import type { ThicknessReading } from './reportView';
import { thicknessCountLine } from './thicknessFound';
import { saidFrom, shownThickness } from './thicknessOffIce';
import { OBSERVED_FROM, type ObservedFrom, THICKNESS_SCOPES, type ThicknessScope } from './types';

const reading = (key: string, value: object): SheetAction =>
  ({ type: 'select', field: 'thickness', key, value }) as SheetAction;
const from = (v: ObservedFrom): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: v,
  value: v,
});
const say = (scope?: ThicknessScope, card?: string): SheetAction => ({
  type: 'sayThicknessScope',
  ...(scope !== undefined ? { scope } : {}),
  ...(card !== undefined ? { card } : {}),
});
const remove = (key: string): SheetAction => ({ type: 'removeReading', key });
const more = (state: ReportSheetState, ...actions: SheetAction[]) =>
  actions.reduce(sheetReducer, state);
const run = (...actions: SheetAction[]) => more(emptySheet(0, 'wb1'), ...actions);

const MEASURED = { method: 'measured', valueCm: 10.16 };
const GUESS = { method: 'estimated', minCm: 7.62, maxCm: 10.16 };
const POKES = { method: 'poke', pokeCount: 4 };
const TOLD = { method: 'told', valueCm: 10.16 };
const DIDNT = { method: 'estimated', supportable: false };
const HELD = { method: 'estimated', supportable: true };

const sent = (state: ReportSheetState) => toReportInput(state).iceThickness;
/** The line under the readings, as the report says it once the server has had it. */
const line = (state: ReportSheetState): string | null => {
  const posted = validateReportInput(
    { ...toReportInput(state), skateEndTime: 1, skateQuality: 'good' },
    { now: 2 },
  );
  if (!posted.ok) throw new Error(JSON.stringify(posted.errors));
  return thicknessCountLine(
    posted.normalized.iceThickness as Parameters<typeof thicknessCountLine>[0],
    {},
  );
};

describe('what was said of where the readings were taken (D765)', () => {
  it.each<[string, SheetAction[], string | null]>([
    [
      'of the one it was said of',
      [reading('reading:1', MEASURED), say('everywhere_tested')],
      '1 measurement, everywhere they tested',
    ],
    [
      'never of a range given after that one was removed',
      [
        reading('reading:1', MEASURED),
        say('everywhere_tested'),
        remove('reading:1'),
        { type: 'selectThicknessBand', band: '3_4' },
      ],
      'Estimated',
    ],
    [
      'never of pokes given after it',
      [
        reading('reading:1', MEASURED),
        say('everywhere_tested'),
        remove('reading:1'),
        reading('reading:1', POKES),
      ],
      'One poke test',
    ],
    [
      'never of a measurement given after a range was taken off',
      [
        { type: 'selectThicknessBand', band: '3_4' },
        say('everywhere_tested'),
        { type: 'selectThicknessBand', band: null },
        reading('reading:1', MEASURED),
      ],
      'Measured once',
    ],
    [
      'nor after *Didn’t check*',
      [
        { type: 'selectThicknessBand', band: '3_4' },
        say('everywhere_tested'),
        { type: 'selectThicknessBand', band: null, didntCheck: true },
        { type: 'selectThicknessBand', band: '2_3' },
      ],
      'Estimated',
    ],
    [
      'of a range put right',
      [
        { type: 'selectThicknessBand', band: '3_4' },
        say('everywhere_tested'),
        { type: 'selectThicknessBand', band: '2_3' },
      ],
      '1 estimate, everywhere they tested',
    ],
    [
      'of what’s left of those it was said of',
      [
        reading('reading:1', MEASURED),
        reading('reading:2', GUESS),
        say('everywhere_tested'),
        remove('reading:1'),
      ],
      '1 estimate, everywhere they tested',
    ],
    [
      'of their testing, one more beside it included',
      [
        reading('reading:1', MEASURED),
        say('everywhere_tested'),
        reading('reading:2', { ...MEASURED, valueCm: 12.7 }),
      ],
      '2 measurements, everywhere they tested',
    ],
    [
      'never of the one that came after, left by itself',
      [
        reading('reading:1', MEASURED),
        say('everywhere_tested'),
        reading('reading:2', POKES),
        remove('reading:1'),
      ],
      'One poke test',
    ],
    [
      'the same of *At this spot*',
      [
        reading('reading:1', MEASURED),
        say('at_spot'),
        remove('reading:1'),
        reading('reading:1', MEASURED),
        reading('reading:2', GUESS),
      ],
      '1 measurement, 1 estimate',
    ],
    [
      'of both in one place',
      [reading('reading:1', MEASURED), reading('reading:2', GUESS), say('at_spot')],
      '1 measurement, 1 estimate, all in one place',
    ],
    [
      'not back with *On the ice* where its reading went meanwhile',
      [
        reading('reading:1', MEASURED),
        say('everywhere_tested'),
        from('shore'),
        remove('reading:1'),
        reading('reading:1', GUESS),
        from('on_ice'),
      ],
      'Estimated',
    ],
  ])('%s', (_name, actions, words) => {
    expect(line(run(...actions))).toBe(words);
  });

  it('is gone from the sheet itself, and not only out of sight', () => {
    const state = run(
      reading('reading:1', MEASURED),
      say('everywhere_tested'),
      remove('reading:1'),
    );
    expect(state.scalars.thicknessScope).toBeUndefined();
    expect(state.thicknessScopeOf).toBeUndefined();
    expect(state.fields.thickness.chips).toEqual([]);
  });

  it('stands while a number is being put right, and goes with what’s typed when that’s removed', () => {
    const typed = { mode: 'single', method: 'measured', value: '4..', min: '', max: '', pokes: '' };
    const emptied = run(
      reading('reading:1', MEASURED),
      say('everywhere_tested'),
      { type: 'deselect', field: 'thickness', key: 'reading:1' },
      { type: 'typeThickness', key: 'reading:1', typed } as SheetAction,
    );
    expect(sent(emptied)).toBeUndefined();
    expect(sheetThicknessScope(emptied)).toBeUndefined();
    expect(sheetThicknessScope(emptied, 'reading:1')).toBe('everywhere_tested');
    expect(sent(more(emptied, reading('reading:1', GUESS)))?.scope).toBe('everywhere_tested');
    const gone = more(emptied, remove('reading:1'));
    expect(gone.typedThickness).toBeUndefined();
    expect(sheetThicknessScope(gone, 'reading:1')).toBeUndefined();
    expect(sent(more(gone, reading('reading:1', GUESS)))?.scope).toBeUndefined();
  });

  it('may be said of one that’s open with nothing in it yet, and of that one only', () => {
    const open = run(say('everywhere_tested', 'reading:1'));
    expect(sheetThicknessScope(open, 'reading:1')).toBe('everywhere_tested');
    expect(sent(more(open, reading('reading:1', MEASURED)))?.scope).toBe('everywhere_tested');
    expect(sent(more(open, { type: 'selectThicknessBand', band: '3_4' }))?.scope).toBeUndefined();
  });

  it('stays with one being typed again while the others change', () => {
    const both = run(
      { type: 'selectThicknessBand', band: '3_4' },
      say('everywhere_tested', 'reading:1'),
      { type: 'selectThicknessBand', band: '2_3' },
      reading('reading:1', MEASURED),
      { type: 'selectThicknessBand', band: null },
    );
    expect(sent(both)).toEqual({ readings: [MEASURED], scope: 'everywhere_tested' });
  });

  it('isn’t offered, or lit, with nothing they tested themselves, and is back with something', () => {
    const told = run(
      reading('reading:1', MEASURED),
      say('everywhere_tested'),
      reading('reading:1', TOLD),
    );
    expect(sheetScopeChoices(told)).toEqual(['at_spot']);
    expect(sheetThicknessScope(told)).toBeUndefined();
    expect(sheetTakenOffByVantage(more(told, from('shore')))).toBeNull();
    const again = more(told, reading('reading:1', GUESS));
    expect(sheetScopeChoices(again)).toEqual(['everywhere_tested', 'at_spot']);
    expect(sent(again)?.scope).toBe('everywhere_tested');
  });

  it('isn’t lit for a blank card beside a reading it wasn’t said of', () => {
    const open = run(say('everywhere_tested', 'reading:1'), {
      type: 'selectThicknessBand',
      band: '3_4',
    });
    expect(sheetThicknessScope(open, 'reading:1')).toBeUndefined();
  });

  it('said of nothing is nothing', () => {
    expect(run(say('at_spot')).scalars.thicknessScope).toBeUndefined();
  });

  it('pressed again it’s taken back, and it’s theirs to have pressed', () => {
    const off = run(reading('reading:1', MEASURED), say('at_spot'), say());
    expect(sent(off)).toEqual({ readings: [MEASURED] });
    expect(off.touchedScalars.thicknessScope).toBe(true);
  });

  it('isn’t said of a spot that only held, kept back while they weren’t out there', () => {
    const state = run(
      reading('reading:1', HELD),
      from('secondhand'),
      reading('reading:2', TOLD),
      say('at_spot'),
      remove('reading:2'),
      from('on_ice'),
    );
    expect(state.scalars.thicknessScope).toBeUndefined();
  });

  it('a removal nobody made leaves the question as it was', () => {
    const state = emptySheet(0, 'wb1');
    expect(sheetReducer(state, remove('reading:1'))).toEqual(state);
  });

  it('says it came off only while there’s one it was said of', () => {
    const shore = run(reading('reading:1', MEASURED), say('everywhere_tested'), from('shore'));
    expect(sheetTakenOffByVantage(shore)).toMatch(/Everywhere I tested/);
    expect(
      sheetTakenOffByVantage(more(shore, reading('reading:2', GUESS), remove('reading:1'))),
    ).toBeNull();
  });
});

describe('a draft from before, or a report opened to change', () => {
  const stored = (readings: object[], scope?: ThicknessScope) =>
    sheetFromReport(
      {
        waterBodyId: 'wb1',
        iceThickness: { readings, ...(scope ? { scope } : {}) },
      } as unknown as Parameters<typeof sheetFromReport>[0],
      0,
    );

  it('keeps what it said, of all it has', () => {
    const state = stored([MEASURED, GUESS], 'everywhere_tested');
    expect(sent(state)?.scope).toBe('everywhere_tested');
    expect(sent(more(state, from('on_ice')))?.scope).toBe('everywhere_tested');
  });

  it('loses it with the last of them', () => {
    const state = stored([MEASURED], 'everywhere_tested');
    const [chip] = state.fields.thickness.chips;
    const emptied = more(state, remove(chip?.key ?? ''), reading('reading:9', GUESS));
    expect(sent(emptied)).toEqual({ readings: [GUESS] });
  });

  it('has nothing said of no reading at all: one added to it starts without', () => {
    const empty = emptySheet(0, 'wb1');
    const old = { ...empty, scalars: { ...empty.scalars, thicknessScope: 'everywhere_tested' } };
    expect(sheetThicknessScope(old as ReportSheetState)).toBeUndefined();
    expect(sent(more(old as ReportSheetState, reading('reading:1', MEASURED)))).toEqual({
      readings: [MEASURED],
    });
  });
});

describe('the server', () => {
  const post = (readings: object[], scope: string, observedFrom?: ObservedFrom) => {
    const r = validateReportInput(
      {
        waterBodyId: 'wb1',
        skateEndTime: 1,
        skateQuality: 'good',
        iceThickness: { readings, scope },
        ...(observedFrom ? { observedFrom } : {}),
      } as unknown as Parameters<typeof validateReportInput>[0],
      { now: 2 },
    );
    return r.ok ? r.normalized.iceThickness : r.errors;
  };

  it('keeps nothing of it with no reading', () => {
    expect(post([], 'everywhere_tested')).toBeUndefined();
  });

  it('doesn’t keep that they tested everywhere with nothing they tested', () => {
    expect(post([TOLD], 'everywhere_tested')).toEqual({ readings: [TOLD] });
    expect(post([DIDNT, TOLD], 'everywhere_tested')).toEqual({ readings: [DIDNT, TOLD] });
    expect(post([HELD], 'everywhere_tested')).toEqual({ readings: [HELD] });
    expect(post([HELD, POKES], 'everywhere_tested')).toMatchObject({ scope: 'everywhere_tested' });
    expect(post([TOLD], 'at_spot')).toMatchObject({ scope: 'at_spot' });
  });
});

describe('whatever they press', () => {
  const KEYS = ['reading:1', 'reading:2', 'reading:3'] as const;
  const BANDS = ['under_2', '3_4', '6_plus'] as const;
  type Press =
    | { do: 'give'; key: string; value: object }
    | { do: 'remove'; key: string }
    | { do: 'empty'; key: string }
    | { do: 'band'; band: (typeof BANDS)[number] | null }
    | { do: 'say'; scope: ThicknessScope | undefined; card: string | undefined }
    | { do: 'from'; from: ObservedFrom };
  const press: fc.Arbitrary<Press> = fc.oneof(
    fc.record({
      do: fc.constant('give' as const),
      key: fc.constantFrom(...KEYS),
      value: fc.constantFrom(MEASURED, GUESS, POKES, TOLD, DIDNT, HELD),
    }),
    fc.record({ do: fc.constant('remove' as const), key: fc.constantFrom(...KEYS) }),
    fc.record({ do: fc.constant('empty' as const), key: fc.constantFrom(...KEYS) }),
    fc.record({ do: fc.constant('band' as const), band: fc.constantFrom(...BANDS, null) }),
    fc.record({
      do: fc.constant('say' as const),
      scope: fc.constantFrom(...THICKNESS_SCOPES, undefined),
      card: fc.constantFrom(...KEYS, undefined),
    }),
    fc.record({ do: fc.constant('from' as const), from: fc.constantFrom(...OBSERVED_FROM) }),
  );
  const actionOf = (p: Press): SheetAction => {
    switch (p.do) {
      case 'give':
        return reading(p.key, p.value);
      case 'remove':
        return remove(p.key);
      case 'empty':
        return { type: 'deselect', field: 'thickness', key: p.key };
      case 'band':
        return { type: 'selectThicknessBand', band: p.band };
      case 'say':
        return say(p.scope, p.card);
      case 'from':
        return from(p.from);
    }
  };

  it('a report says only what was said of a reading it has', () => {
    fc.assert(
      fc.property(fc.array(press, { maxLength: 16 }), (presses) => {
        // Kept apart from the sheet: which there are, and which of them the last answer was pressed with.
        const there = new Map<string, object>();
        let band = false;
        let vantage: ObservedFrom | undefined;
        let said: ThicknessScope | undefined;
        let of = new Set<string>();
        const gone = (key: string) => {
          // One with nothing in it for now is still one of them.
          if (of.delete(key) && of.size === 0) said = undefined;
        };
        let state = emptySheet(0, 'wb1');
        for (const p of presses) {
          state = sheetReducer(state, actionOf(p));
          const shows = (v: object) => saidFrom(vantage, v as ThicknessReading);
          if (p.do === 'give') there.set(p.key, p.value);
          if (p.do === 'empty') there.delete(p.key);
          if (p.do === 'from') vantage = p.from;
          if (p.do === 'remove') {
            there.delete(p.key);
            gone(p.key);
          }
          if (p.do === 'band') {
            band = p.band !== null;
            if (!band) gone('band');
          }
          if (p.do === 'say') {
            of = new Set([...there].filter(([, v]) => shows(v)).map(([k]) => k));
            if (band) of.add('band');
            if (p.card !== undefined && !there.has(p.card)) of.add(p.card);
            said = of.size > 0 ? p.scope : undefined;
            if (said === undefined) of = new Set();
          }
          const { iceThickness } = toReportInput(state);
          const scope = iceThickness?.scope;
          // What's lit is what goes out.
          if (iceThickness !== undefined)
            for (const card of [undefined, ...KEYS])
              expect(sheetThicknessScope(state, card)).toBe(scope);
          const stands =
            (band && of.has('band')) || [...there].some(([k, v]) => of.has(k) && shows(v));
          if (scope !== undefined) {
            expect(stands).toBe(true);
            expect(scope).toBe(said);
          }
          // And it isn't lost either, where these readings can be said to be from there.
          else if (stands && said !== undefined && iceThickness !== undefined) {
            expect(
              shownThickness({
                iceThickness: { ...iceThickness, scope: said },
                observedFrom: vantage,
              })?.scope,
            ).toBeUndefined();
          }
        }
      }),
      { numRuns: 2000 },
    );
  });
});
