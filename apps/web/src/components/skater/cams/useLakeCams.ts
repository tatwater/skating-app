import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type CameraShows, cameraClock, cameraShowsNow } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useEffect, useMemo } from 'react';
import { useMinuteNow } from '@/lib/useMinuteNow';

export type LakeCamList = FunctionReturnType<typeof api.lakeCams.listForBody>;
export type LakeCamView = LakeCamList['cams'][number];
/** One way a camera shows, with what comes with it. */
export type CamShowing<As extends LakeCamView['shows']['as']> = Extract<
  LakeCamView['shows'],
  { as: As }
>;

const isShown = (shows: CameraShows): shows is LakeCamView['shows'] => shows.as !== 'hidden';
const offLast = (cam: LakeCamView) => (cam.shows.as === 'off' ? 1 : 0);

/**
 * A lake's cameras as they stand by `clock` (core's `cameraClock`): each picture and video aged, and
 * one that has just gone off moved after those that haven't, where the server puts them.
 */
export function agedCams(cams: readonly LakeCamView[], clock: number): LakeCamView[] {
  return cams
    .flatMap((cam) => {
      const shows = cameraShowsNow(cam.shows, clock);
      return isShown(shows) ? [{ ...cam, shows }] : [];
    })
    .sort((a, b) => offLast(a) - offLast(b));
}

/** When this page got each answer, by its own clock: kept with the answer, so the map and the viewer agree. */
const receivedAt = new WeakMap<LakeCamList, number>();

/** What an answer's cameras are aged by at `now`, the page's clock (core's `cameraClock`). */
export function camsClock(list: LakeCamList, now: number): number {
  let received = receivedAt.get(list);
  if (received === undefined) {
    received = Date.now();
    receivedAt.set(list, received);
  }
  return cameraClock(now, list.servedAt, received);
}

export interface LakeCams {
  cams: LakeCamView[];
  /** The clock they were aged by: what every age on screen is said against. */
  now: number;
}

/**
 * A lake's cameras, aged on a page that stays open. `undefined` while they're loading; asks nothing
 * with no lake.
 */
export function useLakeCams(waterBodyId: string | null): LakeCams | undefined {
  const list = useQuery(
    api.lakeCams.listForBody,
    waterBodyId === null ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const minute = useMinuteNow();
  return useMemo(() => {
    if (list === undefined) return undefined;
    const now = camsClock(list, minute);
    return { cams: agedCams(list.cams, now), now };
  }, [list, minute]);
}

/**
 * Counts a camera's opening, once for as long as it stays the one open: a new picture, a turned phone
 * or a question asked about it isn't another look. Nobody is waiting on the count, so one that fails
 * is let go.
 */
export function useCountOpen(cameraId: LakeCamView['_id'] | undefined): void {
  const count = useMutation(api.lakeCams.countOpen);
  useEffect(() => {
    if (cameraId !== undefined) void Promise.resolve(count({ cameraId })).catch(() => {});
  }, [cameraId, count]);
}
