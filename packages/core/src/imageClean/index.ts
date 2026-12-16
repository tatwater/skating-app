/**
 * **An image a person sent, cleaned of its hidden details or refused** (B06-6, D433): shared by every
 * path that takes a photo from outside. A photo's metadata can carry where it was taken, so an image
 * is kept only once every metadata carrier is gone — and only when a verifier, a second pass over
 * the exact bytes the cleaner wrote, finds them in the form an allow-list grammar names and nothing
 * else.
 *
 * **What the rules are for.** They remove the hidden details, and the hidden picture, that honest
 * writers — cameras, phones, editors — leave in a file; and they refuse a file that the decoders
 * compared, Apple's ImageIO and libheif, are known to show otherwise than the rules read it. A file
 * crafted against a decoder not compared may still show something different, and the lists below
 * are what the reviews so far found, not a proof that they are complete.
 *
 * **In plain terms: what is proven, what is measured, and what is not promised.** Proven by
 * construction: a cleaned file is written, not copied — a fixed layout, the numbers the cleaner
 * read and wrote back, and the picture data it copied — and its verifier passes only a file in that
 * cleaned form, so no metadata carrier the four grammars don't name can be in it. Measured, not
 * proven: that the cleaned file shows what the original showed. That rests on ImageIO (and libheif
 * for a HEIC) decoding each original and its cleaned file side by side: the 1,183 files of
 * `testing/realFiles.md` (phones', cameras' and libraries' output, and Nokia's HEIF conformance
 * files, a family of their own), and the reviews' reproducers and probes, a row each in
 * `testing/README.md`; and where the cleaner recognizes something by its exact form, a near miss of
 * that form is refused rather than trusted to be ignored. Not promised: that a decoder never
 * compared shows the cleaned file as the original; that the differences named below (a dropped gain
 * map, a dropped lookup-table profile, a JPEG's EXIF white point and primaries left out, Apple's
 * Display P3 or BT.2020 profile rebuilt on a cropped or odd-sized HEIC, a HEIC's dropped thumbnail
 * whose picture differs from its primary's) look alike; or that the
 * picture, and the numbers kept to draw it, carry nothing the sender chose.
 *
 * - {@link sniffImage}: what the bytes are, from their magic bytes and container — never the type
 *   they were sent as or the file's name.
 * - {@link cleanImage}: the cleaned bytes, or why not. It returns `ok` only when
 *   {@link verifyCleanImage} passes on its own output, the type is unchanged, and the output is no
 *   larger than the input plus {@link MAX_CLEAN_GROWTH}.
 *
 * Container-level only: no pixel is decoded or re-encoded. The compressed picture is copied as it
 * is — a JPEG's scans, a PNG's IDAT run, a WebP's image chunks, a HEIC's slices (the other units
 * among them dropped) — so it decodes to the pixels that were sent, save where the list below says.
 * Each format's module says what it keeps, rebuilds and drops, and its verifier's grammar: `jpeg.ts`,
 * `png.ts`, `webp.ts`, `heif.ts`. Pure, no I/O, `Uint8Array` in and out, runnable in Convex's
 * default runtime; never throws. One call holds at most {@link MEMORY_BUDGET} of typed arrays, the
 * input and output included, and inflates, rebuilds and reads at most {@link WORK_BUDGET} (`bytes.ts`).
 *
 * **What it asks of its caller: memory** (a contract). At its peak a call holds at most
 * {@link MEMORY_BUDGET}, 40 MiB, of typed arrays — the input it was passed, the output it writes
 * and every buffer between, charged to one account, and a call that would pass it refused
 * (`tooLarge`); only a progressive JPEG's coefficient bits come near it, and every other call holds
 * the input, the output and at most 2 MiB besides (`bytes.ts`; a HEIC picture in several extents is
 * read where it lies, never joined) — and, measured in the attack corpus's bounded child, at most
 * 17.6 MiB of V8 heap, Node's own baseline included (the most with every HEIC list at its cap: 16.7
 * to 17.6 MiB over five runs, as the collector's timing and the machine's load move it). It assumes
 * the caller holds the input once, as the `Uint8Array` it passes (no second copy, such as the
 * buffer it was read into, alive beside it), and takes the output, a new buffer of at most the
 * input's length plus {@link MAX_CLEAN_GROWTH}, as the one copy it keeps. So the smallest runtime
 * it fits is 64 MiB — the 40 MiB of typed arrays and the 24 MiB heap the corpus holds each case to
 * — with nothing else held: a Convex action's. Every further copy the caller holds of a 10 MiB
 * input or output needs a runtime 10 MiB larger.
 *
 * **The answers**, from who refused and why:
 *
 *     ok              the cleaner wrote it, the verifier passed it, its type unchanged, its size at
 *                     most the input's plus MAX_CLEAN_GROWTH
 *     notAnImage      the bytes are none of the four kinds (the sniffer: an SVG, a PDF, an AVIF)
 *     unsupported     one of the four, of a kind not kept: an animated PNG or WebP; an arithmetic,
 *                     lossless, hierarchical or 12-bit JPEG, or an Adobe transform libjpeg doesn't
 *                     name; a HEIC sequence or Live Photo, a layered or multi-view stream, a
 *                     primary that isn't HEVC or is hidden, a tile that isn't hidden, a protected
 *                     item, an alpha plane or an auxiliary image whose kind is unnamed, a picture
 *                     grouped to show in the primary's place, a thumbnail listed ahead of the
 *                     primary, a reference from the primary or a
 *                     tile or of a kind not read to either, a grid's own configuration, an essential property of a kind not kept, a
 *                     scaling, a color of another kind, pixels that aren't square, a crop of a form
 *                     encoders don't write, unit lengths under 4 bytes, a unit or SEI message in a
 *                     picture a decoder may act on, or transformations out of their one order,
 *                     twice, or on a tile
 *     malformed       a fault in the file: a rule of its format broken, a count past its cap (the
 *                     cleaner's refusal), or a fault in bytes the cleaner copied that only the
 *                     verifier reads — a scan that doesn't decode, image data that doesn't inflate
 *                     to its size (a `DataFault` from either)
 *     croppedContent  a HEIC whose crop or SPS conformance window hides MAX_CROP_HIDDEN pixels or
 *                     more on an axis, whose grid's trim is a whole tile or MAX_GRID_TRIM pixels or
 *                     more, or whose picture's, tile's or grid's ispe isn't the size the picture
 *                     decodes to
 *     tooLarge        over MAX_IMAGE_BYTES; a JPEG over MAX_JPEG_PIXELS; a progressive JPEG whose
 *                     coefficient bits don't fit the memory budget; a PNG whose data inflates past
 *                     MAX_PNG_INFLATED; a call past either budget (a `TooLarge` from either side)
 *     notProven       the cleaner failed in a way no file should make it (a bug, a runtime limit),
 *                     wrote output too large or of another type, or wrote a file the verifier
 *                     refused by a rule of the cleaned form (the cleaner should have kept to it)
 *
 * Each refusal also says which rule refused it: `detail`, one code of a closed list
 * ({@link IMAGE_CLEAN_DETAILS}, `details.ts`), never anything made of the file's bytes.
 *
 * **How far the verifier is from the cleaner.** It reads the output afresh, against a grammar of what
 * a cleaned file may hold rather than a list of what to remove, so a carrier the cleaner never heard
 * of is refused, not missed. But it is not independent code. It shares with the cleaner the byte
 * readers and the segment, chunk and box walkers (`bytes.ts`, each format's own), the PNG header and
 * chunk-size rules, the JPEG table and frame readers, the HEIC unit walker, grid reader and crop rule;
 * and two of its checks are the cleaner's own rebuild run again and compared — a color profile is
 * right when rebuilding it gives it back (`icc.ts`), and a HEIC `hvcC` when cleaning it does. A bug
 * in any of those is the same bug on both sides, and the verifier cannot see it. Where the two do
 * differ: the JPEG scans are decoded and the PNG data inflated by the verifier alone, and the
 * orientation block, the stored profile chunk and every layout rule are checked on their own terms.
 *
 * **What it returns beside the picture** (the founder's ruling of 2026-12-14). A kept image comes
 * with `facts`: when and where the input's EXIF says the photo was taken (`exifFacts.ts`), read from
 * the block the format's cleaner already found, once the cleaned file has passed its verifier. They
 * are the file's claims, chosen by whoever made the file — a camera's clock and GPS, or a few lines
 * of anyone's code — and evidence of nothing but what the file says. Each is absent unless well
 * formed; XMP and IPTC are not read. The cleaned bytes hold neither: what is kept and what the
 * verifier accepts are as they were, and the reader can't change an answer (whatever it throws
 * reads as no facts). Each caller decides which facts it stores.
 *
 * **What this does not promise.**
 *
 * - **That nothing the sender chose survives.** What is copied as it is can hold any bytes the
 *   sender chose: the pixels, and the numbers kept to draw them — a JPEG's frame and scan headers,
 *   the quantization tables its frame names and its scans latch, the Huffman tables its scans
 *   select and its restart interval; a PNG's header, palette, transparency and color and display
 *   chunks; a WebP's image and alpha chunks; a HEIC's `hvcC` profile, tier and level numbers (12
 *   bytes), its fixed-size properties, its slices, and its parameter sets (up to 20,736 bytes a
 *   configuration — a VPS of 256 bytes, an SPS of 4,096 and four PPS of 4,096 each: room for full
 *   scaling lists, `heif.ts` — and four configurations, so up to 82,944 bytes a file; every one of
 *   those units is held to its 2-byte header's fixed values and its escaping rule, and past that a
 *   VPS is not read at all, an SPS's profile, tier and level and its sub-layers' profiles are read
 *   past and never constrained, its fields after its conformance window are read only where a
 *   profile is dropped, for the color its VUI names, and a PPS is not read at all); and every
 *   rebuilt profile's primaries and tone curves (up to about 24 KiB of 16-bit values no rule
 *   constrains). Smaller ones besides, not counted here: a JFIF header's
 *   units and density (5 bytes) and a JPEG Adobe segment's transform value; the padding bits (up to
 *   7) that end each of a JPEG scan's restart intervals; how a PNG's deflate stream is cut into
 *   blocks and how each dynamic block codes its tables, its zlib header's level and window fields
 *   and the padding bits of its last byte, and where its IDAT chunks split; and a HEIC's essential
 *   bit on each property association and the associations' order. What it promises is narrower:
 *   nothing a reader shows as metadata — EXIF and its GPS, XMP, IPTC, text and comments, thumbnails
 *   and previews, maker notes, names, dates — is kept in the file, in any carrier the four grammars
 *   don't name. Two facts read from that metadata, a time and a position, are returned beside the
 *   file (above); the caller decides what is stored.
 * - **That the picture itself says nothing.** A face, a street sign, a skyline, or a message hidden in
 *   the pixels is kept, as it was sent.
 * - **That no picture is kept that a viewer doesn't show.** Coded picture or bits outside what is
 *   shown are kept in the places we know of: a JPEG's (or a lossy WebP's) blocks past its right and
 *   bottom edge — up to 15 pixels in the subsamplings cameras write, 31 at JPEG's widest — where a
 *   lossless crop leaves real picture rather than an encoder's padding; a PNG's padding bits, the
 *   unused low bits of each row's last byte at a depth under 8 — at most 7 bits in every 2 bytes of
 *   image data, so up to 112 MiB of them in a 1-pixel-wide 1-bit image at the 256 MiB inflate cap,
 *   though what they carry is bounded by the 10 MiB file that holds them, compressed (not checked:
 *   reading them means undoing every row's filter, a row's buffer as large as the row and a second
 *   pass over the data); a HEIC grid's trim, a strip under 1,024 pixels wide down the grid's
 *   right and one under 1,024 pixels high along its bottom, each less than a tile (a trim of a
 *   whole tile, or of 1,024 pixels or more, is refused; ImageIO's re-saves of an iPhone's photo
 *   trim up to 892); the coded area outside a HEIC picture's or tile's
 *   conformance window, under {@link MAX_CROP_HIDDEN} pixels on each axis (an encoder's padding: a
 *   window that hides more is refused); a second picture's slices sent as more slices of an item's
 *   one picture, its first slice unmarked (`heif.ts`: a slice's address is not read); the colors
 *   under a PNG's or WebP's fully transparent pixels, which a viewer composites away (the cleaner
 *   works on containers and cannot blank a pixel, and refusing transparency would refuse
 *   screenshots); and the tones a color profile the rebuild can't read crushed out of sight: the
 *   profile is dropped and the cleaned file shows in sRGB, so a profile built to crush tones to
 *   black or white hides picture in the sender's viewer that the cleaned file shows (below). A HEIC crop (`clap`) that hides under {@link MAX_CROP_HIDDEN} pixels on each axis
 *   is kept too, so with a window the two hide up to 126 pixels of a single picture's axis. On a
 *   grid the sums are per tile, not per grid axis: the crop hides up to 63 pixels of the grid's
 *   axis, each tile's window up to 63 of that tile's, and the trim is besides. A crop that hides
 *   more is refused. A HEIC whose `ispe` is smaller (or larger) than the picture its SPS decodes
 *   to, which a viewer would draw only the top left of, is refused.
 * - **That the file decodes, or looks the same everywhere.** HEVC slices and VP8/VP8L data are
 *   never decoded, and a JPEG's scans only to their structure. A damaged WebP or HEIC can pass
 *   metadata bytes off as picture data (the property test's one exception), though never in a box,
 *   chunk or header. A color profile is rebuilt only when it is a matrix/TRC profile of a kind
 *   ImageIO draws by, or an RGB one with a `cicp` tag, which ImageIO draws by the cicp alone
 *   (`icc.ts`); a matrix profile of a kind ImageIO ignores (an RGB printer's or a link's class, a
 *   CMYK color space) is dropped, and both show the picture in sRGB. A profile holding a lookup
 *   table and no `cicp` is dropped too, whatever its class, a hybrid that also holds a matrix
 *   included, and that can differ in more than hue: ImageIO draws such a profile by its table (an
 *   RGB printer's and a link's too: 45 and 255/255 from none), so where one crushes tones the
 *   cleaned file shows picture the sender's viewer hid (the reviews' hybrids, whose tables matched
 *   their matrices: 1/255; until the ninth review Apple's v4 lookup-table profile for PQ on
 *   libheif's HDR10 files was dropped too, up to 98/255, and its cicp now keeps it). It is kept,
 *   not refused, because honest lookup-table profiles exist (print and scanner workflows, a CMYK
 *   file's SWOP profile) and refusing them would lose real images. A HEIC's dropped profile is
 *   refused, though, where it stood in front of a kept `nclx` or the SPS's VUI naming a color
 *   ImageIO draws otherwise than none: ImageIO draws by those once the profile is gone (BT.2020 and
 *   PQ: 227/255; `heif.ts`). So is a PNG's beside a `gAMA` ImageIO draws otherwise than none, which
 *   some profiles it can't draw by hide (a gamma of 1.0: 73/255; `png.ts`). Until the eighth review
 *   the printer's matrix profiles ImageIO ignores were rebuilt and drawn (up to 102/255 on a
 *   crushing one), and a hybrid was rebuilt from its matrix; a crushing matrix profile of 202 tags
 *   (its 7 color tags and 2 text tags among them) was dropped by the old 200-tag cap, and is now
 *   rebuilt. **A rebuilt profile ImageIO no longer recognizes**: ImageIO knows Apple's Display P3
 *   profile (its 536- and 548-byte versions) and its BT.2020 one by their MD5, and on a HEIC
 *   cropped by a `clap` or of odd size whose VUI names no color, with no `nclx`, it converts such a
 *   picture from YCbCr by the matrix the profile implies (BT.601's, BT.2020's). The rebuilt profile
 *   is colorimetrically the same but not the same bytes, and ImageIO converts the cleaned file by
 *   BT.709's: 29 to 52/255 off on the reviews' reproducers (51 and 52 on an honest `heif-enc`
 *   odd-sized crop of a Display P3 photo), though libheif decodes both the same
 *   (`testing/README.md`; no kept real file is of that kind). It is kept, not refused: the cleaner
 *   writes no profile's bytes it didn't build, and showing it as the original would take a table
 *   of the profiles ImageIO knows and a matrix written for each. A JPEG's EXIF white point and
 *   primaries together (`WhitePoint` and `PrimaryChromaticities`: in ImageIO's full decode the two
 *   alone draw as nothing, and a `Gamma` in the EXIF directory beside them turns them on, a
 *   picture with no profile then drawn by them (one in the first IFD, as a real file holds it,
 *   turns nothing on); without one only its thumbnail API draws by them; neither alone, nor a
 *   `Gamma` alone or beside one of them, changes either) are not carried: **the cleaned file
 *   shows such a picture as sRGB** (Adobe RGB's numbers: 85/255; five real files: 26 to 71 by the
 *   thumbnail API, 0 to 71 by the full decode). Honest cameras write
 *   them, so they are not refused; building the profile they name is owed. A HEIC's depth map and
 *   HDR gain map are dropped, and so is a JPEG's gain map (Ultra HDR's or Apple's, an MPF image
 *   after the primary one): **an HDR photo then shows in standard range**. A HEIC's thumbnail item
 *   is dropped: **where a thumbnail's picture differs from its primary's, a thumbnail view
 *   changes** — Quick Look, the Finder and ImageIO's default thumbnail API showed the thumbnail's
 *   picture for the original and show the primary's for the cleaned file, while the full decode
 *   shows the primary for both (`testing/README.md`). A JPEG's EXIF thumbnail, dropped too, is
 *   ignored by Quick Look. The HEIC rules that hold a file to what a decoder draws (its sizes, windows, crop, grid, hidden flags, groups, essential
 *   properties, pixel shape, parameter sets' headers and escaping) were compared against two
 *   decoders: Apple's ImageIO and libheif with libde265. They were not compared against FFmpeg's or
 *   Android's, so a file those read otherwise is not known to be refused. The console shows a kept
 *   HEIC through libheif in a worker, and through Safari's own decoder.
 * - **That the verifier would catch a cleaner bug in code they share** (the paragraph above).
 * - **That the picture is shown upright.** The file keeps its stored size and an orientation value
 *   (`orientation` in the result); a viewer that ignores it shows the photo on its side. A JPEG's,
 *   PNG's or WebP's orientation is read where ImageIO reads it: the first IFD's one SHORT entry
 *   (two of them, or a directory past 254 entries, refused), a PNG's ImageMagick raw EXIF profile
 *   ahead of its `eXIf` (two that differ refused), and an XMP `tiff:Orientation` that could turn the
 *   picture where EXIF gives none ImageIO honors (refused: the cleaned file holds no XMP). A
 *   resolution ImageIO shows in another pixel shape than the cleaned file (an EXIF X and Y
 *   resolution that differ, or a square one over a JFIF density or `pHYs` that doesn't) is refused.
 *   A HEIC that states its orientation only in EXIF, with no `irot` or `imir`, is turned by it in
 *   ImageIO unless its compatible brands name `miaf` (probed by changing that one brand on real
 *   files: `heif.ts`); the cleaned file holds no EXIF, so such a file whose EXIF names a turn is
 *   refused (a third-party iPhone app's real re-save is), and one with `miaf` is kept and shown as
 *   stored, as ImageIO shows its original.
 * - **That every honest file is kept.** The kinds `unsupported` names are refused, alpha and all.
 *   Honest refusals, named as such: six of Pillow's test JPEGs whose EXIF resolution is one axis
 *   alone or not a pair of equal rationals (`exif_gps.jpg` gives X alone, `iptc_roundUp.jpg`
 *   unequal numbers, the other four an axis of another type or none), refused
 *   (`exif.resolutionImageIoShowsOtherwise`) though one axis alone changes nothing in ImageIO —
 *   keeping that shape is owed; and a PNG's XMP in a `tEXt` or `zTXt` chunk (libvips's
 *   `rotation/0.png`, a `zTXt`), which ImageIO ignores, refused (`png.nearMissChunkName`) as a near
 *   miss of the `iTXt` that carries XMP — dropping it is owed.
 *   A HEIC that ImageIO wrote as a single picture under 97 pixels wide is `croppedContent`: Apple's
 *   encoder codes a picture at least 160 pixels wide and hides the rest in its conformance window.
 *   A tall, narrow one is written as a grid instead, and kept: of 512-pixel tiles when ImageIO
 *   encodes a new picture (50 x 4,000 is kept), and of the source's 640 x 896 or 896 x 1,024 tiles
 *   when it re-saves an iPhone 15's or later photo (`testing/README.md`).
 *   Past a size cap the answer is `tooLarge`: a file over 10 MiB, a JPEG over 80 MP, a progressive
 *   JPEG whose coefficient bits don't fit what the memory budget leaves beside twice its size (a
 *   10 MB file has room for 48 MP at 4:4:4; at 10 MiB, about 50 MP at 4:4:4, 37 MP in CMYK), a PNG
 *   whose data inflates past 256 MiB, or whose text the cleaner reads inflates past 4 MiB in all
 *   (`MAX_TEXT_INFLATED`: every packet and raw profile together, and a color profile's bytes past
 *   its MiB). Past a count cap it is `malformed`: more than 1,024 tiles in a HEIC grid, 4,096
 *   boxes in a list, locations in an `iloc` or extents in all, an `ftyp` over
 *   4,096 bytes, 32 properties on an item, 1,024 units in an item or 64 in a decoder configuration,
 *   4 `ipma` boxes, 16 `mdat` boxes, 4 distinct decoder configurations, one color profile, one VPS
 *   or SPS or 4 PPS in a configuration, or a parameter set longer than 256, 4,096 or 4,096 bytes
 *   (VPS, SPS, PPS); more than 1,024 JPEG table definitions or 255 profile chunks, more scans than
 *   64 a component plus 8, or scans that visit more than 24 million blocks in all
 *   (`MAX_SCAN_VISITS`); more than 4,096 dynamic deflate blocks in a stream and one more for every
 *   16,384 bytes it writes (`MAX_DYNAMIC_BLOCKS`: 23 times the most any real PNG holds); more than
 *   1,024 WebP chunks. A HEIC extent of
 *   length zero, which runs to the end of its data, is refused on an item the cleaner keeps and
 *   skipped on one it drops (Nikon writes one for an empty XMP item), counted against the extent
 *   cap either way. An
 *   auxiliary image's type is read only to its first 64 bytes, past the longest alpha name and the
 *   byte after it, so the bound changes no answer. A profile over 1 MiB is refused (`tooLarge`)
 *   when its header is of a kind the rebuild reads and dropped otherwise, as a profile of any other
 *   kind is at any size, in every format (a PNG's is inflated again, keeping only its header, to
 *   learn its length; until the pre-PR review it was dropped); a tag table that runs past the
 *   profile makes it no profile, as in ImageIO; the tags the rebuild doesn't read are passed
 *   over, however many the profile holds. An EXIF directory past 254 entries is refused, as ImageIO
 *   ignores one. A JPEG Huffman table that is no real one (counts past a prefix code or reaching
 *   an all-ones code, as libjpeg tests them, or a symbol no 8-bit scan means) is refused wherever
 *   it stands, read by a scan or not (`malformed`): ImageIO drew a file with such a table no scan
 *   reads otherwise than the same file without it.
 * - **A time.** Every loop is bounded by a cap or the input's length, and every inflate and profile
 *   rebuild of a call by {@link WORK_BUDGET} together. **The budget is 2 s a call**: the caps are
 *   held to it, and the slowest measured, 1.79 s, is inside it with 0.21 s to spare; that figure
 *   is a measurement, not the promise. **These are the figures every other note points at.**
 *   Measured 2026-12-15, the clean alone in the corpus's bounded child (`attackCorpus.mjs
 *   --plain`: a 24 MiB heap and a kill timer; Node 26 on ten cores at a load average of 3 to 4,
 *   and the three PNGs first named re-measured after the pre-PR review at 4.7 to 5.3), the median
 *   of five runs and the slowest: the slowest file found, the 15-bit PNG below with an XMP packet
 *   of `n` at the text allowance before its data (the inflate's slowest bytes, then the scan's),
 *   1.79 s (1.80 s); the slowest legal PNG without text, 10.0 MiB of 15-bit codes (every literal,
 *   length and distance code 15 bits long) inflating to the 256 MiB cap, 1.65 s (1.66 s; 1.64 s
 *   before, and the review measured it at 1.61 s); 9.4 MiB of 51-byte matches to the same cap,
 *   1.05 s (1.06 s; 1.03 s before) — the cap's data and then every dynamic block it earns
 *   (20,480) is 0.92 s (0.93 s), 258-byte matches 0.88 s; a PNG's text alone, all of it inflating
 *   within the 4 MiB allowance, at most 0.14 s (32 packets of `n`, each inflating to 16 MiB of its
 *   own until the pre-PR review, were read for 15 s); the slowest JPEG, a 9.9 MB progressive
 *   photo, 0.31 s (0.31 s), and
 *   a 2.5 MB CMYK frame whose scans visit 24 million blocks, the cap, no slower (0.31 s,
 *   2026-12-14, three runs in a child with the same heap and timer: it is not a corpus case); a
 *   HEIC with 484 tiles each its own configuration at the caps, 0.38 s (0.38 s), and one with every
 *   list at its cap, 0.29 s (0.30 s); a 9.9 MB WebP, 3 ms. A PNG's time is not the inflate cap's
 *   alone: a code longer than the inflater's 9-bit lookup is decoded bit by bit, at far more per
 *   bit, so the same cap reached in the longest codes takes 1.6 times as long as in 51-byte matches. A
 *   second-level table, or charging that slow path to the work budget, is owed. The dynamic-block
 *   cap leaves table-building at most 40 ms of either.
 */

import {
  CroppedContent,
  DataFault,
  MAX_CLEAN_GROWTH,
  Malformed,
  metered,
  Refusal,
  startsWith,
  TooLarge,
  tooLarge,
  Unsupported,
  u32be,
} from './bytes';
import { detailOf, type ImageCleanDetail } from './details';
import { type ImageFacts, readExifFacts } from './exifFacts';
import { checkHeif, cleanHeif, verifyHeif } from './heif';
import { type Cleaned, checkJpeg, cleanJpeg, verifyJpeg } from './jpeg';
import { checkPng, cleanPng, PNG_SIGNATURE, verifyPng } from './png';
import { checkWebp, cleanWebp, verifyWebp } from './webp';

export { MAX_CLEAN_GROWTH, MEMORY_BUDGET, WORK_BUDGET } from './bytes';
export { IMAGE_CLEAN_DETAILS, type ImageCleanDetail } from './details';
export type { GpsPosition, ImageFacts, TakenAt } from './exifFacts';

// The inflater and the profile rebuild are not exported: each spends a call's budgets, which only
// `cleanImage` and the verifiers open (`metered`), so outside a call they would run unbounded.
export { ICC_COPYRIGHT, ICC_DESCRIPTION } from './icc';
export { MAX_JPEG_PIXELS } from './jpeg';
export { isOrientationTiff, orientationTiff, readTiffOrientation } from './orientation';

/** The four kinds of image kept (the founder's ruling, 2026-12-14). Frozen: shared by every caller. */
export const KEPT_IMAGE_TYPES = Object.freeze(['jpeg', 'png', 'webp', 'heic'] as const);
export type KeptImageType = (typeof KEPT_IMAGE_TYPES)[number];

/** The content type a kept image is served under: always an image, never anything a browser runs. */
export const IMAGE_CONTENT_TYPES: Readonly<Record<KeptImageType, string>> = Object.freeze({
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
});

/** The largest image cleaned: 10 MiB, the ruling's "10 MB each" read generously. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/**
 * **The largest file {@link verifyCleanImage} reads**: the largest {@link cleanImage} can keep. A
 * cleaned file can be larger than its input (a color profile rebuilt and stored where the input
 * deflated it, a JPEG's orientation block added), and `cleanImage` refuses any output past its
 * input's length plus {@link MAX_CLEAN_GROWTH} before it verifies one: so every file it keeps is at
 * most this, an input at {@link MAX_IMAGE_BYTES} grown by all of it.
 */
export const MAX_VERIFIED_BYTES = MAX_IMAGE_BYTES + MAX_CLEAN_GROWTH;
/**
 * Why an image wasn't kept: a small closed vocabulary, never a detail of the bytes (the head's
 * table says which answer each refusal gets). Its `detail` says which rule, from a longer closed
 * list (`details.ts`: {@link IMAGE_CLEAN_DETAILS}).
 */
export const IMAGE_CLEAN_REFUSALS = Object.freeze([
  'notAnImage',
  'unsupported',
  'malformed',
  'croppedContent',
  'tooLarge',
  'notProven',
] as const);
export type ImageCleanRefusal = (typeof IMAGE_CLEAN_REFUSALS)[number];

/**
 * An image cleaned, or why not. `width` and `height` are the picture's **stored** size, before any
 * turn its orientation asks for (and, for a HEIC, before any crop): a phone photo held upright is
 * often stored on its side. `orientation` is the EXIF orientation (1–8, 1 upright) the cleaned file
 * carries — for a HEIC, the EXIF value of its `irot` and `imir` — so a caller can compute the size
 * it is shown at: 5–8 swap the two. `facts` is what the input's EXIF claimed of when and where the
 * photo was taken (`exifFacts.ts`), always present, each member absent unless well formed: the
 * file's claims, chosen by whoever made the file, not evidence. The cleaned bytes hold neither; the
 * caller decides which to store.
 */
export type CleanedImage =
  | {
      ok: true;
      type: KeptImageType;
      bytes: Uint8Array<ArrayBuffer>;
      width: number;
      height: number;
      orientation: number;
      facts: ImageFacts;
    }
  | { ok: false; why: ImageCleanRefusal; detail: ImageCleanDetail };

/**
 * HEIF's HEVC brands: a still picture's (`heic`, 8-bit, and `heix`, 10-bit) and a sequence's,
 * a layered or a multi-view stream's. A file naming any is a HEIC to the sniffer, so the HEIC cleaner
 * answers for it: a still picture is kept, the rest `unsupported`. AVIF's brands are none of them.
 */
const HEVC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'hevm', 'hevs', 'heim', 'heis']);
/** Major brands that make a file AV1 whatever else it names. */
const AV1_MAJOR_BRANDS = new Set(['avif', 'avis']);

/**
 * **What an image is, from its bytes alone**: a JPEG (`FF D8 FF`), a PNG (its signature and an IHDR
 * first), a WebP (a RIFF of type `WEBP`), or a HEIC (an ISO file whose `ftyp` names an HEVC brand
 * and whose major brand isn't an AV1 one); else `null`. Never throws.
 */
export function sniffImage(b: Uint8Array): KeptImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 16 && PNG_SIGNATURE.every((v, i) => b[i] === v) && startsWith(b, 12, 'IHDR')) {
    return 'png';
  }
  if (b.length >= 16 && startsWith(b, 0, 'RIFF') && startsWith(b, 8, 'WEBP')) return 'webp';
  if (b.length >= 16 && startsWith(b, 4, 'ftyp')) {
    const size = u32be(b, 0);
    if (size < 16 || size > b.length || size > 4096 || size % 4 !== 0) return null;
    const major = String.fromCharCode(...b.subarray(8, 12));
    if (AV1_MAJOR_BRANDS.has(major)) return null;
    const brands = [major];
    for (let k = 16; k + 4 <= size; k += 4)
      brands.push(String.fromCharCode(...b.subarray(k, k + 4)));
    return brands.some((x) => HEVC_BRANDS.has(x)) ? 'heic' : null;
  }
  return null;
}

const CLEANERS: Readonly<Record<KeptImageType, (b: Uint8Array) => Cleaned>> = {
  jpeg: cleanJpeg,
  png: cleanPng,
  webp: cleanWebp,
  heic: cleanHeif,
};

const VERIFIERS: Readonly<Record<KeptImageType, (b: Uint8Array) => string | null>> = {
  jpeg: verifyJpeg,
  png: verifyPng,
  webp: verifyWebp,
  heic: verifyHeif,
};

const CHECKS: Readonly<Record<KeptImageType, (b: Uint8Array) => void>> = {
  jpeg: checkJpeg,
  png: checkPng,
  webp: checkWebp,
  heic: checkHeif,
};

type Refused = { ok: false; why: ImageCleanRefusal; detail: ImageCleanDetail };

/** A refusal's answer and the code of the rule it named; anything not a refusal is `image.internal`. */
function refused(why: ImageCleanRefusal, err: unknown): Refused {
  return {
    ok: false,
    why,
    detail: err instanceof Refusal ? detailOf(err.where) : 'image.internal',
  };
}

/** A cleaner's refusal as an answer: what it threw says what is wrong with the file. */
function cleanerRefusal(err: unknown): Refused {
  if (err instanceof Unsupported) return refused('unsupported', err);
  if (err instanceof Malformed || err instanceof DataFault) return refused('malformed', err);
  if (err instanceof CroppedContent) return refused('croppedContent', err);
  if (err instanceof TooLarge) return refused('tooLarge', err);
  // A bug or a runtime limit: nothing can be proven of what it would have written.
  return refused('notProven', err);
}

/**
 * A verifier's refusal as an answer: a fault in the file's own bytes is `malformed`, a budget spent
 * `tooLarge`, and any rule of the cleaned form broken `notProven` (the cleaner should have kept it).
 */
function verifierRefusal(err: unknown): Refused {
  if (err instanceof DataFault) return refused('malformed', err);
  if (err instanceof TooLarge) return refused('tooLarge', err);
  return refused('notProven', err);
}

/** The one size rule of both entries, kept before a byte is read: past `cap`, refused (`tooLarge`). */
function checkSize(b: Uint8Array, cap: number): void {
  if (b.length > cap) tooLarge('over the size cap');
}

/**
 * **Whether `bytes` is a cleaned image of `type`**, parsed again against that format's grammar
 * of a cleaned file: `null` when it is, else the rule it broke (for tests; never shown or logged with
 * anything of the image). Past {@link MAX_VERIFIED_BYTES} it reads none of it: refused by the size
 * rule `cleanImage` refuses its input by, so no walk's time grows with what a caller hands it.
 */
export function verifyCleanImage(type: KeptImageType, bytes: Uint8Array): string | null {
  try {
    checkSize(bytes, MAX_VERIFIED_BYTES);
  } catch (err) {
    return err instanceof Refusal ? err.where : 'unreadable';
  }
  if (sniffImage(bytes) !== type) return 'type';
  return VERIFIERS[type](bytes);
}

/** **An image cleaned, or why not** (see the module's head). Never throws. */
export function cleanImage(input: Uint8Array): CleanedImage {
  try {
    checkSize(input, MAX_IMAGE_BYTES);
  } catch (err) {
    return refused('tooLarge', err);
  }
  const type = sniffImage(input);
  if (type === null) return { ok: false, why: 'notAnImage', detail: 'image.notAnImage' };
  return metered(input.length, () => cleanAs(type, input));
}

/** The cleaner and then the verifier, in one call that holds the input, the output and both. */
function cleanAs(type: KeptImageType, input: Uint8Array): CleanedImage {
  let out: Cleaned;
  try {
    out = CLEANERS[type](input);
  } catch (err) {
    return cleanerRefusal(err);
  }
  if (out.bytes.length > input.length + MAX_CLEAN_GROWTH) {
    return { ok: false, why: 'notProven', detail: 'image.outputTooLarge' };
  }
  try {
    if (sniffImage(out.bytes) !== type) {
      return { ok: false, why: 'notProven', detail: 'image.typeChanged' };
    }
    CHECKS[type](out.bytes);
  } catch (err) {
    return verifierRefusal(err);
  }
  return {
    ok: true,
    type,
    bytes: out.bytes,
    width: out.width,
    height: out.height,
    orientation: out.orientation,
    facts: factsOf(out.exif),
  };
}

/**
 * The facts the input's EXIF block claims, read only once the cleaned file is verified, so reading
 * them can't change what was kept or why. Whatever the reader throws (a bug, a budget spent) is
 * caught here and reads as no facts.
 */
function factsOf(exif: Uint8Array | null): ImageFacts {
  if (exif === null) return {};
  try {
    return readExifFacts(exif);
  } catch {
    return {};
  }
}
