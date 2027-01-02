import { useEffect, useState } from 'react';
import { type MediaQueryStore, mediaQueryStore, useMediaQuery } from '@/lib/mediaQuery';

/** How long a camera has to stay the one open before its player loads: going past one loads nothing. */
export const BEAT_MS = 500;
/** YouTube: a player may start by itself only when more than half of it can be seen. */
const MORE_THAN_HALF = 0.51;

const lessMotion = mediaQueryStore('(prefers-reduced-motion: reduce)');
const lessData = mediaQueryStore('(prefers-reduced-data: reduce)');

/** The browser's own data saver, where it says (Chrome on Android). */
const connection = () =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as { connection?: EventTarget & { saveData?: boolean } }).connection;
const savesData: MediaQueryStore = {
  subscribe(onChange) {
    const from = connection();
    from?.addEventListener('change', onChange);
    return () => from?.removeEventListener('change', onChange);
  },
  getSnapshot: () => connection()?.saveData === true,
};

/** Whether something lies over the middle of it: a post's dialog opened by the same address, say. */
function covered(el: HTMLElement): boolean {
  const { left, top, width, height } = el.getBoundingClientRect();
  return !el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

export interface LiveStart {
  /** The player is on the page. */
  playing: boolean;
  /** It will be by itself, once it can be seen. */
  startsItself: boolean;
  /** There's a button for it: the browser asks for less, or its place has rested half out of view. */
  waits: boolean;
  /** Where the player goes: what has to be in view. */
  stage: (el: HTMLElement | null) => void;
  /** The press. */
  watch: () => void;
}

/**
 * When a live camera's player may load (the founder, 2027-01-01): by itself, once its camera has been the
 * one open for a beat with more than half of its place in view and nothing over it. `stream` names the one
 * stream it's for, or is `null` for a camera that isn't live. Any other stream, or none, takes the player
 * away, and coming back starts it again. So does a change of `view`, the card or the full screen: a frame
 * can't be moved on a page without loading again. A press holds for its stream in both.
 */
export function useLiveStart(stream: string | null, view: string): LiveStart {
  const place = stream === null ? null : `${stream} ${view}`;
  const [watching, setWatching] = useState<string | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [outOfView, setOutOfView] = useState(false);
  const still = useMediaQuery(lessMotion);
  const sparing = useMediaQuery(lessData);
  const saving = useMediaQuery(savesData);
  const startsItself = !still && !sparing && !saving && typeof IntersectionObserver !== 'undefined';
  const playing = stream !== null && (watching === place || pressed === stream);
  if (watching !== null && watching !== place) setWatching(null);
  if (pressed !== null && pressed !== stream) setPressed(null);

  useEffect(() => {
    if (place === null || stage === null || playing || !startsItself) return;
    let beat: number | undefined;
    let inView = false;
    const wait = () => {
      window.clearTimeout(beat);
      if (inView) setOutOfView(false);
      if (document.hidden) return;
      beat = window.setTimeout(inView ? start : () => setOutOfView(true), BEAT_MS);
    };
    const start = () => (covered(stage) ? wait() : setWatching(place));
    const observer = new IntersectionObserver(
      (entries) => {
        inView = (entries.at(-1)?.intersectionRatio ?? 0) >= MORE_THAN_HALF;
        wait();
      },
      { threshold: MORE_THAN_HALF },
    );
    observer.observe(stage);
    document.addEventListener('visibilitychange', wait);
    return () => {
      window.clearTimeout(beat);
      observer.disconnect();
      document.removeEventListener('visibilitychange', wait);
      setOutOfView(false);
    };
  }, [place, stage, playing, startsItself]);

  return {
    playing,
    startsItself,
    waits: !startsItself || outOfView,
    stage: setStage,
    watch: () => setPressed(stream),
  };
}
