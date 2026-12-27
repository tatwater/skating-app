import { useSyncExternalStore } from 'react';

/**
 * The GPX files being read, and the Report each is for. Kept outside the control they were given to,
 * which comes and goes while a file is read: another lake's tab opened, this Report's own lake
 * picked, the map's key put away.
 *
 * One file, one Report. Which one is settled once the file is known to be a track, in the order the
 * files were given: the control's Report if it's still free, else one of its own in the same Post.
 * That one is only made once the track is in (`landTrack`), so a refused file leaves no empty Report
 * behind.
 */
export interface GpxRun {
  draftId: string;
  file: File;
  /** The Report whose control took the file. */
  givenTo: string;
  /** The Report the track goes on, once that's settled: `givenTo`, or the id the new one will have. */
  reportId: string;
  settled: boolean;
  /** The Report is still to be made. */
  makes: boolean;
  /** Another file has been read beside it, so what is said of it names the file. */
  named: boolean;
}

const running = new Set<GpxRun>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/** A file given to a Report. `null` for the very file already being read for it: it's one skate. */
export function startGpxRun(draftId: string, givenTo: string, file: File): GpxRun | null {
  if ([...running].some((r) => r.givenTo === givenTo && isSameFile(r.file, file))) return null;
  const run: GpxRun = {
    draftId,
    file,
    givenTo,
    reportId: givenTo,
    settled: false,
    makes: false,
    named: running.size > 0,
  };
  for (const other of running) other.named = true;
  running.add(run);
  emit();
  return run;
}

/** Settle where a track goes. `free`: the control's Report can still take it, as far as the Post says. */
export function settleGpxRun(run: GpxRun, free: boolean, mint: () => string): void {
  run.makes =
    !free || [...running].some((r) => r !== run && r.settled && r.reportId === run.givenTo);
  if (run.makes) run.reportId = mint();
  run.settled = true;
  emit();
}

export function endGpxRun(run: GpxRun): void {
  running.delete(run);
  emit();
}

let turn: Promise<void> = Promise.resolve();

/** Run once everything handed here before it has: files are settled in the order they were given. */
export function inGpxTurn(work: () => Promise<void>): Promise<void> {
  turn = turn.then(work, work);
  return turn;
}

/** How many Reports this Post will gain from the tracks on their way to it. */
export const gpxReportsToCome = (draftId: string) =>
  [...running].filter((r) => r.makes && r.draftId === draftId).length;

const isSameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether a file is being read for this Report. */
export function useGpxReading(reportId: string): boolean {
  const read = () => [...running].some((r) => r.reportId === reportId);
  return useSyncExternalStore(subscribe, read, read);
}

export function resetGpxRunsForTests(): void {
  running.clear();
  turn = Promise.resolve();
}
