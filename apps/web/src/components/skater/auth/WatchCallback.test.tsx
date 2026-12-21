import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCallbackParams, WATCH_CALLBACK_RETURN, WatchCallback } from './WatchCallback';

const m = vi.hoisted(() => ({
  auth: { isLoading: false, isAuthenticated: true },
  complete: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => m.auth,
  useAction: () => m.complete,
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

const at = (search: string) => window.history.replaceState(null, '', `/garmin/callback${search}`);

beforeEach(() => {
  vi.clearAllMocks();
  m.auth = { isLoading: false, isAuthenticated: true };
});
afterEach(() => window.history.replaceState(null, '', '/'));

/** Renders the page and waits for it to go back to Settings; returns the one toast it said. */
async function land(): Promise<{ title: string; description?: string; tone: string }> {
  const navigate = vi.fn();
  render(<WatchCallback provider="garmin" navigate={navigate} />);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(WATCH_CALLBACK_RETURN));
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(m.toast).toHaveBeenCalledTimes(1);
  return m.toast.mock.calls[0]?.[0];
}

describe('readCallbackParams', () => {
  it('reads a code with its state', () => {
    expect(readCallbackParams('?state=s1&code=c1')).toEqual({
      kind: 'code',
      state: 's1',
      code: 'c1',
    });
  });

  it('reads an error as the person saying no, whatever else came with it', () => {
    expect(readCallbackParams('?error=access_denied&state=s1')).toEqual({ kind: 'declined' });
  });

  it('reads any other error as the maker failing, never as the person saying no', () => {
    expect(readCallbackParams('?error=temporarily_unavailable&state=s1')).toEqual({
      kind: 'broken',
    });
    expect(readCallbackParams('?error=server_error&state=s1&code=c1')).toEqual({ kind: 'broken' });
  });

  it('calls anything else broken', () => {
    expect(readCallbackParams('')).toEqual({ kind: 'broken' });
    expect(readCallbackParams('?state=s1')).toEqual({ kind: 'broken' });
    expect(readCallbackParams('?code=c1&state=')).toEqual({ kind: 'broken' });
  });
});

describe('WatchCallback', () => {
  it('waits for Gli’s sign-in, then finishes the connect as that person, once', async () => {
    at('?state=s1&code=c1');
    m.auth = { isLoading: true, isAuthenticated: false };
    m.complete.mockResolvedValue({ ok: true });
    const navigate = vi.fn();
    const { rerender } = render(<WatchCallback provider="garmin" navigate={navigate} />);
    expect(screen.getByRole('progressbar', { name: 'Connecting Garmin Connect' })).toBeVisible();
    expect(m.complete).not.toHaveBeenCalled();
    m.auth = { isLoading: false, isAuthenticated: true };
    rerender(<WatchCallback provider="garmin" navigate={navigate} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/settings/reporting'));
    rerender(<WatchCallback provider="garmin" navigate={navigate} />);
    expect(m.complete).toHaveBeenCalledTimes(1);
    expect(m.complete).toHaveBeenCalledWith({ provider: 'garmin', state: 's1', code: 'c1' });
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Garmin Connect is connected', tone: 'lit' }),
    );
  });

  it('says a lost session in the server’s words', async () => {
    at('?state=s1&code=c1');
    m.complete.mockResolvedValue({ ok: false, reason: 'session', words: 'Start again.' });
    expect(await land()).toEqual({ title: 'Start again.', tone: 'bad' });
  });

  it('says a refusal in the server’s words', async () => {
    at('?state=s1&code=c1');
    m.complete.mockResolvedValue({ ok: false, reason: 'refused', words: 'Already connected.' });
    expect((await land()).title).toBe('Already connected.');
  });

  it('says the person said no in Garmin Connect, from the maker or from the server', async () => {
    at('?error=access_denied');
    expect((await land()).title).toMatch(/You didn’t give Gli access/);
    expect(m.complete).not.toHaveBeenCalled();
    vi.clearAllMocks();
    at('?state=s1&code=c1');
    m.complete.mockResolvedValue({ ok: false, reason: 'declined' });
    expect((await land()).title).toMatch(/You didn’t give Gli access/);
  });

  it('says a failure for a broken return, a failed trade or a dropped call', async () => {
    at('?state=s1');
    expect((await land()).title).toBe('Couldn’t connect Garmin Connect. Try again in a moment.');
    vi.clearAllMocks();
    at('?state=s1&code=c1');
    m.complete.mockResolvedValue({ ok: false, reason: 'failed' });
    expect((await land()).tone).toBe('bad');
    vi.clearAllMocks();
    m.complete.mockRejectedValue(new Error('offline'));
    expect((await land()).title).toBe('Couldn’t connect Garmin Connect. Try again in a moment.');
  });

  it('asks a person signed out of Gli here to sign in first, and sends nothing', async () => {
    at('?state=s1&code=c1');
    m.auth = { isLoading: false, isAuthenticated: false };
    expect((await land()).title).toBe(
      'Sign in to Gli in this browser, then connect Garmin Connect again.',
    );
    expect(m.complete).not.toHaveBeenCalled();
  });
});
