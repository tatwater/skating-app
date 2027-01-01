import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type CameraPlacement,
  hasUncheckedPlacement,
  type Placed,
  placementAfterLoad,
  shownPlacement,
} from './placement';

const point = { lat: 44.28, lng: -73.98 };
const look = { bearingDeg: 90, widthDeg: 60 };
const published: Placed = { from: 'published' };
const guess: Placed = { from: 'guess' };
const person: Placed = { from: 'person', byUserId: 'me', at: 1 };
const camera = (pin?: Placed, facing?: Placed): CameraPlacement => ({
  ...(pin ? { pin: { point, placed: pin } } : {}),
  ...(facing ? { facing: { ...look, placed: facing } } : {}),
});
const placed = fc.constantFrom(published, guess, person);
const maybe = fc.option(placed, { nil: undefined });

describe('shownPlacement', () => {
  it('shows a mark without a wedge when only the pin is known', () => {
    expect(shownPlacement(camera(published))).toEqual({ pin: point, facing: null });
    expect(shownPlacement(camera(published, guess))).toEqual({ pin: point, facing: null });
    expect(shownPlacement(camera(published, person))).toEqual({ pin: point, facing: look });
  });
  it('never shows a guess, nor a direction from a pin nobody vouched for', () => {
    fc.assert(
      fc.property(maybe, maybe, (pin, facing) => {
        const shown = shownPlacement(camera(pin, facing));
        const pinKnown = pin !== undefined && pin.from !== 'guess';
        expect(shown.pin).toEqual(pinKnown ? point : null);
        expect(shown.facing).toEqual(
          pinKnown && facing !== undefined && facing.from !== 'guess' ? look : null,
        );
      }),
    );
  });
});

it('hasUncheckedPlacement is a guess at either half', () => {
  expect(hasUncheckedPlacement(camera(published, guess))).toBe(true);
  expect(hasUncheckedPlacement(camera(guess, person))).toBe(true);
  expect(hasUncheckedPlacement(camera(person, published))).toBe(false);
  expect(hasUncheckedPlacement({})).toBe(false);
});

describe('placementAfterLoad', () => {
  const moved = (by: Placed): CameraPlacement => ({
    pin: { point: { lat: 1, lng: 2 }, placed: by },
    facing: { bearingDeg: 5, widthDeg: 20, placed: by },
  });
  it('never overwrites a person’s word, and never takes anything away', () => {
    fc.assert(
      fc.property(maybe, maybe, placed, (pin, facing, by) => {
        const held = camera(pin, facing);
        const after = placementAfterLoad(held, moved(by));
        if (pin?.from === 'person') expect(after.pin).toEqual(held.pin);
        if (facing?.from === 'person') expect(after.facing).toEqual(held.facing);
        expect(placementAfterLoad(held, {})).toEqual(held);
      }),
    );
  });
  it('takes the newer of two guesses, a feed’s word over a guess, and never the reverse', () => {
    expect(placementAfterLoad(camera(guess, guess), moved(guess))).toEqual(moved(guess));
    expect(placementAfterLoad(camera(guess, guess), moved(published))).toEqual(moved(published));
    const held = camera(published, published);
    expect(placementAfterLoad(held, moved(guess))).toEqual(held);
    expect(placementAfterLoad({}, moved(guess))).toEqual(moved(guess));
  });
});
