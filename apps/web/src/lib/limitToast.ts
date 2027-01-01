/**
 * **A limit's refusal reaches a toast** (B07-2, D268): the server refuses past a person's limit or a
 * shared ceiling with a coded `ConvexError` whose words say when to try again (core's
 * `limitRefusal`). So does any other no the server gives: `toastServerRefusal` says whether there was
 * one, and only when there wasn't may a piece say it's the connection (D646).
 */

import {
  flushErrorMessage,
  type LimitRefusal,
  limitRefusalIn,
  SERVER_TROUBLE_WORDS,
  serverFailureIn,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { toast } from '../components/kit/toast';

/** The server's word for a session that lapsed mid-call (`requireProfile`): no sentence for a skater. */
const SIGNED_OUT = 'Not authenticated';
const SIGNED_OUT_WORDS = 'You’re signed out. Sign in and try again.';

/** Toast a refusal the server answered with rather than threw (the address field's). */
export function toastRefusal(refusal: LimitRefusal): void {
  // One toast per limit, updated in place: a lake page's forecast and history refused together say
  // it once.
  toast({ title: refusal.message, tone: 'bad', id: `limit:${refusal.limit}` });
}

/** Toast a limit's refusal; `true` when `error` was one. */
export function toastLimitRefusal(error: unknown): boolean {
  const refusal = limitRefusalIn(error);
  if (refusal === null) return false;
  toastRefusal(refusal);
  return true;
}

/**
 * Toast whatever the server said no with (D268): a limit in its own words, any other refusal in the
 * server's, a failure inside it as one. `false` when it never answered, for the caller's own words.
 */
export function toastServerRefusal(error: unknown): boolean {
  if (toastLimitRefusal(error)) return true;
  if (serverFailureIn(error)) toast({ title: SERVER_TROUBLE_WORDS, tone: 'bad' });
  else if (error instanceof ConvexError) {
    const said = flushErrorMessage(error);
    toast({ title: said === SIGNED_OUT ? SIGNED_OUT_WORDS : said, tone: 'bad' });
  } else return false;
  return true;
}
