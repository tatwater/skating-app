import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupShareFacts } from './groupShare';
import { validateReportInput } from './report';
import {
  emptySheet,
  placedUnsaid,
  type ReportSheetState,
  type SheetAction,
  sectionFilled,
  sectionSummary,
  sheetFromReport,
  sheetReducer,
  sheetTakenOffByVantage,
  toReportInput,
} from './reportSheet';
import {
  addSpotWords,
  heldChoices,
  heldStays,
  onlySaysFirst,
  PLACED_UNSAID_POST,
  scopeChoices,
  shownThickness,
  spotSaysFirst,
  spotUnsaidWords,
} from './thicknessOffIce';
import { thinIceOf } from './thinIce';
import { OBSERVED_FROM, type ObservedFrom, THICKNESS_METHODS } from './types';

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

describe('a spot with no number (D748)', () => {
  it('opens secondhand with the one answer the button gave, and nowhere else with one', () => {
    expect(spotSaysFirst('secondhand')).toEqual({ method: 'told', supportable: false });
    for (const v of [...ON, 'shore'] as const) expect(spotSaysFirst(v)).toBeNull();
    // So what opens is never that it held, and always an answer on offer.
    for (const v of OBSERVED_FROM) {
      const opens = spotSaysFirst(v);
      if (opens !== null) expect(heldChoices(v)).toEqual([opens.supportable]);
    }
  });

  it('keeps the one chosen only where there is another to choose', () => {
    expect(heldStays('on_ice')).toBe(true);
    expect(heldStays('secondhand')).toBe(false);
  });

  it('never takes off an answer that couldn’t be given again', () => {
    expect(heldStays('shore', { method: 'estimated' })).toBe(true);
    for (const v of OBSERVED_FROM)
      for (const method of ['estimated', 'told'] as const)
        if (!heldStays(v, { method })) expect(heldChoices(v, { method })).toEqual([false]);
  });

  it('is as good as blank while it says what its button did and nothing more', () => {
    const first = { method: 'told', supportable: false } as const;
    expect(onlySaysFirst('secondhand', first)).toBe(true);
    expect(onlySaysFirst('secondhand', { ...first, where: { sector: 'N' } })).toBe(false);
    expect(onlySaysFirst('secondhand', { ...first, valueCm: 4 })).toBe(false);
    expect(onlySaysFirst('secondhand', { method: 'told', valueCm: 4 })).toBe(false);
    // On the ice it was theirs to say, so it's been said.
    expect(onlySaysFirst('on_ice', first)).toBe(false);
  });

  it('asks for the answer there is, in words that say nothing of what the ice is good for', () => {
    expect(spotUnsaidWords('on_ice')).toContain('if it held you');
    expect(spotUnsaidWords('on_ice', 'told')).toContain('if it held them');
    // With only the one answer to give, it's that one it asks for (D766).
    expect(spotUnsaidWords('secondhand')).toMatch(/^If it didn’t hold them, say so\./);
    expect(spotUnsaidWords('shore', 'told')).toBe(spotUnsaidWords('secondhand'));
    expect(spotUnsaidWords('shore')).toContain('Give it a number');
    for (const v of OBSERVED_FROM)
      expect(`${spotUnsaidWords(v)} ${PLACED_UNSAID_POST}`).not.toMatch(
        /\bsafe\b|good to go|skateable|D\d{2,}|§/i,
      );
  });

  it('waits while it has its place and no reading, and not once it has one or the place is gone', () => {
    const typed = { mode: 'spot', method: 'estimated', value: '', min: '', max: '', pokes: '' };
    const type = (where?: object): SheetAction =>
      ({
        type: 'typeThickness',
        key: 'reading:1',
        typed: { ...typed, ...(where ? { where } : {}) },
      }) as SheetAction;
    expect(placedUnsaid(run())).toBeNull();
    expect(placedUnsaid(run(type()))).toBeNull();
    const placed = run(type({ sector: 'N' }));
    expect(placedUnsaid(placed)).toBe('reading:1');
    expect(toReportInput(placed).iceThickness).toBeUndefined();
    const said = sheetReducer(
      placed,
      reading('reading:1', { method: 'estimated', supportable: false }),
    );
    expect(placedUnsaid(said)).toBeNull();
  });

  it('waits too once it’s on the sheet and its answer is taken off', () => {
    const where = { sector: 'N' as const };
    const placed = run(reading('reading:1', { method: 'told', supportable: false, where }));
    expect(placedUnsaid(placed)).toBeNull();
    const empty = sheetReducer(placed, { type: 'setHeld', key: 'reading:1' });
    expect(placedUnsaid(empty)).toBe('reading:1');
    for (const says of [{ valueCm: 4 }, { minCm: 4 }, { maxCm: 4 }, { pokeCount: 2 }])
      expect(
        placedUnsaid(run(reading('reading:1', { method: 'told', where, ...says }))),
      ).toBeNull();
    // With no place either, it's the reading's own refusal.
    expect(placedUnsaid(run(reading('reading:1', { method: 'told' })))).toBeNull();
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

  it('says what they pressed, as it was asked then', () => {
    expect(sheetTakenOffByVantage(sheetReducer(held, from('secondhand')))).toBe(
      'Did it hold you? no longer says Held me, and your thickness no longer says Everywhere I tested, since you weren’t out on the ice.',
    );
    const theirs = run(
      reading('reading:1', { method: 'told', valueCm: 12.7, supportable: true }),
      from('shore'),
    );
    expect(sheetTakenOffByVantage(theirs)).toBe(
      'Did it hold them? no longer says Held them, since you weren’t out on the ice.',
    );
  });

  it('starts with a capital when the thickness is all that changed', () => {
    const tested = run(
      reading('reading:1', { method: 'measured', valueCm: 12.7 }),
      { type: 'setScalar', key: 'thicknessScope', value: 'everywhere_tested' },
      from('secondhand'),
    );
    expect(sheetTakenOffByVantage(tested)).toBe(
      'Your thickness no longer says Everywhere I tested, since you weren’t out on the ice.',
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
