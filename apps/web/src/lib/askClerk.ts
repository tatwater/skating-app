/**
 * **Asking Clerk, right now, whether this browser is still signed in** (B08 §21).
 *
 * clerk-js answers most questions from what it already holds: `getToken()` serves a token it has for
 * up to a minute, so a session revoked on another device goes on working here until that runs out.
 * Two calls go to Clerk every time, both checked against the clerk-js this site loads:
 *
 * - `session.getToken({ skipCache: true })`. When Clerk answers that the session is over (a 401),
 *   clerk-js ends it here by itself: its session becomes `null` and every listener hears it, this
 *   app's gate included.
 * - `client.reload()`, for an ended session Clerk answers for in some other way (a 404), which
 *   clerk-js does nothing about: it lists the sessions this browser still has, and if ours isn't one
 *   of them it is ended here with `setActive({ session: null })`.
 *
 * Clerk alone decides. A question that got no answer (no network, Clerk down) is `unknown` and
 * changes nothing: nobody is signed out because a check failed.
 */

import type { useClerk } from '@clerk/tanstack-react-start';

type Clerk = Pick<ReturnType<typeof useClerk>, 'session' | 'client' | 'setActive'>;

export type SessionAnswer = 'live' | 'over' | 'unknown';

async function ask(clerk: Clerk): Promise<SessionAnswer> {
  const id = clerk.session?.id;
  if (id === undefined) return 'over';
  const here = () => clerk.session?.id === id;
  try {
    const token = await clerk.session?.getToken({ skipCache: true });
    if (!here()) return 'over';
    if (token) return 'live';
  } catch {
    if (!here()) return 'over';
  }
  try {
    const client = clerk.client;
    if (!client) return 'unknown';
    await client.reload();
    if (!here()) return 'over';
    const listed = (clerk.client ?? client).signedInSessions.some((s) => s.id === id);
    if (listed) return 'unknown';
    await clerk.setActive({ session: null });
    return 'over';
  } catch {
    return here() ? 'unknown' : 'over';
  }
}

/**
 * Whether Clerk still counts this browser's session as signed in. An ended one is ended here by the
 * time this answers `over`. `withinMs` is for a caller with something to say either way: clerk-js
 * retries a request that fails for want of a network for up to minutes, and past the wait the answer
 * is `unknown` (the asking goes on, and still ends the session here if Clerk says so).
 */
export async function askClerk(clerk: Clerk, withinMs?: number): Promise<SessionAnswer> {
  const answer = ask(clerk);
  if (withinMs === undefined) return await answer;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<SessionAnswer>((resolve) => {
    timer = setTimeout(() => resolve('unknown'), withinMs);
  });
  try {
    return await Promise.race([answer, waited]);
  } finally {
    clearTimeout(timer);
  }
}
