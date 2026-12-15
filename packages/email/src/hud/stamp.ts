/**
 * **The two ways an email writes a time**, in the reader's zone (the time display rules, D427):
 *
 * - {@link hudStamp}, the meta line's: `08 DEC 2026 · 18:12 EST`, 24-hour, with the zone's
 *   abbreviation, because the meta line is a record.
 * - {@link hudWhen}, a sentence's: `Mon, Dec 8, 6:12 pm`, because a person reads it.
 *
 * - {@link hudDay}, a day alone: `Fri, Jan 9`.
 *
 * Staff mail is written in New York's zone (`STAFF_TIME_ZONE`): staff read the console in it.
 */

export const STAFF_TIME_ZONE = 'America/New_York';

function parts(ms: number, timeZone: string, opts: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone, ...opts }).formatToParts(ms)) {
    out[p.type] = p.value;
  }
  return out;
}

export function hudStamp(ms: number, timeZone: string): string {
  const p = parts(ms, timeZone, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  });
  return `${p.day} ${(p.month ?? '').toUpperCase()} ${p.year} · ${p.hour}:${p.minute} ${p.timeZoneName ?? ''}`.trim();
}

export function hudWhen(ms: number, timeZone: string): string {
  const p = parts(ms, timeZone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${p.weekday}, ${p.month} ${p.day}, ${p.hour}:${p.minute} ${(p.dayPeriod ?? '').toLowerCase()}`;
}

/** A clock time alone, for a row in a list: `11:40 am`. */
export function hudClock(ms: number, timeZone: string): string {
  const p = parts(ms, timeZone, { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${p.hour}:${p.minute} ${(p.dayPeriod ?? '').toLowerCase()}`;
}

/** A day alone, for a sentence: `Fri, Jan 9`. */
export function hudDay(ms: number, timeZone: string): string {
  const p = parts(ms, timeZone, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${p.weekday}, ${p.month} ${p.day}`;
}

/** A file's size as a person reads it: `4.2 MB`, `310 KB`, `12 B`. */
export function hudBytes(bytes: number): string {
  if (bytes < 1000) return `${Math.max(0, Math.round(bytes))} B`;
  // Rounded first, so 999,800 B reads "1.0 MB", never "1000 KB".
  if (Math.round(bytes / 1000) < 1000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
