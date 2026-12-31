import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstrumentDock, NOT_BY_THE_LAKE_WORDS, scaleWords } from './InstrumentDock';
import {
  FRESH_FOR_MS,
  forgetHereForTests,
  LOCATION_FAILED_WORDS,
  NO_LOCATION_WORDS,
} from './useHere';

const toast = vi.hoisted(() => vi.fn());
const device = vi.hoisted(() => ({ phone: true }));
vi.mock('@/lib/useCoarsePointer', () => ({ useCoarsePointer: () => device.phone }));
vi.mock('@/components/kit/toast', () => ({ toast }));

/** A map a hundred-thousandth of a degree to the px, and what it's asked to do. */
const frame = document.createElement('div');
Object.defineProperties(frame, { clientWidth: { value: 600 }, clientHeight: { value: 600 } });
const map = {
  project: ([lng, lat]: [number, number]) => ({ x: (lng + 72.2) * 1e5, y: (43.7 - lat) * 1e5 }),
  unproject: ([x, y]: [number, number]) => ({ lng: x / 1e5 - 72.2, lat: 43.7 - y / 1e5 }),
  getContainer: () => frame,
  getCenter: () => ({ lat: 43.697, lng: -72.197 }),
  getZoom: () => 13,
  getMaxZoom: () => 20,
  getMinZoom: () => 3,
  zoomTo: vi.fn(),
  isMoving: () => false,
  once: vi.fn(),
  easeTo: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
};
const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.2, 43.69],
      [-72.19, 43.69],
      [-72.19, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.69],
    ],
  ],
};
const mount = () => render(<InstrumentDock map={map as never} polygon={LAKE} />);

let ok: PositionCallback;
let no: PositionErrorCallback;
const geolocation = {
  watchPosition: vi.fn((onOk: PositionCallback, onNo?: PositionErrorCallback | null) => {
    ok = onOk;
    no = onNo as PositionErrorCallback;
    return geolocation.watchPosition.mock.calls.length;
  }),
  clearWatch: vi.fn(),
};
const may = vi.fn();
const stub = (over: Record<string, unknown> = {}) =>
  vi.stubGlobal('navigator', { geolocation, permissions: { query: may }, ...over });
const stand = (latitude: number, longitude: number, accuracy = 5) =>
  act(() => ok({ coords: { latitude, longitude, accuracy } } as GeolocationPosition));
const fail = (code: number) => act(() => no({ code } as GeolocationPositionError));
const dot = () => screen.queryByRole('img', { name: 'You are here' });
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Your location' }));
const settled = () => act(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  device.phone = true;
  forgetHereForTests();
  may.mockResolvedValue({ state: 'prompt' });
  stub();
});
afterEach(() => vi.unstubAllGlobals());

describe('the scale’s words', () => {
  it('are feet to five hundred, then miles', () => {
    expect(scaleWords(6.096)).toBe('20 ft');
    expect(scaleWords(152.4)).toBe('500 ft');
    expect(scaleWords(160.9344)).toBe('0.1 mi');
    expect(scaleWords(804.672)).toBe('0.5 mi');
    expect(scaleWords(1609.344)).toBe('1 mi');
    expect(scaleWords(200, 'metric')).toBe('200 m');
    expect(scaleWords(1000, 'metric')).toBe('1 km');
  });
});

describe('where they’re standing', () => {
  it('is asked of nobody until they press for it', async () => {
    mount();
    await settled();
    expect(may).toHaveBeenCalledWith({ name: 'geolocation' });
    expect(geolocation.watchPosition).not.toHaveBeenCalled();
    press();
    expect(screen.getByRole('button', { name: 'Your location' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    stand(43.697, -72.197);
    expect(dot()).toHaveStyle({ transform: 'translate(300px, 300px) translate(-50%, -50%)' });
    expect(map.easeTo).toHaveBeenCalledExactlyOnceWith({ center: [-72.197, 43.697], zoom: 15 });
    expect(screen.getByRole('button', { name: 'Your location' })).not.toHaveAttribute('aria-busy');
    // It follows them, and the map stays where they've since put it.
    stand(43.696, -72.197);
    expect(dot()).toHaveStyle({ transform: 'translate(300px, 400px) translate(-50%, -50%)' });
    expect(map.easeTo).toHaveBeenCalledOnce();
    press();
    expect(map.easeTo).toHaveBeenLastCalledWith({ center: [-72.197, 43.696], zoom: 15 });
  });

  it('shows by itself where the browser may say already, and leaves the map be', async () => {
    may.mockResolvedValue({ state: 'granted' });
    const { unmount } = mount();
    await waitFor(() => expect(geolocation.watchPosition).toHaveBeenCalledOnce());
    stand(43.697, -72.197);
    expect(dot()).toBeInTheDocument();
    expect(map.easeTo).not.toHaveBeenCalled();
    unmount();
    expect(geolocation.clearWatch).toHaveBeenCalledWith(1);
    // And on the next map, in a browser that can't be asked whether it may.
    stub({ permissions: undefined });
    mount();
    await waitFor(() => expect(geolocation.watchPosition).toHaveBeenCalledTimes(2));
  });

  it('a map gone before the browser answers follows nobody', async () => {
    may.mockResolvedValue({ state: 'granted' });
    mount().unmount();
    await settled();
    expect(geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it('shows how far off it may be once that’s more than the dot', async () => {
    mount();
    press();
    stand(43.697, -72.197, 1);
    expect(document.querySelector('[data-slot="here-within"]')).toBeNull();
    stand(43.697, -72.197, 40);
    const within = document.querySelector<HTMLElement>('[data-slot="here-within"]');
    expect(Number.parseFloat(within?.style.width ?? '')).toBeGreaterThan(70);
  });

  it('going to them, or a press of the zoom, is the person moving the map', async () => {
    const moved = vi.fn();
    render(<InstrumentDock map={map as never} polygon={LAKE} onMoved={moved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(moved).toHaveBeenCalledTimes(2);
    press();
    stand(43.8, -72.195);
    expect(moved).toHaveBeenCalledTimes(2);
  });

  it('nowhere near the lake, the map stays on the lake and says so', () => {
    mount();
    press();
    stand(43.2, -71.5);
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({ title: NOT_BY_THE_LAKE_WORDS });
  });

  describe('the way there', () => {
    const button = () => screen.queryByRole('button', { name: 'Your location' });

    it('isn’t offered at a desk, unless they turn out to be by the lake', async () => {
      device.phone = false;
      may.mockResolvedValue({ state: 'granted' });
      mount();
      await waitFor(() => expect(geolocation.watchPosition).toHaveBeenCalledOnce());
      expect(button()).toBeNull();
      stand(43.2, -71.5);
      expect(button()).toBeNull();
      stand(43.697, -72.197);
      expect(button()).toBeInTheDocument();
    });

    it('goes from a phone that turns out to be somewhere else', () => {
      mount();
      press();
      stand(43.2, -71.5);
      expect(toast).toHaveBeenCalledOnce();
      expect(button()).toBeNull();
    });

    it('is said before the map sets off, so the map lets them', () => {
      const goTo = vi.fn(() => expect(map.easeTo).not.toHaveBeenCalled());
      render(<InstrumentDock map={map as never} polygon={LAKE} onGoTo={goTo} />);
      press();
      stand(43.703, -72.195);
      expect(goTo).toHaveBeenCalledExactlyOnceWith({ lat: 43.703, lng: -72.195 });
      expect(map.easeTo).toHaveBeenCalledOnce();
    });
  });

  it('no answer is a toast for a press, and silence for one nobody made', async () => {
    mount();
    press();
    fail(1);
    expect(toast).toHaveBeenCalledExactlyOnceWith({ title: LOCATION_FAILED_WORDS });
    // Refused, and pressed again: it asks again.
    press();
    expect(geolocation.watchPosition).toHaveBeenCalledTimes(2);
    stand(43.697, -72.197);
    // A watch slow to say anything new leaves them where they are; one that has lost them doesn't.
    fail(3);
    expect(dot()).toBeInTheDocument();
    fail(2);
    expect(dot()).toBeNull();
    expect(toast).toHaveBeenCalledOnce();
  });

  it('a fix gone old is asked for again, not gone back to', async () => {
    mount();
    press();
    stand(43.696, -72.197);
    expect(map.easeTo).toHaveBeenCalledOnce();
    const now = vi.spyOn(Date, 'now');
    const later = (ms: number) => now.mockReturnValue(Date.now() + ms);
    later(FRESH_FOR_MS + 1);
    press();
    expect(map.easeTo).toHaveBeenCalledOnce();
    expect(geolocation.watchPosition).toHaveBeenCalledTimes(2);
    stand(43.695, -72.195);
    expect(map.easeTo).toHaveBeenLastCalledWith({ center: [-72.195, 43.695], zoom: 15 });
    // Nothing new for as long again, and the dot goes with what it knew.
    later(FRESH_FOR_MS + 1);
    fail(3);
    expect(dot()).toBeNull();
    now.mockRestore();
  });

  it('back on the page after a while away, an old dot goes until there’s a new one', async () => {
    mount();
    fireEvent(document, new Event('visibilitychange'));
    expect(geolocation.watchPosition).not.toHaveBeenCalled();
    press();
    stand(43.696, -72.197);
    fireEvent(document, new Event('visibilitychange'));
    expect(dot()).toBeInTheDocument();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + FRESH_FOR_MS + 1);
    fireEvent(document, new Event('visibilitychange'));
    expect(dot()).toBeNull();
    expect(geolocation.clearWatch).toHaveBeenCalledWith(1);
    stand(43.695, -72.195);
    expect(dot()).toBeInTheDocument();
    // Nobody pressed for that one.
    expect(map.easeTo).toHaveBeenCalledOnce();
    now.mockRestore();
  });

  it('a browser with no location says so', async () => {
    stub({ geolocation: undefined, permissions: undefined });
    mount();
    await settled();
    press();
    expect(toast).toHaveBeenCalledWith({ title: NO_LOCATION_WORDS });
    expect(dot()).toBeNull();
  });
});
