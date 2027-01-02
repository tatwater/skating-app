import { render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';

import { fakes, resetFakes } from '../testMocks';
import { panelFakes, panelRouter, resetPanelFakes } from './panelTestMocks';

vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import {
  CLOSING_MS,
  escBelongsElsewhere,
  focusReturnTarget,
  LAKE_SIDEBAR_SELECTOR,
  panelLakeOf,
  panelLinkState,
  panelSourceOf,
  panelTriggerKey,
  panelTriggerProps,
  pinLinkState,
  reportRowState,
  resolvePanelSource,
  restoreFocus,
  useClosePanel,
  usePanelDoor,
  usePanelViewed,
} from './panelNavigation';

beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  useChromeStore.setState({ overlay: null });
});
afterEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

describe('the door a card came through', () => {
  it('reads back what a door passed, and nothing else', () => {
    expect(panelSourceOf(panelLinkState('water_body'))).toBe('water_body');
    expect(panelSourceOf({ panelSource: 'notification', __TSR_index: 3 })).toBe('notification');
    expect(panelSourceOf({ panelSource: 'somewhere' })).toBeUndefined();
    expect(panelSourceOf({ panelSource: 3 })).toBeUndefined();
    expect(panelSourceOf(null)).toBeUndefined();
    expect(panelSourceOf('water_body')).toBeUndefined();
  });

  it('reads back the lake and the bay a door named, and nothing malformed', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    expect(panelLakeOf(panelLinkState('water_body', bay))).toEqual(bay);
    expect(panelLakeOf(panelLinkState('water_body', { bodyId: 'w1' }))).toEqual({ bodyId: 'w1' });
    expect(panelLakeOf({ panelLake: { bodyId: 'w1', subAreaId: 4 } })).toEqual({ bodyId: 'w1' });
    for (const state of [
      null,
      'w1',
      {},
      { panelLake: null },
      { panelLake: 'w1' },
      { panelLake: {} },
    ])
      expect(panelLakeOf(state)).toBeNull();
  });

  it('keeps the door it opened by when the report sheet over it replaces the state', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    panelFakes.state = panelLinkState('water_body', bay);
    const { result, rerender } = renderHook(() => usePanelDoor(null));
    panelFakes.state = { reportSheet: true };
    rerender();
    expect(result.current).toEqual({ source: 'water_body', behind: bay });
    // A door that names no lake (a pin): the one the map was on.
    panelFakes.state = panelLinkState('map');
    expect(renderHook(() => usePanelDoor(bay)).result.current).toEqual({
      source: 'map',
      behind: bay,
    });
  });

  it('a pin on a lake’s page names the lake and its bay, one step back', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    const pin = pinLinkState({ pathname: '/water/w1', state: { key: 'k' } }, bay);
    expect(panelSourceOf(pin)).toBe('map');
    expect(panelLakeOf(pin)).toEqual(bay);
    expect(pin).toMatchObject({ panelSteps: 1 });
    // The map's focus can name a hazard too; the way back doesn't.
    const focus = { bodyId: 'w1', hazardId: 'h1' };
    expect(pinLinkState({ pathname: '/water/w1', state: null }, focus)).toEqual({
      panelSource: 'map',
      panelLake: { bodyId: 'w1' },
      panelSteps: 1,
    });
  });

  it('a pin pressed over a card that knows its lake’s page is a step further from it', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    const over = (state: unknown) => pinLinkState({ pathname: '/hazard/h0', state }, null);
    const first = over(panelLinkState('water_body', bay));
    expect(first).toEqual({ panelSource: 'map', panelLake: bay, panelSteps: 2 });
    expect(over(first)).toEqual({ panelSource: 'map', panelLake: bay, panelSteps: 3 });
  });

  it('a pin pressed over a report, or a hazard opened from one, is so far from the report too', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    const over = (pathname: string, state: unknown) => pinLinkState({ pathname, state }, null);
    const first = over('/report/r1', panelLinkState('water_body', bay));
    expect(first).toEqual({
      panelSource: 'map',
      panelLake: bay,
      panelSteps: 2,
      panelReport: 1,
    });
    expect(over('/hazard/h1', first)).toMatchObject({ panelSteps: 3, panelReport: 2 });
    // Opened from a report that no lake's page is behind: an email's, or one over Latest.
    expect(over('/report/r1', {})).toEqual({ panelSource: 'map', panelReport: 1 });
    expect(over('/hazard/h1', reportRowState())).toEqual({ panelSource: 'map', panelReport: 2 });
  });

  it('a pin pressed anywhere else says only that it was a pin', () => {
    const plain = panelLinkState('map');
    const focus = { bodyId: 'w1' };
    expect(pinLinkState({ pathname: '/', state: {} }, null)).toEqual(plain);
    expect(pinLinkState({ pathname: '/water/w1', state: {} }, null)).toEqual(plain);
    // Over a card from a notification: its lake is on the map, but its page isn't behind it.
    const card = { pathname: '/hazard/h1', state: panelLinkState('notification') };
    expect(pinLinkState(card, focus)).toEqual(plain);
    // Steps nobody could have taken are no steps.
    for (const panelSteps of [0, -1, 1.5, '1', undefined]) {
      const state = { ...panelLinkState('map', focus), panelSteps };
      expect(pinLinkState({ pathname: '/hazard/h1', state }, focus)).toEqual(plain);
    }
  });

  it('counts a card with no door and no history as deep-linked, and an unnamed in-app door as nothing', () => {
    expect(resolvePanelSource(undefined, false)).toBe('deep_link');
    expect(resolvePanelSource({}, true)).toBeNull();
    expect(resolvePanelSource(panelLinkState('map'), true)).toBe('map');
    expect(resolvePanelSource(panelLinkState('map'), false)).toBe('map');
  });

  it('keys the rows that open a card', () => {
    expect(panelTriggerKey('hazard', 'h1')).toBe('hazard:h1');
    expect(panelTriggerProps('report', 'r1')).toEqual({ 'data-panel-trigger': 'report:r1' });
  });
});

describe('useClosePanel', () => {
  const lake = { bodyId: 'w1' };

  it('steps back when it was opened from the lake it names, with history to pop', () => {
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('water_body');
    const { result } = renderHook(() => useClosePanel(lake, lake));
    result.current();
    expect(panelFakes.back).toHaveBeenCalledOnce();
    expect(panelFakes.navigate).not.toHaveBeenCalled();
  });

  it.each([1, 3])(
    'steps back %i to the lake’s page from a pin pressed that far from it',
    (steps) => {
      panelFakes.canGoBack = true;
      panelFakes.state = { ...panelLinkState('map', lake), panelSteps: steps };
      renderHook(() => useClosePanel(lake, lake)).result.current();
      expect(panelFakes.back).toHaveBeenCalledExactlyOnceWith(-steps);
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    },
  );

  it('steps back once: a second Esc doesn’t step past the lake, before the step lands or after', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('water_body');
    const { result, rerender } = renderHook(() => useClosePanel(lake, lake));
    result.current();
    result.current();
    // The step landed: the card, still on the page, reads the lake's own entry, which has no door.
    panelFakes.state = undefined;
    rerender();
    result.current();
    expect(panelFakes.back).toHaveBeenCalledOnce();
    expect(panelFakes.navigate).not.toHaveBeenCalled();
    // A close that never landed is never the last word: the card can be closed again.
    vi.advanceTimersByTime(CLOSING_MS);
    result.current();
    expect(panelFakes.navigate).toHaveBeenCalledOnce();
  });

  it('goes where the bar says when that isn’t the page behind: a bay’s card from its lake, or after a reload', () => {
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('water_body');
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    renderHook(() => useClosePanel(bay, lake)).result.current();
    renderHook(() => useClosePanel(lake)).result.current();
    expect(panelFakes.back).not.toHaveBeenCalled();
    expect(panelFakes.navigate.mock.calls.map(([to]) => to.search)).toEqual([{ sub: 's1' }, {}]);
  });

  it('while it loads, goes back to the lake it was opened over, and to Explore from nowhere', () => {
    const bay = { bodyId: 'w1', subAreaId: 's1' };
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('water_body');
    renderHook(() => useClosePanel(undefined, bay)).result.current();
    expect(panelFakes.back).toHaveBeenCalledOnce();
    // From a pin over a card with no lake's page behind it: no step to take, but the same lake.
    panelFakes.state = panelLinkState('map');
    renderHook(() => useClosePanel(undefined, bay)).result.current();
    expect(panelFakes.navigate).toHaveBeenLastCalledWith({
      to: '/water/$id',
      params: { id: 'w1' },
      search: { sub: 's1' },
      replace: true,
    });
    renderHook(() => useClosePanel(undefined)).result.current();
    expect(panelFakes.navigate).toHaveBeenLastCalledWith({ to: '/', replace: true });
  });

  it('replaces to the lake on a deep link — never history.back()', () => {
    const { result } = renderHook(() => useClosePanel({ bodyId: 'w1', subAreaId: 's1' }));
    result.current();
    expect(panelFakes.back).not.toHaveBeenCalled();
    expect(panelFakes.navigate).toHaveBeenCalledWith({
      to: '/water/$id',
      params: { id: 'w1' },
      search: { sub: 's1' },
      replace: true,
    });
  });

  it('replaces to the lake when the in-app door was somewhere else', () => {
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('notification');
    const { result } = renderHook(() => useClosePanel(lake));
    result.current();
    expect(panelFakes.back).not.toHaveBeenCalled();
    expect(panelFakes.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/water/$id', search: {}, replace: true }),
    );
  });

  it('goes to Explore when the card has no lake, as its bar says', () => {
    panelFakes.canGoBack = true;
    panelFakes.state = panelLinkState('water_body');
    const { result } = renderHook(() => useClosePanel(null, lake));
    result.current();
    expect(panelFakes.back).not.toHaveBeenCalled();
    expect(panelFakes.navigate).toHaveBeenCalledWith({ to: '/', replace: true });
  });
});

describe('usePanelViewed', () => {
  it('fires once per card, with the door', () => {
    panelFakes.state = panelLinkState('water_body');
    panelFakes.canGoBack = true;
    const { rerender } = renderHook(({ id }) => usePanelViewed('report_viewed', id), {
      initialProps: { id: 'r1' },
    });
    rerender({ id: 'r1' });
    expect(fakes.capture).toHaveBeenCalledTimes(1);
    expect(fakes.capture).toHaveBeenCalledWith('report_viewed', { source: 'water_body' });
    rerender({ id: 'r2' });
    expect(fakes.capture).toHaveBeenCalledTimes(2);
  });

  it('says deep_link with no door and no history', () => {
    renderHook(() => usePanelViewed('hazard_viewed', 'h1'));
    expect(fakes.capture).toHaveBeenCalledWith('hazard_viewed', { source: 'deep_link' });
  });

  it('counts nothing for an in-app door that didn’t say', () => {
    panelFakes.canGoBack = true;
    renderHook(() => usePanelViewed('bounty_viewed', 'b1'));
    expect(fakes.capture).not.toHaveBeenCalled();
  });
});

describe('escBelongsElsewhere', () => {
  it('yields Esc to an open top-bar plate', () => {
    expect(escBelongsElsewhere()).toBe(false);
    useChromeStore.setState({ overlay: 'search' });
    expect(escBelongsElsewhere()).toBe(true);
  });

  it('yields Esc to the report sheet open over the card', () => {
    window.history.replaceState(null, '', '/report/r1?post=new');
    expect(escBelongsElsewhere()).toBe(true);
  });
});

describe('focus return', () => {
  const sync = (fn: () => void) => fn();

  it('prefers the opener when it survived, then the row, then the sidebar', () => {
    render(
      <div>
        <button type="button">opener</button>
        <a href="/report/r1" data-panel-trigger="report:r1">
          row
        </a>
        <aside data-slot="lake-sidebar">sidebar</aside>
      </div>,
    );
    const opener = document.querySelector('button') as HTMLElement;
    const row = document.querySelector('a') as HTMLElement;
    const sidebar = document.querySelector(LAKE_SIDEBAR_SELECTOR) as HTMLElement;
    expect(focusReturnTarget({ opener, key: 'report:r1' })).toBe(opener);
    expect(focusReturnTarget({ opener: null, key: 'report:r1' })).toBe(row);
    expect(focusReturnTarget({ opener: null, key: 'report:r2' })).toBe(sidebar);
    sidebar.remove();
    expect(focusReturnTarget({ opener: null, key: 'report:r2' })).toBeNull();
  });

  it('focuses the row once it appears, giving the region a programmatic stop', () => {
    const queue: Array<() => void> = [];
    restoreFocus({ opener: null, key: 'report:r1' }, { schedule: (fn) => queue.push(fn) });
    // The lake page hasn't rendered its rows yet: keep looking.
    queue.shift()?.();
    expect(queue).toHaveLength(1);
    render(<aside data-slot="lake-sidebar">sidebar</aside>);
    queue.shift()?.();
    const sidebar = document.querySelector(LAKE_SIDEBAR_SELECTOR) as HTMLElement;
    expect(document.activeElement).toBe(sidebar);
    expect(sidebar).toHaveAttribute('tabindex', '-1');
  });

  it.each([
    ['half off the edge, and the page keeps its place', 280, 0],
    ['out of sight, and is scrolled to', 900, 1],
  ])('focuses a row that’s %s', (_, top, scrolls) => {
    render(
      <div data-scroll-restoration-id="latest-feed">
        <a href="/report/r1" data-panel-trigger="report:r1">
          row
        </a>
      </div>,
    );
    const row = document.querySelector('a') as HTMLElement;
    const feed = row.parentElement as HTMLElement;
    feed.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300);
    row.getBoundingClientRect = () => new DOMRect(0, top, 300, 80);
    row.scrollIntoView = vi.fn();
    const focus = vi.spyOn(row, 'focus');
    restoreFocus({ opener: null, key: 'report:r1' }, { schedule: sync });
    expect(document.activeElement).toBe(row);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(row.scrollIntoView).toHaveBeenCalledTimes(scrolls);
  });

  it('settles on the page when nothing better arrives', () => {
    render(
      <main data-slot="skater-page" tabIndex={-1}>
        page
      </main>,
    );
    restoreFocus({ opener: null, key: 'report:r1' }, { frames: 2, schedule: sync });
    expect(document.activeElement).toBe(document.querySelector('main'));
  });

  it('leaves focus alone when the page already placed it', () => {
    render(
      <div>
        <input aria-label="search" />
        <a href="/report/r1" data-panel-trigger="report:r1">
          row
        </a>
      </div>,
    );
    const input = document.querySelector('input') as HTMLElement;
    input.focus();
    restoreFocus({ opener: null, key: 'report:r1' }, { schedule: sync });
    expect(document.activeElement).toBe(input);
  });

  it('runs on animation frames by default', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
      fn(0);
      return 0;
    });
    render(
      <a href="/hazard/h1" data-panel-trigger="hazard:h1">
        row
      </a>,
    );
    restoreFocus({ opener: null, key: 'hazard:h1' });
    expect(document.activeElement).toBe(document.querySelector('a'));
    raf.mockRestore();
  });
});
