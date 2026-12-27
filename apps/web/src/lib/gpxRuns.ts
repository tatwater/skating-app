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
  /** The Report's lake when it was refused. Another lake since makes the refusal moot. */
  refusedAt?: string | undefined;
}

const NO_RUN: GpxRun = { busy: false, error: null };
const runs = new Map<string, GpxRun>();
const listeners = new Set<() => void>();

export function noteGpxRun(reportId: string, next: Partial<GpxRun>): void {
  const run = { ...(runs.get(reportId) ?? NO_RUN), ...next };
  if (run.busy || run.error !== null) runs.set(reportId, run);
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
