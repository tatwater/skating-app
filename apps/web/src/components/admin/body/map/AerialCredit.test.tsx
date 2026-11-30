import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AerialCredit } from './AerialCredit';
import { adminToken } from './bodyMapPalette';

const CREDIT = 'NAIP Jun 2023';
const RANGE = 'NAIP Jul 2024 – Aug 2025';
const lines = (slot: string) =>
  [...words().querySelectorAll(`[data-slot="body-map-aerial-${slot}"]`)].map(
    (el) => el.textContent,
  );
const words = () => screen.getByRole('status');
const line = (slot: string) => words().querySelector(`[data-slot="body-map-aerial-${slot}"]`);

/**
 * What a polite live region says of a change: what it gains — nodes added, text changed (the
 * default `aria-relevant`, *additions text*). A node only removed says nothing, so a state line
 * that merely goes would leave the change unsaid.
 */
function said(region: HTMLElement, change: () => void): string {
  const observer = new MutationObserver(() => {});
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  change();
  const records = observer.takeRecords();
  observer.disconnect();
  return records
    .flatMap((r) =>
      r.type === 'characterData'
        ? [r.target.textContent ?? '']
        : // A node hidden from a reader (the line's measuring probe) is never said.
          [...r.addedNodes]
            .filter((n) => !(n instanceof HTMLElement && n.getAttribute('aria-hidden') === 'true'))
            .map((n) => n.textContent ?? ''),
    )
    .join('')
    .trim();
}

type State = Parameters<typeof AerialCredit>[0]['state'];

describe.each(['rack', 'dock'] as const)('the summer aerial’s credit, in the %s', (place) => {
  const at = (credit: string | null, state: State) => (
    <AerialCredit place={place} credit={credit} state={state} />
  );

  it('says each change of state whole, once — the dates arriving and the photograph coming in too', () => {
    const { rerender } = render(at(null, { load: 'loading' }));
    const region = words();
    expect(region).toHaveTextContent('NAIP · Loading the aerial’s dates');
    expect(said(region, () => rerender(at(CREDIT, { load: 'loading' })))).toBe(CREDIT);
    // The first view's tiles landing changes nothing on screen, so nothing is said again.
    expect(said(region, () => rerender(at(CREDIT, { load: 'loaded' })))).toBe('');
    expect(said(region, () => rerender(at(CREDIT, { load: 'failed', onRetry: vi.fn() })))).toBe(
      `${CREDIT} · Didn’t load`,
    );
    expect(said(region, () => rerender(at(CREDIT, { load: 'loaded' })))).toBe(CREDIT);
    expect(said(region, () => rerender(at(null, { load: 'zoomIn' })))).toBe('NAIP · Zoom in');
    expect(said(region, () => rerender(at(null, { load: 'none' })))).toBe('NAIP · None in view');
    // The same region throughout: the switch's description and the focus target stay put.
    expect(words()).toBe(region);
  });

  it('in: the date alone, nothing to press', () => {
    render(at(CREDIT, { load: 'loaded' }));
    expect(words()).toHaveTextContent(/^NAIP Jun 2023$/);
    expect(words()).toHaveAttribute('data-state', 'loaded');
    expect(words()).toHaveAttribute('data-place', place);
    expect(words()).toHaveAttribute('aria-live', 'polite');
    expect(words()).not.toHaveAttribute('aria-busy');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the dates on their way: NAIP and a spinner, busy, a reader told why, nothing to press', () => {
    render(at(null, { load: 'loading' }));
    expect(words()).toHaveAttribute('aria-busy', 'true');
    expect(words()).toHaveTextContent('NAIP · Loading the aerial’s dates');
    // The spinner is decorative, after NAIP on its one line, and turns only where motion is welcome.
    const line = words().querySelector('[data-slot="body-map-aerial-date"]');
    const spinner = line?.querySelector('[data-slot="spinner"]');
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(spinner?.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
    expect(line?.firstChild?.textContent).toBe('NAIP');
    expect(words().querySelectorAll('[data-slot="body-map-aerial-date"]')).toHaveLength(1);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the dates in while the first view lands: the dates alone, the spinner gone', () => {
    render(at(CREDIT, { load: 'loading' }));
    expect(words()).toHaveTextContent(/^NAIP Jun 2023$/);
    expect(words()).not.toHaveAttribute('aria-busy');
    expect(words().querySelector('[data-slot="spinner"]')).toBeNull();
  });

  it('Didn’t load with no dates: NAIP and the words, Try again described by them, runs the retry', async () => {
    const onRetry = vi.fn();
    render(at(null, { load: 'failed', onRetry }));
    expect(words()).toHaveTextContent(/^NAIP · Didn’t load$/);
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button).toHaveAccessibleDescription('NAIP · Didn’t load');
    await userEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('a photograph on screen keeps its date: Part didn’t load and Didn’t load after the dates', () => {
    const { rerender } = render(at(CREDIT, { load: 'partial', onRetry: vi.fn() }));
    expect(words()).toHaveTextContent(`${CREDIT} · Part didn’t load`);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    rerender(at(RANGE, { load: 'failed', onRetry: vi.fn() }));
    expect(words()).toHaveTextContent(`${RANGE} · Didn’t load`);
  });

  it.each([
    ['zoomIn', 'NAIP · Zoom in'],
    ['none', 'NAIP · None in view'],
  ] as const)('%s: %s — never a date, nothing to press', (load, line) => {
    // Even with dates left over from the last view: none of them is under this one.
    render(at(CREDIT, { load }));
    expect(words()).toHaveTextContent(new RegExp(`^${line}$`));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('pending: Trying again…, focusable, and pressing it again does nothing', async () => {
    const onRetry = vi.fn();
    render(at(null, { load: 'loading', onRetry, pending: true }));
    const button = screen.getByRole('button', { name: 'Trying again…' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    await userEvent.click(button);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('when the photograph recovers and the button goes, focus stays on the credit', () => {
    const onRetry = vi.fn();
    const { rerender } = render(at(CREDIT, { load: 'partial', onRetry }));
    act(() => screen.getByRole('button').focus());
    rerender(at(CREDIT, { load: 'loaded' }));
    expect(words()).toHaveFocus();
  });

  it('keeps focus on the credit where the browser blurs the button as it goes (Chromium)', () => {
    const { rerender } = render(at(CREDIT, { load: 'partial', onRetry: vi.fn() }));
    const button = screen.getByRole('button');
    act(() => button.focus());
    // Chromium's order, which jsdom doesn't make: a blur on the node that still holds focus, as
    // it is removed. Focus read from a blur would be lost here (`AerialCredit.stories` is the
    // real browser's proof).
    fireEvent.blur(button);
    fireEvent.focusOut(button);
    rerender(at(CREDIT, { load: 'loaded' }));
    expect(words()).toHaveFocus();
  });

  it('a button that goes without focus on it leaves focus where it was', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">elsewhere</button>
        {at(CREDIT, { load: 'failed', onRetry })}
      </>,
    );
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });
    act(() => screen.getByRole('button', { name: 'Try again' }).focus());
    act(() => elsewhere.focus());
    rerender(
      <>
        <button type="button">elsewhere</button>
        {at(CREDIT, { load: 'loaded' })}
      </>,
    );
    expect(elsewhere).toHaveFocus();
  });

  it('a range is one line, heard whole', () => {
    render(at(RANGE, { load: 'loaded' }));
    expect(words()).toHaveTextContent(/^NAIP Jul 2024 – Aug 2025$/);
  });
});

describe('the credit in the rack', () => {
  it('puts the state on a line of its own under the dates, and takes the id it is handed', () => {
    render(
      <AerialCredit
        place="rack"
        id="the-credit"
        credit={CREDIT}
        state={{ load: 'partial', onRetry: vi.fn() }}
      />,
    );
    expect(words()).toHaveAttribute('id', 'the-credit');
    expect(line('date')).toHaveTextContent(/^NAIP Jun 2023$/);
    expect(line('state')).toHaveTextContent(/^Part didn’t load$/);
    // The separator is for a reader only.
    expect(words().querySelector('.sr-only')).toHaveTextContent('·');
    // Chrome in the page's theme, on the rack's plate: no inks of its own, no halo.
    expect(words().style.getPropertyValue('--fg2')).toBe('');
    expect(words()).not.toHaveClass('map-halo');
    expect(screen.getByRole('button')).not.toHaveClass('bg-map-plate');
  });

  it('keeps an undated state on one line: NAIP and its words together', () => {
    for (const [load, text] of [
      ['failed', 'NAIP · Didn’t load'],
      ['zoomIn', 'NAIP · Zoom in'],
      ['none', 'NAIP · None in view'],
    ] as const) {
      const { unmount } = render(
        <AerialCredit place="rack" credit={null} state={{ load, onRetry: vi.fn() }} />,
      );
      expect(lines('date')).toEqual([text]);
      expect(line('state')).toBeNull();
      unmount();
    }
  });

  it('has no state line while the photograph is in', () => {
    render(<AerialCredit place="rack" credit={CREDIT} state={{ load: 'loaded' }} />);
    expect(line('state')).toBeNull();
    expect(words().querySelector('.sr-only')).toBeNull();
  });
});

describe('the credit in an embed’s dock', () => {
  it('is words on the map: the dark map’s ink, ringed in its ground', () => {
    render(
      <AerialCredit place="dock" credit={CREDIT} state={{ load: 'failed', onRetry: vi.fn() }} />,
    );
    expect(words()).toHaveTextContent(/^NAIP Jun 2023 · Didn’t load$/);
    expect(words()).toHaveClass('map-halo');
    expect(words().style.getPropertyValue('--fg2')).toBe(adminToken('dark', 'fg2'));
    expect(words().style.getPropertyValue('--map-ground')).toBe(adminToken('dark', 'map-earth'));
    // Try again is chrome on its own plate, in the page's theme.
    const button = screen.getByRole('button');
    expect(button).toHaveClass('bg-map-plate');
    expect(button.closest('[style*="--fg2"]')).toBeNull();
  });

  it('is one line of words, the whole credit', () => {
    render(
      <AerialCredit place="dock" credit={RANGE} state={{ load: 'partial', onRetry: vi.fn() }} />,
    );
    expect(words()).toHaveTextContent(/^NAIP Jul 2024 – Aug 2025 · Part didn’t load$/);
    expect(line('date')).toBeNull();
    expect(line('state')).toBeNull();
  });
});

/**
 * Widths for the rack's line: every glyph 6 px, the line `width` px — what a real layout would say.
 * The probe `measureTextIn` lays beside the line is measured by its text; the line itself is `width`.
 */
function laidOut(width: number): () => void {
  const rect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const probe = this.style.visibility === 'hidden';
    return { width: probe ? (this.textContent ?? '').length * 6 : width } as DOMRect;
  };
  return () => {
    HTMLElement.prototype.getBoundingClientRect = rect;
  };
}

describe('the rack’s date line: always one line', () => {
  const rack = (credit: string, load: 'loaded' | 'partial' = 'loaded') =>
    render(
      <AerialCredit
        place="rack"
        credit={credit}
        state={load === 'partial' ? { load, onRetry: vi.fn() } : { load }}
      />,
    );
  const lineEl = () => words().querySelector<HTMLElement>('[data-slot="body-map-aerial-line"]');
  let undo = () => {};
  afterEach(() => undo());

  it('shows the credit whole where it fits: no stop for the keys, nothing laid over it', () => {
    undo = laidOut(200);
    rack(RANGE);
    expect(line('date')).toHaveTextContent(RANGE);
    expect(line('date')).not.toHaveAttribute('aria-hidden');
    expect(lineEl()).not.toHaveAttribute('tabindex');
    expect(line('whole')).toBeNull();
  });

  it('shows a range’s short years where only they fit — a reader, the region and hover hear the whole', () => {
    // The range is 144 px, its short years 132 px.
    undo = laidOut(140);
    rack(RANGE);
    expect(line('date')).toHaveTextContent('NAIP Jul ’24 – Aug ’25');
    expect(line('date')).toHaveAttribute('aria-hidden', 'true');
    expect(line('date')).toHaveClass('truncate');
    expect(lineEl()).not.toHaveAttribute('data-cut');
    // The whole credit is the line's text for a reader (the short form is hidden from it)…
    expect(words().querySelector('.sr-only')).toHaveTextContent(RANGE);
    // …and laid over the line on hover or focus, so the century is never a guess.
    expect(line('whole')).toHaveTextContent(RANGE);
    expect(line('whole')).toHaveAttribute('aria-hidden', 'true');
    expect(lineEl()).toHaveAttribute('tabindex', '0');
  });

  it('cuts the short years with CSS where even they don’t fit — the text is never cut', () => {
    undo = laidOut(100);
    rack(RANGE, 'partial');
    expect(lineEl()).toHaveAttribute('data-cut');
    expect(line('date')).toHaveClass('truncate');
    expect(line('date')?.textContent).toBe('NAIP Jul ’24 – Aug ’25');
    expect(line('whole')).toHaveTextContent(RANGE);
    expect(lineEl()).toHaveAttribute('tabindex', '0');
    // The state keeps its own line, Try again its own.
    expect(line('state')).toHaveTextContent(/^Part didn’t load$/);
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveAccessibleDescription(
      `${RANGE} · Part didn’t load`,
    );
  });

  it('keeps focus on the credit when the line it was on is redrawn (a state line arriving)', () => {
    undo = laidOut(140);
    const { rerender } = rack(RANGE);
    act(() => lineEl()?.focus());
    expect(lineEl()).toHaveFocus();
    rerender(
      <AerialCredit place="rack" credit={RANGE} state={{ load: 'partial', onRetry: vi.fn() }} />,
    );
    expect(line('state')).toHaveTextContent(/^Part didn’t load$/);
    expect(words()).toHaveFocus();
  });

  it('a redraw with focus elsewhere leaves it there', () => {
    undo = laidOut(140);
    const { rerender } = render(
      <>
        <button type="button">elsewhere</button>
        <AerialCredit place="rack" credit={RANGE} state={{ load: 'loaded' }} />
      </>,
    );
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });
    act(() => elsewhere.focus());
    rerender(
      <>
        <button type="button">elsewhere</button>
        <AerialCredit place="rack" credit={RANGE} state={{ load: 'partial', onRetry: vi.fn() }} />
      </>,
    );
    expect(elsewhere).toHaveFocus();
  });

  it('never shortens a month: it is cut, whole beneath', () => {
    undo = laidOut(40);
    rack(CREDIT);
    expect(line('date')?.textContent).toBe(CREDIT);
    expect(lineEl()).toHaveAttribute('data-cut');
    expect(line('whole')).toHaveTextContent(CREDIT);
  });
});
