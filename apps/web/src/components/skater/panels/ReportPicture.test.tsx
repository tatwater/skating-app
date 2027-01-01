import { act, cleanup, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { convexWithActions, panelRouter } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);

import { PICTURE_DRAWN, PICTURE_HAZARDS, PICTURE_READ, PICTURE_WATER } from './pictureFixtures';
import { PICTURE_WAIT_MS, ReportPictureView } from './ReportPicture';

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
    expect(link()).toHaveAccessibleName(/4 thickness readings, Pat’s track, recorded on Garmin/);
    expect(within(link() as HTMLElement).queryAllByRole('img')).toEqual([]);
    rerender(view({ drawn: { ...PICTURE_DRAWN, track: null } }));
    // No line, so nobody's device either.
    expect(link()).toHaveAccessibleName(
      'Map of Mascoma Lake: 4 known hazards, 3 photos. Open the full map',
    );
  });

  it('says so where the track is cut short, and only beside a track', () => {
    const cut = { ...PICTURE_DRAWN, trackClipped: true };
    const { rerender } = render(view({ drawn: cut }));
    const key = () => document.querySelector('[data-slot="track-key"]');
    expect(key()).toHaveTextContent('Pat’s track · ends hidden');
    expect(link()).toHaveAccessibleName(
      /Pat’s track with its start and end hidden, recorded on Garmin fēnix 8\./,
    );
    rerender(view());
    expect(key()).not.toHaveTextContent('hidden');
    expect(link()).not.toHaveAccessibleName(/hidden/);
    rerender(view({ drawn: { ...cut, track: null } }));
    expect(key()).toBeNull();
    expect(link()).not.toHaveAccessibleName(/hidden/);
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
