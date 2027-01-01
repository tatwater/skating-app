import { useSyncExternalStore } from 'react';

/**
 * **What somebody has sent that hasn't been answered**: a comment, a flag, a rating, an answer on a
 * hazard. Convex holds it in the page's memory until the connection is back, so it outlasts the place it
 * was sent from, and is lost with the page: `OfflineOverPage` asks before that.
 *
 * Only what a person wrote or pressed. Convex's own count has the app's writes in it too (the time zone,
 * the day's sign-in record), and nobody is asked to stay for those.
 */
const out = new Map<string, number>();
const listeners = new Set<() => void>();

/**
 * The browser's own question before the page goes while something's waiting, whatever's on the page: a crash
 * and a first load that never connected have it too. Convex asks it only of what had already left. Read as
 * the page goes, so a page that leaves the moment its own write lands isn't asked.
 */
function askFirst(event: BeforeUnloadEvent): void {
  if (anythingSending()) event.preventDefault();
}

function count(what: string, by: number) {
  const now = (out.get(what) ?? 0) + by;
  if (now > 0) out.set(what, now);
  else out.delete(what);
  if (out.size > 0) window.addEventListener('beforeunload', askFirst);
  else window.removeEventListener('beforeunload', askFirst);
  for (const onChange of listeners) onChange();
}

/** Counts `answer` as waiting until it comes, one way or the other. `what` is for `useSending`. */
export function sending<T>(what: string, answer: Promise<T>): Promise<T> {
  count(what, 1);
  const answered = () => count(what, -1);
  answer.then(answered, answered);
  return answer;
}

/** An edit of a report, from *Save changes* until it's answered, its form closed or not. */
export const editOfReport = (reportId: string) => `report:${reportId}`;

/** A hazard moved or redrawn, the same. */
export const moveOfHazard = (hazardId: string) => `hazard:${hazardId}:move`;

/** Whether anything at all is waiting. */
export const anythingSending = () => out.size > 0;

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** The same, as it changes. */
export const useAnythingSending = (): boolean =>
  useSyncExternalStore(subscribe, anythingSending, () => false);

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
