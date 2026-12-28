import type { LatLng } from '@skating/core';

/**
 * A latitude and longitude as text: written so it can be pasted into any map, and read back from
 * what people paste — Google Maps' own copy (`41.50222, -74.55150`), the same in parentheses or with
 * only a space between, compass letters in place of signs, and the degrees, minutes and seconds a
 * place's page shows (`41°30'08.0"N 74°33'05.4"W`).
 */

/** Five decimals (about a meter), with a plain hyphen, so another map takes it as it is. */
export function formatLatLng(p: LatLng): string {
  return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
}

/** Degrees, then minutes and seconds when they are given, then a compass letter. */
const ONE =
  "([-+]?\\d+(?:\\.\\d+)?)\\s*°?(?:\\s*(\\d+(?:\\.\\d+)?)\\s*['′’](?!['′’]))?(?:\\s*(\\d+(?:\\.\\d+)?)\\s*(?:\"|″|”|''))?(?:\\s*([NSEW]))?";
const PAIR = new RegExp(`^${ONE}(?:\\s*[,;]\\s*|\\s+)${ONE}$`);

function degrees(
  whole: string,
  minutes: string | undefined,
  seconds: string | undefined,
  letter: string | undefined,
): number | null {
  const m = Number(minutes ?? 0);
  const s = Number(seconds ?? 0);
  if (m >= 60 || s >= 60) return null;
  const size = Math.abs(Number(whole)) + m / 60 + s / 3600;
  const negative = letter === undefined ? whole.startsWith('-') : letter === 'S' || letter === 'W';
  return negative ? -size : size;
}

/** The point some text names, or `null` when it isn't a latitude and longitude. */
export function parseLatLng(text: string): LatLng | null {
  const clean = text
    .replace(/[−–]/g, '-')
    .replace(/^[\s([]+|[\s)\]]+$/g, '')
    .toUpperCase();
  const found = PAIR.exec(clean);
  if (found === null) return null;
  const [, aWhole = '', aMin, aSec, aLetter, bWhole = '', bMin, bSec, bLetter] = found;
  const a = degrees(aWhole, aMin, aSec, aLetter);
  const b = degrees(bWhole, bMin, bSec, bLetter);
  if (a === null || b === null) return null;
  // Letters say which is which, so either order reads; without them latitude comes first. One letter
  // alone, or two for the same direction, says nothing sure.
  const axes = [aLetter, bLetter].map((l) => (l === undefined ? '' : 'NS'.includes(l) ? 'y' : 'x'));
  const order = axes.join('');
  if (order !== '' && order !== 'yx' && order !== 'xy') return null;
  const p = order === 'xy' ? { lat: b, lng: a } : { lat: a, lng: b };
  return Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 ? p : null;
}
