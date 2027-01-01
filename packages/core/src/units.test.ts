import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aboutLength,
  cmToInches,
  cToF,
  decimalPoint,
  formatArea,
  formatAreaAcres,
  formatDepth,
  formatDistance,
  formatDistanceMiles,
  formatHeight,
  formatPrecipInches,
  formatRain,
  formatSnow,
  formatTemperature,
  formatTemperatureF,
  formatThicknessInches,
  formatWind,
  formatWindMph,
  fToC,
  howFarOff,
  inchesToCm,
  isUnits,
  kmToMiles,
  kphToMph,
  lakeAreaWords,
  lakeLength,
  longDistance,
  metersToFeet,
  metersToMiles,
  mmToInches,
  mphToKph,
  NEAR_IT_M,
  numberTyped,
  roundTo,
  shownSnow,
  sqMetersToAcres,
  sqMetersToSqFeet,
  temperatureRange,
  UNITS,
  UNITS_LABELS,
  unitsOf,
  walkDistance,
} from './units';

describe('temperature', () => {
  it('converts known points', () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    expect(cToF(-40)).toBe(-40);
    expect(fToC(32)).toBe(0);
    expect(fToC(212)).toBe(100);
  });
});

describe('length / distance / area conversions', () => {
  it('converts known points', () => {
    expect(cmToInches(2.54)).toBeCloseTo(1);
    expect(inchesToCm(1)).toBeCloseTo(2.54);
    expect(mmToInches(25.4)).toBeCloseTo(1);
    expect(metersToFeet(0.3048)).toBeCloseTo(1);
    expect(kmToMiles(1.609344)).toBeCloseTo(1);
    expect(metersToMiles(1609.344)).toBeCloseTo(1);
    expect(kphToMph(1.609344)).toBeCloseTo(1);
    expect(mphToKph(1)).toBeCloseTo(1.609344);
    expect(sqMetersToAcres(4046.8564224)).toBeCloseTo(1);
    expect(sqMetersToSqFeet(1)).toBeCloseTo(10.7639, 3);
  });
});

describe('roundTo', () => {
  it('rounds to the requested precision', () => {
    expect(roundTo(1.2345, 2)).toBe(1.23);
    expect(roundTo(1.2355, 2)).toBe(1.24);
    expect(roundTo(1.6)).toBe(2);
    expect(roundTo(1.4)).toBe(1);
  });

  it('rounds float-artifact half-values up, not down', () => {
    // 1.005 is stored as 1.00499…; the naive `value * 100` approach rounds to 1.00.
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(2.675, 2)).toBe(2.68);
  });

  it('passes non-finite input through untouched', () => {
    expect(roundTo(Number.POSITIVE_INFINITY, 2)).toBe(Number.POSITIVE_INFINITY);
    expect(roundTo(Number.NaN)).toBeNaN();
  });
});

describe('formatters', () => {
  it('render imperial with a unit suffix (D25)', () => {
    expect(formatTemperatureF(0)).toBe('32°F');
    expect(formatThicknessInches(10)).toBe('3.9″');
    expect(formatWindMph(16.09344)).toBe('10 mph');
    expect(formatPrecipInches(25.4)).toBe('1 in');
    expect(formatDistanceMiles(1609.344)).toBe('1 mi');
    expect(formatAreaAcres(4046.8564224)).toBe('1 acre');
  });

  it('pluralizes acres for any non-1 value (incl. zero)', () => {
    expect(formatAreaAcres(2 * 4046.8564224)).toBe('2 acres');
    expect(formatAreaAcres(0)).toBe('0 acres');
  });
});

describe('a person’s units (D558)', () => {
  it('are what they picked, and US for anyone who hasn’t or isn’t signed in', () => {
    expect(unitsOf({ units: 'metric' })).toBe('metric');
    expect(unitsOf({})).toBe('us');
    expect(unitsOf(null)).toBe('us');
    expect(unitsOf(undefined)).toBe('us');
  });

  it('are only the two, however one was stored', () => {
    expect(UNITS.every(isUnits)).toBe(true);
    for (const value of ['imperial', '', undefined, null, 1]) expect(isUnits(value)).toBe(false);
    expect(Object.keys(UNITS_LABELS)).toEqual([...UNITS]);
  });
});

describe('the rounding table (D560)', () => {
  it.each([
    ['temperature', formatTemperature(-6.4), '20°F', formatTemperature(-6.4, 'metric'), '-6°C'],
    ['no minus zero', formatTemperature(-17.9), '0°F', formatTemperature(-0.3, 'metric'), '0°C'],
    ['wind', formatWind(13), '8 mph', formatWind(13.4, 'metric'), '13 km/h'],
    ['snow', formatSnow(8.2), '3.2″', formatSnow(8.2, 'metric'), '8 cm'],
    ['a little snow', formatSnow(0.5), '0.2″', formatSnow(0.54, 'metric'), '0.5 cm'],
    ['rain', formatRain(4.6), '0.18″', formatRain(4.6, 'metric'), '5 mm'],
    ['a little rain', formatRain(0.5), '0.02″', formatRain(0.5, 'metric'), '0.5 mm'],
    ['distance', formatDistance(4000), '2.5 mi', formatDistance(4040, 'metric'), '4 km'],
    ['a deep lake', formatDepth(28), '92 ft', formatDepth(28.4, 'metric'), '28 m'],
    ['a shallow one', formatDepth(4.57), '15 ft', formatDepth(4.57, 'metric'), '4.6 m'],
    ['height', formatHeight(318), '1,043 ft', formatHeight(1318, 'metric'), '1,318 m'],
    ['area', formatArea(487_600), '120.5 acres', formatArea(487_600, 'metric'), '48.8 hectares'],
    ['one', formatArea(4046.8564224), '1 acre', formatArea(10_000, 'metric'), '1 hectare'],
    ['a run', longDistance(4000), '2.5 miles', longDistance(4000, 'metric'), '4 kilometers'],
    [
      'a long one',
      longDistance(33_000),
      '21 miles',
      longDistance(33_400, 'metric'),
      '33 kilometers',
    ],
    ['one more', longDistance(1609.344), '1 mile', longDistance(1000, 'metric'), '1 kilometer'],
  ])('%s', (_what, us, wantUs, metric, wantMetric) => {
    expect(us).toBe(wantUs);
    expect(metric).toBe(wantMetric);
  });

  it('says a snow depth somebody eyed in steps they could have eyed it in', () => {
    const chips = [1, 2, 4, 6, 8, 12].map(inchesToCm);
    expect(chips.map((cm) => formatSnow(cm, 'metric', 'eyed'))).toEqual([
      '3 cm',
      '5 cm',
      '10 cm',
      '15 cm',
      '20 cm',
      '30 cm',
    ]);
    // To the inch it was picked at, for whoever reads in those.
    expect(chips.map((cm) => formatSnow(cm, 'us', 'eyed'))).toEqual([
      '1″',
      '2″',
      '4″',
      '6″',
      '8″',
      '12″',
    ]);
    expect([0.6, 1.2, 12.7, 19.6, 22.4, 45.7].map((cm) => shownSnow(cm, 'metric', 'eyed'))).toEqual(
      [0.6, 1, 13, 20, 20, 45],
    );
    // What a storm left is a measurement, and stays one.
    expect(formatSnow(30.5, 'metric')).toBe('31 cm');
  });

  it('never says a snow depth is none, or less than another it’s deeper than', () => {
    const depth = fc.double({ min: 0.05, max: 300, noNaN: true });
    fc.assert(
      fc.property(depth, depth, (a, b) => {
        const [low, high] = [Math.min(a, b), Math.max(a, b)].map((cm) =>
          shownSnow(cm, 'metric', 'eyed'),
        ) as [number, number];
        expect(low).toBeGreaterThan(0);
        expect(low).toBeLessThanOrEqual(high);
        expect(Math.abs(shownSnow(a, 'metric', 'eyed') - a)).toBeLessThanOrEqual(
          a < 1 ? 0.051 : a < 19.5 ? 0.501 : 2.501,
        );
      }),
    );
  });

  it('says something eyed on the ice as a person would', () => {
    expect([3, 30, 350, 800, 805, 1610, 4000].map((m) => aboutLength(m))).toEqual([
      '10 ft',
      '100 ft',
      '1,150 ft',
      '2,600 ft',
      '0.5 miles',
      '1 mile',
      '2.5 miles',
    ]);
    expect([3, 33, 340, 974, 975, 4000].map((m) => aboutLength(m, 'metric'))).toEqual([
      '3 m',
      '35 m',
      '350 m',
      '950 m',
      '1 kilometer',
      '4 kilometers',
    ]);
  });

  it('never says a track went by something at no distance', () => {
    expect([0, 0.4, 1, 4.9].map((m) => howFarOff(m))).toEqual(Array(4).fill('you were near it'));
    expect([0, 1, 4.9].map((m) => howFarOff(m, 'metric'))).toEqual(
      Array(3).fill('you were near it'),
    );
    expect([NEAR_IT_M, 18, 40].map((m) => howFarOff(m))).toEqual([
      '16 ft off',
      '60 ft off',
      '130 ft off',
    ]);
    expect([NEAR_IT_M, 18, 40].map((m) => howFarOff(m, 'metric'))).toEqual([
      '5 m off',
      '20 m off',
      '40 m off',
    ]);
    fc.assert(
      fc.property(
        // Nearly every random double is a tiny one: whole meters get to the miles as well.
        fc.oneof(fc.double({ min: 0, max: 5000, noNaN: true }), fc.integer({ min: 0, max: 5000 })),
        fc.constantFrom('us' as const, 'metric' as const),
        (m, units) => {
          // "0 miles" is no distance. "0.5 miles" is one.
          expect(howFarOff(m, units)).not.toMatch(/^[0-4] m |^\d ft |^0 /);
        },
      ),
      // Found at random on 2027-01-01, with seed 243636731 and path
      // 42:11:0:1:0:2:1:0:0:0:2:0:0:0:2:0:1:0:0:1:0:0:1:0:1:0:0:1:0:1:0:0:1:2: exactly half a mile.
      { examples: [[804.672, 'us']] },
    );
    // Either side of where feet turn to miles, and meters to kilometers.
    expect([804.67, 804.672, 885, 886].map((m) => howFarOff(m))).toEqual([
      '2,650 ft off',
      '0.5 miles off',
      '0.5 miles off',
      '0.6 miles off',
    ]);
    expect([974.4, 974.5].map((m) => howFarOff(m, 'metric'))).toEqual([
      '950 m off',
      '1 kilometer off',
    ]);
  });

  it('says a range of temperatures where a minus can be read', () => {
    expect(temperatureRange(19, 24, '°F')).toBe('19–24°F');
    expect(temperatureRange(-7, -2, '°C')).toBe('-7 to -2°C');
    expect(temperatureRange(-7, 2, '°C')).toBe('-7 to 2°C');
    expect(temperatureRange(3, 3, '°C')).toBe('3°C');
  });
});

describe('conversion round-trips (property)', () => {
  const finite = fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true });

  it('cToF ∘ fToC is identity', () => {
    fc.assert(
      fc.property(finite, (c) => {
        expect(fToC(cToF(c))).toBeCloseTo(c, 6);
      }),
    );
  });

  it('cm ↔ inches is identity', () => {
    fc.assert(
      fc.property(finite, (cm) => {
        expect(inchesToCm(cmToInches(cm))).toBeCloseTo(cm, 6);
      }),
    );
  });

  it('kph ↔ mph is identity', () => {
    fc.assert(
      fc.property(finite, (kph) => {
        expect(mphToKph(kphToMph(kph))).toBeCloseTo(kph, 6);
      }),
    );
  });
});

describe('how far a walk is', () => {
  it('is feet in tens, then in fifties, then tenths of a mile', () => {
    const feet = [1, 34, 96, 121, 509, 940, 980, 1600, 5280, 6562].map((ft) => ft * 0.3048);
    expect(feet.map((m) => walkDistance(m))).toEqual([
      '10 ft',
      '30 ft',
      '100 ft',
      '100 ft',
      '500 ft',
      '950 ft',
      '0.2 mi',
      '0.3 mi',
      '1 mi',
      '1.2 mi',
    ]);
  });

  it('is meters in the same steps, then tenths of a kilometer', () => {
    expect([1, 37, 96, 155, 483, 994, 1100, 1609].map((m) => walkDistance(m, 'metric'))).toEqual([
      '10 m',
      '40 m',
      '100 m',
      '150 m',
      '500 m',
      '1 km',
      '1.1 km',
      '1.6 km',
    ]);
  });

  it('is never nothing, and never shorter for a longer walk', () => {
    const walk = fc.double({ min: 0.1, max: 30_000, noNaN: true });
    const said = (m: number, units: 'us' | 'metric') => {
      const [n, unit] = walkDistance(m, units).split(' ') as [string, string];
      return Number(n) * ({ ft: 0.3048, m: 1, mi: 1609.344, km: 1000 }[unit] as number);
    };
    fc.assert(
      fc.property(walk, walk, fc.constantFrom('us', 'metric'), (a, b, units) => {
        const [near, far] = [said(Math.min(a, b), units), said(Math.max(a, b), units)];
        expect(near).toBeGreaterThan(0);
        expect(near).toBeLessThanOrEqual(far);
      }),
    );
  });
});

describe('a number typed in a box', () => {
  it('takes a decimal comma and any minus, and nothing that isn’t one number', () => {
    expect(['7,5', '7.5', ' 7 ', '-3,5', '−4', ',5', '7,'].map(numberTyped)).toEqual([
      7.5, 7.5, 7, -3.5, -4, 0.5, 7,
    ]);
    for (const none of ['', ' ', '-', ',', '.', 'x', '1,2,3', '3-4', '1e999'])
      expect(numberTyped(none)).toBeNull();
  });

  it('doesn’t guess whether 1,000 is a thousand or one', () => {
    for (const none of ['1,000', '-1,000', '12,125', '1,000,000', '1,000.5', '1.000,5', '3, 5'])
      expect(numberTyped(none)).toBeNull();
    expect(numberTyped('0,125')).toBe(0.125);
    expect(numberTyped(',125')).toBe(0.125);
    expect(decimalPoint('1,000')).toBeNull();
    expect(decimalPoint('3, 5')).toBe('3, 5');
  });

  it('reads any number the same with a comma as with a point, or not at all', () => {
    const digits = fc.stringMatching(/^\d{0,5}$/);
    fc.assert(
      fc.property(fc.constantFrom('', '-'), digits, digits, (sign, whole, part) => {
        const comma = numberTyped(`${sign}${whole},${part}`);
        if (part.length === 3 && Number(whole) !== 0) expect(comma).toBeNull();
        else expect(comma).toBe(numberTyped(`${sign}${whole}.${part}`));
      }),
    );
  });
});

describe('how big a lake is', () => {
  it('is whole acres and never none, or hectares to a tenth while there are few', () => {
    expect(lakeAreaWords(4_625_557)).toBe('1,143 acres');
    expect(lakeAreaWords(100)).toBe('1 acre');
    expect(lakeAreaWords(4_625_557, 'metric')).toBe('463 hectares');
    expect(lakeAreaWords(12_000, 'metric')).toBe('1.2 hectares');
    expect(lakeAreaWords(10_000, 'metric')).toBe('1 hectare');
    expect(lakeAreaWords(100, 'metric')).toBe('0.1 hectares');
  });

  it('is a tenth of a mile or a kilometer long, and whole past a hundred', () => {
    expect(lakeLength(39_911)).toBe('24.8 mi');
    expect(lakeLength(39_911, 'metric')).toBe('39.9 km');
    expect(lakeLength(200_000, 'metric')).toBe('200 km');
  });
});
