import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  type CameraPlacement,
  hasUncheckedPlacement,
  type Placed,
  shownPlacement,
} from './placement';

const point = { lat: 44.28, lng: -73.98 };
const published: Placed = { from: 'published', publisher: 'usgs' };
const guess: Placed = { from: 'guess', confidence: 'high' };
const person: Placed = { from: 'person', byUserId: 'me', at: 1 };
const camera = (pin?: Placed, direction?: Placed, width?: Placed): CameraPlacement => ({
  ...(pin ? { pin: { point, placed: pin } } : {}),
  ...(direction ? { direction: { bearingDeg: 90, placed: direction } } : {}),
  ...(width ? { width: { widthDeg: 60, placed: width } } : {}),
});
const maybe = fc.option(fc.constantFrom(published, guess, person), { nil: undefined });

it('shows a mark without a wedge until direction and width are both known', () => {
  const wedge = { pin: point, facing: { bearingDeg: 90, widthDeg: 60 } };
  const mark = { pin: point, facing: null };
  expect(shownPlacement(camera(published))).toEqual(mark);
  expect(shownPlacement(camera(published, published))).toEqual(mark);
  expect(shownPlacement(camera(published, published, guess))).toEqual(mark);
  expect(shownPlacement(camera(published, guess, person))).toEqual(mark);
  expect(shownPlacement(camera(published, person, person))).toEqual(wedge);
});

it('never shows a guess, nor anything from a pin nobody vouched for', () => {
  const known = (by: Placed | undefined) => by !== undefined && by.from !== 'guess';
  fc.assert(
    fc.property(maybe, maybe, maybe, (pin, direction, width) => {
      const shown = shownPlacement(camera(pin, direction, width));
      expect(shown.pin).toEqual(known(pin) ? point : null);
      expect(shown.facing !== null).toBe(known(pin) && known(direction) && known(width));
      // At somebody's home: nothing, even where a person placed it.
      expect(shownPlacement({ ...camera(pin, direction, width), privateHome: true })).toEqual({
        pin: null,
        facing: null,
      });
    }),
  );
});

it('has something to check while any of the three is a guess', () => {
  expect(hasUncheckedPlacement(camera(published, person, guess))).toBe(true);
  expect(hasUncheckedPlacement(camera(guess))).toBe(true);
  expect(hasUncheckedPlacement(camera(published, guess, person))).toBe(true);
  expect(hasUncheckedPlacement(camera(person, published, person))).toBe(false);
  expect(hasUncheckedPlacement({})).toBe(false);
});
