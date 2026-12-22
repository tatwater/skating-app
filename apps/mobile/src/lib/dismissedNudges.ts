/**
 * The nudges by the notes the author has waved off, per report (D500). Outside the screen, like the
 * open sheet (`sheetStore`): switching between a Post's lakes remounts the sections, and a nudge
 * they said no to must not come back for it. It dies with the process, and never reaches the draft.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { NoteNudgeKind } from './thinIceSheet';

let dismissed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const keyOf = (scope: string, kind: NoteNudgeKind) => `${scope}:${kind}`;

export function subscribeNudges(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismissNudge(scope: string, kind: NoteNudgeKind): void {
  dismissed = new Set(dismissed).add(keyOf(scope, kind));
  for (const l of listeners) l();
}

export function isNudgeDismissed(scope: string, kind: NoteNudgeKind): boolean {
  return dismissed.has(keyOf(scope, kind));
}

const snapshot = () => dismissed;

/** Has this kind been waved off for `scope` (a report's id, or its Post's)? */
export function useDismissedNudges(scope: string): (kind: NoteNudgeKind) => boolean {
  const set = useSyncExternalStore(subscribeNudges, snapshot, snapshot);
  return useCallback((kind) => set.has(keyOf(scope, kind)), [set, scope]);
}
