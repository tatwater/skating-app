import { useSyncExternalStore } from 'react';

/**
 * The GPX files on their way to a Report: being read, sent, or waiting their turn. Kept outside the
 * control they were given to, which comes and goes meanwhile: another lake's tab opened, this Report's
 * own lake picked, the map's key put away. The Post waits for all of them (`useGpxOnTheWay`).
 */
export interface GpxRun {
  draftId: string;
  file: File;
  /** The Report whose control took the file. */
  givenTo: string;
  /** Another file has been read beside it, so what is said of it names the file. */
  named: boolean;
}

const running = new Set<GpxRun>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

/** A file given to a Report. `null` for the very file already on its way to it: it's one skate. */
export function startGpxRun(draftId: string, givenTo: string, file: File): GpxRun | null {
  if ([...running].some((r) => r.givenTo === givenTo && isSameFile(r.file, file))) return null;
  const run: GpxRun = { draftId, file, givenTo, named: running.size > 0 };
  for (const other of running) other.named = true;
  running.add(run);
  emit();
  return run;
}

/** `false` when it had ended already. */
export function endGpxRun(run: GpxRun): boolean {
  const ended = running.delete(run);
  if (ended) emit();
  return ended;
}

const isSameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

const turns = new Map<string, Promise<void>>();

/** Run once everything handed here for the same Report has: its files are taken in the order given. */
export function inGpxTurn(givenTo: string, work: () => Promise<void>): Promise<void> {
  const turn = (turns.get(givenTo) ?? Promise.resolve()).then(work, work);
  turns.set(givenTo, turn);
  return turn;
}

/** Whether a file is on its way to this Report. */
export const isGpxExpected = (reportId: string) => [...running].some((r) => r.givenTo === reportId);

const isGpxOnTheWay = (draftId: string) => [...running].some((r) => r.draftId === draftId);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** `isGpxExpected`, kept up to date. */
export function useGpxReading(reportId: string): boolean {
  const read = () => isGpxExpected(reportId);
  return useSyncExternalStore(subscribe, read, read);
}

/** Whether any file given to this Post is still on its way, and so *Post* waits. */
export function useGpxOnTheWay(draftId: string): boolean {
  const read = () => isGpxOnTheWay(draftId);
  return useSyncExternalStore(subscribe, read, read);
}

/** Resolves once no file given to this Post is on its way; `null` when none is. */
export function gpxIn(draftId: string): Promise<void> | null {
  if (!isGpxOnTheWay(draftId)) return null;
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      if (isGpxOnTheWay(draftId)) return;
      stop();
      resolve();
    });
  });
}

export function resetGpxRunsForTests(): void {
  running.clear();
  turns.clear();
}
