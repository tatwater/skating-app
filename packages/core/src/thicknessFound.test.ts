import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildFeedCardView, type FeedCardData } from './feed';
import { filterFitOf } from './filterGroups';
import type { ThicknessReading } from './reportView';
import {
  thicknessCountLine,
  thicknessForCard,
  thicknessFoundOf,
  thicknessLabels,
} from './thicknessFound';
import { thicknessReadingLine, thinIceOf, warnedReading } from './thinIce';
import { THICKNESS_METHODS } from './types';
import { inchesToCm } from './units';
import type { Where } from './where';

const inches = (n: number, method: ThicknessReading['method'] = 'measured'): ThicknessReading => ({
  method,
  valueCm: inchesToCm(n),
});
const says = (readings: ThicknessReading[], units: 'us' | 'metric' = 'us') =>
  thicknessLabels(thicknessFoundOf({ readings }), units);

describe('the thickness on a card', () => {
  it('says the figure, how it was found and how few times', () => {
    expect(says([inches(3)])).toEqual(['3″ · measured once']);
    expect(says([inches(3), inches(4), inches(3.5)])).toEqual(['3–4″ · 3 measurements']);
    expect(says([inches(3), inches(3)])).toEqual(['3″ · 2 measurements']);
    expect(says([inches(3, 'estimated')])).toEqual(['about 3″ · estimated']);
    expect(says([inches(3, 'estimated'), inches(5, 'estimated')])).toEqual([
      'about 3–5″ · 2 estimates',
    ]);
    expect(says([inches(3, 'told')])).toEqual(['3″ · told by someone else']);
    expect(says([inches(3, 'told'), inches(4, 'told')])).toEqual(['3–4″ · 2 told by someone else']);
  });

  it('keeps a guess apart from a measurement', () => {
    expect(says([inches(8, 'estimated'), inches(3), inches(4)])).toEqual([
      '3–4″ · 2 measurements',
      'about 8″ · estimated',
    ]);
  });

  it('says a pole’s pokes, and a figure beside them only where there is no count', () => {
    expect(says([{ method: 'poke', pokeCount: 4, valueCm: inchesToCm(6) }])).toEqual([
      '4 pokes · one poke test',
    ]);
    expect(
      says([
        { method: 'poke', pokeCount: 3 },
        { method: 'poke', pokeCount: 6 },
      ]),
    ).toEqual(['3–6 pokes · 2 poke tests']);
    expect(says([inches(5, 'poke')])).toEqual(['about 5″ · one poke test']);
    // One with no count isn't counted among those that have one, nor is its figure lost.
    expect(says([{ method: 'poke', pokeCount: 5 }, inches(4, 'poke')])).toEqual([
      '5 pokes · one poke test',
      'about 4″ · one poke test',
    ]);
  });

  it('gives no top to what was only ever *at least*', () => {
    expect(says([{ method: 'measured', minCm: inchesToCm(4) }])).toEqual(['4″+ · measured once']);
    expect(says([{ method: 'measured', minCm: inchesToCm(4) }, inches(3)])).toEqual([
      '3″+ · 2 measurements',
    ]);
  });

  it('is in the reader’s units, and as it was typed in its own', () => {
    expect(says([inches(3)], 'metric')).toEqual(['8 cm · measured once']);
    const half: ThicknessReading = {
      method: 'measured',
      valueCm: inchesToCm(3.5),
      asTyped: { unit: 'in', low: '3 1/2' },
    };
    expect(says([half])).toEqual(['3 1/2″ · measured once']);
    expect(says([half, { ...inches(4), asTyped: { unit: 'in', low: '4' } }])).toEqual([
      '3 1/2–4″ · 2 measurements',
    ]);
    // Typed in two units, it's converted rather than said in one of them.
    expect(
      says([half, { method: 'measured', valueCm: 12, asTyped: { unit: 'cm', low: '12' } }]),
    ).toHaveLength(1);
  });

  it('says nothing where nothing was found, that a spot held included', () => {
    expect(thicknessFoundOf(undefined)).toEqual([]);
    expect(says([])).toEqual([]);
    expect(says([{ method: 'estimated', supportable: true }])).toEqual([]);
    expect(thicknessLabels(undefined)).toEqual([]);
    expect(thicknessLabels([{ method: 'measured', count: 1 }])).toEqual([]);
  });

  it('beside the thin-ice warning says all that was found, and nothing where the warning has it all', () => {
    const card = (readings: ThicknessReading[]) => thicknessLabels(thicknessForCard({ readings }));
    expect(card([inches(1.5), inches(4), inches(3)])).toEqual(['1.5–4″ · 3 measurements']);
    expect(card([inches(1.5), inches(1.5)])).toEqual(['1.5″ · 2 measurements']);
    expect(card([inches(1.5), inches(8, 'estimated')])).toEqual([
      '1.5″ · measured once',
      'about 8″ · estimated',
    ]);
    expect(card([{ method: 'poke', pokeCount: 2 }, inches(4)])).toEqual([
      '2 pokes · one poke test',
      '4″ · measured once',
    ]);
    // The way the warned-of one was found is first, whatever usually is.
    expect(card([inches(4), inches(1.5, 'estimated')])).toEqual([
      'about 1.5″ · estimated',
      '4″ · measured once',
    ]);
    // A spot that gave way with no figure is the warning, and the four inches would stand for the lake.
    expect(card([{ method: 'estimated', supportable: false }, inches(4)])).toEqual([]);
    // One reading, whatever the warning said of it, and with a spot that only held.
    expect(card([inches(1.5)])).toEqual([]);
    expect(card([{ ...inches(4), supportable: false }])).toEqual([]);
    expect(card([{ method: 'poke', pokeCount: 1, valueCm: inchesToCm(4) }])).toEqual([]);
    expect(card([inches(1.5), { method: 'estimated', supportable: true }])).toEqual([]);
    expect(thicknessForCard(undefined)).toEqual([]);
    // No warning, nothing held back.
    expect(card([inches(3)])).toEqual(['3″ · measured once']);
  });

  const reading = fc.record(
    {
      method: fc.constantFrom(...THICKNESS_METHODS),
      valueCm: fc.double({ min: 0, max: 120, noNaN: true }),
      pokeCount: fc.integer({ min: 0, max: 30 }),
      supportable: fc.boolean(),
    },
    { requiredKeys: ['method'] },
  );

  it('never calls ice good, never mixes two ways of checking, and never only repeats the warning', () => {
    fc.assert(
      fc.property(
        fc.array(reading, { maxLength: 8 }),
        fc.constantFrom('us' as const, 'metric' as const),
        (readings, units) => {
          const thicknessFound = thicknessFoundOf({ readings });
          const labels = thicknessLabels(thicknessFound, units);
          for (const label of labels)
            expect(label).not.toMatch(/safe|solid|good|enough|ok\b|fine|thick\b|strong|held/i);
          // A way has one chip, and a pole's counted tests have their own.
          const ways = thicknessFound.map((f) => `${f.method} ${f.pokes !== undefined}`);
          expect(new Set(ways).size).toBe(ways.length);
          for (const { method, count, figure, pokes } of thicknessFound) {
            const counted = (r: (typeof readings)[number]) =>
              method === 'poke' && r.pokeCount !== undefined;
            const mine = readings.filter(
              (r) =>
                r.method === method &&
                (pokes !== undefined ? counted(r) : !counted(r) && r.valueCm !== undefined),
            );
            expect(count).toBe(mine.length);
            // The thinnest found that way leads, and nothing thicker than was found is said.
            const values = mine.flatMap((r) => r.valueCm ?? []);
            if (pokes === undefined) {
              expect(figure?.valueCm ?? figure?.minCm).toBe(Math.min(...values));
              expect(figure?.valueCm ?? figure?.maxCm).toBe(Math.max(...values));
            }
          }
          const thinIce = thinIceOf({ readings });
          const card = buildFeedCardView(
            {
              iceTypes: [],
              surfaceTags: [],
              bodyName: 'Goose Pond',
              skateEndTime: 0,
              photoThumbUrls: [],
              thicknessFound: thicknessForCard({ readings }),
              ...(thinIce ? { thinIce } : {}),
            } as unknown as FeedCardData,
            1,
            units,
          );
          // All of it or none, and none only where the warning is the whole of it: a thicker figure is
          // never left beside a warning without the thin one it was found with.
          const warned = warnedReading({ readings });
          expect(warned !== undefined).toBe(thinIce !== null);
          const others = readings.filter((r) => r !== warned);
          const more = thicknessFoundOf({ readings: others }).length > 0;
          const own = thicknessLabels(
            thicknessFoundOf({ readings: warned ? [warned] : [] }),
            units,
          );
          const alone = warned !== undefined && (!more || own.length === 0);
          expect([...card.thicknessLabels].sort()).toEqual(alone ? [] : [...labels].sort());
          // And the way the warned-of one was found is first.
          if (warned !== undefined && !alone)
            expect(thicknessForCard({ readings })[0]?.method).toBe(warned.method);
          expect(card.thinIceLabel === null).toBe(thinIce === null);
        },
      ),
    );
  });

  it('isn’t beside a thin ice mark with no figure either, or it would read as that ice’s', () => {
    const card = (over: object) =>
      buildFeedCardView(
        {
          iceTypes: [],
          surfaceTags: [],
          bodyName: 'Goose Pond',
          skateEndTime: 0,
          photoThumbUrls: [],
          thicknessFound: [{ method: 'measured', count: 1, figure: { valueCm: 12.7 } }],
          ...over,
        } as unknown as FeedCardData,
        1,
      );
    expect(card({}).thicknessLabels).toEqual(['5″ · measured once']);
    expect(card({ thinIceMarked: true })).toMatchObject({
      thinIceLabel: 'Thin ice marked',
      thicknessLabels: [],
    });
  });

  it('isn’t said again where the filter’s own line gives the thinnest and the thickest (D676)', () => {
    const readings = [inches(4), inches(1.5), inches(3)];
    const report = { iceThickness: { readings }, skateEndTime: 0, iceTypes: [], surfaceTags: [] };
    const card = (floor: number | undefined) =>
      buildFeedCardView(
        {
          iceTypes: [],
          surfaceTags: [],
          bodyName: 'Goose Pond',
          skateEndTime: 0,
          photoThumbUrls: [],
          thicknessFound: thicknessForCard({ readings }),
          thinIce: thinIceOf({ readings }),
          ...(floor === undefined
            ? {}
            : { filterFit: filterFitOf(report, { thicknessFloorCm: inchesToCm(floor) }) }),
        } as unknown as FeedCardData,
        1,
      );
    const range = ['1.5–4″ · 3 measurements'];
    expect(card(undefined)).toMatchObject({
      thinIceLabel: 'Thin ice: 1.5″',
      thicknessLabels: range,
      thicknessSpread: null,
    });
    expect(card(3)).toMatchObject({
      thinIceLabel: 'Thin ice: 1.5″',
      thicknessLabels: [],
      thicknessSpread: '4 in, and 1.5 in',
    });
    // Every reading reaches what was asked: no line, so the range is there.
    expect(card(1)).toMatchObject({ thicknessLabels: range, thicknessSpread: null });
  });

  it('has the same figure in the chip, in the filter’s line and on the report opened from it (D715)', () => {
    // 3″ is 7.62 cm, which is 8 until somebody asks for at least 8.
    const readings = [inches(3)];
    const report = { iceThickness: { readings }, skateEndTime: 0, iceTypes: [], surfaceTags: [] };
    const all = (thicknessFloorCm?: number) => {
      const view = buildFeedCardView(
        {
          iceTypes: [],
          surfaceTags: [],
          bodyName: 'Goose Pond',
          skateEndTime: 0,
          photoThumbUrls: [],
          thicknessFound: thicknessForCard({ readings }),
          ...(thicknessFloorCm ? { filterFit: filterFitOf(report, { thicknessFloorCm }) } : {}),
        } as unknown as FeedCardData,
        1,
        'metric',
      );
      const page = thicknessReadingLine(
        inches(3),
        undefined,
        'metric',
        undefined,
        undefined,
        thicknessFloorCm,
      );
      return [view.thicknessLabels, view.thicknessSpread, page];
    };
    expect(all()).toEqual([['8 cm · measured once'], null, '8 cm (measured)']);
    expect(all(8)).toEqual([
      ['just under 8 cm · measured once'],
      'Just under 8 cm',
      'just under 8 cm (measured)',
    ]);
    // And on its own side where it does get there.
    expect(all(7.6)).toEqual([['8 cm · measured once'], null, '8 cm (measured)']);
  });
});

describe('what stands under a report’s readings', () => {
  type Placed = ThicknessReading & { where?: Where };
  const tap: Where = { point: { coord: { lat: 44, lng: -72 }, radiusMeters: 50 } };
  const spot = (supportable: boolean, where?: Where): Placed => ({
    method: 'estimated',
    supportable,
    ...(where ? { where } : {}),
  });
  /** The readings as a report lists them, then the line under them. */
  const block = (readings: Placed[], scope?: 'everywhere_tested' | 'at_spot') => [
    ...readings.flatMap((r) => thicknessReadingLine(r) ?? []),
    thicknessCountLine({ readings, ...(scope ? { scope } : {}) }),
  ];

  it('says how few there were, in the words of a card', () => {
    expect(block([inches(3)])).toEqual(['3″ (measured)', 'Measured once']);
    expect(block([inches(3, 'estimated')])).toEqual(['about 3″ (estimated)', 'Estimated']);
    expect(block([inches(3), inches(3.5), inches(4)]).at(-1)).toBe('3 measurements');
    expect(block([inches(4), inches(5, 'estimated')]).at(-1)).toBe('1 measurement, 1 estimate');
    expect(block([{ method: 'poke', pokeCount: 2 }])).toEqual([
      '2 pokes (poke test)',
      'One poke test',
    ]);
    expect(block([inches(3, 'told')]).at(-1)).toBe('Told by someone else');
    expect(block([inches(3, 'told'), inches(4), inches(5)]).at(-1)).toBe(
      '2 measurements, 1 told by someone else',
    );
  });

  it('says it once, however the readings were put on the map', () => {
    const at = (n: number): Placed => ({ ...inches(n), where: tap });
    expect(block([at(3), at(3.5), at(4)])).toEqual([
      '3″ (measured)',
      '3.5″ (measured)',
      '4″ (measured)',
      '3 measurements',
    ]);
    expect(block([at(1.5)], 'at_spot')).toEqual(['1.5″ (measured)', 'Measured once']);
    // The lines over it have said where.
    const [north, south]: Where[] = [{ sector: 'N' }, { sector: 'S' }];
    expect(
      block([
        { ...inches(1.5), where: north as Where },
        { ...inches(4), where: south as Where },
      ]),
    ).toEqual(['1.5″ (measured), north end', '4″ (measured), south end', '2 measurements']);
  });

  it('a mark in a bay is said to be one spot by its own line, and never again under it', () => {
    const names = { mill: 'Mill Cove' };
    const mill = (lat: number): Where => ({
      subAreaId: 'mill',
      point: { coord: { lat, lng: -72 }, radiusMeters: 75 },
    });
    const inMill = (readings: Placed[]) => [
      ...readings.flatMap((r) => thicknessReadingLine(r, names) ?? []),
      thicknessCountLine({ readings }, names),
    ];
    expect(inMill([{ ...inches(3), where: mill(44) }])).toEqual([
      '3″ (measured), Mill Cove, at one spot',
      'Measured once',
    ]);
    expect(
      inMill([
        { ...inches(3), where: mill(44) },
        { ...inches(4), where: mill(44.01) },
      ]),
    ).toEqual([
      '3″ (measured), Mill Cove, at one spot',
      '4″ (measured), Mill Cove, at one spot',
      '2 measurements',
    ]);
    expect(inMill([spot(true, mill(44))])).toEqual(['Held, Mill Cove, at one spot', null]);
    expect(inMill([spot(true, mill(44)), spot(false, mill(44.01))]).at(-1)).toBe('2 spots');
    // The bay alone doesn't say it, so the line under it still does.
    expect(inMill([spot(true, { subAreaId: 'mill' })])).toEqual(['Held, Mill Cove', 'One spot']);
  });

  it('counts a spot that held or didn’t as a spot, never as a guess at a thickness', () => {
    expect(block([spot(false, tap)])).toEqual(['Didn’t hold', 'One spot']);
    expect(block([inches(5), spot(true), spot(false)]).at(-1)).toBe('1 measurement, 2 spots');
    expect(block([spot(true), spot(true)], 'everywhere_tested').at(-1)).toBe('2 spots');
  });

  it('says what the author said of all of them, where no line over it says where', () => {
    const three = [inches(3), inches(3.5), inches(4)];
    expect(block(three, 'at_spot').at(-1)).toBe('3 measurements, all in one place');
    expect(block(three, 'everywhere_tested').at(-1)).toBe('3 measurements, everywhere they tested');
    // One range for all they drilled is not one hole.
    const range: Placed = { method: 'measured', minCm: 7.62, maxCm: 10.16 };
    expect(block([range], 'everywhere_tested').at(-1)).toBe(
      '1 measurement, everywhere they tested',
    );
    expect(block([inches(3), { ...inches(4), where: { sector: 'N' } }], 'at_spot').at(-1)).toBe(
      '2 measurements',
    );
    // They didn't test the one somebody told them of.
    expect(block([inches(3), inches(4, 'told')], 'everywhere_tested').at(-1)).toBe(
      '1 measurement, 1 told by someone else',
    );
  });

  it('is nothing with nothing found', () => {
    expect(thicknessCountLine(undefined)).toBeNull();
    expect(thicknessCountLine({ readings: [] })).toBeNull();
    expect(thicknessCountLine({ readings: [{ method: 'measured' }], scope: 'at_spot' })).toBeNull();
  });

  it('always counts every reading that is listed, repeats none of them and calls none of it good', () => {
    const where = fc.constantFrom<Where>(tap, { sector: 'N' }, { subAreaId: 'x' }, {});
    const placed = fc.record(
      {
        method: fc.constantFrom(...THICKNESS_METHODS),
        valueCm: fc.double({ min: 0, max: 120, noNaN: true }),
        pokeCount: fc.integer({ min: 0, max: 30 }),
        supportable: fc.boolean(),
        where,
      },
      { requiredKeys: ['method'] },
    );
    fc.assert(
      fc.property(
        fc.array(placed, { maxLength: 8 }),
        fc.constantFrom(undefined, 'at_spot' as const, 'everywhere_tested' as const),
        (readings, scope) => {
          const lines = readings.flatMap((r) => thicknessReadingLine(r) ?? []);
          const line = thicknessCountLine({ readings, ...(scope ? { scope } : {}) });
          expect(line === null).toBe(lines.length === 0);
          if (line === null) return;
          expect(lines).not.toContain(line);
          expect(lines.join()).not.toMatch(/once|one record/);
          const counted = [...line.matchAll(/\d+/g)].reduce((n, [d]) => n + Number(d), 0);
          expect(counted || 1).toBe(lines.length);
          expect(line).not.toMatch(/safe|solid|good|enough|ok\b|fine|thick\b|strong|only|just/i);
        },
      ),
    );
  });
});
