/**
 * **The viewer's zone, as the browser has it now.** A formatter built for "the viewer's own zone"
 * (`timeZone: undefined`) fixes that zone when it is built, so a cache keyed on "no zone" keeps
 * writing the old zone's times after the device moves until the page reloads. Every such cache keys
 * by this name instead, so the next render after a change builds the new zone's formatter.
 *
 * Asking costs a formatter of its own (tens of microseconds, ten times a format), and a page writes
 * hundreds of times a second, so the answer is held for {@link HOLD_MS}: a change shows within a
 * second, on the next render after it.
 */

/** How long one answer is held before the browser is asked again. */
export const HOLD_MS = 1_000;

let held: { zone: string; at: number } | null = null;

/** The browser's IANA zone now (`America/New_York`); `UTC` where the runtime can't say. */
export function viewerZone(now: number = Date.now()): string {
  if (held !== null && now >= held.at && now - held.at < HOLD_MS) return held.zone;
  let zone = 'UTC';
  try {
    const resolved = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    // A runtime that can't place itself says `Etc/Unknown`, which no formatter accepts back.
    if (typeof resolved === 'string' && resolved.length > 0) {
      new Intl.DateTimeFormat('en-US', { timeZone: resolved });
      zone = resolved;
    }
  } catch {
    // A runtime that can't say, or names a zone it won't format in: UTC, which every one accepts.
  }
  held = { zone, at: now };
  return zone;
}

/** `timeZone`, or the viewer's own when it's omitted: the key a per-zone cache files under. */
export const zoneOrViewer = (timeZone?: string): string => timeZone ?? viewerZone();
