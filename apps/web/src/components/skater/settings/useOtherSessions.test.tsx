import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  /** Clerk's live user, when a test makes it differ from the one `useUser` handed over. */
  liveUser: undefined as unknown,
  sessionId: 'sess_here' as string | undefined,
  toast: vi.fn(),
  confirmations: 0,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  useClerk: () => ({
    get user() {
      return m.liveUser === undefined ? m.user : m.liveUser;
    },
    get session() {
      return m.sessionId === undefined ? null : { id: m.sessionId };
    },
  }),
  // Clerk's reverification: a call refused for want of a fresh session opens "confirm it's you",
  // and once that's done runs the same call again. Here it confirms at once.
  useReverification:
    <A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await fetcher(...args);
      } catch (error) {
        if ((error as typeof REVERIFY | null)?.clerk_error?.reason !== 'reverification-error') {
          throw error;
        }
        m.confirmations += 1;
        return fetcher(...args);
      }
    },
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import {
  isSignedIn,
  otherSessions,
  signOutWords,
  UNREAD_WORDS,
  useOtherSessions,
} from './useOtherSessions';

/** The shape of Clerk's refusal for a session past the reverification window. */
const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
const cancelled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });

type FakeSession = {
  id: string;
  status: string;
  revoke: ReturnType<typeof vi.fn>;
};

/** A session as Clerk's list gives it: its revoke lands on its own status, as Clerk's answer does. */
function session(id: string, status = 'active'): FakeSession {
  const made: FakeSession = {
    id,
    status,
    revoke: vi.fn(async () => {
      made.status = 'revoked';
      return made;
    }),
  };
  return made;
}

let list: FakeSession[];
const user = () => ({ getSessions: vi.fn(async () => list) });

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.sessionId = 'sess_here';
  m.liveUser = undefined;
  list = [session('sess_here'), session('sess_laptop'), session('sess_phone')];
  m.user = user();
});

async function mounted() {
  const hook = renderHook(() => useOtherSessions());
  await waitFor(() => expect(hook.result.current.others).not.toBe('checking'));
  return hook;
}

describe('isSignedIn', () => {
  it('counts the two states Clerk shows as a device signed in', () => {
    expect(isSignedIn({ status: 'active' })).toBe(true);
    expect(isSignedIn({ status: 'pending' })).toBe(true);
    for (const status of ['revoked', 'ended', 'expired', 'removed', 'replaced', 'abandoned']) {
      expect(isSignedIn({ status })).toBe(false);
    }
  });
});

describe('otherSessions', () => {
  it('leaves out this session and any no longer signed in', () => {
    const out = otherSessions(
      [session('a'), session('b'), session('c', 'revoked'), session('d', 'pending')],
      'a',
    );
    expect(out?.map((s) => s.id)).toEqual(['b', 'd']);
  });

  it('reads a list without this session, or no session, as one that failed to load', () => {
    // Clerk answers a failed read with an empty list.
    expect(otherSessions([], 'a')).toBeNull();
    expect(otherSessions([session('b')], 'a')).toBeNull();
    expect(otherSessions([session('a')], undefined)).toBeNull();
    expect(otherSessions([session('a')], 'a')).toEqual([]);
  });
});

describe('signOutWords', () => {
  it('says it worked only when nothing else is left signed in', () => {
    expect(signOutWords(2, 0)).toEqual({
      title: 'Signed out everywhere else. You’re still signed in here.',
    });
    expect(signOutWords(0, 0)).toEqual({ title: 'You’re only signed in here.' });
  });

  it('says how many went and how many didn’t when some failed', () => {
    expect(signOutWords(2, 1)).toEqual({
      title: 'We signed out 2 other devices, but 1 is still signed in. Try again in a moment.',
      tone: 'bad',
    });
    expect(signOutWords(1, 2)).toEqual({
      title: 'We signed out 1 other device, but 2 are still signed in. Try again in a moment.',
      tone: 'bad',
    });
    expect(signOutWords(0, 3)).toEqual({
      title: 'We couldn’t sign out your other devices. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('says nothing when the person stepped back before any went', () => {
    expect(signOutWords(0, 2, true)).toBeNull();
    expect(signOutWords(1, 1, true)?.tone).toBe('bad');
  });
});

describe('useOtherSessions', () => {
  it('counts the other places from Clerk’s list', async () => {
    const { result } = await mounted();
    expect(result.current.others).toBe(2);
    expect(result.current.busy).toBe(false);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('reads nothing until Clerk has a user', () => {
    m.user = null;
    const { result } = renderHook(() => useOtherSessions());
    expect(result.current.others).toBe('checking');
  });

  it('says so in one toast when the list can’t be read, and claims no count', async () => {
    list = [];
    const { result, rerender } = await mounted();
    expect(result.current.others).toBe('unknown');
    expect(m.toast).toHaveBeenCalledWith({ title: UNREAD_WORDS, tone: 'bad' });
    // A new user from Clerk reads again; the failure isn't told twice.
    m.user = user();
    rerender();
    await waitFor(() => expect(m.toast).toHaveBeenCalledTimes(1));
    expect(result.current.others).toBe('unknown');
  });

  it('treats a read that throws as one that couldn’t be read', async () => {
    m.user = { getSessions: vi.fn(async () => Promise.reject(new Error('offline'))) };
    const { result } = await mounted();
    expect(result.current.others).toBe('unknown');
  });

  it('reads again when Clerk hands over a new user, and drops the older read', async () => {
    const { result, rerender } = await mounted();
    list = [session('sess_here')];
    m.user = user();
    rerender();
    await waitFor(() => expect(result.current.others).toBe(0));
  });

  it('signs out every other session, keeps this one, and says so', async () => {
    const { result } = await mounted();
    const [here, laptop, phone] = list as [FakeSession, FakeSession, FakeSession];
    await act(async () => result.current.onSignOutOthers());
    expect(here.revoke).not.toHaveBeenCalled();
    expect(laptop.revoke).toHaveBeenCalledTimes(1);
    expect(phone.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
    expect(result.current.busy).toBe(false);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Signed out everywhere else. You’re still signed in here.',
    });
  });

  it('reads the list again as it runs, from Clerk’s live user', async () => {
    const { result } = await mounted();
    const fresh = [session('sess_here'), session('sess_tablet')];
    m.liveUser = { getSessions: vi.fn(async () => fresh) };
    await act(async () => result.current.onSignOutOthers());
    expect(fresh[1]?.revoke).toHaveBeenCalledTimes(1);
    expect(list[1]?.revoke).not.toHaveBeenCalled();
  });

  it('keeps going past one that fails, and tells the truth about each', async () => {
    const { result } = await mounted();
    const [, laptop, phone] = list as [FakeSession, FakeSession, FakeSession];
    laptop.revoke.mockRejectedValueOnce(new Error('network'));
    await act(async () => result.current.onSignOutOthers());
    expect(phone.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(1);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We signed out 1 other device, but 1 is still signed in. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('counts a revoke that resolved with nothing done (offline) as still signed in', async () => {
    const { result } = await mounted();
    for (const s of list.slice(1)) s.revoke.mockImplementationOnce(async () => s);
    await act(async () => result.current.onSignOutOthers());
    expect(result.current.others).toBe(2);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t sign out your other devices. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('asks the person to confirm it’s them once, then signs the rest out', async () => {
    const { result } = await mounted();
    const [, laptop, phone] = list as [FakeSession, FakeSession, FakeSession];
    laptop.revoke.mockRejectedValueOnce(REVERIFY);
    await act(async () => result.current.onSignOutOthers());
    expect(m.confirmations).toBe(1);
    expect(laptop.status).toBe('revoked');
    expect(phone.status).toBe('revoked');
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
  });

  it('says nothing, and signs nothing more out, when the person steps back from the check', async () => {
    const { result } = await mounted();
    const [, laptop, phone] = list as [FakeSession, FakeSession, FakeSession];
    laptop.revoke.mockRejectedValueOnce(cancelled());
    await act(async () => result.current.onSignOutOthers());
    expect(phone.revoke).not.toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
    expect(result.current.others).toBe(2);
  });

  it('says it couldn’t check when the list at the press can’t be read, and revokes nothing', async () => {
    const { result } = await mounted();
    const [, laptop] = list as [FakeSession, FakeSession];
    m.liveUser = { getSessions: vi.fn(async () => Promise.reject(new Error('offline'))) };
    await act(async () => result.current.onSignOutOthers());
    expect(laptop.revoke).not.toHaveBeenCalled();
    expect(result.current.others).toBe('unknown');
    expect(m.toast).toHaveBeenCalledWith({ title: UNREAD_WORDS, tone: 'bad' });
  });

  it('reads no list at the press when Clerk has no user, and says it couldn’t check', async () => {
    m.user = null;
    const { result } = renderHook(() => useOtherSessions());
    await act(async () => result.current.onSignOutOthers());
    expect(m.toast).toHaveBeenCalledWith({ title: UNREAD_WORDS, tone: 'bad' });
  });

  it('runs once at a time, and a read begun during a run doesn’t undo its answer', async () => {
    const { result, rerender } = await mounted();
    const [, laptop] = list as [FakeSession, FakeSession];
    let release = () => {};
    laptop.revoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            laptop.status = 'revoked';
            resolve(laptop);
          };
        }),
    );
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.onSignOutOthers();
    });
    await waitFor(() => expect(result.current.busy).toBe(true));
    // A second press while one runs does nothing.
    await act(async () => result.current.onSignOutOthers());
    // Clerk hands over a new user mid-run, whose list still shows the laptop.
    const stale = [session('sess_here'), session('sess_laptop'), session('sess_phone')];
    m.user = { getSessions: vi.fn(async () => stale) };
    rerender();
    await act(async () => {
      release();
      await first;
    });
    expect(laptop.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
    expect(result.current.busy).toBe(false);
  });
});
