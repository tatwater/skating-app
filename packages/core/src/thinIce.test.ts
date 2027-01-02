import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ReportInput, ThicknessReadingInput } from './report';
import { isValidThicknessReading, validateReportInput } from './report';
import {
  emptySheet,
  sheetAudience,
  sheetAudienceChoices,
  sheetAudienceReason,
  sheetAudienceSet,
  sheetFromReport,
  sheetReducer,
  sheetThinIce,
  thicknessBandKey,
  thicknessBandOf,
  thicknessBandReading,
  toReportInput,
} from './reportSheet';
import { readThicknessEntry } from './thicknessEntry';
import { type ThicknessFigure, thicknessInches } from './thicknessShown';
import {
  audienceChoices,
  audienceFor,
  promiseIn,
  promiseNudge,
  THIN_ICE_COMPANY_LABELS,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_QUESTIONS,
  type ThinIce,
  thicknessReadingLine,
  thinAudienceReason,
  thinFigureIn,
  thinFigureNudge,
  thinFound,
  thinIceAsks,
  thinIceContextFor,
  thinIceContextLine,
  thinIceLead,
  thinIceMark,
  thinIceNotAllClear,
  thinIceOf,
  thinIcePoints,
} from './thinIce';
import { SUITABILITIES } from './types';
import { inchesToCm, type Units } from './units';

const inches = (v: number, more: Partial<ThicknessReadingInput> = {}): ThicknessReadingInput => ({
  method: 'measured',
  valueCm: inchesToCm(v),
  ...more,
});
const range = (min: number, max?: number): ThicknessReadingInput => ({
  method: 'estimated',
  minCm: inchesToCm(min),
  ...(max !== undefined ? { maxCm: inchesToCm(max) } : {}),
});
const pokes = (pokeCount: number, more: Partial<ThicknessReadingInput> = {}) =>
  ({ method: 'poke', pokeCount, ...more }) satisfies ThicknessReadingInput;
const of = (...readings: ThicknessReadingInput[]) => thinIceOf({ readings });

describe('thinIceOf', () => {
  it('warns at 2″ and drops it only above', () => {
    expect(of(inches(2))).toMatchObject({ underTwo: false, throughout: false, found: '2″' });
    expect(of(inches(2.01))).toBeNull();
    expect(of(inches(1.99))?.underTwo).toBe(true);
    expect(of(inches(1.5))).toMatchObject({ underTwo: true, throughout: true, found: '1.5″' });
    expect(of(inches(1.75))?.found).toBe('1.75″');
  });

  it('reads a range and a lower bound by its floor', () => {
    expect(of(thicknessBandReading('under_2'))).toMatchObject({
      underTwo: true,
      throughout: true,
      found: 'under 2″',
    });
    expect(of(thicknessBandReading('2_3'))).toMatchObject({
      underTwo: false,
      throughout: false,
      found: '2–3″',
    });
    expect(of(thicknessBandReading('3_4'))).toBeNull();
    expect(of(range(1.5, 2.5))).toMatchObject({
      underTwo: true,
      throughout: true,
      found: '1.5–2.5″',
    });
    expect(of(range(1))).toMatchObject({ underTwo: true, throughout: true, found: 'at least 1″' });
  });

  it('goes by the pokes, never the guess beside them', () => {
    expect(of(pokes(2, { valueCm: inchesToCm(3) }))).toMatchObject({
      underTwo: true,
      throughout: true,
      found: 'through in 2 pokes',
    });
    expect(of(pokes(1, { valueCm: inchesToCm(1.5) }))?.found).toBe('through in 1 poke');
    expect(of(pokes(0))?.found).toBe('through without a poke');
    expect(of(pokes(3))).toBeNull();
  });

  it('warns for a spot that didn’t hold, without the narrower line', () => {
    expect(of({ method: 'estimated', supportable: false }, inches(5))).toMatchObject({
      underTwo: false,
      throughout: false,
      found: 'a spot that didn’t hold',
    });
    expect(of({ method: 'estimated', supportable: true })).toBeNull();
  });

  it('leads with the thinnest of several', () => {
    expect(of(inches(4), inches(1.25), inches(1.5), pokes(2))?.found).toBe('1.25″');
    // A guess beside the pokes never hides a figure someone measured.
    expect(of(pokes(2, { valueCm: inchesToCm(1) }), inches(1.5))).toMatchObject({
      underTwo: true,
      throughout: true,
      found: '1.5″',
    });
    // Under two by its pokes alone: a guess doesn't make it so, nor undo it.
    expect(of(pokes(1, { valueCm: inchesToCm(3) }), inches(2))).toMatchObject({
      underTwo: true,
      throughout: true,
      found: '2″',
    });
  });

  it('is thin throughout only with nothing thicker beside it', () => {
    const throughout = (...r: ThicknessReadingInput[]) => of(...r)?.throughout;
    expect(throughout(inches(1), inches(5))).toBe(false);
    expect(of(inches(1), inches(5))?.underTwo).toBe(true);
    expect(throughout(pokes(1), pokes(5))).toBe(false);
    expect(throughout(inches(1), range(3))).toBe(false);
    // Exactly 2″ isn't over it, nor is a range that starts there.
    expect(throughout(inches(1), inches(2))).toBe(true);
    expect(throughout(inches(1), thicknessBandReading('2_3'))).toBe(true);
    // Neither is ice that gave way, a guess beside two pokes, or a spot that only held.
    expect(throughout(inches(1), inches(4, { supportable: false }))).toBe(true);
    expect(throughout(inches(1), pokes(2, { valueCm: inchesToCm(4) }))).toBe(true);
    expect(throughout(inches(1), { method: 'estimated', supportable: true })).toBe(true);
  });

  it('says nothing with no readings', () => {
    expect(thinIceOf(undefined)).toBeNull();
    expect(of()).toBeNull();
  });

  it('never loses a warning by adding a reading', () => {
    const reading = fc.oneof(
      fc.double({ min: 0, max: 20, noNaN: true }).map((v) => inches(v)),
      fc.nat(8).map((n) => pokes(n)),
      fc.boolean().map((supportable) => ({ method: 'estimated' as const, supportable })),
    );
    fc.assert(
      fc.property(fc.array(reading, { maxLength: 6 }), reading, (list, more) => {
        const before = thinIceOf({ readings: list });
        const after = thinIceOf({ readings: [...list, more] });
        if (before !== null) expect(after).not.toBeNull();
        if (before?.underTwo) expect(after?.underTwo).toBe(true);
      }),
    );
  });

  it('warns for every figure from 0 to 2″ and none above', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 30, noNaN: true }), (v) => {
        fc.pre(Math.abs(v - 2) > 0.01);
        expect(of(inches(v)) !== null).toBe(v < 2);
      }),
    );
  });
});

describe('who it is for', () => {
  it('is held to Experienced only under 2″, stated or not, for one who was out there, and Don’t go always stands', () => {
    const thin = { readings: [inches(1.5)] };
    expect(audienceChoices(thin)).toEqual(['dont_go', 'experienced_only']);
    expect(audienceFor('beginner_friendly', thin)).toBe('experienced_only');
    expect(audienceFor('not_for_beginners', thin)).toBe('experienced_only');
    expect(audienceFor(undefined, thin, { observedFrom: 'on_ice' })).toBe('experienced_only');
    expect(audienceFor('dont_go', thin)).toBe('dont_go');
  });

  it('is the author’s own for one thin spot on a thicker lake', () => {
    const readings = [inches(5), inches(1)];
    expect(audienceChoices({ readings })).toEqual(SUITABILITIES);
    expect(audienceFor('beginner_friendly', { readings })).toBe('beginner_friendly');
  });

  it('is the author’s own at 2″, beside a spot that didn’t hold, and with no readings', () => {
    for (const readings of [
      [inches(2)],
      [{ method: 'estimated' as const, supportable: false }],
      [],
    ]) {
      expect(audienceChoices({ readings })).toEqual(SUITABILITIES);
      expect(audienceFor('beginner_friendly', { readings })).toBe('beginner_friendly');
      expect(audienceFor(undefined, { readings })).toBeUndefined();
    }
  });
});

describe('why who it’s for is held', () => {
  const HELD = 'so we’ve set this to Experienced only. You can make it Don’t go.';
  const why = (...readings: ThicknessReadingInput[]) =>
    thinAudienceReason({ readings }, undefined, 'us', { observedFrom: 'on_ice' });

  it('says what is true of what was typed: a number, a range, a floor, a poke test', () => {
    expect(why(inches(1.5))).toBe(`The thinnest you found was under 2″, ${HELD}`);
    // `1-3`, `1 1/2 - 3` and `0-4` all go over 2″, so nothing says they don't.
    for (const [min, max] of [
      [1, 3],
      [1.5, 3],
      [0, 4],
      [0, 2],
    ] as const) {
      expect(why(range(min, max))).toBe(`The thinnest you found was under 2″, ${HELD}`);
    }
    // *At least 1″* may be any thickness at all over that.
    expect(why(range(1))).toBe(`At least 1″ could still be under 2″, ${HELD}`);
    expect(why(pokes(2))).toBe(`It went through in 2 pokes, ${HELD}`);
    expect(why(pokes(0))).toBe(`It went through without a poke, ${HELD}`);
  });

  it('goes by a reading known to be under the line before one that only may be', () => {
    expect(why(range(1), inches(1.75))).toBe(`The thinnest you found was under 2″, ${HELD}`);
    expect(why(pokes(1), range(0.5))).toBe(`At least 0.5″ could still be under 2″, ${HELD}`);
    // A poke test's inches are a guess, so its count is what is said.
    expect(why(pokes(2, { valueCm: inchesToCm(1) }))).toBe(`It went through in 2 pokes, ${HELD}`);
  });

  it('says it was set for them only where it was', () => {
    const thin = { readings: [inches(1)] };
    for (const own of ['dont_go', 'experienced_only'] as const) {
      expect(thinAudienceReason(thin, own)).toBe(
        'The thinnest you found was under 2″, so this goes out for experienced skaters, or as Don’t go.',
      );
    }
    expect(thinAudienceReason(thin, 'beginner_friendly')).toContain('we’ve set this');
  });

  it('is there exactly while the row is held, and never says over 2″ is any better', () => {
    const cmOf = fc.double({ min: 0, max: 30, noNaN: true });
    const any = fc.oneof(
      cmOf.map((valueCm) => ({ method: 'measured' as const, valueCm })),
      fc.tuple(cmOf, fc.option(cmOf, { nil: undefined })).map(([minCm, more]) => ({
        method: 'measured' as const,
        minCm,
        ...(more !== undefined ? { maxCm: minCm + more } : {}),
      })),
      fc.integer({ min: 0, max: 6 }).map((pokeCount) => ({ method: 'poke' as const, pokeCount })),
      fc.boolean().map((supportable) => ({ method: 'estimated' as const, supportable })),
    );
    fc.assert(
      fc.property(fc.array(any, { maxLength: 5 }), (readings) => {
        const said = thinAudienceReason({ readings }, undefined);
        expect(said !== null).toBe(audienceChoices({ readings }).length === 2);
        if (said !== null) expect(said).not.toMatch(/over 2″|thicker|safe/i);
      }),
    );
  });
});

const NOW = 1_800_000_000_000;
const report = (over: Partial<ReportInput>): ReportInput => ({
  waterBodyId: 'b1',
  skateEndTime: NOW - 3_600_000,
  ...over,
});
const normalized = (over: Partial<ReportInput>) => {
  const r = validateReportInput(report(over), { now: NOW });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.normalized;
};

describe('the validator', () => {
  it('takes a thin report from an older phone and holds its audience', () => {
    const n = normalized({
      skateQuality: 'great',
      suitability: 'beginner_friendly',
      iceThickness: { readings: [inches(1.25)] },
    });
    expect(n.suitability).toBe('experienced_only');
    expect(n.skateQuality).toBe('great');
  });

  it('keeps the answers with a thin reading, tidied, and drops them without one', () => {
    const thinIceContext = {
      reach: 'near_shore' as const,
      gear: ['throw_rope' as const, 'ice_claws' as const, 'ice_claws' as const],
      company: 'with_others' as const,
    };
    expect(
      normalized({ thinIceContext, iceThickness: { readings: [inches(1.5)] } }).thinIceContext,
    ).toEqual({ reach: 'near_shore', gear: ['ice_claws', 'throw_rope'], company: 'with_others' });
    expect(
      normalized({ thinIceContext, iceThickness: { readings: [inches(4)] } }).thinIceContext,
    ).toBeUndefined();
    expect(
      normalized({ thinIceContext: { gear: [] }, iceThickness: { readings: [inches(1)] } })
        .thinIceContext,
    ).toBeUndefined();
  });

  it('refuses an answer it doesn’t know', () => {
    const r = validateReportInput(
      report({
        thinIceContext: {
          reach: 'swam' as never,
          gear: ['hope' as never],
          company: 'a dog' as never,
        },
      }),
      { now: NOW },
    );
    expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual([
      'thinIceContext.reach',
      'thinIceContext.company',
      'thinIceContext.gear',
    ]);
  });

  it('takes a spot marked only by whether it held, as an estimate', () => {
    expect(isValidThicknessReading({ method: 'estimated', supportable: false })).toBe(true);
    expect(isValidThicknessReading({ method: 'measured', supportable: false })).toBe(false);
    expect(isValidThicknessReading({ method: 'estimated' })).toBe(false);
  });
});

describe('thinIceContextFor', () => {
  const all = { reach: 'near_shore', gear: ['ice_claws'], company: 'alone' } as const;
  const context = { ...all, gear: [...all.gear] };

  it('keeps everything with a thin reading, and only the gear where someone went through', () => {
    expect(thinIceContextFor(context, { thin: true, accident: false })).toBe(context);
    expect(thinIceContextFor(context, { thin: true, accident: true })).toBe(context);
    expect(thinIceContextFor(context, { thin: false, accident: true })).toEqual({
      gear: ['ice_claws'],
    });
    expect(thinIceContextFor(context, { thin: false, accident: false })).toBeUndefined();
    for (const nothing of [undefined, { reach: 'near_shore' as const }, { gear: [] }])
      expect(thinIceContextFor(nothing, { thin: false, accident: true })).toBeUndefined();
  });

  it('is one rule on the way out of the sheet and in at the server', () => {
    const accident = { who: ['me' as const] };
    const s = sheetReducer(
      sheetReducer(emptySheet(NOW, 'b1'), {
        type: 'setScalar',
        key: 'thinIceContext',
        value: context,
      }),
      { type: 'setScalar', key: 'accident', value: accident },
    );
    expect(toReportInput(s).thinIceContext).toEqual({ gear: ['ice_claws'] });
    expect(
      normalized({ thinIceContext: context, accident, iceThickness: { readings: [inches(4)] } })
        .thinIceContext,
    ).toEqual({ gear: ['ice_claws'] });
    // The section taken off again leaves nothing that asked for it.
    const off = sheetReducer(s, { type: 'setScalar', key: 'accident', value: undefined });
    expect(toReportInput(off)).not.toHaveProperty('thinIceContext');
  });
});

describe('the sheet', () => {
  const thin = () =>
    sheetReducer(emptySheet(NOW, 'b1'), { type: 'selectThicknessBand', band: 'under_2' });

  it('gives the author’s own audience back when the reading is corrected', () => {
    let s = sheetReducer(emptySheet(NOW, 'b1'), {
      type: 'select',
      field: 'suitability',
      key: 'beginner_friendly',
      value: 'beginner_friendly',
    });
    s = sheetReducer(s, { type: 'selectThicknessBand', band: 'under_2' });
    expect(sheetAudience(s)).toBe('experienced_only');
    expect(sheetAudienceChoices(s)).toEqual(['dont_go', 'experienced_only']);
    expect(sheetAudienceSet(s)).toBe(true);
    expect(sheetAudienceReason(s)).toContain('we’ve set this to Experienced only');
    expect(toReportInput(s).suitability).toBe('experienced_only');
    s = sheetReducer(s, { type: 'selectThicknessBand', band: '4_6' });
    expect(sheetThinIce(s)).toBeNull();
    expect(toReportInput(s).suitability).toBe('beginner_friendly');
  });

  it('puts held on a band, takes it back, and keeps both through an edit', () => {
    const key = thicknessBandKey('under_2');
    let s = sheetReducer(thin(), { type: 'setHeld', key, held: false });
    const readings = toReportInput(s).iceThickness?.readings ?? [];
    expect(readings[0]?.supportable).toBe(false);
    const again = sheetFromReport({ skateEndTime: NOW, iceThickness: { readings } }, NOW);
    expect(again.fields.thickness.chips.map((c) => c.key)).toEqual([key]);
    expect(again.fields.thickness.chips[0]?.value.supportable).toBe(false);
    s = sheetReducer(s, { type: 'setHeld', key });
    expect(toReportInput(s).iceThickness?.readings[0]).not.toHaveProperty('supportable');
  });

  it('leaves the other readings alone when one is told whether it held', () => {
    let s = sheetReducer(thin(), {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: inches(4),
    });
    s = sheetReducer(s, { type: 'setHeld', key: 'reading:1', held: true });
    expect(toReportInput(s).iceThickness?.readings.map((r) => r.supportable)).toEqual([
      undefined,
      true,
    ]);
  });

  it('keeps two readings of one band apart', () => {
    const band = thicknessBandReading('2_3');
    const s = sheetFromReport(
      { skateEndTime: NOW, iceThickness: { readings: [band, { ...band, supportable: false }] } },
      NOW,
    );
    expect(s.fields.thickness.chips.map((c) => c.key)).toEqual(['band:2_3', 'reading:2']);
  });

  it('carries the answers only with a thin reading', () => {
    const thinIceContext = { reach: 'from_shore' as const };
    let s = sheetReducer(thin(), {
      type: 'setScalar',
      key: 'thinIceContext',
      value: thinIceContext,
    });
    expect(toReportInput(s).thinIceContext).toEqual(thinIceContext);
    s = sheetReducer(s, { type: 'selectThicknessBand', band: '6_plus' });
    expect(toReportInput(s)).not.toHaveProperty('thinIceContext');
    expect(
      sheetFromReport({ skateEndTime: NOW, thinIceContext }, NOW).scalars.thinIceContext,
    ).toEqual(thinIceContext);
  });
});

describe('the author’s answers, as readers see them', () => {
  it('says what they said and nothing about what they left blank', () => {
    expect(
      thinIceContextLine({
        reach: 'near_shore',
        gear: ['ice_claws', 'throw_rope'],
        company: 'alone',
      }),
    ).toBe('Stayed near shore · on their own · had ice claws, throw rope');
    expect(thinIceContextLine({ company: 'with_others' })).toBe('With others');
    expect(thinIceContextLine({ gear: [] })).toBeNull();
    expect(
      thinIceContextLine({ reach: 'stepped_on', gear: ['flotation'] }, { gearSaid: true }),
    ).toBe('Stepped on it');
    expect(thinIceContextLine({ gear: ['flotation'] }, { gearSaid: true })).toBeNull();
    expect(thinIceContextLine(undefined)).toBeNull();
  });
});

describe('the nudges', () => {
  it.each([
    ['Should be good to go tomorrow!', 'good to go tomorrow'],
    ['it will be ready on Wednesday', 'will be ready on Wednesday'],
    ['the bay should be good by Friday', 'should be good by'],
    ['Totally safe to skate', 'safe to skate'],
    ['We were good to go', 'good to go'],
    ['Going to be safe by the weekend', 'Going to be safe'],
    ['should be great on Saturday', 'should be great on'],
    ['It should be good Saturday', 'should be good Saturday'],
    ['Should be good Sat', 'Should be good Sat'],
    ['will be good once it freezes', 'will be good once'],
  ])('hears a promise in %j', (notes, part) => {
    expect(promiseIn(notes)).toContain(part);
  });
  it.each([
    'Not good to go yet',
    'It isn’t safe to skate',
    'The channel is not going to be safe this week',
    'I don’t think it will be ready by Friday',
    "It isn't going to be skateable",
    'The ramp should be fine only for cars',
    'We measured 4 inches of black ice and had a great day',
    'The surface was good on the north side',
  ])('hears none in %j', (notes) => {
    expect(promiseIn(notes)).toBeNull();
  });
  it.each<[string, number | null]>([
    ['about 1.5" at the ramp', 1.5],
    ['1-1/2” at the boat ramp', 1.5],
    ['1 1/4 inches of black ice', 1.25],
    ['one spot was 1½ in thick, 3" elsewhere', 1.5],
    ['3/4″ skim by the inlet', 0.75],
    ['two readings, 2 inches and 1 inch', 1],
    ['1.5-2" most places', 1.5],
    ['4" of black ice', null],
    ['12 inches', null],
    ['1/2" of snow on top', null],
    ['1 inch of fluffy snow over 5" of ice', null],
    ['snow about 1", ice 4"', null],
    ['Snow depth: 1.5" everywhere', null],
    ['1.5" of snow ice', 1.5],
    ['no snow 1.5" of black ice', 1.5],
    ['bare of snow, 1.5" by the dock', 1.5],
    ['we did 2 in the morning', null],
    ['No numbers here', null],
  ])('reads %j as %j', (notes, want) => {
    const figure = thinFigureIn(notes);
    expect(figure === null ? null : thicknessInches(figure.valueCm as number)).toBe(want);
  });
  it('says so without telling anyone off', () => {
    expect(promiseNudge('good to go')).toContain('You can post it either way');
    expect(thinFigureNudge({ valueCm: inchesToCm(1.5) })).toContain('about 1.5″');
  });
});

describe('the words', () => {
  const all = [
    THIN_ICE_LINE,
    THIN_ICE_NOT_ALL_CLEAR,
    ...THIN_ICE_POINTS.flatMap((p) => [p.heading, p.body]),
    ...Object.values(THIN_ICE_QUESTIONS),
    ...Object.values(thinIceAsks('secondhand').questions),
    thinIceLead({ underTwo: true, throughout: true, found: '1.5″' }),
  ];
  it('never call ice safe or ready, or show a decision number (D3)', () => {
    for (const text of all) {
      expect(text).not.toMatch(/\bsafe\b|good to go|skateable|\bready\b|D\d{2,}|§/i);
    }
  });
  it('say that no warning isn’t an all-clear, and link out over https', () => {
    expect(THIN_ICE_NOT_ALL_CLEAR).toContain('without this warning');
    for (const l of THIN_ICE_LINKS) expect(l.url).toMatch(/^https:\/\//);
  });
});

describe('thinIceAsks', () => {
  it('asks somebody who was told of it about whoever was out there, and everyone else about them', () => {
    const told = thinIceAsks('secondhand');
    for (const words of [...Object.values(told.questions), ...Object.values(told.companies)])
      if (words !== told.questions.audienceMoved)
        expect(words).not.toMatch(/\byou\b(?! know)|\bmy\b/i);
    for (const from of [undefined, 'on_ice', 'shore'] as const)
      expect(thinIceAsks(from)).toEqual({
        questions: THIN_ICE_QUESTIONS,
        companies: THIN_ICE_COMPANY_LABELS,
      });
  });
});

describe('thinIceMark', () => {
  it('says what was found, with the spot that gave way in its short form', () => {
    const mark = (reading: ThicknessReadingInput) => {
      const thin = thinIceOf({ readings: [reading] });
      return thin && thinIceMark(thin);
    };
    expect(mark({ method: 'measured', valueCm: inchesToCm(1.25) })).toBe('Thin ice: 1.25″');
    expect(mark({ method: 'poke', pokeCount: 2 })).toBe('Thin ice: through in 2 pokes');
    expect(mark({ method: 'estimated', supportable: false })).toBe('Thin ice: didn’t hold');
  });
});

describe('thicknessReadingLine', () => {
  const point = { coord: { lat: 43.6, lng: -72.1 }, radiusMeters: 40 };

  it('says where each reading was, a spot that held or didn’t included', () => {
    expect(
      thicknessReadingLine({
        method: 'measured',
        valueCm: inchesToCm(1.25),
        where: { sector: 'N' },
      }),
    ).toBe('1.25″ (measured), north end');
    expect(
      thicknessReadingLine(
        { method: 'estimated', supportable: false, where: { subAreaId: 'bay' } },
        { bay: 'Mill Bay' },
      ),
    ).toMatch(/^Didn’t hold, .*Mill Bay$/);
  });

  it('says nothing of a tapped point with no name, nor how few there were: the line under them does', () => {
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: false, where: { point } }),
    ).toBe('Didn’t hold');
    expect(
      thicknessReadingLine({ method: 'measured', valueCm: inchesToCm(5), where: { point } }),
    ).toBe('5″ (measured)');
    // In a bay this page has no name for, a point is still a point.
    expect(
      thicknessReadingLine({
        method: 'estimated',
        supportable: true,
        where: { subAreaId: 'x', point },
      }),
    ).toBe('Held');
    // A point with a name is said by it.
    expect(
      thicknessReadingLine({
        method: 'measured',
        valueCm: inchesToCm(5),
        where: { point: { ...point, name: 'the boat ramp' } },
      }),
    ).toMatch(/^5″ \(measured\), .*the boat ramp$/);
  });

  it('says part of the lake for a wider place with no name, never the whole of it', () => {
    // A bay this page has no name for is still only a part.
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: true, where: { subAreaId: 'x' } }),
    ).toBe('Held, part of the lake');
  });

  it('adds no place that was not given, and drops a reading with nothing in it', () => {
    expect(thicknessReadingLine({ method: 'measured', valueCm: inchesToCm(4) })).toBe(
      '4″ (measured)',
    );
    expect(thicknessReadingLine({ method: 'measured', valueCm: inchesToCm(4), where: {} })).toBe(
      '4″ (measured)',
    );
    expect(thicknessReadingLine({ method: 'measured', where: { sector: 'N' } })).toBeNull();
  });
});

describe('a figure somebody else gave them (D539)', () => {
  const told = (over: Partial<ThicknessReadingInput>): ThicknessReadingInput => ({
    method: 'told',
    ...over,
  });

  const thinOf = (...readings: ThicknessReadingInput[]) => thinIceOf({ readings }) as ThinIce;

  it('warns of thin ice as any other does, and says whose it was', () => {
    const thin = thinOf(told({ valueCm: inchesToCm(1.5) }));
    expect(thin).toMatchObject({
      underTwo: true,
      throughout: true,
      found: '1.5″ (told by someone else)',
    });
    expect(thinIceLead(thin)).toBe('Thin ice reported: 1.5″ (told by someone else).');
    expect(thinIceMark(thin)).toBe('Thin ice: 1.5″, secondhand');
    const gaveWay = thinOf(told({ supportable: false }));
    expect(gaveWay.found).toBe('a spot that didn’t hold (told by someone else)');
    expect(thinIceMark(gaveWay)).toBe('Thin ice: didn’t hold, secondhand');
  });

  it('gives way to the author’s own, of two that say the same', () => {
    const theirs = told({ valueCm: inchesToCm(1.5) });
    for (const readings of [
      [theirs, inches(1.5)],
      [inches(1.5), theirs],
    ])
      expect(thinOf(...readings).found).toBe('1.5″');
    const mine: ThicknessReadingInput = { method: 'estimated', supportable: false };
    for (const readings of [
      [told({ supportable: false }), mine],
      [mine, told({ supportable: false })],
    ])
      expect(thinOf(...readings).found).toBe('a spot that didn’t hold');
  });

  it('is what they were told, not what they found, where it sets who the report is for', () => {
    const theirs = told({ valueCm: inchesToCm(1) });
    expect(thinAudienceReason({ readings: [theirs] }, undefined)).toMatch(
      /^The thinnest you were told of was under 2″, so/,
    );
    expect(thinAudienceReason({ readings: [theirs, inches(1.5)] }, undefined)).toMatch(
      /^The thinnest you found was under 2″, so/,
    );
  });

  it('is never the quick row’s band, so an edit keeps whose it was', () => {
    const range3to4 = { minCm: inchesToCm(3), maxCm: inchesToCm(4) };
    expect(thicknessBandOf({ method: 'estimated', ...range3to4 })).toBe('3_4');
    expect(thicknessBandOf(told(range3to4))).toBeNull();
    const reading = told(range3to4);
    const sheet = sheetFromReport(
      {
        waterBodyId: 'wb1',
        skateEndTime: 1,
        iceThickness: { readings: [reading] },
      },
      1,
    );
    expect(toReportInput(sheet).iceThickness?.readings).toEqual([reading]);
  });
});

describe('for somebody who reads in centimeters', () => {
  const cm = (valueCm: number): ThicknessReadingInput => ({ method: 'measured', valueCm });
  const lead = (...readings: ThicknessReadingInput[]) =>
    thinIceLead(of(...readings) as ThinIce, 'metric');

  it('says the figure in their units, from the reading and not the inches', () => {
    expect(lead(cm(4))).toBe('Thin ice reported: 4 cm.');
    expect(lead(inches(2))).toBe('Thin ice reported: 5 cm.');
    expect(lead(inches(1.9))).toBe('Thin ice reported: 4 cm.');
    expect(lead(thicknessBandReading('under_2'))).toBe('Thin ice reported: under 5 cm.');
    expect(lead(range(1))).toBe('Thin ice reported: at least 3 cm.');
    expect(lead({ method: 'estimated', minCm: 0.2 })).toBe('Thin ice reported: at least 0.2 cm.');
    expect(lead({ method: 'told', valueCm: 4 })).toBe(
      'Thin ice reported: 4 cm (told by someone else).',
    );
    expect(thinIceMark(of({ method: 'told', valueCm: 4 }) as ThinIce, 'metric')).toBe(
      'Thin ice: 4 cm, secondhand',
    );
    expect(thinIceMark(of(cm(4)) as ThinIce)).toBe('Thin ice: 1.5″');
    expect(lead(pokes(2))).toBe('Thin ice reported: through in 2 pokes.');
  });

  it('keeps its own words around a top or a floor that has some', () => {
    const top = (maxCm: number) => of({ method: 'estimated', minCm: 0, maxCm }) as ThinIce;
    expect(thinFound(top(5.2))).toBe('up to just over 2″');
    const half = {
      method: 'estimated',
      minCm: 0,
      maxCm: 1.27,
      asTyped: { unit: 'in', low: '0', high: '½' },
    } as const;
    expect(thinFound(of(half) as ThinIce)).toBe('up to ½″');
    expect(thinFound(top(0.4))).toBe('under 0.25″');
    expect(thinFound(of({ method: 'estimated', minCm: 0.2 }) as ThinIce)).toBe('at least 0″');
  });

  it('says “up to” of a top typed as “at most”, and “under” of one given as under (D715)', () => {
    const found = (reading: ThicknessReadingInput, units?: 'us' | 'metric') =>
      thinFound(of(reading) as ThinIce, units);
    const atMost = (high: string, n: number, unit: 'in' | 'cm' = 'in'): ThicknessReadingInput => ({
      method: 'measured',
      minCm: 0,
      maxCm: unit === 'in' ? inchesToCm(n) : n,
      asTyped: { unit, low: '0', high },
    });
    expect(found(atMost('1/2', 0.5))).toBe('up to 1/2″');
    expect(found(atMost('1/2', 0.5), 'metric')).toBe('up to 1 cm');
    expect(found(atMost('2', 2))).toBe('up to 2″');
    expect(found(atMost('2', 2), 'metric')).toBe('up to 5 cm');
    expect(found(atMost('3', 3, 'cm'), 'metric')).toBe('up to 3 cm');
    expect(found({ ...atMost('1', 1), method: 'told' })).toBe('up to 1″ (told by someone else)');
    // The quick row's, and one picked out of *under an inch* in somebody's words: nothing was typed.
    expect(found(thicknessBandReading('under_2'))).toBe('under 2″');
    expect(found({ method: 'measured', minCm: 0, maxCm: inchesToCm(1) })).toBe('under 1″');
    // Less than the smallest step keeps the word it comes with, however it was given.
    expect(found(atMost('0.1', 0.1), 'metric')).toBe('under 1 cm');

    const half = of(atMost('1/2', 0.5)) as ThinIce;
    expect(thinIceMark(half)).toBe('Thin ice: up to 1/2″');
    expect(thinIceLead(half)).toBe('Thin ice reported: up to 1/2″.');
    // What an older app shows, and that the warning is the same one.
    expect(half).toMatchObject({ found: 'up to 1/2″', underTwo: true, throughout: true });
  });

  it('property: a top’s word never changes whether there’s a warning, or its figure', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.constantFrom('us', 'metric'),
        (tenths, units) => {
          const maxCm = inchesToCm(tenths / 10);
          const plain = of({ method: 'measured', minCm: 0, maxCm }) as ThinIce;
          const typed = of({
            method: 'measured',
            minCm: 0,
            maxCm,
            asTyped: { unit: 'in', low: '0', high: `${tenths / 10}` },
          }) as ThinIce;
          expect([typed.underTwo, typed.throughout]).toEqual([plain.underTwo, plain.throughout]);
          const bare = (said: string) => said.replace(/^(?:up to|under) /, '');
          expect(bare(thinFound(typed, units as Units))).toBe(
            bare(thinFound(plain, units as Units)),
          );
        },
      ),
    );
  });

  it('falls back to the words a cached list was saved with', () => {
    expect(thinFound({ underTwo: true, throughout: true, found: '1.5″' }, 'metric')).toBe('1.5″');
  });

  it('says why the audience is held, true of a typed 5 as well', () => {
    const why = (...readings: ThicknessReadingInput[]) =>
      thinAudienceReason({ readings }, undefined, 'metric', { observedFrom: 'on_ice' });
    expect(why(cm(5))).toMatch(/^The thinnest you found was 5 cm or less, so we’ve set/);
    expect(why({ method: 'told', valueCm: 5 })).toMatch(/^The thinnest you were told of was 5 cm/);
    expect(why(range(1))).toMatch(/^At least 3 cm could still be 5 cm or less, so/);
    expect(why(pokes(1))).toMatch(/^It went through in 1 poke, so/);
    expect(why(inches(2))).toBeNull();
  });

  it('has no inches in the long text, and the emails keep theirs', () => {
    const metric = [
      thinIceNotAllClear('metric'),
      ...thinIcePoints('metric').flatMap((p) => [p.heading, p.body]),
    ].join(' ');
    expect(metric).toContain('treat 5 cm as their own limit');
    expect(metric).toContain('a couple of centimeters');
    expect(metric).not.toMatch(/inch|″/);
    expect(THIN_ICE_NOT_ALL_CLEAR).toContain('treat 2″ as their own limit');
    expect(THIN_ICE_POINTS[0]?.body).toContain('lose an inch');
  });

  it('hears a decimal in the notes as the thickness box would read it, comma or point', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9999 }).map((n) => (n / 100).toFixed(2)),
        fc.constantFrom('.', ','),
        fc.constantFrom(' cm', ' inches'),
        (n, point, unit) => {
          const typed = `${n.replace('.', point)}${unit}`;
          const entry = readThicknessEntry(typed);
          const cm = entry.kind === 'read' ? entry.cm : Number.NaN;
          const thin = cm > 0 && thicknessInches(cm) <= 2;
          const heard = thinFigureIn(`About ${typed} by the ramp`);
          expect(heard?.valueCm).toEqual(thin ? cm : undefined);
          expect(heard?.asTyped).toEqual(
            thin && entry.kind === 'read' ? { unit: entry.unit, low: entry.text } : undefined,
          );
        },
      ),
    );
  });

  it.each<[string, string | null]>([
    ['about 4 cm by the ramp', '4 cm'],
    ['3.5-5 centimeters, black ice', '3.5 cm'],
    ['5 cms everywhere', '5 cm'],
    ['5.1 cm everywhere', null],
    ['10 cm of ice', null],
    ['2 cm of snow', null],
    ['4 cm in one spot, 1" in another', '1″'],
    ['1 1/2" by the dock', '1 1/2″'],
    ['0 cm', null],
    ['12,5 cm of black ice', null],
    ['10,2 cm', null],
    ['12,1" of black ice', null],
    ['3,5 cm of black ice', '3.5 cm'],
    ['3,5-4,5 cm by the dock', '3.5 cm'],
    ['1,5" by the dock', '1.5″'],
    ['0,75 inches', '0.75″'],
    // A list, or a number that could be one or a thousand.
    ['3,4,5 cm', null],
    ['1,250 cm', null],
    ['1,000 inches of ice', null],
    ['by the ramp,1" of ice', null],
    ['2,5 cm of snow', null],
  ])('hears a figure in the notes in the unit it was written in: %j', (notes, said) => {
    const figure = thinFigureIn(notes);
    if (said === null) expect(figure).toBeNull();
    else expect(thinFigureNudge(figure as ThicknessFigure)).toContain(`about ${said}. Want`);
  });
});
