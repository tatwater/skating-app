import type { CameraPlacement } from '@skating/core';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bearingOnScreen, wholeBearing } from '@/lib/mapHold';
import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';
import { placeFrame } from './placeFrame';
import {
  facingOf,
  keepDraft,
  keptDraft,
  nextWaiting,
  openingPlacement,
  placementOf,
  previousOf,
  turnedTo,
  whatToSave,
  widenedTo,
  widthToEdge,
  withNew,
  withoutDirection,
} from './placing';

const SPOT = { lat: 43.6241, lng: -72.1358 };
const guess = { from: 'guess' } as const;
const published = { from: 'published' } as const;
const GUESSED: CameraPlacement = {
  pin: { point: SPOT, placed: guess },
  direction: { bearingDeg: 250, placed: guess },
  width: { widthDeg: 70, placed: guess },
};

describe('what a button sends', () => {
  it('confirms every part as it was seen', () => {
    expect(whatToSave(GUESSED, openingPlacement(GUESSED))).toEqual({
      do: 'confirm',
      saw: { point: SPOT, bearingDeg: 250, widthDeg: 70 },
    });
    // A direction alone, for one with no pin.
    expect(
      whatToSave({ direction: GUESSED.direction }, placementOf({ direction: GUESSED.direction })),
    ).toEqual({ do: 'confirm', saw: { bearingDeg: 250 } });
  });

  it('has nothing to say of one nobody guessed at and nobody moved', () => {
    expect(whatToSave({}, placementOf({}))).toBeNull();
    const vouched: CameraPlacement = { pin: { point: SPOT, placed: published } };
    expect(whatToSave(vouched, placementOf(vouched))).toBeNull();
  });

  it('sends what moved and the guesses left alone, and never a published part left alone', () => {
    const camera: CameraPlacement = { ...GUESSED, pin: { point: SPOT, placed: published } };
    expect(whatToSave(camera, { ...placementOf(camera), bearingDeg: 200 })).toEqual({
      do: 'place',
      to: { bearingDeg: 200, widthDeg: 70 },
    });
  });

  it('clears a direction that was left out, width and all', () => {
    expect(whatToSave(GUESSED, withoutDirection(placementOf(GUESSED)))).toEqual({
      do: 'place',
      to: { point: SPOT, bearingDeg: null, widthDeg: null },
    });
  });

  it('draws the usual width where a direction has none, and saves it', () => {
    const camera: CameraPlacement = { pin: GUESSED.pin, direction: GUESSED.direction };
    const shown = openingPlacement(camera);
    expect(shown.widthDeg).toBe(60);
    expect(whatToSave(camera, shown)).toEqual({
      do: 'place',
      to: { point: SPOT, bearingDeg: 250, widthDeg: 60 },
    });
  });
});

describe('turning and widening', () => {
  it('keeps a direction in whole degrees, carrying on round past north', () => {
    expect(wholeBearing(-1)).toBe(359);
    expect(wholeBearing(359.6)).toBe(0);
    fc.assert(
      fc.property(fc.double({ min: -1e5, max: 1e5, noNaN: true }), (deg) => {
        const to = wholeBearing(deg);
        return Number.isInteger(to) && to >= 0 && to < 360;
      }),
    );
  });

  it('reads a direction off the screen', () => {
    const from = { x: 100, y: 100 };
    expect(wholeBearing(bearingOnScreen(from, { x: 100, y: 0 }))).toBe(0);
    expect(wholeBearing(bearingOnScreen(from, { x: 200, y: 100 }))).toBe(90);
    expect(wholeBearing(bearingOnScreen(from, { x: 0, y: 100 }))).toBe(270);
  });

  it('opens the wedge to an edge on either side, across north too', () => {
    expect(widthToEdge(90, 120)).toBe(60);
    expect(widthToEdge(90, 60)).toBe(60);
    expect(widthToEdge(350, 20)).toBe(60);
    expect(widthToEdge(90, 90)).toBe(10);
    expect(widthToEdge(0, 180)).toBe(360);
  });

  it('gives a new direction the usual width, and holds a width to its bounds', () => {
    const bare = placementOf({});
    expect(facingOf(bare)).toBeNull();
    expect(facingOf(turnedTo(bare, 40))).toEqual({ bearingDeg: 40, widthDeg: 60 });
    expect(facingOf({ ...bare, bearingDeg: 40 })).toEqual({ bearingDeg: 40, widthDeg: 60 });
    expect(widenedTo(bare, 2).widthDeg).toBe(10);
    expect(widenedTo(bare, 999).widthDeg).toBe(360);
  });
});

describe('a draft kept for later', () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });
  const held = placementOf(GUESSED);
  const moved = { ...held, bearingDeg: 200 };

  it('comes back for the same camera, and is forgotten when it’s put back', () => {
    keepDraft('a', held, moved);
    keepDraft('b', held, { ...moved, point: null });
    expect(keptDraft('a', held)).toEqual(moved);
    expect(keptDraft('b', held)?.point).toBeNull();
    keepDraft('a', held, null);
    expect(keptDraft('a', held)).toBeNull();
    expect(keptDraft('b', held)).not.toBeNull();
  });

  it('is out of date once the camera itself has changed', () => {
    keepDraft('a', held, moved);
    expect(keptDraft('a', { ...held, widthDeg: 90 })).toBeNull();
  });

  it('is nothing where storage holds junk or is blocked', () => {
    for (const junk of ['{', 'null', '7', '{"a":1}', '{"a":{"over":{},"to":{"point":4}}}']) {
      window.localStorage.setItem('gli.admin.cams.placing', junk);
      expect(keptDraft('a', held)).toBeNull();
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => keepDraft('a', held, moved)).not.toThrow();
  });
});

describe('the order cameras come up in', () => {
  it('adds new ones at the end and never moves the rest', () => {
    const order = withNew([], ['c', 'a']);
    expect(order).toEqual(['c', 'a']);
    expect(withNew(order, ['a'])).toBe(order);
    expect(withNew(order, ['b', 'a'])).toEqual(['c', 'a', 'b']);
  });

  it('goes on to the next one waiting, and round again to the ones passed over', () => {
    const order = ['a', 'b', 'c', 'd'];
    expect(nextWaiting(order, 'a', ['c', 'd'])).toBe('c');
    expect(nextWaiting(order, 'd', ['b'])).toBe('b');
    expect(nextWaiting(order, 'b', ['b'])).toBeNull();
    expect(nextWaiting(order, 'elsewhere', ['b'])).toBe('b');
  });

  it('goes back through every one, checked or not', () => {
    expect(previousOf(['a', 'b'], 'b')).toBe('a');
    expect(previousOf(['a', 'b'], 'a')).toBeNull();
    expect(previousOf(['a', 'b'], 'elsewhere')).toBeNull();
  });
});

describe('where the map opens', () => {
  const inside = (o: { frame: Box; reach: Box }) =>
    o.reach.minLng <= o.frame.minLng &&
    o.reach.maxLng >= o.frame.maxLng &&
    o.reach.minLat <= o.frame.minLat &&
    o.reach.maxLat >= o.frame.maxLat;
  type Box = { minLng: number; maxLng: number; minLat: number; maxLat: number };

  it('opens on the camera and can go out to the whole lake', () => {
    const at = placeFrame(placementOf(GUESSED), MASCOMA_POLYGON);
    expect(at).not.toBeNull();
    if (at === null) return;
    expect(at.frame.maxLng - at.frame.minLng).toBeLessThan(0.03);
    expect(inside(at)).toBe(true);
    expect(at.reach.minLng).toBeCloseTo(-72.182, 2);
  });

  it('opens on the lake with no pin, on the pin with no lake, and nowhere with neither', () => {
    const bare = placementOf({});
    expect(placeFrame(bare, MASCOMA_POLYGON)?.frame.minLng).toBeLessThan(-72.18);
    expect(placeFrame({ ...bare, point: SPOT }, null)).not.toBeNull();
    expect(placeFrame(bare, null)).toBeNull();
  });
});
