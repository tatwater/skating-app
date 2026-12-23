import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchView } from '@/lib/watchConnection';
import { connectedSummary } from './AccountSection';
import {
  ReportingSection,
  type ReportingSectionProps,
  type WatchRowProps,
} from './ReportingSection';
import { useWatchRow } from './useWatchRow';

const m = vi.hoisted(() => ({
  status: undefined as unknown,
  auth: { isLoading: false, isAuthenticated: true },
  begin: vi.fn(),
  disconnect: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => m.auth,
  useQuery: (_ref: unknown, args: unknown) => (args === 'skip' ? undefined : m.status),
  useMutation: (ref: unknown) =>
    getFunctionName(ref as never) === 'connections:begin' ? m.begin : m.disconnect,
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

beforeEach(() => {
  vi.clearAllMocks();
  m.status = undefined;
  m.auth = { isLoading: false, isAuthenticated: true };
});

const base: ReportingSectionProps = {
  excludeTracks: false,
  strava: 'not-connected',
  stravaSince: null,
  canConnect: true,
  stravaBusy: false,
  stravaFailed: false,
  onShowPutInChange: () => {},
  onExcludeTracksChange: () => {},
  onConnectStrava: () => {},
  onDisconnectStrava: () => {},
};

const watch = (view: WatchView, over: Partial<WatchRowProps> = {}): WatchRowProps => ({
  provider: 'garmin',
  view,
  canConnect: true,
  connecting: false,
  disconnecting: false,
  onContinue: vi.fn(),
  onCancel: vi.fn(),
  onDisconnect: vi.fn(async () => true),
  ...over,
});

const accounts = () =>
  screen.getAllByRole('generic').filter((el) => el.dataset.slot === 'connected-account');

describe('the Garmin row', () => {
  it('waits as Coming soon for anyone not invited, under the tile and name it keeps', () => {
    const { container } = render(<ReportingSection {...base} watch={watch({ kind: 'soon' })} />);
    expect(screen.getByText('Garmin Connect™')).toBeInTheDocument();
    expect(screen.getByText('Not available yet')).toBeInTheDocument();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
    expect(screen.getByText(/a GPX file from your watch works the same way/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Garmin Connect' })).toBeInTheDocument();
    expect(container.querySelector('[data-slot="strava-tile"]')).not.toBeNull();
  });

  it('is the same with no watch row at all', () => {
    render(<ReportingSection {...base} />);
    expect(screen.getByText('Not available yet')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Garmin Connect' })).toBeInTheDocument();
  });

  it.each([
    ['soon', 'soon'],
    ['not-connected', 'soon'],
    ['connected', 'soon'],
    ['unavailable', 'soon'],
    ['soon', 'ready'],
    ['not-connected', 'ready'],
    ['connected', 'connected'],
  ] as const)('draws one mark per brand with Strava %s and Garmin %s', (strava, garmin) => {
    const view: WatchView =
      garmin === 'ready'
        ? { kind: 'ready', available: true }
        : garmin === 'connected'
          ? { kind: 'connected', since: 1, accountName: null }
          : { kind: 'soon' };
    const { container } = render(
      <ReportingSection {...base} strava={strava} watch={watch(view)} />,
    );
    const slots = accounts().map((row) => row.firstElementChild?.getAttribute('data-slot'));
    expect(slots).toEqual(['strava-tile', 'watch-tile']);
    expect(container.querySelectorAll('[data-slot="watch-tile"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-slot="strava-mark"]')).toHaveLength(1);
  });

  it('offers Connect to an invitee, with both makers as matching tiles', () => {
    const { container } = render(
      <ReportingSection {...base} watch={watch({ kind: 'ready', available: true })} />,
    );
    expect(screen.getByText('Garmin Connect™')).toBeInTheDocument();
    // Strava's and Garmin's both.
    expect(screen.getAllByText('Not connected')).toHaveLength(2);
    expect(screen.getByText(/A skate only goes public if you post a report from it/)).toBeVisible();
    expect(screen.getByRole('img', { name: 'Garmin Connect' })).toBeInTheDocument();
    expect(container.querySelector('[data-slot="strava-tile"]')).not.toBeNull();
    expect(accounts()).toHaveLength(2);
    // Disconnect's width is held under Connect, out of every reader's and the keyboard's way.
    const held = container.querySelector('[data-slot="disconnect-width"]');
    expect(held).toHaveTextContent('Disconnect');
    expect(held).toHaveAttribute('aria-hidden', 'true');
    expect(held).toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it('opens the explainer on Connect, and Continue starts the connect', async () => {
    const row = watch({ kind: 'ready', available: true });
    render(<ReportingSection {...base} watch={row} />);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Bring your watch’s skates into Gli',
    });
    expect(within(dialog).getByText('What we throw away')).toBeVisible();
    expect(within(dialog).getByText(/is deleted the moment it arrives/)).toBeVisible();
    expect(within(dialog).getByText(/trademarks of Garmin Ltd/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: /Continue/ }));
    expect(row.onContinue).toHaveBeenCalledTimes(1);
  });

  it('closes the explainer on Not now, sending nothing', async () => {
    const row = watch({ kind: 'ready', available: true });
    render(<ReportingSection {...base} watch={row} />);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(row.onContinue).not.toHaveBeenCalled();
    expect(row.onCancel).toHaveBeenCalledTimes(1);
  });

  it('offers no Connect to an account on its way out', () => {
    render(
      <ReportingSection
        {...base}
        watch={watch({ kind: 'ready', available: true }, { canConnect: false })}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
  });

  it('says when, and as whom, a connection was made', () => {
    const since = new Date(2026, 11, 3, 12).getTime();
    const { rerender } = render(
      <ReportingSection
        {...base}
        watch={watch({ kind: 'connected', since, accountName: 'kdonovan' })}
      />,
    );
    expect(screen.getByText('Connected as kdonovan · Since December 3, 2026')).toBeVisible();
    expect(screen.getByText(/A skate only goes public if you post a report from it/)).toBeVisible();
    rerender(
      <ReportingSection {...base} watch={watch({ kind: 'connected', since, accountName: null })} />,
    );
    expect(screen.getByText('Connected · Since December 3, 2026')).toBeVisible();
    rerender(
      <ReportingSection
        {...base}
        watch={watch({ kind: 'connected', since: null, accountName: null })}
      />,
    );
    expect(screen.getByText('Connected')).toBeVisible();
  });

  it('asks before disconnecting, and closes the question once it went through', async () => {
    const row = watch({ kind: 'connected', since: null, accountName: null });
    render(<ReportingSection {...base} watch={row} />);
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Disconnect Garmin Connect?' });
    // It takes things away for good: the first press arms it, the second disconnects.
    const confirm = within(ask).getByRole('button', { name: 'Disconnect' });
    await userEvent.click(confirm);
    expect(row.onDisconnect).not.toHaveBeenCalled();
    await userEvent.click(confirm);
    expect(row.onDisconnect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('keeps the question up when the disconnect didn’t go through', async () => {
    const row = watch(
      { kind: 'connected', since: null, accountName: null },
      { onDisconnect: vi.fn(async () => false) },
    );
    render(<ReportingSection {...base} watch={row} />);
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const ask = await screen.findByRole('alertdialog');
    await userEvent.click(within(ask).getByRole('button', { name: 'Disconnect' }));
    await userEvent.click(within(ask).getByRole('button', { name: /^Disconnect/ }));
    expect(row.onDisconnect).toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('connectedSummary', () => {
  it('reads exactly as before while Garmin is coming soon', () => {
    expect(connectedSummary('connected')).toEqual({
      value: 'Strava',
      sub: 'Connected · Garmin coming soon',
    });
    expect(connectedSummary('not-connected', 'soon')).toEqual({
      value: 'None yet',
      sub: 'Strava · Garmin coming soon',
    });
    expect(connectedSummary('soon').sub).toBe('Strava and Garmin coming soon');
    expect(connectedSummary('unavailable')).toEqual({
      value: 'None yet',
      sub: 'Garmin coming soon',
    });
  });

  it('names what’s connected, and what isn’t yet, once Garmin is open to them', () => {
    expect(connectedSummary('connected', 'connected')).toEqual({
      value: 'Strava and Garmin',
      sub: 'Connected',
    });
    expect(connectedSummary('not-connected', 'connected')).toEqual({
      value: 'Garmin',
      sub: 'Connected · Strava not yet',
    });
    expect(connectedSummary('connected', 'ready')).toEqual({
      value: 'Strava',
      sub: 'Connected · Garmin not yet',
    });
    expect(connectedSummary('not-connected', 'ready')).toEqual({
      value: 'None yet',
      sub: 'Strava · Garmin',
    });
    expect(connectedSummary('soon', 'ready')).toEqual({
      value: 'None yet',
      sub: 'Garmin · Strava coming soon',
    });
    expect(connectedSummary('soon', 'connected')).toEqual({
      value: 'Garmin',
      sub: 'Connected · Strava coming soon',
    });
  });
});

describe('useWatchRow', () => {
  const ready = {
    provider: 'garmin',
    brand: 'Garmin',
    available: true,
    connected: false,
    connectedAt: null,
    accountName: null,
    refusal: null,
    invited: true,
  };

  it('mints the sign-in and leaves for the maker', async () => {
    m.status = ready;
    m.begin.mockResolvedValue({ authorizeUrl: 'https://connect.example/authorize?x=1' });
    const go = vi.fn();
    const { result } = renderHook(() => useWatchRow('garmin', false, go));
    expect(result.current.view).toEqual({ kind: 'ready', available: true });
    expect(result.current.row.canConnect).toBe(true);
    act(() => result.current.row.onContinue());
    expect(result.current.row.connecting).toBe(true);
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://connect.example/authorize?x=1'));
    expect(m.begin).toHaveBeenCalledWith({ provider: 'garmin' });
  });

  it('says a refusal in the server’s words, or a dropped call, as a toast', async () => {
    m.status = ready;
    m.begin.mockRejectedValueOnce(new ConvexError('Connecting Garmin isn’t available yet.'));
    const go = vi.fn();
    const { result } = renderHook(() => useWatchRow('garmin', false, go));
    act(() => result.current.row.onContinue());
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'Connecting Garmin isn’t available yet.',
        tone: 'bad',
      }),
    );
    expect(result.current.row.connecting).toBe(false);
    m.begin.mockRejectedValueOnce(new Error('offline'));
    act(() => result.current.row.onContinue());
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'Couldn’t reach Gli just now. Try again in a moment.',
        tone: 'bad',
      }),
    );
    expect(go).not.toHaveBeenCalled();
  });

  it('lets Continue be pressed again after Back from the maker into a kept page', async () => {
    m.status = ready;
    m.begin.mockResolvedValue({ authorizeUrl: 'https://connect.example/authorize' });
    const { result } = renderHook(() => useWatchRow('garmin', false, vi.fn()));
    act(() => result.current.row.onContinue());
    await waitFor(() => expect(m.begin).toHaveBeenCalled());
    expect(result.current.row.connecting).toBe(true);
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    expect(result.current.row.connecting).toBe(true);
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(result.current.row.connecting).toBe(false);
  });

  it('calls off a connect that hasn’t left when the explainer closes, or the page does', async () => {
    m.status = ready;
    const go = vi.fn();
    const answers: Array<{ url: (u: string) => void; fail: (e: unknown) => void }> = [];
    m.begin.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ url: (authorizeUrl) => resolve({ authorizeUrl }), fail: reject });
        }),
    );
    m.toast.mockClear();
    const { result, unmount } = renderHook(() => useWatchRow('garmin', false, go));
    act(() => result.current.row.onContinue());
    act(() => result.current.row.onCancel());
    expect(result.current.row.connecting).toBe(false);
    await act(async () => answers[0]?.url('https://connect.example/one'));
    // Nor does one that failed after it was called off say so.
    act(() => result.current.row.onContinue());
    act(() => result.current.row.onCancel());
    await act(async () => answers[1]?.fail(new Error('offline')));
    // A second try after the first was called off still goes.
    act(() => result.current.row.onContinue());
    await act(async () => answers[2]?.url('https://connect.example/three'));
    expect(go.mock.calls).toEqual([['https://connect.example/three']]);
    act(() => result.current.row.onContinue());
    unmount();
    await act(async () => answers[3]?.url('https://connect.example/four'));
    expect(go).toHaveBeenCalledTimes(1);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('lets Continue be pressed again if the page never left', async () => {
    vi.useFakeTimers();
    try {
      m.status = ready;
      m.begin.mockResolvedValue({ authorizeUrl: 'https://connect.example/authorize' });
      const { result } = renderHook(() => useWatchRow('garmin', false, vi.fn()));
      act(() => result.current.row.onContinue());
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(result.current.row.connecting).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(result.current.row.connecting).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes Connect while loading or leaving', () => {
    expect(renderHook(() => useWatchRow('garmin', false)).result.current.row.canConnect).toBe(
      false,
    );
    m.status = ready;
    expect(renderHook(() => useWatchRow('garmin', true)).result.current.row.canConnect).toBe(false);
  });

  it('disconnects and says so, or says why not', async () => {
    m.status = { ...ready, connected: true };
    const { result } = renderHook(() => useWatchRow('garmin', false));
    m.disconnect.mockResolvedValueOnce({ disconnected: true });
    let done = false;
    await act(async () => {
      done = await result.current.row.onDisconnect();
    });
    expect(done).toBe(true);
    expect(m.disconnect).toHaveBeenCalledWith({ provider: 'garmin' });
    expect(m.toast).toHaveBeenCalledWith({ title: 'Garmin Connect is disconnected', tone: 'lit' });
    m.disconnect.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      done = await result.current.row.onDisconnect();
    });
    expect(done).toBe(false);
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'That didn’t disconnect. Try again in a moment.',
      tone: 'bad',
    });
    expect(result.current.row.disconnecting).toBe(false);
  });
});
