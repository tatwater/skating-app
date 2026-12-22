import type { SessionWithActivitiesResource, UserResource } from '@clerk/shared/types';
import { useClerk, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { askClerk } from '../../../lib/askClerk';
import { toastLimitRefusal } from '../../../lib/limitToast';
import { toast } from '../../kit/toast';
import { useReverification } from '../auth/reverification';
import { settle } from './clerkState';
import type { OtherSessionsCount, OtherSessionsSectionProps } from './OtherSessionsSection';

/** Said when Clerk's list of sessions couldn't be read. */
export const UNREAD_WORDS =
  'We couldn’t check where else you’re signed in. Check your connection and try again.';

/**
 * How long a list that couldn't be read waits to hear from Clerk whether this session is over: long
 * enough for an answer, short enough that a press with no network still gets its words.
 */
export const OVER_WAIT_MS = 4_000;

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
 * stepped back from "confirm it's you" (which says nothing unless some were already out).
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
 * Drops the list clerk-js keeps on a user object (`cachedSessionsWithActivities`, a field its types
 * don't name), so the next `getSessions` asks Clerk again. A no-op should a later clerk-js call it
 * something else; the reload in {@link freshSessions} is the documented half.
 */
export function forgetSessions(user: object): void {
  const held = user as { cachedSessionsWithActivities?: unknown };
  if ('cachedSessionsWithActivities' in held) held.cachedSessionsWithActivities = null;
}

/**
 * Clerk's list of the account's sessions as it is now. `getSessions` keeps its first answer on the
 * user object it was asked of, an empty list from a failed read included, so a read that must be
 * current asks Clerk for the user again first: `reload` hands over a new user with nothing cached,
 * and should Clerk hand back the same object, its cached list is dropped. A read that fails is an
 * empty list, as Clerk's own is, which {@link otherSessions} reads as unknown.
 */
export async function freshSessions(
  live: () => UserResource | null | undefined,
): Promise<SessionWithActivitiesResource[]> {
  const before = live();
  if (!before) return [];
  await settle(() => before.reload());
  const user = live() ?? before;
  if (user === before) forgetSessions(user);
  let read: SessionWithActivitiesResource[] = [];
  try {
    read = await user.getSessions();
  } catch {
    // Read as Clerk's own failure is: an empty list.
  }
  // An empty list is a failed read (the list always holds the session asking): not kept, so the
  // next read asks again.
  if (read.length === 0) forgetSessions(user);
  return read;
}

/**
 * The Other devices block, bound to Clerk (D486). The count is Clerk's list of the account's
 * signed-in sessions less this one, read again whenever Clerk hands over a new user (Clerk makes a
 * new one each time the client changes: after a revoke, or the tab's focus touching the session).
 * A read that failed is forgotten, so the next one asks Clerk again.
 *
 * *Sign out everywhere else* reads the list fresh, then revokes each other session in turn, so one
 * that fails leaves the rest to run. What went is judged by a fresh list after (`confirmByState`'s
 * rule): offline, Clerk resolves a call with nothing done, and a revoke whose answer was lost may
 * still have landed. Revoking is one of the actions Clerk guards with reverification (its own
 * *Active devices* list wraps it), so `useReverification` opens our *Confirm it's you* (D490) when the
 * session is past its window; the first revoke asks, the rest ride on the fresh confirmation.
 * Stepping back from it stops the run and, with nothing signed out, says nothing.
 *
 * A run that ended at least one session nudges the person's other tabs (`sessionNudges`), so each
 * asks Clerk at once rather than going on until its token runs out (`SessionWatch`). And a list that
 * can't be read is asked about first: clerk-js answers a session that is over as it answers a dead
 * network, and one that is over leaves for sign-in with its own words (`AuthGate`), never
 * {@link UNREAD_WORDS}.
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
  /** The page is up and its list still can't be read: what an unasked-for read has to say it. */
  const unread = useRef(false);
  useEffect(
    () => () => {
      unread.current = false;
    },
    [],
  );

  /**
   * The list couldn't be read: say so, unless Clerk says it's this session that is over. A press is
   * answered wherever the person has gone since; a read nobody asked for, only while it's
   * still true on screen.
   */
  const sayUnread = async (pressed: boolean) => {
    const answer = await askClerk(clerk, OVER_WAIT_MS);
    if (answer !== 'over' && (pressed || unread.current))
      toast({ title: UNREAD_WORDS, tone: 'bad' });
  };

  const nudge = useMutation(api.sessionNudges.nudge);
  /**
   * Not waited for: Convex holds a call made offline until it's back, and the sign-outs are done
   * whether or not this arrives. Past the day's limit, its words say the devices are out regardless,
   * so they're said only when all of them are: one still signed in has its own toast.
   */
  const nudgeOthers = (allOut: boolean) => {
    nudge({}).catch((error) => {
      if (allOut) toastLimitRefusal(error);
    });
  };

  const revoke = useReverification((session: SessionWithActivitiesResource) => session.revoke());

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new user is the trigger; the session id is read live.
  useEffect(() => {
    if (!user) return;
    let current = true;
    const at = epoch.current;
    const settleRead = (others: SessionWithActivitiesResource[] | null) => {
      // A failed read is forgotten whoever reads it, so the next asks Clerk again.
      if (others === null) forgetSessions(user);
      if (!current || running.current || epoch.current !== at) return;
      unread.current = others === null;
      if (others === null) {
        setHeld({ kind: 'unknown' });
        if (!told.current) {
          told.current = true;
          void sayUnread(false);
        }
        return;
      }
      setHeld({ kind: 'known', others });
    };
    // Each mount and each new user asks Clerk again, never a list cached on an earlier visit.
    forgetSessions(user);
    user.getSessions().then(
      (sessions) => settleRead(otherSessions(sessions, clerk.session?.id)),
      () => settleRead(null),
    );
    return () => {
      current = false;
    };
  }, [user]);

  const run = async () => {
    const live = () => clerk.user ?? user;
    const targets = otherSessions(await freshSessions(live), clerk.session?.id);
    if (targets === null) {
      setHeld({ kind: 'unknown' });
      await sayUnread(true);
      return;
    }
    let steppedBack = false;
    for (const session of targets) {
      try {
        await revoke(session);
      } catch (error) {
        if (isReverificationCancelledError(error)) {
          steppedBack = true;
          break;
        }
      }
    }
    // Judged by Clerk's list after; should that read fail, by each session's own status.
    const after = otherSessions(await freshSessions(live), clerk.session?.id);
    const left = after ?? targets.filter(isSignedIn);
    const done = targets.filter((t) => !left.some((s) => s.id === t.id)).length;
    setHeld({ kind: 'known', others: left });
    if (done > 0) nudgeOthers(left.length === 0);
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
      // A press has its own answer coming, so an earlier read still waiting on Clerk has nothing to say.
      unread.current = false;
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
