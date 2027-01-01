import { useEffect, useState } from 'react';

/** As short as a phone's with its keyboard up, or one on its side. */
const SHORT_PX = 480;

/** More of the window gone than a phone's own bars ever hide: a keyboard drawn over it. */
const KEYBOARD_PX = 160;

/** What can be seen of the window: with a keyboard up, less than the window on a phone that draws one over it. */
function seen(): { top: number; height: number } {
  const v = window.visualViewport;
  if (!v) return { top: 0, height: window.innerHeight };
  // Zoomed in by hand shows less of it too, and nothing is in the way then.
  return { top: v.offsetTop, height: v.height * v.scale };
}

/**
 * **Whether a keyboard is up over the window, or what can be seen of it is as short as if one were**: `null`
 * when not (a tall phone or a tablet has plenty left above its keyboard, and its foot is under it), else how far down the window what's seen starts (a phone slides it to keep the box being
 * typed in clear of the keyboard). Live. For what is docked to the window's foot, which the keyboard
 * lies over or pushes up over the button being reached for.
 */
export function useShortWindow(): number | null {
  // The server can't know, and the first draw has to match it.
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const read = () => {
      const now = seen();
      const covered = window.innerHeight - now.height > KEYBOARD_PX;
      setTop(covered || now.height <= SHORT_PX ? Math.max(0, Math.round(now.top)) : null);
    };
    read();
    const v = window.visualViewport;
    window.addEventListener('resize', read);
    v?.addEventListener('resize', read);
    v?.addEventListener('scroll', read);
    return () => {
      window.removeEventListener('resize', read);
      v?.removeEventListener('resize', read);
      v?.removeEventListener('scroll', read);
    };
  }, []);
  return top;
}
