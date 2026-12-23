# Partner marks

- `btn_strava_connect_with_orange.svg`, `api_logo_pwrdBy_strava_horiz_*.svg`: Strava's own kits,
  developers.strava.com/guidelines (revised 2025-09-29), copied unaltered from
  `skating-mockups/skater-web/assets/brands/`. Don't modify, alter, or animate them; never draw them
  more prominent than Gli. "Connect with Strava" must lead to Strava's OAuth (here through our own
  `/strava/start`, which binds the browser first). Since D489 Settings draws no Strava button file:
  its *Connect with Strava* is our own button (`ReportingSection.tsx`), at our small button's
  height and our controls' corners, around the STRAVA wordmark copied unaltered from
  `btn_strava_connect_with_orange.svg` (`StravaWordmark` in `brandMarks.tsx`). The file stays here
  as the source of that path, and for a quick revert if Strava's review asks for its own button
  back.
- The small Strava and Garmin marks in `components/skater/settings/brandMarks.tsx` are Simple Icons'
  paths. The Garmin wordmark is what everyone who can't connect Garmin yet sees, dimmed in the same
  small box (`MarkBox`): on Settings' disabled "Coming soon" row, and on the report sheet's *From your
  devices* card (`components/skater/sheet/WatchConnectCard.tsx`).
- `gc-app-tile_@480.png`: Garmin Connect's app tile, the 480 px file Garmin publishes on its public
  brand guidelines page for Garmin Connect (developer.garmin.com/brand-guidelines/connect/, the
  `xxxhdpi` Android file), copied unaltered. The rounded corners are drawn into the file. Settings'
  Garmin Connect row (`components/skater/settings/ReportingSection.tsx`), the explainer before
  Garmin's own sign-in (`WatchExplainer.tsx`) and the report sheet's prompt to connect
  (`components/skater/sheet/WatchConnectCard.tsx`) draw it whole at 88 px (`WatchTile.tsx`), never
  recolored, cropped or redrawn, and only for a person who may connect or has connected. Everyone else sees *Coming
  soon* with the Simple Icons wordmark.
- `garmin-mark.svg` is the same Simple Icons Garmin path as a file. Nothing draws it since the report
  sheet's card took Settings' own mark (B09); the same Garmin terms apply. Its viewBox is cropped to
  the wordmark (`0 8.74 24 6.52`); the paths are untouched.
- Garmin's tag (black and white), as Garmin publishes it, lives in `packages/core/src/marks/garmin/`
  with its source, since the server's map images draw it too; anything that draws it imports
  `GARMIN_MARKS` from `@skating/core`.
