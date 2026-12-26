import type { NwsAlert } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { polyfillAnimate } from '../panels/panelTestMocks';
import {
  ALERTS_IN_STRIP,
  ALERTS_TITLE,
  AlertStripView,
  alertMeasure,
  alertsMoreLabel,
  anyLineCut,
  NWS_FOOT,
} from './AlertStrip';

/**
 * The alert strip: bounded in the sidebar's header, with every alert in full a press away. jsdom
 * lays nothing out, so "is a line cut" is driven through its one seam (`alertMeasure.cut`); the
 * story (`Explore sidebar / Weather alerts, many`) proves the real thing in a browser.
 */

beforeAll(polyfillAnimate);

let cut = false;
const resized: Array<() => void> = [];
/** Every observer's `disconnect`, so a test can say the strip let go of its own. */
const disconnect = vi.fn();
beforeEach(() => {
  cut = false;
  resized.length = 0;
  disconnect.mockClear();
  vi.spyOn(alertMeasure, 'cut').mockImplementation(() => cut);
  vi.spyOn(globalThis, 'ResizeObserver').mockImplementation(function (
    this: unknown,
    callback: ResizeObserverCallback,
  ) {
    return {
      observe: () => resized.push(() => callback([], {} as ResizeObserver)),
      unobserve: () => {},
      disconnect,
    } as unknown as ResizeObserver;
  } as never);
});
afterEach(() => vi.restoreAllMocks());

/** The column's width changes: the observer hears it, as a browser tells it after a layout. */
const widthChanges = (nowCut: boolean) =>
  act(() => {
    cut = nowCut;
    for (const tell of resized) tell();
  });

const alert = (id: string, over: Partial<NwsAlert> = {}): NwsAlert => ({
  id,
  event: 'Flood Warning',
  severity: 'Severe',
  areaDesc: `Area ${id}`,
  headline: `Flood Warning ${id} issued December 23 at 10:51PM EST by NWS Gray ME`,
  zones: [],
  states: ['NH'],
  ...over,
});

const FIVE = ['a', 'b', 'c', 'd', 'e'].map((id) => alert(id));
const strip = () => screen.getByRole('region', { name: 'National Weather Service alerts' });

describe('AlertStripView', () => {
  it('draws a short list whole, with nothing more to press', () => {
    render(<AlertStripView alerts={FIVE.slice(0, ALERTS_IN_STRIP)} />);
    expect(within(strip()).getAllByRole('listitem')).toHaveLength(ALERTS_IN_STRIP);
    expect(strip()).toHaveTextContent('Flood Warning — Area a');
    expect(strip()).toHaveTextContent(NWS_FOOT);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('clamps each line of the strip, so one long alert can’t take the column', () => {
    render(<AlertStripView alerts={[alert('a')]} />);
    const clamped = strip().querySelectorAll('[data-clamp]');
    // The event-and-area line and the headline.
    expect(clamped).toHaveLength(2);
    for (const el of clamped) {
      expect(el).toHaveClass('line-clamp-2');
      // A run with no break in it wraps into the clamp, never past the column's edge unseen.
      expect(el).toHaveClass('[overflow-wrap:anywhere]');
    }
  });

  it('draws the first two of many and says how many there are', () => {
    render(<AlertStripView alerts={FIVE} />);
    expect(within(strip()).getAllByRole('listitem')).toHaveLength(ALERTS_IN_STRIP);
    expect(strip()).not.toHaveTextContent('Area c');
    expect(screen.getByRole('button', { name: 'Read all 5 alerts' })).toBeInTheDocument();
    // Still attributed, with some alerts behind the button.
    expect(strip()).toHaveTextContent(NWS_FOOT);
  });

  it('opens every alert in full, uncut, and gives focus back on Escape', async () => {
    const user = userEvent.setup();
    render(<AlertStripView alerts={FIVE} />);
    const more = screen.getByRole('button', { name: 'Read all 5 alerts' });
    await user.click(more);
    const dialog = await screen.findByRole('dialog', { name: ALERTS_TITLE });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(5);
    for (const a of FIVE) {
      expect(within(dialog).getByText(`Flood Warning — Area ${a.id}`)).toBeInTheDocument();
      expect(within(dialog).getByText(a.headline as string)).toBeInTheDocument();
    }
    expect(dialog.querySelector('[data-clamp]')).toBeNull();
    expect(within(dialog).getByText(NWS_FOOT)).toBeInTheDocument();
    // On the words, so the arrow keys scroll a long list.
    await waitFor(() => expect(dialog.querySelector('[data-slot="dialog-body"]')).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('offers the rest of one alert’s words exactly while a line is cut', async () => {
    const user = userEvent.setup();
    cut = true;
    const long = alert('a', { areaDesc: 'Northern Oxford; Northern Franklin; Central Somerset' });
    render(<AlertStripView alerts={[long]} />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
    // The width grows and the line fits: nothing more to read.
    await widthChanges(false);
    expect(screen.queryByRole('button')).toBeNull();
    // It narrows again.
    await widthChanges(true);
    await user.click(screen.getByRole('button', { name: 'Read more' }));
    const dialog = await screen.findByRole('dialog', { name: ALERTS_TITLE });
    expect(
      within(dialog).getByText(
        'Flood Warning — Northern Oxford; Northern Franklin; Central Somerset',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks again when the alerts change', () => {
    const { rerender } = render(<AlertStripView alerts={[alert('a')]} />);
    expect(screen.queryByRole('button')).toBeNull();
    cut = true;
    rerender(<AlertStripView alerts={[alert('b')]} />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
  });

  it('keeps its button under an open dialog, and gives the focus to the strip when nothing is left to read', async () => {
    const user = userEvent.setup();
    cut = true;
    render(<AlertStripView alerts={[alert('a')]} />);
    await user.click(screen.getByRole('button', { name: 'Read more' }));
    const dialog = await screen.findByRole('dialog', { name: ALERTS_TITLE });
    // The column widens behind the dialog and the line fits: the button stays for the way back.
    await widthChanges(false);
    expect(screen.getByRole('button', { name: 'Read more', hidden: true })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Nothing more to read: the button goes, and the focus is the strip's, never the page's.
    await waitFor(() => expect(strip()).toHaveFocus());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('gives the focus back to its button when there is still more to read', async () => {
    const user = userEvent.setup();
    cut = true;
    render(<AlertStripView alerts={[alert('a')]} />);
    const more = screen.getByRole('button', { name: 'Read more' });
    await user.click(more);
    await screen.findByRole('dialog', { name: ALERTS_TITLE });
    // It fits for a moment behind the dialog, and is cut again before the dialog closes.
    await widthChanges(false);
    await widthChanges(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('keeps its button while it holds the focus, and lets it go when the focus moves on', async () => {
    cut = true;
    render(<AlertStripView alerts={[alert('a')]} />);
    const more = screen.getByRole('button', { name: 'Read more' });
    act(() => more.focus());
    await widthChanges(false);
    expect(more).toBeInTheDocument();
    expect(more).toHaveFocus();
    // The window loses the focus: the button is blurred, and is still the active element.
    fireEvent.blur(more);
    expect(more).toBeInTheDocument();
    expect(more).toHaveFocus();
    // The focus moves on: nothing holds the button, and there is nothing more to read.
    act(() => more.blur());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks again when a face loads and reflows it, and stops listening once it goes', () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    try {
      const { unmount } = render(<AlertStripView alerts={[alert('a')]} />);
      expect(screen.queryByRole('button')).toBeNull();
      cut = true;
      act(() => {
        fonts.dispatchEvent(new Event('loadingdone'));
      });
      expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
      unmount();
      const asked = vi.mocked(alertMeasure.cut).mock.calls.length;
      fonts.dispatchEvent(new Event('loadingdone'));
      expect(vi.mocked(alertMeasure.cut).mock.calls.length).toBe(asked);
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('stops listening when it goes', () => {
    const { unmount } = render(<AlertStripView alerts={[alert('a')]} />);
    expect(resized).toHaveLength(1);
    expect(disconnect).not.toHaveBeenCalled();
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    // A late tell from a dead observer changes nothing, and throws nothing.
    expect(() => widthChanges(true)).not.toThrow();
  });

  it('counts both of two, on the one line that draws only the first', async () => {
    render(<AlertStripView alerts={FIVE.slice(0, 2)} />);
    await widthChanges(true);
    // Both are in the button and CSS draws one: *Read more* where both alerts are on the strip.
    expect(screen.getByRole('button')).toHaveTextContent('Read moreRead all 2');
  });

  it('draws nothing with no alert', () => {
    render(<AlertStripView alerts={[]} />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(resized).toHaveLength(0);
  });
});

describe('alertsMoreLabel', () => {
  it('counts the alerts when some aren’t drawn, and only then', () => {
    expect(alertsMoreLabel(1)).toBe('Read more');
    expect(alertsMoreLabel(ALERTS_IN_STRIP)).toBe('Read more');
    expect(alertsMoreLabel(ALERTS_IN_STRIP + 1)).toBe('Read all 3 alerts');
    expect(alertsMoreLabel(12)).toBe('Read all 12 alerts');
  });
});

describe('anyLineCut', () => {
  const line = (scrollHeight: number, clientHeight: number, clamp = true) => {
    const el = document.createElement('span');
    if (clamp) el.setAttribute('data-clamp', '');
    Object.defineProperty(el, 'scrollHeight', { value: scrollHeight });
    Object.defineProperty(el, 'clientHeight', { value: clientHeight });
    return el;
  };
  const root = (...lines: HTMLElement[]) => {
    const ul = document.createElement('ul');
    ul.append(...lines);
    return ul;
  };

  it('is true when a clamped line’s words run past its box', () => {
    vi.restoreAllMocks();
    expect(anyLineCut(root(line(38, 38), line(76, 38)))).toBe(true);
    // The least a cut can be: three lines' words in two lines' box, at 16 px and at 28 px.
    expect(anyLineCut(root(line(61, 41)))).toBe(true);
    expect(anyLineCut(root(line(107, 71)))).toBe(true);
  });

  it('is false when every clamped line fits, to the pixel a rounding can add', () => {
    vi.restoreAllMocks();
    expect(anyLineCut(root(line(38, 38), line(39, 38)))).toBe(false);
    expect(anyLineCut(root())).toBe(false);
  });

  it('is false for the pixels a large face stands over its line', () => {
    vi.restoreAllMocks();
    // Measured in Chromium at a 28 px and a 32 px root: whole lines, two pixels over their boxes.
    expect(anyLineCut(root(line(37, 36), line(73, 71), line(67, 66)))).toBe(false);
    expect(anyLineCut(root(line(42, 41), line(83, 81), line(77, 75)))).toBe(false);
    // And a box with no height (a hidden column) has nothing cut.
    expect(anyLineCut(root(line(0, 0)))).toBe(false);
  });

  it('is true when a line isn’t drawn at all, on a strip that is', () => {
    vi.restoreAllMocks();
    const strip = root(line(38, 38), line(0, 0));
    Object.defineProperty(strip, 'clientHeight', { value: 38 });
    expect(anyLineCut(strip)).toBe(true);
  });

  it('asks only the clamped lines', () => {
    vi.restoreAllMocks();
    expect(anyLineCut(root(line(76, 38, false)))).toBe(false);
  });
});
