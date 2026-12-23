import { ClerkRuntimeError } from '@clerk/shared/error';
import { limitRefusal } from '@skating/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  sessionId: 'sess_here' as string | undefined,
  toast: vi.fn(),
  confirmations: 0,
  // What Clerk says of this session when the list can't be read (`lib/askClerk`, tested there).
  answer: 'unknown' as 'live' | 'over' | 'unknown',
  asked: vi.fn(),
  nudge: vi.fn(async () => null),
}));
vi.mock('convex/react', () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(ref) !== 'sessionNudges:nudge') throw new Error('unexpected mutation');
    return m.nudge;
  },
}));
vi.mock('../../../lib/askClerk', () => ({
  askClerk: async (...args: unknown[]) => {
    await m.asked(...args);
    return m.answer;
  },
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  useClerk: () => ({
    // Clerk's live user: the newest the fakes made, as `reload` hands one over.
    get user() {
      return m.user;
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
  forgetSessions,
  freshSessions,
  isSignedIn,
  OVER_WAIT_MS,
  otherSessions,
  signOutWords,
  UNREAD_WORDS,
  useOtherSessions,
} from './useOtherSessions';

/** The shape of Clerk's refusal for a session past the reverification window. */
const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
const canceled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });

type FakeSession = {
  id: string;
  status: string;
  revoke: Mock<() => Promise<FakeSession>>;
};

/**
 * Clerk's side, as the fakes see it: the account's sessions, and whether the network is up. Down,
 * Clerk's reads answer with an empty list and its calls resolve with nothing done, as clerk-js does
 * offline.
 */
const server = { sessions: [] as FakeSession[], up: true, sameUserOnReload: false };

/** A session as Clerk's list gives it: a revoke that reaches Clerk lands on its status. */
function session(id: string, status = 'active'): FakeSession {
  const made: FakeSession = {
    id,
    status,
    revoke: vi.fn(async () => {
      if (server.up) made.status = 'revoked';
      return made;
    }),
  };
  return made;
}

type FakeUser = {
  cachedSessionsWithActivities: FakeSession[] | null;
  getSessions: Mock<() => Promise<FakeSession[]>>;
  reload: Mock<() => Promise<FakeUser>>;
};

/**
 * A user as clerk-js makes one: `getSessions` keeps its first answer on the object, an empty list
 * from a failed read included, and `reload` hands over a new user (unless the test says not to).
 */
function fakeUser(): FakeUser {
  const made: FakeUser = {
    cachedSessionsWithActivities: null,
    getSessions: vi.fn(async () => {
      if (made.cachedSessionsWithActivities) return made.cachedSessionsWithActivities;
      const read = server.up ? server.sessions.filter((s) => isSignedIn(s)) : [];
      made.cachedSessionsWithActivities = read;
      return read;
    }),
    reload: vi.fn(async () => {
      if (server.up && !server.sameUserOnReload) m.user = fakeUser();
      return made;
    }),
  };
  return made;
}

let here: FakeSession;
let laptop: FakeSession;
let phone: FakeSession;

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.answer = 'unknown';
  m.nudge.mockResolvedValue(null);
  m.sessionId = 'sess_here';
  here = session('sess_here');
  laptop = session('sess_laptop');
  phone = session('sess_phone');
  server.sessions = [here, laptop, phone];
  server.up = true;
  server.sameUserOnReload = false;
  m.user = fakeUser();
});

async function mounted() {
  const hook = renderHook(() => useOtherSessions());
  await waitFor(() => expect(hook.result.current.others).not.toBe('checking'));
  return hook;
}

/** A promise and the hand that settles it, for a read or a revoke held open. */
function held<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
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

describe('forgetSessions', () => {
  it('drops the list clerk-js keeps on a user, and leaves an object without one alone', () => {
    const user = { cachedSessionsWithActivities: [] as unknown };
    forgetSessions(user);
    expect(user.cachedSessionsWithActivities).toBeNull();
    const bare = {};
    forgetSessions(bare);
    expect(bare).toEqual({});
  });
});

describe('freshSessions', () => {
  it('asks Clerk for the user again, so a list cached before is never the answer', async () => {
    const first = m.user as FakeUser;
    await first.getSessions();
    const tablet = session('sess_tablet');
    server.sessions.push(tablet);
    const read = await freshSessions(() => m.user as never);
    expect(first.reload).toHaveBeenCalled();
    expect(m.user).not.toBe(first);
    expect(read.map((s) => s.id)).toContain('sess_tablet');
  });

  it('drops the cached list when Clerk hands back the same user', async () => {
    server.sameUserOnReload = true;
    const user = m.user as FakeUser;
    await user.getSessions();
    server.sessions.push(session('sess_tablet'));
    const read = await freshSessions(() => m.user as never);
    expect(m.user).toBe(user);
    expect(read.map((s) => s.id)).toContain('sess_tablet');
  });

  it('reads the user it began with when Clerk has none after the reload', async () => {
    const user = m.user as FakeUser;
    user.reload.mockImplementationOnce(async () => {
      m.user = null;
      return user;
    });
    const read = await freshSessions(() => m.user as never);
    expect(read.map((s) => s.id)).toEqual(['sess_here', 'sess_laptop', 'sess_phone']);
  });

  it('reads a failed reload, or a read that throws, as Clerk does: an empty list', async () => {
    const user = m.user as FakeUser;
    user.reload.mockRejectedValueOnce(new Error('offline'));
    user.getSessions.mockRejectedValueOnce(new Error('offline'));
    expect(await freshSessions(() => m.user as never)).toEqual([]);
    expect(await freshSessions(() => null)).toEqual([]);
    // An empty answer isn't kept for the next read.
    server.up = false;
    server.sameUserOnReload = true;
    expect(await freshSessions(() => m.user as never)).toEqual([]);
    expect(user.cachedSessionsWithActivities).toBeNull();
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

  it('says so in one toast when the list can’t be read, claims no count, and forgets the read', async () => {
    server.up = false;
    const user = m.user as FakeUser;
    const { result, rerender, unmount } = await mounted();
    expect(result.current.others).toBe('unknown');
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ title: UNREAD_WORDS, tone: 'bad' }));
    // Asked of Clerk first, with an end to the wait: a press with no network is still answered.
    expect(m.asked).toHaveBeenCalledWith(expect.anything(), OVER_WAIT_MS);
    expect(user.cachedSessionsWithActivities).toBeNull();
    // A new user from Clerk reads again; the failure isn't told twice.
    m.user = fakeUser();
    rerender();
    await waitFor(() => expect((m.user as FakeUser).getSessions).toHaveBeenCalled());
    expect(m.toast).toHaveBeenCalledTimes(1);
    unmount();
    // Back online, the same user reads again rather than serving the failure it cached.
    server.up = true;
    m.user = user;
    const again = await mounted();
    expect(again.result.current.others).toBe(2);
  });

  it('treats a read that throws as one that couldn’t be read', async () => {
    (m.user as FakeUser).getSessions.mockRejectedValueOnce(new Error('offline'));
    const { result } = await mounted();
    expect(result.current.others).toBe('unknown');
  });

  it('reads again when Clerk hands over a new user', async () => {
    const { result, rerender } = await mounted();
    server.sessions = [here];
    m.user = fakeUser();
    rerender();
    await waitFor(() => expect(result.current.others).toBe(0));
  });

  it('drops a read that settles after Clerk has handed over a newer user', async () => {
    const slow = held<FakeSession[]>();
    (m.user as FakeUser).getSessions.mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(() => useOtherSessions());
    server.sessions = [here];
    m.user = fakeUser();
    rerender();
    await waitFor(() => expect(result.current.others).toBe(0));
    await act(async () => slow.resolve([here, laptop, phone]));
    expect(result.current.others).toBe(0);
  });

  it('drops a read begun before a run that settles after it', async () => {
    const slow = held<FakeSession[]>();
    const first = m.user as FakeUser;
    first.getSessions.mockReturnValueOnce(slow.promise);
    const { result } = renderHook(() => useOtherSessions());
    await act(async () => result.current.onSignOutOthers());
    expect(result.current.others).toBe(0);
    await act(async () => slow.resolve([here, laptop, phone]));
    expect(result.current.others).toBe(0);
  });

  it('signs out every other session, keeps this one, and says so', async () => {
    const { result } = await mounted();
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

  it('signs out a sign-in made since the page read its list, with no new user from Clerk', async () => {
    const { result } = await mounted();
    const tablet = session('sess_tablet');
    server.sessions.push(tablet);
    await act(async () => result.current.onSignOutOthers());
    expect(tablet.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
  });

  it('works once back online after a read that failed', async () => {
    server.up = false;
    const { result } = await mounted();
    expect(result.current.others).toBe('unknown');
    server.up = true;
    await act(async () => result.current.onSignOutOthers());
    expect(laptop.status).toBe('revoked');
    expect(phone.status).toBe('revoked');
    expect(result.current.others).toBe(0);
  });

  it('keeps going past one that fails, and tells the truth about each', async () => {
    const { result } = await mounted();
    laptop.revoke.mockRejectedValueOnce(new Error('network'));
    await act(async () => result.current.onSignOutOthers());
    expect(phone.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(1);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We signed out 1 other device, but 1 is still signed in. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('counts a revoke that landed though its answer was lost', async () => {
    const { result } = await mounted();
    laptop.revoke.mockImplementationOnce(async () => {
      laptop.status = 'revoked';
      throw new Error('timeout');
    });
    await act(async () => result.current.onSignOutOthers());
    expect(result.current.others).toBe(0);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Signed out everywhere else. You’re still signed in here.',
    });
  });

  it('counts a revoke that resolved with nothing done as still signed in', async () => {
    const { result } = await mounted();
    for (const s of [laptop, phone]) s.revoke.mockImplementationOnce(async () => s);
    await act(async () => result.current.onSignOutOthers());
    expect(result.current.others).toBe(2);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t sign out your other devices. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('judges by each session’s own status when the list after can’t be read', async () => {
    const { result } = await mounted();
    phone.revoke.mockImplementationOnce(async () => {
      phone.status = 'revoked';
      // The read after fails: Clerk hands back the same user, and its list comes back empty.
      const user = m.user as FakeUser;
      user.reload.mockResolvedValueOnce(user);
      user.getSessions.mockResolvedValueOnce([]);
      return phone;
    });
    await act(async () => result.current.onSignOutOthers());
    expect(result.current.others).toBe(0);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Signed out everywhere else. You’re still signed in here.',
    });
  });

  it('asks the person to confirm it’s them once, then signs the rest out', async () => {
    const { result } = await mounted();
    laptop.revoke.mockRejectedValueOnce(REVERIFY);
    await act(async () => result.current.onSignOutOthers());
    expect(m.confirmations).toBe(1);
    expect(laptop.status).toBe('revoked');
    expect(phone.status).toBe('revoked');
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
  });

  it('stops, and says nothing, when the person steps back from the check', async () => {
    const { result } = await mounted();
    laptop.revoke.mockRejectedValueOnce(canceled());
    await act(async () => result.current.onSignOutOthers());
    expect(phone.revoke).not.toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
    expect(result.current.others).toBe(2);
  });

  it('says it couldn’t check when the list at the press can’t be read, and revokes nothing', async () => {
    const { result } = await mounted();
    server.up = false;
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

  it('says nothing about a connection when it’s this session that is over', async () => {
    m.answer = 'over';
    server.up = false;
    const { result } = await mounted();
    await act(async () => result.current.onSignOutOthers());
    expect(m.asked).toHaveBeenCalledTimes(2);
    expect(m.toast).not.toHaveBeenCalled();
    expect(result.current.others).toBe('unknown');
  });

  it('drops the words for a read nobody asked for once Settings is left, never a press’s', async () => {
    server.up = false;
    const left = renderHook(() => useOtherSessions());
    left.unmount();
    await act(async () => {});
    expect(m.toast).not.toHaveBeenCalled();
    m.user = null;
    const { result, unmount } = renderHook(() => useOtherSessions());
    await act(async () => {
      const pressed = result.current.onSignOutOthers();
      unmount();
      await pressed;
    });
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: UNREAD_WORDS, tone: 'bad' });
  });

  it('drops the words when a newer read has worked by the time Clerk answers', async () => {
    const clerkSays = held<void>();
    m.asked.mockReturnValueOnce(clerkSays.promise);
    server.up = false;
    const { result, rerender } = await mounted();
    expect(result.current.others).toBe('unknown');
    server.up = true;
    m.user = fakeUser();
    rerender();
    await waitFor(() => expect(result.current.others).toBe(2));
    await act(async () => clerkSays.resolve());
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('drops the words when a press has given its own answer by the time Clerk does', async () => {
    const clerkSays = held<void>();
    m.asked.mockReturnValueOnce(clerkSays.promise);
    server.up = false;
    const { result } = await mounted();
    server.up = true;
    await act(async () => result.current.onSignOutOthers());
    await act(async () => clerkSays.resolve());
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Signed out everywhere else. You’re still signed in here.',
    });
  });

  describe('the nudge to the other devices', () => {
    it('goes once a run has signed any out, after Clerk has', async () => {
      const { result } = await mounted();
      laptop.revoke.mockRejectedValueOnce(new Error('network'));
      m.nudge.mockImplementationOnce(async () => {
        expect(phone.status).toBe('revoked');
        return null;
      });
      await act(async () => result.current.onSignOutOthers());
      expect(m.nudge).toHaveBeenCalledExactlyOnceWith({});
    });

    it('stays home when none went: nobody else, all failed, or stepped back', async () => {
      const { result } = await mounted();
      for (const s of [laptop, phone]) s.revoke.mockRejectedValueOnce(new Error('network'));
      await act(async () => result.current.onSignOutOthers());
      laptop.revoke.mockRejectedValueOnce(canceled());
      await act(async () => result.current.onSignOutOthers());
      server.sessions = [here];
      await act(async () => result.current.onSignOutOthers());
      expect(m.nudge).not.toHaveBeenCalled();
    });

    it('is never waited for', async () => {
      const { result } = await mounted();
      m.nudge.mockReturnValueOnce(new Promise(() => {}));
      await act(async () => result.current.onSignOutOthers());
      expect(result.current.busy).toBe(false);
      expect(m.toast).toHaveBeenCalledWith({
        title: 'Signed out everywhere else. You’re still signed in here.',
      });
    });

    it('says a limit’s words, and nothing of any other failure', async () => {
      const { result } = await mounted();
      const refusal = limitRefusal('sessionNudge', Date.now() + 3_600_000, Date.now());
      m.nudge.mockRejectedValueOnce(new ConvexError(refusal));
      await act(async () => result.current.onSignOutOthers());
      expect(m.toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: refusal.message, tone: 'bad' }),
      );
      m.toast.mockClear();
      // One left signed in: its own words stand, never ones that say all are out.
      const stuck = session('sess_stuck');
      stuck.revoke.mockRejectedValue(new Error('network'));
      server.sessions.push(stuck, session('sess_new'));
      m.nudge.mockRejectedValueOnce(new ConvexError(refusal));
      await act(async () => result.current.onSignOutOthers());
      expect(m.toast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: expect.stringMatching(/but 1 is still signed in/) }),
      );
      stuck.status = 'revoked';
      m.toast.mockClear();
      const tablet = session('sess_tablet');
      server.sessions.push(tablet);
      m.nudge.mockRejectedValueOnce(new Error('closed'));
      await act(async () => result.current.onSignOutOthers());
      expect(tablet.status).toBe('revoked');
      expect(m.toast).toHaveBeenCalledTimes(1);
    });
  });

  it('runs once at a time', async () => {
    const { result } = await mounted();
    const slow = held<FakeSession>();
    laptop.revoke.mockImplementationOnce(() => slow.promise);
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.onSignOutOthers();
    });
    await waitFor(() => expect(result.current.busy).toBe(true));
    await act(async () => result.current.onSignOutOthers());
    await act(async () => {
      laptop.status = 'revoked';
      slow.resolve(laptop);
      await first;
    });
    expect(laptop.revoke).toHaveBeenCalledTimes(1);
    expect(result.current.others).toBe(0);
    expect(result.current.busy).toBe(false);
  });
});
