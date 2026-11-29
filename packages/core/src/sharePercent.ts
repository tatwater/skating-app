/**
 * **A share (0–1) as a whole percent, floored** — one rule for every figure that says how much of
 * one shape lies inside another: the Corpus pair's overlap (the row, the inspector's legend and the
 * server's *Why they are one body* words), an orphan bay's holders, and the kit's overlap gauge
 * (B01-7b). Floored so a figure never claims a share it doesn't have (90.5 % reads 90, and 79.9 %
 * never reads 80 beside an 80 % threshold); rounded to a millionth first, so a share a float renders
 * as 0.57 → 56.999… still reads 57. Out of range is clamped; a non-finite share reads 0.
 */
export function sharePercent(share: number): number {
  if (!Number.isFinite(share)) return 0;
  const clamped = Math.min(1, Math.max(0, share));
  return Math.floor(Math.round(clamped * 1_000_000) / 10_000);
}
