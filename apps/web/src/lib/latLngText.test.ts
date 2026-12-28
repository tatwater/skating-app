import { describe, expect, it } from 'vitest';

import { formatLatLng, parseLatLng } from './latLngText';

const RAMP = { lat: 41.50222, lng: -74.5515 };

describe('a latitude and longitude as text', () => {
  it('is written to about a meter, with a hyphen another map can take', () => {
    expect(formatLatLng({ lat: 41.5022171, lng: -74.5515038 })).toBe('41.50222, -74.55150');
  });

  it.each([
    ['as Google Maps copies it', '41.50222, -74.5515'],
    ['with no space', '41.50222,-74.5515'],
    ['with only a space', '41.50222 -74.5515'],
    ['in parentheses, with space around it', '  (41.50222, -74.5515)\n'],
    ['with a real minus sign', '41.50222, −74.5515'],
    ['with compass letters', '41.50222° N, 74.5515° W'],
    ['with the longitude first, as its letters say', '74.5515W, 41.50222N'],
    ['with a letter and a sign that agree', '41.50222 n, -74.5515 w'],
  ])('is read %s', (_how, text) => {
    expect(parseLatLng(text)).toEqual(RAMP);
  });

  it.each([
    `41°30'08.0"N 74°33'05.4"W`,
    '41° 30′ 08.0″ N, 74° 33′ 05.4″ W',
    `41°30'08.0''N 74°33'05.4''W`,
  ])('is read in degrees, minutes and seconds: %s', (text) => {
    const p = parseLatLng(text);
    expect(p?.lat).toBeCloseTo(41.502222, 5);
    expect(p?.lng).toBeCloseTo(-74.5515, 5);
  });

  it('is read in the southern and eastern halves too', () => {
    expect(parseLatLng('33.5 S, 151.25 E')).toEqual({ lat: -33.5, lng: 151.25 });
    expect(parseLatLng('-33.5, 151.25')).toEqual({ lat: -33.5, lng: 151.25 });
  });

  it.each([
    ['nothing', ''],
    ['one number', '41.50222'],
    ['three numbers', '41.5, -74.5, 12'],
    ['words', 'Bashakill boat ramp'],
    ['a link', 'https://maps.app.goo.gl/abc123'],
    ['a latitude past the pole', '91, -74.5'],
    ['a longitude past the line', '41.5, -181'],
    ['the two the wrong way round', '-174.5, 41.5'],
    ['sixty minutes', `41°60'N 74°33'W`],
    ['sixty seconds', `41°30'60"N 74°33'05"W`],
    ['one letter alone', '41.5 N, 74.5'],
    ['two latitudes', '41.5 N, 74.5 S'],
  ])('is refused for %s', (_what, text) => {
    expect(parseLatLng(text)).toBeNull();
  });

  it('reads back what it writes, anywhere on Earth', () => {
    for (let lat = -90; lat <= 90; lat += 7.31713)
      for (let lng = -180; lng <= 180; lng += 13.77191) {
        const p = parseLatLng(formatLatLng({ lat, lng }));
        expect(Math.abs((p?.lat ?? 999) - lat)).toBeLessThanOrEqual(0.000005001);
        expect(Math.abs((p?.lng ?? 999) - lng)).toBeLessThanOrEqual(0.000005001);
      }
  });
});
