/**
 * **A limit's refusal reaches a toast** (B07-2, D268): the server refuses past a person's limit or a
 * shared ceiling with a coded `ConvexError` whose words say when to try again (core's
 * `limitRefusal`). Older skater pieces still show their own "couldn't send" state inline; wrapping
 * the call puts the server's words in a toast as well, and the piece's own handling still runs.
 */

import { type LimitRefusal, limitRefusalIn } from '@skating/core';
import { toast } from '../components/kit/toast';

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

/** `fn`, with a limit's refusal toasted on its way out (and still thrown, for the caller's own catch). */
export function limitToasted<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      toastLimitRefusal(error);
      throw error;
    }
  };
}
