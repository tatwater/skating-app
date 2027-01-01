import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupShareFacts } from './groupShare';
import { validateReportInput } from './report';
import {
  emptySheet,
  type ReportSheetState,
  type SheetAction,
  sectionFilled,
  sectionSummary,
  sheetFromReport,
  sheetReducer,
  sheetTakenOffByVantage,
  toReportInput,
} from './reportSheet';
import { addSpotWords, heldChoices, scopeChoices, shownThickness } from './thicknessOffIce';
import { thinIceOf } from './thinIce';
import { type ObservedFrom, THICKNESS_METHODS } from './types';

const OFF = ['shore', 'secondhand'] as const;
const ON = [undefined, 'on_ice'] as const;
const from = (v: ObservedFrom): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: v,
  value: v,
});
const reading = (key: string, value: object): SheetAction =>
  ({ type: 'select', field: 'thickness', key, value }) as SheetAction;
const run = (...actions: SheetAction[]): ReportSheetState =>
  actions.reduce(sheetReducer, emptySheet(0, 'wb1'));

describe('what a thickness is asked off the ice', () => {
  it('on the ice, or with nobody having said, all of it', () => {
    for (const v of ON) {
      expect(heldChoices(v)).toEqual([true, false]);
      expect(scopeChoices(v)).toEqual(['everywhere_tested', 'at_spot']);
      expect(addSpotWords(v)).toBe("+ A spot that held or didn't");
    }
  });

  it('from shore nobody was on it to say, and somebody else may have gone through', () => {
    expect(heldChoices('shore')).toEqual([]);
    expect(heldChoices('shore', { method: 'told' })).toEqual([false]);
    expect(heldChoices('secondhand')).toEqual([false]);
    expect(addSpotWords('shore')).toBeNull();
    expect(addSpotWords('secondhand')).toBe("+ A spot that didn't hold");
    for (const v of OFF) expect(scopeChoices(v)).toEqual(['at_spot']);
  });

  it('a *didn’t hold* that’s there already can still be taken off', () => {
    expect(heldChoices('shore', { supportable: false })).toEqual([false]);
    expect(heldChoices('shore', { supportable: true })).toEqual([]);
  });
});

describe('what’s kept and shown of one', () => {
  const figure = { method: 'measured' as const, valueCm: 12 };

  it('the figure stays and that it held goes, with everywhere they tested', () => {
    const iceThickness = {
      readings: [
        { ...figure, supportable: true },
        { ...figure, supportable: false },
      ],
      scope: 'everywhere_tested' as const,
    };
    for (const observedFrom of OFF)
      expect(shownThickness({ iceThickness, observedFrom })).toEqual({
        readings: [figure, { ...figure, supportable: false }],
      });
    for (const observedFrom of ON)
      expect(shownThickness({ iceThickness, observedFrom })).toEqual(iceThickness);
  });

  it('a spot that only held is nothing to say from there, and no thickness at all by itself', () => {
    const held = { method: 'estimated' as const, supportable: true };
    expect(
      shownThickness({ iceThickness: { readings: [held] }, observedFrom: 'shore' }),
    ).toBeUndefined();
    expect(shownThickness({ observedFrom: 'shore' })).toBeUndefined();
  });

  const any = fc.record(
    {
      method: fc.constantFrom(...THICKNESS_METHODS),
      valueCm: fc.double({ min: 1, max: 60, noNaN: true }),
      pokeCount: fc.integer({ min: 1, max: 9 }),
      supportable: fc.boolean(),
    },
    { requiredKeys: ['method'] },
  );

  it('nothing from off the ice says it held anyone, and no warning is ever lost by it', () => {
    fc.assert(
      fc.property(
        fc.array(any, { maxLength: 5 }),
        fc.constantFrom(undefined, 'everywhere_tested' as const, 'at_spot' as const),
        fc.constantFrom(...OFF),
        (readings, scope, observedFrom) => {
          const iceThickness = { readings, ...(scope ? { scope } : {}) };
          const shown = shownThickness({ iceThickness, observedFrom });
          expect(shown?.readings.some((r) => r.supportable === true) ?? false).toBe(false);
          expect(shown?.scope).not.toBe('everywhere_tested');
          expect(shown?.readings.filter((r) => r.supportable === false) ?? []).toEqual(
            readings.filter((r) => r.supportable === false),
          );
          // That it held never kept a warning off, so leaving it out never brings one on or takes one off.
          expect(thinIceOf(shown)?.throughout).toBe(
            thinIceOf({
              readings: readings.map(({ supportable, ...r }) =>
                supportable === false ? { ...r, supportable } : r,
              ),
            })?.throughout,
          );
          // Said twice over it's the same.
          expect(shownThickness({ iceThickness: shown, observedFrom })).toEqual(shown);
        },
      ),
    );
  });
});

describe('the sheet', () => {
  const held = run(reading('reading:1', { method: 'measured', valueCm: 12.7, supportable: true }), {
    type: 'setScalar',
    key: 'thicknessScope',
    value: 'everywhere_tested',
  });

  it('from shore sends the figure alone, says once what came off, and has it back on the ice', () => {
    const shore = sheetReducer(held, from('shore'));
    expect(toReportInput(shore).iceThickness).toEqual({
      readings: [{ method: 'measured', valueCm: 12.7 }],
    });
    expect(sheetTakenOffByVantage(shore)).toBe(
      'Did it hold you? no longer says Held me, and your thickness no longer says Everywhere I tested, since you weren’t out on the ice.',
    );
    expect(sectionSummary(shore, 'thickness', 'UTC')).not.toMatch(/held/i);
    const back = sheetReducer(shore, from('on_ice'));
    expect(sheetTakenOffByVantage(back)).toBeNull();
    expect(toReportInput(back).iceThickness).toEqual({
      readings: [{ method: 'measured', valueCm: 12.7, supportable: true }],
      scope: 'everywhere_tested',
    });
  });

  it('secondhand, it’s them it’s said of', () => {
    expect(sheetTakenOffByVantage(sheetReducer(held, from('secondhand')))).toContain(
      'Did it hold them? no longer says Held them',
    );
  });

  it('a spot that only held leaves the section empty, and one that didn’t still goes', () => {
    const only = (supportable: boolean) =>
      run(reading('reading:1', { method: 'estimated', supportable }), from('shore'));
    expect(toReportInput(only(true)).iceThickness).toBeUndefined();
    expect(sectionFilled(only(true), 'thickness')).toBe(false);
    expect(toReportInput(only(false)).iceThickness?.readings).toEqual([
      { method: 'estimated', supportable: false },
    ]);
  });
});

describe('a report that says so all the same', () => {
  const INPUT = {
    waterBodyId: 'wb1',
    skateEndTime: 1_000,
    iceTypes: [],
    surfaceTags: [],
    sightings: [{ type: 'frozen' as const, where: { sector: 'N' as const } }],
    iceThickness: {
      readings: [{ method: 'measured' as const, valueCm: 12.7, supportable: true }],
      scope: 'everywhere_tested' as const,
    },
  };

  it('from an older app is taken without it, and never refused', () => {
    for (const observedFrom of OFF) {
      const taken = validateReportInput({ ...INPUT, observedFrom }, { now: 2_000 });
      expect(taken.ok && taken.normalized.iceThickness).toEqual({
        readings: [{ method: 'measured', valueCm: 12.7 }],
      });
    }
    const only = {
      ...INPUT,
      iceThickness: { readings: [{ method: 'estimated' as const, supportable: true }] },
    };
    const taken = validateReportInput({ ...only, observedFrom: 'shore' }, { now: 2_000 });
    expect(taken.ok && 'iceThickness' in taken.normalized).toBe(false);
    const there = validateReportInput({ ...INPUT, observedFrom: 'on_ice' }, { now: 2_000 });
    expect(there.ok && there.normalized.iceThickness).toEqual(INPUT.iceThickness);
  });

  it('kept from before the rule is mailed without it', () => {
    const facts = (observedFrom: ObservedFrom) =>
      JSON.stringify(
        groupShareFacts({ ...INPUT, observedFrom }).filter((f) => f.label === 'Thickness'),
      );
    expect(facts('on_ice')).toMatch(/held/i);
    expect(facts('on_ice')).toMatch(/everywhere they tested/);
    for (const observedFrom of OFF) {
      expect(facts(observedFrom)).toContain('5″');
      expect(facts(observedFrom)).not.toMatch(/held|everywhere/i);
    }
  });

  it('opened to edit holds what was stored, and posts by the rule', () => {
    const sheet = sheetFromReport({ ...INPUT, observedFrom: 'shore' }, 2_000);
    expect(toReportInput(sheet).iceThickness).toEqual({
      readings: [{ method: 'measured', valueCm: 12.7 }],
    });
  });
});
