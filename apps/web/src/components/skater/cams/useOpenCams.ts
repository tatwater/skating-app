import { useRef } from 'react';
import { type DayBack, useDayBack } from './useDayBack';
import { type LakeCams, type LakeCamView, useCountOpen, useLakeCams } from './useLakeCams';

/** What the address asks of a lake's cameras. */
export interface CamsSearch {
  cam?: string | undefined;
  spot?: string | undefined;
}

export interface OpenCams {
  /** `undefined` while they load. */
  lake: LakeCams | undefined;
  /** The one that's open. */
  cam: LakeCamView | undefined;
  /** Those on the one spot a mark stands for, where that's what was pressed. */
  spot: LakeCamView[] | undefined;
  /** The address names a camera we don't show: taken down, maybe while it was open. */
  gone: boolean;
}

/**
 * Which of a lake's cameras the address has open. With none named, a lake's only camera is the one
 * that's open, and several are a list.
 */
export function openCams(lake: LakeCams | undefined, open: boolean, search: CamsSearch): OpenCams {
  const all = lake?.cams ?? [];
  const named = all.find(({ _id }) => _id === search.cam);
  const spotIds = search.spot?.split(',') ?? [];
  const onSpot = all.filter(({ _id }) => spotIds.includes(_id));
  const spot = onSpot.length > 0 ? onSpot : undefined;
  const only =
    search.cam === undefined && spot === undefined && all.length === 1 ? all[0] : undefined;
  return {
    lake,
    cam: open ? (named ?? only) : undefined,
    spot,
    gone: lake !== undefined && search.cam !== undefined && named === undefined,
  };
}

/**
 * A lake's cameras, and the one its page has open, counted once. Held by the page, so that what's over
 * the viewer (a question, a turned phone) doesn't make a second look of the first.
 */
export function useOpenCams(
  waterBodyId: string | null,
  open: boolean,
  search: CamsSearch,
  /** The form for another is in their place: nobody is looking, and coming back isn't a second look. */
  away = false,
  /** Where the lake is, for its sunset. */
  lakeAt?: { lat: number; lng: number },
): OpenCams & { back: DayBack | undefined } {
  const opened = openCams(useLakeCams(waterBodyId), open, search);
  const seen = useRef<LakeCamView['_id']>(undefined);
  if (!away) seen.current = opened.cam?._id;
  useCountOpen(seen.current);
  const back = useDayBack(opened.cam, lakeAt, opened.lake?.now ?? 0);
  return { ...opened, back };
}
