/**
 * **ImageMagick's raw profiles in a PNG's text** (B06-6). ImageMagick carries a profile PNG has no
 * chunk for as hex in a text chunk keyed `Raw profile type <name>`, and ImageIO reads two of them:
 * `exif`, whose orientation it turns the picture by ahead of an `eXIf` chunk's, and `xmp`, whose
 * orientation it turns by where EXIF gives none (probed; it reads neither `APP1`, `iptc`, `icc`,
 * `icm` nor `8bim` for color or orientation). Real files carry both, so they are read — but only
 * in exactly the form ImageMagick writes, which ImageIO reads too:
 *
 *     \n<name>\n<length, right-aligned in 8 columns>
 *     \n<72 lowercase hex digits: 36 bytes>   (one line per 36 bytes, the last shorter)
 *     \n
 *
 * in a `tEXt`, or deflated in a `zTXt`, under exactly that keyword. ImageIO reads some other forms
 * (another chunk, a keyword it only begins, a length that doesn't match), and every one is refused
 * here, never guessed at; a keyword that is one of ImageMagick's in another case or with white space
 * around it is refused before it gets here, whether ImageIO reads it or not (`png.ts`). The hex is
 * decoded as it streams, so a profile is never held as text.
 */

import { alloc, tooLarge, unsupported } from './bytes';

/** The two keywords ImageIO reads a raw profile under (it matches each as a prefix: probed). */
export const RAW_PROFILE_EXIF = 'Raw profile type exif';
export const RAW_PROFILE_XMP = 'Raw profile type xmp';

/**
 * **The most bytes a raw EXIF profile may hold: 1 MiB.** It is held to read its orientation; an
 * EXIF block from a JPEG holds at most 64 KiB, and the real ones hold 32 and 214 bytes.
 */
export const MAX_RAW_EXIF = 1 << 20;

/** How many decoded bytes are handed on at once. */
const STAGE = 1024;
/** Bytes a line of hex holds. */
const LINE = 36;

/** Where in the form the text has reached. */
const NAME = 0;
const LENGTH = 1;
const DATA = 2;
const END = 3;
const DONE = 4;

/**
 * One raw profile's text, fed as it comes: `out` is handed its bytes in order, and {@link
 * RawProfile.end} refuses a text that stopped short. Refuses anything but the exact form, and a
 * length past `max`.
 */
export class RawProfile {
  private readonly name: Uint8Array;
  private readonly out: (bytes: Uint8Array) => void;
  private readonly max: number;
  private phase = NAME;
  /** Bytes of the name line read, or columns of the length read. */
  private at = 0;
  private length = 0;
  private digits = 0;
  /** Bytes decoded so far, and a byte's first digit while its second is awaited. */
  private decoded = 0;
  private high = -1;
  private newline = false;
  private readonly stage = alloc(STAGE);
  private staged = 0;

  constructor(name: string, out: (bytes: Uint8Array) => void, max: number) {
    const n = alloc(name.length + 2);
    n[0] = 0x0a;
    for (let i = 0; i < name.length; i++) n[i + 1] = name.charCodeAt(i);
    n[name.length + 1] = 0x0a;
    this.name = n;
    this.out = out;
    this.max = max;
  }

  feed(b: Uint8Array): void {
    for (let i = 0; i < b.length; i++) this.byte(b[i] as number);
  }

  /** The text is over: it must have ended where the form ends. */
  end(): void {
    if (this.phase !== DONE) other();
  }

  private byte(c: number): void {
    switch (this.phase) {
      case NAME:
        if (c !== this.name[this.at]) other();
        if (++this.at === this.name.length) {
          this.phase = LENGTH;
          this.at = 0;
        }
        return;
      case LENGTH:
        // `%8lu`: spaces, then digits with no leading zero, eight columns in all.
        if (c === 0x20 && this.digits === 0) {
          // Padding.
        } else if (c >= 0x30 && c <= 0x39 && !(c === 0x30 && this.digits === 0)) {
          this.length = this.length * 10 + (c - 0x30);
          this.digits++;
        } else other();
        if (++this.at === 8) {
          if (this.digits === 0) other();
          if (this.length > this.max) tooLarge('a raw profile past its cap');
          this.phase = DATA;
          this.newline = false;
        }
        return;
      case DATA:
        if (this.decoded % LINE === 0 && this.high < 0 && !this.newline) {
          if (c !== 0x0a) other();
          this.newline = true;
          return;
        }
        this.digit(c);
        return;
      case END:
        if (c !== 0x0a) other();
        this.phase = DONE;
        return;
      default:
        other();
    }
  }

  private digit(c: number): void {
    let v: number;
    if (c >= 0x30 && c <= 0x39) v = c - 0x30;
    else if (c >= 0x61 && c <= 0x66) v = c - 0x61 + 10;
    else other();
    if (this.high < 0) {
      this.high = v;
      return;
    }
    this.stage[this.staged++] = (this.high << 4) | v;
    this.high = -1;
    this.decoded++;
    this.newline = false;
    if (this.staged === STAGE) this.flush();
    if (this.decoded === this.length) {
      this.flush();
      this.phase = END;
    }
  }

  private flush(): void {
    if (this.staged > 0) this.out(this.stage.subarray(0, this.staged));
    this.staged = 0;
  }
}

function other(): never {
  return unsupported('a raw profile of another form');
}
