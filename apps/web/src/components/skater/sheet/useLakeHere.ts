import { api } from '@skating/convex/api';
import { roundTo } from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect, useState } from 'react';
import { currentPosition } from '../settings/currentPosition';

/** Decimals a position is sent with: about 11 m, plenty for which lake somebody is standing at. */
const DECIMALS = 4;

/**
 * **The lake the author is at**, when the browser already lets us know where they are: a skater who
 * reports from the ice shouldn't have to type its name. It never asks. A browser that would have to
 * prompt, or can't say whether it would, is left alone.
 *
 * The position lives in this hook only: read once, sent as the argument of one bounded read (the lake
 * within a parking lot's walk, or none), and never put on the draft or in storage.
 */
export function useLakeHere(): { waterBodyId: string; name: string } | null {
  const [coord, setCoord] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const may = await navigator.permissions.query({ name: 'geolocation' });
        if (!live || may.state !== 'granted') return;
        const at = await currentPosition();
        if (live) setCoord({ lat: roundTo(at.lat, DECIMALS), lng: roundTo(at.lng, DECIMALS) });
      } catch {
        // No way to ask, or no fix: the search is right there.
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  return useQuery(api.waterBodies.resolveBodyForCoord, coord === null ? 'skip' : { coord }) ?? null;
}
