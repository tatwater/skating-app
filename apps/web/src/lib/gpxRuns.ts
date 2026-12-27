import { useSyncExternalStore } from 'react';

/**
 * The GPX files being read, and the Report each is for. Kept outside the control they were given to,
 * which comes and goes while a file is read: another lake's tab opened, this Report's own lake
 * picked, the map's key put away.
 *
 * One file, one Report. The control's Report takes a file when it isn't already being read one;
 * a file past that is for a Report of its own in the same Post, which is only made once the file is
 * in (`landTrack`), so a refused one leaves no empty Report behind.
 */
export interface GpxRun {
  draftId: string;
  file: File;
  /** The Report the track goes on: the control's, or the id the new one will have. */
  reportId: string;
  /** The Report is still to be made. */
  makes: boolean;
  /** Read on this device, and a track. */
  read: boolean;
  /** Another file has been read beside it, so what is said of it names the file. */
  named: boolean;
}

const running = new Set<GpxRun>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/**
 * A file given to a Report. `null` when it would start another for the very file being read: dropped
 * twice, it's one skate.
 */
export function startGpxRun(
  draftId: string,
  reportId: string,
  file: File,
  mint: () => string,
): GpxRun | null {
  const makes = isReading(reportId);
  if (makes && [...running].some((r) => r.draftId === draftId && isSameFile(r.file, file)))
    return null;
  const run = {
    draftId,
    file,
    reportId: makes ? mint() : reportId,
    makes,
    read: false,
    named: running.size > 0,
  };
  for (const other of running) other.named = true;
  running.add(run);
  emit();
  return run;
}

/** A run put on a Report that's there and free, in place of the one it would have started. */
export function moveGpxRun(run: GpxRun, reportId: string): void {
  if (isReading(reportId)) return;
  run.reportId = reportId;
  run.makes = false;
  emit();
}

export function endGpxRun(run: GpxRun): void {
  running.delete(run);
  emit();
}

/** How many Reports this Post will gain from the tracks on their way to it. */
export const gpxReportsToCome = (draftId: string) =>
  [...running].filter((r) => r.makes && r.read && r.draftId === draftId).length;

const isSameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

const isReading = (reportId: string) => [...running].some((r) => r.reportId === reportId);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether a file is being read for this Report. */
export function useGpxReading(reportId: string): boolean {
  const read = () => isReading(reportId);
  return useSyncExternalStore(subscribe, read, read);
}

export function resetGpxRunsForTests(): void {
  running.clear();
}
