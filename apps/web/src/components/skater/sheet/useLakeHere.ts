import { api } from '@skating/convex/api';
import { createLocateRead, type LocateRead, type LocateReadState, roundTo } from '@skating/core';
import { useConvex } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { currentPosition } from '../settings/currentPosition';
import { LOCATION_FAILED_WORDS } from './useHere';

/** Decimals a position is sent with: about 100 m, still enough for which lake somebody is at. */
const DECIMALS = 3;

/** What a person who asked for the lake they're at is told when it can't be looked up. */
export const LAKE_HERE_FAILED_WORDS = 'Couldn’t look up the lake you’re at.';

/** The lake, `null` for none near, or `undefined` until it's been asked and answered. */
type LakeHere = { waterBodyId: string; name: string } | null | undefined;

/** Can the browser say where they are, and hasn't been told not to? One that can't be asked may. */
async function mayAsk(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return false;
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state !== 'denied';
  } catch {
    return true;
  }
}

/**
 * **The lake the author is at, when they press for it**: a skater who reports from the ice shouldn't
 * have to type its name. Until `find`, nothing reads where they are and nothing is sent, whatever the
 * browser already allows; `offered` asks it only whether it has been refused.
 *
 * A press reads the position once and sends it once, rounded (`DECIMALS`), as the argument of one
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
    let gone = false;
    const offer = () =>
      void mayAsk().then((may) => {
        if (!gone) setOffered(may);
      });
    offer();
    let trouble = LOCATION_FAILED_WORDS;
    const made = createLocateRead<NonNullable<LakeHere> | null>({
      read: async () => {
        const mine = press.current;
        trouble = LOCATION_FAILED_WORDS;
        const at = await currentPosition();
        if (mine !== press.current) throw new Error('superseded');
        trouble = LAKE_HERE_FAILED_WORDS;
        return latest.current.convex.query(api.waterBodies.resolveBodyForCoord, {
          coord: { lat: roundTo(at.lat, DECIMALS), lng: roundTo(at.lng, DECIMALS) },
        });
      },
      onState: (next) => {
        setState(next);
        if (next !== 'failed') return;
        press.current++;
        latest.current.onTrouble(trouble);
        // They may have just said no.
        offer();
      },
      onFix: setFound,
      dropAtGiveUp: true,
    });
    read.current = made;
    return () => {
      gone = true;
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
