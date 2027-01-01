import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const conn = vi.hoisted(() => ({
  value: {
    status: 'connecting',
    firstLoad: true,
    lastConnectedAt: null as number | null,
    lastTriedAt: null as number | null,
  },
  online: true,
  retry: vi.fn(),
}));
vi.mock('@/lib/useConnection', () => ({
  useConnection: () => conn.value,
  useBrowserOnline: () => conn.online,
  retryConnection: conn.retry,
}));
vi.mock('./RegionBackdrop', () => ({ RegionBackdrop: () => <img alt="" data-testid="region" /> }));

import { sending } from '@/lib/sends';
import { FirstLoadHold, FirstLoadSplash, OfflineOverPage } from './OfflineBoundary';

/** Offline, and never yet connected. */
const BEFORE = {
  status: 'offline',
  firstLoad: true,
  lastConnectedAt: null,
  lastTriedAt: null,
};

beforeEach(() => {
  conn.retry.mockClear();
  conn.value = { ...BEFORE, status: 'connecting' };
  conn.online = true;
});

describe('FirstLoadSplash', () => {
  it('holds on the splash while the app starts', () => {
    render(<FirstLoadSplash />);
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
  });

  it('turns into the offline screen when a first load can’t reach the server', () => {
    conn.value = { ...BEFORE, lastTriedAt: 1 };
    render(<FirstLoadSplash />);
    expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(conn.retry).toHaveBeenCalledWith(true);
  });
});

/**
 * The escalation belongs to the hold, not to the splash: from the second load of a browser session
 * the gate holds on `BootScreen`, and a skeleton that never becomes the offline screen is a page
 * that silently never loads.
 */
describe('FirstLoadHold', () => {
  it('shows the hold it is given while the app starts', () => {
    render(
      <FirstLoadHold>
        <p>skeletons</p>
      </FirstLoadHold>,
    );
    expect(screen.getByText('skeletons')).toBeInTheDocument();
  });

  it('turns any hold into the offline screen when a first load can’t reach the server', () => {
    conn.value = { ...BEFORE, lastTriedAt: 1 };
    render(
      <FirstLoadHold>
        <p>skeletons</p>
      </FirstLoadHold>,
    );
    expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeInTheDocument();
    expect(screen.queryByText('skeletons')).not.toBeInTheDocument();
  });
});

describe('OfflineOverPage', () => {
  it('draws nothing while connected or on a first load', () => {
    const { container, rerender } = render(<OfflineOverPage />);
    expect(container).toBeEmptyDOMElement();
    conn.value = BEFORE;
    rerender(<OfflineOverPage />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says how old the page is once the connection goes, and tries again', () => {
    conn.value = { ...BEFORE, firstLoad: false, lastConnectedAt: Date.now() };
    conn.online = false;
    render(<OfflineOverPage />);
    expect(screen.getByRole('status')).toHaveTextContent('You’re offline');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(conn.retry).toHaveBeenCalledWith(false);
  });

  it('the browser asks before the page goes while something sent is waiting, and not otherwise', async () => {
    const leaving = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { unmount } = render(<OfflineOverPage />);
    expect(leaving()).toBe(false);
    let land = () => {};
    const answer = new Promise<void>((resolve) => {
      land = resolve;
    });
    const sent = sending('comment', answer);
    expect(leaving()).toBe(true);
    // The page that goes as its own write lands (a watch being connected) isn't asked.
    land();
    await sent;
    expect(leaving()).toBe(false);
    void sending('flag', new Promise(() => {}));
    unmount();
    expect(leaving()).toBe(false);
  });
});
