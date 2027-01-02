import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  beforeSunset,
  DAY_KEEP_MS,
  type Daylight,
  daylightBetween,
  earlierPictures,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useEffect, useRef, useState } from 'react';
import { toastServerRefusal } from '@/lib/limitToast';
import { toast } from '../../kit/toast';
import type { LakeCamView } from './useLakeCams';

export type EarlierPicture = FunctionReturnType<typeof api.lakeCams.listEarlier>[number];
type PictureId = Id<'lakeCamDay'>;

/** An earlier picture that has loaded, with the time that belongs to it. */
export interface EarlierShown {
  _id: PictureId;
  url: string;
  changedAt: number;
}

/**
 * How a move ends. `held`: a finger is still on the slider, and nothing loads. `soon`: one press of maybe
 * several, so it loads once they stop. `now`: this is the one.
 */
export type DayMove = 'held' | 'soon' | 'now';

/** Presses closer together than this go past a picture without loading it. */
export const SETTLE_MS = 300;

/** With no signal nothing ever answers, and it isn't an error either: this long is long enough. */
export const GIVE_UP_MS = 20_000;
/** And for the picture itself, which comes slowly where the signal is weak. */
export const PICTURE_GIVE_UP_MS = 90_000;

/** The open camera's last day of pictures, and which of them is up. `null` is always the newest. */
export interface DayBack {
  /** Those there are to go back to, oldest first and without the newest. */
  earlier: EarlierPicture[];
  /** The earlier one on screen. Its time is its own, also while another is on its way. */
  shown: EarlierShown | null;
  /** Where the slider stands: ahead of `shown` while a picture is being picked or loaded. */
  at: PictureId | null;
  /** The one at `at` is on its way. */
  getting: boolean;
  /** When the sun is up at the lake in these 24 hours. */
  daylight: Daylight[];
  /** The last one from before sunset, for somebody looking in the dark. */
  lit: EarlierPicture | null;
  move: (to: PictureId | null, how: DayMove) => void;
  /** The one on screen stopped loading. */
  lost: () => void;
}

const NOT_LOADED = 'That picture didn’t load. Try again.';

/**
 * **A day back** for the camera that's open (B10 §15): always opened on the newest picture, and back on it
 * with another camera, a closed card, or an earlier picture that's been erased. Held by the page, so a
 * phone turned on its side stays where it was.
 *
 * Nothing of it goes in the address or to analytics: which hour somebody looked at is nobody's business.
 */
export function useDayBack(
  cam: LakeCamView | undefined,
  lake: { lat: number; lng: number } | undefined,
  now: number,
): DayBack | undefined {
  const newest = cam?.shows.as === 'picture' ? cam.shows : null;
  const cameraId = newest === null ? undefined : cam?._id;
  const held = useQuery(api.lakeCams.listEarlier, cameraId === undefined ? 'skip' : { cameraId });
  const openEarlier = useMutation(api.lakeCams.openEarlier);
  const [of, setOf] = useState(cameraId);
  const [picked, setPicked] = useState<EarlierShown | null>(null);
  const [aim, setAim] = useState<PictureId | null>(null);
  const [getting, setGetting] = useState(false);
  /** What's under way: a wait, or a picture on its way. Anything newer drops it. */
  const going = useRef<{ timer?: ReturnType<typeof setTimeout>; image?: HTMLImageElement }>({});
  /** Addresses already given, so going back to one isn't another look. */
  const given = useRef(new Map<PictureId, Omit<EarlierShown, '_id'>>());

  /** Whether this one may still be shown, asked once it has come. */
  const stillHeld = useRef<(id: PictureId | null) => boolean>(() => false);

  if (of !== cameraId) {
    setOf(cameraId);
    setPicked(null);
    setAim(null);
    setGetting(false);
  }
  const drop = () => {
    clearTimeout(going.current.timer);
    // Stops the download: one passed over isn't worth a phone's data.
    if (going.current.image) going.current.image.src = '';
    going.current = {};
    return going.current;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: on to another camera, or away.
  useEffect(
    () => () => {
      drop();
      given.current.clear();
    },
    [cameraId],
  );
  if (newest === null) return undefined;

  const earlier = earlierPictures(held ?? [], newest.changedAt, now);
  const isHeld = (id: PictureId | null | undefined) => earlier.some(({ _id }) => _id === id);
  stillHeld.current = isHeld;
  const shown = picked !== null && isHeld(picked._id) ? picked : null;
  const here = shown?._id ?? null;
  const at = aim === null || isHeld(aim) ? aim : here;

  const go = async (to: PictureId | null) => {
    const mine = drop();
    setAim(to);
    if (to === null || to === here) {
      if (to === null) setPicked(null);
      setGetting(false);
      return;
    }
    setGetting(true);
    const stay = () => {
      setAim(here);
      setGetting(false);
    };
    const gone = () => {
      toast({ title: 'That picture is gone now.' });
      stay();
    };
    const giveUpIn = (ms: number) => {
      clearTimeout(mine.timer);
      mine.timer = setTimeout(() => {
        drop();
        toast({ title: NOT_LOADED, tone: 'bad' });
        stay();
      }, ms);
    };
    giveUpIn(GIVE_UP_MS);
    try {
      const got = given.current.get(to) ?? (await openEarlier({ pictureId: to }));
      // Kept also when it's been gone past: it was counted, so going back to it isn't another look.
      if (got !== null) given.current.set(to, got);
      if (going.current !== mine) return;
      if (got === null) return gone();
      giveUpIn(PICTURE_GIVE_UP_MS);
      await loads(got.url, mine);
      if (going.current !== mine) return;
      // Erased, or past its day, while it came: what was on screen stays.
      if (!stillHeld.current(to)) return gone();
      setPicked({ _id: to, ...got });
      setGetting(false);
    } catch (error) {
      const ours = going.current === mine;
      // A refusal is always said; a picture somebody has already gone past can fail unheard.
      if (!toastServerRefusal(error) && ours) toast({ title: NOT_LOADED, tone: 'bad' });
      if (ours) stay();
    } finally {
      clearTimeout(mine.timer);
    }
  };

  return {
    earlier,
    shown,
    at,
    getting: getting && at !== here,
    daylight: lake === undefined ? [] : daylightBetween(lake, now - DAY_KEEP_MS, now),
    lit:
      lake === undefined
        ? null
        : beforeSunset(
            earlier,
            { changedAt: newest.changedAt, gotAt: cam?.gotAt ?? newest.changedAt },
            lake,
            now,
          ),
    move: (to, how) => {
      if (how === 'now') return void go(to);
      const mine = drop();
      setAim(to);
      setGetting(false);
      if (how === 'soon') mine.timer = setTimeout(() => void go(to), SETTLE_MS);
    },
    lost: () => {
      toast({ title: NOT_LOADED, tone: 'bad' });
      if (here !== null) given.current.delete(here);
      void go(null);
    },
  };
}

/** Resolves once the browser has the picture, so it's up whole and at the same moment as its time. */
function loads(url: string, going: { image?: HTMLImageElement }): Promise<void> {
  return new Promise((done, fail) => {
    const image = new Image();
    going.image = image;
    image.onload = () => done();
    image.onerror = () => fail(new Error('not loaded'));
    image.src = url;
  });
}
