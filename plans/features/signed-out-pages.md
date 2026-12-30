# The signed-out pages: one stretch of land the camera moves across

> **Feature — designed and approved 2026-12-29, building.** Replaces B07-3's placeholder home page and
> gives every page a visitor can open the same look. Decision: D518. Delete this doc when it ships.

**The design** is in Paper, *Gli • Web App • Review 4*, page *Flight · Public site and controls*, the
boards named *MVP ·* and *Motion ·*. The working version of the move, which the founder approved as it
is, is `~/Code/skating-mockups/skater-web-6.3/launch/`: `boards.cjs` holds every size, color and word,
`pan.cjs` the motion, `renders/` pictures of each board. Those are the reference; this is the contract.

## 1. What a visitor sees

- **One stage, four kinds of page.** Home (`/`), the way in (`/sign-in`, `/sign-up`), and the reading
  pages (`/privacy`, `/terms`, `/support`, `/delete-account`, `/about`) stand on one picture: the hills
  around Mascoma Lake, drawn from real elevation and depth. The picture never reloads between them.
- **Always dark.** The picture has no daylight version, so the stage ignores the theme cookie and the
  OS, and changes neither.
- **Home:** *Find wild ice.*, two lines of what Gli does, *Create an account*, and *Free, and run by
  volunteers. Always check the ice yourself.* That last sentence stays (D3).
- **The way in:** the form stands where home's words stood; the land doesn't move. Every method the
  cards offer today stays. The button reads *Get a code by email*, or *Get a code by text*.
- **The reading pages:** the camera has moved. Same words as today; the look alone changes.
- **Map credits**, on every page of the stage: hills USGS 3DEP via Mapzen, depths NH GRANIT with
  shallows estimated, shores © OpenStreetMap contributors (linked).
- **The lake's label** sits on Mascoma's center of mass: a scope lying on the ice, its arrow at true
  north, a line from the dot to the name. It fades as the camera leaves home.

## 2. The move

`p` runs 0 (home) to 1 (a reading page). Units are the board's pixels, 1440 × 900 wide and 390 × 844
tall. Words are nearer than the land, so they travel farther.

| Layer | Wide, at `p` | Tall, at `p` |
| --- | --- | --- |
| Land | left 760 | right 85, up 440 |
| Lake label | with the land, gone by 0.35 | the same |
| Home's words and their shade | left 1060 | up 700, gone by 0.46 |
| Page and its shade | from 1060 right to 0 | from 700 below to 0 |
| Page title | fades in from 0.5, drifting 90 left | with the page, in from 0.5 |

About 950 ms, ease in and out. The camera moves only between home (or the way in) and a reading page.
Between two reading pages the land is still and the words change. A page opened by its address starts
where it belongs. Reduced motion moves nothing. Pressing a link mid-move turns the camera around from
where it is. Back and Forward move it too.

## 3. What it must not touch

The founder's condition: **no signed-in page changes, skater or staff.**

- Styles live in one CSS module under `components/public/stage/`. Nothing is added to `app.css`,
  `kit.css`, `@skating/design`, the kit or `ui/`.
- Shared parts (`SystemCard`, `CodeFlow`, `TermsText`) keep today's look by default. The stage asks for
  its own through a context that defaults to *off*.
- `SystemStage` stays for every step of the way in after sign-in, and `PublicFrame` for the mail pages.
- `/about` signed in stays inside the skater shell. The other reading pages are public pages rather
  than app pages, so they look the same to everyone, with *Open the map* for someone signed in.
- `/terms` as the Terms step is not the stage.
- Proven by a test over the module's selectors, and by comparing the skater and console stories before
  and after.

## 4. After launch

- Other lakes, one per visitor and kept for the session, only those with depth contours.
- The last report's age and the hazard count under the lake's name.
- A slow flyover.
