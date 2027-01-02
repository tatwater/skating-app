import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AccessReportChoice } from './accessAlert';
import { accessConditionFilings } from './draftQueue';
import type { ThicknessReadingInput } from './report';
import { withoutEmptyPlaces } from './reportFields';
import {
  chipKeysOfType,
  confirmList,
  DEFAULT_PRECISION_FLOOR,
  emptySheet,
  FIELD_SECTION,
  gettingOnNoteLeft,
  hasExtracted,
  hazardAnswers,
  lengthGiven,
  nextPlaceKey,
  ownConditions,
  type PassedVerdict,
  type ReportSheetState,
  reviveSheetState,
  SHEET_SECTIONS,
  type SheetAction,
  type SheetFieldKey,
  sectionFilled,
  sectionSummary,
  selectedChips,
  selectedValues,
  sheetAudienceReason,
  sheetGaps,
  sheetReducer,
  sheetSightingKey,
  sheetThinIce,
  sightingsSaidToBe,
  startForEnd,
  toReportInput,
} from './reportSheet';
import { MAX_WHERE_WORDS_CHARS } from './textCaps';
import { formatThickness } from './thicknessShown';
import { thinIceOf } from './thinIce';
import { inchesToCm, type Units } from './units';
import type { Where } from './where';
import type { PlacesTooLong } from './wherePick';

const OPENED = Date.UTC(2026, 0, 10, 21, 12);
const TZ = 'America/New_York';

function run(actions: SheetAction[], start = emptySheet(OPENED, 'wb1')): ReportSheetState {
  return actions.reduce(sheetReducer, start);
}

const evidence = { start: 0, end: 5, text: 'black' };

describe('ownConditions', () => {
  const given = (conditions: unknown) =>
    ownConditions(run([{ type: 'setScalar', key: 'conditions', value: conditions }]));

  it('is what the author gave, and never a looked-up block or a blank one', () => {
    expect(ownConditions(run([]))).toBeUndefined();
    expect(given({ airTempC: -5, source: 'openmeteo' })).toBeUndefined();
    expect(given({ source: 'user' })).toBeUndefined();
    expect(given({ airTempC: -5, source: 'user' })).toEqual({ airTempC: -5, source: 'user' });
    expect(given({ sky: 'clear' })).toEqual({ sky: 'clear' });
  });
});

describe('emptySheet', () => {
  it('has every field, none of them answered, and no section collapsed', () => {
    const s = emptySheet(OPENED, 'wb1');
    expect(Object.keys(s.fields).sort()).toEqual(Object.keys(FIELD_SECTION).sort());
    expect(Object.values(s.fields).flatMap((f) => f.chips as unknown[])).toEqual([]);
    expect(toReportInput(s)).not.toHaveProperty('observedFrom');
    expect(Object.values(s.collapsed).every((c) => c === false)).toBe(true);
    expect(sectionFilled(s, 'observedFrom')).toBe(false);
    expect(emptySheet(OPENED).waterBodyId).toBeUndefined();
  });
});

describe('reviveSheetState (a sheet an earlier build stored)', () => {
  /** The fields a pre-D210 build wrote: the single-select `sighting`, and no `sightings`. */
  function storedBeforeD210(sighting?: 'open' | 'frozen'): ReportSheetState {
    const s = emptySheet(OPENED, 'wb1');
    const { sightings: _absent, ...fields } = s.fields;
    return {
      ...s,
      fields: {
        ...fields,
        sighting: {
          chips: sighting ? [{ key: sighting, value: sighting, tier: 'solid' as const }] : [],
          multi: false,
          touched: sighting !== undefined,
        },
      } as unknown as ReportSheetState['fields'],
    };
  }

  it('lifts the single sighting into the located list, so the draft still serializes it (D210)', () => {
    const revived = reviveSheetState(storedBeforeD210('open'));
    expect(Object.keys(revived.fields).sort()).toEqual(Object.keys(FIELD_SECTION).sort());
    expect(revived.fields.sightings.multi).toBe(true);
    expect(selectedValues(revived, 'sightings')).toEqual([{ type: 'open' }]);
    expect(toReportInput(revived).sightings).toEqual([{ type: 'open' }]);
  });

  it('fills a field the stored state lacks with an empty one, rather than throwing on read', () => {
    const revived = reviveSheetState(storedBeforeD210());
    expect(selectedValues(revived, 'sightings')).toEqual([]);
    expect(() => toReportInput(revived)).not.toThrow();
    expect(sectionSummary(revived, 'observedFrom', TZ)).toBe('');
  });

  it('keeps a list the state already has, and hands a current state back untouched', () => {
    const current = run([
      { type: 'select', field: 'sightings', key: 'skim', value: { type: 'skim' } },
    ]);
    expect(reviveSheetState(current)).toBe(current);
    const both = {
      ...current,
      fields: {
        ...current.fields,
        sighting: (storedBeforeD210('open').fields as unknown as Record<string, unknown>).sighting,
      },
    } as unknown as ReportSheetState;
    const revived = reviveSheetState(both);
    expect(selectedValues(revived, 'sightings')).toEqual([{ type: 'skim' }]);
    expect('sighting' in revived.fields).toBe(false);
  });

  /** A sheet from a build that filled *On ice* in at open, untouched. */
  function filledIn(actions: SheetAction[] = [], state = run([])): ReportSheetState {
    const onIce = { key: 'on_ice', value: 'on_ice' as const, tier: 'solid' as const };
    return actions.reduce(sheetReducer, {
      ...state,
      fields: {
        ...state.fields,
        observedFrom: { ...state.fields.observedFrom, chips: [{ ...onIce, defaulted: true }] },
      },
    });
  }

  it('takes off the “On ice” an earlier build filled in for them, and posts it unanswered', () => {
    const revived = reviveSheetState(filledIn());
    expect(revived.fields.observedFrom).toEqual({ chips: [], multi: false, touched: false });
    expect(toReportInput(revived)).not.toHaveProperty('observedFrom');
    // The oldest drafts too, whose other fields it brings up to date on the way.
    const older = reviveSheetState(filledIn([], storedBeforeD210()));
    expect(selectedValues(older, 'observedFrom')).toEqual([]);
  });

  it('keeps it once they said what they saw but didn’t skate: only someone on the ice was asked', () => {
    const where = { sector: 'S' as const };
    const revived = reviveSheetState(
      filledIn([
        { type: 'select', field: 'sightings', key: 'open', value: { type: 'open', where } },
      ]),
    );
    expect(revived.fields.observedFrom).toEqual({
      chips: [{ key: 'on_ice', value: 'on_ice', tier: 'solid' }],
      multi: false,
      touched: true,
    });
    expect(toReportInput(revived)).toMatchObject({
      observedFrom: 'on_ice',
      sightings: [{ type: 'open', where }],
    });
  });

  it('leaves an answer they gave alone', () => {
    const said = filledIn([
      { type: 'select', field: 'observedFrom', key: 'on_ice', value: 'on_ice' },
    ]);
    expect(reviveSheetState(said)).toBe(said);
  });
});

describe('select / deselect', () => {
  it('a tapped value is solid; a single-select field keeps one', () => {
    const s = run([
      { type: 'select', field: 'quality', key: 'good', value: 'good' },
      { type: 'select', field: 'quality', key: 'great', value: 'great' },
    ]);
    expect(selectedValues(s, 'quality')).toEqual(['great']);
    expect(s.fields.quality.chips.map((c) => c.key)).toEqual(['great']); // the solid loser is gone
    expect(s.fields.quality.touched).toBe(true);
  });

  it('a multi field keeps every tap, and a deselected solid chip is gone', () => {
    const s = run([
      { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
      { type: 'select', field: 'iceTypes', key: 'shell_ice', value: { type: 'shell_ice' } },
      { type: 'deselect', field: 'iceTypes', key: 'black_ice' },
    ]);
    expect(selectedValues(s, 'iceTypes')).toEqual([{ type: 'shell_ice' }]);
  });

  it('a tap with a value on an existing key replaces the value (a retyped reading)', () => {
    const s = run([
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 10 },
      },
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 12 },
      },
      { type: 'select', field: 'thickness', key: 'reading:1' },
    ]);
    expect(selectedValues(s, 'thickness')).toEqual([{ method: 'measured', valueCm: 12 }]);
  });

  it('a ghost becomes solid on tap; selecting an unknown key with no value is a no-op', () => {
    const s = run([
      {
        type: 'suggest',
        field: 'surfaceTags',
        source: 'peer',
        values: [{ key: 'glass', value: { type: 'glass' } }],
      },
    ]);
    expect(selectedValues(s, 'surfaceTags')).toEqual([]);
    const tapped = sheetReducer(s, { type: 'select', field: 'surfaceTags', key: 'glass' });
    expect(selectedValues(tapped, 'surfaceTags')).toEqual([{ type: 'glass' }]);
    expect(sheetReducer(s, { type: 'select', field: 'surfaceTags', key: 'rough' })).toBe(s);
  });

  it('deselecting an extracted chip demotes it to a ghost that a later extraction cannot re-promote', () => {
    const extraction: SheetAction = {
      type: 'applyExtraction',
      seq: 1,
      floors: { iceTypes: 0.8 },
      fields: {
        iceTypes: [{ key: 'black_ice', value: { type: 'black_ice' }, confidence: 0.95, evidence }],
      },
    };
    const s = run([extraction, { type: 'deselect', field: 'iceTypes', key: 'black_ice' }]);
    expect(s.fields.iceTypes.chips[0]?.tier).toBe('ghost');
    expect(selectedValues(s, 'iceTypes')).toEqual([]);
    const again = sheetReducer(s, { ...extraction, seq: 2 });
    expect(again.fields.iceTypes.chips[0]?.tier).toBe('ghost');
  });

  it('a defaulted select is the sheet’s, not the author’s: solid, untouched, and an extraction may step it down', () => {
    const pinned = { ms: OPENED, precision: 'minute' as const };
    const s = run([
      { type: 'select', field: 'endTime', key: 'pinned', value: pinned, defaulted: true },
    ]);
    expect(selectedValues(s, 'endTime')).toEqual([pinned]);
    expect(s.fields.endTime.chips[0]?.defaulted).toBe(true);
    expect(s.fields.endTime.touched).toBe(false);
    // The author's own tap on the same key clears the mark and touches the field.
    const tapped = sheetReducer(s, { type: 'select', field: 'endTime', key: 'pinned' });
    expect(tapped.fields.endTime.chips[0]?.defaulted).toBeUndefined();
    expect(tapped.fields.endTime.touched).toBe(true);
    // Untouched, the default yields to a confident extraction the way the vantage default does.
    const read = sheetReducer(s, {
      type: 'applyExtraction',
      seq: 1,
      floors: { endTime: 0.5 },
      fields: {
        endTime: [
          {
            key: 'read',
            value: { ms: OPENED - 3_600_000, precision: 'half_hour' },
            confidence: 0.9,
            evidence,
          },
        ],
      },
    });
    expect(selectedValues(read, 'endTime')).toEqual([
      { ms: OPENED - 3_600_000, precision: 'half_hour' },
    ]);
    expect(read.fields.endTime.chips.find((c) => c.key === 'pinned')?.tier).toBe('ghost');
  });

  it('setWhere attaches, replaces and clears a where on a located chip', () => {
    const s = run([
      { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
      { type: 'setWhere', field: 'iceTypes', key: 'black_ice', where: { sector: 'N' } },
    ]);
    expect(selectedValues(s, 'iceTypes')).toEqual([{ type: 'black_ice', where: { sector: 'N' } }]);
    const cleared = sheetReducer(s, { type: 'setWhere', field: 'iceTypes', key: 'black_ice' });
    expect(selectedValues(cleared, 'iceTypes')).toEqual([{ type: 'black_ice' }]);
  });
});

describe('suggestions (D188)', () => {
  it('arrive as ghosts, never selected, and never duplicate a known key', () => {
    const s = run([
      { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
      {
        type: 'suggest',
        field: 'iceTypes',
        source: 'peer',
        values: [
          { key: 'black_ice', value: { type: 'black_ice' } },
          { key: 'shell_ice', value: { type: 'shell_ice' } },
        ],
      },
    ]);
    expect(s.fields.iceTypes.chips.map((c) => [c.key, c.tier, c.source])).toEqual([
      ['black_ice', 'solid', undefined],
      ['shell_ice', 'ghost', 'peer'],
    ]);
    expect(toReportInput(s).iceTypes).toEqual([{ type: 'black_ice' }]);
  });
});

describe('applyExtraction (D188, D196)', () => {
  const floors = { iceTypes: 0.8, quality: 0.9, suitability: 0.9 };

  it('at or above the floor is extracted and pre-selected; below is a ghost', () => {
    const s = run([
      {
        type: 'applyExtraction',
        seq: 1,
        floors,
        fields: {
          iceTypes: [
            { key: 'black_ice', value: { type: 'black_ice' }, confidence: 0.95, evidence },
            { key: 'shell_ice', value: { type: 'shell_ice' }, confidence: 0.5, evidence },
          ],
        },
      },
    ]);
    expect(s.fields.iceTypes.chips.map((c) => [c.key, c.tier])).toEqual([
      ['black_ice', 'extracted'],
      ['shell_ice', 'ghost'],
    ]);
    expect(selectedValues(s, 'iceTypes')).toEqual([{ type: 'black_ice' }]);
    expect(hasExtracted(s)).toBe(true);
  });

  it('with no floor configured everything is a ghost', () => {
    const s = run([
      {
        type: 'applyExtraction',
        seq: 1,
        floors: {},
        fields: { quality: [{ key: 'great', value: 'great', confidence: 1, evidence }] },
      },
    ]);
    expect(DEFAULT_PRECISION_FLOOR).toBeGreaterThan(1);
    expect(s.fields.quality.chips[0]?.tier).toBe('ghost');
  });

  it('never overwrites a touched field or a solid chip; new values land as ghosts there', () => {
    const s = run([
      { type: 'select', field: 'quality', key: 'good', value: 'good' },
      {
        type: 'applyExtraction',
        seq: 1,
        floors,
        fields: { quality: [{ key: 'great', value: 'great', confidence: 0.99, evidence }] },
      },
    ]);
    expect(selectedValues(s, 'quality')).toEqual(['good']);
    expect(s.fields.quality.chips.find((c) => c.key === 'great')?.tier).toBe('ghost');
  });

  it('an extraction that read "from the shore" answers how it was seen', () => {
    const s = run([
      {
        type: 'applyExtraction',
        seq: 1,
        floors: { observedFrom: 0.8 },
        fields: { observedFrom: [{ key: 'shore', value: 'shore', confidence: 0.9, evidence }] },
      },
    ]);
    expect(selectedValues(s, 'observedFrom')).toEqual(['shore']);
    expect(s.fields.observedFrom.chips.map((c) => [c.key, c.tier])).toEqual([
      ['shore', 'extracted'],
    ]);
    // The section is filled by the extraction, untouched though it is.
    expect(sectionFilled(s, 'observedFrom')).toBe(true);
    expect(sectionSummary(s, 'observedFrom', TZ)).toBe('From shore');
    expect(sectionFilled(emptySheet(OPENED, 'wb1'), 'observedFrom')).toBe(false);
  });

  it('a single-select field keeps the most confident extraction; ties go to the earlier one', () => {
    const s = run([
      {
        type: 'applyExtraction',
        seq: 1,
        floors,
        fields: {
          suitability: [
            { key: 'experienced_only', value: 'experienced_only', confidence: 0.92, evidence },
            { key: 'dont_go', value: 'dont_go', confidence: 0.97, evidence },
          ],
        },
      },
    ]);
    expect(selectedValues(s, 'suitability')).toEqual(['dont_go']);
  });

  it('a late result never overrides a newer one', () => {
    const newer: SheetAction = {
      type: 'applyExtraction',
      seq: 2,
      floors,
      fields: {
        iceTypes: [{ key: 'black_ice', value: { type: 'black_ice' }, confidence: 0.9, evidence }],
      },
    };
    const late: SheetAction = {
      type: 'applyExtraction',
      seq: 1,
      floors,
      fields: {
        iceTypes: [{ key: 'shell_ice', value: { type: 'shell_ice' }, confidence: 0.9, evidence }],
      },
    };
    const s = run([newer, late]);
    expect(s.fields.iceTypes.chips.map((c) => c.key)).toEqual(['black_ice']);
    expect(s.extractionSeq).toBe(2);
  });

  it('refreshes the evidence and tier of an untouched extracted chip on a newer pass', () => {
    const first: SheetAction = {
      type: 'applyExtraction',
      seq: 1,
      floors,
      fields: {
        iceTypes: [{ key: 'black_ice', value: { type: 'black_ice' }, confidence: 0.9, evidence }],
      },
    };
    const second: SheetAction = {
      type: 'applyExtraction',
      seq: 2,
      floors,
      fields: {
        iceTypes: [
          {
            key: 'black_ice',
            value: { type: 'black_ice', where: { sector: 'N' } },
            confidence: 0.5,
            evidence: { start: 10, end: 30, text: 'black ice at the north end' },
          },
        ],
      },
    };
    const s = run([first, second]);
    const chip = s.fields.iceTypes.chips[0];
    expect(chip?.tier).toBe('ghost'); // dropped below the floor on the fuller read
    expect(chip?.value).toEqual({ type: 'black_ice', where: { sector: 'N' } });
    expect(chip?.evidence?.text).toBe('black ice at the north end');
  });

  it('never selects a ghost and never serializes one (property)', () => {
    const fieldKeys = Object.keys(FIELD_SECTION) as SheetFieldKey[];
    const scalarFields: SheetFieldKey[] = ['quality', 'suitability', 'snowCoverage'];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            field: fc.constantFrom(...scalarFields),
            key: fc.constantFrom('a', 'b', 'c'),
            confidence: fc.double({ min: 0, max: 1, noNaN: true }),
            touch: fc.boolean(),
          }),
          { maxLength: 12 },
        ),
        (steps) => {
          let s = emptySheet(OPENED, 'wb1');
          let seq = 0;
          for (const step of steps) {
            if (step.touch) {
              s = sheetReducer(s, {
                type: 'select',
                field: step.field,
                key: step.key,
                value: step.key,
              });
            } else {
              s = sheetReducer(s, {
                type: 'applyExtraction',
                seq: ++seq,
                floors: { [step.field]: 0.7 },
                fields: {
                  [step.field]: [
                    { key: step.key, value: step.key, confidence: step.confidence, evidence },
                  ],
                },
              } as SheetAction);
            }
          }
          for (const key of fieldKeys) {
            const chips = s.fields[key].chips;
            // A single-select field never has two selections.
            if (!s.fields[key].multi) expect(selectedChips(s, key).length).toBeLessThanOrEqual(1);
            // A touched field's selection is solid or absent — never an extraction's.
            if (s.fields[key].touched) {
              expect(selectedChips(s, key).every((c) => c.tier === 'solid')).toBe(true);
            }
            // Ghosts never serialize: the serialized value of the field is a selected one or absent.
            const input = toReportInput(s);
            const serializedValue =
              key === 'quality'
                ? input.skateQuality
                : key === 'suitability'
                  ? input.suitability
                  : key === 'snowCoverage'
                    ? input.snow?.coverage
                    : undefined;
            const ghosts = chips.filter((c) => c.tier === 'ghost').map((c) => c.value);
            if (serializedValue !== undefined) {
              expect(selectedValues(s, key)).toContain(serializedValue);
              if (!selectedValues(s, key).includes(serializedValue)) {
                expect(ghosts).not.toContain(serializedValue);
              }
            }
          }
        },
      ),
    );
  });
});

describe('toReportInput / sheetGaps (D189)', () => {
  it('serializes solid and extracted values, ghosts never, and reports the gaps', () => {
    let s = emptySheet(OPENED, 'wb1');
    expect(sheetGaps(s)).toEqual(['endTime', 'howWasIt', 'observation']);
    s = run(
      [
        {
          type: 'select',
          field: 'endTime',
          key: 'pinned',
          value: { ms: OPENED, precision: 'minute' },
        },
        { type: 'select', field: 'quality', key: 'great', value: 'great' },
        {
          type: 'applyExtraction',
          seq: 1,
          floors: { surfaceTags: 0.8, snowCoverage: 0.8 },
          fields: {
            surfaceTags: [{ key: 'glass', value: { type: 'glass' }, confidence: 0.9, evidence }],
            snowCoverage: [{ key: 'lanes', value: 'lanes', confidence: 0.3, evidence }],
          },
        },
        { type: 'setScalar', key: 'notes', value: '  north end was the best  ' },
        { type: 'setScalar', key: 'snowDepthCm', value: 2 },
      ],
      s,
    );
    expect(sheetGaps(s)).toEqual([]);
    expect(toReportInput(s)).toEqual({
      waterBodyId: 'wb1',
      skateEndTime: OPENED,
      skateEndPrecision: 'minute',
      iceTypes: [],
      surfaceTags: [{ type: 'glass' }],
      skateQuality: 'great',
      snow: { depthCm: 2 },
      notes: 'north end was the best',
    });
  });

  it('a hazard satisfies the observation term; prose alone never posts', () => {
    const base = run([
      { type: 'select', field: 'endTime', key: 'p', value: { ms: OPENED, precision: 'minute' } },
      { type: 'select', field: 'suitability', key: 'dont_go', value: 'dont_go' },
      { type: 'setScalar', key: 'notes', value: 'open lead across the whole north end, do not go' },
    ]);
    expect(sheetGaps(base)).toEqual(['observation']);
    const withHazard = sheetReducer(base, { type: 'setScalar', key: 'hazardIds', value: ['h1'] });
    expect(sheetGaps(withHazard)).toEqual([]);
    // A typed range is something seen. A lot is where they parked, which says nothing of the ice.
    const withRange = run(
      [
        {
          type: 'select',
          field: 'thickness',
          key: 'r1',
          value: { method: 'measured', minCm: 7.62, maxCm: 10.16 },
        },
      ],
      base,
    );
    expect(sheetGaps(withRange)).toEqual([]);
    const withLot = sheetReducer(base, { type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' });
    expect(sheetGaps(withLot)).toEqual(['observation']);
  });

  it('thickness readings and the scope serialize together', () => {
    const s = run([
      { type: 'select', field: 'thickness', key: 'r1', value: { method: 'poke', pokeCount: 4 } },
      { type: 'setScalar', key: 'thicknessScope', value: 'everywhere_tested' },
    ]);
    expect(toReportInput(s).iceThickness).toEqual({
      readings: [{ method: 'poke', pokeCount: 4 }],
      scope: 'everywhere_tested',
    });
  });
});

describe('the thin ice questions and the warning (D502)', () => {
  /** The sheet's answer, which the questions follow, and the posted report's, which the warning does. */
  const both = (value: ThicknessReadingInput) => {
    const sheet = run([
      {
        type: 'select',
        field: 'endTime',
        key: 'pinned',
        value: { ms: OPENED, precision: 'minute' },
      },
      { type: 'select', field: 'quality', key: 'great', value: 'great' },
      { type: 'select', field: 'thickness', key: 'reading:1', value },
    ]);
    const posted = validateReportInput(toReportInput(sheet), { now: OPENED });
    if (!posted.ok) throw new Error(JSON.stringify(posted.errors));
    return [
      sheetThinIce(sheet) !== null,
      thinIceOf(posted.normalized.iceThickness) !== null,
    ] as const;
  };

  it('are one rule, to the last hundredth either side of the line, whichever unit was typed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -60, max: 60 }),
        fc.constantFrom<Units>('us', 'metric'),
        fc.constantFrom('value', 'floor', 'band'),
        (off, unit, shape) => {
          const typed = ((unit === 'us' ? 200 : 508) + off) / 100;
          const cm = unit === 'us' ? inchesToCm(typed) : typed;
          const [asks, warns] = both({
            method: 'measured',
            ...(shape === 'value' ? { valueCm: cm } : { minCm: cm }),
            ...(shape === 'band' ? { maxCm: cm + 3 } : {}),
          });
          expect(asks).toBe(warns);
          // 5.09 cm is 2″ once the conversion's drift is off it.
          expect(warns).toBe(off <= (unit === 'us' ? 0 : 1));
        },
      ),
    );
  });

  it('are one rule for a pole test and for a spot that didn’t hold', () => {
    fc.assert(
      fc.property(
        fc.record(
          { pokeCount: fc.nat(6), supportable: fc.boolean() },
          { requiredKeys: ['pokeCount'] },
        ),
        (more) => {
          const [asks, warns] = both({ method: 'poke', ...more });
          expect(asks).toBe(warns);
          expect(warns).toBe(more.pokeCount <= 2 || more.supportable === false);
        },
      ),
    );
  });
});

describe('confirmList (D188)', () => {
  it('lists every extracted chip, safety-flavored first', () => {
    const s = run([
      {
        type: 'applyExtraction',
        seq: 1,
        floors: { iceTypes: 0.5, suitability: 0.5, thickness: 0.5 },
        fields: {
          iceTypes: [{ key: 'black_ice', value: { type: 'black_ice' }, confidence: 0.9, evidence }],
          suitability: [{ key: 'dont_go', value: 'dont_go', confidence: 0.9, evidence }],
          thickness: [
            { key: 'r1', value: { method: 'estimated', minCm: 5 }, confidence: 0.9, evidence },
          ],
        },
      },
    ]);
    expect(confirmList(s).map((i) => [i.field, i.safety])).toEqual([
      ['suitability', true],
      ['thickness', true],
      ['iceTypes', false],
    ]);
    expect(hasExtracted(emptySheet(OPENED))).toBe(false);
  });
});

describe('sections', () => {
  it('order is fixed, with how it was seen first', () => {
    expect(SHEET_SECTIONS).toEqual([
      'observedFrom',
      'howWasIt',
      'endTime',
      'thickness',
      'hazards',
      'iceAndSurface',
      'snow',
      'access',
      'photos',
      'writing',
    ]);
  });

  it('collapse is explicit state', () => {
    const s = run([{ type: 'setCollapsed', section: 'snow', collapsed: true }]);
    expect(s.collapsed.snow).toBe(true);
    expect(s.collapsed.howWasIt).toBe(false);
  });

  it('summaries repeat the author’s chips and nothing more', () => {
    const s = run([
      { type: 'select', field: 'quality', key: 'great', value: 'great' },
      {
        type: 'select',
        field: 'suitability',
        key: 'not_for_beginners',
        value: 'not_for_beginners',
      },
      { type: 'select', field: 'observedFrom', key: 'on_ice', value: 'on_ice' },
      { type: 'select', field: 'sightings', key: 'open', value: { type: 'open' } },
      { type: 'select', field: 'endTime', key: 'p', value: { ms: OPENED, precision: 'half_hour' } },
      {
        type: 'select',
        field: 'iceTypes',
        key: 'black_ice',
        value: { type: 'black_ice', where: { sector: 'N', extent: 'patches' } },
      },
      {
        type: 'select',
        field: 'surfaceTags',
        key: 'glass',
        value: { type: 'glass', where: { sector: 'middle' } },
      },
      { type: 'select', field: 'snowCoverage', key: 'lanes', value: 'lanes' },
      { type: 'select', field: 'snowImpediment', key: 'didnt_matter', value: 'didnt_matter' },
      { type: 'select', field: 'snowDrifts', key: 'avoidable', value: 'avoidable' },
      { type: 'setScalar', key: 'plowedPath', value: true },
      {
        type: 'select',
        field: 'thickness',
        key: 'r1',
        value: { method: 'measured', minCm: 7.62, maxCm: 10.16, where: { sector: 'S' } },
      },
      { type: 'setScalar', key: 'hazardIds', value: ['h1'] },
      { type: 'answerPassed', hazardId: 'h2', verdict: 'still_there' },
      { type: 'answerPassed', hazardId: 'h3', verdict: 'didnt_look' },
      { type: 'setScalar', key: 'putInId', value: 'pi1' },
      { type: 'select', field: 'accessConditions', key: 'plank_needed', value: 'plank_needed' },
      { type: 'setScalar', key: 'photoIds', value: ['a'] },
      {
        type: 'setScalar',
        key: 'notes',
        value: 'one two three four five six seven eight nine ten',
      },
    ]);
    expect(sectionSummary(s, 'howWasIt', TZ)).toBe('Great · Not for beginners');
    // A sighting says what the card and the detail say (`describeSighting`), not the raw key.
    expect(sectionSummary(s, 'observedFrom', TZ)).toBe('On the ice · Open water');
    expect(sectionSummary(s, 'endTime', TZ)).toBe('about 4:12 PM');
    expect(sectionSummary(s, 'iceAndSurface', TZ)).toBe(
      'Black ice, in patches, north end · Glass, middle',
    );
    expect(sectionSummary(s, 'snow', TZ)).toBe(
      "Lanes through it · didn't matter · drifts avoidable · plowed path",
    );
    // The depth too, about as they said it, in their own units.
    const deep = (value: number) =>
      run([
        { type: 'select', field: 'snowCoverage', key: 'patches', value: 'patches' },
        { type: 'setScalar', key: 'snowDepthCm', value },
      ]);
    expect(sectionSummary(deep(10.2), 'snow', TZ)).toBe('Patches · ~4″');
    expect(sectionSummary(deep(10.2), 'snow', TZ, 'metric')).toBe('Patches · ~10 cm');
    expect(sectionSummary(deep(0.5), 'snow', TZ)).toBe('Patches · a dusting');
    expect(sectionSummary(s, 'thickness', TZ)).toBe('3–4″ (measured), south end');
    expect(sectionSummary(s, 'hazards', TZ)).toBe('1 marked · 1 answered');
    expect(sectionSummary(s, 'access', TZ)).toBe('Put-in chosen · Plank needed');
    const said = (value: string) =>
      sectionSummary(
        sheetReducer(s, { type: 'setScalar', key: 'accessNote', value }),
        'access',
        TZ,
      );
    expect(said('Park on the left.')).toBe('Put-in chosen · Plank needed · Note written');
    expect(said(' ')).toBe('Put-in chosen · Plank needed');
    // A spot they placed themselves: the line goes up with the report, and what they tapped can't.
    const elsewhere = run([
      { type: 'setScalar', key: 'point', value: { lat: 44, lng: -72 } },
      { type: 'setScalar', key: 'accessNote', value: 'Park on the left.' },
      { type: 'select', field: 'accessConditions', key: 'plank_needed', value: 'plank_needed' },
    ]);
    expect(sectionSummary(elsewhere, 'access', TZ)).toBe('Put-in placed · Note written');
    // Nowhere at all: a line left from a launch isn't sent, so isn't said.
    const nowhere = run([{ type: 'setScalar', key: 'accessNote', value: 'Park on the left.' }]);
    expect(sectionSummary(nowhere, 'access', TZ)).toBe('');
    expect(sectionSummary(s, 'photos', TZ)).toBe('1 photo');
    expect(sectionSummary(s, 'writing', TZ)).toBe('one two three four five six seven eight');
    for (const section of SHEET_SECTIONS) expect(sectionFilled(s, section)).toBe(true);
    expect(sectionSummary(emptySheet(OPENED), 'snow', TZ)).toBe('');
  });

  it('a minute-precision end time reads plainly; every unfilled section is empty', () => {
    const s = run([
      { type: 'select', field: 'endTime', key: 'p', value: { ms: OPENED, precision: 'minute' } },
    ]);
    expect(sectionSummary(s, 'endTime', TZ)).toBe('4:12 PM');
    for (const section of SHEET_SECTIONS) {
      if (section !== 'endTime') expect(sectionFilled(s, section)).toBe(false);
    }
  });

  it('says which day an accident’s time makes the report, until an end time is given (D503)', () => {
    const s = emptySheet(OPENED);
    expect(sectionSummary(s, 'endTime', TZ)).toBe('');
    const at = Date.UTC(2027, 0, 9, 17, 4);
    const told = { ...s, scalars: { ...s.scalars, accident: { who: ['me' as const], at } } };
    expect(sectionSummary(told, 'endTime', TZ)).toBe('Sat, Jan 9');
  });
});

// ── A10-3: verdicts, the quick thickness row, seeding from a stored report ─────────────────────

import { isValidThicknessReading, validateReportInput } from './report';
import {
  confirmableVerdict,
  hasUnreadThickness,
  PASSED_VERDICTS,
  sheetFromReport,
  THICKNESS_BAND_LABELS,
  THICKNESS_BANDS,
  type TypedThickness,
  thicknessBandKey,
  thicknessBandOf,
  thicknessBandOfKey,
  thicknessBandReading,
} from './reportSheet';
import { ICE_TYPES, SKATE_QUALITIES, SURFACE_TAGS } from './types';

describe('passed-hazard verdicts (D52 + didn’t look)', () => {
  it('are the three confirmation verdicts plus didnt_look, and only didnt_look files nothing', () => {
    expect(PASSED_VERDICTS).toEqual([
      'still_there',
      'healing_unsafe',
      'fully_healed',
      'didnt_look',
    ]);
    expect(confirmableVerdict('didnt_look')).toBeNull();
    expect(confirmableVerdict('fully_healed')).toBe('fully_healed');
  });
});

describe('is that the one you mean? (`answerSame`)', () => {
  const at = (lng: number) => ({
    type: 'open' as const,
    where: { point: { coord: { lat: 44.7, lng }, radiusMeters: 75 } },
  });
  const cove = at(-72.05);
  const seen = (...sightings: ReturnType<typeof at>[]) =>
    sightings.reduce(
      (s, value, i) =>
        sheetReducer(s, { type: 'select', field: 'sightings', key: `open#${i}`, value }),
      emptySheet(OPENED, 'wb-1'),
    );
  const key = sheetSightingKey(cove) as string;
  const same = (s: ReturnType<typeof seen>, hazardId: string | null) =>
    sheetReducer(s, { type: 'answerSame', sighting: key, hazardId });

  it('says nothing about anyone’s hazard until it’s answered, nor when it’s a different one', () => {
    for (const s of [seen(cove), same(seen(cove), null), same(same(seen(cove), 'h1'), null)]) {
      expect(hazardAnswers(s)).toEqual({});
      expect(toReportInput(s)).not.toHaveProperty('sameAs');
    }
  });

  it('*that one* is their still there about it, sent with which sighting it was, and counted', () => {
    const s = same(seen(cove, at(-72.06)), 'h1');
    expect(hazardAnswers(s)).toEqual({ h1: 'still_there' });
    expect(toReportInput(s).sameAs).toEqual([{ sighting: key, hazardId: 'h1' }]);
    expect(sectionFilled(s, 'hazards')).toBe(true);
    // The one sighting it rests on, and nothing for a hazard no sighting was said to be.
    expect(sightingsSaidToBe(s, 'h1')).toEqual([cove]);
    expect(sightingsSaidToBe(s, 'h2')).toEqual([]);
  });

  it('taken back, it’s as if it had never been answered', () => {
    const back = (s: ReturnType<typeof seen>) =>
      sheetReducer(s, { type: 'unanswerSame', sighting: key });
    const s = seen(cove);
    expect(back(s)).toBe(s);
    for (const said of ['h1', null]) {
      const none = back(same(s, said));
      expect(none.scalars.sameAs).toEqual({});
      expect(hazardAnswers(none)).toEqual({});
      expect(toReportInput(none)).toEqual(toReportInput(s));
    }
    // What they've said of the hazard by its own name isn't this question's to take back.
    const both = sheetReducer(same(s, 'h1'), {
      type: 'answerPassed',
      hazardId: 'h1',
      verdict: 'healing_unsafe',
    });
    expect(hazardAnswers(back(both))).toEqual({ h1: 'healing_unsafe' });
  });

  it('goes with its sighting: taken off, or moved, it answers nothing', () => {
    const s = same(seen(cove), 'h1');
    const off = sheetReducer(s, { type: 'deselect', field: 'sightings', key: 'open#0' });
    const moved = sheetReducer(s, {
      type: 'select',
      field: 'sightings',
      key: 'open#0',
      value: at(-72.2),
    });
    for (const none of [off, moved]) {
      expect(hazardAnswers(none)).toEqual({});
      expect(toReportInput(none)).not.toHaveProperty('sameAs');
    }
  });

  it('what they last said of a hazard stands, wherever they said it, so the two never disagree', () => {
    const say = (s: ReturnType<typeof seen>, verdict: PassedVerdict, hazardId = 'h1') =>
      sheetReducer(s, { type: 'answerPassed', hazardId, verdict });
    const healing = say(same(seen(cove), 'h1'), 'healing_unsafe');
    expect(hazardAnswers(healing)).toEqual({ h1: 'healing_unsafe' });
    expect(toReportInput(healing).sameAs).toHaveLength(1);
    // Healing is still there to be seen, so *that one* leaves it said.
    expect(hazardAnswers(same(healing, 'h1'))).toEqual({ h1: 'healing_unsafe' });
    for (const verdict of ['fully_healed', 'didnt_look'] as const) {
      // Gone, they said, or never looked: what they saw isn't it, and needs a warning of its own.
      const after = say(same(seen(cove), 'h1'), verdict);
      expect(after.scalars.sameAs).toEqual({});
      expect(toReportInput(after)).not.toHaveProperty('sameAs');
      // And said the other way round, it was there after all.
      const other = say(say(seen(cove), verdict), 'fully_healed', 'h2');
      expect(hazardAnswers(same(other, 'h1'))).toEqual({ h1: 'still_there', h2: 'fully_healed' });
      expect(hazardAnswers(same(other, null))).toEqual({ h1: verdict, h2: 'fully_healed' });
    }
  });

  it('an answer taken back says nothing of it, wherever on the sheet it was given', () => {
    const back = (s: ReturnType<typeof seen>, hazardId = 'h1') =>
      sheetReducer(s, { type: 'unanswerPassed', hazardId });
    const said = sheetReducer(same(seen(cove), 'h1'), {
      type: 'answerPassed',
      hazardId: 'h2',
      verdict: 'fully_healed',
    });
    expect(hazardAnswers(back(said))).toEqual({ h2: 'fully_healed' });
    expect(toReportInput(back(said))).not.toHaveProperty('sameAs');
    expect(hazardAnswers(back(said, 'h2'))).toEqual({ h1: 'still_there' });
    // One answered in both places is gone from both, and there's nothing in taking back what wasn't said.
    const twice = sheetReducer(said, {
      type: 'answerPassed',
      hazardId: 'h1',
      verdict: 'healing_unsafe',
    });
    expect(hazardAnswers(back(twice))).toEqual({ h2: 'fully_healed' });
    expect(back(seen(cove)).scalars).toEqual(seen(cove).scalars);
  });

  it('however they’re answered, a sighting is only sent as a hazard the report says is there', () => {
    const verdict = fc.constantFrom<PassedVerdict>(
      'still_there',
      'healing_unsafe',
      'fully_healed',
      'didnt_look',
    );
    const step = fc.oneof(
      fc.record({
        type: fc.constant('answerPassed' as const),
        hazardId: fc.constantFrom('h1', 'h2'),
        verdict,
      }),
      fc.record({
        type: fc.constant('answerSame' as const),
        sighting: fc.constant(key),
        hazardId: fc.constantFrom('h1', 'h2', null),
      }),
      fc.record({ type: fc.constant('unanswerSame' as const), sighting: fc.constant(key) }),
      fc.record({
        type: fc.constant('unanswerPassed' as const),
        hazardId: fc.constantFrom('h1', 'h2'),
      }),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        const s = steps.reduce(sheetReducer, seen(cove));
        const answers = hazardAnswers(s);
        for (const { hazardId } of toReportInput(s).sameAs ?? [])
          expect(['still_there', 'healing_unsafe']).toContain(answers[hazardId]);
      }),
    );
  });

  it('naming the spot is the same sighting; another lake has none of these hazards', () => {
    const named = {
      ...cove,
      where: { point: { ...cove.where.point, name: 'Mill Cove' } },
    };
    expect(sheetSightingKey(named)).toBe(key);
    const s = sheetReducer(same(seen(cove), 'h1'), { type: 'setBody', waterBodyId: 'wb-2' });
    expect(s.scalars).not.toHaveProperty('sameAs');
  });
});

describe('setBody', () => {
  it('drops the previous lake’s peer ghosts and nothing else', () => {
    const s = [
      {
        type: 'suggest' as const,
        field: 'iceTypes' as const,
        source: 'peer' as const,
        values: [{ key: 'glass', value: { type: 'glass' } }],
      },
      {
        type: 'suggest' as const,
        field: 'surfaceTags' as const,
        source: 'track' as const,
        values: [{ key: 'snow_covered', value: { type: 'snow_covered' } }],
      },
      {
        type: 'select' as const,
        field: 'iceTypes' as const,
        key: 'black_ice',
        value: { type: 'black_ice' },
      },
      { type: 'setBody' as const, waterBodyId: 'wb-2' },
    ].reduce(sheetReducer, emptySheet(OPENED, 'wb-1'));
    expect(s.waterBodyId).toBe('wb-2');
    expect(s.fields.iceTypes.chips.map((c) => c.key)).toEqual(['black_ice']);
    expect(s.fields.surfaceTags.chips.map((c) => c.key)).toEqual(['snow_covered']);
    // The same lake again is a no-op, ghosts included.
    const same = [
      {
        type: 'suggest' as const,
        field: 'quality' as const,
        source: 'peer' as const,
        values: [{ key: 'good', value: 'good' }],
      },
    ].reduce(sheetReducer, s);
    expect(sheetReducer(same, { type: 'setBody', waterBodyId: 'wb-2' })).toBe(same);
  });
});

describe('the whole lake on the folded line (D695)', () => {
  const line = (from: 'shore' | 'on_ice') =>
    sectionSummary(
      run([
        { type: 'select', field: 'observedFrom', key: from, value: from },
        {
          type: 'select',
          field: 'sightings',
          key: 'open',
          value: { type: 'open', where: { extent: 'whole' } },
        },
      ]),
      'observedFrom',
      TZ,
    );

  it('comes first, where a phone has room for it, and isn’t said from the ice', () => {
    expect(line('shore')).toBe('Open water, the whole lake · From shore');
    expect(line('on_ice')).toBe('On the ice · Open water');
  });
});

describe('the whole lake, and then another lake (D695)', () => {
  const where = (where: Where) =>
    ({ type: 'setWhere', field: 'sightings', key: 'open', where }) as const;
  const whole = (waterBodyId?: string) =>
    [
      {
        type: 'select' as const,
        field: 'sightings' as const,
        key: 'open',
        value: { type: 'open' as const, where: { subAreaId: 'bay-of-1' } },
      },
      where({ extent: 'whole' }),
    ].reduce<ReportSheetState>(sheetReducer, emptySheet(OPENED, waterBodyId));
  const again = { type: 'setWhere', field: 'sightings', key: 'open' } as const;
  const said = (s: ReportSheetState) => selectedValues(s, 'sightings');

  it('pressed again there, doesn’t bring back a bay of the last one', () => {
    expect(said(sheetReducer(whole('wb-1'), again))).toEqual([
      { type: 'open', where: { subAreaId: 'bay-of-1' } },
    ]);
    const moved = sheetReducer(whole('wb-1'), { type: 'setBody', waterBodyId: 'wb-2' });
    expect(said(moved)).toEqual([{ type: 'open', where: { extent: 'whole' } }]);
    expect(said(sheetReducer(moved, again))).toEqual([{ type: 'open' }]);
  });
});

describe('the day, before the time (`endDayMs`)', () => {
  it('is no answer to when, and goes once there is one, or it is taken back', () => {
    const blank = emptySheet(0, 'wb1');
    const picked = sheetReducer(blank, { type: 'pickEndDay', ms: 5 });
    expect(picked.endDayMs).toBe(5);
    expect(sectionFilled(picked, 'endTime')).toBe(false);
    expect(picked.fields.endTime.touched).toBe(false);
    expect(toReportInput(picked)).toEqual(toReportInput(blank));
    expect(sheetReducer(picked, { type: 'pickEndDay' })).toEqual(blank);
    expect(sheetReducer(blank, { type: 'pickEndDay' })).toBe(blank);
    const value = { ms: 9, precision: 'minute' };
    const said = sheetReducer(picked, { type: 'select', field: 'endTime', key: 'chosen', value });
    expect(said.endDayMs).toBeUndefined();
    const other = { type: 'select', field: 'quality', key: 'good', value: 'good' } as const;
    expect(sheetReducer(picked, other).endDayMs).toBe(5);
  });
});

describe('how long they were out (`givenLength`)', () => {
  const TZ = 'America/New_York';
  const HOUR = 3_600_000;
  const end = Date.UTC(2027, 0, 16, 21);
  const ended = sheetReducer(emptySheet(0, 'wb1'), {
    type: 'select',
    field: 'endTime',
    key: 'chosen',
    value: { ms: end, precision: 'minute' },
  });
  const given = sheetReducer(ended, { type: 'giveLength', startMs: end - 2 * HOUR, ms: 2 * HOUR });

  it('is a start like any other to the report, and goes along with the end', () => {
    expect(toReportInput(given).skateStartTime).toBe(end - 2 * HOUR);
    expect(lengthGiven(given)).toBe(2 * HOUR);
    for (const to of [end - HOUR, end + HOUR, end - 30 * HOUR]) {
      const change = startForEnd(given, to, TZ);
      expect(change).toEqual({ type: 'giveLength', startMs: to - 2 * HOUR, ms: 2 * HOUR });
    }
    expect(startForEnd(given, end, TZ)).toBeNull();
    // The end taken off, the length is what the next one is counted back by.
    const off = sheetReducer(given, { type: 'deselect', field: 'endTime', key: 'chosen' });
    expect(startForEnd(off, end + HOUR, TZ)).toMatchObject({ startMs: end - HOUR });
  });

  it('is over once the start is given some other way, whoever wrote it', () => {
    const setScalar = { type: 'setScalar', key: 'skateStartTime' } as const;
    const start = end - HOUR;
    const dragged = sheetReducer(given, { ...setScalar, value: start });
    expect(lengthGiven(dragged)).toBeUndefined();
    expect(startForEnd(dragged, end - 10 * 60_000, TZ)).toBeNull();
    expect(startForEnd(dragged, end - 24 * HOUR, TZ)).toEqual({
      ...setScalar,
      value: start - 24 * HOUR,
    });
    const track = { ...given, scalars: { ...given.scalars, skateStartTime: start } };
    expect(lengthGiven(track)).toBeUndefined();
    // Dragged off and back onto the minute the length came to, it's a start they gave all the same.
    const back = sheetReducer(dragged, { ...setScalar, value: end - 2 * HOUR });
    expect(startForEnd(back, end + 10 * 60_000, TZ)).toBeNull();
    const none = sheetReducer(given, { ...setScalar, value: undefined });
    expect(startForEnd(none, end + HOUR, TZ)).toBeNull();
  });
});

describe('a thickness nobody could read (`typedThickness`)', () => {
  const typed: TypedThickness = {
    mode: 'single',
    method: 'measured',
    value: '3 or so',
    min: '',
    max: '',
    pokes: '',
  };
  it('is kept by its reading, let go of when put right, and never on the report', () => {
    const blank = emptySheet(0, 'wb1');
    const one = sheetReducer(blank, { type: 'typeThickness', key: 'reading:1', typed });
    const two = sheetReducer(one, { type: 'typeThickness', key: 'reading:2', typed });
    expect(hasUnreadThickness(blank)).toBe(false);
    expect(hasUnreadThickness(two)).toBe(true);
    expect(toReportInput(two)).toEqual(toReportInput(blank));
    expect(JSON.stringify(toReportInput(two))).not.toContain('or so');
    const left = sheetReducer(two, { type: 'typeThickness', key: 'reading:2' });
    expect(left).toEqual(one);
    expect(sheetReducer(left, { type: 'typeThickness', key: 'reading:1' })).toEqual(blank);
    expect(sheetReducer(blank, { type: 'typeThickness', key: 'reading:1' })).toBe(blank);
  });

  it('holds *Post* only while it can’t be read, not while a number waits out of sight', () => {
    const waiting: TypedThickness = { ...typed, mode: 'range', value: '4' };
    const sheet = sheetReducer(emptySheet(0, 'wb1'), {
      type: 'typeThickness',
      key: 'reading:1',
      typed: waiting,
    });
    expect(hasUnreadThickness(sheet)).toBe(false);
    expect(toReportInput(sheet).iceThickness).toBeUndefined();
  });
});

describe('the quick thickness row (D195)', () => {
  it('a band is one estimated reading with the band’s edges; 6+ is a lower bound, under 2 an upper', () => {
    expect(thicknessBandReading('under_2')).toEqual({ method: 'estimated', minCm: 0, maxCm: 5.08 });
    expect(thicknessBandReading('6_plus')).toEqual({ method: 'estimated', minCm: 15.24 });
    expect(thicknessBandReading('3_4', { sector: 'N' })).toEqual({
      method: 'estimated',
      minCm: 7.62,
      maxCm: 10.16,
      where: { sector: 'N' },
    });
    for (const band of THICKNESS_BANDS) {
      expect(thicknessBandOf(thicknessBandReading(band))).toBe(band);
      expect(thicknessBandOfKey(thicknessBandKey(band))).toBe(band);
      // Every band is a reading the validator takes — a bare `maxCm` is not (`minCm: 0` spells it).
      expect(isValidThicknessReading(thicknessBandReading(band))).toBe(true);
    }
    expect(thicknessBandOfKey('reading:1')).toBeNull();
    expect(thicknessBandOfKey('band:nope')).toBeNull();
    // A precise reading is never mistaken for a band, even at a band's edges.
    expect(thicknessBandOf({ method: 'measured', minCm: 7.62, maxCm: 10.16 })).toBeNull();
    expect(thicknessBandOf({ method: 'estimated', valueCm: 7.62 })).toBeNull();
    expect(
      thicknessBandOf({ method: 'estimated', minCm: 7.62, maxCm: 10.16, supportable: true }),
    ).toBe('3_4');
    expect(thicknessBandOf({ method: 'estimated', minCm: 8, maxCm: 10.16 })).toBeNull();
  });

  it('selecting a band replaces the previous band and leaves precise readings alone', () => {
    const s = run([
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 10 },
      },
      { type: 'selectThicknessBand', band: '2_3' },
      { type: 'selectThicknessBand', band: '4_6' },
    ]);
    expect(s.fields.thickness.chips.map((c) => c.key)).toEqual(['reading:1', 'band:4_6']);
    expect(s.fields.thickness.touched).toBe(true);
    const cleared = sheetReducer(s, { type: 'selectThicknessBand', band: null });
    expect(cleared.didntCheck).toBeUndefined();
    const unchecked = sheetReducer(s, {
      type: 'selectThicknessBand',
      band: null,
      didntCheck: true,
    });
    expect(unchecked.didntCheck).toBe(true);
    // Any thickness given takes the words back, and something else answered doesn't.
    const reading = { method: 'measured', valueCm: 10 };
    expect(
      sheetReducer(unchecked, {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: reading,
      }).didntCheck,
    ).toBeUndefined();
    expect(
      sheetReducer(unchecked, { type: 'select', field: 'quality', key: 'good', value: 'good' })
        .didntCheck,
    ).toBe(true);
    expect(cleared.fields.thickness.chips.map((c) => c.key)).toEqual(['reading:1']);
  });
});

describe('sheetFromReport (the edit door, §4.1)', () => {
  const stored = {
    waterBodyId: 'wb1',
    skateEndTime: OPENED - 3_600_000,
    skateStartTime: OPENED - 7_200_000,
    skateEndPrecision: 'gps' as const,
    observedFrom: 'shore' as const,
    sighting: 'frozen' as const,
    iceTypes: [
      { type: 'black_ice' as const, where: { sector: 'N' as const } },
      { type: 'black_ice' as const, where: { sector: 'S' as const } },
      'shell_ice' as const,
    ],
    surfaceTags: ['glass' as const],
    skateQuality: 'poor' as const,
    suitability: 'experienced_only' as const,
    iceThickness: {
      readings: [{ method: 'poke' as const, pokeCount: 3 }, thicknessBandReading('4_6')],
      scope: 'at_spot' as const,
    },
    snow: {
      coverage: 'patches' as const,
      impediment: 'didnt_matter' as const,
      drifts: 'none' as const,
      depthCm: 2,
      plowedPath: true,
    },
    conditions: {
      airTempC: -3,
      windSpeedKph: 10,
      windDir: 'NW',
      sky: 'clear' as const,
      precip: 'none' as const,
      source: 'openmeteo' as const,
    },
    notes: 'Fine.',
    point: { lat: 44, lng: -72 },
    putInId: 'pi-1',
    showPutIn: false,
    photoIds: ['ph1'],
    hazardIds: ['hz1'],
  };

  it('reopens an estimated range with a place as the reading it is, not as the quick row', () => {
    const placed = {
      method: 'estimated' as const,
      minCm: 7.62,
      maxCm: 10.16,
      where: { sector: 'S' as const },
    };
    const s = sheetFromReport({ ...stored, iceThickness: { readings: [placed] } }, OPENED);
    expect(s.fields.thickness.chips.map((c) => c.key)).toEqual(['reading:1']);
    expect(toReportInput(s).iceThickness?.readings).toEqual([placed]);
  });

  it('seeds every value solid and the author’s, keeps duplicate located chips, and round-trips', () => {
    const s = sheetFromReport(stored, OPENED);
    expect(s.openedAtMs).toBe(OPENED);
    expect(selectedValues(s, 'observedFrom')).toEqual(['shore']);
    expect(s.fields.observedFrom.chips[0]?.defaulted).toBeUndefined();
    expect(s.fields.iceTypes.chips.map((c) => c.key)).toEqual([
      'black_ice',
      'black_ice#2',
      'shell_ice',
    ]);
    expect(s.fields.thickness.chips.map((c) => c.key)).toEqual(['reading:1', 'band:4_6']);
    expect(s.scalars.showPutIn).toBe(false);
    expect(s.scalars.putInId).toBe('pi-1');
    expect(s.scalars.conditions?.source).toBe('openmeteo');
    expect(s.touchedScalars.notes).toBe(true);
    expect(s.touchedScalars.passedVerdicts).toBeUndefined();
    expect(sectionFilled(s, 'observedFrom')).toBe(true);
    expect(sectionFilled(s, 'access')).toBe(true);

    const skated = sheetFromReport({ ...stored, observedFrom: 'on_ice' }, OPENED);
    expect(toReportInput(skated).skateStartTime).toBe(stored.skateStartTime);

    const out = toReportInput(s);
    expect(out).toEqual({
      waterBodyId: 'wb1',
      skateEndTime: stored.skateEndTime,
      skateEndPrecision: 'gps',
      // From shore: a look has no start (`sheetSkateStart`).
      observedFrom: 'shore',
      sightings: [{ type: 'frozen' }],
      iceTypes: [
        { type: 'black_ice', where: { sector: 'N' } },
        { type: 'black_ice', where: { sector: 'S' } },
        { type: 'shell_ice' },
      ],
      surfaceTags: [{ type: 'glass' }],
      skateQuality: 'poor',
      // Nor the audience it was kept with from before a look had only *Don't go* (`shownAudience`).
      iceThickness: { readings: stored.iceThickness.readings, scope: 'at_spot' },
      snow: stored.snow,
      notes: 'Fine.',
      point: { lat: 44, lng: -72 },
      putInId: 'pi-1',
      showPutIn: false,
      conditions: stored.conditions,
    });
    expect(validateReportInput(out, { now: OPENED }).ok).toBe(true);
  });

  it('a launch taken off in an edit is said out loud; one never touched is left out', () => {
    const at = sheetFromReport(
      { waterBodyId: 'wb1', skateEndTime: OPENED, point: { lat: 44, lng: -72 }, putInId: 'pi-1' },
      OPENED,
    );
    const off = (['point', 'putInId'] as const).reduce(
      (s, key) => sheetReducer(s, { type: 'setScalar', key, value: undefined }),
      at,
    );
    const out = toReportInput(off);
    expect(out.point).toBeNull();
    expect(out).not.toHaveProperty('putInId');
    const checked = validateReportInput(
      { ...out, iceTypes: [{ type: 'black_ice' }] },
      { now: OPENED },
    );
    expect(checked).toMatchObject({ ok: true });
    expect(checked.ok && checked.normalized.point).toBeUndefined();
    expect(toReportInput(sheetFromReport({ skateEndTime: OPENED }, OPENED))).not.toHaveProperty(
      'point',
    );
  });

  it('a bare report seeds a sheet that reads as unfilled, and never gains a vantage by being opened', () => {
    const s = sheetFromReport({ skateEndTime: OPENED }, OPENED);
    expect(selectedValues(s, 'observedFrom')).toEqual([]);
    expect(sectionFilled(s, 'observedFrom')).toBe(false);
    expect(selectedValues(s, 'endTime')).toEqual([{ ms: OPENED, precision: 'half_hour' }]);
    expect(toReportInput(s).conditions).toBeUndefined();
    expect(toReportInput(s).showPutIn).toBeUndefined();
  });

  it('round-trips any valid stored content (property)', () => {
    const chip = <T extends string>(types: readonly T[]) =>
      fc.record(
        {
          type: fc.constantFrom(...types),
          where: fc.option(
            fc.constantFrom({ sector: 'N' as const }, { extent: 'patches' as const }),
            { nil: undefined },
          ),
        },
        { requiredKeys: ['type'] },
      );
    fc.assert(
      fc.property(
        fc.record({
          iceTypes: fc.array(chip(ICE_TYPES), { maxLength: 4 }),
          surfaceTags: fc.array(chip(SURFACE_TAGS), { maxLength: 3 }),
          skateQuality: fc.option(fc.constantFrom(...SKATE_QUALITIES), { nil: undefined }),
          readings: fc.array(
            fc.constantFrom(
              { method: 'measured' as const, valueCm: 10 },
              { method: 'poke' as const, pokeCount: 2 },
              thicknessBandReading('2_3'),
            ),
            { maxLength: 3 },
          ),
        }),
        ({ iceTypes, surfaceTags, skateQuality, readings }) => {
          const input = {
            waterBodyId: 'wb1',
            skateEndTime: OPENED,
            iceTypes,
            surfaceTags,
            ...(skateQuality !== undefined ? { skateQuality } : {}),
            ...(readings.length > 0 ? { iceThickness: { readings } } : {}),
          };
          const out = toReportInput(sheetFromReport(input, OPENED));
          // All of it but a second place nobody gave (D724).
          expect(out.iceTypes).toEqual(
            withoutEmptyPlaces(iceTypes).map((c) => ({
              type: c.type,
              ...(c.where ? { where: c.where } : {}),
            })),
          );
          expect(out.surfaceTags).toEqual(
            withoutEmptyPlaces(surfaceTags).map((c) => ({
              type: c.type,
              ...(c.where ? { where: c.where } : {}),
            })),
          );
          expect(out.skateQuality).toBe(skateQuality);
          expect(out.iceThickness?.readings ?? []).toEqual(readings);
        },
      ),
    );
  });
});

describe('the line about a spot placed by hand (D742)', () => {
  const at = { type: 'setScalar' as const, key: 'point' as const, value: { lat: 44, lng: -72 } };
  const line = (value: string) => ({
    type: 'setScalar' as const,
    key: 'accessNote' as const,
    value,
  });
  const launch = { type: 'setScalar' as const, key: 'putInId' as const, value: 'pi-1' };
  const sent = (s: ReportSheetState) => toReportInput(s).gettingOnNote;

  it('goes on the report only while no launch or lot is chosen', () => {
    expect(sent(run([at, line(' Park at the bend. ')]))).toBe('Park at the bend.');
    expect(sent(run([at, line('Park at the bend.'), launch]))).toBeUndefined();
    expect(
      sent(run([at, line('x'), { type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' }])),
    ).toBeUndefined();
    expect(sent(run([line('Park at the bend.')]))).toBeUndefined();
    expect(sent(run([at]))).toBeUndefined();
    // Its spot taken back takes the line with it, a lot chosen or not, as the sheet says it will.
    const back = { ...at, value: undefined };
    const lot = { type: 'setScalar' as const, key: 'parkingAreaId' as const, value: 'lot-1' };
    expect(sent(run([at, line('Park at the bend.'), back]))).toBeNull();
    expect(sent(run([at, line('Park at the bend.'), back, lot]))).toBeNull();
    // Marked again, it's kept.
    expect(sent(run([at, line('Park at the bend.'), back, at]))).toBe('Park at the bend.');
  });

  it('says what becomes of it in an edit that can’t file it at a launch', () => {
    const typed = run([at, line('Park at the bend.')]);
    expect(gettingOnNoteLeft(typed, undefined)).toBeNull();
    expect(gettingOnNoteLeft(run([at, launch]), 'Park at the bend.')).toBeNull();
    const moved = run([launch], typed);
    expect(gettingOnNoteLeft(moved, 'Park at the bend.')).toMatch(/stays on the report\.$/);
    expect(gettingOnNoteLeft(moved, 'Park by the sign.')).toMatch(/keeps the one it had\.$/);
    expect(gettingOnNoteLeft(moved, undefined)).toMatch(/saving leaves it off\.$/);
    expect(gettingOnNoteLeft(run([{ ...at, value: undefined }], typed), undefined)).toMatch(
      /^Nothing says where you got on/,
    );
    // With a lot in its place the line has no spot to be about, whether it's the one it had or a new one.
    const lotOnly = run(
      [
        { ...at, value: undefined },
        { type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' },
      ],
      typed,
    );
    for (const kept of ['Park at the bend.', 'Park by the sign.'])
      expect(gettingOnNoteLeft(lotOnly, kept)).toBe(
        'You took off the spot you placed, so saving leaves your line about it off this report. Mark the spot again to keep it.',
      );
    expect(gettingOnNoteLeft(lotOnly, undefined)).toMatch(
      /leaves your line about it off this report/,
    );
  });

  it('property: in an edit, the line it had never goes without the sheet saying so first', () => {
    const kept = 'Park at the bend.';
    const step = fc.constantFrom<SheetAction>(
      at,
      { ...at, value: undefined },
      launch,
      { ...launch, value: undefined },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' },
      { type: 'setScalar', key: 'parkingAreaId', value: undefined },
      line('Park by the sign.'),
      { type: 'setScalar', key: 'showPutIn', value: false },
      { type: 'setScalar', key: 'showPutIn', value: true },
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 8 }), (steps) => {
        const opened = sheetFromReport(
          { skateEndTime: OPENED, point: at.value, gettingOnNote: kept, photoIds: [] },
          OPENED,
        );
        const edited = run(steps, opened);
        const input = toReportInput(edited);
        // What the server does with it: gone when it's told so, or when the spot is.
        const goes = input.gettingOnNote === null || input.point === null;
        for (const files of [true, false]) {
          const said = gettingOnNoteLeft(edited, kept, { files }) ?? '';
          if (goes) expect(said).toMatch(/off this report\. Mark the spot/);
          else expect(said).not.toMatch(/off this report/);
        }
        // And while the launch is hidden nothing typed about the spot is on its way to the lake's page.
        if (edited.scalars.showPutIn === false)
          for (const { note } of accessConditionFilings(edited)) expect(note).not.toBe(kept);
      }),
    );
  });

  it('opens with an edit, and emptied takes it off', () => {
    const seed = {
      waterBodyId: 'wb1',
      skateEndTime: OPENED,
      point: { lat: 44, lng: -72 },
      gettingOnNote: 'Park at the bend.',
      photoIds: [],
    };
    const opened = sheetFromReport(seed, OPENED);
    expect(opened.scalars.accessNote).toBe('Park at the bend.');
    expect(sent(opened)).toBe('Park at the bend.');
    expect(sent(run([line('  ')], opened))).toBeNull();
    // With a launch chosen, what's filed there is the line in the box. With the spot alone, the spot's is.
    const access = { conditions: [], note: 'Icy.' };
    expect(sheetFromReport({ ...seed, access }, OPENED).scalars.accessNote).toBe(
      'Park at the bend.',
    );
    const atLaunch = sheetFromReport({ ...seed, access, putInId: 'pi-1' }, OPENED);
    expect(atLaunch.scalars.accessNote).toBe('Icy.');
    // And nobody has to do anything for the report to keep the other.
    expect(sent(atLaunch)).toBe('Park at the bend.');
  });

  describe('a line kept to the spot it’s about (D746)', () => {
    const LINE = 'Park at the bend.';
    const lot = { type: 'setScalar' as const, key: 'parkingAreaId' as const, value: 'lot-1' };
    const hide = { type: 'setScalar' as const, key: 'showPutIn' as const, value: false };
    const show = { ...hide, value: true };
    const off = { ...at, value: undefined };
    const notes = (s: ReportSheetState) => accessConditionFilings(s).map(({ note }) => note);
    const left = (s: ReportSheetState) => gettingOnNoteLeft(s, LINE, { files: true });
    const box = (s: ReportSheetState) => s.scalars.accessNote ?? '';

    it('is out of the lot’s box while the launch is hidden, and the report keeps it', () => {
      for (const steps of [
        [hide, at, line(LINE), lot],
        [at, line(LINE), lot, hide],
      ]) {
        const s = run(steps);
        expect(box(s)).toBe('');
        expect(accessConditionFilings(s)).toEqual([]);
        expect(sent(s)).toBe(LINE);
        expect(left(s)).toBe(
          'Your line about the spot you placed stays on the report, and only you and our moderators see it.',
        );
        expect(gettingOnNoteLeft(s, undefined, { files: true, editing: false })).toBe(
          'Your line about the spot you placed goes on your report, and only you and our moderators see it.',
        );
        expect(sectionSummary(s, 'access', TZ)).toContain('Note written');
        // Let go of the lot and it's back in its box. Show the launch and it goes up with the lot (D742).
        const alone = run([{ ...lot, value: undefined }], s);
        expect(box(alone)).toBe(LINE);
        expect(sent(alone)).toBe(LINE);
        const shown = run([show], s);
        expect(notes(shown)).toEqual([LINE]);
        expect(sent(shown)).toBeUndefined();
        expect(left(shown)).toBeNull();
      }
    });

    describe('opened again with a lot beside the spot', () => {
      const opened = (over: Partial<Parameters<typeof sheetFromReport>[0]>) =>
        sheetFromReport(
          { waterBodyId: 'wb1', skateEndTime: OPENED, ...SPOT_AND_LOT, photoIds: [], ...over },
          OPENED,
        );
      const SPOT_AND_LOT = { point: { lat: 44, lng: -72 }, parkingAreaId: 'lot-1' };

      it('filed with the lot, it’s still about the spot: hidden, it goes back to the report', () => {
        const s = opened({ access: { conditions: ['icy_lot'], note: LINE, noteAbout: 'spot' } });
        expect(notes(s)).toEqual([LINE]);
        const hidden = run([hide], s);
        expect(notes(hidden)).toEqual([undefined]);
        expect(sent(hidden)).toBe(LINE);
        // Changed their mind before saving: as it was.
        expect(notes(run([show], hidden))).toEqual([LINE]);
        expect(sent(run([off], s))).toBeNull();
      });

      it('on the report, showing the launch again leaves it there, and files nothing by itself', () => {
        const s = opened({ gettingOnNote: LINE, showPutIn: false });
        expect(box(s)).toBe('');
        const shown = run([show], s);
        expect(accessConditionFilings(shown)).toEqual([]);
        expect(sent(shown)).toBe(LINE);
        expect(left(shown)).toBe('Your line about the spot you placed stays on the report.');
        // And opened after that, with the launch shown, as well.
        expect(accessConditionFilings(opened({ gettingOnNote: LINE }))).toEqual([]);
        // It still goes with the spot.
        expect(sent(run([off], shown))).toBeNull();
      });
    });

    it('goes when the spot is swapped for a launch while it’s hidden, and the sheet says so', () => {
      const s = run([hide, at, line(LINE), launch, { ...at, value: { lat: 44.1, lng: -72 } }]);
      expect(notes(s)).toEqual([]);
      expect(sent(s)).toBeNull();
      expect(left(s)).toMatch(/^You took off the spot you placed, so saving leaves your line/);
      expect(gettingOnNoteLeft(s, undefined, { files: true, editing: false })).toMatch(
        /so posting leaves your line about it off this report/,
      );
    });

    it('leaves the box with the spot, launch shown or not, until the spot is marked again', () => {
      for (const first of [[], [hide]]) {
        const s = run([...first, at, line(LINE), off]);
        expect(box(s)).toBe('');
        expect(sent(s)).toBeNull();
        expect(left(s)).toMatch(/^Nothing says where you got on, so saving leaves your line off/);
        for (const place of [[lot], [launch, at]]) {
          const swapped = run(place, s);
          expect(notes(swapped)).toEqual([]);
          expect(sent(swapped)).toBeNull();
          expect(left(swapped)).toMatch(/^You took off the spot you placed/);
          // Turning the switch on puts nothing back: the spot is still off.
          expect(notes(run([hide, show], swapped))).toEqual([]);
        }
        const again = run([lot, at], s);
        expect(sent(again) ?? notes(again)[0]).toBe(LINE);
        expect(sent(run([at], s))).toBe(LINE);
      }
    });

    it('files new words about the lot, with the spot’s own kept beside them', () => {
      const s = run([hide, at, line(LINE), lot, line('Two cars fit.')]);
      expect(notes(s)).toEqual(['Two cars fit.']);
      expect(sent(s)).toBe(LINE);
      // Each is in the box when it's the one being asked for.
      const alone = run([{ ...lot, value: undefined }], s);
      expect(box(alone)).toBe(LINE);
      const back = run([lot], alone);
      expect([box(back), sent(back)]).toEqual(['Two cars fit.', LINE]);
      // Shown, both still stand: one can't take the other's place.
      const shown = run([show], s);
      expect([notes(shown), sent(shown)]).toEqual([['Two cars fit.'], LINE]);
      expect(left(shown)).toBe('Your line about the spot you placed stays on the report.');
    });

    it('takes words typed over it for the same line, until the box has been emptied', () => {
      const up = run([at, line(LINE), lot]);
      expect(notes(run([line('Park at the bend, by the sign.'), hide], up))).toEqual([]);
      expect(notes(run([line(''), line('Two cars fit.'), hide], up))).toEqual(['Two cars fit.']);
    });

    it('holds back a doubtful line in a draft from before this was kept', () => {
      const old = (steps: SheetAction[]) => {
        const { lineFor: _for, spotLine: _spot, ...sheet } = run(steps);
        return sheet as ReportSheetState;
      };
      const both = { ...old([hide, at, lot]), lineFor: undefined };
      const draft = {
        ...both,
        scalars: { ...both.scalars, accessNote: LINE },
      } as unknown as ReportSheetState;
      expect(notes(draft)).toEqual([]);
      expect(sent(draft)).toBe(LINE);
      // With a lot alone it was never about a spot.
      const { point: _point, ...scalars } = draft.scalars;
      expect(notes({ ...draft, scalars, touchedScalars: {} })).toEqual([LINE]);
    });

    it('opens an edit with each line where it belongs, and an untouched one changes neither', () => {
      const seed = {
        skateEndTime: OPENED,
        point: { lat: 44, lng: -72 },
        gettingOnNote: LINE,
        showPutIn: false,
        photoIds: [],
      };
      const opened = sheetFromReport({ ...seed, parkingAreaId: 'lot-1' }, OPENED);
      expect([box(opened), notes(opened), sent(opened)]).toEqual(['', [], LINE]);
      // Beside a listed launch already: the report's until its author takes that off.
      const atLaunch = sheetFromReport({ ...seed, putInId: 'pi-1' }, OPENED);
      expect([box(atLaunch), notes(atLaunch), sent(atLaunch)]).toEqual(['', [], LINE]);
      expect(left(atLaunch)).toMatch(/stays on the report/);
      const unpicked = run([{ ...launch, value: undefined }, off], atLaunch);
      expect(sent(unpicked)).toBeNull();
      expect(left(unpicked)).toMatch(/leaves your line off this report/);
    });
  });

  it('picking plowed lets go of not plowed, and of nothing else (D743)', () => {
    const pick = (key: AccessReportChoice) => ({
      type: 'select' as const,
      field: 'accessConditions' as const,
      key,
      value: key,
    });
    const found = (...keys: AccessReportChoice[]) =>
      selectedValues(run(keys.map(pick)), 'accessConditions');
    expect(found('not_plowed', 'icy_lot', 'lot_plowed')).toEqual(['icy_lot', 'lot_plowed']);
    expect(found('lot_plowed', 'not_plowed')).toEqual(['not_plowed']);
    expect(found('snowed_in', 'lot_plowed')).toEqual(['snowed_in', 'lot_plowed']);
  });
});

describe('the access and weather scalars serialize (A10-3)', () => {
  it('putInId and the put-in opt-out travel; a corrected weather block is stamped user', () => {
    const s = run([
      { type: 'setScalar', key: 'putInId', value: 'pi-1' },
      { type: 'setScalar', key: 'showPutIn', value: false },
      { type: 'setScalar', key: 'conditions', value: { airTempC: -4 } },
    ]);
    expect(toReportInput(s)).toMatchObject({
      putInId: 'pi-1',
      showPutIn: false,
      conditions: { airTempC: -4, source: 'user' },
    });
    expect(sectionFilled(s, 'access')).toBe(true);
    expect(sectionSummary(s, 'access', TZ)).toBe('Put-in chosen');
    const shown = run([
      { type: 'setScalar', key: 'showPutIn', value: true },
      { type: 'setScalar', key: 'conditions', value: { windDir: '' } },
    ]);
    expect(toReportInput(shown)).not.toHaveProperty('showPutIn');
    // Pressed, whichever way it's left, is their word for the next one. Where it started is nobody's.
    expect(toReportInput(s).showPutInChosen).toBe(true);
    expect(toReportInput(shown).showPutInChosen).toBe(true);
    const started = toReportInput(emptySheet(OPENED, 'wb1', { showPutIn: false }));
    expect(started.showPutIn).toBe(false);
    expect(started).not.toHaveProperty('showPutInChosen');
    const reopened = sheetFromReport({ skateEndTime: OPENED, showPutIn: false }, OPENED);
    expect(toReportInput(reopened).showPutIn).toBe(false);
    expect(toReportInput(reopened)).not.toHaveProperty('showPutInChosen');
    expect(toReportInput(shown).conditions).toBeUndefined();
  });
});

describe('the lot they parked at', () => {
  it('travels with no condition ticked, and says so in the folded section', () => {
    const s = run([{ type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' }]);
    expect(toReportInput(s).parkingAreaId).toBe('lot-1');
    expect(sectionFilled(s, 'access')).toBe(true);
    expect(sectionSummary(s, 'access', TZ)).toBe('Parking chosen');
  });

  it('is said to be taken off once it is un-chosen, and never mentioned when it wasn’t asked', () => {
    const seeded = sheetFromReport({ skateEndTime: OPENED, parkingAreaId: 'lot-1' }, OPENED);
    expect(toReportInput(seeded).parkingAreaId).toBe('lot-1');
    const off = sheetReducer(seeded, {
      type: 'setScalar',
      key: 'parkingAreaId',
      value: undefined,
    });
    expect(toReportInput(off).parkingAreaId).toBeNull();
    expect(toReportInput(run([]))).not.toHaveProperty('parkingAreaId');
    const parked = (parkingAreaId: string | null) => {
      const result = validateReportInput(
        { waterBodyId: 'wb1', skateEndTime: OPENED, parkingAreaId },
        { now: OPENED },
      );
      return result.ok ? result.normalized.parkingAreaId : 'refused';
    };
    expect(parked('lot-1')).toBe('lot-1');
    expect(parked(null)).toBeUndefined();
  });
});

describe('more than one place for a located chip (Greptile P2 on #82)', () => {
  it('a second place is a second chip of the type; deselecting the type takes every place', () => {
    let s = emptySheet(OPENED, 'wb1');
    s = sheetReducer(s, {
      type: 'select',
      field: 'sightings',
      key: 'open',
      value: { type: 'open', where: { sector: 'S' } },
    });
    expect(nextPlaceKey(s, 'sightings', 'open')).toBe('open#2');
    expect(nextPlaceKey(s, 'sightings', 'skim')).toBe('skim');
    s = sheetReducer(s, {
      type: 'select',
      field: 'sightings',
      key: nextPlaceKey(s, 'sightings', 'open'),
      value: { type: 'open' },
    });
    s = sheetReducer(s, {
      type: 'setWhere',
      field: 'sightings',
      key: 'open#2',
      where: { sector: 'N' },
    });
    expect(nextPlaceKey(s, 'sightings', 'open')).toBe('open#3');
    expect(chipKeysOfType(s, 'sightings', 'open')).toEqual(['open', 'open#2']);
    expect(toReportInput(s).sightings).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { sector: 'N' } },
    ]);
    for (const key of chipKeysOfType(s, 'sightings', 'open')) {
      s = sheetReducer(s, { type: 'deselect', field: 'sightings', key });
    }
    expect(toReportInput(s).sightings).toBeUndefined();
  });
});

describe('for somebody who reads and types in centimeters (D558)', () => {
  it('has the same five buttons, each said as the reading it makes is', () => {
    for (const band of THICKNESS_BANDS) {
      const said = formatThickness(thicknessBandReading(band), 'metric');
      const label = THICKNESS_BAND_LABELS.metric[band];
      expect(band === 'under_2' ? `0–${label.replace('Under ', '')}` : label).toBe(said);
    }
  });

  it('says the summary and the held audience in their units, and posts the same report', () => {
    const s = run([
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '4' } },
      },
    ]);
    expect(sectionSummary(s, 'thickness', 'UTC', 'metric')).toBe('4 cm (measured)');
    expect(sectionSummary(s, 'thickness', 'UTC')).toBe('1.5″ (measured)');
    expect(sheetAudienceReason(s, 'metric')).toContain('5 cm or less');
    expect(sheetAudienceReason(s)).toContain('under 2″');
    expect(toReportInput(s).iceThickness?.readings).toEqual([
      { method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '4' } },
    ]);
  });

  it('reads a waiting box in the units it was typed in', () => {
    const typed: TypedThickness = {
      mode: 'range',
      method: 'measured',
      value: '',
      min: '8',
      max: '4 in',
      pokes: '',
    };
    const sheet = (units?: 'metric') =>
      sheetReducer(emptySheet(0, 'wb1'), {
        type: 'typeThickness',
        key: 'reading:1',
        typed: { ...typed, ...(units ? { units } : {}) },
      });
    // 8 inches to 4 runs backward; 8 cm to 4 inches doesn't.
    expect(hasUnreadThickness(sheet())).toBe(true);
    expect(hasUnreadThickness(sheet('metric'))).toBe(false);
  });
});

describe('a part of a lake too long for one, read from the writing', () => {
  const said = { start: 0, end: 30, text: ' open along the whole east side ' };
  const read = (
    where: Where,
    tooLong?: PlacesTooLong,
    field: 'sightings' | 'iceTypes' = 'sightings',
  ): SheetAction => ({
    type: 'applyExtraction',
    seq: 1,
    floors: { sightings: 0.5, iceTypes: 0.5 },
    fields: {
      [field]: [
        {
          key: field === 'sightings' ? 'open' : 'black_ice',
          value: { type: field === 'sightings' ? 'open' : 'black_ice', where },
          confidence: 0.9,
          evidence: said,
        },
      ],
    },
    ...(tooLong ? { tooLong } : {}),
  });
  const LONG: PlacesTooLong = { lake: true, bayIds: ['inland-sea'] };
  const chip = (s: ReturnType<typeof run>) => s.fields.sightings.chips[0];

  it('keeps what they wrote, and leaves where to answer', () => {
    const s = run([read({ sector: 'E', extent: 'mostly' }, LONG)]);
    expect(chip(s)).toMatchObject({
      tier: 'extracted',
      askWhere: true,
      evidence: said,
      value: { type: 'open', where: { extent: 'mostly', words: 'open along the whole east side' } },
    });
    // It's posted as their words, if they never answer.
    expect(toReportInput(s).sightings).toEqual([
      { type: 'open', where: { extent: 'mostly', words: 'open along the whole east side' } },
    ]);
  });

  it('holds for ice as for what was seen, and for a bay as long as a lake', () => {
    const ice = run([read({ sector: 'N' }, LONG, 'iceTypes')]);
    expect(ice.fields.iceTypes.chips[0]?.value.where).toEqual({
      words: 'open along the whole east side',
    });
    const bay = chip(run([read({ sector: 'N', subAreaId: 'inland-sea' }, LONG)]));
    expect(bay?.value.where).toEqual({
      subAreaId: 'inland-sea',
      words: 'open along the whole east side',
    });
    // The bay is the answer, whatever part of it they meant.
    expect(bay?.askWhere).toBeUndefined();
  });

  it('a part of a shorter bay or lake, and the shore, are places as they were', () => {
    for (const [where, tooLong] of [
      [{ sector: 'E' }, { lake: false, bayIds: [] }],
      [{ sector: 'E' }, undefined],
      [{ sector: 'E', subAreaId: 'malletts' }, LONG],
      [{ sector: 'near_shore' }, LONG],
      [{ subAreaId: 'malletts' }, LONG],
    ] as const) {
      const got = chip(run([read(where, tooLong)]));
      expect(got?.value.where).toEqual(where);
      expect(got?.askWhere).toBeUndefined();
    }
  });

  it('with nothing quoted there’s no place left; a long quote is cut to what a place may be', () => {
    const bare = read({ sector: 'E' }, LONG) as Extract<SheetAction, { type: 'applyExtraction' }>;
    const value = bare.fields.sightings?.[0];
    if (!value) throw new Error('read');
    const withText = (text: string) =>
      chip(run([{ ...bare, fields: { sightings: [{ ...value, evidence: { ...said, text } }] } }]));
    expect(withText(' ')).toMatchObject({ askWhere: true, value: { type: 'open' } });
    expect(withText(' ')?.value.where).toBeUndefined();
    expect(withText('x'.repeat(500))?.value.where?.words).toHaveLength(MAX_WHERE_WORDS_CHARS);
  });

  it('any answer settles it; a later reading that names a place does too', () => {
    const asked = run([read({ sector: 'E' }, LONG)]);
    const answered = sheetReducer(asked, {
      type: 'setWhere',
      field: 'sightings',
      key: 'open',
      where: { words: 'off the red barn' },
    });
    expect(chip(answered)?.askWhere).toBeUndefined();
    const again = read({ subAreaId: 'malletts' }, LONG);
    const later = sheetReducer(asked, { ...again, seq: 2 } as SheetAction);
    expect(chip(later)).toMatchObject({ value: { where: { subAreaId: 'malletts' } } });
    expect(chip(later)?.askWhere).toBeUndefined();
  });
});
