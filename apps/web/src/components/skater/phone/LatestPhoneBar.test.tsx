import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { LatestPhoneBar } from './LatestPhoneBar';

/** What the router writes on each page it pushes; the browser hands it back on Back. */
const arriveAt = (key: string | null, path = '/latest') =>
  window.history.replaceState(key === null ? null : { __TSR_key: key }, '', path);
const pane = () => useChromeStore.getState().latestPhonePane;

beforeEach(() => useChromeStore.setState({ latestPhonePane: 'feed' }));
afterEach(() => arriveAt(null, '/'));

describe('LatestPhoneBar', () => {
  it('finds the column it was left on when Back returns to the same page', () => {
    arriveAt('latest-1');
    const first = render(<LatestPhoneBar filterCount={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wanted' }));
    // A bounty opens: the browser is on its page before Latest unmounts.
    arriveAt('bounty-1', '/bounty/1');
    first.unmount();
    expect(pane()).toBe('feed');

    arriveAt('latest-1');
    render(<LatestPhoneBar filterCount={0} />);
    expect(pane()).toBe('wanted');
    expect(screen.getByRole('button', { name: 'Wanted' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('finds it too when Latest was pressed again while it was up', () => {
    arriveAt('latest-4');
    const first = render(<LatestPhoneBar filterCount={0} />);
    arriveAt('latest-5');
    first.rerender(<LatestPhoneBar filterCount={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wanted' }));
    // The page can draw once more with the browser already on the next one.
    arriveAt('bounty-2', '/bounty/2');
    first.rerender(<LatestPhoneBar filterCount={1} />);
    first.unmount();

    arriveAt('latest-5');
    render(<LatestPhoneBar filterCount={0} />);
    expect(pane()).toBe('wanted');
  });

  it('opens a fresh Latest on the reports, and keeps nothing for a page with no key', () => {
    arriveAt('latest-2');
    const first = render(<LatestPhoneBar filterCount={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wanted' }));
    first.unmount();
    arriveAt('latest-3');
    const second = render(<LatestPhoneBar filterCount={0} />);
    expect(pane()).toBe('feed');
    second.unmount();

    arriveAt(null);
    const third = render(<LatestPhoneBar filterCount={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wanted' }));
    third.unmount();
    render(<LatestPhoneBar filterCount={0} />);
    expect(pane()).toBe('feed');
  });
});
