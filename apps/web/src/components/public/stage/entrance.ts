import { type RefObject, useEffect, useState } from 'react';

/** The end of the last thing to arrive. `stage.module.css` times each one; `stageMotion.test.ts` adds
 * them up. */
export const ENTRANCE_MS = 1800;

/**
 * **The entrance**: once per load, for someone who opens the home page or the way in by its address.
 * Home's words come up first, by CSS alone, so they never wait for the code. The land and the lake's
 * label stay `held` until the picture is here, since hills can't come up out of the dark before
 * there are any, then `play`.
 *
 * Over, it says nothing: the label is drawn once per layout, and one that only starts to show when a
 * phone is turned mustn't arrive all over again.
 */
export function useEntrance(plays: boolean, land: RefObject<HTMLImageElement | null>) {
  const [entrance, setEntrance] = useState<'held' | 'play' | undefined>(plays ? 'held' : undefined);

  useEffect(() => {
    if (entrance === 'held') {
      const img = land.current;
      const play = () => setEntrance('play');
      // The server's own markup asked for the picture, so it can be here before we are.
      if (!img || img.complete) {
        play();
        return;
      }
      img.addEventListener('load', play);
      // No picture is no reason to keep the lake's name back.
      img.addEventListener('error', play);
      return () => {
        img.removeEventListener('load', play);
        img.removeEventListener('error', play);
      };
    }
    if (entrance === 'play') {
      const timer = setTimeout(() => setEntrance(undefined), ENTRANCE_MS + 80);
      return () => clearTimeout(timer);
    }
  }, [entrance, land]);

  return entrance;
}
