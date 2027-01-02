# Phase B10 — Lake cams: see the lake before you drive to it

*Public cameras that look at a lake, shown on the lake's page in our own viewer, with a mark on the map
for where each one stands and which way it points. A camera we may not show is still listed, and opens
its owner's site.*

> **Status:** in progress, 2027-01-01. The founder scoped it, answered the questions and approved building
> all of it the same day. It was a feature plan until then. The founder's rulings are D731 to D737, D740 and
> D741; the way we keep pictures is the governor's, D738; first guesses at pins are D739, from both. **Built
> so far:** the foundation (§12's B10-1), which shows skaters nothing yet. **B10 closes when the website has
> it.**
> The phone comes much later, and §9 is the plan for it.
>
> **The mock:** *Gli · Lake cams* in Paper, 28 boards. Its gallery boards are marked *Later*.

**It's feasible, in our own viewer, for a useful set of cameras.** Playing video is the easy part. The
work is in three other places: permission to show each camera, noticing when one dies or freezes, and
somebody placing each one on the map, because no source says which way a camera points.

The workstreams are §1 to §9. After them: the founder's setup (§10), the launch list (§11), the pull
requests (§12), the tests (§13), and what is still open (§14).

## Why it's worth building

- **Skaters already do this by hand.** 43 of the 2,472 messages in the community corpus mention a
  webcam, and the links go to marinas, yacht clubs and a steamboat company.
- **It fills the gap between satellite passes.** Sentinel-2 comes every few days and can't see through
  cloud. A camera is there this morning.

## What the founder settled (2027-01-01)

1. **Staff may add cameras by hand,** as an exception to D70. What D70 fears is text nobody can tell has
   gone stale. A camera row is checked by a machine many times a day and says so itself when it goes
   dark. The direction it points is the one part nothing checks. (D741)
2. **Cameras on the lake's page and still pictures are built together,** as two pull requests back to
   back (§12).
3. **The founder writes to camera owners,** from their own address (§14.3). Since ruling 7, only two
   owners need a yes first; to anyone else a letter is a courtesy.
4. **The app won't ask for reports made from a webcam** (the founder's leaning: "we might not allow"
   them). Once a camera is in the app, everyone can look for themselves. This narrows D191, which counts
   one as a report from the shore. (D734)
5. **Skaters can suggest cameras,** and staff should need little more than *Approve*. (D735)
6. **A camera that goes dark stays listed, marked off.** People can see we know about it, so nobody adds
   it again. Only its picture goes. **The same goes for a camera that was already dark when we found
   it,** as long as it looks at a lake. One with no lake in view is kept for staff only. (D732)
7. **Only an explicit "no" stops us showing a camera.** Silence doesn't. Anything else we show, and take
   down when its owner asks. The way to ask ships with the first cameras (§5). (D731)
8. **A camera we may not show is still listed,** and opens its owner's site in a new tab. That covers an
   owner who forbids it now and one who asks later. The one exception: staff can hide a camera completely
   when its owner doesn't want the link either, or it shows somebody's home. (D731)
9. **An old picture goes amber at six hours and red at a day,** and comes off at three days. The founder
   said two or three; three is the plan's pick. (D733)
10. **Forms open the way a report does,** as the inset card over the lake's sidebar (`InsetCard`), so the
    map stays put: suggesting a camera, and asking for one to come down. (D735)
11. **Machinery watches every camera as if it were a job** (§6). (D736)
12. **No gallery for now.** Browsing by camera belongs in a later Explore that filters, not on a page of
    its own (§8.2). (D737)
13. **All 37 cameras show in full at launch,** including the nine pictures with no terms found against them,
    because the takedown ships at the same time. Legal advice comes later, in one batch with the other open
    questions, and nothing waits on it. (D731) Three of the nine became links when their servers wouldn't give us
    the picture (ruling 23), so 34 show.
14. **We make a first guess at every pin and direction, and the founder checks each one in the console.**
    (D739)
15. **The phone is out of this phase.** The mobile build comes much later (§9).
16. **A lake cam keeps its lake active between seasons,** as a saved put-in does, unless it was taken down,
    hidden, or hasn't worked for a year. It never wakes an inactive lake. (D740)
17. **The website has to work and look good at phone widths.** With the app deferred, a phone's browser is
    where people will see cameras. This holds for every web piece: the viewer, the mark,
    the forms, the switch and the console pages.
18. **YouTube's line goes in our terms with this launch,** knowing that everyone is asked to accept them
    once more. The founder read the exact wording and approved it as written (§14.1).
19. **A flag that a camera shows somebody's home emails nobody.** It goes to the Inbox only, at the top, in the
    Safety lane (§5).
20. **A live camera starts by itself, without sound, when it's opened** (§3.1). The plan first had it wait for
    a tap. The privacy notice's two lines about it moved with this, in words the founder approved. (D752)
21. **Full screen keeps the way to the lake's other cameras,** with the same arrows and count as the card, and
    it takes every kind of camera (§3.1).
22. ***It's my camera* is in the *Something's wrong* menu,** not an option of its own (§5).
23. **When a server won't give us its picture, we find out why first.** An intentional block is respected, and
    the camera becomes a link. A fault on the owner's side is worth trying hard to get past: spread-out
    retries, a slower pace, a picture sent under the wrong type. A host's general filter, aimed at nobody in
    particular, is neither, and comes to the founder with the evidence. In every case we say truthfully who
    we are: no browser's name, no rented addresses, no solving challenges (§2.6). The three it has happened to went in
    as links, with nothing recorded as a "no".

## What the scoping checked (2027-01-01, late morning)

### The cameras the founder was sent

| Camera | How it's served | Can we show it? |
| --- | --- | --- |
| Mirror Lake, Lake Placid | Skyline's page wraps a YouTube stream that belongs to the Ausable Freshwater Center | **Yes.** Live, and its owner allows embedding. Use YouTube, not Skyline |
| Memphremagog at Newport | WCAX's YouTube stream | **Yes.** Live, and embedding is allowed |
| Moosehead at Rockwood | maine-webcams.com embeds four fixed YouTube videos | **Yes, but not from that page.** None of its four played. The same cameras were live on YouTube at newer addresses |
| Lake Morey | One picture on the resort's page, replaced every five minutes | **As a link.** An ordinary picture, and nothing forbids it, but its server mostly turned ours away (§2.6) |
| Island Pond | A YouTube stream | **Yes.** Live, embedding is allowed, and the founder has looked at the view |

**The Moosehead result shapes the design.** A YouTube stream gets a new address when it restarts, so a
saved address goes dead. We have to follow the channel, not the video.

**The launch list is §11:** 34 cameras to show, 9 that open their owner's site, and 13 that go in marked
off.

### Is there a national database?

Two come close, and one regional feed is better than either.

| Source | What's there | Terms | Verdict |
| --- | --- | --- | --- |
| **New England road cameras** ([developer portal](http://nec-por.ne-compass.com/DeveloperPortal)) | 494 cameras in Vermont, New Hampshire and Maine, 395 online. Still pictures, no key | Use and redistribution allowed, with credit; revocable | **Use it, for a hand-picked few** |
| **USGS river and lake cameras** ([API](https://api.waterdata.usgs.gov/docs/nims)) | 1,471 nationwide; 110 usable entries in New York, 3 in Maine, 9 in Massachusetts, **none in Vermont or New Hampshire**. Stills every 5 to 60 minutes, with history and a time-lapse | Federal; published for public use | **Use it.** Few, but the cleanest source there is |
| **YouTube** | Most private lake cameras found | Embedding allowed with [firm rules](https://developers.google.com/youtube/terms/required-minimum-functionality) | **Use it** |
| **Windy webcams** ([API](https://api.windy.com/webcams/docs)) | The largest worldwide catalog. Ours couldn't be counted without a key | Free: small pictures, credit and a link, Windy may show ads. Full size is €9,990 a year | **Use it to find cameras.** Display only if the count is worth it |
| **New York and Massachusetts road cameras** | Separate state systems | Not read yet | Later |
| **Skyline, EarthCam, maine-webcams.com** | Directories of other people's cameras | Skyline forbids copying and allows only its own embed code | **Use them to find the owner,** then go to the source |

### Do road cameras see lakes?

Every government camera was measured against our corpus, and pictures were opened from those nearest a
shore.

| | Online | Within 250 m of a listed water body (2 ha and up) | Of those, pictures opened | Show the water well |
| --- | --- | --- | --- | --- |
| Vermont roads | 86 | 14 | 12 | **5**, and 2 more catch a sliver |
| New Hampshire roads | 180 | 13 | 4 | 0 |
| Maine roads | 129 | 5 | 4 | 0 |
| USGS, New York | 80 | 6 | 3 | **2** |

13 road cameras between 250 and 500 m from a shore were opened too. None showed water, so it isn't worth
looking farther out.

**The good ones are very good.** The Vermont causeway cameras look straight across Lake Champlain: US-2
at the Milton sandbar, US-2 and VT-78 at Alburgh. VT-14 shows Hardwick Lake. USGS has Champlain at Port
Henry and the lake's outlet at Rouses Point. **The rest look at pavement.** A camera 15 m from Canobie
Lake shows only the highway, and USGS's Owasco Lake camera shows a measuring stick.

**The feed can also have the wrong place.** Two Maine pictures print a different town from the one the feed
gives: its Sherman camera says Hampden, and its Waldoboro camera says Wesley.

So **nearness can suggest a camera, but a person has to look at the picture before it goes in.** Nothing
is added automatically.

### The "huge public IP camera site"

That's Insecam, or something like it. **Don't use it, even to look.** It lists cameras whose owners
never changed the password, so being listed isn't permission. We'd be showing people's property without
their knowledge, under our name. The practical case is as strong: there's no one to ask, and nothing
reliable says which lake a camera is on. Every camera we show has an owner we can name.

## §1 — The contract and the table

### §1.1 — Three kinds of camera

| Kind | In the viewer | What the skater is told |
| --- | --- | --- |
| **Live video** (YouTube) | YouTube's own player, which starts by itself without sound (§3.1) | "It starts live." and the channel's name. Never "Live" beside an open player, which can be dragged hours back without telling us: the list and the menu say that. While it waits for a press, that it was live when we last checked |
| **Still picture** (USGS, roads, any owner who hasn't said no) | Our viewer, refreshed while open | How old the picture is, always |
| **Link** (an owner who says no, a player we can't use, or a server that turns ours away) | A card with the name and place, and a button that opens the owner's page in a new tab | "You can see this one on the owner's site. It opens in a new tab." (the founder, 2027-01-02) |

Nobody's yes is needed for a link, so a "no" never makes a camera disappear.

### §1.2 — The `lakeCams` table

One row per camera: its water body, name, kind, address or channel, where it stands, the direction and
width of its view, **whether that place is a guess, confirmed by a person, or published by the feed** (D739),
its owner, the credit line, **why we may show it** (written terms, or none found
against it, and the date we looked), any "no" from its owner, and its last check.

- **Bounds:** at most 24 to a lake (Champlain has 17 on the list already) and 500 in all, so reading them
  all stays bounded.
- **Merging, splitting or removing a lake** carries its cameras, like its landmarks.
- **Every new table needs a ruling** on what the production seed and dev's refresh do with it (D464). The
  refresh brings no files, so a refreshed dev has rows with no pictures until staff press *Check now* (§2.1).

### §1.3 — What a picture may and may not say (D3, D733, D734)

- **Its age is always with it,** in a bar under the picture. Never on top: these cameras print their own
  captions, in every corner. **At six hours** it's called the *last picture*, in amber. **At a day** it
  turns red and says the lake may have changed. **At three days** the picture comes off, and the page says
  when the camera was last seen. Someone could drive to a lake because of an old picture of good ice.
- **One standing line,** to be workshopped: *"One view, from a distance. It can't show how thick the ice
  is, or what's out of frame."*
- **The app never reads the picture for ice.** No "looks frozen", no score, no label from a model. A later
  idea that does needs its own ruling (L6).
- **A camera changes nothing else:** not a hazard's age, a lake's rank, or a report. The one exception: it
  keeps its lake active through the July rollover (D740).
- **No "report what you see" button,** and the report sheet's shore choice says it means being there in
  person. We can't tell when somebody looked at a camera instead, so this is wording, not a refusal. The
  same goes for marking a hazard. Email already read into reports under the old rule stays as it is.

### §1.4 — The contract the builders code against

Built here: core's `lakeCams/`, the tables, what skaters read, the loader's functions, and lakes that carry
their cameras through a merge, an unmerge and a prune. The rest is named and shaped here, for its builder
to write. A name or shape that has to change, changes here in the same commit.

| File | Whose | What |
| --- | --- | --- |
| `packages/core/src/lakeCams/` | built | Every rule. Each number is in `settings.ts` |
| `convex/lakeCams.ts` | built | What skaters read, and the open count |
| `convex/lakeCamsLoad.ts` | built | The launch data's way in |
| `convex/lib/lakeCams/day.ts` | built | A picture camera's last day (§15): what joins it, what's served, and erasing it |
| `convex/lib/lakeCams/rows.ts`, `fields.ts`, `validators.ts` | built | Every write of a camera goes through these |
| `convex/lakeCamsChecker.ts`, `convex/lakeCamsFetch.ts` (Node, the pictures), and in `lib/lakeCams/` `looks.ts`, `files.ts`, `pictures.ts`, `request.ts`, `youtube.ts` | the checker, built | §2 |
| `convex/lakeCamsStaff.ts` | the console | Staff's writes, and Machinery's reads |
| `convex/lakeCamsAsks.ts` | flags and suggestions | §5's asks, §7 |

**The tables.** A skater's query re-runs when a row it read is written, so a camera is split by who writes it:

| Table | Holds | Written by |
| --- | --- | --- |
| `lakeCams` | the camera, its place, why we may show it, any "no" | staff, the loader; the checker only `onSince` |
| `lakeCamStates` | its video, its picture, when it was last seen | the checker, only when what a skater sees changes, or hourly for a stream still live |
| `lakeCamDay` | a picture camera's earlier pictures, 24 hours of them, a row a file | `keepPicture`, `dropPicture`, and the hourly cleanup |
| `lakeCamChecks` | every look, the last picture's hash, the pace. Staff only | the checker, each look |
| `lakeCamTroubles` | spells of trouble. Staff only | the checker |
| `lakeCamChannels` | a YouTube channel's name, its searches, and when its list was read and what that gave | the checker |
| `lakeCamOpens` | opens a day, never who | `countOpen` |
| `lakeCamsGone` | a camera staff deleted, so no load brings it back | `deleteCamera` |

#### What skaters read

- `lakeCams.listForBody({ waterBodyId })` → `LakeCamList { cams: LakeCamView[], servedAt }`. Cameras that are
  off come last.
- `lakeCams.listMarks({})` → `LakeCamMark[]`: every mark there is, in one answer all maps share. Group them with core's `groupBySpot`, and draw a
  wedge with `viewWedgeRing`.
- `lakeCams.countOpen({ cameraId })` → `null`. Does nothing for a signed-out caller, or past 60 opens in one
  ten minutes of the clock by one person (`LIMITS.cameraOpen`), and never says so. The limit is over all cameras together, holds
  no time finer than its ten minutes, and isn't touched by a camera's first open of the day, whose row is dated:
  so nothing we keep says which camera somebody opened.
- `lakeCams.listEarlier({ cameraId })` → `{ _id, changedAt, gotAt }[]`, oldest first and without the newest: the times a skater can go
  back to. `changedAt` is the one to say. `gotAt`, when we first had it, tells whether it's from before sunset, and `LakeCamView.gotAt` is the newest's. Asked for the one camera that's open. `[]` for a signed-out caller, or a camera that has no day to show.
- `lakeCams.openEarlier({ pictureId })` → `{ url, changedAt } | null`. One picture's address, with the time that belongs to
  it; `null` once it's gone. A mutation, because it counts against the person: 240 in one ten minutes of the clock, over all
  cameras (`LIMITS.cameraEarlier`). Past that it refuses in words for a toast. Nothing kept says which camera or which hour.
- An open page ages what it was given: `cameraShowsNow(cam.shows, cameraClock(Date.now(), servedAt, receivedAt))`,
  where `receivedAt` is the page's own clock when the answer came.
- `onlyALink` says all it can ever show is its owner's page, whether or not it's off: what an owner is offered depends on it.
- `checked` says we look at it ourselves. Only then may the page say we keep checking, or that it comes back by itself.
- An `off` with `newUntil` is a camera **just added**: we hold its first picture, and can't say how old that is until it
  changes. It's said to be new and never to be off, on the map's mark and in the console too, for a day from that picture at most. `cameraShowsNow` drops it.
- `pin` and `facing` are `null` while they're a guess (D739). A wedge needs the direction and the width both
  vouched for. A `privateHome` camera never has a mark, whoever placed it.

#### Rules no builder repeats for itself

- **What a skater may see:** `cameraStanding`, `cameraShows`, `cameraMark`, `shownPlacement`. `link_only` and an
  owner's "no" never play, and a page with `noLink` is never offered.
- **Whether a camera keeps its lake active** (D740): `cameraHoldsLake`, asked through `camsHoldingLake`.
- **Writing a camera:** `readCamera(fields)` tidies and refuses, and gives the two keys. `readPlacement` does
  the same for its place, and `camRoomRefusal(ctx, lake, moving?)` for the caps: 24 a lake, 500 in all.
- **A picture:** `keepPicture(ctx, cameraId, { fileId, changedAt, firstAt })` replaces the last, which joins
  the day (§15) or is deleted, or deletes the new one if the camera came down meanwhile. `dropPicture(ctx, cameraId)` is the
  takedown, of the day's pictures too.
  `keepPicture` also copies the pace from `lakeCamChecks.usualIntervalMs` onto the state, so write the pace
  first: staff's list reads it there, and doesn't re-run at every look.
- **Staff's writes:** `lib/lakeCams/staffWrites.ts`. `addCamera(ctx, actor, fields, placement?)` is what `add` and
  `approveSuggestion` both call.
- **Whether a camera is ever checked, and when next:** `mayVisit(camera)` and `visitTogether(ctx, camera, now, who)`, which
  `claimVisit` goes by.

#### `lakeCamsChecker.ts`

- **`internal.lakeCamsChecker.checkDue({})`**, an action: the schedule, **production only** (D465). Its cron goes in
  `cronJobs.ts` as `runsOn: 'production'` and in `PRODUCTION_ONLY_JOBS`, and each continuation asks
  `continuesHere`.
- **`lakeCamsChecker.checkNow({ cameraId })`**, a mutation for staff on any deployment, and dev's only way to
  check. For a YouTube camera it refuses, in plain words, where no key is set. It asks `body.cameras`. It answers
  with one of these (`CheckNowAnswer`):
  - `{ started: true, startsAt, cameraIds }`. `startsAt` is later than now when that owner's server was asked moments
    ago, and `cameraIds` is every camera the look answers for: a road feed's whole network.
  - `{ started: false, why: 'checking', nextAt }`: a look is waiting its turn or under way.
  - `{ started: false, why: 'checked_lately', nextAt }`: its owner is left alone until `nextAt`.
  - `{ started: false, why: 'never_checked', nextAt: null }`: one we may not show, or may not ask for.

  Presses may come one after another. The look is over when `get`'s `checking` turns `false`, a stream's search
  and all. If YouTube gave no answer, `get`'s `noAnswerAt` says when, and the row shows what it did before.
- **Both call `claimVisit(ctx, cameraId, now, who)` first**, which writes the visit down before it's made, so an
  owner hears from us once an interval whoever asks. It answers with every camera that visit serves: a road
  feed's whole network, else one. It refuses a camera we may not show, a link, a picture `robots.txt` rules
  out, and a stream we have no words for. A road feed is due when any of its cameras is. The pace is `checkEveryMs`: staff's number, or else no faster than the
  picture changes or ten minutes. A road feed's is never under thirty, staff's number or not. **Two visits to one
  server are 10 seconds apart,** whoever asks: it gives `at`, when to go, and writes that as `visitedAt`.
- **A server that turns us away is left alone longer each time.** The camera's usual wait doubles after each `turned_away`, up to a
  day (`MAX_TURNED_AWAY_WAIT_MS`; `lakeCamChecks.turnedAway` counts): 10 minutes become 20, 40, 80, and a day after the eighth. The first
  picture puts it back to its own pace. A timeout or an error neither adds to the wait nor ends it, and by itself never slows a camera. A road feed isn't
  slowed while any of its cameras gets a picture, and otherwise goes by the longest run of noes since one did. *Check now* ignores the added wait, and comes no sooner than the usual interval after
  the last look. Machinery says it's slowed down, why, and when we ask next (`get`'s `turnedAway`).
- **`internal.lakeCamsChecker.eraseOldYouTube({})`**, daily and **on both deployments**, since dev holds YouTube's
  data too. It clears `lakeCamStates.video` and `lakeCamChannels`' `title`, `lastList` and `lastSearch` once `youTubeDataIsDue`, at 28 days. It also does
  the schedule's tidying: marks that lapse by time alone, files owed, and files a cut-off run left. Both go 100
  cameras at a time.
  **It also deletes the rows of a camera that's gone,** files first: a refresh of dev replaces its cameras with
  production's, and leaves dev's own states, checks, troubles and opens behind (ids differ the first time).
- **`internal.lakeCamsChecker.eraseOldPictures({})`**, hourly and **on both deployments**, since dev keeps pictures too.
  It erases each earlier picture once its 24 hours are up, and tries those again that storage wouldn't delete. 200 at a time.
- **A stream:** `videos.list` on the ids held, 50 a call. One that stopped being live needs
  `claimList(ctx, channelId, why, now, missing)` before its channel's `playlistItems.list`, where `why` is `schedule`, `newly_down` or
  `staff`. It answers `go`, `wait`, or `just_read` (another look read it within the minute for the same cameras). What's still
  missing needs `claimSearch`, with the same arguments, before its `search.list`, and `claimSearchPage` before each further page.
  A reading that breaks off never picks a stream: another that fits may be in the rest. `claimSearch` holds §2.1's budget and steps, counted over any 24 hours rather than from midnight Pacific, so no
  day of YouTube's can go over. Match with `isCamerasStream(source, title)`; two that match are
  `unclear_match`, never a pick. Call `settleSearch` once every camera on the channel is found. A look that found
  nothing is dropped when another look has found the camera's stream since. Only looking through its channel opens or settles
  `unclear_match`. What a list and a search give are only ids: nothing is shown until `videos.list` says it's live. A stream that ends calls `searchSoon`: if that look may not search, the schedule does within
  the hour, whatever the channel's wait.
- **A picture's time** is `pictureChangedAt({ previous, hash, takenAt, now })`, with `previous` from
  `lakeCamChecks.picture`, whose `seenAt` only a picture moves, never a failed look. Give `takenAt` for USGS
  alone: a road feed's time is the feed's. Store a file only when the hash changed, or none is kept. The hash is
  of the cleaned file, so a new date inside the same picture isn't a new picture. `picture.from` is the source
  it came from: a camera pointed at another address starts over, and its first picture there proves nothing. After an
  undone takedown, an unchanged picture is dated from the last of `lakeCamChecks.changes`. `picture.since` is when
  we first got any from that address: one that never changes is *stuck* six hours after it.
- **Storing is two steps,** the file and then its row. `lakeCamChecks.storing` is written first, and the file's
  content type carries the camera and that time (`files.ts`), so one left between the two is found and deleted.
  `deleteCamera` refuses while `storing` holds anything: try again in a moment.
- **`looksBlank(bytes)`** is trouble `tiny_file`: the picture isn't put up, and the last one ages.
- **A look's own failure** is `why` on its row in `recent`, one of core's `LOOK_FAILURES`, with `answer`, what came
  instead: `{ status, type?, server?, bytes?, hint? }`. `hint` is a page's title or first words, cut to 120 characters. It's
  a stranger's text, so staff alone see it, as plain text. `turned_away` is a server telling us no (401, 403, 429, 451, or a page asking for proof
  of a person). `cut_off` is a picture that stops short.
- **A failed look is tried once more in the same turn,** 35 seconds or more later, through `claimRetry`, which waits for
  that server's next turn. Only for what may be a bad moment (core's `worthARetry`), never after a "no" or a 404, and never
  for a road feed or USGS. The two make one row in `recent`, with `retried: true` and the second one's time and answer. If that one
  worked, `answer` is what the first got.
- **What a look makes of a camera's troubles** is core's `stillTroubles`. *Dark* is three failures in a row, dated from the
  first, **and** two hours since the last picture. *Stuck*, before a pace is learned, is six hours of one picture, or
  a day for a camera just added.
- **A YouTube camera keeps no history:** no `recent`, `changes` or pace, and its trouble is deleted when it ends.
- **`onSince`** is set when `cameraShows` starts to give a picture or a video, and cleared when it stops, also by
  time alone.
- **Files owed:** retry `lakeCamStates.filesOwed` at each look.
- **YouTube's units** are in `externalApiCalls` under the provider `youtube` (`YOUTUBE_PROVIDER`), one a
  `videos.list` and one a `playlistItems.list`. Searches aren't in it: count them from `lakeCamChannels.searches`.
- **In Health** both jobs are the family `lakeCams`, whose page is `/admin/machinery/lake-cams` (§6).

#### `lakeCamsStaff.ts`

Writes need the capability `body.cameras` (moderator). Reads use `body.read`. Each write leaves an audit row with
the new target type `lakeCam`, and is undone through `undo.run`. A refusal is a `ConvexError` in plain words.

| Function | Takes | Gives |
| --- | --- | --- |
| `add` | `cameraFields`, `placement?: { point, bearingDeg?, widthDeg? }` | `{ cameraId }`, or refuses, naming the camera that's already there |
| `edit` | `cameraId`, `cameraFields` in part; `null` clears one. Never `ownerNo`, `hidden` or a placement | `null` |
| `place` | `cameraId`, `point?`, `bearingDeg?`, `widthDeg?`; `null` clears one | `null`. What's given becomes `person` |
| `confirmPlacement` | `cameraId`, `saw: { point?, bearingDeg?, widthDeg? }` | `null`. *That's right*: each guess equal to what staff saw becomes `person`; refused if it has changed |
| `takeDown` | `cameraId`, `how: 'asked' \| 'terms'`, `note?` | `{ actionId }`. Sets `ownerNo`, clears `onSince`, calls `dropPicture`, in one transaction. Refused when it has a "no" already |
| `undoTakeDown` | `actionId` | `null`. For a mistake: refused once anything later is on the camera. The picture returns at the next check |
| `restore` | `cameraId`, `ownersYes: { note, at }` | `null`. Clears `ownerNo`, and the permission becomes `owner_said_yes` |
| `hide`, `unhide` | `cameraId`, and for `hide` `reason`, `note?` | `null`. `hide` calls `dropPicture` too, and `owner_wants_no_link` also sets `ownerNo`, so `unhide` gives a link |
| `sayOff`, `sayOn` | `cameraId`, and for `sayOff` `lastSeenAt?` | `null`. A link whose camera staff found dark |
| `remove` | `cameraId` | `null`. `deleteCamera`, for a row that should never have been there. Refused for one with a "no" or hidden, and it has no undo. A file storage won't delete doesn't stop it: none is served, and the cleanup tries again |
| `list` | `filter: 'needs_a_look' \| 'not_checked_yet' \| 'all' \| 'staff_only'` | `{ cams: StaffCamRow[], counts: { showing, live, fresh, off, notCheckedYet }, youTubeSearchesToday, servedAt }` |
| `listForBody` | `waterBodyId` | `{ cams: StaffCamRow[], servedAt }`. One lake's, hidden ones too |
| `get` | `cameraId` | `StaffCam \| null` |

- `not_checked_yet` is core's `hasUncheckedPlacement`, the shakiest guess first (`shakiestGuess`). `staff_only` is
  every camera skaters see nothing of. `needs_a_look` is core's `needsALook`: an open flag (but not one that says it's back, which is a row's `saysBack`), a late picture,
  trouble (dark only after a week, `DARK_FOR_STAFF_MS`), or one we may show and can't check.
- The counts are of every camera, whatever the filter. `youTubeSearchesToday` is over the last 24 hours: searches
  are the budget that runs out, and the only one written down.
- **An owner's "no" comes off** only by `restore`, or by undoing the row that set it. While it stands, `source`
  can't be edited, and no other camera on its page or stream may be added, edited, unhidden or undone into
  showing. A camera hidden as `owner_wants_no_link` counts as a "no" here, with or without an `ownerNo`.
- **No text staff type may hold an email address**, so an owner's stays with their message.
- A new `source` starts over: picture, checks and open trouble go. `visitedAt` stays, so the owner isn't visited early,
  and so does `storing`.
- `StaffCamRow`: `_id`, `waterBodyId`, `waterBodyName`, `name`, `kind`, `shows: CameraShows`, `pace: CameraPace`,
  `opensThisWeek`, `openTroubles`, `openFlags`, `notCheckedYet`, `needsALook`, `stands: { point, bearingDeg, widthDeg } | null` (its
  place as the row has it, guessed or not) and `unseen` (we may check it, and hold no picture or stream yet). On no lake,
  both lake fields are `null`.
- `StaffCam`: that, `camera` (the whole row with each part's `placed`), `people` (the staff it names), `recent`,
  `troubles`, `usualIntervalMs`, `lastSeenAt`, `visitedAt`, `checking`, `noAnswerAt`,
  `movedTo` and `certificateEndsAt` (what *address moved* and *certificate* are about), `canCheck`, the `nextAt` it may be checked (`null` is now,
  where `canCheck`), `servedAt`, and `uptime: number | null` from `cameraUptime`, which is always `null` for YouTube.
  For YouTube staff see only when it was last seen live.
- `StaffCam.earlierPictures`: how many skaters can go back to now. `cameraFields.newestOnly` is staff's *Show only its newest
  picture*; saving it erases the day at once.
- `StaffCam.storedPicture`: `{ url, ageKnown } | null`, the picture we hold, to place the camera by. `ageKnown: false`
  is one whose age isn't proven (a first look): the screen says "Age not known yet", and skaters are shown nothing. It's
  `null` for a camera we may not show, whose picture was deleted.

#### `lakeCamsAsks.ts`

All three reuse the Inbox, so an ask keeps its lanes, its undo and its erasure. Their tables' owners make the
changes.

| Function | Takes | Lands as |
| --- | --- | --- |
| `flag` | `cameraId`, `reason`: a `CAMERA_FLAG_REASONS` but `my_camera`, `note?`. `its_back` only of a camera that's off and that we don't check | `contentFlags`, new target type `lakeCam` |
| `itsMyCamera` | `cameraId`, `message` (may be empty), `wants: 'link_only' \| 'nothing'`, `replyTo?` | `supportTickets`, with a new optional `lakeCamId` and `replyToEmail` |
| `suggest` | `waterBodyId`, `address`, `name?`, `point?`, `bearingDeg?`, `widthDeg?`, `note?` | `waterBodyRequests`, new kind `suggest_camera`, with an optional `camera` object |
| `checkLink` (an action) | `waterBodyId`, `address` | Nothing. What the form says of a link before it's sent. YouTube isn't asked once 2,000 of the day's units are spent, and the form says what it does when YouTube doesn't answer |
| `suggestion` (staff) | `requestId` | Nothing. A `SuggestionView`: the link, where the skater put it, what YouTube said, what we have `onFile`. Where the newest ask has no pin, another's for the same camera, open or answered with it, by its `requestId` |
| `lookAgain` (staff, an action) | `requestId` | YouTube's answer about the link, fetched again |
| `approveSuggestion` | `requestId`, what `add` takes | `{ cameraId }` and what every Inbox decision answers. Placed by the staff member, `person` |

- `itsMyCamera`'s `replyTo` is where an owner wants the answer, kept on the ticket as `replyToEmail` only when it
  isn't the account's own, and never on the camera. It goes with the ticket, by any door that erases one, and
  an address's own erase finds it: support's, and that of an account that had the address.
- The ticket keeps what they asked for as `lakeCamWants`. It's absent on one staff picked a camera for.
- **`support.setCamera({ ticketId, cameraId })`** → `null`: staff say which camera an emailed conversation is about, or
  `null` for none. Whoever may add a note may. Refused where the owner asked from the camera itself.
- **`inboxWrites.fixedFlags({ itemId })`**: *Fixed*. The flag was right and the camera has been put right, so the item's
  open flags close as `actioned` and each flagger hears. One undo reopens them. For a camera's flags only.
- **`openFlag({ cameraId })`** → a flag's id or `null`, for staff: the open flag to read first, a home before the rest.
- **A `shows_a_home` flag goes to the Safety lane,** above everything else. A camera's other flags go to Content.
- `flag` answers the flag's id and `itsMyCamera` the ticket's. Both refuse a camera deleted or hidden. One
  already down to its link still takes an ask.
- `deleteCamera` closes every open flag on the camera as handled, *The camera was removed*, and no undo puts one
  back. An owner's ticket stays open.
- `suggest` answers `{ did: 'sent' } | { did: 'have_it'; cameraId; waterBodyId; otherLake; off } | { did: 'known' }`.
  `known` is one staff keep hidden: it's recognized, and nothing about it is told. It looks for `sourceKey`, `pageKey`
  and the video a camera shows now, and sends no request of ours to any address but YouTube's. A page or a channel can
  hold several cameras, so those two count only on the same lake.
- `checkLink` answers the same two, `{ did: 'not_a_link' }`, or `{ did: 'new'; looks }`: `plays`, `link_only`,
  `not_live`, `youtube` (YouTube's, and we can't say more) or `page`. It asks YouTube about a video only, 40 times a day
  for one person. Past that it says `youtube`, and never stops anybody sending.
- **A suggestion is declined with every other request,** by `corpusRequests.decline`, whose note the skater reads. It
  needs nothing of its own, so there's no `declineSuggestion`.
- Two people's asks with one link on one lake are one question, answered together. A person may have 10 waiting, apart
  from their asks for lakes, and shares the day's 20 with them.
- Approving takes `inbox.request` and `body.cameras`. Its undo takes the camera off again and reopens the asks.
- Anything YouTube answered about a suggestion carries its `fetchedAt`, and goes at 28 days like the rest.
- Approving one that matches a camera whose owner said no changes nothing on that camera.

#### The launch data

- `internal.lakeCamsLoad.addMissing({ cameras })`, 50 a call → `{ key, did, why? }[]`, where `did` is `added`,
  `there`, `gone` or `refused`. It only creates.
- `internal.lakeCamsLoad.listCameras({ cursor? })` and `listGone({ cursor? })`, 100 a page.

| In `cameras.json` | In the row |
| --- | --- |
| `key`, `name`, `place`, `credit`, `noLink`, `noPin`, `noDirection`, `privateHome`, `weakView`, `notes` | the same names |
| `waterBody` | `waterBodyId`, found by the loader. `missingWaterBody` holds the camera back, so it has no home |
| `source` | `vermontRoads`: `netId` is its `network`, `id` its `cameraId`. `usgs`: `cameraId` is its `camId`. `onlyStream` is `onlyStreamOnChannel` |
| `source.expectedMinutes`, `source.checkEveryMinutes` | `expectedEveryMs`, `checkEveryMs` |
| `owner.name`, `owner.page` | `ownerName`, `pageUrl` |
| `permission` | `written_terms`, `none_found_against`, `link_only`, each with `evidence` and `lookedAt`. `ownerForbids` is `ownerNo { how: 'terms', at, note }` and no permission |
| `pictureWas` | the same name, on a link: its old picture's address, which gives its `sourceKey` (§2.6) |
| `position`, `direction`, `width` | `pin`, `direction`, `width`. `check` and `reason` are `placed.note` |
| `confirm` | `toConfirm` |
| `standing` | not stored: it follows from the rest. An `off` link is sent `off: true` |
| `lastSeen` | `lastSeenOn`. A `null` is left out: never seen working |
| `notGoingIn` | no lake, and `hidden { reason, at, note }`. The list's `hidden` is the `reason`, and its `reason` the `note`. `address` is `pageUrl`. `covers` over 1 is held back |

## §2 — The checker and the picture keeper

### §2.1 — The checker

- **On a schedule on production only** (D465). Dev checks a camera when staff press *Check now*, and never by
  itself, so an owner's server hears from us once and not twice.
- **Each check asks `videos.list` about the video ids we hold,** 50 for one unit. A stream is down when
  its video has ended, or YouTube no longer returns it.
- **When one is missing, we read its channel's own list of videos first:** `playlistItems.list`, one unit for 50, newest
  first, its running streams among the rest. Up to ten pages, and `videos.list` is asked about each page. One
  reading serves every camera on the channel. The launch list has no video ids, so each channel is also read
  when its cameras are first added.
- **What the list doesn't find, we search for:** `search.list` with that `channelId`, `type=video`, `eventType=live`
  and `maxResults=50`, up to three pages. Its finds are added to the list's. **A search leaves live streams out:**
  on 2027-01-01 one of Boston and Maine Live's missed three that were live (§2.6). Neither way can say a stream is off, so one we
  don't find is *not found yet*, and both go on looking.
- **A found stream is ours when its title has all of the camera's words** (`matchWords` in
  `scripts/seed-lake-cams/cameras.json`) and no other live stream there does. Only one that `videos.list` says is live
  is ever shown. If none fits, or two do, or the camera has no words, it stays off and staff are asked.
- **How often a list is read.** While other streams on the channel are live, at every look (ten minutes): the missing one is
  likely ours to find. While none is, every half hour. A stream that just ended, or a staff press, doesn't wait.
  Lists stop when the day's units reach 4,000, and the streams we hold are asked about all the same.
- **A channel still missing one is searched less and less:** at once, then after 1, 2, 4 and 8 more hours, then
  every 12. That's 5 searches in its first day and 2 a day after that. Another camera going down there gets a
  search of its own, but never within an hour of the channel's last one, and doesn't restart the steps.
  Finding every camera does.
- **Searches share one daily budget of 80.** YouTube allows a project 100 a day, counted apart from the 10,000
  units for everything else, and both start again at midnight Pacific
  ([quota costs](https://developers.google.com/youtube/v3/determine_quota_cost),
  read 2027-01-01). The other 20 are for staff pressing *Check now*. When the budget runs short, the
  channels searched least that day go first. When it's spent, cameras wait for the next day.
- **The launch list fits** (26 cameras on 13 channels; 5 of them, on 2 channels, are already off). Units are out of
  10,000, searches out of 100:

  | Day | Units | Searches |
  | --- | --- | --- |
  | An ordinary one, with the two dark channels still dark | about 340: 150 to confirm what we hold, 190 for the two lists | 4 |
  | The day the list is loaded | about 400: the same, and about 60 to read every channel once | 10, all for the two dark ones, and up to 3 more for each channel whose list leaves one out |
  | **A bad one:** all 13 channels go dark and stay dark | about 2,700; lists stop at 4,000 | **65** |

  The units are worked out from one list of about 340 videos (the API later gave 426), one guessed to be like it, and short ones elsewhere. The 65 and the 624 lists behind the 2,700
  are tested. One large channel with a camera missing while its others run is the dearest case: 14 units every ten minutes,
  about 2,000 a day.
- **The public feed isn't used.** YouTube's `robots.txt` disallows it (§11.7).
- **The road feed is heavy.** It has no list of single pictures: it sends a whole state at once, 15.6 MB
  for Vermont. Every half hour in daylight is about 300 MB a day for Vermont alone. One camera can't be
  requested (§11.7), so one fetch serves all five of ours. Start with Vermont only. Convex's default
  runtime has 64 MiB of memory and its Node one 512 MiB (its limits page, 2027-01-01), so this read likely
  wants Node.
- **One camera's failure never stops the others.**

### §2.2 — The picture keeper: a Convex action, no Worker and no R2 (D738)

The plan first had a Cloudflare Worker writing to R2. The governor changed that at build start.

1. **A Convex action fetches the picture,** from the address on the camera's row and no other.
2. **It cleans it with core's `cleanImage`** (D449), the same one that cleans emailed images. A picture
   the cleaner refuses is not kept, and the refusal's code goes on the check.
3. **It keeps the newest, and a day before it,** in Convex file storage. The new file replaces the old one on the row, and
   the old one joins the day: one from each half hour, or each hour where it's over 400 KB, gone 24 hours after it
   changed (§15, D759). Any other is deleted.
4. **Deleting all of them, in one step, is the takedown.** So is hiding a camera, a "no", deleting it, or a new address. If one can't
   be deleted, none is served, and it's tried again. Nothing else of ours holds a copy, so there is no cache to clear.

**Why:** no new service, no new credential, no cache to purge, and the cleaner is shared infrastructure
already. Skaters' phones still never hit a marina's server or a state's.

**One failed look does nothing a skater can see.** It's tried once more in the same turn (§1.4). If that fails too, the
last good picture stays, with its true age, and goes on aging.

**What it costs:**

- **Picture bytes count against Convex's file bandwidth,** both when a skater loads one and when a
  function reads one. Convex's limits page (2027-01-01) includes 50 GB a month on our plan, then $0.12 a
  GB. R2 charges nothing for that. So two rules matter: **the check interval is set per camera,** no
  faster than its picture changes, and **a picture is stored only when it changed.**
- **A new file is a new address,** so an unchanged picture that was stored again would also be downloaded
  again by everyone looking.
- **A browser that already loaded a picture may keep it for up to 30 days.** That's Convex's own header,
  not ours to set (`photos.ts` says the same of reports' photos). Nobody new can load it once the file is
  deleted, and our page stops asking for it. It may have loaded several, now that there's a day of them.

USGS pictures could load straight from USGS. Keeping them like the rest is simpler, and means USGS never
sees a skater's address. The builder picks, and the privacy notice follows.

### §2.3 — How we know a picture is fresh

- **The road feed's own time can't be trusted.** Every camera in a state had nearly the same time, which
  is when the feed was put together. The clocks printed in Vermont's pictures ran two to seven minutes
  behind it. One New Hampshire camera's printed clock was 17 minutes ahead.
- So we keep **when the picture last changed**, and say "picture changed 11:50 AM", not "taken at".
- **A picture that stops changing ages like any other,** whatever its page says: amber, red, then off. One
  at Schoodic Lake has been stuck since June 23, 2026, and its page still shows the picture.
- **YouTube's poster is never shown as the lake.** Many are old photos: Chocorua's shows summer water, and
  Champlain Marina's is dated September 2023. A card for a YouTube camera has our own drawing of the
  lake until the player starts, never the poster.

### §2.4 — A dark camera (D732)

- **It stays where it is, marked off:** *"This camera is off. Last seen December 28."* Its mark on the map
  turns hollow, and it drops to the end of the lake's list. The checker keeps trying, and it comes back by
  itself. After a week it's listed for staff, in case it has moved. Only staff remove one, when its owner
  says it's gone for good.
- **One that has never worked for us says so:** *"This camera is off. We haven't seen it working yet."*
- **One just added isn't called off.** We have its picture, and no way to tell how old it is until it changes: *"We've just
  added this one. Its picture shows up once we can tell how fresh it is."* If it hasn't changed in a day, it's off.
- **One we only link to can't be checked,** so once staff mark it off, it says that and asks to be told when it's back.
- **A camera with no lake in view is a staff-only row** with the reason, so a suggestion of it is
  recognized. Skaters never see it.

### §2.5 — What YouTube asks of the checker

Read 2027-01-01 in YouTube's [developer policies](https://developers.google.com/youtube/terms/developer-policies), sections III.A and
III.E.4. We sign nobody in to YouTube, so everything we get from it is what they call non-authorized data.

- **30 days.** Anything we store from the API is deleted or fetched again within 30 calendar days: a video's
  id, its title, whether it's live, a channel's name. What we show has to be the newest we have.
- **A camera that's on** meets this by being checked. Each check replaces what the row holds.
- **A camera that's off is the one to watch.** Its stream may never answer again, so its last video id and
  title go by day 30. Give every stored YouTube value the time it was fetched, and have the checker clear what
  is past its time.
- **What keeps an off camera listed has to be ours:** the camera's name, its owner's name and the credit line
  as staff typed them, the channel's address as staff pasted it, its place, and when our own check last saw it
  working. The last is our reading of the rule, since it records our check and not YouTube's data.
- **A channel's name comes with each of its streams,** so the build asks for it by no call of its own. While
  every stream there is off the name isn't refreshed, and goes at 28 days like the rest. A channel YouTube no
  longer knows shows as its cameras staying dark, which lists them for staff after a week.
- **What a channel's list or a search returns is YouTube's data too,** under the same 30 days, our counts of it as well. The public feed isn't used (§2.1).
- **No new metrics made from its data** (§6), and each embedded video is looked up for *Made for Kids*.
- **No extra projects for more quota.** One for dev and one for production is allowed.

### §2.6 — What the checker's build found (2027-01-01)

Proven on a throwaway local backend, with the real Vermont feed saved and every other server and YouTube stood in for:

- **A full run over the 64 launch rows** looked at the 40 we may check and took 79 seconds, most of it the 10 seconds
  between one owner's cameras. Vermont's five were one fetch. It used 12 searches.
- **Files:** three runs replaced 30 pictures and kept one file a camera, with none left over. A run killed partway left
  no stray file, and the next one made only the visits it had missed.
- **Memory:** the Node process peaked at 155 MB over the whole run, the 15.7 MB feed included. The feed is read as a stream.
- **64 presses of *Check now* in 33 seconds** started 36 looks that answered for all 40. No owner's server was asked twice
  within 9.8 seconds, and no camera was asked twice.
- **At the cap of 500 cameras,** two functions went past Convex's one second and were changed: the tidying and the list of
  what's due now go 100 cameras at a time, and a load of 50 counts the table once.
- **A road feed's picture can stay the same between fetches.** Ours is stored again only when it changes.

**What stands between a hostile address and our server.** Convex's pages on actions, runtimes, limits and networking (read
2027-01-01) promise nothing about where an action may connect, so we count on none of it. These are ours, in
`request.ts`, and each has a test:

- Only `http` and `https`, no sign-in in the address, no bare IP address, no `.local` or `.internal` name.
- A name is refused when any address it resolves to is private, asked on the connection itself, so it can't
  answer one thing and then another. Each of at most three redirects goes through all of it again.
- One clock over the whole visit, a cap on bytes, and no packed answers.
- A file is kept only once `cleanImage` has read it as a picture, under the type the cleaner found. A HEIC isn't
  kept: most browsers can't draw one.
- A stream's title is matched, held for staff's checks, capped, and never sent to a page.
- The YouTube key goes in a header and never follows a redirect.

**A failed search still counts toward a channel's wait.** Starting the wait over would have every channel search hourly
while a key is broken, and the day's budget would be gone when it's fixed. *Check now* searches at once.

#### What the first looks on dev showed (2027-01-01)

**A search left out three live streams** on Boston and Maine Live, and found others a try later. That channel's public page of videos
had 9 of 10 of its running streams in the first 100, among about 340 videos, which is why its list is read
first. The API gives the same list (below).

**We don't put stream ids in the launch data.** They're YouTube's, due for erasing by day 30, and a public repository's
history never erases. The list makes them unneeded.

**Three cameras turned our server away most of the time,** with a page for browsers in place of the picture. It looks
like their hosts' own filters, and nothing says their owners chose it.

| Camera | Looks without a picture, 2027-01-01 | What came instead, in the evening's four looks at each |
| --- | --- | --- |
| Lake Morey | 6 of 8 | Every time a 202 and a web page of 195 bytes, with a header that asks for a captcha. It looks like SiteGround's bot check |
| West Pond (*Ebeemee*) | 6 of 8 | Three times a 200 and a 7 KB page titled "One moment, please...". It looks like a product called Imunify360, on a GoDaddy server |
| Lake View Landing, on the same server | 4 of 6 | The same, in the same rounds |

- **It goes by the address we call from, not our name.** In the minutes after a round, this Mac asked for Lake Morey's picture and West
  Pond's under the same name and got both, one of them just refused to Convex. Everyone on Convex in a region
  [shares its outgoing addresses](https://docs.convex.dev/production/networking).
- **It isn't a weak server or a half-written file.** Each refusal was a whole answer in under 0.3 seconds. A camera at
  another host, looked at in the same rounds, answered every time.
- **Nothing of the owners' is against us.** Both sites' `robots.txt` allow the pictures, and no terms were found.
- **How sure:** that these are bot checks, very. Which products, and that nobody meant us in particular, less so: only the
  hosts' own records would settle it.

**So all three are links** (ruling 23). We don't solve a challenge or hide who we are, and the founder would rather not ask
owners for work. Nothing of ours asks their servers for anything, and that goes for the two cameras marked off on Lake
View Landing's server as well (§11.5). Their permission stays *nothing found against it*, because that's the truth. If a host or an owner lets
our server in, each picture's address and pace are in its `notes`, and its pin and direction are still on its row.

**A link is still known by the picture it showed before** (`lakeCams.pictureWas`, which gives it its `sourceKey`). Somebody who
pastes that address is told we have it, and staff can't add a camera there, which would start the requests again. The launch list gives it for
these three and for the two marked off on the same server. Staff who turn a picture camera into a link don't have to: it keeps its address by itself.

**A time after a picture's address doesn't count, for any camera** (`keyWithoutTime`). Pages put one there so that a browser asks
again. So one whose owner said no, or that staff hid, is recognized when its address comes back with another. Anything else there does count.

**A channel's list through the API has its running streams.** Boston and Maine Live's gave 426 videos, 80 of them live, and a
camera that had lost its stream found it there without a search, for about 20 units. How soon a restarted stream joins the list isn't known.

## §3 — The lake page's viewer and the map mark

### §3.1 — The viewer

- ***Lake cams* on the lake's page,** opened the way satellite imagery is. Like imagery, a camera is
  something about one lake, not a way to look at the whole map (D146). A lake with no camera shows nothing
  but the way to suggest one (§7).
- **YouTube's rules shape the screen.** Nothing may cover the player, so our time and credit go beside it.
  The player is at least 200 by 200 pixels. Only one on a screen may start by itself, so a list of cameras
  shows pictures and plays nothing.
- **A live camera starts by itself when it's opened,** from the map, the list, the arrows or a shared link,
  and without sound: the viewer turns that on with YouTube's own controls.
  - **The player loads after a beat** (half a second) on one camera with more than half of its place in view and
    nothing over it. So going past cameras with the arrows loads nothing, and neither does a phone's sheet on
    its way up. Our drawing holds the place until then.
  - **A browser that asks for less motion or less data gets a *Watch live* button instead,** and so does a player
    left resting half out of view.
  - **Leaving the camera takes the player away,** and coming back starts it again.
  - **The silent start is `mute=1` in the player's address,** which YouTube honors and doesn't document (§14.1).
    If it stops working, browsers refuse a start with sound, and YouTube's own play button waits there. Nothing
    of ours covers it or tries again. The documented way, YouTube's player API, was turned down: its script
    would run in our page and be allowed on every page, and it sets youtube.com cookies, which the address alone
    doesn't.
- **Nothing of YouTube's loads before that:** no script, no poster, and never from the lake's page or the list
  alone, because YouTube learns something about the viewer once its player loads. It comes through YouTube's
  privacy-enhanced address. The page must send its address along (the `Referer` header); YouTube's minimum
  requirements ask for it. Send the site's address only, never the lake's page.
- **We send YouTube no name and no account.** Nothing about the viewer goes in the player's address or its
  settings. The privacy notice promises this.
- **Full screen is a view of ours,** whatever the camera shows: a bar over it with its name, whether it's live,
  *previous*, *N of M*, *next* and close, and its words under it. *N of M* opens the lake's cameras beside the
  player, or under it on an upright screen, and never over it. The arrow keys step, Esc closes that list and then
  the view, and closing lands on the card of the camera last seen. It stays open through a phone turned on its
  side. YouTube's own full-screen button still fills the screen with the bare player. A stream starts again on
  the way in and out, since a browser reloads a frame that moves on the page.

### §3.2 — The map mark

- **A camera mark with a wedge** for the direction it looks, always there for the open lake.
- **No mark and no wedge for a guess** (D739). Until a person has confirmed a camera's place, or a feed
  published it, skaters see the camera on its lake's page and nothing on the map. A feed publishes where a
  camera stands and not which way it points, so a feed's camera gets its mark, and its wedge once a person
  has confirmed the direction.
- **Hazard marks stay on top and always win a tap** (D3).
- **Cameras on the same spot share one mark,** with a count.

### §3.3 — How the map moves for a camera

The founder's rule (2027-01-01), after seeing the first build squeeze the whole lake in beside the card: what
matters is that the camera's place and the way it looks stay in view.

- **The zoom is the skater's.** Opening a camera, going to the next one and closing the card never change it.
- **The map slides only as far as it takes** for the open camera's mark and its whole wedge to be clear, about
  100 pixels from the card, to its right or above it, whichever is nearer. If they're clear already, it
  doesn't move. Where 100 pixels don't fit, it leaves less, and on a phone the clear part is above the sheet.
  Zoomed in too far for both, it keeps the mark and as much of the wedge as fits.
- **Once for each camera opened,** in a short slide, or a jump for anyone who asks for less motion. A new
  picture, an aging one or new data never moves it. A camera with no mark doesn't either, and closing the card
  leaves the map where it is.
- **Their hands win.** A drag or a zoom under way is left to finish, and somebody who takes hold of the map
  while it's sliding keeps it.
- **A link straight to a camera** shows the lake's usual view first, then slides.

The decision is one pure function, `camPan`, in `components/skater/map/camPan.ts`.

## §4 — The console: add, place, edit

- **Staff paste an address, look at the picture, drop a pin, turn the wedge.** Nothing upstream gives the
  direction, so that step is always a person's.
- **The launch list arrives with our first guesses** at each pin and direction, marked as guesses. The
  founder opens each one, moves what's wrong, and confirms it. The console lists the ones still to check.
- **Every row says what lets us show it,** and the date somebody looked.
- **An edit can't undo a "no".** Only the owner's yes, recorded on the row, turns a picture back on.
- **Nothing is added automatically,** from a feed or a directory.

## §5 — Taking a camera down

Showing a camera until its owner objects only works if objecting is easy. **This ships with the first
cameras** (D731).

1. **Two ways to ask.** Most owners won't have an account, so the public support page gets a *Camera
   owners* section with the support address. In the app, *Something's wrong* on an open camera asks *What's wrong?*:
   a wrong place, a wrong direction, the wrong lake, somebody's home, or *It's my camera*, which opens a short
   form of its own. It's in that menu and not an option of its own (the founder, 2027-01-01). On a camera that's off and
   that we don't check, *It's back* comes first (the founder, 2027-01-02). It goes to the Inbox like the rest, and staff turn
   the camera on from its lake and press *Fixed*, or dismiss it, and then the skater hears that it's still off. It's an Inbox
   item of its own, so its answer never closes a complaint about the same camera. It changes nothing for skaters by itself.
2. **Both land in the Inbox's Support lane,** where email to support already goes. A request from the app
   arrives with its camera attached; staff pick the camera for one that came by email.
3. **Staff press *Take it down*, then check who asked.** A wrong takedown costs skaters one picture for a
   day, and staff can undo it. So nobody has to prove anything first.
4. **The picture stops at once.** Every copy of ours is deleted, the day's too, the keeper refuses that address, and the YouTube
   player goes. The one thing we can't reach is a copy a browser already has (§2.2).
5. **The camera stays as a link** to the owner's site, in a new tab. The "no" stays on its row, so neither
   a new suggestion nor a staff edit can turn the picture back on without the owner's yes. It lives on the
   row and not the ticket, because support is cleared each July (D434). The message and the owner's contact
   address stay in support, under its rules, and are never copied to the row.
6. **One exception:** if the owner doesn't want the link either, or the camera shows somebody's home,
   staff hide it from skaters and keep the row.

**People appear in these pictures.** One Ebeemee picture had somebody at the shore beside their vehicle.
We keep a day at most, then erase it, and don't show cameras aimed at a house or a beach. Nobody can download a day or see it
laid out: a page gets the times, then one picture at a time, signed in, with a limit for each person. Somebody could still save
pictures one by one. Staff can set a camera to its newest only, for instance one where people are often in view (§15).

**A picture belongs to its owner even when nothing forbids copying it.** We copy it and serve it again.
Offering a takedown lowers that risk but doesn't remove it, since we choose the pictures, not our users.
The founder accepted that for launch. It's the lawyer's question, later: [L21](../08-legal-feasibility-checklist.md#l21--lake-cams-other-peoples-pictures-and-players-d731-).

## §6 — Machinery

A *Lake cams* page in the console's Machinery (D736), one row for each camera, those needing a look first.

- **On every row:** its type, its lake, how often it was opened this week, and how old its picture is or
  whether it's live.
- **For one camera:** when its picture last changed and how often it usually does, how much of the last 30
  days it was up (never for a YouTube camera, below), its past trouble, what skaters see right now, what lets
  us show it, and who placed it.
- **Health marks:** how fast it answers; stuck on one picture; a picture file too small to be a real view; a
  sudden change in the picture's size; a new address or a certificate about to lapse; embedding switched
  off; open flags. The tiny file stands in for a blank or black picture, since our cleaner never decodes one (D449).
- **No uptime figure for a YouTube camera.** YouTube doesn't allow new metrics made from its data, and "up
  for 27 of the last 30 days" may be one. Its row shows when we last saw it live and our own failed checks.
- **Across the top:** how many are showing, live, fresh and off, and the day's YouTube searches.
- **"Usually" is learned from each camera,** so one that changes every two minutes and one that changes
  hourly are each late by their own clock. What skaters see keeps to six hours, a day and three days.
- **Opens are counts by day, never who.** They come from our own table, so the page needs no analytics tool.
  Analytics hears nothing pressed in the viewer, its forms, or on a camera's mark: a tap would arrive with the
  account and the lake's page, which on a lake with one camera says who opened it.
- **Actions:** check now, edit, take it down.

**As built:**

- **The YouTube figure is searches over any 24 hours,** out of our budget of 80 (§2.1). Searches run out; units don't.
- **The figures are out of the cameras we may show,** those that are off included. Links are counted apart.
- **A YouTube camera has no uptime and no usual pace,** and lists only what's wrong with it now (§14.1).
- **A link has no health but its flags,** since we never check one.
- *Edit* opens the camera on its lake's console page. A camera on no lake has no such page, so no *Edit*.
- *Hide it completely* is beside *Take it down*, from the same `TakeDownCam` the Inbox uses.
- **The two jobs' runs** open from the page's head, because Health's rows for them now lead here.

## §7 — Suggestions

*"Know a camera here?"* sits with a lake's cameras, below any that are off, and in *About* on a lake that
has none (D735).

1. **The skater pastes a link.** They can also drop the pin and turn the wedge, and somebody who knows
   the spot will do that better than we can.
2. **We check what we can:** whether we have it already, dark ones included, and for YouTube, whether it's
   live and may be embedded. Our server looks up YouTube addresses only. It never opens any other address a
   stranger typed.
3. **It lands in the console's Inbox, with the other requests.** Staff see the link, the map with the pin
   and wedge in place, and *Approve* or *Decline*. They move the pin or wedge only if it's wrong.
4. **Staff look for a "no" first.** The request carries a link to the owner's site and its terms. If
   nothing there forbids it, *Approve* shows the camera. If something does, it goes up as a link.
5. **The skater hears back,** as with any request.

One look by a person stays: does the picture show the lake, and not somebody's yard?

**As built (2027-01-01):**

- **Only a pin somebody moved is sent,** by dragging it or pressing the map. Left alone it says nothing,
  and staff read *left the spot to us*. The direction goes with a moved pin, never alone.
- **On a phone the sheet covers the map while somebody types,** so the form has *Show the map*.
- **One press of *Approve* is enough** for a live stream whose title names the lake, a stream that may not
  play here (it goes up as a link to its channel), and a page (a link). Anything else opens the camera form,
  filled in. A picture always does: somebody has to have read its site's `robots.txt`.
- **A camera we have is found even on another lake,** and *Show me* goes there. A page or a channel counts
  only on the same lake, since one can hold several. So does a link to a stream's channel, for a stream
  that can't play here.
- **The form is a question asked of a lake's cameras** (`act=cams&ask=suggest`), and has their place while
  it's open, since the pin needs the map. Closing it goes back to the camera or the list it was opened
  from, or to the lake where there are none.
- **An approved suggestion is its skater's contribution** (the founder, 2027-01-01; D253), dated by when
  they sent it in. A waiting or declined one isn't. It goes on counting if the camera goes dark or its
  owner has it taken down.
- **Two people can send in the same camera.** Staff read the newest ask, with the pin of whoever placed
  one, and can leave out a pin that's wrong.

## §8 — The whole-map switch

### §8.1 — The switch

A *Lake cams* switch in the layers menu shows every camera with a checked place on the map (D737, D739). It sits beside the Depth
switch. Hazards still have no switch, and still win a tap.

### §8.2 — Later: browsing by camera

The founder is exploring an Explore that filters the map instead of listing the lakes in view (*Drift · Map
modes* in Paper, *Gli • Web App • Review 4*). The suggestion for it: a *Has a camera* filter beside
*Favorites only*, a small camera on the lake labels, and a picture with its age in the label when one is
pointed at. Then nobody has to find a page, and it combines with the others: favorites that have a camera
and a report this week.

## §9 — The phone (deferred: not in this phase)

The founder moved this out of B10 on 2027-01-01: the mobile build comes much later. B10 closes without it.
The phone boards in the mock and the notes here are the plan for when it comes.

All of it, on the phone: the viewer, the mark, the flag, the suggestion and the switch.

- **Video needs a web view the app doesn't have** (`react-native-webview`), so it needs a new build. D76
  allows one for a provider's own documented embed, which YouTube's player is. A link to an owner's site
  still opens in the in-app browser, never in the web view.
- **YouTube requires the app to identify itself there,** by setting the `Referer` by hand, since a web view
  sends none.

## §10 — Setup, for the founder

### §10.1 — The YouTube key

**Done, the founder says (2027-01-01): both are set.** `YOUTUBE_API_KEY` was seen by name on dev. Nobody has
checked production's from here, so look for it before B10-1 reaches production.

Two keys, one for each deployment, each in a Google Cloud project you already have. YouTube wants one
project for each app, and [says plainly](https://developers.google.com/youtube/terms/developer-policies-guide)
that one for production and one for development is fine. Google's steps were read on 2027-01-01
([Manage API keys](https://docs.cloud.google.com/docs/authentication/api-keys)). There's nothing to pay.

| Key | Google Cloud project | Goes on |
| --- | --- | --- |
| Dev's | the Firebase project, the one that holds *Skating App – Photos* | dev, `agile-bee-397` |
| Production's | *Gli Production* | production, `diligent-guanaco-965` |

For each one:

1. Open the [Google Cloud console](https://console.cloud.google.com/) and pick the project at the top.
2. Go to **APIs & Services**, then **Library**. Search for **YouTube Data API v3**, open it, and press
   **Enable**. This comes first: a key can't be limited to an API that isn't on.
3. Go to **APIs & Services**, then **Credentials**. Press **Create credentials**, then **API key**.
4. Name it *Gli lake cams, dev* or *Gli lake cams, production*.
5. Under **API restrictions**, choose **YouTube Data API v3** and nothing else. Google won't create the
   key without at least one.
6. Leave **Application restrictions** at none. The key is used only by our server, which has no fixed
   address we know of to list. Leave **Authenticate API calls through a service account** unticked.
7. Press **Create**, and copy the key. Don't paste it into a chat, a document or this repository.
8. Open the [Convex dashboard](https://dashboard.convex.dev/), pick the deployment, and go to
   **Settings**, then **Environment Variables**. Add `YOUTUBE_API_KEY` with the key as its value, and save.

It asks no skater for anything, so it changes nothing in Google's pending review of *Gli Production*.

### §10.2 — The rest of the founder's list

- **Check our first guesses** at the pins and directions for the launch list, in the console, once §4 is up.
- **Send the two letters** (§14.3).
- **Ask the lawyer** the question in [L21](../08-legal-feasibility-checklist.md#l21--lake-cams-other-peoples-pictures-and-players-d731-),
  with the other open questions. Nothing waits on it.

## §11 — The launch list

The cameras, checked 2027-01-01 around 12:30 PM. Once they are in the app, the app holds the list and this
section is the record of what was checked.

When this was written nobody had placed any of these on the map or set which way they point, except that the
road and USGS cameras come with a position. Our first guesses are in `scripts/seed-lake-cams/cameras.json`, and
the founder checks them (D739).

**The rule is the founder's:** show a camera unless its owner explicitly says no, take it down when its owner
asks, and keep a link either way.

| | Cameras |
| --- | --- |
| Show: written terms allow it, and the picture shows the lake | **16,** two of them weak |
| Show: the founder opened each one and it's good | **12** |
| Show: ordinary pictures, with nothing found against it | **6** |
| A link that opens the owner's site in a new tab | **9.** Three are links only because their servers turned ours away |
| On the list, marked off | **13** |

### §11.1 — Ready

What "allowed" rests on:

- **YouTube:** each owner left embedding switched on, and YouTube's terms allow embedded playback.
- **Vermont roads:** the developer terms grant the right to "use, reproduce, and redistribute the Data",
  with credit. They can take it back.
- **USGS:** federal pictures, published for public use with an API.

| Water body | Camera | From | What it showed |
| --- | --- | --- | --- |
| Mirror Lake, Lake Placid NY | [Mirror Lake](https://www.youtube.com/watch?v=jB4Iwn2GJS4) | YouTube, Ausable Freshwater Center | The whole lake, snow and gray patches |
| Lake Memphremagog, Newport VT | [Goodrich Library](https://www.youtube.com/watch?v=c6N5C6Ifxys) | YouTube, WCAX | The Newport end, from above town |
| Lake Champlain, Burlington | [ECHO](https://www.youtube.com/watch?v=JIE0vE51OKU) | YouTube, WCAX | The waterfront |
| Lake Champlain, Burlington (confirm the spot) | [High Noon Sunset Cam](https://www.youtube.com/watch?v=b4XdRe-EzQs) | YouTube, Ferry Dock Marina | Open lake past a field of mooring posts |
| Lake Champlain, Malletts Bay (confirm the spot) | [Bay Harbor Marina](https://www.youtube.com/watch?v=QAL1w9-zfWU) | YouTube, the marina | The docks and the bay behind them |
| Lake Champlain, the Milton sandbar | US-2, `MILTON RWIS CCTV US-2` | Vermont roads | **The best road camera:** both sides of the causeway |
| Lake Champlain, Alburgh | US-2, `US-2 WB ALBURGH` | Vermont roads | Both sides of the road, out to the bridge |
| Lake Champlain, Alburgh | VT-78 east, `VT-78 EB ALBURGH` | Vermont roads | Both sides of the causeway |
| Lake Champlain, Alburgh | VT-78 west, `VT-78 WB ALBURGH` | Vermont roads | *Weak:* one corner of water |
| Hardwick Lake VT | VT-14, `HARDWICK VT-14` | Vermont roads | The near end, past the reeds |
| Lake Champlain, Port Henry NY | `NY_Lake_Champlain_at_Port_Henry` | USGS, hourly | The cove and the lake beyond |
| Lake Champlain, Rouses Point NY | `NY_Richelieu_River_at_Rouses_Point` | USGS, every 15 minutes | The outlet and the bridge |
| Moosehead Lake, Rockwood ME | [Misty Morning Cottages](https://www.youtube.com/watch?v=BtYikyK_MBQ) | YouTube, the cottages | Across to Mount Kineo, with time and weather |
| East Grand Lake, Danforth ME (*Grand Lake* in our corpus) | [EastGrander](https://www.youtube.com/watch?v=vEWvIGiAreQ) | YouTube | Open lake from the shore, with time and weather |
| Squam Lake NH | [Rockywold Deephaven Camps](https://www.youtube.com/watch?v=sipT6Vatl64) | YouTube, the camps | The cove and the lake beyond |
| First Connecticut Lake NH | [Lopstick](https://www.youtube.com/watch?v=wNxk-XC8Z5s) | YouTube, the lodge | *Weak:* a strip of lake past a snowy yard |

The YouTube links are today's. The app keeps the channel, since a stream's address changes when it
restarts.

### §11.2 — Ready, opened by the founder

YouTube shows a poster for these, not the camera, so the founder opened all twelve on 2027-01-01. All good.
All were live and allow embedding.

| Water body | Camera | Channel |
| --- | --- | --- |
| Island Pond VT | [Island Pond](https://www.youtube.com/watch?v=64MqNduHbPc) | Island Pond |
| Lake Champlain, Malletts Bay | [Champlain Marina](https://www.youtube.com/watch?v=WYgjhPHIw1k) | Champlain Marina. Its poster is from September 2023 |
| Chocorua Lake NH | [Chocorua Lake](https://www.youtube.com/watch?v=H_mJ5vgiaCM) | Boston and Maine Live, for the lake's conservancy |
| Sebec Lake ME | [Sunrise Cam](https://www.youtube.com/watch?v=Jfu2yARZLBg) | Boston and Maine Live |
| Mooselookmeguntic Lake ME | [The Dunn Compound](https://www.youtube.com/watch?v=MOBWD8WBiD4) | Boston and Maine Live |
| Lake Hebron, Monson ME (confirm the lake) | [Monson](https://www.youtube.com/watch?v=iqDGrRVnenA) | Boston and Maine Live |
| Moosehead Lake ME, the Birches (two) | [Cam 1](https://www.youtube.com/watch?v=6CsPc1ne5GY), [Cam 2](https://www.youtube.com/watch?v=GEZkqL4ltJg) | Boston and Maine Live |
| Moosehead Lake ME, Moose River inlet | [Inlet](https://www.youtube.com/watch?v=Qw9Ghtr8Mjk) | Boston and Maine Live |
| Moosehead Lake ME, Greenville end (three, likely from far off) | [Blair Hill](https://www.youtube.com/watch?v=Fw1pGq-eS_E), [Indian Hill](https://www.youtube.com/watch?v=I-PnDj5JDng), [Wildlands Barn](https://www.youtube.com/watch?v=InYOVxGg_uI) | Boston and Maine Live |

**Boston and Maine Live runs ten of these twelve.** Embedding is allowed, but one friendly note to them
covers more lakes than any other letter.

### §11.3 — Ready, with nothing found against it

Terms were looked for on each owner's site, and none were found either way. All were working on 2027-01-01. Lake Morey,
Lake View Landing and Ebeemee were on this list until their servers turned ours away, and are in §11.4 now.

| Water body | Camera | Notes |
| --- | --- | --- |
| Lake Champlain, Westport NY | [Westport Marina](http://live-cams.westportmarina.com/) (three) | Dirty lenses, useful views. The address isn't secure, so they need our server to fetch them |
| Stillwater Reservoir NY | [Stillwater](https://www.oldforge.net/stillwater/webcam.jpg) | A good view. From [oldforge.net](https://www.oldforge.net/) |
| Old Forge Pond NY | [Lakefront](https://www.oldforge.net/lake/webcam.jpg), [Second lakefront camera](https://www.oldforge.net/lakeptz/webcam.jpg) | Both clear. The second one turns, and at times shows only a road. The pond had no row until we loaded one (§11.7) |

### §11.4 — Links

Each opens in a new tab.

| Water body | Camera | Why a link |
| --- | --- | --- |
| Lake Champlain, Charlotte | [Point Bay Marina](https://www.pointbaymarina.com/marina-webcam) | **Forbidden.** Its [terms](https://www.pointbaymarina.com/terms-conditions) rule out copying, republishing, and letting others "'frame' or 'mirror'" the site |
| Lake Champlain, North Hero | [Hero's Welcome](https://heroswelcome.com/webcam/) | **Forbidden by its video host,** ipcamlive, which lets people watch there or on a site where *the camera's owner* placed the stream. Its page also says internet in the Islands "can't keep up" |
| Lake Champlain VT | [Lake Champlain Yacht Club](https://lcyc.info/lcyc-harbor-cameras) | Its page doesn't show what the camera runs on |
| Lake George NY | [Lake George Steamboat Company](https://lakegeorgesteamboat.com/webcam/) | The same |
| Winnipesaukee, Wolfeboro NH | [Wolfeboro](https://www.skylinewebcams.com/webcam/united-states/new-hampshire/wolfeboro/lake-winnipesaukee.html) | Only on Skyline, which forbids copying. It refused my requests, so open it before it goes in |
| Inlet NY (name the lake) | [Inlet](https://www.skylinewebcams.com/webcam/united-states/new-york/inlet/inlet.html) | The same |
| Lake Morey VT | [Lake Morey Resort](https://www.lakemoreyresort.com/the-resort/webcam/) | **Not forbidden.** Its server mostly turned ours away (§2.6). One picture across the lake, every 5 minutes by day, with the time, temperature and wind printed on it |
| Schoodic Lake ME | [Lake View Landing](https://trcwebcams.org/camera29/) | The same. An excellent view, from Three Rivers Community Webcams |
| West Pond, Ebeemee ME | [Ebeemee](https://trcwebcams.org/camera25/) | The same, and the same owner. New ice was plain to see |

The last three would be pictures if their servers let ours in. What that needs, from `cameras.json`:

| Camera | Its picture | How often we'd ask |
| --- | --- | --- |
| Lake Morey | `https://www.lakemoreyresort.com/upload/webcam/image.jpg` | Every 5 minutes, as often as it changes. Its `robots.txt` asks for 10 seconds between requests |
| Lake View Landing | `https://trcwebcams.org/camera29/camera29.jpg` | Every 30 minutes, because each picture is 1.9 MB |
| West Pond | `https://trcwebcams.org/camera25/camera25.jpg` | The usual 10 minutes |

### §11.5 — On the list, marked off

**A camera that looks at a lake goes in even when it's dark** (the founder, 2027-01-01), so people see we
know about it and nobody sends it again. The checker keeps trying Moose Point, the one
it may ask for. The rest wait for staff to say they're back. Schoodic's two are among them, since they're on Lake View
Landing's server.

| Water body | Camera | What it says | Why |
| --- | --- | --- | --- |
| Blue Mountain Lake NY | [Adirondack Experience](https://www.theadkx.org/about/webcams/) | Not seen working yet | Its stream is offline |
| Rich Lake, Newcomb NY | [Goodnow Mountain](https://phenocam.nau.edu/webcam/sites/goodnow/) | Last seen March 13, 2026 | It stopped that day. It's on the fire tower (43.96018, −74.20994), looking north-northwest. Its `robots.txt` rules out the picture's address, so our checker may not fetch it |
| Winnipesaukee NH | [Echo Shores](http://www.echoshores.com/) | Last seen May 5, 2020 | Its picture hasn't changed since. Browsers warn people away from the secure address, so it gets no link |
| Schoodic Lake ME | [North End](https://trcwebcams.org/camera28/) | Last seen June 23, 2026 | Frozen on that day's picture, which its page still shows |
| Schoodic Lake ME | [Third camera](https://trcwebcams.org/camera27/) | Not seen working yet | It sends empty files |
| Lake Champlain, Charlotte | Point Bay Marina, second camera | Not seen working yet | It didn't answer. A link if it comes back |
| Winnisquam NH | [Winnisquam Marine](https://winnisquammarine.com/webcams/) (two) | Not seen working yet | The YouTube streams have ended. Embedding is allowed when they're live |
| Winnipesaukee NH | Winnisquam Marine's other docks, and the Weirs (two) | Not seen working yet | The same |
| Lake Wentworth NH | [Moose Point](https://wentworthwatershed.org/lake-cams/) | Last seen December 29, 2026 | On YouTube, not live that day |
| Lake Wentworth NH | Fernald Shores and Hersey Shore, same site | Not seen working yet | Both offline |

### §11.6 — Not going in

Skaters never see these. Staff keep the address and the reason, so if somebody suggests one we know it's
been looked at.

| Camera | Why |
| --- | --- |
| [Averill Park](https://averillpark.org/webcam/index.htm) NY | Works, and it's lovely, but it's a small private pond at somebody's home. Its page gives a position rounded to about a mile, and the only body of ours nearby doesn't match. Likely under our size floor too |
| [Black Cat Island](https://www.blackcatnh.com/), Winnipesaukee NH | Gone for good: the address is now a parked page |
| 29 road cameras and the [Owasco gauge](https://apps.usgs.gov/hivis/camera/NY_Owasco_Lake_near_Auburn_Staff) | Road, trees, a measuring stick, or a sliver of water. The founder looked at all 30 and agreed. The roads have no page of their own to link; search by name at [newengland511.org](https://newengland511.org/cctv) |
| [Greenville's rail depot](https://maine-webcams.com/greenville-junction-maine-webcam/) and [airport](https://maine-webcams.com/moosehead-lake-webcam/), and [Stratton](https://maine-webcams.com/flagstaff-lake-webcam-eustis-me/) ME | A railway, an airport and a street |
| Winnisquam Marine's Ossipee camera | A boat lot |

### §11.7 — What the data build found (2027-01-01)

- **Old Forge Pond had no row, so we loaded one,** on dev and production, 2027-01-01. OpenStreetMap has its
  water as `way/168359396`, unnamed and tagged as a river, so the merge left it out. Nothing in the app could
  draw it: the console draws bays inside a lake, never a new lake. Asking for it as missing water would have
  returned our First Lake row, whose id the national map shares with the pond. Ours is OpenStreetMap's outline
  cut straight across where the channel is narrowest, 11.8 ha, and marked as kept by request so a campaign's
  prune leaves it. The founder named it and placed its put-in on production, and the put-in keeps it active
  through July.
- **The Monson camera looks at Lake Hebron.** It's at Lakeshore House, at the lake's east end.
- **YouTube's `robots.txt` disallows `/feeds/videos.xml`,** the public feed, so nothing of ours fetches it.
  Its 15 videos also couldn't cover Boston and Maine Live, which had at least 23 streams live at once. §2.1
  asks with our key instead. A search turned out to leave live streams out, so a channel's own
  list goes first (§2.1).
- **The road feed can't be asked for one camera.** Eight likely parameters changed nothing. One fetch of
  Vermont, 15.7 MB, serves all five cameras.
- **Lake Morey's server drops a client that calls itself `Mozilla/5.0 (compatible; …)`,** and its
  `robots.txt` asks for 10 seconds between requests.
- **Westport's pictures differ on every request** and carry no time, so a changed picture there shows
  only that the camera answers.
- **Three picture cameras turned our server away most of the time,** so they're links: Lake Morey, Lake View Landing and West
  Pond. It looks like their hosts' filters and nothing their owners chose. The evidence is in §2.6.
- **A new time isn't a new picture:** Schoodic's third camera sends empty files with fresh times.

| Picture, as measured from this Mac | Size | Changes |
| --- | --- | --- |
| Vermont roads | 86 to 134 KB | Clocks ran 3 to 7 minutes behind the feed |
| USGS, 720 wide | 82 KB, 37 KB | Hourly, every 15 minutes |
| Lake Morey | 155 KB | Every 5 minutes |
| Westport (three) | 57 to 70 KB | Every request |
| Lake View Landing | 1.9 MB | Within a minute |
| Ebeemee | 1.0 MB | Within a minute |
| Old Forge (two), Stillwater | 50 to 77 KB | Every 1 to 8 minutes |

## §12 — The pull requests

| PR | What a skater gets | Workstreams |
| --- | --- | --- |
| **B10-1. The foundation** | Nothing yet | §1, the launch list and its loader (§11), lakes that keep their cameras through a merge and through July |
| **B10-2. The checker and staff's functions** | Nothing yet | §2, and the server's half of §4, §5 and §6 |
| **B10-3. The screens (web)** | Cameras on a lake's page, the open lake's marks, and taking one down | §3, the screens of §4, §5 and §6, and the terms and privacy wording |
| **B10-4. Suggest a camera (web)** | The form, the Inbox item, the answer back | §7 |
| **B10-5. The map's switch (web)** | Every camera on the whole map, from the layers menu | §8.1 |
| **B10-6. A day back** | Looking back through a picture camera's last 24 hours | §15 |

The launch list is loaded only once B10-3 is out. The phone (§9) is not among them.

## §13 — Tests owed

- Age: no path shows a picture without its age, without amber at six hours or red at a day, or at all past
  three days (`fast-check` over clocks that run ahead, behind, or stop).
- Words: nothing about a camera says or implies ice will hold.
- The checker: a stream that ends, restarts under a new address, or goes private; a picture that
  freezes; a source that's down. One camera's failure never stops the others. A dark camera stays
  listed, shows no picture, and comes back by itself.
- The keeper fetches only the addresses it's given, stores nothing when the picture hasn't changed, and
  keeps at most 50 files for each camera, the newest and 49 before it, none past 24 hours but the newest: also when a run is
  cut off halfway.
- Machinery: late is judged by a camera's own pace, and opens are counted without a user.
- A hazard mark over a camera mark takes the tap.
- A guessed place reaches no skater: no mark, no wedge, and nothing in what the server sends. The camera
  still shows on its lake's page, and confirming it brings the mark.
- A suggestion: a duplicate is caught, only YouTube addresses are looked up, and approving one whose
  owner forbids it gives a link and never a picture.
- A takedown: every stored file is deleted, the keeper refuses its address, the camera still shows as a link,
  and no suggestion, edit or checker run brings the picture back without the owner's yes.
- Merging, splitting and removing a lake.
- YouTube gets nothing until a live camera has been the one open for a beat and is in view, and no name,
  account or lake page address after that.
- A takedown request is erased with the rest of support, and the camera's "no" outlives it without naming
  who asked.
- Every web piece at a phone's width, in the browser tests.

## §14 — Still open

### §14.1 — Questions the plan raised, now settled (2027-01-01)

- **Which deployment checks the cameras:** production on a schedule, dev only by *Check now* (§2.1).
- **The blank or black picture check:** a very small file stands in for it, and nothing decodes pixels (§6).
- **YouTube's uptime on Machinery:** no figure. We keep when we last saw it live and our own failed checks
  (§6).
- **Videos marked *Made for Kids*.** YouTube's
  [developer policies](https://developers.google.com/youtube/terms/developer-policies) want that looked up for
  every video we embed, with tracking off when it is. The checker reads it in the call it already makes, and stores it with
  the stream (`video.madeForKids`).
- **The silent start isn't in YouTube's documentation, for the legal batch.** `mute=1` in the player's address is
  honored and widely used, but YouTube's page of the address's settings doesn't list it (checked 2027-01-01).
  Its [minimum requirements](https://developers.google.com/youtube/terms/required-minimum-functionality) say: "You
  must not make changes to the YouTube player that are not explicitly described by the API documentation." The documented way to start without sound is the
  player API, which sets more of YouTube's cookies (§3.1). The lawyer looks at this with the *Made for Kids* question.
- **Our terms and privacy notice** (the same policies, III.A). The founder approved YouTube's line in the
  terms, knowing everyone accepts again once, then read both texts and approved them as written (2027-01-01).
  Not a word changes without asking again. They ship in the pull request that shows the first YouTube camera.
  If that merges on a later day, both dates and both pinned hashes move with it, and the words don't.
  What the notice promises is a requirement here: when the player loads and what YouTube isn't sent (§3.1), counts with no
  person (§6), and a takedown message kept like any support mail (§5).

### §14.2 — Not checked

- How soon a stream that restarts is in its channel's list. The list does have running streams, and `search.list` leaves
  some out (§2.6).
- How many listed lakes Windy covers. Needs a free key, which is a founder sign-up.
- New York's and Massachusetts's road cameras.
- What the good cameras show at night.
- How large the pictures are, so what §2.2's bandwidth comes to in a month.

### §14.3 — The letter

A draft for the founder to change and send to the two owners whose cameras we can't show without a yes:
Point Bay Marina and Hero's Welcome. Neither has gone out, and the founder is holding both (2027-01-01). The answer is kept
with the camera.

> **Subject:** Your lake camera, and people who skate
>
> Hi,
>
> I skate on wild ice around here, and a lot of us check your camera before we drive out. Thank you for
> keeping it running.
>
> I make a free app called Gli, where skaters share what they find on the ice. I'd like to show your
> camera on the page for [lake], with your name on it and a link to your site. We'd keep the last
> day of pictures, so people can see what it looked like before dark, and erase each one after
> that. Your server would hear from us about every [ten] minutes, however many
> people are looking.
>
> If you'd rather we only link to you, or leave it out, that's fine. If you ever change your mind, tell
> me and it comes down that day.
>
> Is it all right if we show it?
>
> [name]

### §14.4 — Not building

- An archive or our own time-lapse of anyone's camera. A day is the most we hold (§15). It never plays by itself, and nobody picks a date.
- Reading ice from pictures with a model.
- Anything from a list of unsecured cameras.
- Copying video through our servers. YouTube forbids it, and elsewhere it's the expensive part.
- Automatic import from any directory.

### §14.5 — Left over from the last reviews (2027-01-02)

- **A link remembers one old picture address,** and the console doesn't show it. Only an undo takes off a wrong one.
- **Two people who send one picture with different times after it make two asks.** The second has to be declined once the first is approved.
- **`Retry-After` isn't read.** It needs a field of its own from the request to the next visit.
- **A new address on the same server starts the longer wait over,** and a road camera unhidden can skip its feed's once.
- **A road feed we've slowed for still starts a run every 5 minutes,** which asks the feed nothing.
- **Staff can't mark a stream we have no words for as off or on,** so "It's back" of one leaves them only its edit form. The launch list has none.

## §15 — A day back (D759)

> **Status:** built for pictures, 2027-01-01, as the founder ruled (§15.7). For video nothing of ours was built. §15.1 to §15.6 are
> the study as it was written; §15.8 is what the build changed. **The mock:** `skating-mockups/lake-cams/day-back/`, twelve boards.

The founder asked, after the cameras went dark that evening: could people scrub back and see what it was like before
sunset, for video and for pictures? **For pictures, yes, for a whole day and close to nothing. For YouTube, only as
far as YouTube's own player goes:** about 12 hours, on 17 of our 21 streams, and only while the stream runs.

### §15.1 — What YouTube allows

Tried 2027-01-01 from 7:39 to 8:00 PM, in a real browser, with each of the 21 streams in the `youtube-nocookie.com` player.

- **17 of 21 can be rewound, all to the same limit: 12 hours of video.** The owner has it switched off on four:
  East Grand Lake, First Connecticut, Birches 1 and Blair Hill. Nothing in YouTube's API says so in advance.
- **The way back is already there.** It's the player's own red bar, and the player in our card shows it today. Dragged back, its dot
  turns gray and it says how far: *Live / -3:30:00*.
- **Twelve hours covers the evening and not the morning.** Sunset is about 4:25 PM now, so by 4:30 AM the last daylight
  is out of reach. Somebody planning at 6 AM can't see yesterday afternoon in a live video. In a picture they can.
- **We can start one at a chosen time, and can't say what time that is.** `seekTo` is documented, and `start` in the
  player's address worked on the two we tried, though its page never mentions live video. Both count seconds of video, and a stream that dropped out has fewer seconds
  than the clock. Three and a half hours back at Squam was 7.8 hours ago. Two and a half at Mooselookmeguntic was 4.2. `getDuration`
  was also exactly an hour over on 14 of the 21.
- **Hardly anything is kept once one of ours ends.** YouTube archives a stream under 12 hours by itself, and says a longer
  one "may not be captured at all" ([help](https://support.google.com/youtube/answer/6247592)). Ours had run from 32 hours to 300 days. Misty Morning's
  and East Grand Lake's were restarted that week, and the one before isn't on either channel. One old recording from Misty Morning, 11:55 long
  and from 2020, does play in the embed, and its start and end times are public.
- **None of ours ends at night.** The youngest stream was 32 hours old, so all 21 had run through the night before. What goes dark is the view.
- **We may not fill the gap ourselves.** The [developer policies](https://developers.google.com/youtube/terms/developer-policies), III.E.1, rule out storing
  YouTube's video, and that includes saving a frame.

**Picks:**

1. **No controls of ours for video.** Our line beside the player says the bar goes back. No *before sunset* button: on a stream with gaps
   it would land hours off.
2. **Our words stop saying *Live* beside an open player.** They say *It starts live*. We can't tell when somebody has gone back:
   that needs YouTube's script in our page, which was turned down with the autoplay work. **This one is owed whatever is ruled on the rest,**
   since the card can already be dragged back to daylight with our *Live* still beside it (D3). The list keeps *Live*, where nothing is playing.
3. **A stream that ended is off, as now,** with a link to look on YouTube. We don't play old recordings: none of today's streams leaves one.

### §15.2 — Pictures: a day of them

**Keep one every half hour for 24 hours, and one an hour where a picture is over 400 KB.** It's the picture we already stored
and would have deleted, so the owner's server isn't asked any more often and nothing more is fetched or written.

Sizes are after our cleaner, which only takes the hidden details off. Daylight is between 10 AM and 4 PM and dark after 5 PM, the same day.

| Camera | Daylight | Dark | New picture | Kept a day | Comes to |
| --- | --- | --- | --- | --- | --- |
| US-2 Milton | 109 KB | 44 KB | 30 min, our pace | 48 | 3.4 MB |
| US-2 Alburgh | 109 KB | 63 KB | 30 min | 48 | 3.9 MB |
| VT-78 east | 134 KB | 70 KB | 30 min | 48 | 4.6 MB |
| VT-78 west | 126 KB | 49 KB | 30 min | 48 | 3.9 MB |
| Hardwick, VT-14 | 86 KB | 52 KB | 30 min | 48 | 3.2 MB |
| Port Henry | 81 KB | 54 KB | hourly | 24 | 1.6 MB |
| Rouses Point | 37 KB | 20 KB | 15 min | 48 | 1.3 MB |
| Westport 1, 2 and 3 | 57 to 67 KB | 100 to 124 KB | every look | 48 each | 13.2 MB |
| Old Forge, lakefront | 52 KB | 43 KB | 1 to 8 min | 48 | 2.2 MB |
| Old Forge, the one that turns | 69 KB | 90 KB | 1 to 8 min | 48 | 3.9 MB |
| Stillwater | 50 KB | stops at dusk | 1 to 8 min | about 20 | 1.0 MB |
| **All 13** | | | | **about 570** | **about 42 MB** |

**Lake Morey, West Pond and Lake View Landing aren't in it.** They were when this was studied, and they launch as links: their hosts turn our
servers away (§15.5). They come back only if we find an honest way in. West Pond (1.0 MB by day) and Lake View Landing (1.9 MB) would
then be the two kept hourly. None of the 13 is that heavy.

Convex's [prices](https://docs.convex.dev/production/state/limits), read the same day: 100 GB stored is included, then $0.03 a GB a month; 50 GB
a month out is included, then $0.12 a GB.

| | Every 15 min | **Half an hour, heavy ones hourly (pick)** | Half an hour, all | Hourly |
| --- | --- | --- | --- | --- |
| Pictures held | about 880 | **about 570** | the same | about 300 |
| Stored | 64 MB | **42 MB** | the same | 22 MB |
| A month of storage, past the included 100 GB | $0.002 | **$0.001** | the same | $0.001 |
| Someone who looks at every picture of an average camera | 4.9 MB | **3.2 MB** | the same | 1.7 MB |
| A thousand of those a month, past the included 50 GB | $0.59 | **$0.39** | the same | $0.20 |

- **The money doesn't decide it; somebody's phone does.** Every half hour of a 1.9 MB picture, as at Lake View Landing, would be 61 MB to go through. So
  a picture loads only where the slider stops, never the ones passed over.
- **No smaller copies.** Half the width would be about a quarter of the bytes. But our server never opens a picture (D449), and making one
  smaller means a decoder there for files from strangers' servers. Two cameras don't earn that.
- **USGS is kept the same way as the rest.** It lists its own past pictures, each with its time, at least back to the day before. Using that
  would show USGS a skater's address, or make a second way to do one thing. The takedown and the 24 hours would also be theirs and not ours.

### §15.3 — What a skater sees

- **It always opens on the newest picture.** Under its age is a line for the day, with a tick for each picture we hold and the daylight hours
  marked. A gap is a gap. Drag it, press the arrows, or use the keyboard.
- **After dark there's one button: *See it before sunset*.** It goes to the last picture before sunset at the lake (core's `sunTimes`).
  It shows by the clock, never by reading the picture, and only when we hold one.
- **Looking back never looks like now.** The age bar turns inside out and says *Earlier today, 4:00 PM* and *3 hours ago*, and a
  line says the lake may be different now. *Back to newest* is always there. The time belongs to the picture on the screen: while another loads,
  the old one keeps its own.
- **The time is when the picture changed,** as now (§2.3), since most of these cameras don't tell us when one was taken. USGS does.
- **The map's mark, the list and the lake's page** go by the newest picture alone.
- **It goes back to the newest** when somebody steps to another camera, closes the card, or a picture they're on is erased.

**With the rules there are:**

| | What happens |
| --- | --- |
| Amber at six hours, red at a day, off at three | They go by the newest picture alone, and say the camera may be off. An earlier picture from a working camera isn't amber, because nothing is wrong: it has its own look |
| A camera that stops at dusk | Its newest stays 4:36 PM and goes amber around 10:30, as now. The afternoon is still there to go back through |
| A camera that stops for good | Each earlier picture goes when it's 24 hours old. After a day only the last one is left, then the three-day rule |
| A dark night picture | It stays up, and the button is beside it. This is the answer for Westport's black pictures too: nothing has to judge them |
| A camera that's off, or only a link | Nothing to go back to |
| One just added | The day starts with the first picture whose time we know |

### §15.4 — What the plan promises today, and what each becomes

| Where | Today | Becomes |
| --- | --- | --- |
| §2.2, D738 | Keeps only the newest | Keeps the newest, and a day before it, one each half hour or hour |
| §2.2, D738 | Deleting the file is the takedown | Deleting **all of them, in one step,** is the takedown. So is hiding a camera, a "no", and a change of address. If any can't be deleted, none is served, and it's tried again |
| §5 | "We keep one picture, never an archive", because people appear in them | A day at most, then erased. Nobody can download a day or see it laid out: a page gets the times, then one picture at a time, signed in, with a limit per person. Somebody could still save pictures one by one, as they can today |
| §13 | One file a camera | At most 49, none past 24 hours but the newest |
| §14.3, the letter | "only the newest picture, never a collection" | "We'd keep the last day of pictures, so people can see what it looked like before dark, and erase each one after that" |
| §14.4 | No archive or time-lapse | Still none. A day is the most, it never plays by itself, and no one picks a date |

- **Nothing is served past 24 hours, even if the cleanup is late.** The cleanup runs hourly on both deployments, since dev keeps pictures too. A refreshed dev starts with none.
- **What a takedown can't reach grows.** A browser may keep a picture it loaded for up to 30 days (§2.2), and now it may have loaded several.
- **An owner who said yes to less keeps what they agreed to.** Anyone who agreed to the letter as written agreed to the newest picture only. Their
  camera gets a *newest only* mark until they say yes to a day. Everybody else showed us no terms against it, or terms that allow it,
  so nobody else is asked. Staff can set the mark on any camera, for instance one where people are often in view.
- **The privacy notice and the terms don't change.** The support page's *Camera owners* section says so in a line.
- **For the lawyer's batch (L21),** whose question says we delete the picture before: does holding a day change the copyright risk, does it change
  anything about people in view, and is a day short enough?

### §15.5 — Loading straight from the owner's site: no

The founder asked whether a skater's device could do the fetching for the three cameras whose servers often turn Convex away.

- **It works in a browser.** Lake Morey and trcwebcams.org both gave real Chrome, on a page at another address, the whole picture. Neither
  sends a CORS header, so the page can show it and can't read its time, its bytes or its size.
- **We couldn't say how old it is, and the site's own time is wrong.** At 7:49 PM Lake Morey's server dated its file 7:45 PM. The
  picture was from 4:36:58 PM, byte for byte the one we got at 5:34. Shown that way it would pass for new all night.
- **All three print a readable clock on the picture.** A person can read it. We can't, so D733's amber, red and three days
  would be gone, and so would the day back, the cleaner and the takedown of our copy.
- **The security header** would need each owner's host in `img-src`. It's report-only today, so nothing would break, and nothing would be protected either.
- **The owner's site would learn** the skater's IP address, their browser, and that they came from Gli. The last can be held back. The notice
  would need a line, which means the founder's approval again.
- **A device that fetches for other people is out.** It gets round a block with somebody's phone, and the picture could be faked.

**And these aren't passing failures (dev, the evening of 2027-01-01).** All three are turned away by their hosts' automatic checks for bots. Lake Morey
answers 202 with a tiny page every time, and the other two with "One moment, please...". The checks react to the shared addresses Convex calls
from, and not to our name. So asking twice doesn't help, and the app rightly doesn't: a look that's told no has no second try.

- **They launch as links,** to their owners' own pages, until we find an honest way in.
- **A server that keeps saying no is asked less.** The wait doubles each time, up to a day (§1.4). Before this it was asked at full pace
  for as long as it said no.

### §15.6 — The build

**One pull request after suggestions, about 30 files and 2,300 lines, more than half of them tests.** It touches the viewer and full screen, as
`b10/autoplay` does, and the camera's staff page, as `b10/suggest` does, so it starts from main once both are in. It doesn't wait for the map's switch, or hold it up. The words in §15.1's second pick
are a few lines and can go sooner.

| Where | What | Lines |
| --- | --- | --- |
| Core: `lakeCams/day.ts`, settings | Which pictures stay, when each goes, the last one before sunset. `fast-check` over clocks | 350 |
| Convex: a `lakeCamDay` table, `keepPicture`, `dropPicture`, the hourly cleanup, two reads | One row a picture, apart from `lakeCamStates`, so an open lake page doesn't re-run for it | 850 |
| Web: the day line, the card, full screen, the words | On the kit's `Slider`, which takes the keyboard already | 800 |
| Staff's *newest only*, and how many a camera holds | | 150 |
| Plans, the data model, guards | | 150 |

**Tests owed,** besides §13's: nothing older than 24 hours is ever served; a takedown, a "no", hiding, deleting and a new address each leave no file, also when a
run is cut off halfway; a picture is never on screen under another's time; an earlier one never reads as now; a signed-out caller gets no earlier picture; and `deleteLeftBehind`, which spares only the newest file today, spares the day's too.

### §15.7 — What the founder ruled (2027-01-01)

1. **A day, 24 hours.** Not 12, and not 48.
2. **Every picture camera.** Staff can set any one to its newest only.
3. **Neither letter has gone out,** and both are held, so nobody was promised less. No camera starts as newest only, and §14.3's
   letter has the new wording.
4. **The sentence about dragging YouTube's bar back is held.** The founder said not now. The words beside a live video stay as
   they shipped: "It starts live. From [owner], on YouTube."
5. **Nothing loads straight from an owner's site,** and nobody's phone fetches for anyone else.

### §15.8 — What the build found

- **One picture from each half hour of the clock,** or each hour for a heavy one, and not one each half hour after the last.
  It's the first we get of each, so what's kept never changes for a later one, and two can sit a little under or over a half hour
  apart. Any 24 hours touch 49 half hours, so the most is 49 and the newest.
- **It's dark there from half an hour after sunset** until half an hour before sunrise. At sunset itself it isn't, and the button's line
  would have been untrue.
- **A camera can be deleted while storage won't delete its pictures.** It used to refuse. Now nobody is served one from that moment, its
  rows stay behind to find the files by, and the cleanup keeps trying.
- **The cleanup's later passes use the first one's time.** A cursor works only for the query it came from, so a pass with a new time
  would be refused, and nothing past the first 200 would go. `convex-test` doesn't check that; the review found it.
- **Each row also keeps when we first had the picture** (`gotAt`). A picture's time is the last look before it that worked, so after failed
  looks a dark one could be dated to the afternoon, and *See it before sunset* would have opened it. It goes by `gotAt` now.
- **With no signal it gives up after 20 seconds** and says so, and gives a picture that's on its way 90. Convex keeps a request waiting for ever, with no error.
- **The day is its own query and not part of the lake's list,** so a picture that joins it re-runs nothing for anyone who hasn't that
  camera open.
- **The slider steps from picture to picture,** not through time, so the keyboard and a screen reader stop only where there's one. The
  line draws each where it falls in the day. It's a plain range input in the kit's own look: the kit's slider needs its stops evenly apart.
- **Under the slider it says where it's going** while a finger is on it or a picture is on its way. The bar under the
  picture keeps the time of what's on screen.
- **Presses close together load one picture,** where they stop, 0.3 seconds after the last.
- **In full screen the age moved** from beside the name to the same bar the card has, under the picture.
- **The page holds what somebody went back to,** so a phone turned on its side stays there. It's in no address and no event.
- **The privacy notice and the terms were read again, whole, and nothing in them became untrue.** Neither says how many pictures we
  keep, and the count of earlier pictures somebody looks at is a limit like the others, by the clock's ten minutes.
