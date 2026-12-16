# Real-encoder fixtures

Files real encoders wrote, for `../../fixtures.test.ts`. They were made on macOS 26.7.3 on
2026-12-14, and nothing in the suite remakes them. Each is the same 128 x 96 Display P3 picture:
a gradient, a yellow bar pointing up so a turn shows, and a little noise so it compresses like a
photo. Each file carries:

- GPS: latitude 44.98765 N, longitude 93.26543 W, altitude 256.5 m, date stamp 2026:12:14 and
  time stamp 15:08:07 (UTC)
- EXIF times: `DateTimeOriginal` 2026:12:14 09:08:07 with `OffsetTimeOriginal` -06:00, and
  `DateTimeDigitized` a second later, 09:08:08, with -06:00, so a test can tell which was read
- TIFF `DateTime` 2027:01:02 03:04:05, a modification time that must never be read as when the
  photo was taken
- EXIF: a user comment and a lens model, `PLANTED-EXIF-COMMENT` and `PLANTED-LENS`
- TIFF: make, model and artist, `PLANTED-MAKE`, `PLANTED-MODEL` and `PLANTED-ARTIST`
- IPTC: city and caption, `PLANTED-CITY` and `PLANTED-CAPTION`
- XMP: `xmp:Label` and `photoshop:City`, `PLANTED-XMP-LABEL` and `PLANTED-XMP-CITY`
- an embedded thumbnail (ImageIO doesn't write one into a PNG)

| File | Bytes | Made by | Orientation |
| --- | ---: | --- | ---: |
| `jpeg-baseline-o1.jpg` | 12,583 | ImageIO, baseline, with a restart interval | 1 |
| `jpeg-progressive-o6.jpg` | 12,443 | ImageIO, progressive | 6 |
| `png-o6.png` | 28,274 | ImageIO | 6 |
| `heic-o1.heic` | 7,865 | ImageIO (`irot` 0) | 1 |
| `heic-o2.heic` | 7,876 | ImageIO (`irot` 0, then `imir` 1) | 2 |
| `heic-o3.heic` | 7,865 | ImageIO (`irot` 2) | 3 |
| `heic-o4.heic` | 7,876 | ImageIO (`irot` 0, then `imir` 0) | 4 |
| `heic-o5.heic` | 7,876 | ImageIO (`irot` 1, then `imir` 0) | 5 |
| `heic-o6.heic` | 7,865 | ImageIO (`irot` 3) | 6 |
| `heic-o7.heic` | 7,876 | ImageIO (`irot` 1, then `imir` 1) | 7 |
| `heic-o8.heic` | 7,865 | ImageIO (`irot` 1) | 8 |
| `webp-lossy-o6.webp` | 8,800 | `cwebp -q 80 -metadata all jpeg-progressive-o6.jpg` | 6 |
| `webp-lossless-o1.webp` | 19,922 | `cwebp -lossless -metadata all jpeg-baseline-o1.jpg` | 1 |
| `heic-slices.heic` | 8,494 | libheif 1.23.1 with x265 4.2, in four slices (below) | 1 |

## Remaking them

```sh
swiftc -O make.swift -o /tmp/make-fixtures
/tmp/make-fixtures .
cwebp -q 80 -metadata all jpeg-progressive-o6.jpg -o webp-lossy-o6.webp
cwebp -lossless -metadata all jpeg-baseline-o1.jpg -o webp-lossless-o1.webp
```

`make.swift` writes the eleven ImageIO files; a second argument writes only the names it starts
(`heic-o` for the eight HEICs). `heic-o2`…`o5`, `o7` and `o8` were added later the same day, by
running it with `heic-o` and copying those six: they pin how ImageIO writes a mirror (`imir` 1 is
a left-right flip, 0 top to bottom). `cwebp` 1.6.0 (Homebrew) copies the JPEG's EXIF
(with its GPS and thumbnail), its XMP and its color profile into the WebP. Another macOS or `cwebp`
version writes different bytes, so a remade file can change what the tests count. They assert on
what the file holds, not on its exact bytes.

All thirteen were remade together later on 2026-12-14, with the commands above, when the EXIF
times, the GPS time stamp and the TIFF `DateTime` were added. What `cleanImage` reads back as the
file's facts, from every one of the thirteen, is the planted values: taken at local
`2026-12-14T09:08:07`, offset -360 minutes, UTC 2026-12-14 15:08:07 (`1797260887000` ms); latitude
44.98765, longitude -93.2654306, altitude 256.5 m. ImageIO stores the GPS seconds to hundredths
(`5555/100` for the longitude), which is why it reads back as -93.2654306 after rounding to seven
places, and it writes no `GPSAltitudeRef` for an altitude above sea level.

`heic-slices.heic` is the one file not of the planted set: a picture in several slices (an encoder
writes one when asked to bound a slice's size), which the cleaner must keep as one picture. It was
made from `jpeg-baseline-o1.jpg`, carried over by `sips` with its EXIF and XMP:

```sh
sips -s format png jpeg-baseline-o1.jpg --out /tmp/pic.png
heif-enc -p x265:ctu=16 -p x265:slices=4 -q 80 -o heic-slices.heic /tmp/pic.png
```

Its one item holds four IDR slices (NAL type 20), the first marked first. Cleaned, both files were
decoded with `heif-dec` to raw YUV (`.y4m`), and the two were byte for byte the same.

## Checked by hand

Each fixture was cleaned, and the input and output were drawn with ImageIO. The orientation was
applied, both were converted to sRGB and compared channel by channel. The largest difference was
**0** in all thirteen, before and after they were remade, at 128 x 96 and 96 x 128 for the turned ones. The orientation reads back the
same, 1–8, as ImageIO wrote it. The profile reads back as Display P3 by its numbers, and it is
named "Color profile".
