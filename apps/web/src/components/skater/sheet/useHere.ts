import type { LatLng } from '@skating/core';
import { useEffect, useRef, useState } from 'react';

/** Where the person is, as their device has it, and how far off that may be. */
export interface Here {
  coord: LatLng;
  accuracyMeters: number;
}

/** What a person who asked where they are is told when there's no telling. */
export const NO_LOCATION_WORDS = 'Your location isn’t available in this browser.';
export const LOCATION_FAILED_WORDS = 'Couldn’t get your location.';

/** `GeolocationPositionError`'s codes, which jsdom and a removed page have no constructor for. */
const DENIED = 1;
const TOO_SLOW = 3;

/** Past this a fix says where they were: somebody skating is a couple of hundred meters on. */
export const FRESH_FOR_MS = 30_000;

/** This page has had a position already, for a browser that can't be asked whether it may. */
let given = false;

export function forgetHereForTests(): void {
  given = false;
}

const geolocationOf = (): Geolocation | null =>
  typeof navigator === 'undefined' ? null : (navigator.geolocation ?? null);

/** May the browser say where they are without asking them? One that can't be asked says no. */
async function mayAlready(): Promise<boolean> {
  if (given) return true;
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    return false;
  }
}

/**
 * Where the person is standing, for a map they're placing something on: followed while the map is up,
 * since a dot left where they were a minute ago would put the next hazard there.
 *
 * **It never leaves the browser.** It's kept in this hook and drawn, never sent, stored or logged: what
 * a report or a hazard says of a place is only ever what the person marked on the map.
 *
 * It starts by itself only where the browser has been given leave already; otherwise nothing is asked
 * until `ask`, which answers the press (`onFound`, or `onTrouble` with words for a toast).
 */
export function useHere({
  onFound,
  onTrouble,
}: {
  onFound: (here: Here) => void;
  onTrouble: (words: string) => void;
}): { here: Here | null; finding: boolean; ask: () => void } {
  const [here, setHere] = useState<Here | null>(null);
  const [finding, setFinding] = useState(false);
  const watch = useRef<number | null>(null);
  const asked = useRef(false);
  const foundAt = useRef(0);
  const stale = () => Date.now() - foundAt.current > FRESH_FOR_MS;
  const heard = useRef({ onFound, onTrouble });
  heard.current = { onFound, onTrouble };

  const stop = () => {
    if (watch.current !== null) geolocationOf()?.clearWatch(watch.current);
    watch.current = null;
  };
  /** The press is answered, one way or the other. */
  const answer = (say: () => void) => {
    if (!asked.current) return;
    asked.current = false;
    setFinding(false);
    say();
  };

  const [start] = useState(() => () => {
    const geolocation = geolocationOf();
    if (geolocation === null || watch.current !== null) return;
    watch.current = geolocation.watchPosition(
      ({ coords }) => {
        given = true;
        foundAt.current = Date.now();
        const found = {
          coord: { lat: coords.latitude, lng: coords.longitude },
          accuracyMeters: coords.accuracy,
        };
        setHere(found);
        answer(() => heard.current.onFound(found));
      },
      ({ code }) => {
        // Slow to say anything new is no news, for a little while: they're where they were. Longer, or
        // anything else, and the dot would be a guess.
        if (code !== TOO_SLOW || stale()) setHere(null);
        if (code === DENIED) {
          given = false;
          stop();
        }
        answer(() => heard.current.onTrouble(LOCATION_FAILED_WORDS));
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 10_000 },
    );
  });

  // Come back to after the phone was in a pocket, the map has somewhere they were: the dot goes until
  // there's a new one.
  const refresh = useRef(() => {});
  refresh.current = () => {
    if (document.visibilityState !== 'visible' || watch.current === null || !stale()) return;
    setHere(null);
    stop();
    start();
  };
  useEffect(() => {
    const onVisible = () => refresh.current();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    let gone = false;
    void mayAlready().then((may) => {
      if (may && !gone) start();
    });
    return () => {
      gone = true;
      if (watch.current !== null) geolocationOf()?.clearWatch(watch.current);
      watch.current = null;
    };
  }, [start]);

  return {
    here,
    finding,
    ask: () => {
      if (geolocationOf() === null) {
        onTrouble(NO_LOCATION_WORDS);
        return;
      }
      if (here !== null && !stale()) {
        onFound(here);
        return;
      }
      asked.current = true;
      setFinding(true);
      // A watch that has nothing yet, or nothing lately, is begun over.
      stop();
      start();
    },
  };
}
