/**
 * **A color profile, rebuilt from its numbers** (B06-6). An ICC profile is not personal data, and
 * dropping it shifts a wide-gamut photo's colors (an iPhone's are Display P3), so the cleaner keeps
 * the color — but a profile is also a free-form container: description and copyright text, a device
 * maker and model, a creation date, private tags of any size. So the profile is never copied. It is
 * **rebuilt**: from a matrix/TRC profile of a kind ImageIO draws by, the cleaner reads only the
 * numbers that draw color — the white point, the three primaries, the tone curves, a chromatic
 * adaptation matrix and a `cicp` tag's four code points — and writes a new profile around them with
 * a fixed header (no maker, model, creator, date or id; the header flags kept, since ImageIO draws
 * by them) and fixed description and copyright words; every other tag is passed over, however many.
 *
 * **Which profiles, as ImageIO reads them** (probed field by field, `testing/README.md`). The kinds
 * rebuilt are those ImageIO draws by: an RGB display's or scanner's profile on XYZ, and a gray
 * display's, scanner's or printer's on XYZ or Lab, of version 2 or 4. A matrix profile of any
 * other kind (an RGB printer's, an RGB one on Lab, a link, abstract, named or color-space class, a
 * CMYK or Lab color space, no `acsp`, a size field past its length, another version) is ignored by
 * ImageIO and dropped here, the image shown in sRGB as ImageIO shows the original. A profile
 * holding any lookup-table tag is dropped too, whatever its class, **a hybrid that also holds a
 * matrix included**: ImageIO draws such a profile by its table, an RGB printer's and a link's among
 * them (45 and 255/255 from none), which the rebuild doesn't write, so the cleaned file shows in
 * sRGB where the original shows by the table: 1/255 apart on the reviews' hybrids whose tables
 * match their matrices, 102 on one whose table crushes tones (`iccfmt/hyb-a2b0-b2a0`). **A `cicp`
 * tag** is carried, its four bytes as they are, beside a matrix: ImageIO draws an RGB matrix
 * profile that has one by the cicp's numbers alone, over its curves, whatever its white point,
 * version or class (probed: 480 cells, maxdiff 0). Beside a lookup table or with no matrix, ImageIO
 * draws by the cicp only for a PQ or HLG transfer (16, 18), and for the others by the table or not
 * at all (107/255 on a crushing one). So such a profile is rebuilt as its white point and cicp
 * alone exactly in the cells ImageIO draws by the cicp, measured: PQ or HLG over BT.709, BT.601
 * 625-line, BT.2020, DCI-P3 or Display P3 primaries (1, 5, 9, 11, 12) — Apple's v4 lookup-table
 * profile for PQ, on libheif's HDR10 files, among them, each cell maxdiff 0 rebuilt — and dropped
 * otherwise like any lookup-table profile (an SDR transfer, or PQ or HLG over primaries ImageIO
 * doesn't draw by, where dropping shows what it shows). A gray one is not: ImageIO draws
 * gray by the cicp and the curve together, so a gray lookup-table profile is dropped with or
 * without one. Refused, because ImageIO draws by the profile and no choice of the cleaner's shows
 * it the same: two of a tag the rebuild reads, a missing or unreadable white point, a `cicp` tag of
 * any form but ICC.1:2022's, a curve past 4,096 points, and a drawn kind past 1 MiB. Dropping can
 * differ from the original in more than hue: ImageIO honors a lookup-table profile, so one built to
 * crush tones hides picture in the sender's viewer that the cleaned file shows (`index.ts` lists it
 * among the places picture is kept unseen).
 *
 * **What the verifier proves, and what it doesn't.** `isRebuiltIcc(p)` holds exactly when rebuilding
 * `p` gives `p` back. Every byte the rebuild writes is a constant or one of the numbers above, decoded
 * and re-encoded, so a profile the rebuild maps to itself holds no text, date, maker, model or tag
 * but those numbers. The numbers themselves are carried exactly, though, and the sender chooses
 * them: a white point and primaries (12 bytes each), a cicp's code points (4), an adaptation matrix
 * (36), parametric curves (up to 28 bytes each) or tabled ones of up to 4,096 points — about 24 KiB
 * of 16-bit values in all, which no rule makes rise. So a rebuilt profile can hold that much of
 * anything, as the pixels can; what it can't hold is anything a reader shows as metadata. And the
 * check is the rebuild run again: a rebuild that let something through would pass its own check
 * (`index.ts` lists what is shared).
 */

import {
  alloc,
  be16,
  be32,
  bytesOf,
  concat,
  copyOf,
  fourcc,
  latin1,
  malformed,
  spend,
  startsWith,
  TooLarge,
  tooLarge,
  Unsupported,
  u16be,
  u32be,
  unsupported,
} from './bytes';

/** The largest profile read; a matrix/TRC profile with three 4,096-point curves is about 25 KiB. */
export const MAX_ICC_INPUT = 1 << 20;
/**
 * The largest profile the rebuild can write: three distinct 4,096-point curves and the fixed parts
 * come to about 25 KiB (a test builds that worst case). It bounds how much a cleaned image may grow.
 */
export const MAX_ICC_OUTPUT = 28 * 1024;
const HEADER = 128;
/**
 * The tags the rebuild reads; a profile's every other tag (a description, a private tag, a lookup
 * table it doesn't use) is passed over, never a reason to give up. The table is bounded by the
 * profile itself, each entry 12 bytes inside its {@link MAX_ICC_INPUT}: so at most 87,370 entries,
 * each checked to lie in the profile and none held but these.
 */
const READ_TAGS = new Set([
  'wtpt',
  'rXYZ',
  'gXYZ',
  'bXYZ',
  'rTRC',
  'gTRC',
  'bTRC',
  'kTRC',
  'chad',
  'cicp',
]);
/**
 * A lookup-table tag (`A2B0`–`A2B3`, `B2A0`–`B2A3`, `D2B0`–`D2B3`, `B2D0`–`B2D3`): ImageIO draws a
 * profile holding one by the table, not by the matrix beside it, so such a profile is a
 * lookup-table profile, dropped, however good its matrix.
 */
const LOOKUP_TABLE = /^(A2B|B2A|D2B|B2D)[0-3]$/;
/**
 * The kinds of matrix/TRC profile ImageIO draws by, each a color space with its device classes and
 * connection spaces; it ignores one of any other. A gray printer's profile and a gray one on Lab are
 * drawn, an RGB one of either is not (probed: maxdiff 0 against no profile).
 */
const DRAWN = new Map([
  ['RGB ', { classes: new Set(['mntr', 'scnr']), pcs: new Set(['XYZ ']) }],
  ['GRAY', { classes: new Set(['mntr', 'scnr', 'prtr']), pcs: new Set(['XYZ ', 'Lab ']) }],
]);
/**
 * The cicp code points for which an RGB profile that has a lookup table or no matrix is rebuilt as
 * its white point and cicp alone (both grids in `testing/README.md`): the cells ImageIO draws by
 * the cicp, measured — PQ (16) and HLG (18) transfers over primaries 1, 5, 9, 11 and 12, each
 * maxdiff 0 rebuilt. For an SDR transfer ImageIO draws such a profile by its table, so the cicp
 * can't stand for it; for PQ or HLG over other primaries (2, 3, 4, 6, 22) dropping it shows what
 * ImageIO shows (maxdiff 0).
 */
const CICP_ALONE_PRIMARIES = new Set([1, 5, 9, 11, 12]);
const CICP_ALONE_TRANSFERS = new Set([16, 18]);

/** The most points a tabled curve may have; ImageIO draws by a longer one, so that is refused. */
const MAX_CURVE_POINTS = 4096;
/** The description and copyright every rebuilt profile carries, and nothing else in words. */
export const ICC_DESCRIPTION = 'Color profile';
export const ICC_COPYRIGHT = 'No copyright';
/** The profile connection space's illuminant, D50, as every display profile states it. */
const D50 = [0x0000f6d6, 0x00010000, 0x0000d32d];
/** How many parameters each parametric curve type carries (ICC.1:2010, 10.18). */
const PARA_COUNTS = [1, 3, 4, 5, 7] as const;

type Tag = { sig: string; offset: number; size: number };

/** One numeric tag element as the rebuild writes it, or `null` when it is not of an allowed type. */
function xyzOf(p: Uint8Array, tag: Tag): Uint8Array | null {
  if (tag.size < 20 || !startsWith(p, tag.offset, 'XYZ ')) return null;
  return concat([latin1('XYZ '), be32(0), p.subarray(tag.offset + 8, tag.offset + 20)]);
}

/**
 * A `cicp` tag's element, in exactly ICC.1:2022's form: the type signature `cicp`, 4 reserved bytes
 * and the four code points (color primaries, transfer characteristics, matrix coefficients, video
 * full range flag), 12 bytes. ImageIO draws by those numbers over the profile's curves, so the
 * element is carried with its four bytes as they are; any other form is refused, never guessed at.
 */
function cicpOf(p: Uint8Array, tag: Tag): Uint8Array {
  if (tag.size !== 12 || !startsWith(p, tag.offset, 'cicp'))
    unsupported('a cicp tag of another form');
  return concat([latin1('cicp'), be32(0), p.subarray(tag.offset + 8, tag.offset + 12)]);
}

function sf32Of(p: Uint8Array, tag: Tag): Uint8Array | null {
  if (tag.size < 44 || !startsWith(p, tag.offset, 'sf32')) return null;
  return concat([latin1('sf32'), be32(0), p.subarray(tag.offset + 8, tag.offset + 44)]);
}

function curveOf(p: Uint8Array, tag: Tag): Uint8Array | null {
  if (startsWith(p, tag.offset, 'curv')) {
    if (tag.size < 12) return null;
    const n = u32be(p, tag.offset + 8);
    if (12 + 2 * n > tag.size) return null;
    if (n > MAX_CURVE_POINTS) tooLarge('a curve past 4,096 points');
    // One buffer for the element: its points are 16-bit numbers, copied as they are.
    const out = alloc(12 + 2 * n);
    out.set(latin1('curv'));
    out.set(be32(n), 8);
    out.set(p.subarray(tag.offset + 12, tag.offset + 12 + 2 * n), 12);
    return out;
  }
  if (startsWith(p, tag.offset, 'para')) {
    if (tag.size < 12) return null;
    const fn = u16be(p, tag.offset + 8);
    const count = PARA_COUNTS[fn];
    if (count === undefined || 12 + 4 * count > tag.size) return null;
    return concat([
      latin1('para'),
      be32(0),
      be16(fn),
      be16(0),
      copyOf(p.subarray(tag.offset + 12, tag.offset + 12 + 4 * count)),
    ]);
  }
  return null;
}

/** A text element in the form of the profile's version: `desc`/`text` (v2) or `mluc` (v4). */
function textOf(v4: boolean, kind: 'desc' | 'cprt', text: string): Uint8Array {
  if (v4) {
    const utf16 = alloc(2 * text.length);
    for (let i = 0; i < text.length; i++) utf16[2 * i + 1] = text.charCodeAt(i);
    return concat([
      latin1('mluc'),
      be32(0),
      be32(1),
      be32(12),
      latin1('enUS'),
      be32(text.length * 2),
      be32(28),
      utf16,
    ]);
  }
  if (kind === 'cprt') return concat([latin1('text'), be32(0), latin1(text), bytesOf(0)]);
  // textDescriptionType: the ASCII count and string, an empty Unicode and an empty ScriptCode part.
  return concat([
    latin1('desc'),
    be32(0),
    be32(text.length + 1),
    latin1(text),
    bytesOf(0),
    be32(0),
    be32(0),
    be16(0),
    bytesOf(0),
    alloc(67),
  ]);
}

const pad4 = (b: Uint8Array) => (b.length % 4 === 0 ? b : concat([b, alloc(4 - (b.length % 4))]));

/**
 * The tags the rebuild reads, and whether a lookup table is among the rest; every entry within the
 * profile, or a throw. Two of a tag the rebuild reads are refused (ImageIO drops a profile with two
 * of a curve but draws by the first of two primaries: it doesn't agree with itself); two `cicp`
 * tags are refused the same way. As in
 * ImageIO, a tag past the profile's end makes it no profile, a tag the rebuild reads lying in the
 * header does too, and another tag lying there is passed over like any other.
 */
function tagsOf(p: Uint8Array): { tags: Map<string, Tag>; lookupTable: boolean } {
  const count = u32be(p, HEADER);
  if (HEADER + 4 + 12 * count > p.length) malformed('icc tag count');
  const tags = new Map<string, Tag>();
  let lookupTable = false;
  for (let i = 0; i < count; i++) {
    const at = HEADER + 4 + 12 * i;
    const offset = u32be(p, at + 4);
    const length = u32be(p, at + 8);
    if (offset + length > p.length) malformed('icc tag past the profile');
    const sig = fourcc(p, at);
    if (LOOKUP_TABLE.test(sig)) lookupTable = true;
    if (!READ_TAGS.has(sig)) continue;
    if (offset < HEADER) malformed('icc tag past the profile');
    if (tags.has(sig)) unsupported('a profile tag twice');
    tags.set(sig, { sig, offset, size: length });
  }
  return { tags, lookupTable };
}

/**
 * Whether a profile's header is of a kind {@link rebuildIcc} reads: the `acsp` signature, major
 * version 2 or 4, a size field no larger than the profile (ImageIO ignores the profile otherwise,
 * and reads one whose field is smaller to its true end), and a color space, class and connection
 * space ImageIO draws a matrix/TRC profile of. A `length` of infinity asks of the header alone: a
 * profile at least as long as any size field (`png.ts`'s `largeIcc`, which counts a profile's length
 * only as far as the answer needs).
 */
export function ofDrawnKind(head: Uint8Array, length: number): boolean {
  if (head.length < HEADER || !startsWith(head, 36, 'acsp') || u32be(head, 0) > length)
    return false;
  const major = head[8] as number;
  const kind = DRAWN.get(fourcc(head, 16));
  return (
    (major === 2 || major === 4) &&
    kind !== undefined &&
    kind.classes.has(fourcc(head, 12)) &&
    kind.pcs.has(fourcc(head, 20))
  );
}

/**
 * For a profile of `length` bytes past {@link MAX_ICC_INPUT}, given its first bytes: refused when
 * its header is of a kind the rebuild reads (ImageIO draws by it, so dropping it would show other
 * colors), and otherwise nothing: the profile is dropped, as one of its kind is at any size (a
 * matrix one ImageIO ignores; a lookup-table one it draws by its table, dropped and said in
 * `index.ts`). A printer's lookup-table profile can be larger (a real CMYK one is 2.7 MB).
 */
export function refuseLargeIcc(head: Uint8Array, length: number): void {
  if (ofDrawnKind(head, length)) tooLarge('a color profile past 1 MiB');
}

/**
 * **The profile rebuilt from its color numbers**, or `null` when it is not a matrix/TRC profile
 * ImageIO draws by (a kind {@link DRAWN} names, no lookup table, every tag the kind needs, of a type
 * the rebuild knows) or an RGB one with a `cicp` tag (rebuilt without its matrix when it holds a
 * lookup table or lacks one). Throws `Unsupported` for a profile no choice of the cleaner's can
 * show as ImageIO shows it (two of a tag it reads, a white point it can't read, a cicp of another
 * form), and `TooLarge` for a curve past 4,096 points, a drawn kind past {@link MAX_ICC_INPUT}, or
 * when the call's work or memory budget is spent (the bytes it reads are work: `bytes.ts`);
 * anything else unreadable is `null`.
 */
export function rebuildIcc(p: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (p.length > MAX_ICC_INPUT) {
    refuseLargeIcc(p, p.length);
    return null;
  }
  if (p.length < HEADER + 4) return null;
  spend(p.length);
  try {
    if (!ofDrawnKind(p, p.length)) return null;
    const major = p[8] as number;
    const v4 = major === 4;
    const { tags, lookupTable } = tagsOf(p);
    const space = fourcc(p, 16);
    const cicp = tags.get('cicp');
    // ImageIO draws an RGB profile beside a lookup table by its cicp tag only for an HDR transfer
    // (the ninth review: by the table for SDR ones), so only such a profile, of the primaries the
    // honest files have, is rebuilt as its white point and cicp alone; any other lookup-table
    // profile is dropped, cicp or not. A cicp of another form goes on to be refused (`cicpOf`).
    const formed = cicp !== undefined && cicp.size === 12 && startsWith(p, cicp.offset, 'cicp');
    const byCicp =
      space === 'RGB ' &&
      cicp !== undefined &&
      (!formed ||
        (CICP_ALONE_PRIMARIES.has(p[cicp.offset + 8] as number) &&
          CICP_ALONE_TRANSFERS.has(p[cicp.offset + 9] as number)));
    if (lookupTable && !byCicp) return null;
    const pcs = fourcc(p, 20);
    const intent = u32be(p, 64);
    const flags = u32be(p, 44);
    const get: Get = (sig, read) => {
      const tag = tags.get(sig);
      return tag === undefined ? null : read(p, tag);
    };

    const elements: Element[] = [
      { sigs: ['desc'], data: textOf(v4, 'desc', ICC_DESCRIPTION) },
      { sigs: ['cprt'], data: textOf(v4, 'cprt', ICC_COPYRIGHT) },
    ];
    // ImageIO draws a profile with no white point, or one it can't read (probed): refused.
    const wtpt = get('wtpt', xyzOf);
    if (wtpt === null) unsupported('a profile without a white point');
    elements.push({ sigs: ['wtpt'], data: wtpt });
    if (space === 'RGB ') {
      const matrix = lookupTable ? null : matrixOf(get);
      // With a cicp, a profile whose matrix isn't carried keeps its white point and cicp alone.
      if (matrix === null && !byCicp) return null;
      if (matrix !== null) elements.push(...matrix);
    } else {
      const k = get('kTRC', curveOf);
      if (k === null) return null;
      elements.push({ sigs: ['kTRC'], data: k });
    }
    const chad = get('chad', sf32Of);
    if (chad !== null) elements.push({ sigs: ['chad'], data: chad });
    if (cicp !== undefined) elements.push({ sigs: ['cicp'], data: cicpOf(p, cicp) });

    const tagCount = elements.reduce((n, e) => n + e.sigs.length, 0);
    let at = HEADER + 4 + 12 * tagCount;
    const table: Uint8Array[] = [be32(tagCount)];
    const body: Uint8Array[] = [];
    for (const e of elements) {
      for (const sig of e.sigs) table.push(latin1(sig), be32(at), be32(e.data.length));
      const padded = pad4(e.data);
      body.push(padded);
      at += padded.length;
    }
    const header = concat([
      be32(at),
      be32(0), // preferred CMM: none
      bytesOf(major, v4 ? 0x30 : 0x10, 0, 0),
      latin1('mntr'), // a scanner's or a gray printer's too: ImageIO draws it the same as a display's
      latin1(space),
      latin1(pcs),
      alloc(12), // date and time: none
      latin1('acsp'),
      be32(0), // platform
      be32(flags), // flags: ImageIO draws by one of the vendor's bits (bit 18), so all 32 are kept
      be32(0), // device manufacturer
      be32(0), // device model
      alloc(8), // device attributes
      be32(intent <= 3 ? intent : 0),
      ...D50.map(be32),
      be32(0), // creator
      alloc(16), // profile id
      alloc(28), // reserved
    ]);
    return concat([header, ...table, ...body]);
  } catch (err) {
    if (err instanceof TooLarge || err instanceof Unsupported) throw err;
    return null;
  }
}

type Element = { sigs: string[]; data: Uint8Array };
type Get = <T>(sig: string, read: (p: Uint8Array, t: Tag) => T | null) => T | null;

/** An RGB profile's three primaries and three curves, or `null` when one is missing or unreadable. */
function matrixOf(get: Get): Element[] | null {
  const elements: Element[] = [];
  for (const sig of ['rXYZ', 'gXYZ', 'bXYZ']) {
    const xyz = get(sig, xyzOf);
    if (xyz === null) return null;
    elements.push({ sigs: [sig], data: xyz });
  }
  for (const sig of ['rTRC', 'gTRC', 'bTRC']) {
    const data = get(sig, curveOf);
    if (data === null) return null;
    // Identical curves share one element, as real profiles do (and the rebuild of a rebuild).
    const same = elements.find(
      (e) => e.sigs[0]?.endsWith('TRC') && e.data.length === data.length && sameAs(e.data, data),
    );
    if (same !== undefined) same.sigs.push(sig);
    else elements.push({ sigs: [sig], data });
  }
  return elements;
}

function sameAs(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether `p` is a profile exactly as {@link rebuildIcc} writes one: see the module's head. */
export function isRebuiltIcc(p: Uint8Array): boolean {
  let again: Uint8Array | null;
  try {
    again = rebuildIcc(p);
  } catch (err) {
    if (err instanceof Unsupported) return false;
    throw err;
  }
  return again !== null && again.length === p.length && sameAs(again, p);
}
