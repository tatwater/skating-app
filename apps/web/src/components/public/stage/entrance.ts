import { type RefObject, useEffect, useState } from 'react';

/**
 * How long the land's half of the entrance waits for the picture, and for this code, before it goes
 * ahead without them. `stage.module.css` states the same (`--wait`).
 */
export const WAIT_MS = 5000;

/** Whether this load has had its entrance. Only ever set in a browser: a server draws for everyone. */
let had = false;

/** For tests, where one load draws many first pages. */
export function forgetEntrance() {
  had = false;
}

/**
 * **The entrance**: once per load, the first time home or the way in is on show. The stylesheet plays
 * all of it by itself. Home's words come up at once; the land and the lake's label wait, since hills
 * can't come up out of the dark before there are any. All this does is **skip the rest of that wait**
 * when the picture is here, so a page whose code never arrives still gets its hills and its label.
 *
 * Over, it says nothing: the label is drawn once per layout, and one that only starts to show when a
 * phone is turned mustn't arrive all over again.
 */
export function useEntrance(
  plays: boolean,
  stage: RefObject<HTMLElement | null>,
  land: RefObject<HTMLImageElement | null>,
): boolean {
  const [arriving, setArriving] = useState(plays && !had);

  useEffect(() => {
    if (!arriving) return;
    had = true;
    const img = land.current;
    // The server's own markup asked for the picture, so it can be here before we are.
    const here = !img || img.complete;
    // Gone to a reading page before there was anything to see: it isn't that page's to play. One
    // already under way finishes as the camera moves.
    if (!plays && !here) {
      setArriving(false);
      return;
    }
    let gone = false;
    const play = () => {
      const waiting = (stage.current?.getAnimations?.({ subtree: true }) ?? []).filter(
        (animation) => Number(animation.effect?.getTiming().delay) >= WAIT_MS,
      );
      for (const animation of waiting)
        if (Number(animation.currentTime) < WAIT_MS) animation.currentTime = WAIT_MS;
      Promise.allSettled(waiting.map((animation) => animation.finished)).then(() => {
        if (!gone) setArriving(false);
      });
    };
    if (here) play();
    else {
      img.addEventListener('load', play);
      // No picture is no reason to keep the lake's name back.
      img.addEventListener('error', play);
    }
    return () => {
      gone = true;
      img?.removeEventListener('load', play);
      img?.removeEventListener('error', play);
    };
  }, [arriving, plays, stage, land]);

  return arriving;
}
