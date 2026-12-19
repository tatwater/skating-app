/**
 * **Two facts read from a photo's EXIF before it is dropped: when it was taken, and where** (B06-6,
 * the founder's ruling of 2026-12-14). A caller may place a photo at the time and spot it was
 * taken, and either can help in a dispute, so the cleaner reads them while it has the metadata in
 * hand and returns them beside the picture (`cleanImage`'s `facts`). The cleaned file holds neither: what it
 * keeps and what its verifier accepts are unchanged. Each caller decides which fact to store.
 *
 * **These are the file's claims, chosen by whoever made the file.** A camera writes them from its
 * clock and its GPS; anyone can write any value with a few lines of code. Nothing here is evidence of
 * when or where a picture was taken, only of what its file says.
 *
 * **Where they are read:** the EXIF block the format's cleaner already finds and bounds — a JPEG's
 * first APP1 `Exif`, a PNG's first `eXIf` (before or after the image data), a WebP's first `EXIF`, a
 * HEIC's `Exif` item that describes the primary picture (`cdsc`), in one extent, past its 4-byte
 * offset to the TIFF header. In it, three IFDs and no others, each visited once: IFD0 for the two
 * pointers, the Exif IFD (tag 0x8769) for the dates, the GPS IFD (0x8825) for the rest. Never IFD1
 * (the thumbnail's), maker notes or the interoperability IFD.
 *
 * **Known limits:** XMP and IPTC are not read, so a photo whose only date or position is in its XMP
 * yields none. A PNG's raw EXIF profile (ImageMagick's, in a text chunk) is read for its orientation
 * alone, so a PNG whose only EXIF is a raw profile yields none. A HEIC whose EXIF item lies in more than one extent yields none (joining them would be
 * a copy sized by the file). `DateTime` (0x0132) is never read: it is when the file was last changed.
 * Sub-second tags are not read.
 *
 * **Strict: a fact is well formed or absent.** Every rule is in {@link readExifFacts}; nothing from the
 * file is returned as free text, only numbers and a timestamp rebuilt from validated numbers.
 */

import { meter, spend } from './bytes';
import { MAX_IFD_ENTRIES } from './orientation';

/**
 * **When the file says the photo was taken.**
 *
 * - `local`: the wall-clock time as written, normalized to `YYYY-MM-DDTHH:MM:SS`, from
 *   `DateTimeOriginal`, or `DateTimeDigitized` when the first is absent or ill formed — never
 *   `DateTime`, when the file was last changed. `source` says which (`original` or `digitized`).
 * - `offsetMinutes`: the UTC offset the file states for that same date (`OffsetTimeOriginal` with
 *   the first, `OffsetTimeDigitized` with the second), strictly `±HH:MM` and within ±14:00. It is
 *   only ever the file's own statement, never inferred from the GPS stamps.
 * - `utcMs`, with `utcSource` saying how: from `local` and `offsetMinutes` (`offset`), or, with no
 *   offset, from the GPS date and time stamps, which are UTC (`gps`) — only when the offset they
 *   imply (`local` less them) is one a zone could have: within ±14:00, and within 2 minutes of a
 *   multiple of 15 (a camera's clock drifts; a GPS fix is a few seconds from the shutter). An
 *   implied offset past that means the two clocks disagree, and neither is believed: no `utcMs`.
 *   When the file states an offset, the offset form wins, and a disagreement with the GPS stamps is
 *   not reported.
 */
export type TakenAt = {
  local: string;
  source: 'original' | 'digitized';
  offsetMinutes?: number;
  utcMs?: number;
  utcSource?: 'offset' | 'gps';
};

/**
 * **Where the file says the photo was taken**: signed decimal degrees (north and east positive),
 * rounded to 7 places, and the altitude in meters when the file states one (below sea level
 * negative; with no `GPSAltitudeRef`, above it, EXIF's default — unlike a latitude or longitude,
 * whose reference letter has no default and is never assumed).
 */
export type GpsPosition = {
  lat: number;
  lon: number;
  altitudeMeters?: number;
};

/**
 * **The two facts a cleaned image's EXIF claimed**, each absent unless the file states it well formed.
 * The file's claims, chosen by whoever made the file: not evidence.
 */
export type ImageFacts = {
  takenAt?: TakenAt;
  gps?: GpsPosition;
};

const EXIF_IFD = 0x8769;
const GPS_IFD = 0x8825;
const DATE_ORIGINAL = 0x9003;
const DATE_DIGITIZED = 0x9004;
const OFFSET_ORIGINAL = 0x9011;
const OFFSET_DIGITIZED = 0x9012;
const GPS_LAT_REF = 0x0001;
const GPS_LAT = 0x0002;
const GPS_LON_REF = 0x0003;
const GPS_LON = 0x0004;
const GPS_ALT_REF = 0x0005;
const GPS_ALT = 0x0006;
const GPS_TIME = 0x0007;
const GPS_DATE = 0x001d;

const IFD0_TAGS = new Set([EXIF_IFD, GPS_IFD]);
const EXIF_TAGS = new Set([DATE_ORIGINAL, DATE_DIGITIZED, OFFSET_ORIGINAL, OFFSET_DIGITIZED]);
const GPS_TAGS = new Set([
  GPS_LAT_REF,
  GPS_LAT,
  GPS_LON_REF,
  GPS_LON,
  GPS_ALT_REF,
  GPS_ALT,
  GPS_TIME,
  GPS_DATE,
]);

/** Bytes a value of each TIFF type takes: BYTE, ASCII, SHORT, LONG, RATIONAL, UNDEFINED, IFD. */
const TYPE_BYTES: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 13: 4 };
const ASCII = 2;
const BYTE = 1;
const LONG = 4;
const RATIONAL = 5;
const IFD = 13;

/**
 * The years a date may claim: from the first digital cameras' era through 2100. Shared with the
 * capture-time reader (`photoTime.ts`), so a time this reader refuses is never read as an instant.
 */
export const EXIF_FIRST_YEAR = 1980;
export const EXIF_LAST_YEAR = 2100;
/** The widest UTC offset any zone uses: ±14:00. */
export const EXIF_MAX_OFFSET_MINUTES = 14 * 60;
/** Every zone's offset is a multiple of 15 minutes. */
export const EXIF_OFFSET_STEP_MS = 15 * 60_000;
/** How far from one a local time and the GPS stamps may imply, and still be believed. */
const GPS_SLACK_MS = 2 * 60_000;
/** The altitudes believed, in meters: from the Dead Sea's shore and below, to above any aircraft. */
const LOWEST_ALTITUDE = -1000;
const HIGHEST_ALTITUDE = 100_000;

/** The most of one value any rule reads: three rationals (a text reads at most 20 bytes). */
const MAX_VALUE_READ = 24;

/** One IFD entry kept: its type, its count, and where its value lies inside the block. */
type Entry = { type: number; count: number; at: number };

/** A TIFF block's reader. Every read is bounds-checked; nothing is copied out of the block. */
class Tiff {
  readonly b: Uint8Array;
  readonly le: boolean;

  constructor(b: Uint8Array, le: boolean) {
    this.b = b;
    this.le = le;
  }

  /** Whether `len` bytes at `at` lie inside the block. */
  inside(at: number, len: number): boolean {
    return Number.isInteger(at) && at >= 0 && len >= 0 && at + len <= this.b.length;
  }

  u16(at: number): number {
    const b = this.b;
    return this.le
      ? (b[at] as number) | ((b[at + 1] as number) << 8)
      : ((b[at] as number) << 8) | (b[at + 1] as number);
  }

  u32(at: number): number {
    const b = this.b;
    return this.le
      ? ((b[at] as number) |
          ((b[at + 1] as number) << 8) |
          ((b[at + 2] as number) << 16) |
          ((b[at + 3] as number) << 24)) >>>
          0
      : (((b[at] as number) << 24) |
          ((b[at + 1] as number) << 16) |
          ((b[at + 2] as number) << 8) |
          (b[at + 3] as number)) >>>
          0;
  }
}

/**
 * The entries of `wanted` tags in the IFD at `offset`, or `null` when that IFD can't be read: its
 * offset outside the block (or inside the 8-byte header), one already visited, more than
 * {@link MAX_IFD_ENTRIES} entries, or its table past the block's end. An entry whose type is unknown
 * or whose value lies outside the block is left out; a tag twice keeps its first entry. Spends the
 * table and, of each value kept, what a rule reads of it.
 */
function readIfd(t: Tiff, offset: number, wanted: Set<number>, visited: number[]) {
  if (!Number.isInteger(offset) || offset < 8 || !t.inside(offset, 2)) return null;
  if (visited.includes(offset)) return null;
  visited.push(offset);
  const n = t.u16(offset);
  if (n > MAX_IFD_ENTRIES || !t.inside(offset + 2, 12 * n)) return null;
  spend(2 + 12 * n);
  meter.exifEntries += n;
  const out = new Map<number, Entry>();
  for (let k = 0; k < n; k++) {
    const e = offset + 2 + 12 * k;
    const tag = t.u16(e);
    if (!wanted.has(tag) || out.has(tag)) continue;
    const type = t.u16(e + 2);
    const count = t.u32(e + 4);
    const unit = TYPE_BYTES[type];
    if (unit === undefined) continue;
    const size = unit * count;
    const at = size <= 4 ? e + 8 : t.u32(e + 8);
    if (!t.inside(at, size)) continue;
    // What a rule will read of it, not its declared size: a value larger than that is refused unread.
    spend(Math.min(size, MAX_VALUE_READ));
    out.set(tag, { type, count, at });
  }
  return out;
}

/** An IFD pointer's target: a LONG or IFD entry with one value. */
function pointer(t: Tiff, e: Entry | undefined): number | null {
  if (e === undefined || (e.type !== LONG && e.type !== IFD) || e.count !== 1) return null;
  return t.u32(e.at);
}

/**
 * An ASCII value of exactly `length` printable characters, its count at most `length + 1` (a NUL may
 * end it); else `null`.
 */
function text(t: Tiff, e: Entry | undefined, length: number): string | null {
  if (e === undefined || e.type !== ASCII || e.count < length || e.count > length + 1) return null;
  let s = '';
  for (let i = 0; i < length; i++) {
    const c = t.b[e.at + i] as number;
    if (c < 0x20 || c > 0x7e) return null;
    s += String.fromCharCode(c);
  }
  if (e.count === length + 1 && t.b[e.at + length] !== 0) return null;
  return s;
}

/** The `k`th of a RATIONAL entry's values, or `null` when its denominator is zero. */
function rational(t: Tiff, e: Entry, k: number): number | null {
  const num = t.u32(e.at + 8 * k);
  const den = t.u32(e.at + 8 * k + 4);
  return den === 0 ? null : num / den;
}

/** A RATIONAL entry's `count` values, or `null` when it has another type or count, or a zero denominator. */
function rationals(t: Tiff, e: Entry | undefined, count: number): number[] | null {
  if (e === undefined || e.type !== RATIONAL || e.count !== count) return null;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const v = rational(t, e, k);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

const daysIn = (year: number, month: number) =>
  month === 2
    ? (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
      ? 29
      : 28
    : [4, 6, 9, 11].includes(month)
      ? 30
      : 31;

/** `YYYY:MM:DD` as numbers, a real calendar date from 1980 through 2100; else `null`. */
function calendarDate(s: string): [number, number, number] | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})$/.exec(s);
  if (m === null) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < EXIF_FIRST_YEAR || year > EXIF_LAST_YEAR || month < 1 || month > 12) return null;
  if (day < 1 || day > daysIn(year, month)) return null;
  return [year, month, day];
}

/** `YYYY:MM:DD HH:MM:SS` (EXIF's form) as its six numbers, every field in range; else `null`. */
function dateTime(s: string | null): number[] | null {
  if (s === null || s[10] !== ' ') return null;
  const date = calendarDate(s.slice(0, 10));
  const m = /^(\d{2}):(\d{2}):(\d{2})$/.exec(s.slice(11));
  if (date === null || m === null) return null;
  const [h, min, sec] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (h > 23 || min > 59 || sec > 59) return null;
  return [...date, h, min, sec];
}

/** `±HH:MM` as minutes east of UTC, within ±14:00; else `null`. */
function offsetOf(s: string | null): number | null {
  const m = s === null ? null : /^([+-])(\d{2}):(\d{2})$/.exec(s);
  if (m === null) return null;
  const [h, min] = [Number(m[2]), Number(m[3])];
  if (min > 59) return null;
  const minutes = h * 60 + min;
  if (minutes > EXIF_MAX_OFFSET_MINUTES) return null;
  // `0 - minutes`, not `-minutes`: `-00:00` is zero, not negative zero.
  return m[1] === '-' ? 0 - minutes : minutes;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** When the Exif IFD says the photo was taken, with the GPS stamps' UTC as a second source. */
function takenAtOf(
  t: Tiff,
  exif: Map<number, Entry>,
  gps: Map<number, Entry> | null,
): TakenAt | null {
  let fields = dateTime(text(t, exif.get(DATE_ORIGINAL), 19));
  let source: TakenAt['source'] = 'original';
  let offsetTag = OFFSET_ORIGINAL;
  if (fields === null) {
    fields = dateTime(text(t, exif.get(DATE_DIGITIZED), 19));
    source = 'digitized';
    offsetTag = OFFSET_DIGITIZED;
  }
  if (fields === null) return null;
  const [y, mo, d, h, mi, s] = fields as [number, number, number, number, number, number];
  const out: TakenAt = {
    local: `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`,
    source,
  };
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = offsetOf(text(t, exif.get(offsetTag), 6));
  if (offset !== null) {
    out.offsetMinutes = offset;
    out.utcMs = asUtc - offset * 60_000;
    out.utcSource = 'offset';
  } else if (gps !== null) {
    const utc = gpsUtc(t, gps);
    if (utc !== null && zoneLike(asUtc - utc)) {
      out.utcMs = utc;
      out.utcSource = 'gps';
    }
  }
  return out;
}

/** Whether `ms` (a local time less a UTC one) is an offset a zone could have, give or take a clock's drift. */
function zoneLike(ms: number): boolean {
  if (Math.abs(ms) > EXIF_MAX_OFFSET_MINUTES * 60_000) return false;
  const off = Math.abs(ms) % EXIF_OFFSET_STEP_MS;
  return Math.min(off, EXIF_OFFSET_STEP_MS - off) <= GPS_SLACK_MS;
}

/** The GPS date and time stamps as one UTC instant: a real date, and hours, minutes and seconds in range. */
function gpsUtc(t: Tiff, gps: Map<number, Entry>): number | null {
  const date = calendarDate(text(t, gps.get(GPS_DATE), 10) ?? '');
  const time = rationals(t, gps.get(GPS_TIME), 3);
  if (date === null || time === null) return null;
  const [h, mi, s] = time as [number, number, number];
  if (!Number.isInteger(h) || !Number.isInteger(mi) || h > 23 || mi > 59 || !(s < 60)) return null;
  return Date.UTC(date[0], date[1] - 1, date[2], h, mi, 0) + Math.round(s * 1000);
}

/**
 * Degrees, minutes and seconds as decimal degrees: each finite and in range (degrees 0 to `max`,
 * minutes and seconds under 60); decimal minutes only with zero seconds, decimal degrees only with
 * zero minutes and seconds, as cameras write them; else `null`.
 */
function degreesOf(t: Tiff, e: Entry | undefined, max: number): number | null {
  const v = rationals(t, e, 3);
  if (v === null) return null;
  const [d, m, s] = v as [number, number, number];
  if (!(d >= 0 && d <= max && m >= 0 && m < 60 && s >= 0 && s < 60)) return null;
  if (!Number.isInteger(d) && (m !== 0 || s !== 0)) return null;
  if (!Number.isInteger(m) && s !== 0) return null;
  return d + m / 60 + s / 3600;
}

const round7 = (v: number) => Math.round(v * 1e7) / 1e7;

/** Where the GPS IFD says the photo was taken. */
function gpsOf(t: Tiff, gps: Map<number, Entry>): GpsPosition | null {
  const latRef = text(t, gps.get(GPS_LAT_REF), 1);
  const lonRef = text(t, gps.get(GPS_LON_REF), 1);
  const lat = degreesOf(t, gps.get(GPS_LAT), 90);
  const lon = degreesOf(t, gps.get(GPS_LON), 180);
  if (lat === null || lon === null) return null;
  if ((latRef !== 'N' && latRef !== 'S') || (lonRef !== 'E' && lonRef !== 'W')) return null;
  const out: GpsPosition = {
    lat: round7(latRef === 'S' ? -lat : lat),
    lon: round7(lonRef === 'W' ? -lon : lon),
  };
  if (Math.abs(out.lat) > 90 || Math.abs(out.lon) > 180) return null;
  if (out.lat === 0 && out.lon === 0) return null;
  // Normalize a negative zero, which only a zero degree south or west makes.
  out.lat += 0;
  out.lon += 0;
  const alt = rationals(t, gps.get(GPS_ALT), 1);
  // An absent reference is EXIF's default, above sea level (ImageIO writes none for a positive
  // altitude); one of another type, count or value yields no altitude.
  const ref = gps.get(GPS_ALT_REF);
  const below =
    ref === undefined ? 0 : ref.type !== BYTE || ref.count !== 1 ? null : (t.b[ref.at] as number);
  if (alt !== null && (below === 0 || below === 1)) {
    const meters = below === 1 ? -(alt[0] as number) : (alt[0] as number);
    if (meters >= LOWEST_ALTITUDE && meters <= HIGHEST_ALTITUDE) out.altitudeMeters = meters + 0;
  }
  return out;
}

/**
 * **The facts a TIFF block (an EXIF block past its `Exif\0\0`) claims.** Reads IFD0's two pointers,
 * then the Exif and GPS IFDs, each at most once and only inside the block; spends what it reads from
 * the call's work account (`bytes.ts`) and holds no typed array. A block it can't read, in part or at
 * all, yields the facts it could read well formed, or none. The caller wraps it: nothing it throws
 * may change a cleaning (`index.ts`).
 */
export function readExifFacts(tiff: Uint8Array): ImageFacts {
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!(le || be) || tiff.length < 8) return {};
  const t = new Tiff(tiff, le);
  if (t.u16(2) !== 42) return {};
  const visited: number[] = [];
  const ifd0 = readIfd(t, t.u32(4), IFD0_TAGS, visited);
  if (ifd0 === null) return {};
  const exifAt = pointer(t, ifd0.get(EXIF_IFD));
  const gpsAt = pointer(t, ifd0.get(GPS_IFD));
  const exif = exifAt === null ? null : readIfd(t, exifAt, EXIF_TAGS, visited);
  const gps = gpsAt === null ? null : readIfd(t, gpsAt, GPS_TAGS, visited);
  const facts: ImageFacts = {};
  const takenAt = exif === null ? null : takenAtOf(t, exif, gps);
  if (takenAt !== null) facts.takenAt = takenAt;
  const position = gps === null ? null : gpsOf(t, gps);
  if (position !== null) facts.gps = position;
  return facts;
}
