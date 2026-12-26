import { api } from '@skating/convex/api';
import type { Doc, Id } from '@skating/convex/dataModel';
import { type RequestForQueries, useQueries } from 'convex/react';
import { useMemo } from 'react';

/**
 * What the lake's own read answers: the lake, a hidden one, `null` for none, an `Error` when the
 * server refused to look, or `undefined` while there's no answer yet. No connection is the last of
 * those, never an error: the client holds a read until it's back.
 */
export type LakeRead =
  | { available: true; body: Doc<'waterBodies'> }
  | { available: false }
  | null
  | Error
  | undefined;

/**
 * The lakes a sheet is on, each through its own read. An id can come from an address or a draft kept
 * by the browser, so it may not be a lake's at all, and Convex refuses such an id by throwing from
 * `useQuery`, on every reload. `useQueries` hands the refusal back as a value; every other read about
 * a lake waits for this one to know it (`isLake`).
 */
export function useLakeReads(ids: readonly string[]): Record<string, LakeRead> {
  // By what's in the list, not the list: a new record each render would subscribe again each time.
  const key = JSON.stringify(ids);
  const queries = useMemo((): RequestForQueries => {
    const list: string[] = JSON.parse(key);
    return Object.fromEntries(
      list.map((id) => [
        id,
        { query: api.waterBodies.get, args: { waterBodyId: id as Id<'waterBodies'> } },
      ]),
    );
  }, [key]);
  return useQueries(queries);
}

/** The server knows this id as a lake, hidden or not: reads keyed on it can be asked. */
export const isLake = (read: LakeRead): boolean =>
  read !== undefined && read !== null && !(read instanceof Error);

/**
 * There is no such lake, so a draft on it goes back to *Quick start*. Where the author has written,
 * only on an answer that says so: `null`, or the refusal of an id that isn't one. A refusal that
 * doesn't say why (production's don't) could be the server's own trouble with a good lake, and that
 * lake stays on the report, with *Change* beside it.
 */
export const isNoLake = (read: LakeRead, written: boolean): boolean =>
  read === null ||
  (read instanceof Error && (!written || read.message.includes('ArgumentValidationError')));
