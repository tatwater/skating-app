import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildFeedCardView, type FeedCardData } from './feed';
import { filterFitOf } from './filterGroups';
import type { ThicknessReading } from './reportView';
import { thicknessForCard, thicknessFoundOf, thicknessLabels } from './thicknessFound';
import { thinIceOf, warnedReading } from './thinIce';
import { THICKNESS_METHODS } from './types';
import { inchesToCm } from './units';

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
      '4″ · measured once',
      '2 pokes · one poke test',
    ]);
    // A spot that gave way with no figure is the warning; the four inches are somewhere else.
    expect(card([{ method: 'estimated', supportable: false }, inches(4)])).toEqual([
      '4″ · measured once',
    ]);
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
          expect(card.thicknessLabels).toEqual(thinIce && !more ? [] : labels);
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
});
