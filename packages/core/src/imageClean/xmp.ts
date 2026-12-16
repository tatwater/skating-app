/**
 * **An XMP packet's orientation and resolution, which ImageIO shows a picture by where EXIF gives none** (B06-6).
 * The cleaner drops every XMP packet, and carries forward only the EXIF orientation. But where a
 * JPEG's, PNG's or WebP's EXIF gives no orientation ImageIO honors (no EXIF, no Orientation entry,
 * or one ImageIO ignores: probed), ImageIO turns the picture by the XMP's `tiff:Orientation`
 * instead, so dropping the packet would turn the picture back. The cleaner doesn't parse XML to
 * learn which way the packet turns it; it proves the packet can't turn it, or the file is refused:
 *
 * - **A packet that doesn't name `Orientation`** can't turn the picture, and is dropped as before.
 *   The name is searched for in UTF-8 and in UTF-16 and UTF-32 of either byte order, so a wide
 *   packet that names it is refused, never decoded. ImageIO reads UTF-16: a JPEG's packet in
 *   little-endian order without a byte-order mark (with a declaration or not), a WebP's in every
 *   form, a PNG's in none; and UTF-32 in no format (probed, with and without a mark and a
 *   declaration, in the pre-PR review: an earlier probe had found none read).
 * - **A packet that does** is kept only when every occurrence of the name is exactly
 *   `tiff:Orientation="1"` or `<tiff:Orientation>1</tiff:Orientation>` (upright, which the cleaned
 *   file shows). Every other spelling ImageIO reads — an aliased prefix, `&#54;`, white space,
 *   `+6`, `06`, CDATA — is refused, and so are spellings it ignores (`rdf:Seq`, `exif:Orientation`).
 * - **A packet holding a markup declaration** (`<!DOCTYPE`, `<!ENTITY`: anything `<!` opens but a
 *   comment or CDATA) is refused: ImageIO expands an internal entity, so a packet could spell the
 *   name with a character reference inside one and never hold it (probed: it turned). The `<!` is
 *   found wide too, as the names are: ImageIO expands an entity in a UTF-16 packet it reads (probed:
 *   a JPEG's and a WebP's turned and halved, which the cleaner kept until the pre-PR review).
 *
 * **Its resolution** too: ImageIO shows a JPEG, PNG or WebP at the pixel shape of its XMP's
 * `tiff:XResolution` and `tiff:YResolution` where EXIF gives none, over a JFIF density or `pHYs`
 * (probed: 72 by 144 halved the height; an aliased prefix, a decimal, white space and a UTF-16
 * packet read alike), and the cleaned file keeps none of them. The scan proves the packets'
 * resolutions all square pairs, read only in the exact forms honest writers use, under any prefix
 * (`tiff:XResolution="300/1"`, `<exif:XResolution>72</exif:XResolution>`: GIMP writes the second,
 * and a prefix can be bound to any namespace, so a square pair is kept whoever's it is), or the
 * format refuses the file ({@link XmpScan.shape}). Either name wide, in UTF-16 or UTF-32, is
 * found as a wide `Orientation` is, never decoded, and leaves the resolution unproven: refused as
 * one (ImageIO reads a UTF-16 packet's resolution).
 *
 * The scan reads each byte once through a 128-byte ring, so a packet inflated from a PNG chunk is
 * read as it streams, never held; a JPEG's ExtendedXMP pieces are views into the file, read once
 * joined. Which packets a format reads, and where, is each format's (`jpeg.ts`, `png.ts`,
 * `webp.ts`).
 */

import { alloc, latin1, u32be } from './bytes';

/**
 * A packet's bytes are tracked this far back: the longest form the scan matches is 114 bytes (a
 * resolution element's two tags, each with a prefix of at most {@link MAX_PREFIX}, around a value
 * of at most {@link MAX_VALUE}).
 */
const RING = 128;

/** `Orientation` in UTF-8, the two upright forms, and the name in UTF-16 and UTF-32 (any order). */
const NAME = latin1('Orientation');
const ATTRIBUTE = latin1('tiff:Orientation="1"');
const ELEMENT = latin1('<tiff:Orientation>1</tiff:Orientation>');
const wide = (name: string, width: number) => latin1([...name].join('\0'.repeat(width - 1)));
const WIDE = [wide('Orientation', 2), wide('Orientation', 4)];

/**
 * `XResolution` and `YResolution`, each wide (UTF-16 and UTF-32, any order: a packet that names
 * one is refused, never decoded), and the two forms whose value the scan reads.
 */
const RESOLUTIONS = (['X', 'Y'] as const).map((axis) => ({
  axis,
  name: latin1(`${axis}Resolution`),
  wide: [wide(`${axis}Resolution`, 2), wide(`${axis}Resolution`, 4)],
  attribute: latin1(`${axis}Resolution="`),
  tail: latin1(`${axis}Resolution>`),
}));
/** A value read: digits, then `/` and digits; each run at most ten. */
const VALUE = /^(\d{1,10})(?:\/(\d{1,10}))?$/;
/** The longest value read: ten digits, `/`, ten digits. */
const MAX_VALUE = 21;
/** The longest element prefix read (`tiff`, `exif`, any other a writer binds). */
const MAX_PREFIX = 32;

/** A byte of an XML name's prefix as the scan reads one: ASCII letters, digits, `.`, `-`, `_`. */
const prefixByte = (c: number) =>
  (c >= 0x30 && c <= 0x39) ||
  ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x7a) ||
  c === 0x2e ||
  c === 0x2d ||
  c === 0x5f;

/**
 * **One file's XMP, scanned**: every packet ImageIO would read is fed through it, whole
 * ({@link XmpScan.packet}) or in pieces ({@link XmpScan.begin} then {@link XmpScan.feed}).
 * {@link XmpScan.unsure} answers whether any of them could turn the picture, and
 * {@link XmpScan.shape} what pixel shape they could give it.
 */
export class XmpScan {
  private readonly ring = alloc(RING);
  /** Bytes of the current packet seen. */
  private at = 0;
  /** Where the current packet's latest `!` stands, or far before it. */
  private bang = -RING;
  /** `Orientation` in UTF-8, every packet's. */
  private names = 0;
  /** Of those, the ones inside an upright form. */
  private upright = 0;
  /** A wide `Orientation`, a markup declaration, or a packet that couldn't be read. */
  private flagged = false;
  /** A wide `XResolution` or `YResolution`: no orientation, but no resolution the scan can read. */
  private wideResolution = false;
  /** `XResolution` or `YResolution` in UTF-8 after no letter, every packet's. */
  private resolutionNames = 0;
  /** Of those, the ones inside a form whose value was read. */
  private resolutionRead = 0;
  /** The current packet's `XResolution` and `YResolution` values read, apart. */
  private axes: [number, number] = [0, 0];
  /** A packet that holds more values of one axis than of the other. */
  private oneSided = false;
  /** The first value read, as numerator and denominator, and whether any other differs from it or is zero. */
  private resolution: [bigint, bigint] | null = null;
  private resolutionsDiffer = false;

  /** A packet starts: nothing before it is matched with it. */
  begin(): void {
    this.endPacket();
    this.at = 0;
    this.bang = -RING;
  }

  /** The next bytes of the packet. */
  feed(b: Uint8Array): void {
    const ring = this.ring;
    for (let i = 0; i < b.length; i++) {
      const c = b[i] as number;
      ring[this.at & (RING - 1)] = c;
      this.at++;
      // `<!` and anything but `-` (a comment) or `[` (CDATA): a markup declaration, in UTF-8 or in
      // UTF-16 or UTF-32 of either order, as the wide names are found. Only NULs stand between a
      // wide `!` and the byte after, so the latest `!` is the one to test.
      const width = this.at - 1 - this.bang;
      if ((width === 1 || width === 2 || width === 4) && c !== 0x2d && c !== 0x5b) {
        if (this.declarationBefore(width)) this.flagged = true;
      }
      if (c === 0x21) this.bang = this.at - 1;
      if (c === 0x6e) {
        if (this.endsWith(NAME)) this.names++;
        for (const w of WIDE) if (this.endsWith(w)) this.flagged = true;
        for (const r of RESOLUTIONS) {
          if (this.endsWith(r.name) && !this.letterAt(this.at - r.name.length - 1)) {
            this.resolutionNames++;
          }
          for (const w of r.wide) if (this.endsWith(w)) this.wideResolution = true;
        }
      } else if (c === 0x22) {
        if (this.endsWith(ATTRIBUTE)) this.upright++;
        for (const r of RESOLUTIONS) this.readAttribute(r);
      } else if (c === 0x3e) {
        if (this.endsWith(ELEMENT)) this.upright += 2;
        for (const r of RESOLUTIONS) this.readElement(r);
      }
    }
  }

  /** A whole packet. */
  packet(b: Uint8Array): void {
    this.begin();
    this.feed(b);
  }

  /** A packet ImageIO may read that the cleaner can't: as unsure as one that turns. */
  fail(): void {
    this.flagged = true;
  }

  /**
   * Whether the packets fed could turn the picture: a name outside an upright form, a wide
   * `Orientation`, a markup declaration, or a packet that failed. Each upright form holds its names and no other
   * form's (an attribute's is followed by `=`, an element's by `>`; an element's first by `<tiff:`,
   * its second by `</tiff:`), so the names are all upright exactly when the counts agree.
   */
  unsure(): boolean {
    return this.flagged || this.names !== this.upright;
  }

  /**
   * The pixel shape the packets' resolutions could give, for a format that keeps none of them:
   * `none` when no packet names `XResolution` or `YResolution`; `square` when every name is inside
   * an attribute (`P:XResolution="V"`) or element (`<P:XResolution>V</P:XResolution>`) of any
   * prefix whose value was read, none of them zero, all equal (`72/1` and `144/2` alike, X's and
   * Y's, across every packet), and each packet holds as many X values as Y; `other` when two differ or
   * one is zero; `unsure` for anything else — a name in any other form, a value of another
   * spelling, a packet naming one axis alone, a wide name, a markup declaration or a packet that
   * failed. ImageIO shows a picture by its XMP's resolutions (probed: attribute and element forms,
   * an aliased prefix, a decimal, white space, UTF-16; by the last packet's of two), so only
   * `none` and `square` can be shown alike without them. The prefix is never read for its
   * namespace: any prefix can be bound to TIFF's, and a square resolution is shown alike whoever's
   * it is. One axis alone ImageIO ignores (probed); it is unsure all the same, as a near miss of the
   * exact form read, a pair, and no real file holds one.
   */
  shape(): 'none' | 'square' | 'other' | 'unsure' {
    this.endPacket();
    if (
      this.flagged ||
      this.wideResolution ||
      this.oneSided ||
      this.resolutionNames !== this.resolutionRead
    ) {
      return 'unsure';
    }
    if (this.resolutionsDiffer) return 'other';
    return this.resolution === null ? 'none' : 'square';
  }

  /** The current packet's axes are tallied. */
  private endPacket(): void {
    if (this.axes[0] !== this.axes[1]) this.oneSided = true;
    this.axes = [0, 0];
  }

  /** At a `"`: the value an attribute `XResolution="V"` ends here, its name after no letter. */
  private readAttribute(r: (typeof RESOLUTIONS)[number]): void {
    const start = this.valueStart(this.at - 1, 0x22);
    if (start < 0 || !this.endsAt(r.attribute, start + 1)) return;
    if (this.letterAt(start + 1 - r.attribute.length - 1)) return;
    this.readValue(start + 1, this.at - 1, 1, r.axis);
  }

  /**
   * At a `>`: the value an element `<P:XResolution>V</P:XResolution>` ends here, the prefix `P`
   * the same in both tags (or none in both).
   */
  private readElement(r: (typeof RESOLUTIONS)[number]): void {
    if (!this.endsWith(r.tail)) return;
    let prefixEnd = this.at - r.tail.length;
    let prefixStart = prefixEnd;
    if (this.byteAt(prefixEnd - 1) === 0x3a) {
      prefixEnd--;
      prefixStart = prefixEnd;
      while (prefixEnd - prefixStart < MAX_PREFIX && prefixByte(this.byteAt(prefixStart - 1))) {
        prefixStart--;
      }
      if (prefixStart === prefixEnd) return;
    }
    if (this.byteAt(prefixStart - 1) !== 0x2f || this.byteAt(prefixStart - 2) !== 0x3c) return;
    const end = prefixStart - 2;
    const start = this.valueStart(end, 0x3e);
    if (start < 0) return;
    // The opening tag, `<`, the same prefix and colon, the name and `>`, ends where the value starts.
    const open: number[] = [0x3c];
    for (let k = prefixStart; k < this.at - r.tail.length; k++) open.push(this.byteAt(k));
    for (const c of r.tail) open.push(c);
    if (!this.endsAt(Uint8Array.from(open), start + 1)) return;
    this.readValue(start + 1, end, 2, r.axis);
  }

  /**
   * Where the value that ends at `end` opens: the `delimiter` at most {@link MAX_VALUE} bytes
   * before it, or -1.
   */
  private valueStart(end: number, delimiter: number): number {
    for (let k = end - 1; k >= 0 && end - k <= MAX_VALUE + 1; k--) {
      if (this.byteAt(k) === delimiter) return k;
    }
    return -1;
  }

  /** Reads the value from `start` to `end`: `count` names, of `axis`. */
  private readValue(start: number, end: number, count: number, axis: 'X' | 'Y'): void {
    let text = '';
    for (let k = start; k < end; k++) text += String.fromCharCode(this.byteAt(k));
    const m = VALUE.exec(text);
    if (m === null) return;
    this.resolutionRead += count;
    this.axes[axis === 'X' ? 0 : 1]++;
    const num = BigInt(m[1] as string);
    const den = BigInt(m[2] ?? '1');
    if (num === 0n || den === 0n) {
      this.resolutionsDiffer = true;
      return;
    }
    if (this.resolution === null) this.resolution = [num, den];
    else if (num * this.resolution[1] !== this.resolution[0] * den) this.resolutionsDiffer = true;
  }

  /**
   * Whether `<!` stands just before the latest byte in characters `width` bytes wide: each with
   * `width - 1` NULs between it and the next, the latest byte the low one of the character after
   * (its first in little-endian order, its last in big, so one test serves both orders).
   */
  private declarationBefore(width: number): boolean {
    const bang = this.at - 1 - width;
    if (this.byteAt(bang) !== 0x21 || this.byteAt(bang - width) !== 0x3c) return false;
    for (let k = 1; k < width; k++) {
      if (this.byteAt(bang + k) !== 0 || this.byteAt(bang - width + k) !== 0) return false;
    }
    return true;
  }

  /** The byte numbered `k`, or -1 before the packet. */
  private byteAt(k: number): number {
    return k < 0 ? -1 : (this.ring[k & (RING - 1)] as number);
  }

  private letterAt(k: number): boolean {
    const c = this.byteAt(k) | 0x20;
    return c >= 0x61 && c <= 0x7a;
  }

  private endsWith(needle: Uint8Array): boolean {
    return this.endsAt(needle, this.at);
  }

  /** Whether `needle` stands in the ring right before the byte numbered `end`. */
  private endsAt(needle: Uint8Array, end: number): boolean {
    const n = needle.length;
    if (end < n) return false;
    const from = end - n;
    for (let k = 0; k < n; k++) {
      if (this.ring[(from + k) & (RING - 1)] !== needle[k]) return false;
    }
    return true;
  }
}

/** A JPEG's ExtendedXMP segment: its signature, then a 32-byte GUID, the total, the offset. */
export const EXTENDED_XMP_SIG = 'http://ns.adobe.com/xmp/extension/\0';
const GUID = 32;

/**
 * The most ExtendedXMP segments read: 64 MB of XMP, far past the few an honest writer needs (a
 * phone's depth map among them).
 */
export const MAX_EXTENDED_XMP_SEGMENTS = 1024;

/**
 * **A JPEG's ExtendedXMP segments, joined by their offsets**: ImageIO joins them by their offsets
 * into one packet and reads its orientation, whatever GUID they carry and in whatever order they
 * come (probed: a name split across two segments, in either order, turned the picture; ExifTool's
 * sample writes its second piece first). The cleaner joins them the same way, but only when they
 * add up — one GUID and one total, the pieces sorted by offset each starting where the one before
 * ends, the first at 0 and the last ending at the total — and the joined bytes are the packet
 * ImageIO reads; any other layout (a gap, an overlap, another GUID or total, more than
 * {@link MAX_EXTENDED_XMP_SEGMENTS} pieces) fails the scan. The pieces are views into the file,
 * never copied.
 */
export class ExtendedXmp {
  private readonly scan: XmpScan;
  private guid: Uint8Array | null = null;
  private total = 0;
  private readonly pieces: { offset: number; data: Uint8Array }[] = [];
  private failed = false;

  constructor(scan: XmpScan) {
    this.scan = scan;
  }

  /** One segment's payload, after the signature. */
  push(p: Uint8Array): void {
    if (!this.failed && !this.read(p)) this.fail();
  }

  /** Whether the segment can be a piece of the packet; held when it can. */
  private read(p: Uint8Array): boolean {
    if (p.length < GUID + 8 || this.pieces.length === MAX_EXTENDED_XMP_SEGMENTS) return false;
    const total = u32be(p, GUID);
    if (this.guid === null) {
      this.guid = p.subarray(0, GUID);
      this.total = total;
    } else {
      for (let k = 0; k < GUID; k++) if (p[k] !== this.guid[k]) return false;
      if (total !== this.total) return false;
    }
    this.pieces.push({ offset: u32be(p, GUID + 4), data: p.subarray(GUID + 8) });
    return true;
  }

  /** The segments are all read: the pieces are joined by offset, or the scan fails. */
  end(): void {
    if (this.failed || this.guid === null) return;
    // An empty piece sorts before one at its offset that holds data, where it continues the packet.
    const pieces = [...this.pieces].sort(
      (a, b) => a.offset - b.offset || a.data.length - b.data.length,
    );
    let next = 0;
    for (const { offset, data } of pieces) {
      if (offset !== next || offset + data.length > this.total) {
        this.fail();
        return;
      }
      next += data.length;
    }
    if (next !== this.total) {
      this.fail();
      return;
    }
    this.scan.begin();
    for (const { data } of pieces) this.scan.feed(data);
  }

  private fail(): void {
    this.failed = true;
    this.scan.fail();
  }
}
