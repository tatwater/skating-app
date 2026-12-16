/**
 * **HEIC: the cleaner, and its verifier** (B06-6). A HEIC is an ISO base media file whose `meta` box
 * lists items (the picture, its tiles, a thumbnail, depth and HDR maps, an EXIF block, an XMP packet)
 * with their properties, where their bytes lie (`iloc`) and how they refer to one another (`iref`).
 * The spike blanked metadata in place; that left the EXIF and XMP items declared, and a reader still
 * found them. So the cleaner **rebuilds the file** around the one picture it keeps:
 *
 * - **Kept:** the primary item, if it is an HEVC image (`hvc1`) or a grid of HEVC tiles (`grid` and
 *   its `dimg` tiles), with the properties that draw it — `hvcC` (rebuilt: below), `ispe`, `colr`
 *   (`nclx` as it is; a profile rebuilt from its color numbers, one per file), `pixi`, `pasp` (of
 *   square pixels), `clli`, `mdcv`, and on the primary alone its transformations, `clap` (a crop of
 *   the one form encoders write, {@link checkCrop}, that hides under {@link MAX_CROP_HIDDEN} pixels
 *   on each axis), `irot` and `imir` (which way is up), each at most once and in that order
 *   ({@link TRANSFORMS}) — and each tile's compressed data, its VCL units only (the slices that are
 *   the picture), copied as they are but for the zero bytes a slice ends in, up to
 *   {@link MAX_TRAILING_ZEROS}, which are left out (Android's HeifWriter writes them): one picture,
 *   its slices all of one random-access kind (H.265 types 16–21), the first marked first and no
 *   later one. An `hvcC` keeps its profile, tier and
 *   level numbers, chroma format, bit depths and NAL length size (4 bytes, the one every encoder
 *   writes) as they are, writes its other header fields at fixed values, and keeps one VPS, one SPS
 *   and up to {@link MAX_PPS} PPS, each copied as it is and at most {@link MAX_VPS_BYTES} and its
 *   kind's length. Each kept picture's `ispe` is the size its SPS says the decoder outputs
 *   (`hevcSps.ts`), and a grid's the size its descriptor draws; a grid's tiles are all one shape —
 *   one `ispe`, one coded size and chroma format in their SPSs, one chroma format and pair of bit
 *   depths in their configurations' headers — and reach past its size by less than one tile, and
 *   under {@link MAX_GRID_TRIM} pixels, on each axis.
 * - **Dropped:** every other item — EXIF, XMP and every `mime`/`uri ` item, the thumbnails, every
 *   auxiliary image but an alpha plane (a depth map, Apple's mattes, Apple's and Samsung's HDR gain
 *   maps, any kind a decoder doesn't know: {@link ALPHA_AUX}), tone-map and derived items, and
 *   their references; every other property not marked essential; item names; entity groups (`grpl`:
 *   a stereo pair, an alternative group the primary comes first in, or after only an HDR rendition
 *   of itself); data references (`dinf`); every top-level box but `ftyp`, `meta` and `mdat`
 *   (`udta`, `uuid` — C2PA's —, `free`, `skip` …); every byte of `mdat` no kept item uses, and
 *   anything after the last box; and from the tiles' data and `hvcC`, each unit that is not a slice
 *   but one read for what it is — a delimiter, an end of sequence or stream, filler, SEI messages
 *   of the kinds that change no shown pixel ({@link DROPPED_SEI}: timing, a checksum, an encoder's
 *   notes), and a parameter set in the data that is the configuration's own, byte for byte. The
 *   primary's pixels are the same without a depth map; **without its gain map an HDR photo shows in
 *   standard range**, as on a screen that has no HDR.
 * - **Unsupported** (`unsupported`): a sequence, a layered, scalable or multi-view stream (by its
 *   brands, or a `moov`: an image sequence or a Live Photo's video), a primary item of any other
 *   kind (`iden`, `iovl`, `tmap`, AV1, JPEG), a protected item; a hidden primary (a viewer shows
 *   none, or another item in its place); an alternative group (`altr`) that names any picture but
 *   an HDR rendition of the primary before it (ImageIO shows that one instead); a thumbnail shown,
 *   with an id below the primary's and no greater than its own item's (ImageIO lists it as a picture
 *   ahead of the primary: a reader of index 0 shows it, and at the primary's index ImageIO's
 *   thumbnail API returns the primary scaled to its size); a tile not hidden
 *   (ImageIO and libheif show it as a picture of its own, its part of the trim with it); a grid
 *   with a decoder configuration of its own (no encoder writes one, and a decoder may decode by
 *   it); a reference from the primary but a grid's to its tiles, or from a tile (no encoder writes
 *   one; a decoder may draw the picture by it); a property marked essential of a kind not kept
 *   (ImageIO and libheif refuse the file), and a scaling (`iscl`), which libheif applies marked
 *   essential or not; a `colr` of any kind but `nclx` and a profile (libheif draws by QuickTime's
 *   `nclc`); pixels that are not square (a `pasp` of any ratio but 1:1, which ImageIO draws
 *   otherwise); a crop of any other form (a fraction, an overflow, an aperture past an edge: each
 *   decoder rounds or clips it its own way); unit lengths of 1 or 2 bytes; an SEI message of any
 *   other kind (a display orientation, film grain, HDR metadata: a viewer may act on one), a
 *   parameter set in the data other than the configuration's own, a unit of a reserved or
 *   unspecified kind (Dolby Vision's), and a configuration unit that is neither a parameter set nor
 *   SEI; transformations in another order or twice, or on a tile; in a file whose compatible
 *   brands don't name `miaf`, an `Exif` item of an orientation other than 1 or one the cleaner
 *   can't read, whatever it describes (ImageIO turns the primary by one, and the cleaned file
 *   carries no EXIF), but for one that describes only a primary with an `irot` or `imir`
 *   (`checkExifOrientation`); a reference of a kind but `dimg`, `cdsc`, `auxl` and `thmb` to the
 *   primary or a tile; a box, item, property or color type that matches a known one but for case,
 *   and an XMP content type that matches but for case or parameters; a profile the cleaner drops over a kept `nclx`, or
 *   an SPS's VUI, that names a color ImageIO would then draw by (`checkUnmaskedColor`); and **an
 *   alpha plane** — dropped, it would show what it hid; kept, it is a second picture — or an
 *   auxiliary image whose kind is unnamed.
 * - **Cropped content** (`croppedContent`): a `clap`, or an SPS's conformance window, that hides
 *   {@link MAX_CROP_HIDDEN} pixels or more on an axis; and an `ispe` of any size but its picture's
 *   — a picture's or a tile's other than its SPS's coded size less the window, a grid's other than
 *   its descriptor's — since a viewer draws only that much from the top left and a smaller one
 *   would leave the rest unseen; and a grid whose tiles reach a whole tile or more past its size on
 *   an axis, a column or row of tiles drawn nowhere, or {@link MAX_GRID_TRIM} pixels or more, since
 *   the sender picks the tile size. One crop is held to that, not to the crop cap: a grid's
 *   descriptor may trim its tiles' right and bottom by less than one tile and under 1,024 pixels
 *   on each axis (ImageIO, re-saving an iPhone's photo in its tiles, trims up to 892), coded
 *   picture a viewer never shows. A thumbnail's `ispe` is not read (Sony's and Canon's are smaller than their pictures):
 *   it is dropped.
 * - **Malformed**, among the format's other rules: a second `iref`; an `iinf` whose count is not
 *   its `infe` boxes, or that holds another box (libheif reads the count's boxes alone), an `infe`
 *   of a version past 3 and a `meta` of one past 0; a grid whose tiles are not all one shape
 *   (above), a grid whose tiles don't reach its size, and a second property of one kind on a kept
 *   item (of two `ispe`, ImageIO and libheif read the last, where the cleaner would read the
 *   first).
 *
 * Item ids are renumbered (the primary 1, its tiles 2…), the data is laid out again — `ftyp`, `meta`,
 * then one `mdat` holding exactly the kept data, the grid's descriptor in `idat` — and every box is
 * written fresh, so nothing of the input is copied but numbers and the picture's compressed units.
 * The `ftyp`'s brands are fixed but for two facts of the source's, which are carried
 * ({@link ftypOf}): whether its compatible brands name `miaf`, which ImageIO draws an 8-bit
 * picture with no color by and reads an EXIF orientation by; and whether any of its brands, major
 * or compatible, names `heic` (the major brand `heic`, else `heix`). Every other brand probed
 * chose nothing in ImageIO or libheif.
 *
 * **The verifier**, a second pass over the bytes (sharing the box and unit walkers, and checking
 * `hvcC` by cleaning it again; see `index.ts`): exactly `ftyp meta mdat`; `ftyp` one of the four
 * forms the cleaner writes (a major brand of `heic` or `heix`, `miaf` among the compatible brands
 * or not: {@link ftypOf}); `meta`'s children exactly `hdlr pitm iloc iinf [iref] iprp [idat]`;
 * items numbered 1…n, the primary 1 and shown, an `hvc1` or a `grid` whose `dimg` names exactly the
 * rest in order, each hidden, every name empty, no protection; one extent each, the `mdat` items'
 * extents tiling `mdat`'s payload end to end with no gap and no overlap, the grid's filling `idat`;
 * every property of an allowed type at its exact size, each used, each `hvc1` with one `hvcC` and
 * one `ispe`, that `ispe` its SPS's output size and the window under the cap, the grid's its
 * descriptor's size, its tiles one shape and reaching past it by less than a tile and under
 * {@link MAX_GRID_TRIM} pixels, the primary's transformations in their order; every tile's data a
 * run of length-prefixed VCL units that adds up to its extent exactly, one picture's slices (as
 * kept, above), each free of the byte patterns H.265 escapes (`00 00 00`–`02`); and nothing after
 * `mdat`.
 *
 * **What structure alone can't settle:** the slices themselves aren't decoded, so damage that makes
 * metadata look like a slice — a flipped unit header turning an SEI after the first slice into a
 * later slice of the same kind, or a deletion that shifts bytes under offsets that didn't move —
 * carries those bytes through as picture data. Nor is a slice's address read (it sits past fields
 * whose sizes the parameter sets choose), so two pictures' slices sent as one picture's, the
 * second's first slice unmarked, pass as one picture; a decoder draws them over one another. Binary
 * metadata (an EXIF block's offsets, a thumbnail) nearly always breaks the escaping rule and is
 * refused; text could pass. It needs a damaged file, and the bytes can only ever stand inside the
 * picture's data, never in a box a reader would show (`imageClean.property.test.ts` holds exactly that).
 */

import {
  alloc,
  be16,
  be32,
  bytesOf,
  concat,
  copyOf,
  croppedContent,
  fourcc,
  latin1,
  malformed,
  meter,
  metered,
  release,
  sameBytes,
  startsWith,
  u16be,
  u32be,
  u64be,
  unsupported,
  verdict,
} from './bytes';
import type { RefusalWhere } from './details';
import { checkPicture, MAX_CROP_HIDDEN, type SpsPicture, spsColor, spsPicture } from './hevcSps';
import { isRebuiltIcc, MAX_ICC_OUTPUT, rebuildIcc } from './icc';
import type { Cleaned } from './jpeg';
import { honoredOrientation } from './orientation';

export { MAX_CROP_HIDDEN } from './hevcSps';

type Box = { type: string; start: number; payload: number; end: number };

/**
 * **The caps on what a HEIC may hold**, each decided before its list grows. What real files hold:
 * an iPhone's 12 MP photo is a grid of 48 tiles (6 x 8 of 512 x 512) among about 55 items, each item
 * with up to 8 properties; a 200 MP phone photo in 512-pixel tiles is a grid of 768.
 *
 * - {@link MAX_BOXES}: boxes in any one list (the largest honest one is `iinf`'s, an item each).
 * - {@link MAX_TILES}: a grid's tiles — 1,024, past a 200 MP sensor's 768 in 512-pixel tiles (the
 *   tile size every phone uses), so a large panorama fits; a grid of more is refused before a tile
 *   is read.
 * - {@link MAX_ASSOCIATIONS}: properties associated with one item (the format allows 255).
 * - {@link MAX_UNITS}: NAL units in one item's data — H.265 lets a picture at its highest level hold
 *   600 slice segments (table A.8); an encoder writes one to a few dozen, plus a few SEI units.
 * - {@link MAX_HVCC_UNITS}: parameter sets and SEI units read in one decoder configuration (honestly
 *   3: a VPS, an SPS, a PPS).
 * - {@link MAX_EXTENTS}: extents across all items.
 * - {@link MAX_IPMA_BOXES}: association boxes, one for each version and flags pair the format has;
 *   {@link MAX_BOXES} bounds their entries together, each a declared item, each item once.
 * - {@link MAX_MDATS}: `mdat` boxes (every encoder writes one), each extent checked against each.
 * - {@link MAX_CONFIGURATIONS} and {@link MAX_PROFILES}: distinct decoder configurations and color
 *   profiles the kept items carry, by their bytes (see each).
 *
 * Every list a HEIC can repeat is bounded in total, not only per box: the boxes of each list, the
 * items, extents, references (read past by the box's own length), associations, properties, units.
 */
export const MAX_BOXES = 4096;
export const MAX_TILES = 1024;
export const MAX_ASSOCIATIONS = 32;
export const MAX_UNITS = 1024;

/**
 * **The most zero bytes a slice may end in and be kept: 32.** H.265 ends every unit in a byte that
 * isn't zero (7.4.2), but Android's Jetpack HeifWriter ends 46 of the 48 tile slices of each of its
 * two real files in a run of 1 to 15 zero bytes, which ImageIO and libheif decode past. The
 * cleaner writes such a slice without them, its length rewritten (as a dropped SEI's bytes are
 * left out), so the cleaned file holds none; a run past this is refused as before (`a unit that ends
 * in zero`), and the verifier still refuses a slice that ends in zero.
 */
export const MAX_TRAILING_ZEROS = 32;
export const MAX_HVCC_UNITS = 64;
export const MAX_IPMA_BOXES = 4;
export const MAX_MDATS = 16;

/**
 * **What a decoder configuration may carry**: one VPS, one SPS and one to {@link MAX_PPS} PPS,
 * each at most its length. A parameter set holds the picture's coding numbers and every byte of it
 * is copied, so its length is all that bounds what a sender could put there; but H.265 sets no
 * longest one (an SPS's or a PPS's extension data runs to the end of its unit), so each cap is
 * room for the largest part a still picture's honestly needs.
 *
 * - **SPS and PPS: 4,096 bytes.** The largest part either can need is a full set of scaling lists
 *   (H.265 7.3.4, in an SPS or a PPS): 6 matrices of each of 4 sizes at most (fewer are coded at
 *   the largest), each a flag and up to 64 coefficients, those past the smallest size with a DC
 *   value, each coefficient and DC a signed Exp-Golomb number of at most 17 bits (deltas of -128 to
 *   127, a DC of -7 to 247): 6 x (1 + 16 x 17) + 6 x (1 + 64 x 17) + 12 x (1 + 17 + 64 x 17) =
 *   21,444 bits, 2,681 bytes. With an SPS's profile, tier and level (at most 86 bytes) and its other
 *   fields of a still picture (a few dozen), it is under 2,800 bytes before escaping; escaping adds
 *   one byte for each `00 00` an encoder's bits make, which lists at the longest codes, mostly zero
 *   bits, could make every two bytes — past 4 KiB only for a list no encoder writes. What real
 *   files hold (`testing/realFiles.md`): an SPS of 31–48 bytes from most phones and libheif,
 *   100–101 from Canon, 268–270 from Sony, 500–501 from an iPhone 15 Pro (its scaling lists); a
 *   PPS of 6–17.
 * - **VPS: 256 bytes.** A single-layer VPS holds a 4-byte header, the profile, tier and level (at
 *   most 86 bytes), the ordering numbers of at most 7 sub-layers and the timing numbers: about 128
 *   bytes at most, without the hypothetical decoder's parameters a still picture never needs, and
 *   twice that is the cap. Real files hold 22–25.
 *
 * A configuration past them is refused, never trimmed: the slices name their parameter sets by id,
 * so dropping one would change the picture.
 */
export const MAX_VPS_BYTES = 256;
export const MAX_SPS_BYTES = 4096;
export const MAX_PPS_BYTES = 4096;
export const MAX_PPS = 4;
/**
 * The longest `hvcC` box the cleaner writes: its box header and 23-byte header, three arrays with
 * one VPS, one SPS and {@link MAX_PPS} PPS, each at its cap and with its 2-byte length (20,788).
 */
export const MAX_HVCC_BOX =
  8 + 23 + 3 * 3 + (2 + MAX_PPS) * 2 + MAX_VPS_BYTES + MAX_SPS_BYTES + MAX_PPS * MAX_PPS_BYTES;
/**
 * **The most distinct decoder configurations the kept items carry, by their cleaned bytes: 4.** A
 * grid's tiles share one (ImageIO associates one `hvcC` with every tile; libheif writes one per tile,
 * each the same bytes), and identical ones are written once.
 */
export const MAX_CONFIGURATIONS = 4;
/**
 * **The most distinct color profiles the kept items carry, by their bytes: 1.** ImageIO and libheif
 * write one profile for the picture (ImageIO associates the same one with the grid and each tile);
 * a second is refused before it is rebuilt, so a file can't make the rebuild its work.
 */
export const MAX_PROFILES = 1;
/** The most extents read: an iPhone's 48 tiles and its other items use well under a hundred. */
export const MAX_EXTENTS = 4096;
/** The largest `ftyp` read (the sniffer's bound): its brands are four bytes each. */
const MAX_FTYP = 4096;
/**
 * The longest property compared by its bytes: a rebuilt profile in its `colr` box (28,684), or a
 * configuration at its caps (`MAX_HVCC_BOX`), whichever is longer.
 */
export const MAX_KEYED = Math.max(MAX_ICC_OUTPUT + 12, MAX_HVCC_BOX);

/**
 * **Every box, item, reference, property, color and group type the cleaner or a decoder
 * recognizes**, in the case it is written. A type that equals one of these with its letters in
 * another case is a near miss.
 */
const KNOWN_TYPES = new Set(
  (
    'ftyp meta mdat moov free skip hdlr pitm iinf infe iloc iref iprp ipco ipma idat grpl dinf ' +
    'dref hvc1 hev1 grid iden iovl Exif mime tmap av01 unci jpeg dimg cdsc auxl thmb base prem ' +
    'hvcC ispe colr irot imir pixi clap pasp clli mdcv auxC iscl rloc lsel a1op oinf nclx prof ' +
    'rICC nclc altr ster'
  ).split(' '),
);
const KNOWN_FOLDED = new Set([...KNOWN_TYPES].map((t) => t.toLowerCase()));
/** The content type of an XMP packet's `mime` item. */
const XMP_CONTENT_TYPE = 'application/rdf+xml';

/**
 * **A near miss of a known type is refused**, wherever it stands: a box (at the top, in `meta`,
 * `iinf`, `iref`, `iprp`, `ipco` or `grpl`), an item, a reference, a property or a `colr` whose type
 * is one of {@link KNOWN_TYPES} with its letters in another case (`exif`, `EXIF`, `MIME`, `Irot`,
 * `NCLX`, `Dimg`…), and a `mime` item whose content type is {@link XMP_CONTENT_TYPE} in another
 * case, with white space or with parameters. A decoder may read an item by a looser test than the
 * cleaner's, and the cleaner does not depend on knowing exactly how loose.
 */
function checkType(type: string): void {
  if (!KNOWN_TYPES.has(type) && KNOWN_FOLDED.has(type.toLowerCase())) {
    malformed('a near-miss box or item type');
  }
}

/** The boxes in `[from, to)`, at most {@link MAX_BOXES}; a size of 0 (to the end) only where `lastOk`. */
function boxes(b: Uint8Array, from: number, to: number, lastOk = false): Box[] {
  const out: Box[] = [];
  let i = from;
  while (i < to) {
    if (out.length >= MAX_BOXES) malformed('too many boxes');
    if (i + 8 > to) malformed('box header past its parent');
    let size = u32be(b, i);
    const type = fourcc(b, i + 4);
    checkType(type);
    let payload = i + 8;
    if (size === 1) {
      size = u64be(b, i + 8);
      payload = i + 16;
    } else if (size === 0) {
      if (!lastOk) malformed('open-ended box');
      size = to - i;
    }
    if (size < payload - i || i + size > to) malformed('box size');
    if (type === 'uuid') payload += 16;
    if (payload > i + size) malformed('uuid box too short');
    out.push({ type, start: i, payload, end: i + size });
    i += size;
  }
  return out;
}

function box(type: string, payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  const out = concat([be32(body.length + 8), latin1(type), body]);
  // The body's copy and the header's two small buffers, joined into `out`, are held no more.
  release(body.length + 8);
  return out;
}
function fullBox(type: string, version: number, flags: number, payload: Uint8Array[]): Uint8Array {
  return box(type, [
    bytesOf(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255),
    ...payload,
  ]);
}

/** The references the cleaner reads: tiles, descriptions, auxiliary images and thumbnails. */
const KNOWN_REFERENCES = new Set(['dimg', 'cdsc', 'auxl', 'thmb']);

/** Properties a kept item may carry. */
const PROPERTY_TYPES = new Set([
  'hvcC',
  'ispe',
  'colr',
  'irot',
  'imir',
  'pixi',
  'clap',
  'pasp',
  'clli',
  'mdcv',
]);
/** Which properties each kind of item may carry. */
const PRIMARY_PROPS = PROPERTY_TYPES;
/** A tile draws no turn, mirror or crop of its own: those are the picture's, on the grid. */
const TILE_PROPS = new Set(['hvcC', 'ispe', 'colr', 'pixi', 'pasp', 'clli', 'mdcv']);
const FIXED_PROPERTY_SIZE: Record<string, [number, RefusalWhere]> = {
  ispe: [12, 'ispe size'],
  irot: [1, 'irot size'],
  imir: [1, 'imir size'],
  clap: [32, 'clap size'],
  pasp: [8, 'pasp size'],
  clli: [4, 'clli size'],
  mdcv: [24, 'mdcv size'],
};
/** The VCL unit types an image item's data holds (H.265 table 7-1: slices of every picture kind). */
const isVcl = (t: number) => (t >= 0 && t <= 9) || (t >= 16 && t <= 21);
const VPS = 32;
const SPS = 33;
const PPS = 34;
/** The units dropped from a picture's data without a reading (H.265 table 7-1): an access unit
 * delimiter, an end of sequence or of stream, and filler. Each marks or pads; none is drawn. */
const AUD = 35;
const FD = 38;
const PREFIX_SEI = 39;
const SUFFIX_SEI = 40;
/**
 * **The SEI messages dropped** (H.265 D.2, by payload type): buffering period (0), picture timing
 * (1), filler (3), user data unregistered (5), recovery point (6), active parameter sets (129),
 * decoding unit info (130), decoded picture hash (132), time code (136), and HDR10's static
 * metadata, the mastering display's color volume (137) and the content's light level (144) —
 * timing, padding, a checksum, an encoder's notes and a display's hints. Neither decoder compared
 * draws by any of them: an OPPO phone's HEIC carrying 137 and 144 on every tile shows the same
 * pixels cleaned, and an x265 `--hdr10` file with values not zero the same with its two messages
 * turned to filler, in ImageIO (as it is, and decoded to standard and to high range) and libheif; a HEIC states the same in its own `mdcv`
 * and `clli` properties, which are kept. Every other message is refused: some tell a viewer how to
 * show the picture (display orientation, 47; no display, 135; film grain, 19; frame packing, 45;
 * tone mapping, 23; HDR metadata, 4 and 147, alternative transfer characteristics; a nested
 * message, 133), and one of a kind not named here may.
 */
const DROPPED_SEI = new Set([0, 1, 3, 5, 6, 129, 130, 132, 136, 137, 144]);
const BRANDS = new Set(['heic', 'heix']);
/** Major brands that make a file a sequence, or a layered, scalable or multi-view stream, first. */
const OTHER_MAJOR_BRANDS = new Set(['msf1', 'hevc', 'hevx', 'hevm', 'hevs', 'heim', 'heis']);

/** A property's payload checked for its type; the payload the cleaner writes, or `null` to drop it. */
function cleanProperty(type: string, p: Uint8Array): Uint8Array | null {
  const fixed = FIXED_PROPERTY_SIZE[type];
  if (fixed !== undefined) {
    if (p.length !== fixed[0]) malformed(fixed[1]);
    if (type === 'ispe' && (p[0] || p[1] || p[2] || p[3])) malformed('ispe version');
    if (type === 'ispe' && (u32be(p, 4) === 0 || u32be(p, 8) === 0)) malformed('ispe size');
    if (type === 'irot' && (p[0] as number) > 3) malformed('irot');
    if (type === 'imir' && (p[0] as number) > 1) malformed('imir');
    if (type === 'clap' && [0, 4, 8, 12, 20, 28].some((at) => u32be(p, at) === 0))
      malformed('clap');
    // Square pixels only (no real or encoder-written file holds a `pasp` of another ratio, or any):
    // ImageIO draws a 1:2 picture's pixels otherwise than a 1:1's, so viewers would disagree.
    if (type === 'pasp' && (u32be(p, 0) !== u32be(p, 4) || u32be(p, 0) === 0))
      unsupported('pixels that are not square');
    return copyOf(p);
  }
  if (type === 'pixi') {
    const n = p[4] as number;
    if (p.length !== 5 + n || n < 1 || n > 4 || p[0] || p[1] || p[2] || p[3]) malformed('pixi');
    return copyOf(p);
  }
  if (type === 'colr') {
    if (startsWith(p, 0, 'nclx')) {
      if (p.length !== 11 || (p[10] as number) & 0x7f) malformed('colr nclx');
      return copyOf(p);
    }
    if (startsWith(p, 0, 'prof') || startsWith(p, 0, 'rICC')) {
      const profile = rebuildIcc(p.subarray(4));
      return profile === null ? null : concat([latin1('prof'), profile]);
    }
    // A color of another kind is one a decoder may still draw by: libheif reads QuickTime's `nclc`
    // as color numbers, and its pixels change with it.
    unsupported('a color of another kind');
  }
  // `hvcC`, the one kept kind left (the caller passes only `PROPERTY_TYPES`).
  return cleanHvcc(p);
}

/** The most parameter sets of each kind, and the longest each may be (see {@link MAX_VPS_BYTES}). */
const PARAMETER_SETS = [
  { type: VPS, most: 1, longest: MAX_VPS_BYTES },
  { type: SPS, most: 1, longest: MAX_SPS_BYTES },
  { type: PPS, most: MAX_PPS, longest: MAX_PPS_BYTES },
];

/**
 * **An HEVC configuration rebuilt**: its header with every hint a decoder doesn't need set to the
 * format's fixed value, and its parameter sets (one VPS, one SPS, one to {@link MAX_PPS} PPS), each
 * as long as {@link MAX_VPS_BYTES} and its kind allow; every other array (SEI: a decoder never needs
 * one to make a pixel, H.265 D.1) dropped. The header keeps, as they are, the profile, tier and level
 * numbers (bytes 1–12), the chroma format and bit depths, the temporal layer count and nesting flag,
 * and the NAL length size; its reserved bits are written as ones, and the segmentation, parallelism
 * and frame-rate hints as zero (encoders write zero; a still picture has no frame rate).
 */
function cleanHvcc(p: Uint8Array): Uint8Array {
  const arrays = hvccArrays(p);
  const kept: Uint8Array[] = [];
  for (const { type, most, longest } of PARAMETER_SETS) {
    const units = arrays.get(type);
    if (units === undefined || units.length === 0) malformed('a parameter set is missing');
    if (units.length > most) malformed('too many parameter sets of a kind');
    kept.push(bytesOf(0x80 | type), be16(units.length));
    for (const u of units) {
      if (u.length > longest) malformed('a parameter set too long');
      kept.push(be16(u.length), u);
    }
  }
  const head = copyOf(p.subarray(0, 23));
  head[13] = 0xf0;
  head[14] = 0;
  head[15] = 0xfc;
  head[16] = 0xfc | ((head[16] as number) & 3);
  head[17] = 0xf8 | ((head[17] as number) & 7);
  head[18] = 0xf8 | ((head[18] as number) & 7);
  head[19] = 0;
  head[20] = 0;
  head[21] = (head[21] as number) & 0x3f;
  head[22] = 3;
  const out = concat([head, ...kept]);
  // The header's copy and the arrays' small headers, joined into `out`, are held no more.
  let parts = head.length;
  for (const k of kept) if (k.buffer !== p.buffer) parts += k.length;
  release(parts);
  return out;
}

/** An `hvcC`'s arrays, every length adding up, each unit's header its array's type on layer 0. */
function hvccArrays(p: Uint8Array): Map<number, Uint8Array[]> {
  if (p.length < 23 || p[0] !== 1) malformed('hvcC version');
  if (((p[21] as number) & 3) === 2) malformed('NAL length size');
  // Every encoder writes 4-byte unit lengths; a decoder that reads 1- or 2-byte ones as 4 would cut
  // the units elsewhere.
  if (((p[21] as number) & 3) !== 3) unsupported('NAL lengths other than 4 bytes');
  const n = p[22] as number;
  let at = 23;
  let total = 0;
  const out = new Map<number, Uint8Array[]>();
  for (let a = 0; a < n; a++) {
    if (at + 3 > p.length) malformed('hvcC array');
    const type = (p[at] as number) & 0x3f;
    const count = u16be(p, at + 1);
    total += count;
    if (total > MAX_HVCC_UNITS) malformed('too many parameter sets');
    at += 3;
    const units: Uint8Array[] = [];
    for (let k = 0; k < count; k++) {
      const len = u16be(p, at);
      at += 2;
      if (len < 2 || at + len > p.length) malformed('hvcC unit');
      const u = p.subarray(at, at + len);
      if (u[0] === undefined || u[0] & 0x80 || ((u[0] >> 1) & 0x3f) !== type) {
        malformed('hvcC unit header');
      }
      if ((((u[0] as number) & 1) << 5) | ((u[1] as number) >> 3)) unsupported('a layered stream');
      if (type === VPS || type === SPS || type === PPS) checkParameterSet(u);
      else if (type === PREFIX_SEI || type === SUFFIX_SEI) checkSei(oneUnit(u), 0, u.length);
      // A configuration holds parameter sets and SEI (ISO/IEC 14496-15 8.3.3.1): a unit of any other
      // kind is one a decoder might act on before the picture.
      else unsupported('a configuration unit of another kind');
      units.push(u);
      at += len;
    }
    if (out.has(type)) malformed('hvcC array twice');
    out.set(type, units);
  }
  if (at !== p.length) malformed('hvcC length');
  return out;
}

/**
 * **A parameter set every decoder reads alike** (the cleaner's and the verifier's, in
 * `hvccArrays`): its temporal id 0 (`nuh_temporal_id_plus1` exactly 1), so the header's second byte
 * is `01`, never zero; and escaped as H.265 7.4.2 says ({@link checkEmulation}). A reader that
 * strips escapes after the header, as the spec and `hevcSps.ts` do, and one that strips them over
 * the whole unit, as libheif and ImageIO do, then find the same ones: with a zero there,
 * `42 00 | 00 03 …` reads as data to the first and as an escape to the second, and the two see
 * different pictures.
 */
export function checkParameterSet(u: Uint8Array): void {
  if (((u[1] as number) & 7) !== 1) malformed('a parameter set temporal id');
  checkEmulation(u);
}

/** The picture a configuration's one SPS describes (`hevcSps.ts`). */
function hvccPicture(hvcc: Uint8Array): SpsPicture {
  return spsPicture((hvccArrays(hvcc).get(SPS) as Uint8Array[])[0] as Uint8Array);
}

/** The NAL length size an `hvcC` declares: 4 bytes, the one kept ({@link hvccArrays}). */
const lengthSizeOf = (hvcc: Uint8Array) => ((hvcc[21] as number) & 3) + 1;

/**
 * **The SEI unit at `[from, to)` of an item's data, read for its messages' types**: its header on
 * layer 0 with temporal id 0 (its second byte `01`, as every real file's is, and as a parameter
 * set's: {@link checkParameterSet}), so a reader that strips escapes over the whole unit finds the
 * ones read here; then each message's type and size (runs of `FF` and a last byte, H.265 7.3.5) and
 * its payload skipped, the escapes (`00 00 03`) not counted, until the unit's end or a last stop
 * byte (`80`). A message of a type {@link DROPPED_SEI} doesn't name is refused; a unit that doesn't
 * parse is malformed. Nothing is held.
 */
function checkSei(d: ItemData, from: number, to: number): void {
  const h0 = byteAt(d, from);
  const h1 = byteAt(d, from + 1);
  if ((((h0 & 1) << 5) | (h1 >> 3)) !== 0) unsupported('a layered stream');
  if ((h1 & 7) !== 1) malformed('an SEI temporal id');
  let zeros = 0;
  // 0: a message's type, 1: its size, 2: its payload; `value` sums a field's bytes.
  let state = 0;
  let value = 0;
  let left = 0;
  let messages = 0;
  eachPart(d, from + 2, to, (v, start) => {
    for (let i = 0; i < v.length; i++) {
      const x = v[i] as number;
      if (zeros >= 2 && x === 3) {
        zeros = 0;
        continue;
      }
      zeros = x === 0 ? zeros + 1 : 0;
      if (state === 2) {
        if (--left === 0) state = 0;
        continue;
      }
      // The stop byte that ends the unit's last message (H.265 7.3.2.11).
      if (state === 0 && value === 0 && x === 0x80 && start + i === to - 1 && messages > 0)
        continue;
      value += x;
      if (x === 0xff) continue;
      if (state === 0) {
        if (!DROPPED_SEI.has(value)) unsupported('an SEI message we do not drop');
        messages++;
        state = 1;
      } else {
        left = value;
        state = left === 0 ? 0 : 2;
      }
      value = 0;
    }
  });
  if (state !== 0 || value !== 0 || messages === 0) malformed('an SEI unit');
}

/** One unit's bytes as an item's data of one part. */
const oneUnit = (u: Uint8Array): ItemData => ({ parts: [u], starts: [0], length: u.length });

/** Whether the unit at `[from, to)` of an item's data is `u`'s bytes, read where it lies. */
function sameUnit(d: ItemData, from: number, to: number, u: Uint8Array): boolean {
  if (to - from !== u.length) return false;
  let same = true;
  eachPart(d, from, to, (v, start) => {
    if (same && !sameBytes(v, u.subarray(start - from, start - from + v.length))) same = false;
  });
  return same;
}

/**
 * **A unit the cleaner drops from a picture's data, read for what it is**: an access unit
 * delimiter, an end of sequence or stream, or filler, dropped as it is; an SEI unit of messages
 * {@link DROPPED_SEI} names ({@link checkSei}); a VPS, SPS or PPS only when it is one of the
 * configuration's own, byte for byte — a decoder that reads one in the data decodes the slices after
 * it by that one, not the configuration's. A unit of a reserved or unspecified kind (H.265 types
 * 10–15, 22–31, 41–63: a future slice kind, Dolby Vision's) is refused: a decoder may act on it.
 */
function checkDropped(
  d: ItemData,
  type: number,
  from: number,
  to: number,
  arrays: () => Map<number, Uint8Array[]>,
): void {
  if (type === VPS || type === SPS || type === PPS) {
    // (A cleaned configuration holds one array of each kind: `cleanHvcc`.)
    if (!(arrays().get(type) as Uint8Array[]).some((u) => sameUnit(d, from, to, u))) {
      unsupported('a parameter set in the picture data');
    }
  } else if (type === PREFIX_SEI || type === SUFFIX_SEI) checkSei(d, from, to);
  else if (type < AUD || type > FD) unsupported('a unit of a reserved kind');
}

/**
 * **An item's data where it lies**: its extents' bytes in order, each a view into the input, never
 * joined into a copy — a picture stored in several extents costs no more than one in one. `starts`
 * holds where each part begins in the item's data.
 */
type ItemData = { parts: Uint8Array[]; starts: number[]; length: number };

/** An item's data from its extents (`malformed` if it has none). */
function itemData(b: Uint8Array, list: Extent[] | undefined): ItemData {
  if (list === undefined || list.length === 0) malformed('an item with no data');
  const parts: Uint8Array[] = [];
  const starts: number[] = [];
  let length = 0;
  for (const e of list) {
    starts.push(length);
    parts.push(b.subarray(e.from, e.to));
    length += e.to - e.from;
  }
  return { parts, starts, length };
}

/** The part of `d` that holds its byte `i` (`0 <= i < d.length`). */
function partAt(d: ItemData, i: number): number {
  let lo = 0;
  let hi = d.parts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((d.starts[mid] as number) <= i) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Byte `i` of an item's data. */
function byteAt(d: ItemData, i: number): number {
  const k = partAt(d, i);
  return (d.parts[k] as Uint8Array)[i - (d.starts[k] as number)] as number;
}

/** `f` on each part's view of `[from, to)` of an item's data, in order, with where the view begins. */
function eachPart(
  d: ItemData,
  from: number,
  to: number,
  f: (v: Uint8Array, start: number) => void,
): void {
  for (let k = partAt(d, from); k < d.parts.length && (d.starts[k] as number) < to; k++) {
    const start = d.starts[k] as number;
    const part = d.parts[k] as Uint8Array;
    const a = Math.max(from, start);
    f(part.subarray(a - start, Math.min(to, start + part.length) - start), a);
  }
}

/**
 * An item's data as length-prefixed NAL units, at most {@link MAX_UNITS}: the VCL ones kept (the
 * cleaner) or every one required to be VCL (the verifier, `strict`); every length adds up to the
 * data's end. The VCL units are one picture: each of one random-access kind (types 16–21, an image
 * item is decoded alone), all the same kind, the first with `first_slice_segment_in_pic_flag` set
 * and every later one with it clear — a second picture in an item would be drawn, or hidden, by
 * whichever a viewer picks. Returns the bytes the kept units take, length prefixes included; with
 * `out`, writes them there from `at` (the cleaner's second pass over data its first pass checked,
 * so the escaping check isn't run again). A unit may run across the item's extents; it is read
 * where it lies. Nothing is held per unit.
 */
function vclUnits(
  d: ItemData,
  hvcc: Uint8Array,
  strict: boolean,
  out: Uint8Array | null = null,
  at = 0,
): number {
  const lengthSize = lengthSizeOf(hvcc);
  let arrays: Map<number, Uint8Array[]> | null = null;
  const configured = () => {
    arrays ??= hvccArrays(hvcc);
    return arrays;
  };
  let kept = 0;
  let count = 0;
  let kind = -1;
  let p = 0;
  while (p < d.length) {
    if (++count > MAX_UNITS) malformed('too many units');
    if (p + lengthSize > d.length) malformed('unit length');
    let len = 0;
    for (let k = 0; k < lengthSize; k++) len = len * 256 + byteAt(d, p + k);
    const from = p + lengthSize;
    // A unit is its 2-byte header at least (an end of sequence is no more); a slice, a byte past it.
    if (len < 2 || from + len > d.length) malformed('unit runs past its item');
    const h0 = byteAt(d, from);
    const h1 = byteAt(d, from + 1);
    if (h0 & 0x80) malformed('forbidden bit');
    const type = (h0 >> 1) & 0x3f;
    const layer = ((h0 & 1) << 5) | (h1 >> 3);
    if (isVcl(type)) {
      if (len < 3) malformed('unit runs past its item');
      if (layer !== 0) unsupported('a layered stream');
      if ((h1 & 7) !== 1) malformed('temporal id');
      // One picture: its slices all of one random-access kind, the first its first and no other.
      const first = (byteAt(d, from + 2) & 0x80) !== 0;
      if (type < 16 || type > 21) malformed('a slice of a picture that needs another');
      if (kind === -1 ? !first : first || type !== kind) malformed('not one picture');
      kind = type;
      // HeifWriter's trailing zeros, up to the cap, left out (the cleaner's alone: the verifier is
      // `strict`); a slice keeps its header and a byte past it.
      let zeros = 0;
      while (
        !strict &&
        zeros <= MAX_TRAILING_ZEROS &&
        zeros < len - 3 &&
        byteAt(d, from + len - 1 - zeros) === 0
      ) {
        zeros++;
      }
      const n = zeros > MAX_TRAILING_ZEROS ? len : len - zeros;
      if (out === null) checkUnit(d, from, from + n);
      else {
        for (let k = 0; k < lengthSize; k++) {
          out[at + kept + k] = (n >>> (8 * (lengthSize - 1 - k))) & 0xff;
        }
        eachPart(d, from, from + n, (v, start) =>
          out.set(v, at + kept + lengthSize + start - from),
        );
      }
      kept += lengthSize + n;
    } else if (strict) malformed('a unit that is not picture data');
    else if (out === null) checkDropped(d, type, from, from + len, configured);
    p = from + len;
  }
  if (kept === 0) malformed('an item with no picture data');
  return kept;
}

/**
 * The escaping rule ({@link checkEmulation}) on the unit at `[from, to)` of an item's data, where it
 * lies: on its one view, or, across extents, on each part's share and then at each seam between
 * them — a pattern is at most four bytes, so one that crosses a seam starts in the three before it.
 * Nothing is copied; the answer is the one the unit's bytes in one piece would get.
 */
function checkUnit(d: ItemData, from: number, to: number): void {
  const k = partAt(d, from);
  if (partAt(d, to - 1) === k) {
    const start = d.starts[k] as number;
    checkEmulation((d.parts[k] as Uint8Array).subarray(from - start, to - start));
    return;
  }
  meter.emulationBytes += to - from;
  if (byteAt(d, to - 1) === 0) malformed('a unit that ends in zero');
  eachPart(d, from, to, (v, start) => {
    if (start > from) {
      for (let t = Math.max(from, start - 3); t < start; t++) {
        if (byteAt(d, t) !== 0 || t + 2 >= to || byteAt(d, t + 1) !== 0) continue;
        const x = byteAt(d, t + 2);
        if (x <= 2 || (x === 3 && t + 3 < to && byteAt(d, t + 3) > 3)) {
          malformed('emulation prevention');
        }
      }
    }
    escapes(v);
  });
}

/**
 * A NAL unit's bytes never hold `00 00 00`, `00 00 01` or `00 00 02`, and `00 00 03` only before a
 * byte of 3 or less or at the unit's end, and its last byte is never `00` (H.265 7.4.2: the encoder
 * escapes them). Binary metadata swallowed into a picture's data by a damaged length — an EXIF
 * block's offsets, a thumbnail — almost always breaks this; in a parameter set, it is what makes
 * every decoder find the escapes where `hevcSps.ts` does. The search sees the unit alone (`u` is
 * its view), so its cost is the unit's length, never the item's. Applied to every slice the cleaner
 * keeps and every parameter set of a configuration, by the cleaner and the verifier alike.
 */
function checkEmulation(u: Uint8Array): void {
  meter.emulationBytes += u.length;
  if (u[u.length - 1] === 0) malformed('a unit that ends in zero');
  escapes(u);
}

/** The patterns {@link checkEmulation} refuses, each wholly inside `u` (its end read as the unit's). */
function escapes(u: Uint8Array): void {
  for (let z = u.indexOf(0); z !== -1 && z + 2 < u.length; z = u.indexOf(0, z + 1)) {
    if (u[z + 1] !== 0) continue;
    const x = u[z + 2] as number;
    if (x <= 2 || (x === 3 && z + 3 < u.length && (u[z + 3] as number) > 3))
      malformed('emulation prevention');
  }
}

type InItem = { id: number; type: string; hidden: boolean };
type Extent = { from: number; to: number };
type Assoc = { index: number; essential: boolean };
/**
 * An item's associations where its `ipma` entry lists them, read again at each use rather than held
 * as an object each: 4,096 items with 32 associations each would otherwise be 131,072 objects.
 */
type AssocList = { at: number; count: number; wide: boolean };

/** An item's associations, read from its `ipma` entry (index 0, no property, skipped). */
function* associations(b: Uint8Array, list: AssocList | undefined): Generator<Assoc> {
  if (list === undefined) return;
  for (let a = 0, p = list.at; a < list.count; a++, p += list.wide ? 2 : 1) {
    const raw = list.wide ? u16be(b, p) : (b[p] as number);
    const index = raw & (list.wide ? 0x7fff : 0x7f);
    if (index !== 0) yield { index, essential: (raw & (list.wide ? 0x8000 : 0x80)) !== 0 };
  }
}

/** Everything of the input's `meta` the cleaner reads. */
function parseInput(b: Uint8Array) {
  const top = boxes(b, 0, b.length, true);
  const ftyp = top[0];
  if (ftyp === undefined || ftyp.type !== 'ftyp' || ftyp.end - ftyp.payload < 8) malformed('ftyp');
  if (ftyp.end - ftyp.start > MAX_FTYP) malformed('ftyp too large');
  const major = fourcc(b, ftyp.payload);
  if (OTHER_MAJOR_BRANDS.has(major)) unsupported('a sequence or a layered stream');
  const brands = new Set([major]);
  const compatible = new Set<string>();
  for (let k = ftyp.payload + 8; k + 4 <= ftyp.end; k += 4) {
    brands.add(fourcc(b, k));
    compatible.add(fourcc(b, k));
  }
  if (![...brands].some((x) => BRANDS.has(x))) unsupported('not a still HEVC picture');
  if (top.some((x) => x.type === 'moov')) unsupported('an image sequence or a Live Photo');
  const metas = top.filter((x) => x.type === 'meta');
  if (metas.length !== 1) malformed('meta');
  const meta = metas[0] as Box;
  // A `meta` of another version is one libheif refuses: its layout is not this one.
  if (b[meta.payload] !== 0) malformed('meta version');
  const kids = boxes(b, meta.payload + 4, meta.end);
  const one = (type: string, where: RefusalWhere) => {
    const found = kids.filter((k) => k.type === type);
    if (found.length !== 1) malformed(where);
    return found[0] as Box;
  };
  const hdlr = one('hdlr', 'one hdlr');
  if (fourcc(b, hdlr.payload + 8) !== 'pict') malformed('handler');
  const pitm = one('pitm', 'one pitm');
  const primary = b[pitm.payload] === 0 ? u16be(b, pitm.payload + 4) : u32be(b, pitm.payload + 4);
  const idats = kids.filter((k) => k.type === 'idat');
  if (idats.length > 1) malformed('idat');
  const idat = idats[0] ?? null;
  const mdats = top.filter((x) => x.type === 'mdat');
  if (mdats.length > MAX_MDATS) malformed('too many mdat boxes');

  // Items.
  const items = new Map<number, InItem>();
  {
    const iinf = one('iinf', 'one iinf');
    const v = b[iinf.payload] as number;
    // Exactly its count of `infe` boxes and nothing else: libheif reads the count's boxes and no
    // more, so an item past it, or a box of another kind among them, would be another list to it.
    const count = v === 0 ? u16be(b, iinf.payload + 4) : u32be(b, iinf.payload + 4);
    const entries = boxes(b, iinf.payload + 4 + (v === 0 ? 2 : 4), iinf.end);
    if (entries.length !== count || entries.some((e) => e.type !== 'infe'))
      malformed('iinf entries');
    for (const infe of entries) {
      const iv = b[infe.payload] as number;
      // Versions 2 and 3 are the item's layout this reads; a later one may not be.
      if (iv < 2 || iv > 3) malformed('infe version');
      let p = infe.payload + 4;
      const id = iv === 2 ? u16be(b, p) : u32be(b, p);
      p += iv === 2 ? 2 : 4;
      const protection = u16be(b, p);
      p += 2;
      const type = fourcc(b, p);
      checkType(type);
      if (type === 'mime') checkContentType(b, p + 4, infe.end);
      if (items.has(id)) malformed('duplicate item');
      if (protection !== 0 && (id === primary || type === 'hvc1')) unsupported('a protected item');
      items.set(id, { id, type, hidden: ((b[infe.payload + 3] as number) & 1) === 1 });
    }
  }

  // Extents, in absolute file offsets. One of length zero runs to the end of its data (ISO/IEC
  // 14496-12 8.11.3.3): skipped, and its item noted, to be refused below if the cleaner keeps it.
  // Nikon writes one for an empty XMP item.
  const extents = new Map<number, Extent[]>();
  const openEnded = new Set<number>();
  {
    const iloc = one('iloc', 'one iloc');
    const v = b[iloc.payload] as number;
    if (v > 2) malformed('iloc version');
    let p = iloc.payload + 4;
    const s1 = b[p] as number;
    const s2 = b[p + 1] as number;
    p += 2;
    const offSize = s1 >> 4;
    const lenSize = s1 & 15;
    const baseSize = s2 >> 4;
    const idxSize = v >= 1 ? s2 & 15 : 0;
    const sized = (at: number, size: number) =>
      size === 0
        ? 0
        : size === 4
          ? u32be(b, at)
          : size === 8
            ? u64be(b, at)
            : malformed('iloc field');
    const count = v < 2 ? u16be(b, p) : u32be(b, p);
    p += v < 2 ? 2 : 4;
    if (count > MAX_BOXES) malformed('iloc count');
    let extentCount = 0;
    for (let k = 0; k < count; k++) {
      const id = v < 2 ? u16be(b, p) : u32be(b, p);
      p += v < 2 ? 2 : 4;
      let method = 0;
      if (v >= 1) {
        method = u16be(b, p) & 15;
        p += 2;
      }
      if (u16be(b, p) !== 0) malformed('external data');
      p += 2;
      const base = sized(p, baseSize);
      p += baseSize;
      const n = u16be(b, p);
      p += 2;
      const list: Extent[] = [];
      for (let e = 0; e < n; e++) {
        sized(p, idxSize); // extent_index: 0, 4 or 8 bytes, as the other fields
        p += idxSize;
        const off = sized(p, offSize);
        p += offSize;
        const len = sized(p, lenSize);
        p += lenSize;
        if (++extentCount > MAX_EXTENTS) malformed('too many extents');
        if (len === 0) {
          openEnded.add(id);
          continue;
        }
        let from: number;
        if (method === 0) from = base + off;
        else if (method === 1 && idat !== null) from = idat.payload + base + off;
        else return malformed('iloc construction');
        const to = from + len;
        const inside = (x: Box) => from >= x.payload && to <= x.end;
        if (!(method === 1 ? inside(idat as Box) : mdats.some(inside)))
          malformed('extent outside data');
        list.push({ from, to });
      }
      if (p > iloc.end) malformed('iloc past its box');
      if (extents.has(id)) malformed('item located twice');
      extents.set(id, list);
    }
  }

  // References: `dimg` from the primary, the only list kept, and the auxiliary images of the primary
  // and its tiles (`auxl`: each must be of a kind that is safe to drop, below); every other is read
  // past, not built. A reference from a kept item but a grid's to its tiles is refused: no encoder
  // writes one, and a decoder may draw the picture by it (premultiplied by another, `prem`).
  let dimg: number[] = [];
  const auxiliary = new Set<number>();
  // The first `Exif` item that describes the primary (`cdsc`): read for its facts, never kept.
  let exif: number | null = null;
  // Every `Exif` item, whatever it describes, and whether it describes the primary and anything but
  // the primary and its tone maps: read for an orientation ImageIO may turn a picture by (at most the
  // items, each read once).
  const exifs = new Map<number, { primary: boolean; elsewhere: boolean }>();
  for (const [id, item] of items) {
    if (item.type === 'Exif') exifs.set(id, { primary: false, elsewhere: false });
  }
  // Tone-map items whose every `dimg` list starts with the primary (`based`), and those with one
  // that doesn't (`other`): an HDR rendition of the primary, or of another picture.
  const based = new Set<number>();
  const other = new Set<number>();
  const irefs = kids.filter((k) => k.type === 'iref');
  if (irefs.length > 1) malformed('two iref boxes');
  const iref = irefs[0];
  if (iref !== undefined) {
    const wide = b[iref.payload] !== 0;
    const size = wide ? 4 : 2;
    let sawTiles = false;
    const refs = boxes(b, iref.payload + 4, iref.end);
    const auxl: { from: number; p: number; n: number }[] = [];
    const fromOf = (r: Box) => (wide ? u32be(b, r.payload) : u16be(b, r.payload));
    // (A primary of a kind not kept, an overlay's `dimg` and all, is refused for its kind, below.)
    const kind = items.get(primary)?.type;
    for (const r of refs) {
      let p = r.payload;
      const from = fromOf(r);
      if (from === primary && (kind === 'hvc1' || (kind === 'grid' && r.type !== 'dimg'))) {
        unsupported('a reference from the primary');
      }
      p += size;
      const n = u16be(b, p);
      p += 2;
      if (p + n * size > r.end) malformed('iref past its box');
      const to = (k: number) => (wide ? u32be(b, p + k * size) : u16be(b, p + k * size));
      if (r.type === 'dimg' && from === primary) {
        if (sawTiles) malformed('two tile lists');
        if (n > MAX_TILES) malformed('too many tiles');
        sawTiles = true;
        dimg = [];
        for (let k = 0; k < n; k++) dimg.push(to(k));
      } else if (r.type === 'dimg' && items.get(from)?.type === 'tmap') {
        (n > 0 && to(0) === primary ? based : other).add(from);
      } else if (r.type === 'cdsc' && items.get(from)?.type === 'Exif') {
        const links = exifs.get(from) as { primary: boolean; elsewhere: boolean };
        for (let k = 0; k < n; k++) {
          if (to(k) !== primary) {
            if (items.get(to(k))?.type !== 'tmap') links.elsewhere = true;
            continue;
          }
          if (exif === null) exif = from;
          links.primary = true;
        }
      } else if (r.type === 'auxl' && items.has(from)) {
        auxl.push({ from, p, n });
      } else if (r.type === 'thmb' && from < primary && items.get(from)?.hidden === false) {
        // A thumbnail ImageIO lists as a picture of its own, ahead of the primary, is refused. ImageIO
        // lists shown pictures in id order, so on Nokia's `MIAF004` (a 128 x 72 thumbnail, id 1002,
        // of the 1,280 x 720 primary, 1005) the image at index 0 is the thumbnail, and a reader of
        // index 0 shows it. At the primary's index ImageIO's full decode draws the primary, but its
        // thumbnail API (`kCGImageSourceCreateThumbnailFromImageAlways`) and `sips` return the
        // primary's picture scaled to the lower picture's size: on `MIAF004`, whose thumbnail is a
        // downscale of its primary, that read as the thumbnail drawn. Probed one change at a time:
        // the order of `iinf`, `iloc`, `ipma` and `iref` changes nothing; a hidden thumbnail, one with
        // a higher id than its item's, or one of an item that isn't there is not listed below the
        // primary. A shown picture below the primary with no reference at all has the same effect
        // and is kept: it is dropped, and the cleaned file holds the primary alone.
        for (let k = 0; k < n; k++) {
          if (to(k) >= from && items.has(to(k)))
            unsupported('a thumbnail listed ahead of the primary');
        }
      }
    }
    // Once the tiles are known (at most MAX_BOXES references, each read by its own length).
    const tiles = new Set(dimg);
    for (const r of refs) if (tiles.has(fromOf(r))) unsupported('a reference from a tile');
    const pictures = new Set([primary, ...dimg]);
    // A reference of a kind the cleaner doesn't read (premultiplied by, `prem`; a base, `base`;
    // any other) to the picture or a tile may tell a viewer how to draw it: refused, as none of the
    // reviews' real files holds one.
    for (const r of refs) {
      if (KNOWN_REFERENCES.has(r.type)) continue;
      const n = u16be(b, r.payload + size);
      for (let k = 0; k < n; k++) {
        const at = r.payload + size + 2 + k * size;
        if (pictures.has(wide ? u32be(b, at) : u16be(b, at))) {
          unsupported('a reference of another kind to the picture');
        }
      }
    }
    for (const { from, p, n } of auxl) {
      for (let k = 0; k < n; k++) {
        if (pictures.has(wide ? u32be(b, p + k * size) : u16be(b, p + k * size)))
          auxiliary.add(from);
      }
    }
  }

  // Entity groups (`grpl`), each a list of items. An alternative group (`altr`) names pictures a
  // viewer picks one of, the first it can show: ImageIO shows the first, so a picture named before
  // the primary would be shown in its place. Only an HDR rendition of the primary itself (a tone
  // map whose base is the primary, Apple's and Google's gain-map photos) may come first: the cleaned
  // file holds no tone map, and the viewer shows the primary. Every other group — a stereo pair
  // (`ster`), another `altr`, any kind — is dropped with the items it names: the cleaned file holds
  // no `grpl`, and nothing for a viewer to pick but the primary.
  const grpls = kids.filter((k) => k.type === 'grpl');
  if (grpls.length > 1) malformed('two grpl boxes');
  for (const g of grpls.length === 1
    ? boxes(b, (grpls[0] as Box).payload, (grpls[0] as Box).end)
    : []) {
    if (g.payload + 12 > g.end) malformed('an entity group');
    const n = u32be(b, g.payload + 8);
    if (g.payload + 12 + 4 * n > g.end) malformed('an entity group');
    if (g.type !== 'altr') continue;
    const ids = (k: number) => u32be(b, g.payload + 12 + 4 * k);
    let at = 0;
    while (at < n && ids(at) !== primary) at++;
    // A group the primary isn't in names only items the cleaner drops.
    for (let k = 0; at < n && k < at; k++) {
      if (!based.has(ids(k)) || other.has(ids(k))) {
        unsupported('a picture shown in place of the primary');
      }
    }
  }

  // An item the cleaner keeps has every byte where its extents say.
  for (const id of [primary, ...dimg]) if (openEnded.has(id)) malformed('open-ended extent');

  // Properties and their associations: an item's at most once across every `ipma` (ISO/IEC
  // 23008-12 9.3.1), and kept only for the items the cleaner keeps.
  const iprp = one('iprp', 'one iprp');
  const iprpKids = boxes(b, iprp.payload, iprp.end);
  const ipco = iprpKids.filter((k) => k.type === 'ipco');
  if (ipco.length !== 1) malformed('ipco');
  const properties = boxes(b, (ipco[0] as Box).payload, (ipco[0] as Box).end);
  for (const x of properties)
    if (x.type === 'colr' && x.payload + 4 <= x.end) checkType(fourcc(b, x.payload));
  const keep = new Set([primary, ...dimg, ...auxiliary]);
  const associated = new Set<number>();
  const assoc = new Map<number, AssocList>();
  const ipmas = iprpKids.filter((k) => k.type === 'ipma');
  if (ipmas.length > MAX_IPMA_BOXES) malformed('too many ipma boxes');
  // Every entry of every `ipma` is a declared item, once: their sum is at most the items.
  let entries = 0;
  for (const ipma of ipmas) {
    const v = b[ipma.payload] as number;
    const wide = ((b[ipma.payload + 3] as number) & 1) === 1;
    let p = ipma.payload + 4;
    const n = u32be(b, p);
    p += 4;
    entries += n;
    if (entries > MAX_BOXES) malformed('ipma count');
    for (let k = 0; k < n; k++) {
      const id = v < 1 ? u16be(b, p) : u32be(b, p);
      p += v < 1 ? 2 : 4;
      if (!items.has(id)) malformed('an association for no item');
      if (associated.has(id)) malformed('an item associated twice');
      associated.add(id);
      const count = b[p] as number;
      p += 1;
      if (count > MAX_ASSOCIATIONS) malformed('too many associations');
      const list = { at: p, count, wide };
      for (let a = 0; a < count; a++) {
        const raw = wide ? u16be(b, p) : (b[p] as number);
        p += wide ? 2 : 1;
        if ((raw & (wide ? 0x7fff : 0x7f)) > properties.length) malformed('property index');
      }
      if (p > ipma.end) malformed('ipma past its box');
      if (keep.has(id)) assoc.set(id, list);
    }
  }
  // An EXIF item with an extent of unknown length is not read, for facts or an orientation: ImageIO
  // doesn't turn a picture by one (probed).
  if (exif !== null && openEnded.has(exif)) exif = null;
  const turnable = [...exifs]
    .filter(([id]) => !openEnded.has(id))
    .map(([id, links]) => ({ id, primaryOnly: links.primary && !links.elsewhere }));
  return {
    brands,
    compatible,
    primary,
    items,
    extents,
    dimg,
    auxiliary,
    properties,
    assoc,
    exif,
    exifs: turnable,
  };
}

/**
 * A `mime` item's content type, after its name (both ended by a NUL, within the `infe`): a near miss
 * of {@link XMP_CONTENT_TYPE} — another case, white space around it, parameters after a `;` —
 * refuses the file. A name or type with no NUL before the box ends is read to the end.
 */
function checkContentType(b: Uint8Array, from: number, to: number): void {
  const fields = b.subarray(from, to);
  const start = fields.indexOf(0) + 1;
  if (start === 0) return;
  const nul = fields.indexOf(0, start);
  const end = nul < 0 ? fields.length : nul;
  if (end - start > 256) return;
  const type = String.fromCharCode(...fields.subarray(start, end));
  const bare = (type.split(';')[0] as string).trim().toLowerCase();
  if (type !== XMP_CONTENT_TYPE && bare === XMP_CONTENT_TYPE)
    malformed('a near-miss box or item type');
}

/**
 * A grid's descriptor, copied: at most its first 13 bytes, however long the item — one past the
 * longest descriptor (12), so {@link gridOf} refuses a longer one as it would the whole.
 */
function descriptorOf(b: Uint8Array, list: Extent[] | undefined): Uint8Array {
  const d = itemData(b, list);
  const out = alloc(Math.min(d.length, 13));
  eachPart(d, 0, out.length, (v, start) => out.set(v, start));
  return out;
}

/**
 * The EXIF orientation (1–8) equal to these turns and mirrors applied in order: `irot` turns
 * anticlockwise by quarter turns, and `imir` mirrors top to bottom (0) or left to right (1) — the
 * reading of ISO/IEC 23008-12:2022 ("0: the vertical direction", "1: the horizontal direction"), and
 * the one ImageIO and libheif write (`testing/fixtures/` holds ImageIO's eight). A turn is a 2 x 2
 * matrix on the stored picture's (x, y), y down; each EXIF value is one of the eight.
 */
function exifOrientation(ops: { type: 'irot' | 'imir'; value: number }[]): number {
  const EXIF = [
    '1,0,0,1',
    '-1,0,0,1',
    '-1,0,0,-1',
    '1,0,0,-1',
    '0,1,1,0',
    '0,-1,1,0',
    '0,-1,-1,0',
    '0,1,-1,0',
  ];
  const rot = [
    [1, 0, 0, 1],
    [0, 1, -1, 0],
    [-1, 0, 0, -1],
    [0, -1, 1, 0],
  ];
  let m = [1, 0, 0, 1];
  for (const op of ops) {
    const o =
      op.type === 'irot'
        ? (rot[op.value & 3] as number[])
        : op.value & 1
          ? [-1, 0, 0, 1]
          : [1, 0, 0, -1];
    const [a, b, c, d] = m as [number, number, number, number];
    const [p, q, r, t] = o as [number, number, number, number];
    m = [p * a + q * c, p * b + q * d, r * a + t * c, r * b + t * d];
  }
  return EXIF.indexOf(m.map((x) => x + 0).join(',')) + 1;
}

/** A grid's descriptor: version 0, its rows and columns, its output size (8 or 12 bytes). */
function gridOf(d: Uint8Array): {
  tiles: number;
  rows: number;
  columns: number;
  width: number;
  height: number;
} {
  if (d.length < 8 || d[0] !== 0 || ((d[1] as number) & ~1) !== 0) malformed('grid descriptor');
  const wide = ((d[1] as number) & 1) === 1;
  if (d.length !== (wide ? 12 : 8)) malformed('grid size');
  const rows = (d[2] as number) + 1;
  const columns = (d[3] as number) + 1;
  const width = wide ? u32be(d, 4) : u16be(d, 4);
  const height = wide ? u32be(d, 8) : u16be(d, 6);
  return { tiles: rows * columns, rows, columns, width, height };
}

/**
 * A grid's `ispe` is the output size its descriptor draws: a smaller one would leave the rest of the
 * grid unseen, so either side's mismatch is `croppedContent`. (The descriptor may still trim its
 * tiles' right and bottom, by less than a tile and under {@link MAX_GRID_TRIM} pixels:
 * {@link checkGridTiles}.)
 */
function checkGridSize(descriptor: Uint8Array, width: number, height: number): void {
  const g = gridOf(descriptor);
  if (g.width !== width || g.height !== height)
    croppedContent('a grid size other than its picture');
}

/**
 * **The most a grid may trim off its tiles' right or bottom: under 1,024 pixels an axis**, Apple's
 * largest tile edge. The tile size is the sender's choice, so "less than one tile" alone would let
 * one 4,096-pixel tile drawn at 64 x 64 keep 99.98% of its picture unseen. What honest writers trim,
 * as measured: ImageIO, in its default 512-pixel tiles, up to 511; ImageIO re-saving an iPhone 15's
 * or later photo (a resize, a crop, a quarter turn) keeps the source's 640 x 896 or 896 x 1,024
 * tiles and trims up to 892; phones and cameras writing their own photos, up to 196; libheif's
 * command-line encoder asked for 1,024-pixel tiles (`--cut-tiles 1024`), up to 724. What the cap
 * costs: a grid may keep a strip of coded picture no viewer shows under 1,024 pixels wide down its
 * right and one under 1,024 high along its bottom, each still less than one tile.
 */
export const MAX_GRID_TRIM = 1024;

/**
 * A grid's tiles, each `tile` in size, cover its output and trim less than a tile, and under
 * {@link MAX_GRID_TRIM} pixels, off it on each axis. Its columns' width past the output is coded
 * picture no viewer shows, so a whole tile or more of it (a column or row drawn nowhere), or
 * {@link MAX_GRID_TRIM} pixels or more, is `croppedContent`; less is kept, as an encoder pads its
 * last column and row. A grid its tiles don't reach is `malformed`: the format trims a grid's tiles
 * to its output, never extends them, so what a decoder draws past the last tile is its own choice.
 */
function checkGridTiles(descriptor: Uint8Array, tile: [number, number]): void {
  const g = gridOf(descriptor);
  const [w, h] = tile;
  if (g.width > g.columns * w || g.height > g.rows * h) malformed('a grid its tiles do not cover');
  const trimX = g.columns * w - g.width;
  const trimY = g.rows * h - g.height;
  if (trimX >= w || trimY >= h) croppedContent('a grid trim of a whole tile');
  if (trimX >= MAX_GRID_TRIM || trimY >= MAX_GRID_TRIM) croppedContent('a grid trim past the cap');
}

/**
 * A tile's shape: its `ispe`, its SPS's coded size and chroma format, and its configuration's
 * chroma and bit-depth fields. A grid's tiles are all one shape (ISO/IEC 23008-12's grid: its input
 * images share one width and height); a decoder lays the grid out by one tile's, so a tile of
 * another shape would be drawn cut short, over its neighbor, or not as the others are.
 */
function tileShape(picture: SpsPicture, size: [number, number], hvcc: Uint8Array): string {
  const coded = [picture.width + picture.hiddenX, picture.height + picture.hiddenY];
  const bits = [(hvcc[16] as number) & 3, (hvcc[17] as number) & 7, (hvcc[18] as number) & 7];
  return [...size, ...coded, picture.chroma, picture.separate ? 1 : 0, ...bits].join();
}

/**
 * **The one form of crop (`clap`) kept**, the form every real and encoder-written file's takes: on
 * each axis a whole number of pixels shown, over 1, at most the picture's size; an offset that is
 * a whole or half pixel, over 1 or 2 (libheif's) or 2^23 (ImageIO writes a half as 4,194,304 /
 * 8,388,608); and the aperture, centered on the picture's center moved by that offset, starting on
 * a whole pixel and lying inside the picture. Any other crop is refused (`unsupported`): a fraction,
 * a value that overflows a decoder's arithmetic, or an aperture past an edge is a crop each
 * decoder rounds or clips its own way, so the cleaner can't know what each shows. One of the form
 * that hides {@link MAX_CROP_HIDDEN} pixels or more on an axis is `croppedContent`.
 */
function checkCrop(clap: Uint8Array, width: number, height: number): void {
  const hidden = (size: number, at: number) => {
    const shown = u32be(clap, at);
    const n = u32be(clap, at + 16) | 0;
    const d = u32be(clap, at + 20);
    if (u32be(clap, at + 4) !== 1 || shown > size || (d !== 1 && d !== 2 && d !== 2 ** 23))
      unsupported('a crop of another form');
    // Twice the offset, and twice where the aperture starts: whole numbers, the start even.
    const twice = (2 * n) / d;
    const from = twice + size - shown;
    if (!Number.isInteger(twice) || from % 2 !== 0 || from < 0 || from > 2 * (size - shown))
      unsupported('a crop of another form');
    return size - shown;
  };
  if (!(hidden(width, 0) < MAX_CROP_HIDDEN) || !(hidden(height, 8) < MAX_CROP_HIDDEN)) {
    croppedContent('a crop that hides picture');
  }
}

/**
 * **The auxiliary images of a kept picture: an alpha plane refused, every other kind dropped.**
 *
 * - **An alpha plane is refused** (`unsupported`). A viewer draws it with the picture, so an editor
 *   that hid part of a photo by making it clear would see that part shown if the plane were dropped.
 *   The names are the ones decoders read as alpha: `urn:mpeg:hevc:2015:auxid:1` and
 *   `urn:mpeg:avc:2015:auxid:1` (HEIF's, for HEVC and AVC) and
 *   `urn:mpeg:mpegB:cicp:systems:auxiliary:alpha` (MPEG-B's, which MIAF and AVIF use) — libheif's
 *   three, libavif's two among them. A type is alpha when its bytes begin with one of the names,
 *   whatever follows: a NUL and a subtype, the end of the `auxC` box, or more bytes. libheif and
 *   libavif compare a type whole (to its NUL or the end of its box, for equality), but a decoder that
 *   compares only a name's length of bytes would draw `urn:mpeg:hevc:2015:auxid:1x` as alpha, and
 *   refusing a plane no decoder draws costs one refusal, where dropping one a decoder draws could
 *   show what it hid. The one exception is a digit after a name that ends in one: `auxid:10` is
 *   another id, not alpha, and no decoder reads it as alpha.
 * - **Every other kind is dropped** with the file's other items: a depth map, a portrait or semantic
 *   matte, an HDR gain map (Apple's and Samsung's), and kinds no one has named yet. A decoder
 *   ignores an auxiliary image it doesn't know, so the picture shows the same without it; and an
 *   alpha plane under a name no decoder reads as alpha is drawn by none, so it hides nothing, and
 *   dropping it shows nothing new.
 * - **An auxiliary image whose kind is unnamed is refused** (`unsupported`): one with no `auxC`, or
 *   an `auxC` too short to hold a type or whose type is empty — there is nothing to tell an alpha
 *   plane from the rest by.
 *
 * Only the first {@link MAX_AUX_TYPE} bytes of a type are read, compared as bytes: no text is made
 * of it.
 */
const ALPHA_AUX = [
  'urn:mpeg:hevc:2015:auxid:1',
  'urn:mpeg:avc:2015:auxid:1',
  'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha',
];
/** The most bytes of an auxiliary type read: past the longest alpha name and the byte after it. */
export const MAX_AUX_TYPE = 64;

/** Whether a byte (or `undefined`, past the end) is an ASCII digit. */
const isDigit = (c: number | undefined): boolean => c !== undefined && c >= 0x30 && c <= 0x39;

/** What an `auxC` payload says its image is (see {@link ALPHA_AUX}). */
function auxKind(p: Uint8Array): 'alpha' | 'unnamed' | 'other' {
  // Version and flags, then the type, ended by a NUL or by the box.
  const type = p.subarray(4, 4 + MAX_AUX_TYPE);
  meter.auxTypeBytes += type.length;
  if (type.length === 0 || type[0] === 0) return 'unnamed';
  for (const name of ALPHA_AUX) {
    if (!startsWith(type, 0, name)) continue;
    // `auxid:1` is not `auxid:10`: a digit after a name that ends in one makes another id.
    if (isDigit(name.charCodeAt(name.length - 1)) && isDigit(type[name.length])) continue;
    return 'alpha';
  }
  return 'other';
}

/**
 * The transformations a picture may carry, in the one order HEIF lets them come (ISO/IEC 23008-12
 * 6.5.1: the crop, then the turn, then the mirror) and every encoder writes them, each at most once:
 * read in that order, a crop is on the stored picture's own axes. Any other order or a repeat is
 * refused (`unsupported`) by the cleaner and the verifier alike.
 */
const TRANSFORMS = ['clap', 'irot', 'imir'];

/** **A HEIC cleaned** (see the module's head). Throws `Malformed`, `Unsupported` or `CroppedContent`. */
export function cleanHeif(b: Uint8Array): Cleaned {
  return metered(b.length, () => cleanHeifIn(b));
}

function cleanHeifIn(b: Uint8Array): Cleaned {
  const input = parseInput(b);
  const primary = input.items.get(input.primary);
  if (primary === undefined) malformed('no primary item');
  if (primary.type !== 'hvc1' && primary.type !== 'grid') unsupported('not an HEVC picture');
  // A hidden primary is shown by no viewer (ImageIO shows nothing, or another item in its place;
  // libheif refuses the file): kept, the cleaned file would show what the sender's never did.
  if (primary.hidden) unsupported('a hidden primary');
  // No auxiliary image of a kept picture is an alpha plane, or of no kind (ALPHA_AUX).
  for (const id of input.auxiliary) {
    let typed = false;
    for (const a of associations(b, input.assoc.get(id))) {
      const prop = input.properties[a.index - 1] as Box;
      if (prop.type !== 'auxC') continue;
      const kind = auxKind(b.subarray(prop.payload, prop.end));
      if (kind === 'alpha') unsupported('an alpha plane');
      if (kind === 'other') typed = true;
    }
    if (!typed) unsupported('an auxiliary image of no kind');
  }
  const isGrid = primary.type === 'grid';
  const tileIds = isGrid ? input.dimg : [];
  if (isGrid && tileIds.length === 0) malformed('a grid with no tiles');
  const keptIds = [input.primary, ...tileIds];
  if (new Set(keptIds).size !== keptIds.length) malformed('a tile twice');
  for (const id of tileIds) {
    if (input.items.get(id)?.type !== 'hvc1') unsupported('a tile we do not keep');
    // A tile not hidden is a picture of its own to ImageIO and libheif, shown whole — the grid's
    // trim with it — beside the grid: every encoder hides its tiles.
    if (input.items.get(id)?.hidden !== true) unsupported('a tile that is not hidden');
  }
  // The grid's own descriptor first: a grid whose tiles don't add up is refused before any is read.
  let grid: Uint8Array | null = null;
  if (isGrid) {
    grid = descriptorOf(b, input.extents.get(input.primary));
    if (gridOf(grid).tiles !== tileIds.length) malformed('grid and tiles disagree');
  }

  checkOverlaps(input.extents, keptIds);

  // Properties, in order of first use, each cleaned once and written once however many items share
  // it — by index, and by its cleaned bytes (tiles that each carry the same configuration share one):
  // a property that cleans to bytes already written is that one, and its own cleaned copy and box
  // are let go at once, so a file holds each distinct property once however many carry it.
  type CleanedProp = {
    type: string;
    payload: Uint8Array | null;
    out: number;
    /** A configuration's picture, from its SPS. */
    picture: SpsPicture | null;
  };
  const cleanedOf = new Map<number, CleanedProp>();
  const outOf = new Map<string, CleanedProp>();
  const profiles: { raw: Uint8Array; payload: Uint8Array | null }[] = [];
  const rawConfigs: { raw: Uint8Array; cleaned: CleanedProp }[] = [];
  let configurations = 0;
  const outProps: Uint8Array[] = [];
  const outAssoc: Assoc[][] = [];
  let width = 0;
  let height = 0;
  let clap: Uint8Array | null = null;
  const turns: { type: 'irot' | 'imir'; value: number }[] = [];
  const hvccOf = new Map<number, Uint8Array>();
  // The first tile's shape and size, every other tile's held to them.
  let shape: string | null = null;
  let tile: [number, number] | null = null;
  for (const id of keptIds) {
    const list: Assoc[] = [];
    const seen = new Set<string>();
    let size: [number, number] = [0, 0];
    let picture: SpsPicture | null = null;
    const allowed = id === input.primary ? PRIMARY_PROPS : TILE_PROPS;
    let transform = -1;
    for (const a of associations(b, input.assoc.get(id))) {
      const prop = input.properties[a.index - 1] as Box;
      const rank = TRANSFORMS.indexOf(prop.type);
      if (rank !== -1) {
        // A tile's own turn or crop would be drawn before the grid's: no encoder writes one.
        if (id !== input.primary) unsupported('a tile with a transformation');
        if (rank <= transform) unsupported('transformations out of their order');
        transform = rank;
      }
      if (!allowed.has(prop.type)) {
        // An essential property is one a viewer must apply to show the item, or refuse the item:
        // ImageIO and libheif refuse one of a kind they don't know. Dropped, it would leave a file
        // that shows what neither shows. libheif applies a scaling (`iscl`) marked essential or not.
        if (a.essential) unsupported('an essential property we do not keep');
        if (prop.type === 'iscl') unsupported('a scaling');
        continue;
      }
      // A grid is drawn from its tiles: no encoder gives it a configuration of its own, and a
      // decoder that reads one may decode by it.
      if (prop.type === 'hvcC' && id === input.primary && isGrid) {
        unsupported('a grid with a decoder configuration');
      }
      const isProfile = prop.type === 'colr' && !startsWith(b, prop.payload, 'nclx');
      const key = prop.type === 'colr' ? (isProfile ? 'colr:icc' : 'colr:nclx') : prop.type;
      // One of each kind (a profile and an `nclx` are two): of two `ispe`, ImageIO and libheif read
      // the last and the cleaner the first, so a second of any kind is refused, never chosen between.
      if (seen.has(key)) malformed('a property twice');
      seen.add(key);
      let cleaned = cleanedOf.get(a.index);
      const raw = b.subarray(prop.payload, prop.end);
      // A configuration another property holds in the same bytes is that one (libheif writes one a
      // tile): cleaned, its SPS read and its box written once. The first few distinct are held, so
      // a file of many that differ only in what cleaning drops costs a few compares each, not one
      // for every configuration before it.
      if (cleaned === undefined && prop.type === 'hvcC') {
        cleaned = rawConfigs.find((c) => {
          meter.configCompares++;
          return sameBytes(c.raw, raw);
        })?.cleaned;
        if (cleaned !== undefined) cleanedOf.set(a.index, cleaned);
      }
      if (cleaned === undefined) {
        let payload: Uint8Array | null;
        if (isProfile) {
          // A profile is rebuilt once, however many properties hold the same one.
          let profile = profiles.find((p) => sameBytes(p.raw, raw));
          if (profile === undefined) {
            if (profiles.length >= MAX_PROFILES) malformed('more than one color profile');
            profile = { raw, payload: cleanProperty(prop.type, raw) };
            profiles.push(profile);
          }
          payload = profile.payload;
        } else payload = cleanProperty(prop.type, raw);
        if (payload === null) cleaned = { type: prop.type, payload, out: 0, picture: null };
        else {
          const written = box(prop.type, [payload]);
          const same = latin1Key(written);
          const held = outOf.get(same);
          if (held !== undefined) {
            // The same bytes as one already written: that one, and these copies let go.
            release(written.length);
            if (!isProfile) release(payload.length);
            cleaned = held;
          } else {
            if (prop.type === 'hvcC' && ++configurations > MAX_CONFIGURATIONS) {
              malformed('too many decoder configurations');
            }
            outProps.push(written);
            const picture = prop.type === 'hvcC' ? hvccPicture(payload) : null;
            cleaned = { type: prop.type, payload, out: outProps.length, picture };
            outOf.set(same, cleaned);
          }
        }
        cleanedOf.set(a.index, cleaned);
        if (prop.type === 'hvcC' && rawConfigs.length < MAX_CONFIGURATIONS) {
          rawConfigs.push({ raw, cleaned });
        }
      }
      if (cleaned.payload === null) continue;
      if (prop.type === 'hvcC') {
        hvccOf.set(id, cleaned.payload);
        picture = cleaned.picture;
      }
      if (prop.type === 'ispe') size = [u32be(cleaned.payload, 4), u32be(cleaned.payload, 8)];
      if (id === input.primary) {
        if (prop.type === 'irot' || prop.type === 'imir') {
          turns.push({ type: prop.type, value: cleaned.payload[0] as number });
        } else if (prop.type === 'clap') clap = cleaned.payload;
      }
      list.push({ index: cleaned.out, essential: a.essential });
    }
    if (!seen.has('ispe')) malformed('an item with no size');
    // Each picture is the size its SPS outputs, its window an encoder's padding (`hevcSps.ts`).
    if (picture !== null) checkPicture(picture, size[0], size[1]);
    if (id === input.primary) [width, height] = size;
    else if (picture !== null) {
      const own = tileShape(picture, size, hvccOf.get(id) as Uint8Array);
      if (shape === null) [shape, tile] = [own, size];
      else if (own !== shape) malformed('tiles of different shapes');
    }
    outAssoc.push(list);
  }
  // A grid is the size its descriptor draws.
  if (grid !== null) checkGridSize(grid, width, height);
  if (grid !== null && tile !== null) checkGridTiles(grid, tile);
  if (clap !== null) checkCrop(clap, width, height);

  // The pictures' data: each one's VCL units sized first, then written once into the file itself.
  const pictureIds = isGrid ? tileIds : [input.primary];
  const sizes: number[] = [];
  for (const id of pictureIds) {
    const hvcc = hvccOf.get(id);
    if (hvcc === undefined) malformed('a picture with no configuration');
    sizes.push(vclUnits(itemData(b, input.extents.get(id)), hvcc, false));
  }
  checkExifOrientation(b, input, turns);
  if (profiles.some((p) => p.payload === null))
    checkUnmaskedColor(outProps, new Set(hvccOf.values()));
  const head = layout({
    major: input.brands.has('heic') ? 'heic' : 'heix',
    miaf: input.compatible.has('miaf'),
    grid,
    sizes,
    properties: outProps,
    assoc: outAssoc,
  });
  let total = 0;
  for (const n of sizes) total += n;
  const bytes = alloc(head.length + total);
  bytes.set(head);
  let at = head.length;
  for (const id of pictureIds) {
    const hvcc = hvccOf.get(id) as Uint8Array;
    at += vclUnits(itemData(b, input.extents.get(id)), hvcc, false, bytes, at);
  }
  return { bytes, width, height, orientation: exifOrientation(turns), exif: exifOf(b, input) };
}

/**
 * **A turn ImageIO takes from EXIF, which the cleaned file won't carry.** ImageIO turns a HEIC by
 * the orientation in an `Exif` item that describes the primary (`cdsc`) only when the primary has
 * no `irot` and no `imir` and the file's compatible brands don't name `miaf` (probed on a real
 * iPhone 7 grid and a real Galaxy S24 FE one, each changed one way at a time: adding `miaf` to the
 * iPhone's brands stopped the turn, taking it from the Samsung's started one; an `irot` of 0, an
 * `imir`, a `cdsc` taken away, an extent of unknown length, or a LONG orientation each stopped it;
 * the TIFF header's offset prefix and a major brand of `miaf` changed nothing). What it does with
 * an `Exif` item that describes anything else is not pinned down (the ninth review's iPhone 7 grid,
 * its item moved to a tile, no longer turned; on an iPhone 15 Pro grid with an `irot`, an item of 6
 * moved to a tile, a thumbnail, an auxiliary image or nothing changed none of its pixels). So in a
 * file whose brands don't name `miaf`, **every** `Exif` item is read — whatever it describes: the
 * primary, a tile, a thumbnail, an auxiliary image, a tone map, or nothing — and one naming an
 * orientation other than 1, or one the cleaner can't read (more than one extent, an offset past
 * it), refuses the file, whatever ImageIO does with it. One exception is measured, not assumed: an
 * item that describes the primary (and its tone maps, if any) and nothing else, where the primary
 * has an `irot` or `imir`, which ImageIO then ignores (nine real phones' files). An item with an
 * extent of unknown length ImageIO never reads (probed). The cleaned file holds no EXIF; with
 * `miaf`, ImageIO ignores every EXIF orientation, as the cleaned file does.
 */
function checkExifOrientation(
  b: Uint8Array,
  input: {
    compatible: Set<string>;
    exifs: { id: number; primaryOnly: boolean }[];
    extents: Map<number, Extent[]>;
  },
  turns: { type: 'irot' | 'imir'; value: number }[],
): void {
  if (input.compatible.has('miaf')) return;
  for (const { id, primaryOnly } of input.exifs) {
    if (primaryOnly && turns.length > 0) continue;
    const tiff = exifOf(b, { exif: id, extents: input.extents });
    if (tiff === null) unsupported('an orientation in EXIF');
    const o = honoredOrientation(tiff);
    if (o !== null && o !== 1) unsupported('an orientation in EXIF');
  }
}

/**
 * The color primaries and transfer characteristics ImageIO draws a HEIC by as it draws one with
 * none (probed under a dropped profile, maxdiff 0): BT.709 and sRGB, BT.709's own, and unspecified.
 */
const DRAWN_AS_NONE = new Set(['1/13', '1/1', '2/2']);

/**
 * **A color a dropped profile hid.** ImageIO draws a HEIC by its profile, and one the cleaner drops
 * (a matrix one of a kind ImageIO ignores, a lookup-table one) still stands in front of the file's
 * other color: a kept `nclx` and the SPS's VUI are drawn only where there is no profile at all
 * (probed: a printer's profile over a VUI or an `nclx` of BT.2020 and PQ shows as sRGB; without
 * it, 227/255 from that). So where
 * the cleaner drops the profile, the cleaned file shows by them: refused when a kept `nclx`, or a
 * kept configuration's SPS, names a color ImageIO draws otherwise than none (Display P3's
 * primaries with sRGB's curve: 36/255). The one real file whose profile is dropped, a
 * `pillow_heif` sample, names none (unspecified). Every SPS is read, an `nclx` before it or not;
 * one whose reference picture sets decoders read apart is refused all the same (`spsColor`).
 */
function checkUnmaskedColor(outProps: Uint8Array[], hvccs: Iterable<Uint8Array>): void {
  const named = (primaries: number, transfer: number) => {
    if (!DRAWN_AS_NONE.has(`${primaries}/${transfer}`))
      unsupported('a color a dropped profile hid');
  };
  for (const p of outProps) {
    if (startsWith(p, 4, 'colr') && startsWith(p, 8, 'nclx')) named(u16be(p, 12), u16be(p, 14));
  }
  for (const hvcc of hvccs) {
    // Every kept configuration holds its one SPS (`cleanHvcc`).
    for (const sps of hvccArrays(hvcc).get(SPS) as Uint8Array[]) {
      const color = spsColor(sps);
      // Decoders read its reference picture sets, and so its VUI, apart: no color is proven.
      if (color === 'unsure') unsupported('a color a dropped profile hid');
      if (color !== null) named(color.primaries, color.transfer);
    }
  }
}

/**
 * The TIFF block of the input's EXIF item, a view into the input, or `null`: the item in one extent,
 * past its 4-byte offset to the TIFF header (ISO/IEC 23008-12 A.2.1). Pure arithmetic on bounds the
 * parse already checked; it never throws, so it can't change a cleaning.
 */
function exifOf(b: Uint8Array, input: { exif: number | null; extents: Map<number, Extent[]> }) {
  const list = input.exif === null ? undefined : input.extents.get(input.exif);
  if (list === undefined || list.length !== 1) return null;
  const e = list[0] as Extent;
  if (e.from < 0 || e.to > b.length || e.to - e.from < 4) return null;
  const skip =
    (((b[e.from] as number) << 24) |
      ((b[e.from + 1] as number) << 16) |
      ((b[e.from + 2] as number) << 8) |
      (b[e.from + 3] as number)) >>>
    0;
  return e.from + 4 + skip <= e.to ? b.subarray(e.from + 4 + skip, e.to) : null;
}

/**
 * A property box's bytes as a string key: identical properties are written once. Only a property
 * already held to its size is keyed (the largest, a rebuilt profile or a configuration at its caps,
 * at most {@link MAX_KEYED}); past that it throws rather than make the text.
 */
export function latin1Key(b: Uint8Array): string {
  if (b.length > MAX_KEYED) malformed('a property too long to compare');
  let s = '';
  for (let i = 0; i < b.length; i += 4096) {
    s += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + 4096)));
  }
  return s;
}

/**
 * A kept item's bytes may not overlap any other item's: the overlap would outlive the item it is.
 * One sort and a sweep: each extent is checked against the farthest end of those before it.
 */
function checkOverlaps(extents: Map<number, Extent[]>, keptIds: number[]): void {
  const keptSet = new Set(keptIds);
  const all: (Extent & { kept: boolean })[] = [];
  for (const [id, list] of extents) for (const e of list) all.push({ ...e, kept: keptSet.has(id) });
  all.sort((x, y) => x.from - y.from);
  let reach = -1;
  let keptReach = -1;
  for (const e of all) {
    if ((e.kept && e.from < reach) || e.from < keptReach) malformed('overlapping item data');
    reach = Math.max(reach, e.to);
    if (e.kept) keptReach = Math.max(keptReach, e.to);
  }
}

/**
 * The canonical `ftyp` for a major brand (`heic` when any of the source's brands names `heic`,
 * else `heix`), naming `miaf` among its compatible brands exactly when the source's do: ImageIO
 * draws a HEIC with no `colr` by other colors when its brands name `miaf` (seven Nokia conformance
 * files, 6 to 25/255 apart without it, 0 with it). Those two facts of the source's `ftyp` are
 * carried, and nothing else of it.
 */
function ftypOf(major: string, miaf: boolean): Uint8Array {
  const brands = [latin1(major), be32(0), latin1('mif1'), latin1(major)];
  if (miaf) brands.push(latin1('miaf'));
  return box('ftyp', brands);
}
/** The handler box every cleaned file holds: made once, at load. */
const HDLR = fullBox('hdlr', 0, 0, [be32(0), latin1('pict'), new Uint8Array(13)]);

/**
 * The cleaned file's head laid out — `ftyp`, `meta`, and `mdat`'s header for exactly the pictures'
 * `sizes` — each box built once: `iloc`'s size doesn't depend on its offsets (fixed four-byte
 * fields), so `mdat`'s place is known before `iloc` is written.
 */
function layout(f: {
  major: string;
  miaf: boolean;
  grid: Uint8Array | null;
  sizes: number[];
  properties: Uint8Array[];
  assoc: Assoc[][];
}): Uint8Array<ArrayBuffer> {
  const isGrid = f.grid !== null;
  const pictures = f.sizes.length;
  const n = (isGrid ? 1 : 0) + pictures;
  const parts: Uint8Array[] = [be16(n)];
  for (let k = 0; k < n; k++) {
    parts.push(
      fullBox('infe', 2, k > 0 ? 1 : 0, [
        be16(k + 1),
        be16(0),
        latin1(isGrid && k === 0 ? 'grid' : 'hvc1'),
        bytesOf(0),
      ]),
    );
  }
  const iinf = fullBox('iinf', 0, 0, parts);
  let iref: Uint8Array | null = null;
  if (isGrid) {
    const refs: Uint8Array[] = [be16(1), be16(pictures)];
    for (let k = 0; k < pictures; k++) refs.push(be16(k + 2));
    iref = fullBox('iref', 0, 0, [box('dimg', refs)]);
  }
  const wide = f.properties.length > 127;
  const entries: Uint8Array[] = [be32(n)];
  f.assoc.forEach((list, k) => {
    entries.push(be16(k + 1), bytesOf(list.length));
    for (const a of list) {
      entries.push(
        wide
          ? be16((a.essential ? 0x8000 : 0) | a.index)
          : bytesOf((a.essential ? 0x80 : 0) | a.index),
      );
    }
  });
  const iprp = box('iprp', [box('ipco', f.properties), fullBox('ipma', 0, wide ? 1 : 0, entries)]);
  const idat = isGrid ? box('idat', [f.grid as Uint8Array]) : null;
  const pitm = fullBox('pitm', 0, 0, [be16(1)]);
  const ftyp = ftypOf(f.major, f.miaf);
  const ilocSize = 16 + 16 * n;
  const kids = [HDLR, pitm, iinf, ...(iref ? [iref] : []), iprp, ...(idat ? [idat] : [])];
  let metaSize = 12 + ilocSize;
  for (const k of kids) metaSize += k.length;
  let at = ftyp.length + metaSize + 8;
  let data = 0;
  const loc: Uint8Array[] = [bytesOf(0x44, 0x00), be16(n)];
  for (let k = 0; k < n; k++) {
    const gridItem = isGrid && k === 0;
    const len = gridItem ? (f.grid as Uint8Array).length : (f.sizes[isGrid ? k - 1 : k] as number);
    loc.push(
      be16(k + 1),
      be16(gridItem ? 1 : 0),
      be16(0),
      be16(1),
      be32(gridItem ? 0 : at),
      be32(len),
    );
    if (!gridItem) {
      at += len;
      data += len;
    }
  }
  if (at > 0xffffffff) malformed('too large');
  const iloc = fullBox('iloc', 1, 0, loc);
  const meta = fullBox('meta', 0, 0, [HDLR, pitm, iloc, ...kids.slice(2)]);
  return concat([ftyp, meta, be32(data + 8), latin1('mdat')]);
}

// ── The verifier ──────────────────────────────────────────────────────────────────────────────────

/** **Whether `b` is a cleaned HEIC**: `null` when it is, else the rule it broke. Never throws. */
export function verifyHeif(b: Uint8Array): string | null {
  return verdict(b, checkHeif);
}

function plainBoxes(b: Uint8Array, from: number, to: number): Box[] {
  const list = boxes(b, from, to);
  for (const x of list) {
    if (x.payload - x.start !== 8) malformed('a large or uuid box');
  }
  return list;
}

/** A full box's version and flags are exactly these. */
function expectFull(
  b: Uint8Array,
  x: Box,
  where: RefusalWhere,
  version: number,
  flags: number[] = [0],
): void {
  const f =
    ((b[x.payload + 1] as number) << 16) |
    ((b[x.payload + 2] as number) << 8) |
    (b[x.payload + 3] as number);
  if (b[x.payload] !== version || !flags.includes(f)) malformed(where);
}

/** **`b` checked as a cleaned HEIC**: throws the rule it broke. */
export function checkHeif(b: Uint8Array): void {
  const top = plainBoxes(b, 0, b.length);
  if (top.length !== 3 || top.map((x) => x.type).join() !== 'ftyp,meta,mdat')
    malformed('top-level boxes');
  const [ftyp, meta, mdat] = top as [Box, Box, Box];
  const major = fourcc(b, ftyp.payload);
  const brands = b.subarray(ftyp.start, ftyp.end);
  if (
    !BRANDS.has(major) ||
    !(sameBytes(brands, ftypOf(major, false)) || sameBytes(brands, ftypOf(major, true)))
  ) {
    malformed('ftyp');
  }
  expectFull(b, meta, 'meta version', 0);
  const kids = plainBoxes(b, meta.payload + 4, meta.end);
  const names = kids.map((k) => k.type).join();
  const isGrid = names === 'hdlr,pitm,iloc,iinf,iref,iprp,idat';
  if (!isGrid && names !== 'hdlr,pitm,iloc,iinf,iprp') malformed('meta boxes');
  const get = (type: string) => kids.find((k) => k.type === type) as Box;
  if (!sameBytes(b.subarray(get('hdlr').start, get('hdlr').end), HDLR)) malformed('hdlr');
  const pitm = get('pitm');
  expectFull(b, pitm, 'pitm version', 0);
  if (pitm.end - pitm.payload !== 6 || u16be(b, pitm.payload + 4) !== 1) malformed('pitm');

  // Items: 1…n, the primary first, names empty, no protection.
  const iinf = get('iinf');
  expectFull(b, iinf, 'iinf version', 0);
  const n = u16be(b, iinf.payload + 4);
  const infes = plainBoxes(b, iinf.payload + 6, iinf.end);
  if (n < 1 || infes.length !== n) malformed('iinf count');
  if (isGrid ? n < 2 || n - 1 > MAX_TILES : n !== 1) malformed('item count');
  infes.forEach((infe, k) => {
    const type = k === 0 && isGrid ? 'grid' : 'hvc1';
    expectFull(b, infe, 'infe version', 2, [k > 0 ? 1 : 0]);
    if (
      infe.type !== 'infe' ||
      infe.end - infe.payload !== 13 ||
      u16be(b, infe.payload + 4) !== k + 1 ||
      u16be(b, infe.payload + 6) !== 0 ||
      fourcc(b, infe.payload + 8) !== type ||
      b[infe.payload + 12] !== 0
    ) {
      malformed('infe');
    }
  });

  // The grid's tiles: every other item, in order.
  if (isGrid) {
    const iref = get('iref');
    expectFull(b, iref, 'iref version', 0);
    const refs = plainBoxes(b, iref.payload + 4, iref.end);
    const dimg = refs[0];
    if (refs.length !== 1 || dimg === undefined || dimg.type !== 'dimg') malformed('iref');
    if (dimg.end - dimg.payload !== 4 + 2 * (n - 1)) malformed('dimg size');
    if (u16be(b, dimg.payload) !== 1 || u16be(b, dimg.payload + 2) !== n - 1) malformed('dimg');
    for (let k = 0; k < n - 1; k++)
      if (u16be(b, dimg.payload + 4 + 2 * k) !== k + 2) malformed('dimg order');
  }

  // Locations: one extent each; mdat's items tile its payload exactly, the grid fills idat.
  const iloc = get('iloc');
  expectFull(b, iloc, 'iloc version', 1);
  if (
    b[iloc.payload + 4] !== 0x44 ||
    b[iloc.payload + 5] !== 0 ||
    u16be(b, iloc.payload + 6) !== n
  ) {
    malformed('iloc sizes');
  }
  if (iloc.end - iloc.payload !== 8 + 16 * n) malformed('iloc size');
  const extents: { from: number; to: number }[] = [];
  let at = mdat.payload;
  for (let k = 0; k < n; k++) {
    const e = iloc.payload + 8 + 16 * k;
    const gridItem = isGrid && k === 0;
    if (
      u16be(b, e) !== k + 1 ||
      u16be(b, e + 2) !== (gridItem ? 1 : 0) ||
      u16be(b, e + 4) !== 0 ||
      u16be(b, e + 6) !== 1
    ) {
      malformed('iloc entry');
    }
    const off = u32be(b, e + 8);
    const len = u32be(b, e + 12);
    if (len === 0) malformed('an empty extent');
    if (gridItem) {
      const idat = get('idat');
      if (off !== 0 || len !== idat.end - idat.payload) malformed('grid extent');
      extents.push({ from: idat.payload, to: idat.end });
    } else {
      if (off !== at) malformed('extents leave a gap or overlap');
      at += len;
      extents.push({ from: off, to: off + len });
    }
  }
  if (at !== mdat.end) malformed('mdat holds bytes no item uses');

  // Properties: each of an allowed type and exact form, each used; the associations by item.
  const iprp = get('iprp');
  const iprpKids = plainBoxes(b, iprp.payload, iprp.end);
  if (iprpKids.map((x) => x.type).join() !== 'ipco,ipma') malformed('iprp');
  const [ipco, ipma] = iprpKids as [Box, Box];
  const props = plainBoxes(b, ipco.payload, ipco.end);
  for (const p of props) verifyProperty(b, p);
  // The profiles and configurations within their caps, and then each property once, by its bytes:
  // the keys are of properties already held to their sizes, so they add up to under 110 KiB (a
  // profile and four configurations at their caps) and 40 bytes a property.
  const kinds = (type: string, form?: string) =>
    props.filter((x) => x.type === type && (form === undefined || startsWith(b, x.payload, form)));
  if (kinds('colr', 'prof').length > MAX_PROFILES) malformed('more than one color profile');
  if (kinds('hvcC').length > MAX_CONFIGURATIONS) malformed('too many decoder configurations');
  const distinct = new Set(props.map((x) => latin1Key(b.subarray(x.start, x.end))));
  if (distinct.size !== props.length) malformed('a property written twice');
  const wide = props.length > 127;
  expectFull(b, ipma, 'ipma version', 0, [wide ? 1 : 0]);
  let p = ipma.payload + 4;
  if (u32be(b, p) !== n) malformed('ipma count');
  p += 4;
  const used = new Set<number>();
  const hvccs: Uint8Array[] = [];
  const sizes: [number, number][] = [];
  const pictures = new Map<number, SpsPicture>();
  const pictureOf: SpsPicture[] = [];
  let crop: Uint8Array | null = null;
  for (let k = 0; k < n; k++) {
    if (u16be(b, p) !== k + 1) malformed('ipma order');
    const count = b[p + 2] as number;
    p += 3;
    const types: string[] = [];
    const indexes = new Set<number>();
    let transform = -1;
    for (let a = 0; a < count; a++) {
      const raw = wide ? u16be(b, p) : (b[p] as number);
      p += wide ? 2 : 1;
      const index = raw & (wide ? 0x7fff : 0x7f);
      const prop = props[index - 1];
      if (prop === undefined || indexes.has(index)) malformed('property index');
      indexes.add(index);
      used.add(index);
      const rank = TRANSFORMS.indexOf(prop.type);
      if (rank !== -1) {
        if (rank <= transform) unsupported('transformations out of their order');
        transform = rank;
      }
      const key = prop.type === 'colr' ? `colr:${fourcc(b, prop.payload)}` : prop.type;
      if (types.includes(key)) malformed('a property twice');
      types.push(key);
      const allowed = k === 0 ? PRIMARY_PROPS : TILE_PROPS;
      if (!allowed.has(prop.type)) malformed('a property this item never carries');
      if (prop.type === 'hvcC') {
        hvccs[k] = b.subarray(prop.payload, prop.end);
        // Each configuration's SPS read once, however many tiles share it.
        let picture = pictures.get(index);
        if (picture === undefined) {
          picture = hvccPicture(hvccs[k] as Uint8Array);
          pictures.set(index, picture);
        }
        pictureOf[k] = picture;
      }
      if (prop.type === 'ispe') sizes[k] = [u32be(b, prop.payload + 4), u32be(b, prop.payload + 8)];
      if (k === 0 && prop.type === 'clap') crop = b.subarray(prop.payload, prop.end);
    }
    const picture = !(isGrid && k === 0);
    if (
      !types.includes('ispe') ||
      (picture && !types.includes('hvcC')) ||
      (!picture && types.includes('hvcC'))
    ) {
      malformed('an item without its required properties');
    }
  }
  if (p !== ipma.end) malformed('ipma size');
  if (used.size !== props.length) malformed('a property nobody uses');
  // Every picture the size its SPS outputs, and a grid the size its descriptor draws.
  for (let k = isGrid ? 1 : 0; k < n; k++) {
    const [w, h] = sizes[k] as [number, number];
    checkPicture(pictureOf[k] as SpsPicture, w, h);
    if (
      k > 1 &&
      tileShape(pictureOf[k] as SpsPicture, [w, h], hvccs[k] as Uint8Array) !==
        tileShape(pictureOf[1] as SpsPicture, sizes[1] as [number, number], hvccs[1] as Uint8Array)
    ) {
      malformed('tiles of different shapes');
    }
  }
  const [width, height] = sizes[0] as [number, number];
  if (crop !== null) checkCrop(crop, width, height);

  // The data: the grid's descriptor, and every picture's units, VCL only, adding up exactly.
  if (isGrid) {
    const g = extents[0] as { from: number; to: number };
    const descriptor = b.subarray(g.from, g.to);
    if (gridOf(descriptor).tiles !== n - 1) malformed('grid and tiles disagree');
    checkGridSize(descriptor, width, height);
    checkGridTiles(descriptor, sizes[1] as [number, number]);
  }
  for (let k = isGrid ? 1 : 0; k < n; k++) {
    const e = extents[k] as { from: number; to: number };
    const hvcc = hvccs[k] as Uint8Array;
    vclUnits(itemData(b, [e]), hvcc, true);
  }
}

function verifyProperty(b: Uint8Array, x: Box): void {
  if (!PROPERTY_TYPES.has(x.type)) malformed('a property a cleaned file never holds');
  const p = b.subarray(x.payload, x.end);
  if (x.type === 'colr' && startsWith(p, 0, 'prof')) {
    if (!isRebuiltIcc(p.subarray(4))) malformed('colr profile');
    return;
  }
  if (x.type === 'colr' && !startsWith(p, 0, 'nclx')) malformed('colr type');
  if (x.type === 'hvcC') {
    const arrays = hvccArrays(p);
    if (p[22] !== 3 || arrays.size !== 3 || [VPS, SPS, PPS].some((t) => !arrays.has(t)))
      malformed('hvcC arrays');
    if (!sameBytes(cleanHvcc(p), p)) malformed('hvcC form');
    return;
  }
  // The fixed-size and `pixi` checks throw; what passes them is written back as it was.
  cleanProperty(x.type, p);
}
