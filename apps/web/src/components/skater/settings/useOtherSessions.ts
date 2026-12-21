import type { SessionWithActivitiesResource } from '@clerk/shared/types';
import { useClerk, useReverification, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { useEffect, useRef, useState } from 'react';

import { toast } from '../../kit/toast';
import type { OtherSessionsCount, OtherSessionsSectionProps } from './OtherSessionsSection';

/** Said when Clerk's list of sessions couldn't be read. */
export const UNREAD_WORDS =
  'We couldn’t check where else you’re signed in. Check your connection and try again.';

/** A session someone is signed in on: the two states Clerk's own *Active devices* list shows. */
export function isSignedIn(session: { status: string }): boolean {
  return session.status === 'active' || session.status === 'pending';
}

/**
 * The other places signed in, from Clerk's list, or `null` when the list can't be trusted. Clerk
 * answers a fetch that failed with an empty list (its `/me/sessions/active` read catches every
 * error), and the list always holds the session asking, so one without this session is a fetch that
 * failed, never "only signed in here".
 */
export function otherSessions<S extends { id: string; status: string }>(
  sessions: readonly S[],
  currentId: string | undefined,
): S[] | null {
  if (currentId === undefined || !sessions.some((s) => s.id === currentId)) return null;
  return sessions.filter((s) => s.id !== currentId && isSignedIn(s));
}

const places = (n: number) => `${n} other ${n === 1 ? 'device' : 'devices'}`;

/**
 * The toast for a finished run: `done` signed out, `left` still signed in, and whether the person
 * stepped back from Clerk's "confirm it's you" (which says nothing unless some were already out).
 */
export function signOutWords(
  done: number,
  left: number,
  steppedBack = false,
): { title: string; tone?: 'bad' } | null {
  if (left === 0) {
    return done === 0
      ? { title: 'You’re only signed in here.' }
      : { title: 'Signed out everywhere else. You’re still signed in here.' };
  }
  if (done === 0) {
    return steppedBack
      ? null
      : { title: 'We couldn’t sign out your other devices. Try again in a moment.', tone: 'bad' };
  }
  return {
    title: `We signed out ${places(done)}, but ${left} ${left === 1 ? 'is' : 'are'} still signed in. Try again in a moment.`,
    tone: 'bad',
  };
}

type Held =
  | { kind: 'checking' }
  | { kind: 'unknown' }
  | { kind: 'known'; others: readonly SessionWithActivitiesResource[] };

/**
 * The Other devices block, bound to Clerk (D486). The count is Clerk's list of the account's
 * signed-in sessions less this one, read again whenever Clerk hands over a new user (`getSessions`
 * caches on the user it was asked of, and Clerk makes a new one each time the client changes: after
 * a revoke, or the tab's focus touching the session).
 *
 * *Sign out everywhere else* revokes each other session in turn, so one that fails leaves the rest
 * to run, and the toast says how many went and how many didn't. Each revoke is judged by the
 * session's own status after it, since offline Clerk resolves a call with nothing done. Revoking is
 * one of the actions Clerk guards with reverification (its own *Active devices* list wraps it), so
 * `useReverification` opens Clerk's "confirm it's you" when the session is past its window; the
 * first revoke asks, the rest ride on the fresh confirmation. Stepping back from it says nothing.
 */
export function useOtherSessions(): Omit<OtherSessionsSectionProps, 'container'> {
  const { user } = useUser();
  const clerk = useClerk();
  const [held, setHeld] = useState<Held>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const told = useRef(false);
  /** Bumped as a run starts and ends: a read begun across a run predates its revokes. */
  const epoch = useRef(0);
  const running = useRef(false);

  const revoke = useReverification((session: SessionWithActivitiesResource) => session.revoke());

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new user is the trigger; the session id is read live.
  useEffect(() => {
    if (!user) return;
    let current = true;
    const at = epoch.current;
    const settle = (others: SessionWithActivitiesResource[] | null) => {
      if (!current || running.current || epoch.current !== at) return;
      if (others === null) {
        setHeld({ kind: 'unknown' });
        if (!told.current) {
          told.current = true;
          toast({ title: UNREAD_WORDS, tone: 'bad' });
        }
        return;
      }
      setHeld({ kind: 'known', others });
    };
    user.getSessions().then(
      (sessions) => settle(otherSessions(sessions, clerk.session?.id)),
      () => settle(null),
    );
    return () => {
      current = false;
    };
  }, [user]);

  const run = async () => {
    const live = clerk.user ?? user;
    let sessions: SessionWithActivitiesResource[] = [];
    try {
      sessions = (await live?.getSessions()) ?? [];
    } catch {
      // Read as unknown below.
    }
    const targets = otherSessions(sessions, clerk.session?.id);
    if (targets === null) {
      setHeld({ kind: 'unknown' });
      toast({ title: UNREAD_WORDS, tone: 'bad' });
      return;
    }
    const left: SessionWithActivitiesResource[] = [];
    let done = 0;
    let steppedBack = false;
    for (const session of targets) {
      if (steppedBack) {
        left.push(session);
        continue;
      }
      try {
        await revoke(session);
        if (isSignedIn(session)) left.push(session);
        else done += 1;
      } catch (error) {
        if (isReverificationCancelledError(error)) steppedBack = true;
        left.push(session);
      }
    }
    setHeld({ kind: 'known', others: left });
    const words = signOutWords(done, left.length, steppedBack);
    if (words) toast(words);
  };

  const others: OtherSessionsCount = held.kind === 'known' ? held.others.length : held.kind;

  return {
    others,
    busy,
    onSignOutOthers: async () => {
      if (running.current) return;
      running.current = true;
      epoch.current += 1;
      setBusy(true);
      try {
        await run();
      } finally {
        epoch.current += 1;
        running.current = false;
        setBusy(false);
      }
    },
  };
}
