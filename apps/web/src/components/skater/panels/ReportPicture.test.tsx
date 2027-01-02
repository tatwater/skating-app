import { act, cleanup, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { convexWithActions, panelRouter } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);

import { NO_KNOWN_HAZARDS_SHORT } from '@skating/core';
import {
  CROWDED_LAKES,
  NOTHING_TOLD,
  PICTURE_DRAWN,
  PICTURE_HAZARDS,
  PICTURE_READ,
  PICTURE_WATER,
  pictureHazard,
  spotAt,
} from './pictureFixtures';
import { LOADING_MAP, NOT_ON_THE_MAP, PART_OF_LAKE } from './pictureModel';
import { HAZARDS_NOW, NO_SIGNAL, PICTURE_WAIT_MS, ReportPictureView } from './ReportPicture';
import { photosOverlay } from './reportMap';

const view = (over: Partial<Parameters<typeof ReportPictureView>[0]> = {}) => (
  <ReportPictureView
    reportId="r1"
    over="Latest"
    lake="Mascoma Lake"
    water={PICTURE_WATER}
    drawn={PICTURE_DRAWN}
    hazards={PICTURE_HAZARDS}
    {...over}
  />
);
const link = () => document.querySelector('[data-slot="report-picture"]');

/** What's being watched for its size, and let go. */
const watched = new Set<object>();
class FakeObserver {
  observe() {
    watched.add(this);
  }
  disconnect() {
    watched.delete(this);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a report’s map over Latest', () => {
  it('is the link alone once the wait for what it draws is over, and keeps its room until then', () => {
    render(view({ hazards: undefined }));
    act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS - 1));
    expect(document.querySelector('[data-slot="report-picture-map"]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(document.querySelector('[data-slot="report-picture-map"]')).toBeNull();
    expect(link()).toHaveAccessibleName('Open the full map of Mascoma Lake');
  });

  it('is heard as its one name, with nothing in it read a second time', () => {
    const { rerender } = render(view({ drawn: PICTURE_READ }));
    expect(link()).toHaveAccessibleName(/4 thickness readings, Pat’s track\. Open the full map$/);
    expect(within(link() as HTMLElement).queryAllByRole('img')).toEqual([]);
    rerender(view({ drawn: { ...PICTURE_DRAWN, track: null } }));
    // No line, so nobody's track either.
    expect(link()).toHaveAccessibleName(
      'Map of Mascoma Lake: 4 hazards known now, 3 photos. Open the full map',
    );
  });

  it('says so where the track is cut short, and only beside a track', () => {
    const cut = { ...PICTURE_DRAWN, trackClipped: true };
    const { rerender } = render(view({ drawn: cut }));
    const key = () => document.querySelector('[data-slot="track-key"]');
    expect(key()).toHaveTextContent('Pat’s track · ends hidden');
    expect(link()).toHaveAccessibleName(/Pat’s track with its start and end hidden\./);
    rerender(view());
    expect(key()).not.toHaveTextContent('hidden');
    expect(link()).not.toHaveAccessibleName(/hidden/);
    rerender(view({ drawn: { ...cut, track: null } }));
    expect(key()).toBeNull();
    expect(link()).not.toHaveAccessibleName(/hidden/);
  });

  it('says which day its hazards are of, and with none known that it doesn’t mean safe', () => {
    const { rerender } = render(view());
    expect(link()).toHaveTextContent(HAZARDS_NOW);
    expect(link()).toHaveTextContent('© OpenStreetMap');
    // All of them outside it is still some.
    rerender(view({ hazards: [pictureHazard('far', spotAt(-71, 42))] }));
    expect(link()).toHaveTextContent(HAZARDS_NOW);
    expect(link()).not.toHaveTextContent(/No known hazards/);
    rerender(view({ hazards: [] }));
    expect(link()).toHaveTextContent(NO_KNOWN_HAZARDS_SHORT);
    expect(link()).not.toHaveTextContent(HAZARDS_NOW);
    expect(link()).toHaveAccessibleName(
      /\. No known hazards on this lake\. That does not mean the ice is safe\. Open the full map$/,
    );
    // There may be some after all, and then that's what it says.
    rerender(view({ hazards: [], drawn: { ...PICTURE_DRAWN, unsure: true } }));
    expect(link()).toHaveTextContent('There may be known hazards');
    expect(link()).not.toHaveTextContent(/No known hazards/);
  });

  it.each([
    ['its hazards', { hazards: undefined }],
    ['what it drew', { drawn: undefined }],
    ['the lake', { water: undefined }],
  ])('says it’s still loading while %s are read, and never what a finished one does', (_, over) => {
    const { rerender } = render(view(over));
    expect(link()).toHaveTextContent(LOADING_MAP);
    expect(link()).toHaveAccessibleName(`Open the full map of Mascoma Lake. ${LOADING_MAP}`);
    expect(link()).not.toHaveTextContent(/known|OpenStreetMap/i);
    rerender(view());
    expect(link()).not.toHaveTextContent(LOADING_MAP);
    expect(link()).toHaveAccessibleName(/^Map of Mascoma Lake: 4 hazards known now/);
  });

  it('with a hazard only the report tells of, says so and never that none is known', () => {
    render(
      view({
        hazards: [],
        drawn: { ...PICTURE_DRAWN, told: { ...NOTHING_TOLD, listed: [{ id: 'gone' }] } },
      }),
    );
    expect(link()).toHaveTextContent(NOT_ON_THE_MAP);
    expect(link()).not.toHaveTextContent(/No known hazards/);
    expect(link()).not.toHaveAccessibleName(/No known hazards/);
  });

  it('says so where it’s only part of the lake, and not where it’s all of it', () => {
    const { rerender } = render(view());
    expect(link()).not.toHaveTextContent(PART_OF_LAKE);
    expect(link()).toHaveAccessibleName(/^Map of Mascoma Lake:/);
    const photos = photosOverlay('r1', [
      { photoId: 'a', coord: { lat: 43.6435, lng: -72.1735 }, thumbUrl: 'a' },
    ]);
    rerender(view({ drawn: { ...PICTURE_DRAWN, track: null, photos } }));
    expect(link()).toHaveTextContent(PART_OF_LAKE);
    expect(link()).toHaveAccessibleName(/^Map of part of Mascoma Lake:/);
  });

  it('has every photo’s number where it can be read, and a dot where one was taken that isn’t there', () => {
    const { water, hazards, ...drawn } = CROWDED_LAKES.photos;
    render(view({ water, hazards, drawn: { ...PICTURE_DRAWN, ...drawn, track: null } }));
    const all = (slot: string) => [...document.querySelectorAll(`[data-slot="${slot}"]`)];
    expect(all('photo-pin-mark').map((pin) => pin.textContent)).toEqual(['4', '2, 3', '1']);
    const spot = (mark: Element | undefined) => mark?.parentElement?.style.transform;
    // Photo 4 is where reading A is, and photo 1 under the first hazard: a dot is there, and the number is not.
    const [four, one] = all('photo-stem');
    expect(all('photo-stem')).toHaveLength(2);
    expect(spot(four)).not.toBe(spot(all('photo-pin-mark')[0]));
    expect(spot(one)).toBe(spot(all('hazard-mark')[0]));
  });

  it('tells the page when it’s the link alone, so that nothing there is said to be on a map', () => {
    const onAlone = vi.fn();
    const { unmount } = render(view({ hazards: undefined, onAlone }));
    expect(onAlone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS));
    expect(onAlone.mock.calls).toEqual([[true]]);
    unmount();
    expect(onAlone).toHaveBeenLastCalledWith(false);
  });

  it('stays once it’s drawn, however long it’s open', () => {
    const { rerender } = render(view({ hazards: undefined }));
    rerender(view());
    act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS * 2));
    expect(document.querySelector('[data-slot="picture-water"]')).not.toBeNull();
  });

  describe('with no signal', () => {
    const said = () => document.querySelector('[data-slot="report-picture-waiting"]');

    it('says so at once in the room it keeps, and is drawn there when the signal is back', () => {
      const onAlone = vi.fn();
      const { rerender } = render(view({ hazards: undefined, offline: true, onAlone }));
      expect(said()).toHaveTextContent(NO_SIGNAL);
      expect(link()).toHaveAccessibleName(`Open the full map of Mascoma Lake. ${NO_SIGNAL}`);
      // Nothing of the lake without its hazards (D3), nor the credit for an outline that isn't there.
      expect(document.querySelector('[data-slot="picture-water"]')).toBeNull();
      expect(link()).not.toHaveTextContent('OpenStreetMap');
      expect(onAlone.mock.calls).toEqual([[true]]);
      // However long it's gone.
      act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS * 6));
      expect(said()).toHaveTextContent(NO_SIGNAL);
      rerender(view({ onAlone }));
      expect(said()).toBeNull();
      expect(document.querySelector('[data-slot="picture-water"]')).not.toBeNull();
      expect(onAlone).toHaveBeenLastCalledWith(false);
    });

    it('gives what it’s waiting for the whole wait again once there’s a signal', () => {
      const { rerender } = render(view({ hazards: undefined }));
      act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS - 1));
      rerender(view({ hazards: undefined, offline: true }));
      act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS));
      rerender(view({ hazards: undefined }));
      act(() => vi.advanceTimersByTime(PICTURE_WAIT_MS - 1));
      expect(document.querySelector('[data-slot="report-picture-map"]')).not.toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(document.querySelector('[data-slot="report-picture-map"]')).toBeNull();
    });

    it('leaves one that’s drawn as it is, and the link alone as it is', () => {
      const onAlone = vi.fn();
      const { rerender } = render(view());
      rerender(view({ offline: true }));
      expect(said()).toBeNull();
      expect(document.querySelector('[data-slot="picture-water"]')).not.toBeNull();
      rerender(view({ water: null, hazards: undefined, offline: true, onAlone }));
      expect(said()).toBeNull();
      expect(link()).toHaveAccessibleName('Open the full map of Mascoma Lake');
      rerender(view({ water: null, hazards: undefined, onAlone }));
      expect(onAlone.mock.calls).toEqual([[true]]);
    });
  });

  it('leaves nothing behind after ten reports in a row', () => {
    for (let i = 0; i < 10; i++) {
      const { unmount } = render(
        view({ reportId: `r${i}`, ...(i % 2 ? { drawn: undefined } : {}) }),
      );
      expect(watched.size).toBe(1);
      unmount();
    }
    expect(watched.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    // And it's drawn with no canvas, so there's no graphics context to run out of.
    render(view());
    expect(document.querySelector('canvas')).toBeNull();
  });
});
