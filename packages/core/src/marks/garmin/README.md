# Garmin's tag

Garmin's own files, committed unaltered (renamed only), drawn by Gli wherever a skate a Garmin
device recorded is credited. `index.ts` carries each file's bytes so every surface (the website,
the phone, and the server's map images) draws the same file; `packages/guards`'
`garminMarks.test.ts` fails if the module and the files here disagree. To bring them back in line
after replacing a file, rewrite the file's `base64` (and its `width` and `height`) from the PNG.

Everything that draws one imports `GARMIN_MARKS` from `@skating/core`, so moving them out of the
repository is this folder and that one import.

| File | Garmin's file | From |
| --- | --- | --- |
| `garmin-tag-black.png` | `Garmin Tag/PNG/Garmin Tag-black-low-res.png` | `https://static.garmincdn.com/gdc/style-guide/Garmin-Tag.zip`, Garmin's brand page, downloaded 2026-12-21 |
| `garmin-tag-white.png` | `Garmin Tag/PNG/Garmin Tag-white-low-res.png` | the same kit |

Their SHA-256s, as downloaded:

```
710489ecfff3c30f7d496e5c2f4b49d8c4768ba766ad6f6805ef50f0bf2e0b50  garmin-tag-black.png
1205b42bece514c3273facd38a5ff7ebdb08a23a985a7c3f0b4ea739c002c374  garmin-tag-white.png
```

The Garmin Connect app tile, which only the website draws, is with the website's brand files in
`apps/web/src/assets/brands/`; the server's map images draw the tag, so it lives here.
