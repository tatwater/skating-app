import { useSyncExternalStore } from 'react';

/**
 * **What somebody has sent that hasn't been answered**: a comment, a flag, a rating, an answer on a
 * hazard. Convex holds it in the page's memory until the connection is back, so it outlasts the place it
 * was sent from, and is lost with the page: `OfflineOverPage` asks before that.
 *
 * Only what a person wrote or pressed. Convex's own count has the app's writes in it too (the time zone,
 * the day's sign-in record), and nobody is asked to stay for those.
 */
let out = new Map<string, number>();
const listeners = new Set<() => void>();

function count(of: Map<string, number>, what: string, by: number) {
  const now = (of.get(what) ?? 0) + by;
  if (now > 0) of.set(what, now);
  else of.delete(what);
  for (const onChange of listeners) onChange();
}

/** None of it is the next person's: it went with the one who sent it (`ConvexForPerson`). */
export function forgetSending(): void {
  out = new Map();
  for (const onChange of listeners) onChange();
}

/** Counts `answer` as waiting until it comes, one way or the other. `what` is for `useSending`. */
export function sending<T>(what: string, answer: Promise<T>): Promise<T> {
  // An answer that comes after `forgetSending` is taken off the person's own count, not the next one's.
  const mine = out;
  count(mine, what, 1);
  const answered = () => count(mine, what, -1);
  answer.then(answered, answered);
  return answer;
}

/** Whether anything at all is waiting. */
export const anythingSending = () => out.size > 0;

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** Whether `what` is waiting, wherever it was sent from. */
export const useSending = (what: string): boolean => useSendingOneOf([what]) !== null;

/** The first of these that's waiting. */
export function useSendingOneOf(whats: readonly string[]): string | null {
  return useSyncExternalStore(
    subscribe,
    () => whats.find((what) => out.has(what)) ?? null,
    () => null,
  );
}
