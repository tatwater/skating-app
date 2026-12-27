import { useSyncExternalStore } from 'react';

/**
 * Where each Report's GPX import stands: a file being read, and why the last one didn't land. Kept
 * by Report and outside the control that shows it, because the control comes and goes while a file
 * is read — another lake's tab opened, this Report's own lake picked, the map's key put away — and
 * the answer is the Report's it was chosen on, there when the author comes back to it.
 *
 * In memory only: a file being read doesn't outlive the tab reading it.
 */
export interface GpxRun {
  busy: boolean;
  /** Why the last file didn't land, in the words shown. */
  error: string | null;
  /**
   * A track that was read but isn't on its Report, for its lake, day or start. Kept as what the
   * track is, not as words: the sentence is worked out from the Report's answers as they stand, so
   * it goes when the answer it was about is put right.
   */
  misfit?: GpxMisfit | undefined;
}

export interface GpxMisfit {
  startTime: number;
  endTime: number;
  lake: { waterBodyId: string; name: string } | null;
}

const NO_RUN: GpxRun = { busy: false, error: null };
const runs = new Map<string, GpxRun>();
const listeners = new Set<() => void>();

export function noteGpxRun(reportId: string, next: Partial<GpxRun>): void {
  const run = { ...(runs.get(reportId) ?? NO_RUN), ...next };
  if (run.busy || run.error !== null || run.misfit !== undefined) runs.set(reportId, run);
  else runs.delete(reportId);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useGpxRun(reportId: string): GpxRun {
  const read = () => runs.get(reportId) ?? NO_RUN;
  return useSyncExternalStore(subscribe, read, read);
}

export function resetGpxRunsForTests(): void {
  runs.clear();
}
