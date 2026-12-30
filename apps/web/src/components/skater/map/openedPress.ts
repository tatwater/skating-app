/**
 * **The second press of a double tap opens nothing.** The first opened a page, and by the second that
 * page has moved the map or come up over it: what is under the finger now is not what it was aimed at. A
 * double tap on one hazard could open its neighbor, which the map had slid into its place (D3: a skater
 * would read somebody else's hazard as the one they pressed).
 *
 * Kept here and not in the marks' layer, which the page just opened may take down and put back.
 */

/** A second press this soon and this near is the first one's double: MapLibre's own two numbers. */
const DOUBLE_MS = 500;
const DOUBLE_PX = 30;
/**
 * Past that it's still a double, a slow one, where the map has moved since: nobody has had the time to see
 * what slid in, let alone to aim at it.
 */
const SLID_MS = 1200;
const SLID_PX = 10;

type Press = Pick<MouseEvent, 'timeStamp' | 'clientX' | 'clientY'>;
interface Point {
  x: number;
  y: number;
}

let first: { at: number; x: number; y: number; moved: () => boolean } | null = null;

function dropSecond(event: MouseEvent) {
  // A key's click has no point, and is always its own.
  if (event.detail === 0 || !isSecondPress(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** This press opened something. `where` says where in the window what it opened is, whenever it's asked. */
export function pressOpened(press: Press, where: () => Point | null): void {
  const was = where();
  const moved = () => {
    const is = where();
    return was !== null && is !== null && Math.hypot(is.x - was.x, is.y - was.y) > SLID_PX;
  };
  first = { at: press.timeStamp, x: press.clientX, y: press.clientY, moved };
  // Before anything on the page hears it. The same listener again is no second one.
  document.addEventListener('click', dropSecond, true);
}

/** Nothing to be the second of: a key opened it, which has no point for another press to be near. */
export function forgetPress(): void {
  first = null;
}

/** Is this press the double of the one that last opened something? */
export function isSecondPress(press: Press): boolean {
  if (first === null) return false;
  const since = press.timeStamp - first.at;
  if (since < 0 || since >= SLID_MS) return false;
  if (Math.hypot(press.clientX - first.x, press.clientY - first.y) >= DOUBLE_PX) return false;
  return since < DOUBLE_MS || first.moved();
}
