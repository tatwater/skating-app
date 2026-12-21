# Garmin's marks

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
| `garmin-connect-tile-240.png` | `gc-app-tile_@240.png` | `https://static.garmincdn.com/com.garmin.connect/content/images/developer/gc-app-tile/xhdpi/gc-app-tile_@240.png`, downloaded 2026-12-21 |
| `garmin-connect-tile-480.png` | `gc-app-tile_@480.png` | `…/gc-app-tile/xxxhdpi/gc-app-tile_@480.png`, the same day |

Their SHA-256s, as downloaded:

```
710489ecfff3c30f7d496e5c2f4b49d8c4768ba766ad6f6805ef50f0bf2e0b50  garmin-tag-black.png
1205b42bece514c3273facd38a5ff7ebdb08a23a985a7c3f0b4ea739c002c374  garmin-tag-white.png
6a523348b7b3e936fae6c3abf5738d1063425e6afe67a6db4c0436a5cff08175  garmin-connect-tile-240.png
b016883cd4114dcc66b0d4e4b8fe56a6bdd3d806c8a50be559583b8cf26d52d6  garmin-connect-tile-480.png
```

The website's *Coming soon* rows keep the Simple Icons wordmark in `apps/web/src/assets/brands/`
until Garmin connections open.
