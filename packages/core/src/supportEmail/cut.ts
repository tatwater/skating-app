/**
 * A cap as a count of UTF-16 units: a negative or NaN cap is 0, a fraction rounds down, and
 * `Infinity` stays — so a caller's odd number can never make a cut throw or overshoot.
 */
export function unitCap(max: number): number {
  return max >= 0 ? Math.floor(max) : 0;
}

/**
 * The first `max` UTF-16 units of `s`, one fewer when the last kept unit would be the first half of
 * a surrogate pair — a cut never leaves half an emoji behind.
 */
export function cutUnits(s: string, max: number): string {
  const n = unitCap(max);
  if (s.length <= n) return s;
  const code = s.charCodeAt(n - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n);
}
