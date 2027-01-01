import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cloudCoverToSky,
  conditionsFromHour,
  precipTypeFrom,
  weatherHourOf,
  windDirToCompass,
} from './weatherConditions';
import { conditionsFromWindowHour, hourAt } from './weatherWindow';

describe('windDirToCompass', () => {
  it('maps degrees to the nearest 8-point compass heading', () => {
    expect(windDirToCompass(0)).toBe('N');
    expect(windDirToCompass(360)).toBe('N');
    expect(windDirToCompass(45)).toBe('NE');
    expect(windDirToCompass(90)).toBe('E');
    expect(windDirToCompass(180)).toBe('S');
    expect(windDirToCompass(270)).toBe('W');
    expect(windDirToCompass(315)).toBe('NW');
    expect(windDirToCompass(-45)).toBe('NW'); // wraps
    expect(windDirToCompass(200)).toBe('S'); // rounds to nearest
  });
});

describe('weatherHourOf', () => {
  const HOUR = 3_600_000;

  it('is the hour an instant falls in, which is the one the sheet shows for it', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1e6, max: 3e9 }), (seconds) => {
        const ms = seconds * 1000;
        const from = Math.floor(ms / HOUR) - 2;
        const hours = [0, 1, 2, 3, 4].map((n) => ({
          localHour: n,
          temperatureC: n,
          startMs: (from + n) * HOUR,
        }));
        expect(weatherHourOf(ms) * HOUR).toBe(hourAt(hours, ms)?.startMs);
      }),
    );
  });
});

describe('cloudCoverToSky', () => {
  it('bands cloud cover, and reports precip when precipitating', () => {
    expect(cloudCoverToSky(0, 0)).toBe('clear');
    expect(cloudCoverToSky(25, 0)).toBe('clear');
    expect(cloudCoverToSky(50, 0)).toBe('partly_cloudy');
    expect(cloudCoverToSky(80, 0)).toBe('overcast');
    expect(cloudCoverToSky(10, 0.5)).toBe('precip'); // precip overrides clear sky
  });
});

describe('precipTypeFrom', () => {
  it('distinguishes rain, snow, mixed and none', () => {
    expect(precipTypeFrom(0, 0)).toBe('none');
    expect(precipTypeFrom(1, 0)).toBe('rain');
    expect(precipTypeFrom(0, 0.5)).toBe('snow');
    expect(precipTypeFrom(1, 0.5)).toBe('sleet');
  });
});

describe('conditionsFromHour', () => {
  it('assembles the observed conditions from one hour', () => {
    expect(
      conditionsFromHour({
        temperatureC: -4,
        windSpeedKph: 18,
        windDirDeg: 270,
        cloudCoverPct: 90,
        rainMm: 0,
        snowfallCm: 1.2,
      }),
    ).toEqual({
      airTempC: -4,
      windSpeedKph: 18,
      windDir: 'W',
      sky: 'precip', // snowing
      precip: 'snow',
    });
  });

  it('defaults missing optional inputs sanely (calm, clear, dry)', () => {
    expect(conditionsFromHour({ temperatureC: 0, windSpeedKph: 0 })).toEqual({
      airTempC: 0,
      windSpeedKph: 0,
      windDir: 'N',
      sky: 'clear',
      precip: 'none',
    });
  });
});

describe('the sky of an hour', () => {
  it('is the code’s before the cloud cover’s, as the sheet reads it', () => {
    const sky = (weatherCode: number | undefined, cloudCoverPct: number) =>
      conditionsFromHour({
        temperatureC: 0,
        windSpeedKph: 0,
        cloudCoverPct,
        ...(weatherCode !== undefined ? { weatherCode } : {}),
      }).sky;
    expect(sky(3, 10)).toBe('overcast');
    expect(sky(0, 90)).toBe('clear');
    expect(sky(2, 90)).toBe('partly_cloudy');
    expect(sky(45, 10)).toBe('overcast');
    expect(sky(48, 10)).toBe('overcast');
    // Snow that came to nothing isn't said beside "None".
    expect(sky(71, 90)).toBe('overcast');
    // A code that says nothing of it, or none: the cloud cover.
    expect(sky(9, 90)).toBe('overcast');
    expect(sky(undefined, 10)).toBe('clear');
  });

  it('is the same on the report as on the sheet, for any hour with a code that names one', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 100 }),
        fc.constantFrom(0, 0.4),
        (weatherCode, cloudCoverPct, rainMm) => {
          const hour = { temperatureC: 1, windSpeedKph: 4, rainMm, weatherCode };
          const sheet = conditionsFromWindowHour({ ...hour, localHour: 9 }).sky;
          fc.pre(sheet !== undefined);
          const report = conditionsFromHour({ ...hour, cloudCoverPct });
          expect(report.sky).toBe(sheet);
          expect(report.sky === 'precip').toBe(report.precip !== 'none');
        },
      ),
    );
  });
});
