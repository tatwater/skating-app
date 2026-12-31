import { api } from '@skating/convex/api';
import {
  createLocateRead,
  type LocateRead,
  type LocateReadState,
  lakeLookupCoord,
} from '@skating/core';
import { useConvex } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { currentPosition } from '../settings/currentPosition';
import { LOCATION_FAILED_WORDS } from './useHere';

/** When their browser has been told not to say where they are: nothing this site does brings it back. */
export const LOCATION_REFUSED_WORDS = 'Your browser isn’t sharing your location with this site.';
/** What a person who asked for the lake they're at is told when it can't be looked up. */
export const LAKE_HERE_FAILED_WORDS = 'Couldn’t look up the lake you’re at.';

/** The lake, `null` for none near, or `undefined` until it's been asked and answered. */
type LakeHere = { waterBodyId: string; name: string } | null | undefined;

/** `GeolocationPositionError.PERMISSION_DENIED`, which jsdom has no constructor for. */
const DENIED = 1;

/**
 * **The lake the author is at, when they press for it**: a skater who reports from the ice shouldn't
 * have to type its name. Until `find`, nothing reads where they are and nothing is sent, whatever the
 * browser already allows. It's `offered` wherever the browser could say at all: one that has been told
 * not to says so when it's pressed, where a row that isn't there would explain nothing.
 *
 * A press reads the position once and sends it once, rounded (`lakeLookupCoord`), as the argument of one
 * bounded read: the lake within a parking lot's walk, or none. It is held in that call and nowhere
 * else: not in state, the draft or storage, and what fails says nothing of it (`onTrouble`, for a
 * toast). Typing instead, or leaving, before there's a position (`forget`) means none is sent.
 */
export function useLakeHere(onTrouble: (words: string) => void): {
  offered: boolean;
  finding: boolean;
  found: LakeHere;
  find: () => void;
  forget: () => void;
} {
  const convex = useConvex();
  const [offered, setOffered] = useState(false);
  const [state, setState] = useState<LocateReadState>('idle');
  const [found, setFound] = useState<LakeHere>(undefined);
  const latest = useRef({ convex, onTrouble });
  latest.current = { convex, onTrouble };
  const read = useRef<LocateRead | null>(null);
  /** The press being answered: a position that comes for any other is dropped unsent. */
  const press = useRef(0);

  useEffect(() => {
    setOffered(Boolean(navigator.geolocation));
    let trouble = LOCATION_FAILED_WORDS;
    const made = createLocateRead<NonNullable<LakeHere> | null>({
      read: async () => {
        const mine = press.current;
        trouble = LOCATION_FAILED_WORDS;
        const at = await currentPosition().catch((error: { code?: number }) => {
          if (error.code === DENIED) trouble = LOCATION_REFUSED_WORDS;
          throw error;
        });
        if (mine !== press.current) throw new Error('superseded');
        trouble = LAKE_HERE_FAILED_WORDS;
        return latest.current.convex.query(api.waterBodies.resolveBodyForCoord, {
          coord: lakeLookupCoord(at),
        });
      },
      onState: (next) => {
        setState(next);
        if (next !== 'failed') return;
        press.current++;
        latest.current.onTrouble(trouble);
      },
      onFix: setFound,
      dropAtGiveUp: true,
    });
    read.current = made;
    return () => {
      press.current++;
      made.dispose();
      read.current = null;
    };
  }, []);

  const finding = state === 'locating';
  return {
    offered,
    finding,
    found,
    find: () => {
      if (finding) return;
      press.current++;
      setFound(undefined);
      read.current?.start();
    },
    forget: () => {
      press.current++;
      setFound(undefined);
      read.current?.supersede();
    },
  };
}
