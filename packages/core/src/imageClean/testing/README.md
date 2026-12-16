# Image cleaner test material

What builds and checks the image cleaner's inputs, beside the suites in `..`:

- `containerMakers.ts`, `jpegMaker.ts`, `plant.ts`: honest files built in code (a HEIC's boxes and
  a real SPS among them), and metadata planted in them.
- `attacks.ts` and `attackCorpus.mjs`: the full-size attack corpus, each case cleaned in a child
  with a 24 MiB heap (`attackCorpus.test.ts` runs it in the suite).
- `sameOutcomeCases.ts`: the cases whose cleaned bytes are pinned.
- `fixtures/`: files real encoders wrote, planted with metadata (`fixtures/README.md`).
- `realFiles.md` and `realFiles.mjs`: real phone and camera files, not committed, each with its
  source, SHA-256 and expected answer, and the bounded check that compares them by hand.

## Everything sized by the file, and its cap

Every list, map, string and buffer the cleaner or the verifier builds from a file's own counts or
lengths, and what bounds it (B06-6's fourth review, brought up to date by the fifth and the eighth). A new one
gets a row and a cap before it grows, and a test that fails without the cap.

| Format | Item | Cap |
| --- | --- | --- |
| heif | boxes in a list | `MAX_BOXES` 4,096 |
| heif | `ftyp` brands | at most 1,022 (`MAX_FTYP` 4,096 bytes) |
| heif | items, `iloc` locations, `ipma` entries | at most `MAX_BOXES` |
| heif | extents, a zero-length one included | `MAX_EXTENTS` 4,096 in all |
| heif | items with a zero-length extent (`openEnded`) | at most `MAX_EXTENTS` |
| heif | `dimg` tiles | `MAX_TILES` 1,024 |
| heif | `auxl` and auxiliary lists | at most the `iref` boxes |
| heif | `ipma` boxes | 4 |
| heif | associations | 32 an item, read in place |
| heif | `hvcC` units | 64, and one VPS, one SPS and `MAX_PPS` 4 PPS a configuration |
| heif | parameter-set bytes | `MAX_VPS_BYTES` 256, `MAX_SPS_BYTES` 4,096, `MAX_PPS_BYTES` 4,096 |
| heif | an SPS read | nothing allocated; for the picture's size at most 151 payload bytes; for its VUI's color (only where a profile is dropped) at most `MAX_SHORT_TERM_SETS` 64 reference picture sets of `MAX_SET_PICTURES` 16 a side and `MAX_LONG_TERM` 32 long-term pictures, never past the unit (`hevcSps.ts`) |
| heif | VCL units | `MAX_UNITS` 1,024 |
| heif | `cleanedOf` / `outProps` | an entry per property index used (at most `MAX_BOXES`); each distinct cleaned property's bytes held once, a property that cleans to bytes already written letting its own copies go |
| heif | raw configurations held to clean once (`rawConfigs`) | `MAX_CONFIGURATIONS` 4 |
| heif | profiles; configurations written | `MAX_PROFILES` 1; `MAX_CONFIGURATIONS` 4 |
| heif | `latin1Key` strings (the only text not a four-character code) | `MAX_KEYED`: the larger of a rebuilt profile's `colr` box (28 KiB + 12) and `MAX_HVCC_BOX` (20,788) |
| heif | `checkOverlaps` sort | at most `MAX_EXTENTS` |
| heif | the verifier's `distinct` set | built only after the count caps |
| heif | the verifier's pictures by configuration | at most its properties |
| heif | types per item; turns | 255; 2 |
| heif | an `auxC` type | `MAX_AUX_TYPE` 64 bytes compared, no text made |
| jpeg | ICC chunks | `MAX_ICC_CHUNKS` 255, in file order (more refused); the numbered ones at most 255 |
| jpeg | joined ICC | `MAX_ICC_INPUT` |
| jpeg | parts | at most tables + scans |
| jpeg | table definitions | 1,024 |
| jpeg | components | 255 |
| jpeg | scans | 64 a component + 8 |
| jpeg | coefficient bitsets | charged to the account |
| png | kept chunks | at most 14, each held only while read |
| webp | chunks | 1,024 |
| zlib | stored parts | 17 |
| icc | a profile | `MAX_ICC_INPUT` 1 MiB: past it, refused when of a kind the rebuild reads, dropped otherwise (as at any size) |
| icc | tags in the table | the profile's own length, 12 bytes an entry; none held but the 9 the rebuild reads |
| icc | curve points | 4,096; a longer curve refused (ImageIO draws by it) |
| exif | IFD0 entries read for the orientation and resolution | `MAX_IFD0_ENTRIES` 254; a larger IFD0 refused (ImageIO ignores the block) |
| xmp | a packet scanned for its orientation and resolution | read once through a 128-byte ring, never held; a PNG's inflated within `MAX_TEXT_INFLATED` |
| xmp | a JPEG's ExtendedXMP | streamed through the same ring, segment by segment, never joined in memory |
| png | a raw EXIF profile's hex | decoded to at most `MAX_RAW_EXIF` 1 MiB, through a 1 KiB stage; a raw XMP profile streamed through the ring |
| png | text chunks inflated for XMP or a raw profile | `MAX_TEXT_INFLATED` 4 MiB for all of a file's together, each inflate charged at least its 32 KiB window (so at most 128) |
| sniff | brands | at most 1,022 four-byte strings |
| exifFacts | IFDs visited; the tag map; strings | 3; at most 8; at most 20 characters |
| every format | a refusal's `detail` | one of `IMAGE_CLEAN_DETAILS`, never made of the file |

## ImageIO's smallest HEICs are refused

Apple's encoder codes a picture at least 160 pixels wide and 64 high, and hides the rest in the
SPS's conformance window. So a HEIC ImageIO writes as a single picture under 97 pixels wide hides 64
pixels or more of its width, and the cleaner refuses it (`croppedContent`) by the same rule as any
window that large: the hidden area could hold any picture. (Its height never does: a picture under
64 high hides less than 64.) That is a single picture's rule, not a grid's: ImageIO writes a larger
picture as a grid — of 512-pixel tiles when it encodes a new one (every file of the sweep wider
than 1,024 pixels, or 3,000 or more high), of the source's tiles when it re-saves an iPhone 15's or
later photo (below) — each tile's window its own and empty, so a tall, narrow one is kept: 50 x
4,000 and 96 x 4,000 are, their grids trimming 462 and 416 pixels off one 512-pixel column.
Measured on macOS 26.7.3, 2026-12-14, with the windows each single picture was written with:

| Picture | Hidden (x, y) | Answer |
| --- | --- | --- |
| 16 x 16 | 144, 48 | croppedContent |
| 32 x 32 | 128, 32 | croppedContent |
| 64 x 64 | 96, 0 | croppedContent |
| 96 x 96 | 64, 0 | croppedContent |
| 100 x 100 | 60, 12 | kept |
| 128 x 128 | 32, 0 | kept |
| 160 x 160 | 0, 0 | kept |
| 1000 x 700 | 8, 4 | kept |

No phone or camera file in `realFiles.md` comes near it: the largest window on a kept picture or
tile there hides 8 pixels (12 on a thumbnail, which is dropped).

## What a decoder could read otherwise: every drop, skip and choice

**In plain terms: what is proven, what is measured, and what is not promised.** Proven by
construction: a cleaned file is written, not copied — a fixed layout, the numbers the cleaner read
and wrote back, and the picture data it copied — and its verifier passes only a file in that cleaned
form, so no metadata carrier the four grammars don't name can be in it. Measured, not proven: that
the cleaned file shows what the original showed. That rests on ImageIO (and libheif for a HEIC)
decoding each original and its cleaned file side by side: the 1,183 files of `realFiles.md`
(phones', cameras' and libraries' output, and Nokia's HEIF conformance files, a family of their
own), and the reviews' reproducers and probes, a row each in the tables below; and where the
cleaner recognizes something by its exact form, a near miss of that form is refused rather than
trusted to be ignored (the signature table below). Not promised: that a decoder never compared
shows the cleaned file as the original; that the differences these notes name (a dropped gain map,
a dropped lookup-table profile, a JPEG's EXIF white point and primaries left out, Apple's Display
P3 or BT.2020 profile rebuilt on a cropped or odd-sized HEIC, a HEIC's dropped thumbnail whose
picture differs from its primary's) look alike; or that the picture, and
the numbers kept to draw it, carry nothing the sender chose (`index.ts`).

**Honest refusals.** Files no one built to probe the cleaner that a rule refuses, named as such
(`index.ts`, "That every honest file is kept"): six of Pillow's test JPEGs whose EXIF resolution is
one axis alone or not a pair of equal rationals (`exif_gps.jpg` gives X alone, `iptc_roundUp.jpg`
unequal numbers, the other four an axis of another type or none), refused
`exif.resolutionImageIoShowsOtherwise` though one axis alone changes nothing in ImageIO (keeping
that shape is owed); and a PNG's XMP in a `tEXt` or `zTXt` chunk (libvips's `rotation/0.png`, a
`zTXt`), which ImageIO ignores, refused `png.nearMissChunkName` as a near miss of the `iTXt` that
carries XMP (dropping it is owed). The zero bytes Android's HeifWriter ends a slice in, refused
until the twelfth round, are left out and the file kept (the units table below).

The HEIC cleaner never normalizes away anything a decoder might act on to choose which pixels are
shown: it refuses instead. Dropping stays only where it cannot change the primary picture's shown
pixels. Every place the cleaner drops, skips, de-duplicates, defaults or chooses, as of the reviews
so far, with what a decoder could do there and the verdict. "Probed" means the case was
built from a real picture (`lh1024.heic` from libheif, `heic-alpha.heic` from ImageIO, a
`cjpeg` JPEG, a lossy alpha WebP from `cwebp`) and decoded by ImageIO (macOS 26.7.3) and libheif
1.23.1 with libde265, libjpeg-turbo's `djpeg` or libwebp's `dwebp`, 2026-12-14. A refusal is
tested in the suites (`heif.test.ts`, `jpeg.test.ts`, `webp.test.ts`), most with a corpus case.

**HEIC: the container**

| Site | The cleaner | What a decoder could do | Verdict |
| --- | --- | --- | --- |
| Top-level boxes but `ftyp`, `meta`, `mdat` (`udta`, `uuid`/C2PA, `free`, `skip`, Samsung's `mpvd`, `sefd`) | dropped | none draws a still picture from them; a `moov` (a sequence, a Live Photo) is refused | cannot change the shown pixels |
| Bytes after the last box; `mdat` bytes no kept item uses | dropped | none reads them | cannot |
| `ftyp` minor version and other brands | rewritten: the major brand `heic` when any of the source's brands, major or compatible, names `heic`, else `heix`; then `mif1` and the major brand, and `miaf` exactly when the source's compatible brands name it; those two facts of the source's are carried, nothing else of it | a sequence or layered major brand is refused; `miaf` chooses how ImageIO draws an 8-bit picture with no color box or VUI color (Nokia's `C045` to `C053` and `MIAF001` to `MIAF003`: 6 to 25/255 until it was carried) and whether it turns by an EXIF orientation (the orientation table), so it is carried; every other brand chose nothing in ImageIO or libheif (the brand table below) | cannot |
| `meta` version | refused past 0 | libheif's layout is version 0's | refuse |
| `meta` children but the ones read (`dinf`, a `uuid`, any other) | dropped | `dinf` names where data lies: every kept extent must be in the file (`data_reference_index` 0, else malformed) | cannot; a `meta`-level `uuid` (two real files, `imm-hlg`): **could not tell** what it is for — both cleaned files decode the same in both decoders |
| `pitm` version | 0 reads a 16-bit id, any other 32 | libheif reads it the same | cannot |
| `iinf` count, and boxes in it of another kind | refused unless exactly the count's `infe` boxes | libheif reads the count's boxes and no more | refuse |
| `infe` version | 2 and 3 read, others refused | a later version's layout is unknown | refuse |
| `infe` names, content types, encodings | dropped; an XMP content type matched but for case or parameters refused (`heif.nearMissBoxOrItemType`) | metadata | cannot / refuse |
| `infe` hidden flag | a hidden primary, or a tile not hidden, refused; every other item dropped | ImageIO shows nothing or another item for a hidden primary, libheif refuses; ImageIO and libheif show an unhidden tile as a picture of its own | refuse |
| Items of other kinds (EXIF, `mime`, `uri `, thumbnails, auxiliary images not alpha, `tmap`, `iden`, `iovl`, AV1, JPEG, a second shown picture) | dropped with their references; a shown thumbnail with an id below the primary's and no greater than its own item's refused (`heif.thumbnailListedAheadOfThePrimary`); a shown picture below the primary with no reference at all dropped, the cleaned file holding the primary alone | ImageIO lists shown pictures in id order, a second one beside the primary too; at the primary's index its full decode draws the primary, but one listed below it is what a reader of index 0 shows, and its thumbnail API and `sips` there return the primary scaled to that picture's size (below) | cannot change the primary's / refuse |
| A protected item | refused if it is the primary or an `hvc1`; dropped otherwise | — | refuse / cannot |
| `iloc` field sizes, versions | 0, 4, 8 bytes and versions 0–2 read, others refused | — | refuse |
| `iloc` `extent_index` | read past, held to 0, 4 or 8 bytes as the other fields (every real file's is 0; until the pre-PR review any of 0 to 15 was skipped) | used only by construction method 2, which is refused | cannot |
| A zero-length extent | refused on a kept item, skipped on a dropped one | it runs to the end of its data | refuse / cannot |
| `iref` version | 0 reads 16-bit ids, any other 32 | libheif the same | cannot |
| A reference from the primary but a grid's `dimg`, or from a tile | refused | a decoder may draw the picture by it (premultiplied by another, `prem`) | refuse |
| References to the primary or its tiles: `thmb`, `cdsc`, `auxl` | dropped with their items (`cdsc` EXIF read for the returned facts; an `auxl` image that is alpha, or of no kind, refused) | none changes the primary's pixels; an alpha plane would, so it is refused | cannot / refuse |
| A reference of any other kind to the primary or a tile (`prem`, `base`, `font`, an unknown one) | refused (`heif.referenceOfAnotherKindToThePicture`) | a decoder may draw the picture by it; probed: ImageIO drew none of four differently (the item table below) | refuse |
| `dimg` from a tone map | read: is its base the primary | used for the `altr` rule | — |
| Entity groups (`grpl`) | more than one malformed; an `altr` that holds the primary with anything before it but a tone map based on the primary refused; every other group (`ster`, an `altr` the primary leads, any kind) dropped with the items it names | ImageIO shows an `altr`'s first picture, libheif the primary | cannot: every other member is dropped, so a viewer has only the primary; the cleaned file holds no `grpl` |
| `iprp` children but `ipco` and `ipma` | dropped | libheif reads those two | cannot |
| `ipma` version and flags | version 0 reads 16-bit ids, any other 32; flag bit 0 wide indexes | libheif the same | cannot |
| An association to index 0 | skipped | no property | cannot |
| An essential association to a property of a kind not kept | refused | ImageIO and libheif refuse an unknown essential property (`zzzz`, `iscl`); ImageIO refuses an essential `lsel`, `udes`, `nclc` that libheif decodes | refuse |
| A property of a kind not kept, not essential (`free`, `uuid` — three on `ph-spatial` —, `udes`, `lsel`, `rloc`, any other) | dropped | probed (`zzzz`, `lsel`, `rloc`, `udes`, an alpha `auxC` on the primary): the same pixels with and without, in both | cannot |
| A scaling (`iscl`), essential or not | refused | libheif refuses to decode with one; ImageIO shows the picture | refuse |
| A second property of one kind on a kept item | malformed | of two `ispe`, ImageIO and libheif read the last; of two `hvcC`, ImageIO decodes by the first | refuse |
| `colr` of a kind but `nclx`, `prof`, `rICC` | refused | libheif reads QuickTime's `nclc` as color numbers: its pixels change (probed) | refuse |
| A color profile the rebuild can't read | dropped: the picture shows in sRGB | ImageIO ignores a matrix profile of a kind it doesn't draw by (an RGB printer's or a link's class, a CMYK color space: the field-by-field table below), so dropping one shows what it shows; it draws a lookup-table profile by its table whatever its class (a printer's 45 from none, a link's 255), a hybrid's beside a matrix too, so a table built to crush tones hides picture in the sender's viewer that the cleaned file shows (the reviews' hybrids whose tables match their matrices: 1; one whose table crushes tones, `iccfmt/hyb-a2b0-b2a0`: 102; an RGB profile whose `cicp` tag names PQ or HLG over BT.709, BT.601 625-line, BT.2020, DCI-P3 or Display P3 is drawn by the cicp, not its table, and is rebuilt, so Apple's v4 lookup-table profile on `h24-hdr10.heic`, dropped at maxdiff 93 until the ninth review, is kept at 0; beside any other cicp the profile is dropped, the cicp grids below); one real file carries an empty one (`ph-emptyicc`) | **kept, and said** (`index.ts`, among the places picture is kept unseen): honest lookup-table profiles exist (print and scanner workflows, a CMYK file's SWOP profile), and refusing them would lose real images. Until the eighth review an RGB printer's matrix profile, which ImageIO ignores, was rebuilt and drawn (maxdiff 102 on a crushing one), and a hybrid was rebuilt from its matrix. The crushing matrix profile of 202 tags, its 7 color tags and 2 text tags among them, that the old 200-tag cap dropped is rebuilt: the tags the rebuild doesn't read are passed over, however many |
| `pasp` other than 1:1 | refused | ImageIO draws the pixels otherwise (probed) | refuse |
| `clap` of another form | refused (`checkCrop`) | libheif refuses fractions it can't hold; each decoder rounds or clips its own way | refuse |
| A grid's own `hvcC` | refused (was dropped) | a decoder that reads one may decode by it | refuse |
| `hvcC` header hints: segmentation, parallelism, frame rates, reserved bits | written at fixed values | probed with all four at other values: the same pixels in both | cannot |
| `hvcC` array completeness | written as complete | probed cleared on every array: the same pixels in both; a parameter set in the data is refused unless it is the configuration's own | cannot |
| `hvcC` arrays | VPS, SPS, PPS kept; SEI dropped if every message is of a kind dropped; any other kind refused | a decoder may act on a unit before the picture | cannot / refuse |
| NAL length size | 4 bytes kept, 1 or 2 refused | a decoder that reads them as 4 cuts the units elsewhere | refuse |

**HEIC: the units in a picture's data**

| Unit (H.265 type) | The cleaner | What a decoder could do | Verdict |
| --- | --- | --- | --- |
| Slices of a random-access picture (16–21) | kept, one picture's | — | — |
| Slices that need another picture (0–9) | malformed | — | refuse |
| A slice's trailing zero bytes, up to `MAX_TRAILING_ZEROS` (32) | left out, the unit's length rewritten; a longer run is refused (`heif.unitThatEndsInZero`), and the verifier refuses a slice that ends in zero | H.265 ends every unit in a byte that isn't zero; Android's Jetpack HeifWriter ends 46 of 48 tile slices in 1 to 15 zero bytes (`heic11/heifwriter_input.heic`, `heic_with_exif.heic`), which ImageIO and libheif decode past: both files clean to pixels equal to their originals' in both | cannot |
| Reserved slice kinds (10–15, 22–31), reserved and unspecified units (41–63: Dolby Vision's RPU is 62) | refused | probed 41 and 62: neither decoder acts on them; a future or vendor decoder may | refuse |
| VPS, SPS, PPS (32–34) | dropped if byte for byte one of the configuration's own, else refused | probed: an in-band SPS whose window hides most of the picture leaves both decoders at the configuration's size, but H.265 lets a decoder decode the slices after one by it (not tested beyond the two) | cannot / refuse |
| Delimiter, end of sequence, end of stream, filler (35–38) | dropped | probed (35, 36, 38): the same pixels in both | cannot |
| SEI (39, 40), messages of the kinds `DROPPED_SEI` names (timing, filler, user data, recovery point, active parameter sets, decoding unit, picture hash, time code, mastering display, content light level) | dropped | probed (user data, 5; mastering display, 137, and content light level, 144, on a real OPPO phone's HEIC and an x265 HDR10 file): the same pixels in both; user data is vendor-defined, and **could not be told** for a vendor's own decoder (one real file, `lh-example`, carries x265's notes there) | cannot |
| SEI of any other kind, one that doesn't parse, one of no message, or one whose header isn't on layer 0 with temporal id 0 (second byte `01`, as on every real file's SEI unit and every parameter set) | refused | probed display orientation (47) and no display (135): neither decoder acts on them, but a player may turn the picture by a display orientation (FFmpeg reads one into a display matrix; not tested here) | refuse |

**HEIC: the auxiliary kinds.** An `auxC` names its kind; one of `ALPHA_AUX`'s is refused, one with
no name too, and any other kind dropped. Probed on `heic-alpha.heic`: ImageIO and libheif show alpha
only for the exact name — upper case, `auxid:2`, `2016`, or a name cut short shows none in either —
so a kind dropped is one neither draws as alpha. A name that runs on past `auxid:1` with no
terminator is refused here as alpha though neither decoder reads it so.

**HEIC: the `ftyp` brands.** The cleaned file's brands are the major brand, `mif1` and the major
brand again, and `miaf` exactly when the source's compatible brands name it (`heif.ts`, `ftypOf`).
Two facts of the source's `ftyp` are carried: whether its compatible brands name `miaf`, and
whether any of its brands, major or compatible, names `heic` (the major brand is then `heic`, else
`heix`).
Probed (2026-12-15) by adding each brand to a file that lacks it or removing it from one that holds
it, and changing the major brand, on five files: Nokia's `C051` (8-bit, no color box, no VUI
color, `miaf`), `co-basic/basic.heic` (8-bit, Apple's Display P3 profile, `miaf`), a 10-bit Sony
file with an `nclx` (`miaf`), the same with its `colr` renamed so it holds none, and a 12-bit
Display P3 file with an `nclx` and no `miaf`. Each changed file was decoded by ImageIO and libheif
against its source, and cleaned and decoded by ImageIO against itself:

| Brand changed | ImageIO | libheif | The cleaned file |
| --- | --- | --- | --- |
| `miaf` removed from `C051` | 6/255 off: ImageIO draws an 8-bit picture with no color otherwise without it (the seven Nokia files of `realFiles.md`: 6 to 25) | the same pixels | carried as the source has it: the same as the changed file (maxdiff 0) |
| `miaf` removed from the other three that hold it, added to the 12-bit one | the same pixels | the same pixels | carried: the same |
| `MiHE`, `MiHB`, `MiHA`, `MiPr`, `heix`, `hevc`, `heim`, `heis`, `mif2`, `tmap`, `iso8`, each added or removed; the major brand `heic`, `heix` or `mif1` | the same pixels, on every file | the same pixels, on every file | not carried: the same |
| `msf1` added | the same pixels | refuses to decode the file, on every file | not carried: the same in ImageIO, and libheif decodes it |

**JPEG, PNG and WebP, briefly**

| Format | Site | The cleaner | Verdict |
| --- | --- | --- | --- |
| jpeg | APPn but the facts read (EXIF, XMP, IPTC, MPF and its preview images, FlashPix, JUMBF), COM, fill bytes, everything after the first EOI | dropped | cannot: a decoder draws from the frame, tables and scans; an MPF gain map dropped shows an HDR photo in standard range (`index.ts`) |
| jpeg, png, webp | a segment signature, chunk type, keyword or FourCC that matches a known one but for case, terminator or marker | refused (`jpeg.nearMissSegmentSignature`, `png.nearMissChunkName`, `webp.nearMissChunkFourcc`; the signature table below) | refuse |
| jpeg | valid tables no scan reads | dropped | probed (the decoder table below): a valid Huffman or quantization table no decoder reads changes no pixel in ImageIO or libjpeg-turbo wherever it stands; libjpeg latches a component's quantization table at its first scan (`jpeg.ts`) — cannot |
| jpeg | a Huffman table that is no real one (counts past a prefix code or reaching an all-ones code, as libjpeg tests them; a symbol no 8-bit scan means), read by a scan or not | refused (`jpeg.invalidHuffmanTable`; was: dropped where no scan read it) | probed: ImageIO drew review 3's `leak/jdc.jpg`, whose unread DC tables are no real ones, 59/255 away from the same file without them — refuse |
| jpeg | JFIF header | the first before the frame rebuilt; one between the frame and the first scan refused; one after the first scan dropped unread | probed: libjpeg reads one up to the first scan and lets it choose the color space over an Adobe marker — refuse |
| jpeg | Adobe marker | a full one reduced to its transform; a second refused; a transform but 0–2 refused; a short one read past | probed: libjpeg decodes by the last of two (RGB then YCbCr reads as YCbCr) and reads an unknown transform as YCbCr where no marker may read as RGB; ImageIO ignored a transform of 0 on a 3-component frame — refuse |
| jpeg | a JFIF header, EXIF block, profile chunk or Adobe marker after the first scan | dropped unread, for the picture, the orientation and the facts (was read: a profile, an Adobe marker or an orientation there was applied) | probed: ImageIO and libjpeg ignore each there — a profile after the scan that would crush tones, an Adobe transform, an orientation of 6 all leave the original as drawn; the cleaned files now draw the same, maxdiff 0 in both — cannot |
| jpeg | ICC chunks | rebuilt when the profile is of a kind ImageIO draws by; dropped when the profile is a matrix one of a kind ImageIO ignores, or holds a lookup table whatever its class (a `cicp` aside), or when the chunks don't add up and ImageIO, joining them in file order, finds no profile it draws; refused when they don't add up and it does (was: dropped), and two sequences refused when either is one the rebuild reads (was: both dropped) | probed: ImageIO draws by the first of two sequences (a crushing then a plain one: maxdiff 102 against the cleaned file, the plain then the crushing: 1) — refuse; a dropped lookup-table profile shows the picture in sRGB, which can show what it hid (as a HEIC's profile, above) — kept, and said |
| png | text, time, C2PA, `sPLT`, `hIST`, `oFFs`, `pCAL`, `sCAL`, `sTER`, `dSIG`, unknown ancillary chunks, everything after IEND | dropped | cannot: a decoder may ignore any ancillary chunk; `sTER` and `pCAL` change how a stereo or scientific viewer reads the same pixels; an unknown critical chunk is malformed |
| png | a color, display or `eXIf` chunk after the image data | dropped | probed (`gAMA`, `cHRM`, `sRGB`, `iCCP`, `cICP`, `sBIT` after IDAT): ImageIO ignores each there, and the cleaned files draw the same — cannot |
| png | `iCCP` and `sRGB` both | refused (was: `sRGB` kept, the profile dropped) | probed: ImageIO draws by whichever comes first (a crushing profile then `sRGB`: maxdiff 126 against the cleaned file); PNG says they should not both appear; no real PNG holds both — refuse |
| png | a second `iCCP` | refused (was: dropped unread) | probed with two profiles that differ: ImageIO draws by the last, in either order — refuse, before inflating it |
| png | a second `gAMA` | refused (was: the first kept) | probed: ImageIO draws by neither (maxdiff 73 against the first's) — refuse |
| png | a second `cHRM` | refused (was: the first kept) | probed beside a `gAMA` (ImageIO ignores a `cHRM` alone): ImageIO does not draw by the first (maxdiff 127) — refuse |
| png | `gAMA`, `cHRM`, `sRGB` or `iCCP` after `PLTE` | refused (was: kept, moved ahead of it) | probed on a palette image: ImageIO ignores each there (maxdiff 73 to 255 against the cleaned file) — refuse |
| png | `gAMA` or `cHRM` beside `sRGB` or `iCCP`; `cICP` beside any of them | each kept, and drawn by the decoder's own precedence | probed: ImageIO draws by `cICP` over a profile, `sRGB` or `gAMA`, by `sRGB` or a profile over `gAMA` and `cHRM`, and the cleaned files draw the same (maxdiff 0); real files hold `sRGB` with `gAMA` and a profile with `gAMA` and `cHRM` — cannot |
| png | a second `cICP`, `tRNS`, `sRGB`, `sBIT` or `bKGD` | the first kept, the second dropped | probed: ImageIO draws by the first `cICP` and `tRNS`; two `sRGB` intents, two `sBIT` and two `bKGD` changed none of its pixels — cannot |
| png | `cICP` or `sBIT` after `PLTE`; `tRNS` or `bKGD` before it, or past it (a `tRNS` longer than the palette, a `bKGD` index past its last entry) | kept; dropped (a palette `bKGD` before the palette or past it was kept until the pre-PR review; the verifier now refuses one past it, `bKGD size`) | probed: ImageIO draws by a `cICP` after the palette, as the cleaned file does; `sBIT` changes no pixel; a `tRNS` before the palette it ignores, as the cleaner drops it — cannot |
| webp | `EXIF`, `XMP `, unknown chunks, anything after the RIFF; an `ALPH` after the image or with a lossless one | dropped | cannot: libwebp reads none of them |
| webp | `VP8X` flags | the output's written from what it holds; the input's read as the decoders read them: an `ICCP`, `EXIF` or `XMP ` it doesn't announce is dropped unread (was read: an unannounced profile was applied and an unannounced EXIF's orientation kept), and an `ALPH` is kept whatever its flag | probed: ImageIO ignores an unannounced profile and EXIF, and libwebp's `webpmux` refuses such a file (`webpinfo`: "Unexpected ICCP chunk"), `dwebp` drawing the same pixels; both apply an `ALPH` whether or not the flag says so; the cleaned files now draw as ImageIO and `dwebp` draw the originals, maxdiff 0 — cannot |
| webp | an `ICCP` after the image | refused (was rebuilt and applied) | probed: ImageIO refuses the file; `webpinfo` reports "ICCP chunk detected after image data", and `webpmux` still reads the profile — refuse |
| webp | a second `ALPH` before the image | refused | probed: libwebp draws by the last, ImageIO refuses the file — refuse |
| webp | a file ImageIO won't open but libwebp draws (reserved `VP8X` flag bits; a simple file with an `ICCP` and `EXIF` after its image: `w-reserved-flags.webp`, `w-simple-trailing-iccp-exif.webp`) | kept | probed: the cleaned file opens in ImageIO and shows what `dwebp` shows of the original, the same pixels; the sender saw no picture in ImageIO to match — cannot change what a viewer of the original saw |
| png, webp | the colors under fully transparent pixels | kept | the cleaner works on containers and cannot blank a pixel; refusing transparency would refuse screenshots (`index.ts`) |

## What ImageIO and libheif were seen to do

Measured in the reviews so far on the reviewers' reproducers and the cases above (macOS 26.7.3,
libheif 1.23.1), the behavior each HEIC rule stands on:

- **Two of a property's kind.** With a full `ispe` and then a half one, ImageIO shows 512 pixels
  (the last); `heif-info` reports the last too, and libheif then fails to decode on the size
  mismatch. With two `hvcC`, ImageIO decodes by the first. The cleaner read the first of each.
- **A hidden primary.** ImageIO counts no image; libheif answers "pitm references non-existing
  image". With a second, shown picture beside it, ImageIO shows that one.
- **An alternative group.** `altr[2, 1]` with the primary 1: ImageIO shows item 2, libheif the
  primary. The real `uh-gm-hevc.heic` (Google's gain-map photo) is `altr[tmap, primary]`, its tone
  map based on the primary, and is kept: the cleaned file holds neither the tone map nor a `grpl`.
  Every other group is dropped with the items it names.
- **An essential property of a kind not kept.** ImageIO and libheif refuse an unknown one; ImageIO
  refuses an essential `lsel`, `udes` or `nclc` that libheif decodes; an essential alpha `auxC`
  both show. libheif refuses to decode with an `iscl`, essential or not.
- **A tile not hidden.** ImageIO counts two images, the tile shown whole (1,024 x 1,024); libheif
  lists it as a second image.
- **A thumbnail listed ahead of the primary.** Nokia's `MIAF004` names a 1,280 x 720 picture in
  `pitm` and gives it a 128 x 72 thumbnail with a lower id: ImageIO counts two images, the thumbnail
  at index 0 and the primary at index 1. At index 1 its full decode draws the primary, and its
  thumbnail API and `sips` return the primary scaled to 128 x 72; a reader of index 0 shows the
  thumbnail itself (the next section).
- **A grid's trim.** ImageIO encoding a new picture tiles it in 512 pixels and trims at most 511.
  Re-saving an iPhone 15's or later photo (`sips` resizing, cropping or turning it; Photos' edits
  likely the same), it keeps the source's 640 x 896 or 896 x 1,024 tiles and trims up to 892: 700 x
  100 trims 580 and 796, 641 x 900 trims 639 and 892, and every such re-save the review made shows
  the same pixels as its original in ImageIO and libheif once cleaned. libheif's command line asked
  for 1,024-pixel tiles trims 548 or 724 (`lh-cut1024-2000.heic`, `lh-cut1024-300.heic`). Phones and
  cameras writing their own photos trim up to 196. All are under the 1,024-pixel cap
  (`MAX_GRID_TRIM`); with the cap at 512 the re-saves and the libheif grids were refused.
- **HDR10's SEI messages.** A real OPPO PEEM00 HEIC (`lh458-oppo`) carries a mastering display's
  color volume (137) and a content light level (144) on every tile; cleaned, with both dropped, it
  shows the same pixels in ImageIO (as it is, decoded to standard range and to high range) and in
  libheif. An x265 `--hdr10` file with values not zero (`h24-hdr10.heic`, `h25-hdr10opt.heic`)
  shows the same with its two messages turned to filler; cleaned, it shows the same pixels in
  ImageIO too, its Apple v4 lookup-table profile rebuilt as the white point and `cicp` ImageIO draws
  it by (until the ninth review the profile was dropped, and ImageIO's pixels differed by up to
  93/255). An alternative transfer characteristics message (147) is still refused.
- **Pixels not square.** A `pasp` of 1:2 changes ImageIO's pixels.
- **A crop.** libheif refuses a `clap` fraction it can't hold ("Exceeded supported value range").
  The real `uh-gm-hevc.heic` is a 64 x 64 picture whose `clap` shows its top-left 16 x 16: it hides
  48 pixels on each axis, under the 64-pixel crop cap, and is kept.

## A color profile, field by field, as ImageIO reads it

B06-6's eighth review asked which of a profile's fields ImageIO draws by. Each row below was a
JPEG built from a gray-ramp picture with one field of a crushing matrix profile changed (a gray one
for the gray rows), decoded by ImageIO (macOS 26.7.3, 2026-12-15) against the same picture with no
profile, and then cleaned and decoded again. "Drawn" means ImageIO's pixels differ from the
picture's without a profile (by up to 107/255 for the crushing profile), "ignored" that they don't.
Every kept file decodes to the original's pixels (maxdiff 0) but the lookup-table rows' (1/255) and
the gray lookup table's beside a `cicp` (dropped like any gray lookup-table profile);
the refusals are where ImageIO draws by a profile the cleaner can't show the same.

| Field | Probed | ImageIO | The cleaner |
| --- | --- | --- | --- |
| `acsp` signature | missing | ignored | dropped |
| Size field | zero, 132, 4 short of the profile | drawn, read to the profile's true end | rebuilt from the true end |
| Size field | 100 past the profile, `FFFFFFFF` | ignored | dropped |
| Version | 2.1, 2.4, 2.255, 4.3, 4.4 | drawn | rebuilt, at its major version |
| Version | 0, 1, 3, 5 | ignored | dropped |
| Device class, RGB | `mntr`, `scnr` | drawn | rebuilt, written as `mntr` |
| Device class, RGB | `prtr` (2 and 4), `link`, `abst`, `spac`, `nmcl`, an unknown one | ignored (a matrix profile; a lookup-table one: the next row) | dropped (`prtr` was rebuilt and drawn until this review: maxdiff 102 against the original) |
| Device class, RGB, a lookup-table profile | `prtr`, `mntr`, `scnr`, `link` (`exv10/ReaganLargeJpg.jpg`'s printer's profile, its class changed) | drawn by its table whatever its class: 45/255 from none as `prtr`, `mntr` or `scnr`, 255 as `link` | dropped, as is any lookup-table profile without a `cicp` (the file kept, and the difference said: `index.ts`) |
| Device class, gray | `mntr`, `scnr`, `prtr` (2 and 4) | drawn | rebuilt, written as `mntr` |
| Device class, gray | `link`, `abst`, `spac`, `nmcl` | ignored | dropped |
| Color space | `RGB `, `GRAY` | drawn | rebuilt |
| Color space | `CMYK`, `Lab `, `XYZ `, `YCbr`, an unknown one; `GRAY` holding RGB tags; an RGB profile on a gray picture | ignored | dropped |
| Connection space | `XYZ ` | drawn | rebuilt |
| Connection space | `Lab ` | drawn on a gray profile, ignored on an RGB one | rebuilt on gray, dropped on RGB |
| Flags | each of the 32 bits alone, and all | drawn; bit 18 changes the pixels | kept, all 32 bits |
| Rendering intent | 1, 2, 3, 4, 65,536 | drawn the same | written as it is up to 3, as 0 past it |
| Illuminant | D65, zero | drawn the same | written as D50 |
| Attributes, id, CMM, creator | any value | drawn the same | written as zero |
| Tag count | one past the table | drawn | rebuilt |
| Tag count | far past the profile | ignored | dropped |
| A tag past the end | one the rebuild reads, one it doesn't | ignored | dropped |
| A tag in the header | one the rebuild reads (`rTRC`) | ignored | dropped |
| A tag in the header | one it doesn't read | drawn | passed over |
| Shared tag data | `wtpt` on `rXYZ`'s data, three primaries on one, text misaligned | drawn | rebuilt |
| Shared tag data | `gTRC` on `rXYZ`'s data | ignored | dropped |
| White point | missing, 16 bytes | drawn | refused (`icc.profileWithoutAWhitePoint`) |
| White point | zero, D65, D65 with a Bradford `chad` | drawn | rebuilt |
| Primaries | one missing, one 16 bytes | ignored | dropped |
| Primaries | one longer than 20 bytes | drawn | rebuilt |
| Tone curve | one missing, of an unknown type, of type `XYZ ` | ignored | dropped |
| Tone curve | `curv` of 0, 1 (gamma 0, 1, 3), 2, 256 and 4,096 points, decreasing; `para` 0 to 4; one per channel | drawn | rebuilt |
| Tone curve | `curv` of 4,097, 8,192, 65,535 points | drawn | refused (`icc.curvePast4096Points`) |
| Tone curve | `curv` whose count runs past its size; `para` 5; a short `para` | ignored | dropped |
| `chad` | identity, Bradford D65, any numbers, short, of type `XYZ ` | drawn the same | kept when readable, else left out |
| Two of a tag the rebuild reads | `rXYZ`, `wtpt` | drawn by the first | refused (`icc.profileTagTwice`) |
| Two of a tag the rebuild reads | `rTRC` | ignored | refused (`icc.profileTagTwice`) |
| A lookup table beside the matrix | `A2B0`, `A2B1`, `A2B0` and `A2B1`, `A2B1` and `B2A1`, version 4 | drawn by the table (1/255 from the matrix on these, whose tables match their matrices; 102 on `iccfmt/hyb-a2b0-b2a0`, whose table crushes tones) | dropped, the picture shown in sRGB |
| A `cicp` tag, RGB | beside a matrix: primaries 1, 9, 12, 2, 3 × transfer 1, 13, 16, 18, 2, 3 × matrix 0, 1, 9 × range 0, 1, version 4 and 2, plain and crushing curves (366 files) | drawn by its numbers alone: crushing curves draw as plain ones, and every cell differs from the same profile without it (up to 107/255) | carried, its four bytes as they are: maxdiff 0 on all 366 |
| A `cicp` tag, RGB | beside a lookup table or with no matrix: the grid below (480 files) | drawn by the cicp alone for PQ and HLG (16, 18), by the table or as no profile for every other transfer | rebuilt as its white point and cicp (with any `chad`) only in the cells ImageIO draws by the cicp, PQ or HLG over primaries 1, 5, 9, 11, 12 (maxdiff 0; libheif's HDR10 files with Apple's PQ lookup-table profile, dropped until the ninth review at up to 98, are kept at 0); every other dropped, the picture shown in sRGB (until the tenth round every one was rebuilt by its cicp: up to 107 from the original for an SDR transfer, where ImageIO draws by a crushing table; until the eleventh, PQ and HLG over 5 and 11 were dropped: 232) |
| A `cicp` tag, RGB | no white point | drawn otherwise than any profile with one (232 from none) | refused (`icc.profileWithoutAWhitePoint`) |
| A `cicp` tag, gray | beside a curve, a gray printer's | drawn by the cicp and the curve together (PQ moves it; sRGB and HLG leave the curve to draw) | carried: maxdiff 0 |
| A `cicp` tag, gray | beside a lookup table | drawn by the table and the cicp | dropped, the picture shown in sRGB, as any gray lookup-table profile (no honest one known) |
| A `cicp` tag | 11 or 16 bytes, of type `CICP` or `XYZ `; two of them | not probed in ImageIO | refused (`icc.cicpTagOfAnotherForm`; two: `icc.profileTagTwice`) |
| Size | 1.5 MiB, of a drawn kind | drawn | refused (`icc.colorProfilePast1Mib`) |
| Size | 1.5 MiB, a matrix profile of class `link` | ignored | dropped |
| Gray | `kTRC` beside RGB tags | drawn | rebuilt |

**The `cicp` grids.** One gray-ramp JPEG per cell: a profile with a `cicp` tag beside a matrix
(`mtx`) or a crushing lookup table and no matrix (`lut`), primaries 1, 2, 3 (reserved), 4, 5, 6, 9,
11, 12, 22 × transfer 1, 2, 3 (reserved), 4, 6, 8, 13, 14, 15, 16, 17, 18 × full and narrow range ×
versions 2 and 4: 960 files, cleaned and decoded by ImageIO against their originals (2026-12-15).
`K` is kept with the profile rebuilt, `d` the profile dropped; the number is the largest maxdiff of
the cell's four files. Every `K` is 0. Beside a matrix every cell is `K0`. Beside a lookup table:

| Transfer | Primaries 1, 5, 9, 11, 12 | Primaries 2, 3, 4, 6, 22 |
| --- | --- | --- |
| 1, 6, 8, 13, 14, 15 | d107 | d0 |
| 2, 3, 4, 17 | d0 | d0 |
| 16, 18 | K0 | d0 |

The 107s are SDR transfers, where ImageIO draws by the crushing table, which the cleaned file
can't show (a dropped lookup-table profile, `index.ts`). PQ and HLG over primaries 5 and 11 were
dropped until the eleventh round, at 232 from the original, as ImageIO draws them by the cicp;
they are rebuilt now, as over 1, 9 and 12 (the 32 files of those cells: maxdiff 0). So the rule
reads the cells ImageIO draws by the cicp: PQ and HLG over the primaries where dropping the
profile shows otherwise than the original.

A HEIC's `prof` beside an `nclx`, in either order, with the `nclx` naming BT.709, BT.2020 or PQ:
ImageIO and libheif draw by the profile, and the cleaned file, which keeps both, draws the same.

## Orientation: where ImageIO reads it

Probed on JPEGs, PNGs, WebPs and HEICs built from one 400 x 200 picture (macOS 26.7.3,
2026-12-15). The cleaned file carries one EXIF orientation and no XMP, so where ImageIO would turn
the picture by something the cleaner doesn't carry, the file is refused.

| Input | ImageIO | The cleaner |
| --- | --- | --- |
| EXIF Orientation, a SHORT of 1 to 8 | turns by it | carried |
| EXIF Orientation as a LONG, BYTE, SSHORT or two values; no entry; a broken header; no EXIF | ignores it, and turns by the XMP's | none read; the XMP is checked (below) |
| EXIF Orientation 0 or 9 | ignores it, and does not turn by the XMP's | none read; the XMP is checked, so a turning packet is refused though ImageIO wouldn't turn by it |
| Two Orientation entries in IFD0 | turns by the last (SHORT 6 then LONG 3: 6) | refused (`exif.secondOrientation`) |
| IFD0 of 255 or 300 entries | ignores the whole block | refused (`exif.directoryPast254Entries`); the largest real IFD0 holds 17 |
| A JPEG's EXIF before APP0, after APP2, after DQT, after XMP | turns by it | carried |
| A JPEG's EXIF or XMP after the first scan | ignores it | dropped unread |
| A JPEG's XMP signature with any byte but a NUL after its 28 characters (`\x01`, `X`, `a`, `<`, a newline, a tab, a space, `\xff`) | reads the packet behind it, and turns by it | refused (`jpeg.nearMissSegmentSignature`), as every near miss of a signature is (the signature table below); was: dropped unread |
| A JPEG's XMP in APP2 or APP13, or its signature in upper case | ignores it | refused all the same, a near miss (was: dropped unread) |
| A JPEG's XMP | turns by the last XMP APP1's `tiff:Orientation`; within a packet the first `rdf:Description`'s; reads an aliased prefix, `&#54;`, white space, `+6`, `06`, CDATA, single quotes, `rdf:value`, an internal entity's text | refused when any packet could turn the picture (`xmp.orientation`): every `Orientation` but the two upright spellings, and any markup declaration |
| A JPEG's XMP in UTF-16 little-endian without a byte-order mark; a WebP's in UTF-16 of any form | reads it, and turns by it, an internal entity's text too | refused when it names `Orientation` wide; a markup declaration found wide too, refused (`xmp.orientation`; until the pre-PR review a UTF-16 packet whose entity spelled the name was kept, and turned) |
| A JPEG's XMP in other UTF-16 or in UTF-32, a PNG's wide in any form, behind a UTF-8 byte-order mark, after a NUL; `rdf:Seq`, `exif:Orientation` | ignores it | refused all the same when it names `Orientation` or holds a markup declaration (the scan doesn't tell them apart) |
| A JPEG's ExtendedXMP | joins it with the main packet whatever its GUID or order, and turns by it | streamed in file order: honest one-GUID layouts scanned, every other layout refused |
| A PNG's `iTXt` keyed `XML:com.adobe.xmp`, compressed or not | turns by the first | refused when it could turn the picture |
| A PNG's `tEXt` or `zTXt` keyed for XMP | ignores it | refused (`png.nearMissChunkName`: a near miss of the `iTXt` that carries XMP; the signature table below), an honest refusal (libvips's `rotation/0.png` holds one, a `zTXt`); dropping it is owed |
| A PNG's ImageMagick raw EXIF profile | turns by it ahead of `eXIf`; of two, by the first | read in ImageMagick's exact form; another form refused (`png.rawProfileOfAnotherForm`), and a second raw profile (`png.secondRawProfile`); one beside an `eXIf` of another orientation refused (`png.twoOrientationsThatDiffer`) |
| A PNG's raw XMP profile | turns by it where EXIF gives none | refused when it could turn the picture |
| A PNG's raw `APP1`, `iptc`, `icc`, `icm`, `8bim` profiles | ignores them for orientation and color | dropped |
| A raw profile after the image data | ignores it | dropped unread |
| A WebP's announced XMP, before or after the image | turns by the first | refused when it could turn the picture |
| A WebP's XMP or EXIF the `VP8X` flags don't announce | ignores it | dropped unread |
| A HEIC's `irot` | turns by it; an EXIF orientation is then ignored, on the primary (nine real files) or moved to a tile, a thumbnail, an auxiliary image or nothing (an iPhone 15 Pro grid, with and without `miaf`: the same pixels) | carried; without `miaf`, an `Exif` item of an orientation but 1 that describes anything but the primary is refused all the same (`heif.orientationInExif`) |
| A HEIC's EXIF orientation with no `irot` or `imir` | turns by it when the `ftyp`'s compatible brands don't name `miaf`, ignores it when they do: adding `miaf` to `pp-iphone7.heic`'s brands stopped its turn, taking it from `Issue 437 (dotnet).heic`'s (a Galaxy S24 FE's) started one, and nothing else changed either; a major brand of `miaf`, or `MIAF`, doesn't count. Also ignored: an `irot` of 0 or an `imir` on the primary, an `Exif` item not linked to it by `cdsc`, one with an extent of unknown length (`konqi.heic`'s, which is empty), an orientation that isn't a SHORT; read the same with or without the `Exif\0\0` prefix after the offset | without `miaf`, every `Exif` item is read, whatever it describes, and one of an orientation but 1 or one the cleaner can't read (more than one extent, an offset past it) refuses the file (`heif.orientationInExif`): `pp-iphone7.heic` among them; but for one that describes only a primary with an `irot` or `imir`, which ImageIO ignores. With `miaf`, dropped, as ImageIO ignores it |
| A HEIC's XMP orientation | ignores it | dropped |

## Signatures: the exact form read, every near form refused

The ninth review's rule: where the cleaner recognizes a segment, chunk, box or item by an exact
form, a near miss of that form is refused (`malformed`), so the cleaner never depends on a decoder
ignoring it. Probed in ImageIO (macOS 26.7.3, 2026-12-15) on a sample of each, against the same
file without the segment or chunk. `Exif\0\xff` and `Exif\0` (an APP1 of five bytes), which the
review built, both begin with `Exif` and are not `Exif\0\0`: near misses, refused, whatever ImageIO
does with them (it turns only by the exact form). No real file holds a near miss but the two the
table lets through: ExifTool's `Adobe_CM` APP13 (`et9/ExifTool.jpg`), and an unannounced `XMP\0`
chunk in metadata-extractor's `Issue 473 (Java).webp`, which ImageIO ignores as it ignores any
unannounced XMP.

| Format | Exact form | Near forms refused | ImageIO on a sample |
| --- | --- | --- | --- |
| jpeg | `Exif\0\0` in APP1 | a payload in any APPn starting with `Exif` in any case that isn't the exact form in APP1 (`jpeg.nearMissSegmentSignature`) | turns by the exact form in APP1 only; ignores `exif`, `EXIF`, `Exif \0`, and the exact form in APP0, APP2 or APP13 |
| jpeg | `http://ns.adobe.com/xap/1.0/\0` in APP1 | the 28 characters in any case with any other byte after, or in another APPn | reads a packet behind any byte after the 28 characters; ignores the signature in APP2, APP13 or upper case |
| jpeg | `http://ns.adobe.com/xmp/extension/\0` in APP1 | the same, for its 34 characters | joins ExtendedXMP pieces by their offsets (ExifTool's `ExtendedXMP.jpg` writes its second piece first, and is kept) |
| jpeg | `ICC_PROFILE\0` in APP2 | `ICC_PROFILE` in any case with any other twelfth byte, or in another APPn | draws by a chunk whatever its twelfth byte (a space, `X`, `\x01`, `\xff`: 107/255 from none), and joins one so numbered 9 of 9 between two good ones; ignores `icc_profile`, `Icc_Profile`, and the chunk in APP1 or APP3 |
| jpeg | `MPF\0` in APP2 | `MPF` in any case, another terminator, another APPn | MPF in APP1: no change |
| jpeg | `JFIF\0` and `JFXX\0` in APP0 | the name in any case with another terminator, or in another APPn; and a first APP0 before the scan that is no JFIF header at all (`jpeg.firstApp0ThatIsNoJfifHeader`) | shows the picture at the density of the first APP0 before the scan whatever its signature (`jfif`, `JFIF `, `ABCD`, `JFI`, `JFXX`, NULs, `JFIFX`, `xJFIF`, version 9, after the frame header: each 96 x 32 for 72 by 144 dots an inch); ignores a second APP0, one after the scan, a short one; every real JPEG's first APP0 is JFIF |
| jpeg | `Adobe` in APP14 | `Adobe` in any case, or in another APPn; but Photoshop's APP13 `Adobe_CM`, which no decoder reads | draws by a transform only in APP14, exactly spelled (46/255 from without); ignores it in APP13, in lower or upper case |
| jpeg | `Photoshop 3.0\0` in APP13 | the name in any case, another terminator, another APPn | a resolution of 72 by 144 there changes nothing, in APP13, APP14 or lower case |
| webp | `VP8 `, `VP8L`, `VP8X`, `ALPH`, `ANIM`, `ANMF`, `ICCP`, `EXIF`, `XMP ` | a FourCC equal to one but for case or trailing spaces and NULs, or one a prefix of the other of three characters or more (`webp.nearMissChunkFourcc`); an `ICCP`, `EXIF` or `XMP ` near miss only where `VP8X` announces that kind, as ImageIO reads none unannounced | reads `EXIF`, `ICCP` and `XMP ` exact and announced only: `exif`, `Exif`, `EXI `, `iccp`, `ICC `, `ICCp` change nothing; `alph` and `ALP ` draw as no `ALPH` (255/255); `anim` changes nothing; `vp8x`, `VP8\0`, `vp8 `: the file doesn't open |
| png | every chunk type PNG and its extensions define (`IHDR` to `caBX`) | the type in any other case but a casing the spec defines (`mDCV` and `mDCv`, `cLLI` and `cLLi`) (`png.nearMissChunkName`) | `cicp`, `exif`, `eXIF`, `gama`, `srgb`, `phys`, `iccp` change nothing; `IccP`: the file doesn't open |
| png | `iTXt` keyword `XML:com.adobe.xmp`; `tEXt` and `zTXt` keywords `Raw profile type exif` and its siblings (`xmp`, `APP1`, `iptc`, `icc`, `icm`, `8bim`) | a keyword equal to one but for case or surrounding white space; `XML:com.adobe.xmp` in a `tEXt` or `zTXt` (`png.nearMissChunkName`) | a raw profile keyed `Raw profile type EXIF` or with a leading space, an `iTXt` keyed `xml:com.adobe.xmp` or with a leading space: ignored |
| heic | every box, item, property, reference and color type the cleaner reads (`ftyp` to `ster`) | a type equal to one but for case: `Irot`, `COLR`, `IREF`, `Meta`, `MDAT`, `exif`, `HVC1`, `CDSC`, `THMB`, `NCLX` (`heif.nearMissBoxOrItemType`) | not probed in ImageIO: refused by rule |
| heic | a `mime` item's content type `application/rdf+xml` | the type in another case or with parameters (`APPLICATION/RDF+XML;x=1`, `application/rdf+xml; charset=utf-8`, a trailing space) | ImageIO reads no HEIC XMP orientation or resolution (probed): refused by rule |

## HEIC: what each item and property is read for

Probed on `pp-iphone15pro.heic` (a grid of 48 tiles with an `irot`, a thumbnail, an auxiliary
image, an XMP `mime` item describing it, and an `Exif` item of orientation 6 describing the
primary; `miaf` among its brands), each changed one way, and decoded by ImageIO and libheif
against the file unchanged (2026-12-15). Anything the cleaner drops that ImageIO applies is
refused.

| Site | ImageIO on the original | The cleaner |
| --- | --- | --- |
| The `Exif` item moved to a tile, the thumbnail, the auxiliary image, the primary and a tile, or nothing; with `miaf` | the same pixels: turned by the `irot` alone | kept; the same (maxdiff 0, libheif too) |
| The same without `miaf` | the same pixels | refused (`heif.orientationInExif`): an orientation but 1 in any `Exif` item |
| The `Exif` item on the primary alone, without `miaf` | the same pixels | kept; the same |
| An iPhone 7 grid with no `irot` (`pp-iphone7.heic`), its item moved to a tile (the review's) | no longer turns | refused, as the unchanged file is |
| The XMP `mime` item moved to a tile or to the primary, with or without `miaf` | the same pixels | dropped; the same |
| `irot` or `imir` on a tile | turns or mirrors that tile (22 and 19/255) | refused (`heif.tileWithATransformation`) |
| `clap` on a tile | doesn't open the file | refused (`heif.tileWithATransformation`) |
| `pasp` of 1:2 on a tile | draws the whole picture otherwise (230/255) | refused (`heif.pixelsThatAreNotSquare`) |
| An `nclx` on a tile, after or before its profile | the same pixels | kept; the same |
| `irot`, `imir`, `clap`, `pasp` or an `nclx` on the auxiliary image or the thumbnail | the same pixels | dropped with the item; the same |
| A reference of another kind to the primary: the `Exif` item's `cdsc` renamed `prem` (with and without `miaf`), a `base` from the auxiliary image, a `font` from the `Exif` item, the auxiliary image's `auxl` renamed `zzzz` | the same pixels | refused (`heif.referenceOfAnotherKindToThePicture`), whatever ImageIO does with it |
| A `thmb` from the thumbnail to a tile; a `dimg` from the thumbnail to the grid | the same pixels | dropped with the thumbnail; the same |

### A thumbnail listed ahead of the primary

Nokia's `MIAF004` (`pitm` 1005; items 1002 and 1005, both `hvc1` and shown; `thmb` 1002 → 1005)
looked, in ImageIO's thumbnail API at the primary's index and in `sips`, as though its 128 x 72
thumbnail were drawn in place of its 1,280 x 720 primary. What is true, read on it and on pictures
built to differ (2026-12-15): ImageIO lists the shown pictures in id order, so the thumbnail is the
image at index 0 and the primary at index 1. At the primary's index the full decode draws the
primary. The thumbnail API asked to draw from the image there
(`kCGImageSourceCreateThumbnailFromImageAlways`), and `sips`, return the primary's picture scaled
to the size of the picture listed below it: `MIAF004`'s thumbnail is a downscale of its primary,
which read as the thumbnail drawn. A reader that takes index 0 shows the lower picture itself. What
lists a picture below the primary was found by changing one thing at a time on `MIAF004` and on
`pp-iphone15pro.heic` (primary 49, a grid; tiles 1 to 48 hidden; thumbnail 50 → 49; auxiliary
image 51, hidden; XMP 52; `Exif` 53) and reading the thumbnail API's size at the primary's index.
A shown `thmb` item listed below the primary is refused for that
(`heif.thumbnailListedAheadOfThePrimary`: a thumbnail shown, with an id below the primary's and no
greater than its item's); of the 324 real HEICs, 107 of which hold a thumbnail, only `MIAF004` has
one. A shown lower picture with no reference at all (`exp11/thm2/ip-iref-free.heic`, `MIAF004` with
its `iref` made a `free` box) has the same effect and is kept: the cleaned file holds the primary
alone.

| Change | ImageIO's thumbnail API at the primary's index: a picture the size of |
| --- | --- |
| `MIAF004` as it is | the thumbnail |
| Its `iinf`, `iloc` or `ipma` reordered, the primary first; all three | the thumbnail |
| The two ids swapped (the thumbnail's higher), with or without `iinf` reordered | the primary |
| The thumbnail hidden | the primary |
| The `thmb` renamed `xxxx`; the thumbnail's item type renamed | the primary |
| The thumbnail of an item that isn't there; of itself | the primary; the thumbnail |
| The iPhone's thumbnail given an id below the primary's (49 or 1) | the thumbnail |
| The same, the thumbnail hidden | the primary |
| The same, the thumbnail of a tile (1, below it) | the primary |
| The thumbnail of the auxiliary image (51), below the primary (50) | the thumbnail |
| The thumbnail (1) of a tile (2) | the thumbnail |
| The auxiliary image, the `Exif` item, or both, given the lowest ids | the primary |
| A tile given an id above the primary's; a tile and the primary swapped | the primary |
| `MIAF004`'s `iref` made a `free` box, or removed (`ip-iref-free.heic`, `x-norefs.heic`: two shown `hvc1`, no reference at all, the 128 x 72 below the primary) | the thumbnail (ImageIO lists two images; full decode at index 1: the primary; kept, the cleaned file listing one image, the primary, maxdiff 0 in the full decode) |

On a phone's thumbnail of another picture (`zPug_3`, a kept real file: shown pictures 1, 6 and 9,
the primary 6, grid thumbnails 3 and 5 of 1 and 8 of 6), ImageIO lists picture 1 first and draws
the primary at its index; changed so that a thumbnail of 6 or 9 has an id below 6, it lists that
thumbnail first and still draws the primary at its index. Such a file is refused too: the rule reads
the ids, not which image ImageIO draws, and no real file has the shape. The real file's thumbnails
each have an id above their item's, are not listed, and it is kept.

## Shown shape: every size and shape field

Each format's fields that set the size or pixel shape a viewer shows, what the cleaner does with
them, and ImageIO on the original and the cleaned file (a 96 x 64 picture; macOS 26.7.3,
2026-12-15). The cleaned file keeps a JFIF density or `pHYs` and no EXIF or XMP, so where ImageIO
would show the original by one of those in another shape, the file is refused.

| Format | Field | ImageIO on the original | The cleaner | Verdict |
| --- | --- | --- | --- | --- |
| jpeg | the frame's width and height | the picture's size | copied | — |
| jpeg | JFIF density, dots an inch or a centimeter, unequal | that shape (96 x 32 for 72 by 144) | rebuilt; the same | — |
| jpeg | JFIF density of no unit or unit 3, or a zero | ignored | rebuilt, unit 3 written as no unit and a zero as 1; the same | cannot |
| jpeg | a first APP0 before the scan that isn't a JFIF header | its density, as a JFIF header's | refused (`jpeg.firstApp0ThatIsNoJfifHeader`) | refuse |
| jpeg | a second APP0, one after the scan, a short one | ignored | dropped | cannot |
| jpeg | EXIF X and Y resolution unequal, any unit; one axis alone | that shape, over the XMP's and the JFIF's; one axis changes nothing | refused (`exif.resolutionImageIoShowsOtherwise`) | refuse |
| jpeg | EXIF resolution equal over a JFIF density unequal | square | refused | refuse |
| jpeg | EXIF `PixelXDimension` and `PixelYDimension`, LONG or SHORT | ignored | dropped | cannot |
| jpeg | XMP `tiff:XResolution` and `tiff:YResolution` unequal: attribute or element, an aliased prefix, no denominator, a decimal, white space, unit 3, the last packet's of two, a UTF-16 packet | that shape where EXIF gives none (EXIF's wins either way) | refused (`exif.resolutionImageIoShowsOtherwise`; until the tenth round kept, shown 96 x 64 against 96 x 32); either name in UTF-16 or UTF-32, found as a wide `Orientation` is and never decoded, refused as a resolution unproven (`exif.resolutionImageIoShowsOtherwise`; until the eleventh round kept, and in it reported as `xmp.orientation`) | refuse |
| jpeg | XMP resolution equal over a JFIF density unequal | square, over the JFIF's | refused | refuse |
| jpeg | XMP resolution equal (`72/1` and `144/2` alike), in the exact forms honest writers use, under any prefix (`tiff:XResolution="300/1"`, GIMP's `<exif:XResolution>72</exif:XResolution>`) | square | dropped; the same (honest files in all three formats: Lightroom's, Nokia's, Nikon's, Pillow's, a .NET PNG, and GIMP's three JPEGs of the tenth review, refused until the eleventh round) | — |
| jpeg | XMP resolution in any other form (`72.2`, an entity, white space, a sign); one axis alone, or a packet holding more of one axis than the other; an `exif:` pair unequal | `exif:` and one axis alone ignored | refused when not provably square (`xmp.ts`; until the eleventh round one axis alone in the exact form was kept, and every `exif:` pair refused); one axis alone, which ImageIO ignores, is refused by the near-miss rule: it misses the exact form the cleaner reads, a pair, and no real file has it | refuse |
| jpeg | XMP `exif:PixelXDimension`; an APP13 resolution | ignored | dropped | cannot |
| png | `IHDR` width and height | the picture's size | copied | — |
| png | `pHYs` in meters, unequal | that shape | kept; the same | — |
| png | `pHYs` of no unit | ignored | kept; the same | cannot |
| png | an `eXIf` or raw EXIF profile's resolution unequal, or equal over a `pHYs` unequal | the EXIF's shape | refused | refuse |
| png | XMP resolution, as a JPEG's | that shape (96 x 32 for 72 by 144) | refused as a JPEG's, a wide name too | refuse |
| png | `sCAL`, `oFFs`, an `eXIf` `PixelXDimension` | ignored | dropped | cannot |
| webp | the frame's size, and the `VP8X` canvas | the picture's size | copied; a canvas of another size refused (`webp.canvasSize`) | — |
| webp | an announced EXIF's resolution unequal, or one axis alone | that shape, whatever the unit; one axis changes nothing | refused | refuse |
| webp | an unannounced EXIF's resolution | ignored | dropped unread | cannot |
| webp | an announced XMP's resolution | that shape | refused as a JPEG's, a wide name too | refuse |
| webp | EXIF or XMP `PixelXDimension` | ignored | dropped | cannot |
| heic | `ispe` | the size drawn from the top left | kept; any size but the picture's refused (`croppedContent`) | refuse |
| heic | `pasp` but 1:1 | drawn otherwise | refused | refuse |
| heic | `clap` | crops | kept under the crop cap; another form refused | refuse |
| heic | `irot` and `imir` | turns and mirrors | carried | — |
| heic | a grid's size and trim | the grid's size | kept under the trim caps | — |
| heic | EXIF or XMP resolution unequal, with and without `miaf` | ignored (`pp-iphone7.heic`) | dropped | cannot |

## What a decoder reads to choose orientation, color and tone, or shown size

The eighth review's list of inputs, each probed on the original and the cleaned file in ImageIO
(macOS 26.7.3, 2026-12-15; HEICs in libheif 1.23.1 too; the JPEG table rows in libjpeg-turbo's
`djpeg` too, on libjpeg-turbo's `testorig.jpg` and `jpegtran -optimize` copies of it, progressive
and in three sequential scans). "The same" means the cleaned file decodes to the original's pixels
at the original's shown size and orientation (maxdiff 0).

| Format | Input | ImageIO on the original | The cleaned file | Verdict |
| --- | --- | --- | --- | --- |
| jpeg | EXIF ColorSpace 1, 2, `FFFF` or none, with an InteropIndex of R03, R98 or none (8 probes) | draws as without them: reads neither for color | dropped; the same | cannot |
| jpeg | EXIF WhitePoint (`0x13E`), PrimaryChromaticities (`0x13F`) or Gamma (`0xA500`), no ICC profile: each alone, and every pair but WhitePoint with PrimaryChromaticities (WhitePoint with Gamma, PrimaryChromaticities with Gamma) | draws as without them | dropped; the same | cannot |
| jpeg | EXIF WhitePoint and PrimaryChromaticities together, with or without Gamma, no ICC profile | in the full decode the two alone draw as nothing (maxdiff 0 from without them), and a Gamma in the EXIF directory beside them turns them on: Adobe RGB's numbers 85/255 from without them (Gamma 2.2 or 3.0; 1.0, 97), primaries swapped 255, sRGB's own 0; without a Gamma only the thumbnail API changes (85, swapped 255), and with one both paths draw the same figures (re-probed 2026-12-15 on `exp11/h1`); a Gamma in the first IFD (`ia10-jpg-tests/87_OSError.jpg`) turns nothing on in the full decode; the review's reproducers 85 to 133 | dropped, so the cleaned file shows as without them; five real files of `realFiles.md`'s tenth review, 26 to 71 by the thumbnail API, and 71, 0, 41, 0 and 0 by the full decode (two hold no Gamma, one holds it in the first IFD) | kept, and said (`index.ts`): not refused, as honest cameras write them, and not rebuilt (an owed improvement: the cleaner would write the profile they name) |
| jpeg | the same three beside an ICC profile | draws by the profile | the profile rebuilt, the tags dropped; the same | cannot |
| png, webp, heic | the same three, each alone, in pairs and all three, in a PNG's `eXIf`, a WebP's announced EXIF, a HEIC's `Exif` item (beside an `nclx`, and with no color box) | draws as without them | dropped; the same | cannot |
| jpeg | the EXIF APP1's place: before APP0, after APP2, after DQT, after XMP | turns by it in each | carried; the same | — |
| jpeg | the EXIF APP1 after the first scan | ignores it | dropped unread; the same | cannot |
| jpeg | ICC chunks whose counts differ (1 of 2 then 2 of 3; 1 of 3 then 2 of 2; 1 of 1 then 2 of 2) | draws by their data joined in file order (a crushing profile: 107/255 from none) | refused (`jpeg.colorProfileChunksThatDisagree`; was: dropped, 107 from the original) | refuse |
| jpeg | ICC chunks with a number missing (1 and 3 of 3; 2 of 2 alone; 1 and 2 of 3 holding the whole profile) | draws by the joined data whenever it is a whole profile | refused (was: dropped) | refuse |
| jpeg | an ICC chunk number twice (1, 1 and 2 of 2; 1, 2 and 2 of 2; a whole 1 of 1 twice) | draws by the first sequence | refused (`jpeg.secondColorProfile`, as before) | refuse |
| jpeg | an ICC chunk number twice, the two holding one profile (1 of 2, then the rest numbered 1 of 2 again) | draws by the joined data | refused (was: dropped) | refuse |
| jpeg | ICC chunks out of order (2 then 1 of 2; 3, 1, 2 of 3; 1, 3, 2 of 3) | joins them as they lie, which is no profile, and draws none | dropped (was: rebuilt in number order, 107 from the original) — the same | — |
| jpeg | ICC chunk numbers out of order with the data in order (2 of 2 holding the first half, then 1 of 2) | draws by the joined data | refused (was: joined in number order, no profile, and dropped: 107 from the original) | refuse |
| jpeg | an ICC count of 0, a number of 0, or a number past its count (1 of 0, 0 of 0, 0 of 1, 2 of 1) | draws by the data | refused (was: dropped) | refuse |
| jpeg | one ICC chunk claiming 2 with only 1 present: holding the whole profile, or half | draws by the whole; draws none for the half | refused for the whole (was: dropped); the half dropped, the same | refuse |
| jpeg | an APP2 under 14 bytes (any signature, `ICC_PROFILE\0` itself among them) before or between the chunks | reads no chunk past it: draws none | dropped (was: rebuilt, 107 from the original) — the same | — |
| jpeg | an APP2 under 14 bytes after the profile; one of 14 bytes or more (MPF, FlashPix, any) before, between or after; an APP3 or COM between | draws by the profile | rebuilt; the same | — |
| jpeg | a profile's size field smaller than its chunks (300 of a 1.1 KB profile in two chunks) | draws by all of it | rebuilt; the same | — |
| jpeg | APP13 (Photoshop) resources: an EXIF block of orientation 6, an XMP packet of orientation 6, a resolution, a thumbnail, the untagged-color flag beside a crushing profile | ignores each: upright, its own shape, the profile still drawn | dropped; the same | cannot |
| jpeg | MPF and a gain map after the primary picture (Ultra HDR's, Apple's) | draws the original by its gain map | dropped; differs by 6 to 116/255 on the real files (the eighth review's ten Pixel 6 Pro samples: 17 to 116) | kept, and said (`index.ts`: an HDR photo shows in standard range); how an HDR display shows either: **could not tell** (the comparison decodes to 8-bit sRGB) |
| heic | a thumbnail whose picture differs from its primary's (`exp11/multi/thumb-above-diff.heic`: a 160 x 120 thumbnail of other pixels, of the 640 x 480 primary) | Quick Look (at 128 pixels), the Finder and the default thumbnail API (`kCGImageSourceCreateThumbnailFromImageIfAbsent`) show the thumbnail's picture; the full decode shows the primary | the thumbnail dropped: Quick Look, the Finder and the default thumbnail API show the primary's picture; the full decode the primary, the same (maxdiff 0) | kept, and said (`index.ts`): a thumbnail view of such a file changes |
| jpeg | an EXIF thumbnail whose picture differs from the primary's (`exp11/multi/jthumb.jpg`) | Quick Look ignores it: its thumbnail is drawn from the primary | the EXIF block dropped; Quick Look's thumbnail byte for byte the same | cannot |
| jpeg | JFIF density of unequal axes (72 by 144 dots an inch) | shows it in that shape (400 x 200 as 400 x 100) | the JFIF header kept; the same | — |
| jpeg | JFIF density of no unit (an aspect of 1 by 2) | ignores it | kept; the same | — |
| jpeg | EXIF X and Y resolution unequal (72 by 144) | shows it in that shape, over the JFIF's | was kept and showed as stored; refused (`exif.resolutionImageIoShowsOtherwise`) | refuse |
| jpeg | EXIF resolution equal, over a JFIF density unequal | shows the EXIF's shape | refused | refuse |
| jpeg | EXIF resolution unequal with orientation 6 | the comparison showed no shape change: **could not tell** why | refused, as above | refuse |
| jpeg | 3 components with ids `R`, `G`, `B`: with JFIF, without, with an Adobe transform of 1 | draws each | the same | cannot |
| jpeg | 3 components with ids 1, 2, 3: without JFIF, with an Adobe transform of 0, with both | draws each (within 1/255 of the JFIF base) | the same | cannot |
| jpeg | 4 components (CMYK): an Adobe transform of 0 or 1, no Adobe marker, no marker but JFIF | draws each, each change of marker moving its colors (by 97/255 from the camera file's) | the same | cannot |
| jpeg | an invalid Huffman table no scan reads: review 3's `leak/jdc.jpg`, DC tables of 255 nine-bit codes whose symbols run past 15 | draws the original 59/255 away from the file without them (libjpeg-turbo draws both alike) | refused (`jpeg.invalidHuffmanTable`; was: dropped, 59 from the original) | refuse |
| jpeg | a valid DC table no scan reads before a progressive DC refinement scan, in the slot the refinement names (0) or another (1) | draws as without it (libjpeg-turbo too) | dropped; the same in both | cannot |
| jpeg | a valid DC table between AC scans, before the DC refinement or after it; a valid AC table in slot 3 there; one in slot 0 before chroma AC scans that read slot 1 | draws as without it (libjpeg-turbo too) | dropped; the same in both | cannot |
| jpeg | a valid DC or AC table after the last scan, progressive or baseline | draws as without it (libjpeg-turbo too) | dropped; the same in both | cannot |
| jpeg | a Huffman table redefined between scans that read the same slot (`jpegtran -optimize`'s progressive file: AC slot 1 for Cr, then again for Cb; its three-scan sequential file) | draws each scan by the table before it (libjpeg-turbo too) | each definition kept where it stands: byte for byte | — |
| jpeg | a slot defined twice before the first scan: a valid unrelated table, then the file's own; the file's own, then an unrelated one | draws by the second: the first order as the file, the second 255/255 off (libjpeg-turbo too, reporting a bad code) | the first order: the earlier one dropped, the same in both; the second refused (`jpeg.noSuchHuffmanCode`) | — |
| jpeg | a valid table in slot 2 or 3, which no scan names; one in slot 4 or 15, or of class 2 | draws as without it; does not open the second kind (libjpeg-turbo: "Bogus DHT index") | dropped, the same in both; refused (`jpeg.dht`) | cannot |
| jpeg | a DAC segment (arithmetic conditioning) in a Huffman file: before the frame, before the scan, between progressive scans | ignores it (libjpeg-turbo too) | refused (`jpeg.unexpectedMarker`), as before | refuse |
| jpeg | a DQT redefined after its component's first scan (progressive: slot 0 after Y's, slot 1 after the DC scan; sequential: slot 0 after Y's; after a baseline file's scan) | draws as without it (libjpeg-turbo too) | dropped; the same in both | cannot |
| jpeg | a DQT redefined after the frame and before its component's first scan (three sequential scans: slot 1 before Cb's, or between Cb's and Cr's) | draws by the table the slot held at the frame; **libjpeg-turbo latches the new one** (143/255 from ImageIO's) | both definitions kept, byte for byte: each decoder draws the cleaned file as it drew the original | — |
| jpeg | a slot the frame names, defined only after the frame and before its component's first scan | does not open it (libjpeg-turbo draws it) | kept, byte for byte; ImageIO opens neither | — |
| jpeg | a DQT no component names: slot 3 before the frame, slot 2 before the scan | draws as without it (libjpeg-turbo too) | dropped; the same in both | cannot |
| png | `acTL`: of 0 frames, with the default image a frame, with it not a frame | opens none, the default image, the default image | refused (`png.animatedPng`) | refuse |
| png | `tRNS` naming a color, with `bKGD`, in either order | draws the color transparent; ignores `bKGD` (the same as `tRNS` alone) | both kept; the same | cannot |
| png | `pHYs` of unequal axes in meters (2,835 by 5,670) | shows it in that shape (64 x 64 as 64 x 32) | kept; the same | — |
| png | `pHYs` of no unit (1 by 2) | ignores it | kept; the same | — |
| png | `eXIf` X and Y resolution unequal, or equal over a `pHYs` that isn't | shows the EXIF's shape, over `pHYs` | refused (`exif.resolutionImageIoShowsOtherwise`) | refuse |
| webp | the `VP8X` animation flag with no frames | does not open it | refused (`webp.animatedWebp`) | refuse |
| webp | the `VP8X` alpha flag with no `ALPH` | draws it opaque | the same | cannot |
| webp | EXIF X and Y resolution unequal, the `VP8X` announcing the EXIF | shows it in that shape, whatever the unit (96 x 64 as 96 x 32; the eighth review read it as keeping the shape) | refused (`exif.resolutionImageIoShowsOtherwise`), as is one axis alone | refuse |
| webp | the same EXIF the `VP8X` doesn't announce | ignores it | dropped unread; the same | cannot |
| heic | `prof` beside an `nclx` (BT.709, BT.2020, PQ), either order | draws by the profile (libheif too) | both kept; the same in both | cannot |
| heic | an `nclx` of PQ alone | draws it (not compared with the picture without it) | kept; the same | cannot |
| heic | EXIF X and Y resolution unequal | reports the resolution, keeps the shape | dropped; the same | cannot |
| heic | EXIF or XMP orientation | see the orientation table above | not carried; EXIF ImageIO turns by refused (`heif.orientationInExif`) | refuse |
| heic | no `colr`, the SPS's VUI naming BT.2020 and PQ, BT.709 and sRGB, or no color | draws by the VUI (PQ: 228/255 from no color); with no color in either, an 8-bit picture by the `ftyp`'s `miaf` too (the brand table) | kept as coded, `miaf` carried; the same | cannot |
| heic | a `prof` ImageIO doesn't draw by (a printer's; a lookup table's), over a VUI or an `nclx` naming BT.2020 and PQ, or Display P3 with sRGB's curve; plain and crushing profiles | draws as sRGB: the profile hides the VUI and the `nclx` | was: profile dropped, the VUI or `nclx` then drawn (227 and 36/255 from the original); refused (`heif.colorADroppedProfileHid`) | refuse |
| heic | the same profiles over a VUI or `nclx` of BT.709 and sRGB, BT.709's own, or unspecified (2, 2), or none | draws as sRGB | profile dropped; the same (maxdiff 0) | — |
| heic | a matrix profile ImageIO draws by, over any of those VUIs or `nclx` | draws by the profile | rebuilt; the same | cannot |
| heic | Apple's Display P3 profile byte for byte (its 536- and 548-byte versions) or its ITU-R BT.2020 one, on a picture cropped by a `clap` or of odd size whose VUI names no color, with no `nclx` | converts YCbCr to RGB by the matrix the profile implies, BT.601's for Display P3 and BT.2020's for BT.2020: the original draws as the cleaned file does with an `nclx` matrix of 5 or 6 (9 for BT.2020) added, and the cleaned file as with a matrix of 1 (BT.709). ImageIO knows the profile by its MD5, the profile's own ID: changing its date, CMM, platform, maker, creator, model, attributes, version, illuminant, text, white point or a curve took it off that path; changing its flags, intent or ID didn't. At an even size every profile drew the same | rebuilt, and so no longer known to ImageIO: 29 to 52/255 off on the reviews' reproducers (51 and 52 on an honest `heif-enc` odd-sized crop of a Display P3 photo, `exp11/thumbgen/src-odd-*.heic`), 39 (Display P3) and 23 (BT.2020) on files built with `sips` and `heif-enc`; Adobe RGB, ROMM RGB, BT.709, DCI-P3 and Generic RGB profiles drew the same exact and rebuilt (0) | kept, and said (`index.ts`): no kept real file is of that kind, and every one holding either profile decodes to its original's pixels |
| heic | an `nclx` of unspecified (2, 2) over a VUI of PQ, no profile; one of BT.709 and sRGB over the same | draws by the VUI; by the `nclx` | kept; the same | cannot |
| png | `gAMA` of 1.0 (and a wide `cHRM`) beside a profile cut short, with an empty keyword or a method byte of 1 | draws no gamma: the profile hides it (73/255 from the gamma drawn) | was: profile dropped, the gamma then drawn (73 from the original); refused (`png.gammaADroppedProfileHid`) | refuse |
| png | `gAMA` of 1.0 beside a printer's or a lookup-table profile, or one that doesn't inflate | draws the gamma | profile dropped, the gamma kept: the same; now refused all the same, as the cleaner can't tell the two kinds apart | refuse |
| png | `gAMA` within 5 of 45,455, with no `cHRM` or one within 5 of sRGB's, beside a dropped profile | draws as no gamma (45,440 and a `cHRM` 50 off differ by 7 and 10/255) | profile dropped; the same | — |
| png | `cHRM` alone, wide or sRGB's | ignores it without a `gAMA` | kept; the same | cannot |
| png | `mDCv` and `cLLi` (100 and 10,000 nits), each alone and both, before or after the image data, under a `cICP` of PQ or HLG | ignores them in its default, SDR and HDR decodes (0 against the file without them) | kept as they are before the image data, dropped after it; the same | cannot |

Inputs kept byte for byte, and why the original and cleaned file decode them alike:

- **A JPEG's restart interval** (`DRI`). Kept in its place among the tables and scans whenever a
  scan runs under it, and every restart marker in the scan data is copied with it, so each scan
  decodes under the interval it had. An interval no scan runs under is dropped: no decoder reads
  it. One marker is left out: a restart marker one past the count, directly before EOI at the end
  of a sequential file's last scan and carrying the next index, which Samsung's Galaxy S10 (4032
  x 3024, `pp11/assets__samples__samsung-motion-photo.jpg`) and Casio's EX-S1 write after their
  last MCU. ImageIO and libjpeg decode such a file whole, and the cleaned file, without the
  marker, decodes the same (maxdiff 0 in ImageIO's full decode and thumbnail API, and djpeg's
  output byte for byte); until the twelfth round both were refused (`jpeg.restartCount`). Two
  markers past the count, one of another index, one before another marker or after fill, and one
  in a progressive file's scan, which none of the 3,028 JPEGs in the reviews' folders shows, are
  copied and refused as before.
- **A progressive JPEG's scan order and spectral selection.** Every scan header is copied as it
  is, its data with it, in the original's order, and the tables each one reads are in place
  before it; what can differ is a table the cleaner holds no scan reads. Of the 347 distinct files
  in every corpus the reviews hold with a restart interval (153), progressive scans (62) or
  interlacing (139), 336 are kept, and each decodes at maxdiff 0 in ImageIO but those whose gain
  map, MPF image or lookup-table profile is dropped (`index.ts` says so). **One hostile file
  differed, and is now refused**: review 3's `leak/jdc.jpg` defines DC tables of 255 nine-bit
  codes between its AC scans, their symbols its payload's bytes, which the cleaner dropped as no
  scan reads them; ImageIO drew the original 59/255 away from the cleaned file (libjpeg-turbo
  decoded all three alike). A single such table before the DC refinement scan made the
  difference, one after it none, and the file's own DC tables put there changed nothing: ImageIO
  seems to stop refining at a DC table no decoder could use. A table that is no real Huffman table
  is now refused wherever it stands, read or not (`jpeg.invalidHuffmanTable`), and a valid one no
  scan reads changes no pixel in either decoder wherever it stands (the table above).
- **A PNG's interlace method.** IHDR is copied byte for byte and the IDAT run with it, so a
  decoder de-interlaces the same data the same way (all 139 interlaced PNGs above: maxdiff 0).
- **A PNG's `mDCv` and `cLLi`.** Kept byte for byte where they stand before the image data, and
  ImageIO doesn't draw by them where they do (the table above); dropped after it, where a decoder
  ignores them.
- **An HEVC picture's SPS, and its VUI.** Every parameter set is kept as coded. ImageIO draws by
  the VUI's color only where no `colr` box is drawn instead, and the table above says where a
  dropped profile would let it through, which is refused. Where a predicted reference picture set
  keeps a picture its delta moves to 0, decoders read the bits after it apart (H.265 and libde265
  leave the picture out, FFmpeg counts it in), so the VUI can't be read for sure: under a dropped
  profile, refused (`heif.colorADroppedProfileHid`; until the pre-PR review read as FFmpeg reads
  it). No real file holds one.

Not probed: any decoder but ImageIO, libheif, libjpeg-turbo and libwebp.
