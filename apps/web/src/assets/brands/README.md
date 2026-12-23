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
- Strava's tile (`StravaTile` in `components/skater/settings/WatchTile.tsx`) is ours, not a file: a
  square of Strava's orange with Strava's mark whole in white on it, drawn to pair with Garmin
  Connect's. The mark is Simple Icons' path, its shape untouched (`StravaMark` in `brandMarks.tsx`);
  the orange, `#FC5200`, is the one in Strava's own button file above; the corners are in proportion to
  the Garmin tile's (75 of its 480 px). Settings draws it at 44 px in every state, never dimmed,
  outlined or animated, and never beside Gli's own logo.
- `gc-app-tile_@480.png`: Garmin Connect's app tile, the 480 px file Garmin publishes on its public
  brand guidelines page for Garmin Connect (developer.garmin.com/brand-guidelines/connect/, the
  `xxxhdpi` Android file), copied unaltered. The rounded corners are drawn into the file. It is the only
  Garmin mark these screens draw, for everyone and in every state (coming soon, ready to connect,
  connected): Settings' Garmin Connect row (`components/skater/settings/ReportingSection.tsx`), the
  explainer before Garmin's own sign-in (`WatchExplainer.tsx`), and the report sheet's *From your
  devices* card (`components/skater/sheet/WatchConnect.tsx`). Always whole (`WatchTile.tsx`), at 44 px
  in the row and on the card and 88 px in the explainer, never dimmed, recolored, cropped or redrawn; a
  row that is still coming dims its words instead.
- Garmin's tag (black and white), as Garmin publishes it, lives in `packages/core/src/marks/garmin/`
  with its source, since the server's map images draw it too; anything that draws it imports
  `GARMIN_MARKS` from `@skating/core`.
