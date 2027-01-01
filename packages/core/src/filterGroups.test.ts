import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildFeedCardView, buildPostCardView, type FeedCardData, type PostCardData } from './feed';
import {
  type FeedFilters,
  type FilterableReading,
  type FilterableReport,
  filtersToAsk,
  leftOutByThickness,
  matchesFilters,
  withUsableRadius,
} from './feedFilters';
import {
  FILTER_GROUPS,
  type FilterFit,
  filterFitOf,
  filterGroupHeadings,
  filterGroupOf,
  filtersGroup,
  postInGroup,
  thicknessSpreadLine,
  warningsBelow,
} from './filterGroups';
import { thicknessBandReading } from './reportSheet';
import { formatThickness, thicknessFloorShown } from './thicknessShown';
import type { IceType, SurfaceTag } from './types';
import { inchesToCm, type Units } from './units';

const inch = (n: number) => inchesToCm(n);
const ctx = { band: null, isFavorite: false, now: 0 };
const AT_LEAST_3: FeedFilters = { thicknessFloorCm: inch(3) };

const report = (over: Partial<FilterableReport> = {}): FilterableReport => ({
  skateEndTime: 0,
  ...over,
});
const readings = (...list: FilterableReading[]): FilterableReport =>
  report({ iceThickness: { readings: list } });
const drilled = (n: number, over: FilterableReading = {}): FilterableReading => ({
  valueCm: inch(n),
  method: 'measured',
  ...over,
});
const groupAt3 = (...list: FilterableReading[]) => filterGroupOf(readings(...list), AT_LEAST_3);
const lineAt3 = (...list: FilterableReading[]) =>
  thicknessSpreadLine(filterFitOf(readings(...list), AT_LEAST_3));

describe('filterGroupOf: a thickness', () => {
  it('leads with reports whose every reading is at or over it', () => {
    expect(groupAt3(drilled(3), drilled(5))).toBe('gives');
    expect(groupAt3({ minCm: inch(3), maxCm: inch(4), method: 'estimated' })).toBe('gives');
    expect(groupAt3({ minCm: inch(4), method: 'told' })).toBe('gives');
  });

  it('puts one reading under it in the middle, whoever gave it', () => {
    expect(groupAt3(drilled(3), drilled(1.75))).toBe('someUnder');
    expect(groupAt3(drilled(3), drilled(1.75, { method: 'told' }))).toBe('someUnder');
    expect(groupAt3(drilled(3), drilled(2, { method: 'estimated' }))).toBe('someUnder');
  });

  it('takes a range or an “at least” by where it starts', () => {
    expect(groupAt3({ minCm: inch(2), maxCm: inch(4), method: 'measured' })).toBe('someUnder');
    expect(groupAt3({ minCm: inch(2), method: 'measured' })).toBe('someUnder');
    expect(groupAt3(drilled(4), { minCm: inch(2), method: 'told' })).toBe('someUnder');
  });

  it('never leads with a spot that gave way with no thickness of its own', () => {
    expect(groupAt3(drilled(4), { method: 'poke', pokeCount: 1 })).toBe('someUnder');
    expect(groupAt3({ valueCm: inch(4), method: 'poke', pokeCount: 2 })).toBe('someUnder');
    expect(groupAt3(drilled(4), { method: 'measured', supportable: false })).toBe('someUnder');
    // Nobody gave these a thickness, and the heading speaks only of the ones given.
    expect(groupAt3(drilled(4), { method: 'poke', pokeCount: 6 })).toBe('gives');
    expect(groupAt3(drilled(4), { method: 'measured', supportable: true })).toBe('gives');
    // It gave its thickness. What it did is on the card, as the thin-ice mark.
    expect(groupAt3(drilled(4, { supportable: false }))).toBe('gives');
  });

  it('puts no figure at all last', () => {
    expect(filterGroupOf(report(), AT_LEAST_3)).toBe('leavesOut');
    expect(groupAt3()).toBe('leavesOut');
    expect(groupAt3({ method: 'poke', pokeCount: 1 })).toBe('leavesOut');
  });
});

describe('filterGroupOf: the other details', () => {
  it('asks whether the report gives the one asked for', () => {
    const cases: [FeedFilters, FilterableReport][] = [
      [{ qualityFloor: 'good' }, report({ skateQuality: 'good' })],
      [{ iceTypes: ['black_ice'] }, report({ iceTypes: ['black_ice'] })],
      [{ surfaceTags: ['glass'] }, report({ surfaceTags: ['glass'] })],
      [{ noSnow: true }, report({ snow: { coverage: 'none' } })],
      [{ noSnow: true }, report({ snow: { depthCm: 0 } })],
    ];
    for (const [filters, given] of cases) {
      expect(filterGroupOf(given, filters)).toBe('gives');
      expect(filterGroupOf(report(), filters)).toBe('leavesOut');
    }
  });

  it('takes only a report that says there was no snow for one', () => {
    const none = { coverage: 'none' as const };
    for (const over of [
      // A surface, or a word on how it skated, says nothing of snow.
      { surfaceTags: ['glass' as const] },
      { snow: { impediment: 'didnt_matter' as const } },
      { snow: { coverage: 'mostly' as const } },
      { snow: { depthCm: 3 } },
      // It says none, and then that there was some.
      { snow: { ...none, drifts: 'avoidable' as const } },
      { snow: { ...none, plowedPath: true } },
      { snow: none, sawSnow: true },
    ])
      expect(filterGroupOf(report(over), { noSnow: true })).toBe('leavesOut');
    expect(filterGroupOf(report({ snow: { ...none, drifts: 'none' } }), { noSnow: true })).toBe(
      'gives',
    );
  });

  it('needs every detail asked for, and a thin reading outranks one left out', () => {
    const both: FeedFilters = { ...AT_LEAST_3, qualityFloor: 'good' };
    const thick = { iceThickness: { readings: [drilled(3)] } };
    expect(filterGroupOf(report({ ...thick, skateQuality: 'great' }), both)).toBe('gives');
    expect(filterGroupOf(report(thick), both)).toBe('leavesOut');
    expect(filterGroupOf(report({ skateQuality: 'great' }), both)).toBe('leavesOut');
    expect(filterGroupOf(readings(drilled(3), drilled(1)), both)).toBe('someUnder');
  });

  it('makes no groups for what we know of every report', () => {
    expect(filtersGroup({})).toBe(false);
    expect(
      filtersGroup({
        radiusMinutes: 60,
        recencyHours: 24,
        weather: { thresholdF: 20, minNights: 3 },
        thicknessFloorCm: 0,
        iceTypes: [],
      }),
    ).toBe(false);
    expect(filtersGroup({ noSnow: true })).toBe(true);
  });
});

it('property: the first group never holds a reading that starts under the figure, nor one that gave way', () => {
  const cm = fc.double({ min: 0.5, max: 40, noNaN: true });
  const arbReading: fc.Arbitrary<FilterableReading> = fc.oneof(
    fc.record({ valueCm: cm, method: fc.constantFrom('measured', 'estimated', 'told') }),
    fc.tuple(cm, cm).map(([a, b]) => ({
      minCm: Math.min(a, b),
      maxCm: Math.max(a, b),
      method: 'estimated' as const,
    })),
    fc.record({ minCm: cm, method: fc.constant('told' as const) }),
    fc.record({ method: fc.constant('poke' as const), pokeCount: fc.integer({ min: 0, max: 9 }) }),
  );
  fc.assert(
    fc.property(fc.array(arbReading, { maxLength: 6 }), cm, (list, floor) => {
      const filters = { thicknessFloorCm: floor };
      const given = readings(...list);
      if (!matchesFilters(given, filters, ctx)) return;
      const fit = filterFitOf(given, filters);
      const under = list.filter(
        (r) => (r.valueCm ?? r.minCm ?? floor) < floor || (r.pokeCount ?? 9) <= 2,
      );
      if (fit.group === 'gives') expect(under).toEqual([]);
      // A card in the middle always says what put it there.
      expect(fit.group === 'someUnder').toBe(thicknessSpreadLine(fit) !== null);
      if (under.length === 0 && list.some((r) => r.valueCm ?? r.minCm))
        expect(fit.group).toBe('gives');
    }),
  );
});

describe('no heading claims more than the readings say', () => {
  const cm = fc.double({ min: 0.5, max: 40, noNaN: true });
  const method = fc.constantFrom('measured' as const, 'estimated' as const, 'told' as const);
  // Every shape a reading can be stored in: a figure, a range, *at least*, *up to*, pokes, held or not.
  const arbReading: fc.Arbitrary<FilterableReading> = fc
    .tuple(
      fc.oneof(
        fc.record({ valueCm: cm, method }),
        fc
          .tuple(cm, cm, method)
          .map(([a, b, how]) => ({ minCm: Math.min(a, b), maxCm: Math.max(a, b), method: how })),
        fc.record({ minCm: cm, method }),
        fc.record({ minCm: fc.constant(0), maxCm: cm, method }),
        fc.record({ method: fc.constant('poke' as const), pokeCount: fc.nat(9) }),
        fc.record({ method: fc.constant('poke' as const), pokeCount: fc.nat(9), valueCm: cm }),
        fc.record({ method }),
      ),
      fc.constantFrom(undefined, true, false),
    )
    .map(([r, supportable]) => (supportable === undefined ? r : { ...r, supportable }));
  // The thinnest and the thickest the ice can have been there, by what was said and nothing else.
  const given = (r: FilterableReading) => r.valueCm !== undefined || r.minCm !== undefined;
  const least = (r: FilterableReading) =>
    (r.pokeCount ?? 9) <= 2 || !given(r) ? 0 : (r.valueCm ?? r.minCm ?? 0);

  it('property: of thickness, in any shape it’s given', () => {
    fc.assert(
      fc.property(fc.array(arbReading, { maxLength: 5 }), cm, (list, thicknessFloorCm) => {
        const filters = { thicknessFloorCm };
        const report = readings(...list);
        const figured = list.filter(given);
        if (!matchesFilters(report, filters, ctx)) {
          // *No reading in it is known to reach it.*
          expect(figured.every((r) => (r.valueCm ?? r.minCm ?? 0) < thicknessFloorCm)).toBe(true);
          return;
        }
        const { group } = filterFitOf(report, filters);
        // *Every thickness given is 3 in or more*
        if (group === 'gives') {
          expect(figured.length).toBeGreaterThan(0);
          expect(figured.every((r) => least(r) >= thicknessFloorCm)).toBe(true);
        }
        // *Some readings are, or may be, under 3 in*
        if (group === 'someUnder') expect(list.some((r) => least(r) < thicknessFloorCm)).toBe(true);
        // *No thickness given*
        if (group === 'leavesOut') expect(figured).toEqual([]);
      }),
    );
  });

  it('property: a card never says “at least”, “up to” or a range as one figure', () => {
    fc.assert(
      fc.property(
        fc.array(arbReading, { minLength: 1, maxLength: 5 }),
        cm,
        fc.constantFrom<Units>('us', 'metric'),
        (list, thicknessFloorCm, units) => {
          const fit = filterFitOf(readings(...list), { thicknessFloorCm });
          const { thinnest } = fit;
          if (thinnest === undefined) return;
          const said = thicknessSpreadLine({ ...fit, thickest: undefined } as FilterFit, units);
          const { valueCm, minCm, maxCm, pokeCount } = thinnest;
          if (pokeCount !== undefined || (valueCm ?? minCm) === undefined) return;
          if (valueCm !== undefined) expect(said).not.toMatch(/at least|or more|up to|–| to /i);
          else if (maxCm === undefined) expect(said).toMatch(/at least|or more/i);
          else if (minCm === 0) expect(said).toMatch(/^(under|up to) /i);
        },
      ),
    );
  });

  it('property: of several details at once', () => {
    const arbReport = fc.record(
      {
        skateQuality: fc.constantFrom('poor' as const, 'good' as const, 'great' as const),
        iceTypes: fc.constantFrom([], ['black_ice' as const], ['white_ice' as const]),
        surfaceTags: fc.constantFrom([], ['glass' as const], ['smooth' as const]),
        iceThickness: fc.record({ readings: fc.array(arbReading, { maxLength: 3 }) }),
      },
      { requiredKeys: [] },
    );
    const arbFilters: fc.Arbitrary<FeedFilters> = fc.record(
      {
        qualityFloor: fc.constant('good' as const),
        iceTypes: fc.constant<IceType[]>(['black_ice']),
        surfaceTags: fc.constant<SurfaceTag[]>(['glass']),
        thicknessFloorCm: cm,
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(arbReport, arbFilters, (over, filters) => {
        const said = report(over as Partial<FilterableReport>);
        if (!filtersGroup(filters) || !matchesFilters(said, filters, ctx)) return;
        const group = filterGroupOf(said, filters);
        const figured = (said.iceThickness?.readings ?? []).filter(given);
        const floorCm = filters.thicknessFloorCm;
        const meets = [
          !filters.qualityFloor || ['good', 'great'].includes(said.skateQuality ?? ''),
          !filters.iceTypes || (said.iceTypes ?? []).includes('black_ice'),
          !filters.surfaceTags || (said.surfaceTags ?? []).includes('glass'),
          floorCm === undefined ||
            (figured.length > 0 && figured.every((r) => least(r) >= floorCm)),
        ];
        // *Matches your filters*, and *Missing something you asked for*.
        if (group === 'gives') expect(meets).not.toContain(false);
        if (group === 'leavesOut') expect(meets).toContain(false);
      }),
    );
  });
});

describe('the middle group’s line', () => {
  it('gives both figures and the thin one’s place', () => {
    const where = { words: 'by the inlet' };
    expect(lineAt3(drilled(3), drilled(1.75, { where }))).toBe('3 in, and 1.75 in “by the inlet”');
    expect(
      thicknessSpreadLine(filterFitOf(readings(drilled(3), drilled(1.75)), AT_LEAST_3), 'metric'),
    ).toBe('8 cm, and 4 cm');
  });

  it('never shows a figure on the other side of the one asked for than it was put', () => {
    const line = (floorCm: number, units: Units, ...list: FilterableReading[]) =>
      thicknessSpreadLine(filterFitOf(readings(...list), { thicknessFloorCm: floorCm }), units);
    // 3 in is 7.62 cm, which everywhere else is 8.
    expect(line(8, 'metric', drilled(4), drilled(3))).toBe('10 cm, and just under 8 cm');
    expect(line(8, 'metric', { minCm: inch(3), maxCm: inch(4), method: 'estimated' })).toBe(
      'Just under 8 to 10 cm (estimated)',
    );
    expect(line(8, 'metric', drilled(4), { minCm: inch(3), method: 'measured' })).toBe(
      '10 cm, and just under 8 cm or more',
    );
    // 8.255 is past 8.2, and 8 isn't.
    expect(line(8.2, 'metric', drilled(3.25), drilled(1))).toBe('Just over 8 cm, and 3 cm');
    // 7 cm is 2.76 in, which is said as 3.
    const cm = (valueCm: number) => ({ valueCm, method: 'measured' as const });
    expect(line(inch(3), 'us', cm(10), cm(7))).toBe('4 in, and just under 3 in');
    // As it was typed, it's on its own side already.
    expect(line(8, 'metric', cm(8), cm(7.5))).toBe('8 cm, and 7.5 cm');
  });

  it('property: a converted figure is on the side of the line it was put on', () => {
    const cm = fc.double({ min: 0.5, max: 40, noNaN: true });
    fc.assert(
      fc.property(cm, cm, fc.constantFrom<Units>('us', 'metric'), (valueCm, floorCm, units) => {
        const said = formatThickness({ valueCm }, units, floorCm) ?? '';
        const n = Number(/[\d.]+/.exec(said)?.[0]);
        const line = thicknessFloorShown(floorCm, units) ?? 0;
        if (said.startsWith('just under')) expect(valueCm).toBeLessThan(floorCm);
        else if (said.startsWith('just over')) {
          if (n >= line) expect(valueCm).toBeGreaterThanOrEqual(floorCm);
        } else if (!said.startsWith('under') && n !== line)
          expect(n > line).toBe(valueCm >= floorCm);
        // Nothing else about it changes: without a line it's what it is everywhere.
        expect(formatThickness({ valueCm }, units)).not.toMatch(/just under/);
      }),
    );
  });

  it('says where, as a person would', () => {
    const at = (where: FilterableReading['where'], axisDeg?: number | null) =>
      filterFitOf(readings(drilled(4), drilled(1, where ? { where } : {})), AT_LEAST_3, {
        bayNames: { bay: 'Malletts Bay' },
        ...(axisDeg !== undefined ? { axisDeg } : {}),
      }).thinnest?.place;
    const coord = { lat: 44, lng: -72 };
    expect(at(undefined)).toBeUndefined();
    expect(at({ extent: 'whole' })).toBeUndefined();
    expect(at({ sector: 'N' })).toBe('at the north end');
    expect(at({ sector: 'E' })).toBe('on the east side');
    expect(at({ sector: 'NE' }, 0)).toBe('in the northeast corner');
    // The northwest of a lake that runs northeast is its long side.
    expect(at({ sector: 'NW' }, 45)).toBe('on the northwest side');
    expect(at({ sector: 'middle' })).toBe('in the middle');
    expect(at({ sector: 'near_shore' })).toBe('near shore');
    expect(at({ sector: 'mouth', subAreaId: 'bay' })).toBe('at the mouth of Malletts Bay');
    expect(at({ subAreaId: 'bay' })).toBe('in Malletts Bay');
    expect(at({ subAreaId: 'gone' })).toBeUndefined();
    expect(at({ point: { coord, radiusMeters: 50, name: 'Apple Island' } })).toBe(
      'near Apple Island',
    );
    expect(at({ point: { coord, radiusMeters: 50 } })).toBe('at one spot');
    expect(at({ subAreaId: 'bay', point: { coord, radiusMeters: 50 } })).toBe(
      'in Malletts Bay, at one spot',
    );
    // The word before it is the part's own, whatever the landmark or their words go on to say.
    expect(at({ sector: 'middle', words: 'toward the north end' })).toBe(
      'in the middle: “toward the north end”',
    );
    const point = { coord, radiusMeters: 50, name: 'Land’s End' };
    expect(at({ sector: 'E', point })).toBe('on the east side near Land’s End');
    expect(at({ sector: 'NE', words: 'past the west side' }, 0)).toBe(
      'in the northeast corner: “past the west side”',
    );
  });

  it('puts a marked reading with no words at one spot', () => {
    const fit = filterFitOf(
      readings(drilled(4), drilled(1, { coord: { lat: 1, lng: 1 } })),
      AT_LEAST_3,
    );
    expect(fit.thinnest?.place).toBe('at one spot');
  });

  it('never takes a guess or a secondhand figure for a measurement', () => {
    expect(lineAt3(drilled(4, { method: 'estimated' }), drilled(2, { method: 'told' }))).toBe(
      'About 4 in (estimated), and 2 in (told by someone else)',
    );
    expect(lineAt3({ valueCm: inch(4) }, drilled(2))).toBe('About 4 in (estimated), and 2 in');
    expect(lineAt3(drilled(2, { method: 'estimated' }))).toBe('About 2 in (estimated)');
  });

  it('says a range, an “at least”, pokes and a spot that didn’t hold for what they are', () => {
    expect(lineAt3({ minCm: inch(2), maxCm: inch(4), method: 'measured' })).toBe('2–4 in');
    expect(lineAt3({ minCm: inch(2), method: 'measured' })).toBe('At least 2 in');
    expect(lineAt3(drilled(4), { method: 'poke', pokeCount: 1 })).toBe(
      '4 in, and through in 1 poke',
    );
    expect(lineAt3(drilled(4), { method: 'poke', pokeCount: 2 }, drilled(2))).toBe(
      '4 in, and through in 2 pokes',
    );
    expect(lineAt3(drilled(4), { method: 'poke', pokeCount: 0 })).toBe(
      '4 in, and through without a poke',
    );
    expect(lineAt3(drilled(4), { method: 'told', supportable: false })).toBe(
      '4 in, and a spot that didn’t hold (told by someone else)',
    );
    expect(lineAt3(drilled(4), { method: 'measured', supportable: false })).toBe(
      '4 in, and a spot that didn’t hold',
    );
  });

  it('says a thickness with only a top for one, and never as if it started at nothing', () => {
    const upTo = (n: number) => ({ minCm: 0, maxCm: inch(n), method: 'measured' as const });
    expect(groupAt3(upTo(4))).toBe('someUnder');
    expect(groupAt3(drilled(4), upTo(6))).toBe('someUnder');
    // *At most 4* may be 4.
    expect(lineAt3(upTo(4))).toBe('Up to 4 in');
    expect(lineAt3(drilled(4), upTo(2))).toBe('4 in, and up to 2 in');
    const at8 = filterFitOf(readings(drilled(4), upTo(3)), { thicknessFloorCm: 8 });
    expect(thicknessSpreadLine(at8, 'metric')).toBe('10 cm, and up to just under 8 cm');
    // Less than the smallest step says its own *under*.
    const hair = { minCm: 0, maxCm: 0.3, method: 'measured' as const };
    expect(lineAt3(drilled(4), hair)).toBe('4 in, and under 0.25 in');
  });

  it('keeps a top as it was typed, and the quick row’s “Under 2″” as it reads there', () => {
    const typed = (high: string, maxCm: number, unit: 'in' | 'cm' = 'in') => ({
      minCm: 0,
      maxCm,
      method: 'measured' as const,
      asTyped: { unit, low: '0', high },
    });
    expect(lineAt3(typed('3 1/2', inch(3.5)))).toBe('Up to 3 1/2 in');
    expect(lineAt3(drilled(4), typed('1½', inch(1.5)))).toBe('4 in, and up to 1½ in');
    const metric = (r: FilterableReading) =>
      thicknessSpreadLine(filterFitOf(readings(r), { thicknessFloorCm: 8 }), 'metric');
    expect(metric(typed('9,5', 9.5, 'cm'))).toBe('Up to 9.5 cm');
    // In the other unit, the figure the rest of the card has for it.
    expect(metric(typed('4', inch(4)))).toBe('Up to 10 cm');
    expect(lineAt3(drilled(4), thicknessBandReading('under_2'))).toBe(
      '4 in, and under 2 in (estimated)',
    );
    expect(lineAt3(drilled(4), { ...typed('2', inch(2)), method: 'estimated' as const })).toBe(
      '4 in, and up to 2 in (estimated)',
    );
  });

  it('property: a top alone is said as typed, or as a card converts it, and with no other figure', () => {
    const whole = fc.integer({ min: 3, max: 30 });
    const text = fc.oneof(
      whole.map((n) => [`${n}`, n] as const),
      fc
        .tuple(whole, fc.constantFrom(['1/2', 0.5], ['1/4', 0.25], ['7/8', 0.875]))
        .map(([n, [part, size]]) => [`${n} ${part}`, n + (size as number)] as const),
      fc.integer({ min: 31, max: 300 }).map((n) => [`${n / 10}`, n / 10] as const),
    );
    fc.assert(
      fc.property(
        text,
        fc.constantFrom('in' as const, 'cm' as const),
        fc.constantFrom('us' as const, 'metric' as const),
        ([high, n], unit, units) => {
          const maxCm = unit === 'in' ? inch(n) : n;
          const reading = {
            minCm: 0,
            maxCm,
            method: 'measured' as const,
            asTyped: { unit, low: '0', high },
          };
          const line = thicknessSpreadLine({ group: 'someUnder', thinnest: reading }, units);
          const shown =
            (unit === 'cm') === (units === 'metric')
              ? high
              : formatThickness({ valueCm: maxCm, asTyped: { unit, low: high } }, units)?.replace(
                  /″| cm/,
                  '',
                );
          expect(line).toBe(`Up to ${shown} ${units === 'metric' ? 'cm' : 'in'}`);
        },
      ),
    );
  });

  it('takes the thickest and the thinnest of several', () => {
    expect(lineAt3(drilled(3), drilled(2), drilled(5), drilled(1.5))).toBe('5 in, and 1.5 in');
  });
});

describe('filterGroupHeadings', () => {
  const labels = (filters: FeedFilters, units?: 'us' | 'metric') =>
    filterGroupHeadings(filters, units).map((h) => h.label);

  it('names the one detail asked for, in the reader’s units', () => {
    expect(labels({})).toEqual([]);
    expect(labels({ radiusMinutes: 60 })).toEqual([]);
    expect(labels(AT_LEAST_3)).toEqual([
      'Every thickness given is 3 in or more',
      'Some readings are, or may be, under 3 in',
      'No thickness given',
    ]);
    expect(labels({ thicknessFloorCm: 8 }, 'metric')[1]).toBe(
      'Some readings are, or may be, under 8 cm',
    );
    expect(labels({ qualityFloor: 'good' })).toEqual(['Rated good or better', 'No quality given']);
    expect(labels({ qualityFloor: 'great' })[0]).toBe('Rated great');
    expect(labels({ iceTypes: ['black_ice'] })).toEqual([
      'Black ice reported',
      'No ice type given',
    ]);
    expect(labels({ surfaceTags: ['glass', 'smooth'] })).toEqual([
      'Glass or smooth reported',
      'No surface given',
    ]);
    expect(labels({ noSnow: true })).toEqual([
      'Reported with no snow',
      'Some snow, or snow not mentioned',
    ]);
  });

  it('has one plain heading for several', () => {
    expect(labels({ iceTypes: ['black_ice'], surfaceTags: ['glass'] })).toEqual([
      'Matches your filters',
      'Missing something you asked for',
    ]);
    expect(labels({ ...AT_LEAST_3, qualityFloor: 'good' })).toEqual([
      'Matches your filters',
      'Some readings are, or may be, under 3 in',
      'Missing something you asked for',
    ]);
  });

  it('never says the ice is good for anything (D3)', () => {
    const all = [
      AT_LEAST_3,
      { qualityFloor: 'good' as const },
      { iceTypes: ['black_ice' as const] },
      { surfaceTags: ['glass' as const] },
      { noSnow: true },
      { ...AT_LEAST_3, noSnow: true },
    ].flatMap((f) => labels(f));
    for (const label of all)
      expect(label).not.toMatch(/\b(safe|safer|skateable|hold|holds|enough|solid|clear|best)\b/i);
  });
});

const card = (reportId: string, over: Partial<FeedCardData> = {}): FeedCardData =>
  ({
    reportId,
    bodyName: 'Lake Morey',
    skateEndTime: 0,
    iceTypes: [],
    surfaceTags: [],
    photoThumbUrls: [],
    author: { username: 'a', displayName: 'A' },
    ...over,
  }) as unknown as FeedCardData;

describe('postInGroup', () => {
  const post = {
    postId: 'p',
    latestSkateEndTime: 0,
    author: { username: 'a', displayName: 'A' },
    omittedCount: 0,
    reports: [
      card('thick', { filterFit: { group: 'gives' } }),
      card('quiet', { filterFit: { group: 'leavesOut' } }),
      card('quiet two', { filterFit: { group: 'leavesOut' } }),
    ],
  } as unknown as PostCardData;

  it('splits a post by its lakes, and each part says there are more', () => {
    const first = postInGroup(post, 'gives') as PostCardData;
    expect(first.reports.map((r) => r.reportId)).toEqual(['thick']);
    expect(buildPostCardView(first, 0)).toMatchObject({
      hasHeader: true,
      elsewhereLabel: '2 more lakes from this post under another heading',
    });
    const last = postInGroup(post, 'leavesOut') as PostCardData;
    expect(last.reports.map((r) => r.reportId)).toEqual(['quiet', 'quiet two']);
    expect(buildPostCardView(last, 0).elsewhereLabel).toBe(
      '1 more lake from this post under another heading',
    );
    expect(postInGroup(post, 'someUnder')).toBeNull();
    // Nobody said where this one goes, so it's under no heading.
    const unsaid = { ...post, reports: [card('old-server')] };
    for (const group of FILTER_GROUPS) expect(postInGroup(unsaid, group)).toBeNull();
  });

  it('leaves a post that’s all in one group as it was', () => {
    const whole = { ...post, reports: post.reports.slice(1) };
    expect(postInGroup(whole, 'leavesOut')).toBe(whole);
    expect(buildPostCardView(whole, 0).elsewhereLabel).toBeNull();
  });
});

it('a card carries the line in the reader’s units, and only in the middle group', () => {
  const fit = filterFitOf(readings(drilled(3), drilled(1.75)), AT_LEAST_3);
  expect(buildFeedCardView(card('r', { filterFit: fit }), 0).thicknessSpread).toBe(
    '3 in, and 1.75 in',
  );
  expect(buildFeedCardView(card('r', { filterFit: fit }), 0, 'metric').thicknessSpread).toBe(
    '8 cm, and 4 cm',
  );
  // A server that doesn't send the figure asked for gives the two as they are everywhere.
  const { floorCm: _floor, ...plain } = fit;
  expect(thicknessSpreadLine(plain)).toBe('3 in, and 1.75 in');
  expect(buildFeedCardView(card('r'), 0).thicknessSpread).toBeNull();
});

describe('warningsBelow', () => {
  it('counts each warned report once and says what of', () => {
    expect(warningsBelow([card('a'), card('b')])).toBeNull();
    expect(warningsBelow([card('a'), card('b', { suitability: 'dont_go' })])).toEqual({
      count: 1,
      line: '1 report further down has a warning: Don’t go.',
      firstReportId: 'b',
    });
    const thinIce = { underTwo: true, throughout: true, found: '1″' };
    expect(
      warningsBelow([
        card('a', { suitability: 'dont_go', thinIce }),
        card('b', { wentThrough: true }),
      ])?.line,
    ).toBe(
      '2 reports further down have a warning: someone through the ice, Don’t go and thin ice.',
    );
    // Thin ice its author only marked on the map is thin ice here too (D655).
    expect(warningsBelow([card('a', { thinIceMarked: true })])?.line).toBe(
      '1 report further down has a warning: thin ice.',
    );
  });
});

describe('leftOutByThickness', () => {
  it('is a report only its thickness kept out', () => {
    const at5: FeedFilters = { thicknessFloorCm: inch(5), qualityFloor: 'good' };
    const out = (given: FilterableReport, filters = at5) => leftOutByThickness(given, filters, ctx);
    expect(out(readings(drilled(2), drilled(4)))).toBe(true);
    expect(out(readings(drilled(5)))).toBe(false);
    expect(out(report())).toBe(false);
    expect(out({ ...readings(drilled(2)), skateQuality: 'poor' })).toBe(false);
    expect(out(readings(drilled(2)), { qualityFloor: 'good' })).toBe(false);
  });
});

describe('withUsableRadius', () => {
  const filters: FeedFilters = { radiusMinutes: 60, qualityFloor: 'good' };
  it('lets go of a drive time with nowhere to start, and of nothing else', () => {
    expect(withUsableRadius(filters, undefined)).toEqual({ qualityFloor: 'good' });
    expect(withUsableRadius(filters, { lat: 44, lng: -72 })).toBe(filters);
    const none: FeedFilters = { qualityFloor: 'good' };
    expect(withUsableRadius(none, undefined)).toBe(none);
  });

  it('isn’t asked for with nowhere to start, and is until we know there’s nowhere', () => {
    const coord = { lat: 44, lng: -72 };
    const now = Date.UTC(2027, 0, 1);
    const until = now + 1;
    expect(filtersToAsk(filters, {}, now)).toEqual({
      asked: { qualityFloor: 'good' },
      homeUnset: true,
    });
    for (const profile of [undefined, null, { homeCoord: coord }, { travelBase: { coord, until } }])
      expect(filtersToAsk(filters, profile, now)).toEqual({ asked: filters, homeUnset: false });
    // A trip that's over is nowhere.
    expect(filtersToAsk(filters, { travelBase: { coord, until } }, until + 1).homeUnset).toBe(true);
  });
});
