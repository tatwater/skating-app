import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { FirstLoadHold, FirstLoadSplash, OfflineOverPage, OPENED_BY_MS } from './OfflineBoundary';
import { TRYING_MS, UNSENT_WORDS } from './SystemScreens';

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

  it('the offline screen says so when something they sent would go with the page', async () => {
    conn.value = BEFORE;
    let land = () => {};
    const sent = sending('comment', new Promise<void>((done) => (land = done)));
    render(<FirstLoadSplash />);
    expect(screen.getByText(UNSENT_WORDS.offline)).toBeInTheDocument();
    await act(async () => {
      land();
      await sent;
    });
    expect(screen.queryByText(UNSENT_WORDS.offline)).toBeNull();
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

describe('a hold with a connection, and nothing opening', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('says that it’s taking long, has something to press, and goes once the page is there', () => {
    const { rerender } = render(<FirstLoadHold>{null}</FirstLoadHold>);
    pass(OPENED_BY_MS - 1);
    expect(screen.queryByRole('heading')).toBeNull();
    pass(1);
    expect(screen.getByRole('heading', { name: 'Still opening' })).toBeInTheDocument();
    conn.retry.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(conn.retry).toHaveBeenCalledWith(true);
    // It may have left the page as it is, so it says that it's trying, for a moment.
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
    pass(TRYING_MS);
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-busy');
    rerender(<p>the page</p>);
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('says what the hold knows instead, and “You’re offline” before either', () => {
    const view = () => (
      <FirstLoadHold late={<p>something truer</p>}>
        <p>skeletons</p>
      </FirstLoadHold>
    );
    const { rerender } = render(view());
    pass(OPENED_BY_MS);
    expect(screen.getByText('something truer')).toBeInTheDocument();
    expect(screen.queryByText('skeletons')).toBeNull();
    conn.value = BEFORE;
    rerender(view());
    expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeInTheDocument();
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
});
