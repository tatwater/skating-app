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
  paths. The Garmin wordmark stays on the disabled "Coming soon" row, which is what everyone not
  invited to connect Garmin sees.
- `gc-app-tile_@480.png`: Garmin Connect's app tile, the 480 px file Garmin publishes on its public
  brand guidelines page for Garmin Connect (developer.garmin.com/brand-guidelines/connect/, the
  `xxxhdpi` Android file), copied unaltered. The rounded corners are drawn into the file. Settings'
  Garmin Connect row (`components/skater/settings/ReportingSection.tsx`) and the explainer before
  Garmin's own sign-in (`WatchExplainer.tsx`) draw it whole at 88 px, never recolored, cropped or
  redrawn, and only for a person who may connect or has connected. Everyone else still sees the
  *Coming soon* row with the Simple Icons wordmark below.
- `garmin-mark.svg` is the same Simple Icons Garmin path as a file, for the report sheet's Which lake?
  cards (`components/skater/sheet/WhichLakeCards.tsx`); the same Garmin terms apply. Its viewBox is
  cropped to the wordmark (`0 8.74 24 6.52`, as the boards draw it) so it fills its row; the paths
  are untouched.
- Garmin's tag (black and white), as Garmin publishes it, lives in `packages/core/src/marks/garmin/`
  with its source, since the server's map images draw it too; anything that draws it imports
  `GARMIN_MARKS` from `@skating/core`.
