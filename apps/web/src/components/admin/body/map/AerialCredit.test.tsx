import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AerialCredit } from './AerialCredit';
import { adminToken } from './bodyMapPalette';

const CREDIT = 'NAIP Jun 2023';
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
        : [...r.addedNodes].map((n) => n.textContent ?? ''),
    )
    .join('')
    .trim();
}

describe.each(['rack', 'dock'] as const)('the summer aerial’s credit, in the %s', (place) => {
  it('says each change of state whole, the date with it — the photograph coming in too', () => {
    const at = (credit: string, state: Parameters<typeof AerialCredit>[0]['state']) => (
      <AerialCredit place={place} credit={credit} state={state} />
    );
    const { rerender } = render(at('NAIP', { load: 'loading' }));
    const region = words();
    // The month arrives while it loads; then it all comes; then a pan's cells don't.
    expect(said(region, () => rerender(at(CREDIT, { load: 'loading' })))).toBe(
      `${CREDIT} · Loading…`,
    );
    expect(said(region, () => rerender(at(CREDIT, { load: 'loaded' })))).toBe(CREDIT);
    expect(said(region, () => rerender(at(CREDIT, { load: 'failed', onRetry: vi.fn() })))).toBe(
      `${CREDIT} · Didn’t load`,
    );
    expect(said(region, () => rerender(at(CREDIT, { load: 'loaded' })))).toBe(CREDIT);
    // The same region throughout: the switch's description and the focus target stay put.
    expect(words()).toBe(region);
  });

  it('in: the date alone, nothing to press', () => {
    render(<AerialCredit place={place} credit={CREDIT} state={{ load: 'loaded' }} />);
    expect(words()).toHaveTextContent(/^NAIP Jun 2023$/);
    expect(words()).toHaveAttribute('data-state', 'loaded');
    expect(words()).toHaveAttribute('data-place', place);
    expect(words()).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('loading: says so, still, with nothing to press', () => {
    render(<AerialCredit place={place} credit={CREDIT} state={{ load: 'loading' }} />);
    expect(words()).toHaveTextContent(`${CREDIT} · Loading…`);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('failed: Try again, described by the credit, runs the retry', async () => {
    const onRetry = vi.fn();
    render(<AerialCredit place={place} credit={CREDIT} state={{ load: 'failed', onRetry }} />);
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button).toHaveAccessibleDescription(`${CREDIT} · Didn’t load`);
    await userEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('partial: the short words, Try again beside them', () => {
    render(
      <AerialCredit place={place} credit="NAIP" state={{ load: 'partial', onRetry: vi.fn() }} />,
    );
    expect(words()).toHaveTextContent('NAIP · Part didn’t load');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('pending: Trying again…, focusable, and pressing it again does nothing', async () => {
    const onRetry = vi.fn();
    render(
      <AerialCredit
        place={place}
        credit={CREDIT}
        state={{ load: 'loading', onRetry, pending: true }}
      />,
    );
    const button = screen.getByRole('button', { name: 'Trying again…' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    await userEvent.click(button);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('when the photograph recovers and the button goes, focus stays on the credit', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <AerialCredit place={place} credit={CREDIT} state={{ load: 'partial', onRetry }} />,
    );
    act(() => screen.getByRole('button').focus());
    rerender(<AerialCredit place={place} credit={CREDIT} state={{ load: 'loaded' }} />);
    expect(words()).toHaveFocus();
  });

  it('keeps focus on the credit where the browser blurs the button as it goes (Chromium)', () => {
    const { rerender } = render(
      <AerialCredit place={place} credit={CREDIT} state={{ load: 'partial', onRetry: vi.fn() }} />,
    );
    const button = screen.getByRole('button');
    act(() => button.focus());
    // Chromium's order, which jsdom doesn't make: a blur on the node that still holds focus, as
    // it is removed. Focus read from a blur would be lost here (`AerialCredit.stories` is the
    // real browser's proof).
    fireEvent.blur(button);
    fireEvent.focusOut(button);
    rerender(<AerialCredit place={place} credit={CREDIT} state={{ load: 'loaded' }} />);
    expect(words()).toHaveFocus();
  });

  it('a button that goes without focus on it leaves focus where it was', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">elsewhere</button>
        <AerialCredit place={place} credit={CREDIT} state={{ load: 'failed', onRetry }} />
      </>,
    );
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });
    act(() => screen.getByRole('button', { name: 'Try again' }).focus());
    act(() => elsewhere.focus());
    rerender(
      <>
        <button type="button">elsewhere</button>
        <AerialCredit place={place} credit={CREDIT} state={{ load: 'loaded' }} />
      </>,
    );
    expect(elsewhere).toHaveFocus();
  });
});

describe('the credit in the rack', () => {
  it('puts the state on a line of its own under the date, and takes the id it is handed', () => {
    render(
      <AerialCredit
        place="rack"
        id="the-credit"
        credit={CREDIT}
        state={{ load: 'failed', onRetry: vi.fn() }}
      />,
    );
    expect(words()).toHaveAttribute('id', 'the-credit');
    expect(line('date')).toHaveTextContent(/^NAIP Jun 2023$/);
    expect(line('state')).toHaveTextContent(/^Didn’t load$/);
    // The separator is for a reader only.
    expect(words().querySelector('.sr-only')).toHaveTextContent('·');
    // Chrome in the page's theme, on the rack's plate: no inks of its own, no halo.
    expect(words().style.getPropertyValue('--fg2')).toBe('');
    expect(words()).not.toHaveClass('map-halo');
    expect(screen.getByRole('button')).not.toHaveClass('bg-map-plate');
  });

  it('has no state line while the photograph is in', () => {
    render(<AerialCredit place="rack" credit={CREDIT} state={{ load: 'loaded' }} />);
    expect(line('state')).toBeNull();
    expect(words().querySelector('.sr-only')).toBeNull();
  });
});

describe('the credit in an embed’s dock', () => {
  it('is one line on the map: the dark map’s ink, ringed in its ground', () => {
    render(
      <AerialCredit place="dock" credit={CREDIT} state={{ load: 'failed', onRetry: vi.fn() }} />,
    );
    expect(words()).toHaveTextContent(/^NAIP Jun 2023 · Didn’t load$/);
    expect(line('date')).toBeNull();
    expect(words()).toHaveClass('map-halo');
    expect(words().style.getPropertyValue('--fg2')).toBe(adminToken('dark', 'fg2'));
    expect(words().style.getPropertyValue('--map-ground')).toBe(adminToken('dark', 'map-earth'));
    // Try again is chrome on its own plate, in the page's theme.
    const button = screen.getByRole('button');
    expect(button).toHaveClass('bg-map-plate');
    expect(button.closest('[style*="--fg2"]')).toBeNull();
  });
});
