# Phase B04 — Your contributions: find them, correct them, take them back

> **Status:** scoped 2026-11-13, not started. The server rules this phase puts buttons on (D248) are on
> the unpushed branch `b01-1b-retention`, not on main; B04-1 cuts from main after that branch merges.
> No boards exist yet; §5 lists what to draw. The ⚪ roadmap entry is `07-roadmap.md`, Phase B04.
>
> **What this doc is for** (founder, 2026-11-13): "We should treat this Phase B04 doc as our running
> list of changes we discover we need to make to the skaters' experience as we build out this whole
> admin panel." Anything a console build finds a skater needs is appended to *The running list* below,
> dated, with where it was found.
>
> **When** (founder, 2026-11-13): B01 is the focus. The Paper boards and B04's design and build passes
> wait; B04 is designed and built in tandem at a later date. Its five scoping questions (§9) stay open,
> with their recommendations — they have not been answered.

Sources read: `CLAUDE.md`, `plans/README.md`, [`B03-skater-web.md`](./B03-skater-web.md) (route grammar
§1, state §2, analytics §4.1), `skating-mockups/skater-web/README.md` (Reviews 2–4 and the calls after),
[`B01-admin-console.md`](./B01-admin-console.md) §7 as it stands on `b01-1b-retention` (the founder's calls
of 2026-11-13), and on that branch, read with git only: D248 in `01-decisions.md`,
`convex/hazardWithdrawal.ts`, `corpusRequests.ts`, `contentFlags.ts`, `accessAlerts.ts`, `erasure.ts`,
`lib/eraseClock.ts`, `lib/authorDeletion.ts`, `schema.ts`, `@skating/core`'s `withdrawal.ts` and
`accessAlert.ts`. On main: every skater component on web (`apps/web/src/components/skater/**`, the old
`components/RequestLake.tsx` it still mounts) and phone (`apps/mobile/src/**`, `app/(tabs)/you.tsx`),
`hazards.ts`, `hazardConfirmations.ts`, `lib/hazardMerge.ts`, core's `hazardLifecycle.ts`,
`hazardDecay.ts`, `hazardCluster.ts`, `hazardDraft.ts`, and `apps/web/src/lib/analytics.ts`.

---

## §0 — The brief, and what the interrogation found

### §0.1 — The founder's words (2026-11-13)

D248 gave the server rules for what a person can take back. Almost none of them has a button. The
founder asked for this scope so the work is not forgotten, and these are the calls it is built on:

- **Finding your own hazards.** "Is there a place on a user's profile where they can view all of their
  authored hazards so they can issue a retraction? Or would they have to remember where they reported it
  and go to that body first? The second seems a bit hostile."
- **What can be withdrawn** (D248 ruling 7): "any hazard that has confirmations from other users
  shouldn't be able to be deleted, only hazards that are either disputed or have no interactions at all."
  A pin joined to other people's records (merged, in a cross-season pattern, a permanent feature) stays up
  too (ruling 9).
- **Moving and retyping.** "can users *move* hazards? I'd imagine a user is more likely to drop a hazard
  in a less-than-accurate position vs get the hazards boolean presence wrong. Therefore a likely deletion
  reason might be to change type or move its pin to a more accurate spot. If we make those modifications
  relatively easy, maybe deletion intents will reduce?"
- **Requests and reports to moderators** — an access issue, a request to include a body, a report that a
  body is not publicly accessible — can be retracted "at any time (up until the action is
  determined/taken)."
- **An alert's author saying it is no longer an issue wins at once**, even over a moderator's pin (built on
  the branch, with the author's "It's open" on both clients).
- **Content a person deletes is erased 30 days later** unless a moderator's verdict or an open flag holds
  it; the delete confirmations and the privacy policy owe people that statement.
- **Seen, not confirmed:** moving or retyping a hazard uses the same gate as withdrawing it — free until
  another skater has said it is there; after that others have vouched for that spot, so the author adds a
  new pin instead. Recorded as §9 Q1 with a recommendation.

### §0.2 — What the code says that the brief did not

1. **None of the take-back rules is on main.** `hazardWithdrawal.ts`, the three `retract` mutations, the
   erasure and the alert author's "It's open" all live on `b01-1b-retention`. B04 cannot start until it
   merges; its roadmap Owed row "Retraction screens" is this phase, and should point here when it lands.
2. **The withdrawal gate admits disputed pins, so "the same gate" for a move is not enough on its own.** A
   pin another skater called healed or never there is still withdrawable. Move it, and those votes would
   count against the *new* spot — a "gone" vote cast about the wrong place could archive a real hazard at
   the right one. That is the unsafe direction (D3); §3.1 says how the move sets them aside.
3. **An author cannot edit a hazard at all today** — no description, photo, type or place change; there is
   no `hazards.update`. Reports and comments have edits; hazards have only the moderators' `unmerge` and
   promotion.
4. **Refusals are learned by throwing.** Every take-back gate is decided inside its mutation and reaches
   the client only as an error string. A skater would see a button, press it, and be told no. The list the
   founder asked for needs the answer before the tap (§3.2).
5. **`myAccessFlags` hides a picked-up report from the person who filed it.** It returns lake ids for
   `open` flags only; once a moderator moves the flag to `reviewing`, the lake un-fades on the filer's map,
   the About tab offers the report button again, and `contentFlags.flag` dedupes on `open` only — so the
   same person can file a second flag. Retraction is allowed while `reviewing`, so the filer needs to see
   it. The read is also an unbounded `.collect()` over `by_flagger`.
6. **The withdrawal's vote probe was larger than it needed to be** — fixed on the branch. `hazardConfirmations`
   keeps one row per person per hazard (a re-vote patches it), so the `unknown` refusal ("too many
   confirmations to check") could never be reached. It is gone; the read is exact (the first row of a
   verdict that is someone else's).
7. **`corpusRequests.listMine` exists with no caller.** Its comment says it lists `admit` requests; it
   returns every kind, landmark proposals included, newest 50. It is most of the requests half of the list
   read already. A request made by clicking unlisted water (`admit`) has no lake page to show a "you
   asked" line on, so today nothing ever shows it to the asker again.
8. **Comment delete has no confirmation on either client, and a Post has no delete button.**
   `comments.remove` runs on one tap (web `panels/CommentThread.tsx`, phone `CommentThread.tsx`);
   `posts.remove` has no client. The report delete confirmation says "A moderator can still read it" on
   web and nothing about time on the phone.
9. **The phone shows no Retract on any alert** — not even to moderators; the web shows it to moderators
   only (`lake/AccessTab.tsx`, `onRetract={moderator ? … : null}`).
10. **A phone build in the field is a client this phase can break.** Changing the shape of
    `myAccessFlags` would crash installed builds that expect `string[]`; the new reads are new names (§3.4).

---

## The running list

Changes a skater's experience needs, found while building the admin console. Append; never reorder.
Each entry: the date, where it was found, what is wrong or missing, and where the plan covers it (or
"not yet planned"). When a B04 build pass takes one, it says so in place rather than deleting it.

- **2026-11-13 · found by** the B04 scoping read of `contentFlags.ts` (§0.2 item 5) — a "no public
  access" report can be filed twice: once a moderator picks it up (`reviewing`), `myAccessFlags` stops
  returning it, the lake un-fades for the person who filed it, the About tab offers the report button
  again, and `contentFlags.flag` dedupes on `open` only. *Planned:* §3.4.
- **2026-11-13 · found by** the B04 scoping read of both comment threads (§0.2 item 8) — deleting a
  comment has no confirmation on web (`panels/CommentThread.tsx`) or the phone (`CommentThread.tsx`);
  one tap, and since D248 it is final. *Planned:* §2.3 (the delete confirmations), §8.2.
- **2026-11-13 · found by** the B04 scoping read (§0.2 item 8) — a Post has no delete button on either
  client; `posts.remove` has no caller (deleting its last Report empties it). *Planned:* left out of
  scope unless the founder wants it (§2.3).
- **2026-11-13 · found by** the B04 scoping read of `AccessSection.tsx` (§0.2 item 9) — the phone shows
  no Retract on any access alert, to anyone; the web shows it to moderators only. *Planned:* the
  author's Retract, §2.2 and §6; moderators' stays the console's.
- **2026-11-13 · found by** the B04 scoping read of `actions/RequestLakePane.tsx` and
  `corpusRequests.listMine` (§0.2 item 7) — a lake requested by clicking unlisted water (`admit`) is
  never shown to the person who asked again: it has no lake page for a "you asked" line, and
  `listMine` has no caller. *Planned:* the Requests group of §3.3.
- **2026-11-13 · found by** the `b01-1b-retention` build (D248) — the phone's "It's open" for an
  alert's author on their own pinned alert is built (`AccessSection`, on core's
  `accessAlertVoteControls`) but has not been on a device: there is no React Native render harness.
  *Planned:* the EAS preview pass that closes §8.4.
- **2026-11-14 · found by** the B01 Bodies console build (#112: the kit's map marks) — the basemap's
  labels can sit under the console's DOM marks, and the kit's mark halos read `--map-ground`, which the
  skater map never sets, so a skater surface that adopts those marks draws them without their halo.
  *Not yet planned.*
- **2026-11-14 · found by** the B01 Bodies preview (#112) — no read stored a body's town for skater
  search: the console's Bodies preview now serves towns, but the skater side still cannot name the town
  a lake is in when searching. *Built 2026-12-30 (D573, B03 §8.24).*
- **2026-11-14 · found by** the B01 Bodies console build (#112: imagery frame labels) — core's
  `frameDateLabel` documents "22 Dec 2025" but writes "Dec 22, 2025"; whichever the skater side shows,
  the doc and the output should agree. *Not yet planned.*
- **2026-11-14 · checked by** the B01-1c follow-up — the delete confirmations' 30-day statement is
  already owed above (§0.1, and board 14 of §5); nothing new to add.
- **2026-11-15 · found by** the B01 build — a reported ridge crossing reads "Still crossable", in green,
  in the skater apps: worded as the app's claim, not the reporter's. The founder proposes "Reported
  crossable", so the claim stays the reporter's (D3); the color and the final wording are still open
  with him. *Reworded 2026-12-30 to what the person did, "I got across here" (B03 §8.18). The color isn't.*
- **2026-11-15 · found by** the B01 Bodies writes (B01-3d) — moderator aliases will be searchable by
  skaters (the server side is being built separately); how a result shows that it matched an alias
  rather than the lake's name is a skater-UI question. *Not yet planned.*
- **2026-11-15 · found by** the B01 Bodies writes (B01-3d) — a moderator's imagery pass override (a
  satellite pass shown or hidden) must be honored by the web and phone timelines; neither passes it
  yet. Its own PR, soon. *Not yet planned.*
- **2026-11-17 · found by** the B01 viewer's menu (B01-2c, Greptile on #148) — a session that ends
  without anyone pressing Sign out (it expires, or the person signs out on another device) unbinds
  every tab's report sheet (`bindSheetOwner(null)`): a new report survives in storage for the same
  person, but an unsent edit of a published report — never stored, by design — and an edit's failed
  send are dropped from memory without a word. Sign out itself now asks the other tabs first; this
  path has no moment to ask. *Not yet planned* — it belongs with the report sheet's cross-tab store.
- **2026-11-17 · found by** the same build — two sign-outs skip the draft guard entirely: the old
  admin pages' header (`components/AppShell.tsx`) and the re-acknowledgment page (`routes/reack.tsx`)
  call `useSignOut` straight, so a written report (this tab's, or the stored one) is discarded without
  asking. *Not yet planned.* (2026-11-24: the re-acknowledgment page is gone with B03 §9; the way
  in's *Sign out* buttons, which replaced it, call `useSignOut` the same way.)
- **2026-11-17 · found by** the B01 "Shape unknown" pin (B01-3t) — the skater map drops a hazard whose
  footprint can't be grown: `hazardsToFeatureCollection` (core's `hazardLayer.ts`, both apps) skips a
  row `safeFootprint` returns nothing for, so a skater sees no mark where the console now draws a pin
  at its reported point. Every stored shape passes `isValidHazardShape` at its writer today, so only a
  row from before that gate could reach it; the console's rule (`tabs/hazards/hazardDrawing.ts`
  `drawingOf`) could move to core for both. The founder's call (2026-11-17) was the console's; the
  skater map's is his to make. *Not yet planned.*
- **2026-11-22 · found by** the B01 photo moderation (B01-5e) — a report has no photo cap of its own:
  the report sheet takes as many photos as the person adds, bounded only by Convex's array limit (the
  console's strip reads at most twelve others and says so). Whether the sheet should cap a report's
  photos, and what it says at the cap, is a skater-app question. *Not yet planned.*
- **2026-11-23 · found by** the B01 photo moderation (B01-5e) — the phone keeps showing a photo it
  already loaded after a moderator takes it down: the takedown moves the bytes off their link (the web
  and a fresh load see nothing), but the phone's image cache still holds its copy. Whether the phone
  should drop a cached photo the server no longer serves, and when, is a skater-app question. *Not
  yet planned.*
- **2026-12-16 · found by** the B06 housekeeping scoping (the web's support form after #252) — the
  phone's support screen (`apps/mobile/app/support.tsx`) is behind the web's: its message box has no
  5,000-character limit, so a long message is refused only by the server; a refusal shows one generic
  inline line ("Couldn't send that") rather than the server's coded words in a toast (D268); and it
  sends no Sentry event id, so a bug report can't be tied to the error that prompted it. *Not yet
  planned.*
- **2026-12-16 · found by** the same scoping — the phone has no Feedback door: the web's skater shell
  files feedback into the Support lane, and the phone offers only the support screen. Whether the
  phone gets its own, and where it sits, is a skater-app question. *Not yet planned.*
- **2026-12-16 · found by** B08-3b — sharing a post to the skating groups isn't in the mobile app
  yet: the web's report sheet, own-report view and Settings have it (B08 §17), the phone has none of
  the three. *Not yet planned.*
- **2026-12-16 · found by** the founder, reviewing B08-3b's boards — a report can't be opened any
  wider than the side panel. The panel keeps the lake's map in view, which matters, so a wider view
  is the founder's "live with it and see how it feels" for now; it's for Review 4 (the redesign) to
  weigh. *Not yet planned.*
- **2026-12-19 · asked for by** the founder, while B07-7 added Google and Apple (D475) — *Sign in
  with Strava*. Research is owed before any build. Known so far: Strava's OAuth returns no email
  (it left the athlete model), so with an email required a Strava sign-up needs an extra step to
  ask for one, and Clerk would need Strava as a custom OAuth provider. Garmin was considered the
  same day and dropped (the founder's call): its developer program returns only a user id and is a
  business-approved data-access program. *Not yet planned.*
- **2026-12-19 · found by** B07-9 (D477) — connecting Google or Apple from Settings is on the web
  only: the phone app's Settings neither lists the links nor connects or disconnects one, and its
  sign-in has no provider buttons yet. The web's block (`settings/SignInWithSection.tsx`, its words
  in `settings/signInLinks.ts`) is the shape to follow; a native trip needs `@clerk/expo`'s own
  redirect handling. *Not yet planned.*
- **2026-12-19 · asked about by** the founder, during B07-7 — for an Apple hidden address
  (`…@privaterelay.appleid.com`), an optional nudge, never required, to add a reachable email where
  it matters (support matching, group replies). Apple's App Store guideline 5.1.1(x) allows only an
  optional ask, with no feature conditional on it. *Not built.*
- **2026-12-19 · found by** B07-7's review — the phone app's sign-in, sign-up and *Change email*
  screens now say the web's neutral code lines (D475), but their refusals are still Clerk's own
  `e.message` (which can quote the address), and the sign-in screen still says *This account can’t
  sign in with an emailed code. Try Google instead.*, an account-specific line, when no emailed-code
  factor comes back (`apps/mobile/app/(auth)/sign-in.tsx`). Both the sign-in and the sign-up
  screen show Clerk's raw refusal text (`e.message`) for every refusal, the code's included. And
  the phone's code step shows core's *Nothing after a minute? … create an account* / *… sign in*
  line (`NOTHING_CAME`) with nothing to act on it: no link to the other screen, no way back to
  fix the address, and no resend. The web's closed vocabulary (`auth/authFlow.ts`) and its code
  step are the shape to follow. *Not yet planned.*
- **2026-12-19 · found by** filling in Google's verification form for the Photos scope (B07) — the
  founder wants every route to a photo's location on both apps ("I like all of these, let's make
  sure we build them if we haven't already"). Built today: a photo's own EXIF GPS places it when
  the spot is on the lake's water, on the web (`apps/web/src/components/photoPipeline.ts`, core's
  `postSheet.ts` `onReport`) and the phone (`apps/mobile/src/components/photoPipeline.ts`, core's
  `photoAssignment.ts` `placeOnLake`, called from `apps/mobile/src/lib/sheetPhotos.ts`); placing
  by hand exists on both (*Place* on the phone, *Place it on the lake* on the web). Missing:
  - **Placing by capture time along a recorded track is the phone's alone.** The web never calls
    `placeOnLake`, so a photo with no GPS of its own isn't placed there even when the report has a
    track (a GPX import included).
  - **A Google Photos pick can never carry a location** (Google strips it from a picked photo and
    offers no field or scope for it; checked against Google's Picker docs 2026-12-19), but it does
    carry a capture time, which the web keeps on the draft (core's `googlePhotosPicker.ts` →
    `takenAtMs`). Placing a pick along the report's track by that time is wanted. D207 says a
    picked photo "is never placed on the lake by the app", so building it revises that line of
    D207; the privacy notice's "without their location" stays true (the place would come from the
    person's own track, not from Google) but wants a sentence saying so.
  - **Whether Android's system picker returns a photo's location** is still unverified on a device
    (`apps/mobile/app.config.ts` says so, beside `ACCESS_MEDIA_LOCATION`).
  - **`photos.takenAt` is in the schema and never sent** for report photos (the data export and
    the console's photo view read it, the erasures clear it); the build says whether it needs it.

  *Not yet planned* — the founder asked for it to be built, not only recorded; it follows the B07
  cutover. (2026-12-20: A10-10, D478, builds the first two on both apps, placing by a capture time
  along the report's track, Google Photos picks included; the privacy notice's sentence waits with
  the founder. Android's picker and `photos.takenAt` are as above.)
- **2026-12-20 · found by** the A10-10 build (D478) — the phone can't move a photo the track
  placed. Tapping *Placed* only takes it off the map; moving it means taking it off, then *Place*
  and a tap on the lake map (`apps/mobile/src/components/sheet/PhotosSection.tsx`). The web's
  *Place it on the lake* moves a placed photo in one step. *Not yet planned.*
- **2026-12-20 · found by** the same build — what the phone's *Place* does after a take-off
  depends on where the photo's place came from, and the chip reads the same either way. Taking off
  a photo the track placed drops the track's coordinate, so *Place* opens the lake map for a tap.
  Taking off a photo whose own location is on the water keeps that location, so *Place* puts it
  straight back there with no map, and the phone can never move such a photo
  (`apps/mobile/src/lib/photoPlacement.ts`, core's `takenOffTheMap`). Which is right is a
  skater-app question. *Answered 2027-01-01 (D746): nobody picks a spot for a photo
  that carries its own location, on either app.*
- **2026-12-20 · found by** the same build — after a report is posted, no surface on the web or
  the phone can move a photo's position or take it off the map: an edit keeps or removes whole
  photos. *Not yet planned.*
- **2026-12-20 · found by** the same build — the phone's capture-time reader
  (`apps/mobile/src/lib/photo.ts`, EXIF with its offset tags, then the library's `creationTime`)
  has not run on a device. Android's picker gave no offset tag in A10-8's pass, so its photos go by
  the lake's zone; whether the iPhone's or Android's picker passes `OffsetTimeOriginal` through,
  and whether `creationTime` is the capture instant, are unverified. *Planned:* the next EAS
  preview pass.
- **2026-12-20 · found by** the same build — a photo carrying its own GPS location on the water
  near a put-in the report hides is placed and sent as before: the hidden put-in's rule (D478)
  holds back only places the track gave. An older gap than A10-10's. Whether a photo's own location
  inside the trimmed stretch should be held too is a skater-app question. *Answered 2027-01-01
  (D746): yes, it has no spot for other people.*
- **2026-12-20 · found by** the A10-10 review (Greptile on #298, the web's lake-change round trip)
  — the phone never unplaces a Report's photos when its lake changes (the *set* pick in
  `apps/mobile/src/components/sheet/ReportSheet.tsx`): a photo placed by its own location or by
  hand on one lake stays placed on the next, though a pin is only vouched for by the lake it was
  made on (D42); the web unplaces them (`setReportBody`). *One with its own location is judged again
  since 2027-01-01 (D746); one placed by hand still stays.* A photo the track placed is judged again
  on the new lake, and unplaced when its point isn't on that water. Older than A10-10. *Not yet
  planned.*
- **2026-12-20 · found by** the same build — the phone's tracks (recordings and `imported_tracks`)
  and its drafts survive sign-out: the next account on the phone keeps the last person's points and
  drafts until a prune. Whether phone drafts are scoped per person is a decision owed by the
  founder, still open; this joins it. *Not yet planned.*
- **2026-12-21 · found by** the *Sign out everywhere else* build (D486) — the web's Settings ›
  Account says how many other places are signed in and signs them all out at once, but lists none of
  them. A per-device list (the browser and system, the rough place, when it was last active, and a
  sign-out for that one) is the next step; Clerk's `getSessions()` already carries each session's
  `latestActivity` and `lastActiveAt`, and its own *Active devices* list is the shape. What it shows
  of a place, and whether an IP address appears at all, is a privacy call. *Not yet planned.*
- **2026-12-21 · found by** the same build — the phone app's Settings has no *Sign out everywhere
  else*: the web's block (`settings/OtherSessionsSection.tsx`, bound to Clerk in
  `settings/useOtherSessions.ts`) is the shape to follow, and where it sits waits on the founder's
  layout for the phone's Settings. Until then the new-device email names Settings → Account *on the
  web*, so a phone-only skater has to sign in on the web to use it. *Not yet planned.*
- **2026-12-21 · asked for by** the founder, at B07's close — videos in reports, from Google
  Photos and from an upload, wanted soon: "people love to take videos of the best days on the
  ice". A report takes photos only today; the roadmap's A10 entry defers video to a second pass
  (R2 above a size threshold). *Not yet planned.*
- **2026-12-21 · asked for by** the founder, at B07's close — the wait after
  a pick, while the picked photos come into the sheet, wants to be calmer. *Not yet planned.*
- **2026-12-21 · asked for by** the founder, at B07's close — a control in Settings for a skater
  to change their username. *Not yet planned.*
- **2026-12-21 · found by** the *Confirm it's you* build (D490) — the phone app makes none of the
  calls Clerk guards with reverification today (no passkeys, phone number, connected accounts or
  sessions in its Settings), so it has no stock card to replace. The day it gains one, it needs its
  own *Confirm it's you* screen: `@clerk/expo`'s `useReverification` with `onNeedsReverification`,
  driving the session's verification calls as the web's `auth/confirmWays.ts` does, and the web's
  guard (`packages/guards`' `reverificationDialog.test.ts`) widened to `apps/mobile`. *Not yet
  planned.*
- **2026-12-22 · found by** the signed-out-elsewhere build (D500) — the phone app, signed out by *Sign
  out everywhere else*, goes on until its token runs out and then lands on sign-in with nothing said.
  The website's tabs watch `sessionNudges.mine`, ask Clerk at once and say why (`SessionWatch`,
  `lib/askClerk`, `lib/signedOutHere`); the phone needs the same three. *Not yet planned.*
- **2026-12-28 · asked for by** the founder, on what #344 left alone (D511) — a GPS track that crosses two
  lakes goes on one report, compared by the lake most of it was on: "I think this would almost never happen.
  However, in the event it does, maybe it should start separate reports on each lake, with the tracks trimmed
  to only within the bounds of each polygon?" The server already keeps every lake a track touched
  (`gpsActivities.waterBodyIds`); the trimming, and one activity backing two reports, are new. *Not yet
  planned.*
- **2026-12-28 · found by** the build of D513 — a person who deletes a report can't post its watch activity
  again. The activity stays tied to the deleted report until the report is erased, so it isn't offered, and
  filing from it is refused. By then it's past the week it could be posted in, and it's erased with the report.
  It was so before D513, and editing the report covers most of what someone would delete it for. *Not yet
  planned.*
- **2026-12-29 · found by** the review of #351 (closing a card steps back to the lake page it was opened
  from) — two ways a card on the web still loses that page, so closing it opens the lake afresh on the
  Reports tab, whichever tab was open. Opening and closing the *New report* sheet over the card: the
  sheet's close (`leaveTo` in `sheet/ReportSheetHost.tsx`) replaces the entry with one that has no
  state, and the way back rides in it. And a link from one card to another (a report on a hazard's, a
  report's or a bounty's card), which passes no door. The fix is to carry the door through both, a step
  further for each page added, as `pinLinkState` in `panels/panelNavigation.ts` does for a second pin.
  *Not yet planned.*
- **2026-12-29 · found by** #351's CI — not a skater page, but kept here at the founder's word (the
  feature is B06's): `emailText` in `packages/core` can drop words that follow badly broken `<svg>` and
  `<script>` markup, so support would read an email without them.
  `<li =="><svg width="16"><mtext>  </svg><svg><script/></mtext>aa</svg>` comes out empty where a browser
  shows "aa". Rare in real mail, but the randomized test that found it (`emailText.parse5.test.ts`, seed
  `-1929787858`) can fail any pull request's CI until it's fixed; a re-run gets past it. Wider than it
  looked: an `<svg>` left open in a link, a cell or a `<div>` lost the rest of the email. *Built 2027-01-01
  (`openTags.ts`).*
- **2026-12-29 · owed from** #351 — nobody has clicked its pin fix through in the signed-in app; tests
  cover it, through the real router. On a lake's *Weather* tab, press a pin, press another over its card,
  then Esc: it should land back on *Weather*, and Back from there should leave the lake. The same from a
  bay, and on a phone. *Planned:* the founder's next pass on dev.
- **2026-12-29 · found by** the build of B03 §8.12 — **a hazard keeps the day it was posted with** (D515).
  Drawn before the report's end time is picked, which on a laptop starts empty, it is dated now; and changing
  the report's day later doesn't move its hazards. *Built 2026-12-29 (D519).*
- **2026-12-29 · found by** the same build — **the spot where someone went through** says the day it happened
  but fades from the day it was posted, on both apps, and so does any hazard the phone sends from its offline
  queue. *Built 2026-12-29 (D519).*
- **2026-12-29 · found by** the same build — **the phone's report sheet** still drops a thickness typed as a
  fraction (`thinIceSheet.ts`), changes only the end when the day changes (`EndTimeSection.tsx`), dates a
  hazard by when it was drawn, not by the report, and shows no parking lot conditions on a report. Its hazard page has no way to
  take one back. *The first two built 2026-12-29 (D520 and B03 §8.13); a hazard told by a report's own answers is
  dated by it too (D519). The rest isn't planned.*
- **2026-12-29 · found by** the same build — **a parking lot picked with no condition ticked** isn't stored, so
  neither the report nor *Edit* can say which lot it was. Storing it needs a field on the report. *Built
  2026-12-29 (D521).*
- **2026-12-29 · found by** the same build — **text a thickness box couldn't read** is on the screen and not in
  the draft, so going to another lake's tab loses it and *Post* can't know. A count of pokes that isn't a plain
  number is still dropped without a word. *The text is kept, on the web, since 2026-12-30 (D525); the pokes aren't
  planned.*
- **2026-12-29 · found by** the same build — **an author's own *Fully healed*** doesn't count toward removing
  their hazard, but it does refresh it, so the pin they called healed reads as newly seen. *Built 2026-12-29, for
  everyone's (D518).*
- **2026-12-29 · found by** the same build — **a hazard unticked in a reopened draft** can come back ticked when
  the end time changes, on both apps: the list is asked for again, and the draft's saved choices are applied to
  it a second time. *Done 2027-01-01, on both (B03 §8.44).*
- **2026-12-29 · owed from** the build of B03 §8.13 — nobody has seen the phone's changed screens on a device: the
  thickness boxes, and the day and time picker on Android. *Planned:* the founder's next phone pass.
- **2026-12-29 · asked for by** the founder, on what B03 §8.13 left (D522) — **Remove track**. The lake a GPS track
  is on is locked, so on a post with one report a wrong GPX file leaves starting again, or adding a second report
  and taking the first off. It should let go of the track, unlock the lake and keep the answers. *Built 2026-12-30,
  on the web (D523).*
- **2026-12-29 · found by** the build of B03 §8.13 — **the phone's lake picker** still tells two lakes of one name
  apart by state alone, and its report sheet lets a report move off its track's lake. *Not yet planned.*
- **2026-12-29 · found by** the same build — **the phone's *Mark one here*** makes a hazard of its own, not tied to
  the report it was opened from, so it is dated by the tap and doesn't follow the report's day. *Not yet planned.*
- **2026-12-29 · settled by** the founder — a phone's number keypad has no hyphen or slash, so *3-4* and *3 1/2*
  can't be typed on one, on the web or in the app. The keypad stays: *A range* is a tap away, and most people
  enter a plain number (D520).
- **2026-12-29 · found by** the same build — **the report sheet's other refusals** still show as a line in the
  sheet, where every refusal should be a toast (D268). *Not yet planned.*
- **2026-12-29 · found by** the same build — **a hazard drawn while editing a report** goes up as it's drawn, and
  leaving without saving doesn't say that it stays. It isn't tied to the report until it's saved. *Built
  2026-12-30: it's the report's from the moment it's drawn, and the sheet says so (D530).*
- **2026-12-29 · found by** the same build — **a moderator's history of a report** shows a thickness without the
  place it was taken. *Not yet planned.*
- **2026-12-29 · found by** the same build — **where they parked** is on the report's page and in *Edit*, and not
  in the group email or on a feed card. *Not yet planned.*
- **2026-12-29 · accepted with** the same build — what it left as it was: hazards of reports posted before it don't
  follow an edited day; one a "gone" answer had refreshed keeps that time until it's seen again; a crossing that
  waited offline past three days arrives expired; and a draft saved before it, with a track, can still change its
  lake (D518, D519, D522).
- **2026-12-30 · found by** the build of B03 §8.14 — **the console's maps** still take two quick presses of a zoom
  button as about one and a third steps; every skater map takes them as two. *Not yet planned*: the founder put it here.
- **2026-12-30 · found by** the same build — **the compass ring** opens and shuts an arc on each press, so a double
  press leaves it as it was. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the count of pokes** drops what isn't a plain number without a word,
  where a thickness box says so and keeps it. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's thickness boxes** keep what they can't read while the
  sheet is open, and lose it with the draft; the web keeps it (D525). *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's report sheet** has no *Remove track*, and its map marks
  haven't been tried with a double tap. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the ruler under *When*** has nothing to its left just after midnight,
  when most of a late skate is on the day before; *Another time* reaches it. *Not yet planned.*
- **2026-12-30 · accepted with** the same build — a draft kept before it, with a GPX track, has no *Remove track*: it
  has no note of what the file filled in. *Didn't check* lets go of text a box couldn't read.
- **2026-12-30 · owed from** the same build — **for the January pictures to Garmin** (the founder's ruling,
  2026-12-29: such changes are fine, and talked over). Its attribution, its device credit and the
  lock line ("Your GPS track is on this lake, so it can’t be changed.") are as they were. What a report from a
  Garmin watch can now show or do that it didn't:
  - There's no *Remove track* on it, by design.
  - Picking another day, with no time, makes the skate from the watch a report of its own, where the day used to
    count as an answer.
  - Taking it off a post of several: "Its GPS track leaves this post too."
  - After a remove that ran out: "Nothing’s changed. Press twice to confirm."
  - Under *Thickness*: "A range picked here goes out as an estimate. If you measured it, use “+ A measurement”
    instead.", "The 4″ you typed isn’t on your report now. It’s still here if you go back.", and "The smaller number
    goes first, so this range isn’t on your report yet."
  - Beside *Post*: "One of your thicknesses needs another look. Fix it or clear it, then try again."
  - On a folded *Thickness*: "One to fix". On *When*, if the skate is more than a week old: "Needed".
  - Under *Who is it for?*, with thin ice, such as "The thinnest you found was under 2″, so we’ve set this to
    Experienced only. You can make it Don’t go.", under a chip drawn weaker than one they press.
  - On the posted report, to its author: "Other skaters aren’t shown where you got on or parked. You kept it off this
    report."
- **2026-12-30 · found by** the build of B03 §8.15 — **the phone's hazard form** doesn't ask when it was seen, still
  shows its *is that the one?* above the form in the old words, and says nothing once it's posted (D531). *Not yet
  planned.*
- **2026-12-30 · found by** the same build — **the phone's reports** don't name the hazards filed with them (*done
  2027-01-01, B03 §8.44*), and *Edit* there can't add one or take one back (D530). *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's answers about other skaters' hazards** are dated by the
  report when it posts, and don't move if its day is corrected; *Confirm that one* there is still sent at once and
  dated by the tap (D530). *Not yet planned.*
- **2026-12-30 · found by** a phone walk of #354 — **"2 people reported earlier today"** in the report sheet, at a lake
  with no report from that day. Core's `peerSuggestions` looks back 24 hours from now, `peerLine` calls all of it
  *earlier today*, and neither looks at the day the report is about. Both apps. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's map** draws each hazard kept apart by D527, and two within
  a few meters sit on top of each other: the web's side-by-side marks aren't there. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the lake's list of hazards** says nothing of where each one is, so two
  of a kind read alike. The report's list names the nearest landmark or part of the lake; doing it for a whole lake
  needs that lake's landmarks in the read. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a hazard drawn in a report that is never posted** stays on the map,
  dated by the drawing. The sheet says so when it's thrown away (D519) and lists each with a take-back, and closing
  the tab says nothing. *Not yet planned.*
- **2026-12-30 · owed from** the build of B03 §8.16 — nobody has used the new map tools in a signed-in app or on a
  phone; tests cover them, over a real map with a mouse's and a finger's presses. *Planned:* the founder's next pass.
- **2026-12-30 · found by** the same build — **the phone app** has none of the new editing: its shapes are placed and
  taken back a point at a time, its maps name no bays and draw no ridge under a crossing. It does take the new lake
  parts and shore bands, which are core's. *Not yet planned.*
- **2026-12-30 · found by** the same build — **sightings of a part of a lake stored before it** keep the old
  wedge on the map, beside new ones cut from the lake's shape. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a crossing isn't tied to its ridge**. It stands on it on the map, and
  taking the ridge down leaves it. Tying them needs a field on the hazard. *Built 2026-12-30 on the web (D546).*
- **2026-12-30 · found by** the same build — **a posted hazard can't be redrawn**. The editor changes a drawing until
  it's posted; after that its author can only take it back and mark it again. §3.1's *Move* could open the same
  editor. *Built 2026-12-30 on the web (D543, B03 §8.18): moving and reshaping, not changing the kind.*
- **2026-12-30 · found by** the build of B03 §8.17 — **the phone's report sheet** can't say a thickness
  was *told by someone else*, though it shows one that was; *Edit* there leaves what was found at the launch as it
  is, moving only its day; and a lake changed there doesn't say what goes with it (D538–D540).
  *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's accident part** doesn't ask what they had with them, and its
  report doesn't link the spot. Gear given on the web is shown (D542). *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's evening end times** are still the last hours of light, and
  its lake search has no *Use the lake I'm at*. Finding a lake by its town works there, since the search does it.
  *Not yet planned.*
- **2026-12-30 · found by** the same build — **the nearest lake isn't picked for a new report**, only looked up
  when they press for it, and offered. *Not yet planned*: picking it would be a guess to check.
- **2026-12-30 · found by** the same build — **the notes about a track or photos that moved** are forgotten by a reload,
  though the reports themselves are kept (D541). *Not yet planned.*
- **2026-12-30 · owed from** the same build — **for the January pictures to Garmin** (the founder's ruling, 2026-12-29).
  A skate from the watch that doesn't fit the report being written has always started its own, with a toast. It now
  also leaves a note on the sheet:
  - One of "That track is on Lake Morey, so it has its own report.", "That track is from Friday, January 15, so it has
    its own report.", "We couldn’t place that track on a lake, so it has its own report." and "That track has its own
    report, for Lake Morey."
  - Then "On report 1, it would move that report to Lake Morey and set its times. Your answers there stay.", with what
    was about the old lake named after it, or "On report 1, its times would replace the ones you gave. Your other
    answers there stay."
  - Buttons: "Put it on report 1", "Go to report 2" and one to dismiss it.
  - A posted report from the watch can also show "Got on at State launch", and a thickness "told by someone else".
- **2026-12-30 · found by** the build of B03 §8.18 — **the phone app** can't move or redraw a posted hazard, and a
  crossing posted from it isn't tied to its ridge, so it stays up when the ridge comes down. *Not yet planned.*
- **2026-12-30 · found by** the build of B03 §8.19 — **the phone's report sheet** doesn't ask *Is that the one you mean?*
  of an *Open water* or *Thin ice* answer that lies on somebody's hazard, so each goes up as a hazard of its own (D548).
  *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's map** has no number mark: hazards in one place still lie on
  top of each other (D549). *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's hazard page** doesn't say when a hazard was last seen, or that
  it was the same skater, and its *Edit* draws a put-in in mid-lake for a report that gave none, as the web's did.
  *Not yet planned.*
- **2026-12-30 · found by** the same build — **an answer in *Did you see any of these?* about a hazard its author then
  moves**, before the report is posted, still counts for it where it stands now. A *yes* to *Is that the one you mean?*
  doesn't (D548). It takes a hazard under a day old that nobody has answered on. *Not yet planned.*
- **2026-12-30 · found by** the same build — **hazards near each other that nobody has said are one** count apart (D548),
  so two skaters' unanswered marks of one lead stay two soft alerts. Offering the pair to a moderator, or asking the
  second skater again on the hazard's page, would join them. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a report that puts hazards on nine or more parts of a large lake** takes
  close to the one second the server gives it, before this and since (the table in B03 §8.19). Past that it is refused
  whole. Filing those hazards in a second step, after the report is up, would take it well clear. It takes
  fewer sides on the biggest lakes since B03 §8.34, which files the ones that were lost: all nine of Winnipesaukee take
  about twice the work they did. *Not yet planned.*
- **2026-12-30 · found by** the build of B03 §8.20 — **the phone's "now"** is still the minute its sheet was opened
  (D556), and its end time can't be told apart from it. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's thickness readings** still go on one press of *Remove*, and
  don't say that what was typed is waiting behind *No number*. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a part of a lake, where only its word was stored**: the report's page,
  its card, a share, an email and a hazard's own words don't have the lake's shape, so they say "northwest part", and
  "north end" for the long north side of a lake that runs east. The sheet says "north side". *Not yet planned.*
- **2026-12-30 · found by** the same build — **a part of a bay** shades nothing on the report's map. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the region map's mark for a bent line** can stand off the line. The
  hazard form's was put right. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a report started from a bay's page** opens its maps there, and its
  heading still names only the lake. The hazard form's map leaves out the put-ins that page shows. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the scale bar's words** can land on a hazard's mark, and going from a line
  to a spot can leave the spot off the edge of the map. *Not yet planned.*
- **2026-12-30 · found by** the same build — **words in *How long*** are said to be wrong but don't hold *Post*, which
  posts without a start. *Not yet planned*: a length that can't be read should hold it, as a start that can't stand does.
- **2026-12-30 · found by** the same build — **the time on a report's tab** is in the viewer's zone and the panel's in
  the lake's, so they differ for someone reporting from another zone. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the ruler on a desk** can print NOW over an hour's name. *Done* in B03 §8.23.
- **2026-12-30 · found by** the same build — **a count of pokes that couldn't be read** isn't said to be waiting once a
  number or *No number* takes its place. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the console's first skate of the season** counts reports that say *On the
  ice*. Fewer will, now nothing is filled in (D555). *Not yet planned*: whether a rating or a track should count too.
- **2026-12-30 · owed from** the same build — **for the January pictures to Garmin** (the founder's ruling, 2026-12-29).
  What a draft from the watch now shows, with nothing about the watch changed:
  - One of a day or more says "That’s a whole day or more on the ice. A report is about one skate, so check when you got
    on and when you got off." under *When*, with a button, "Leave out the start", and can't be posted until then.
  - *How did you see it?* opens with nothing chosen.
  - The panel *From your devices* lights up while a file is held over any of it.
  - *Change lake* and *Remove* name what's on the report, "your GPS track" among it.
- **2026-12-30 · left by** the build of B03 §8.21 — **the staff console** is in US units whatever a moderator has
  picked for themselves. Its numbers would need the same pass the skater's pages had (D562). *Not yet planned.*
- **2026-12-30 · left by** the same build — **a person's own notification email** is in US units, though the push about
  the same thing is in theirs (D562). *Not yet planned.*
- **2026-12-30 · found by** the same build — **units picked on the phone with no signal** show there at once, and go
  back to the profile's if the app is closed before it reconnects. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a temperature below 0°F** still can't be typed on the website from a
  phone whose number pad has no minus. In Celsius the box opens the full keyboard; in Fahrenheit that would cost
  everyone the number pad for a few mornings a year. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a thickness typed with a decimal comma**, *8,5*, is asked about again
  rather than read, because it could be a range. *Done* in B03 §8.23.
- **2026-12-30 · owed from** the same build — nobody has read a report, a forecast or the map in metric in a signed-in
  app or on a device, or typed a temperature below zero on a phone.
- **2026-12-30 · owed from** the same build — **for the January pictures to Garmin** (the founder's ruling, 2026-12-29).
  A report from the watch gains nothing and loses nothing. For someone who picks metric, the numbers on it are in their
  units: the looked-up weather, the weather since, thicknesses and snow, the lake's size, and the map's scale. The
  watch's own track shows no length on either app's report, and its credit is unchanged.
- **2026-12-30 · left by** the build of B03 §8.22 — **the phone app** can't move the spot where someone went through, and
  doesn't say that a hazard was moved. Its hazard page would need the line (`movedLine`, in core), and *Went through the
  ice* the button. *Not yet planned.*
- **2026-12-30 · left by** the same build — **a hazard moved before this shipped** has no line saying so. The day it can
  be moved in ends within a day of the release. *Not planned.*
- **2026-12-30 · found by** the same build — **the console's list of what's folded into a hazard** shows the marks
  folded straight into it, not the ones folded into those. Taking the first out shows them. *Not yet planned.*
- **2026-12-30 · found by** the same build — **putting back a merge** is refused when the mark that came out has others
  in it, as it always was. They have to be taken apart first. *Not yet planned.*
- **2026-12-30 · left by** the same build — **the phone app** still drops a stretch of shore, without saying so, when
  another kind is picked. *Not yet planned.*
- **2026-12-30 · found by** the same build — **a bare "Error" in the browser's log** now and then when a map opens, with
  nothing wrong to see. It comes from inside MapLibre's worker, and the log says its words since 2026-12-31 (B03 §8.26).
  What raises it wasn't found. *Not yet planned*: read the words the next time one shows.
- **2026-12-30 · found by** the build of B03 §8.23 — **the phone's delete question** doesn't say that what was said about
  getting on, or a hazard, stays (D568), and the phone has no *Take it back* for the first. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone puts a photo from another lake** on the report whose hours it
  fits, because it looks no lake up (D570). *Not yet planned.*
- **2026-12-30 · found by** the same build — **the weather the sheet shows for today** is as it was when somebody first
  opened that lake today, so an afternoon hour can be a forecast from the morning, and the report, looked up as it's
  posted, can differ (D571). *Not yet planned*: today's hours could be asked for again once an hour has passed.
- **2026-12-30 · found by** the same build — **a lake whose towns change** (`bodyGeo.store`) isn't put in line for a new
  library row, so a search by town misses it until the nightly repair comes round. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the phone's alert** near a hazard ("about 120 m away") and its prompt for
  unlisted water are in meters for someone who reads feet. *Not yet planned.*
- **2026-12-30 · found by** the same build — **the chips under *When*** go to a second line with *Another time* on a
  phone and by a few pixels on a small laptop, a long day's weather cards overlap, and dragging END leaves START behind.
  *Not yet planned.*
- **2026-12-30 · found by** the same build — **a town most of whose letters are everywhere**, like *York*, may still
  find nothing, because the search reads a fixed number of rows before it ranks them. Not tried. *Not yet planned.*
- **2026-12-30 · found by** the search rows' places (B03 §8.24, D573) — **Maine's unorganized territories** have no
  towns, so a pond there says its census unit ("Northeast Piscataquis"), and two of one name in one unit are told apart
  by their acres alone. The township names skaters know (T3 R11 WELS) are in no boundary loaded. *Not yet planned.*
- **2026-12-30 · found by** the review of the same build — **a county a search row shows can't be typed**. A lake in
  three or more towns now reads "Oxford County, ME", but the search reads towns and states and not counties (the
  library row's `placeText`, `rankLakes`). "long pond kennebec" narrows nothing; "long pond oxford" shows a pond in the
  town of Oxford and leaves out one whose row reads "Oxford County, ME", and many of Maine's counties share a name with
  a town. *Built 2026-12-31 (D574, B03 §8.24)*: typed beside a name, with a text and an index of its own on the
  library rows, and a town of the name first.
- **2026-12-30 · found by** the same review — **the report sheet's search says no size**, so two lakes of one name in
  one town, or in one census unit, read alike in the box where picking the wrong one matters most. *Built 2026-12-31
  (D573's amendment, B03 §8.24).*
- **2026-12-31 · the founder's question** — **should inactive lakes be easier to come across**, for the first season
  or two? The corpus was split before any season's use, so some lakes people skate are surely among the 94 in 100 that
  are inactive (dev, 2026-12-31). A search now finds one by its name, its town (D605) or its county, listed under the
  active ones (D575), and its page offers *Ask for this lake back*; a report, a recorded skate, a hazard or a put-in brings
  one back at once. What is still hard is coming across one without knowing its name: it draws on the map only at
  zoom 16. To weigh: a lower zoom for them, a switch that shows them, or a line under *Inactive lakes* saying a
  report brings one back. *Ruled 2026-12-31 (the founder, with D576): none of the three. A search finds one, and its
  page offers the request to bring it back and a report; that is enough until a season says otherwise.*
- **2026-12-31 · left by** the build of D575 — **the phone app's report picks its lake from a list that says only its
  class and states** (`BodyPicker`): no towns, no size and no label over the inactive ones, unlike the map search
  beside it. *Not yet planned.*
- **2026-12-31 · the founder's idea** — **on the phone, a hazard could start with a photo** rather than with its kind:
  take a picture on the ice, send it, and fill in the rest later, somewhere warm. The web keeps starting with the kind. To
  settle when it's planned: what shows on the map before anyone has said what it is. The photo's place and time are known,
  so it could go up at once as a hazard of no stated kind, fading as the shortest-lived ones do, with a reminder to its
  author to finish it. That leans on a kind for *not sure*, which the hazard-kinds work is weighing. *Not yet planned.*
- **2026-12-31 · left by** the build of B03 §8.26 — **the phone app** doesn't show what a report said of somebody else's
  hazard, on the report or in its delete question, and lists two hazards of a kind alike (D601). Core has the words
  (`tellHazardsApart`, `reportAnswerWords`). Its map marks a crossing in doubt in amber, with no mark of its own (D603).
  *Not yet planned.*
- **2026-12-31 · left by** the same build — **a launch can't be searched by its town**, only by a named place near it,
  since no launch stores one. *Not yet planned.*
- **2026-12-31 · left by** the same build — ***Remove point*** still stands off its point where several points are close
  together near the map's edge. *Fixed 2026-12-31 (B03 §8.28).*
- **2026-12-31 · left by** the build of B03 §8.27 — **the phone app's lake page** doesn't show a report's title on its card
  (D607). The server sends it (`postTitle`). Deleting a report there goes to the lake's page without saying it's deleted.
  *Not yet planned.*
- **2026-12-31 · left by** the same build — **a county typed reaches past a name's namesakes for active lakes only** (D574).
  A dormant lake is told by its county among the rows the search reads by name, and where more than those share its name
  it may not be one of them. A town typed has no such limit (D605). *Built 2026-12-31 (D575, B03 §8.24)*: the lakes of
  every standing are asked for by name and county.
- **2026-12-31 · found by** the founder, reading the search rows' places — **the town a row leads with is the one
  holding the most shore**, which is the lake's belonging and not always how it is looked for: the town people think
  of first may be a bigger one that touches a corner. Typing any town the lake touches finds it either way; this is
  about which name the row shows. Ordering by how well known a town is needs a population for each town, and none is
  loaded (the Census publishes one with the boundaries already used). The founder is fine with shore order for now.
  *Not yet planned.*
- **2026-12-31 · left by** the build of B03 §8.28 — **the phone app** says on a report neither that a hazard was moved nor
  that its author has answered about one again since (D614, D615). It does say "Open water, part of the lake" where the
  first place was. Core has the words (`movedLine`, `answeredAgainWords`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **a ridge marked with more than 25 crossings by its own author** can't be taken
  back until some are, and the count includes ones past their 72 hours, which the map doesn't show (D613). *Not yet
  planned.*
- **2026-12-31 · left by** the same build — **an answer dated by a report** moves with that report's day, and nothing asks
  again which of two reports' answers is the later, so one can say it was "answered again" on a day before its own
  (D614). *Not yet planned.*
- **2026-12-31 · left by** the same build — **zooming out with −** on the full-screen map of a phone's sheet can leave the
  lake under the map's key or the sheet's edge, and **the hour's weather** takes its height from the map beside it at a
  desk. *Fixed 2026-12-31 (B03 §8.32).*
- **2026-12-31 · left by** the same build — **a bent stretch of shore** can't always be read back from its outline (1 in 4 of
  those 60 m deep), and one that can't still says "An area about 900 ft across" (D616). Storing the shore's two ends when
  one is drawn would settle it, for new ones. *Not yet planned.*
- **2027-01-02 · left by** the build of D616's folded hazards — **where a hazard with others folded into it is said to be**
  is how far its first drawing is from the landmark, and not how far the whole of it is, so one that reaches a bridge can
  be "about 900 ft north of" it. How big it is goes by all of it now. *Not yet planned.*
- **2027-01-02 · left by** the same build — **a hazard promoted to a known feature** takes only its own first drawing,
  and the console's card says that one's size ("Point, 8 m radius"), whatever staff folded into it. *Not yet planned.*
- **2026-12-31 · left by** the build of B03 §8.32 — **the phone app's report** says how far off a hazard was in meters
  whatever the skater picked ("18 m off"), doesn't offer the rest of a lake's hazards or say its list's order (D618), and
  hasn't been read for what can push those rows as something comes in (D617). Core has the list and its words
  (`offeredHazards`, `theRestWords`, `offeredOrderWords`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **a hazard moved and then taken back** leaves its report saying only "part of the
  lake" (D615). *Done 2026-12-31 on the web (D624, B03 §8.36).*
- **2026-12-31 · left by** the build of B03 §8.34 — **open water on Champlain's north, east or west side or its middle, or
  on three sides of Lac Saint-François, makes no hazard**, and the sheet says it will. Made as simple as we go (160 m),
  each still has 504 to 588 corners, and a hazard may have 500. Going to 320 m where 160 m isn't enough fits all seven.
  Leaving out the smallest islands, which only makes the hazard bigger, fits all but Champlain's east. *Settled
  2026-12-31 (D625, B03 §8.37): those lakes are asked for a place instead. An old report that says such a side still
  makes none, and *Edit* says so.*
- **2026-12-31 · left by** the build of B03 §8.35 — **the phone app** has none of the report limit's words: *Another
  report* offers one past it (twenty since D626), and only *Post* refuses it. Core has the number (`POST_MAX_REPORTS`). *Not yet planned.*
- **2027-01-01 · left by** the build of B03 §8.39 — **Latest can't load a page where about nine of its twenty posts hold
  twenty reports each.** Its card reads every report of its post with its hazards and photos, about 21 index ranges a
  report of the 4,096 one read may use. The ways out are fewer posts a page, or a card that opens with its first few lakes and reads the rest when asked. *Done 2027-01-01 (D705, B03 §8.52): fewer
  posts a page, when they are big.*
- **2027-01-01 · left by** the build of B03 §8.52 — **the phone app's card** opens a report from the report's own block
  alone; the web's opens it from the title and the words too (D716). *Not yet planned.*
- **2027-01-01 · left by** the same build — **the phone app's card never says how thick it was** unless it warns or a thickness filter
  is on. The web's always does (D628, D704), and core has the words (`thicknessForCard`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **the phone app says "Off the ice"** of a report by someone who only looked,
  and its *When* asks them when they got off (D622). It no longer asks them for a start or a length. Core has the words (`seenOffIce`, `seenMoment`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **the phone app's map search** still lists an inactive lake of the exact name
  under active ones that only share a word (D621). Core has the list (`lakeHitSections`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **the phone app says "No archived weather for these hours yet."** of hours
  that are looked up again when the report posts. *Not yet planned.*
- **2026-12-31 · left by** the same build — **a hazard sheet's refusal** of a day not given yet speaks of getting off the
  ice, to someone who looked from the shore too (`hazardCopy.ts`). *Done 2026-12-31 (B03 §8.39).*
- **2026-12-31 · left by** the same build — ***Weather since this report* starts an hour early**: an hour's sun, rain and
  snow are the hour before it, and the window starts at the report's own hour. The same window feeds how fast confidence
  fades, so moving it is its own change. *Not yet planned.*
- **2026-12-31 · left by** the same build — **a report can't say which unnamed lot was picked** ("Parked at one of the
  lake's lots"): the server would have to send where it is. *Done 2026-12-31 on the web (B03 §8.39).*
- **2026-12-31 · left by** the build of B03 §8.37 — **the phone's big map opens with Android's Back still meaning "leave
  the map"**: the question is waiting there when they come back to it, and nothing in the report is lost, but *Cancel* is
  the way to put it away. The accident's spot does the same. *Not yet planned.*
- **2026-12-31 · left by** the same build — **words the reading of a skater's writing put in for a place** still ask to be
  answered, and there's no "keep as is". Neither app reads writing yet, so nobody sees it. *Waits on that reading.*
- **2026-12-31 · left by** the build of B03 §8.36 — **the phone app's report page** doesn't show what its author wrote on
  a hazard (*done 2027-01-01, B03 §8.44*), nor tell its author that one was moved and then taken off (D624); **its report sheet** still says "0 m off" of a hazard right
  by the track (`howFarOff`, in core); and **its *Edit*** keeps something to save after a change is put back (`editUndone`,
  in core). *Not yet planned.*
- **2026-12-31 · asked for by** the founder, on the same build — **staff should know that a hazard was moved before its
  author took it off the map** (D624), and nothing tells them: its *Edit history* is on its page, which goes with it, and
  the lake's *Taken down* list says only "Withdrawn by …, its author". The moves are kept until it's erased
  (`contentRevisions`, `hazards.movedAt`), so a line on that list could say so and open them. *Not yet planned.*
- **2026-12-31 · left by** the build of B03 §8.38 — **the phone app's flag form** says a daily limit and nothing else the
  server refuses (flagging switched off, a suspended account, a note over 1,000 characters): the press does nothing. Its
  note box has no limit, and **its *Not helpful*** is still there on somebody you blocked (D646, D647). *Not yet planned.*
- **2026-12-31 · left by** the same build — **the Inbox's list** shows a flagged thing's first reason only, and a row that
  starts with an automatic flag doesn't name who flagged it later. Opening it shows both. *Not yet planned.*
- **2027-01-01 · left by** the build of B03 §8.41 — **the phone app's comments and ratings**: a second press on a rating does
  nothing (`ratings.takeBack`), a comment its author deleted still reads as hidden (`deletedByAuthor`), a comment's
  *Delete* asks nothing first, and what's half written in a comment or a flag is lost with its screen (D665 to D668). *Not yet
  planned.*
- **2027-01-01 · left by** the same build — **a rating of somebody with a very long history fails** (about 700 reports and 700
  hazards): their badges are counted afresh from all of it in the write that saves the rating (`computeBadgeStats`). A count
  kept as it changes, or a write of its own, would end that. *Not yet planned.*
- **2027-01-01 · left by** the build of B03 §8.46 — **the phone app can't flag one photo, or take a flag back** (D670, D671): it
  has no photo viewer, and *Flag* there opens the empty form on something flagged before. The server has both
  (`contentFlags.mine`, `contentFlags.retract`). *Not yet planned.*
- **2027-01-01 · left by** the same build — **a flag on a hazard's photo or a launch's names no lake in the Inbox**: a photo
  points back only to a report (`lib/openFlags.flagBodyId`), and a hazard's has no way back at all. *Not yet planned.*

---
- **2026-12-31 · left by** the build of B03 §8.39 — **the phone app's cards don't say how thick the ice was found** (D628). Core has the
  words (`thicknessLabels`), and the server sends the figures. *Not yet planned.*
- **2026-12-31 · left by** the same build — **the phone app's next lake starts with how the last was seen and not its day** (D627): its
  sheet has nowhere to show a day without a time. *Not yet planned.*
- **2026-12-31 · left by** the same build — **the phone app forgets a bay picked in the report's search** (D630). Core has the order
  (`nearestFirst`). *Not yet planned.*
- **2026-12-31 · left by** the same build — **an answer carried from the lake before would outrank what's read out of their writing**
  ("looked at B from shore"), once a sheet reads writing at all (`applyExtraction`, D627). *Not yet planned.*
- **2027-01-01 · left by** the build of B03 §8.44 — **the phone app's report** has no row of links to its lake's reports, weather
  and getting there (D656). Its line about the lake's other hazards leads there, when there are any. *Not yet planned.*
- **2027-01-01 · left by** the same build — **the email to the skating groups** gives the thin ice warning for a reading and not
  for its author's mark on the map (D655). It does list a hazard filed with the report. *Not yet planned.*
- **2027-01-01 · left by** the same build — **a hazard 5 km wide on a shore of thousands of points** can fail to be put up on a
  slow moment: drawing it takes most of the second a write may run. Nobody has been seen to draw one. *Not yet planned.*


## §1 — What exists today

Server functions are on `b01-1b-retention` unless marked main. "Web" is `apps/web/src/components/skater/`
unless a path says otherwise; "phone" is `apps/mobile/src/components/`.

| Item | Taking it back on the server, and its gate | Web today | Phone today |
|---|---|---|---|
| **Hazard** | `hazardWithdrawal.withdraw`. Author only. Refused when a moderator made it a permanent feature, when it was merged with others' pins (either side of the merge) or counted in a cross-season pattern, or when another skater's current verdict is `still_there` or `healing_unsafe`. Others' `fully_healed` / `never_existed` and the author's own votes don't block; a moderator's hide doesn't either. Sets `moderationStatus: removed` and `authorDeletedAt`, leaves `status` alone, recomputes the lake's map card, writes `author_delete`, starts the erase clock. **No move, no retype, no edit of any kind.** | `panels/HazardPanel.tsx` computes `isOwn` only to hide rating your own; no withdraw. `lake/HazardList.tsx`, `HazardRow.tsx`: no mark for your own. The map: nothing. | `HazardDetail.tsx` computes `isOwn` the same way; nothing else. |
| **Access alert** | `accessAlerts.retract`: the author while the alert is `active` and no moderator ever pinned it (read from history, an undone pin excluded); a moderator any time. `accessAlerts.vote` with `open` by the author resolves it at once, pinned or not, and releases the pin with a history entry. Which alerts are the viewer's comes from its own query, `accessAlerts.myAlertIdsForBody` (live alerts, bounded by `by_author_status_expires_at`) — never from `accessForBody` / `listForBody`, which stay viewer-free so the lake page shares one cached copy. | `lake/AccessTab.tsx` + `access/AccessViews.tsx`: votes for everyone; Retract for moderators only; the author's "It's open" on a pinned alert (branch). | `AccessSection.tsx`: votes; the author's "It's open" on a pin (branch); no Retract for anyone. |
| **Request to a moderator** (add, activate, restore, contest, take down, name a bay, name a landmark) | `corpusRequests.retract`: the asker while `open`; final; frees a slot under the open-ask cap; erased 30 days on. `approve` / `decline` refuse a retracted one. | `components/RequestLake.tsx` (`RequestButtonsView`, mounted by `lake/LakePage.tsx` in the standing notice): "You asked — … — and it's with the moderators." No Withdraw. An `admit` from `actions/RequestLakePane.tsx` is never shown again. | `RequestLake.tsx`: the same line, no Withdraw. |
| **Flag** (a report, comment, photo, person, hazard or alert; a lake with no public access) | `contentFlags.retract({ flagId })`: the filer while `open` or `reviewing`; refused for a system-filed flag and for one the system has since counted again for others (`occurrences > 1`). Leaves the queue at once, releases its erasure hold. | `lake/AboutTab.tsx` reads `myAccessFlags` (lake ids) for "already reported"; `panels/FlagDialog.tsx` ends at "Thanks". No Withdraw anywhere; no flag id on the client. | `PublicAccessSection.tsx`, `SafetyControls.tsx`: the same; `MapView.tsx` fades with `myAccessFlags`. |
| **Report** | `reports.remove` (main; final since D248 Part A). | `panels/ReportPanel.tsx`: Delete + confirm, "It comes off the lake and the feed. A moderator can still read it." | `ReportDetail.tsx`: Delete + `Alert`, no word about time. |
| **Post** | `posts.remove` (main): the Post and every member Report. | No client. | No client. |
| **Comment** | `comments.remove` (main; erase clock on the branch). | `panels/CommentThread.tsx`: Delete, no confirmation. | `CommentThread.tsx`: Delete, no confirmation. |
| **Bounty** | `bounties.cancel` (main). | `profile/YourBounties.tsx` on your own profile, with cancel. | The Bounties tab. Out of scope: already done. |

**The reads that could list a person's own items.**

| Table | By-author indexes | A query that lists them today |
|---|---|---|
| `hazards` | `by_author_and_water_body` (main; ordered by lake, not time), `by_author_deleted` (branch; for the withdrawn list) | none |
| `accessAlerts` | `by_author` (newest last within the author); `by_author_status_expires_at` (branch) | `myAlertIdsForBody` (branch: the viewer's live alerts on one lake, ids only) |
| `waterBodyRequests` | `by_requester_created`, `by_requester_status`, `by_requester_body` | `listMineForBody` (one lake, landmark proposals filtered out); `listMine` (every kind, newest 50, no caller) |
| `contentFlags` | `by_flagger` | `myAccessFlags` (lake ids, `open` only, unbounded) |
| `reports`, `posts`, `comments` | `by_author` and friends | the public profile's reports |

---

## §2 — The feature

### §2.1 — What you've shared, on your own profile

Your own profile (`/u/$username`, boards 6.1/6.2) gains one section under *Your bounties*: **What you've
shared**, in four groups — **Hazards**, **Access alerts**, **Requests**, **Sent to moderators** (flags; a
flag is not called a report anywhere here, because *report* means an ice report in this app). Only you
see it; another person's profile never shows it, and the read takes no username (§3.3).

- **This season only** (the Review 2 rule). Each row: what it is (the hazard type, the alert's reason, the
  request's kind, what the flag was about), the lake (and bay), when, a state in plain words, and the
  actions open to it — or, when none is, one line saying why.
- **Order:** what can still be acted on first, newest first; then a folded *Off the map and answered*
  group for this season's closed items (marked healed by others, taken down by a moderator, a decided
  request or flag, a resolved alert), so an outcome is findable after its notification is gone. Withdrawn
  items aren't listed (§9 Q2).
- **URL** (D242): views are search params, so `?shared=hazards|alerts|requests|flags` scrolls to and opens
  a group, validated with a `.catch()` default and honored on your own profile only. A delete
  confirmation's "withdraw them from your profile" links here.
- **States in words, never a verdict on the ice:** *On the map · No one else has confirmed it yet*; *On
  the map · Confirmed by 2 skaters*; *Combined with another skater's report*; *A permanent feature of the
  lake*; *Taken down by a moderator*; *Marked healed by other skaters*; *With the moderators*; *A moderator
  is looking at it*; *Answered*; *Pinned by a moderator*; *Closed*.

### §2.2 — The same actions where the item lives

- **A hazard:** on its inset card (web 2.1, `/hazard/$id`; phone `HazardDetail`) — a *You reported this*
  block with the actions or the reason. The lake's *Known hazards* rows mark yours with a small "Yours";
  the actions stay on the card, so the list stays a list. On the map a pin is a pin; tapping it opens the
  card, and **Move** happens on the map (§2.3).
  *(2026-12-29: the web's card has the take-back, D516, without the reason before the tap. The phone, Move
  and the change of type are still this phase's.)*
- **An access alert:** in the Getting there tab (web `AccessAlertBox`, phone `AccessSection`), your own
  alert gets *Retract* beside the votes.
- **A no-public-access report:** in the About tab (web `PublicAccessView`, phone `PublicAccessSection`),
  "You reported this" gets *Withdraw*.
- **A request:** the standing notice's "You asked — … — and it's with the moderators" line (web
  `RequestButtonsView`, phone `RequestLake`) gets *Withdraw*.
- **A flag on content** has no natural place to return to (the comment may be gone), so it lives in the
  list only.

### §2.3 — The actions: when each is offered, and what the person reads when it isn't

The refusal lines marked *(server)* are the branch's own strings (`HAZARD_WITHDRAW_REFUSALS`,
`RETRACT_REFUSALS`), shown before the tap instead of after it (§3.2). The rest is proposed copy for the
founder's review; no copy anywhere names a decision, a section or a phase.

**Withdraw a hazard.** Offered while it is yours and no other skater has said it's there, it isn't
combined with others' reports, and it isn't a permanent feature — on the map, taken down by a moderator, or
marked healed by others alike (the server allows all three; off the map, withdrawing only starts the
30 days).

> **Withdraw this hazard?** It comes off the map for everyone, as if you never posted it. Do this only if it
> was never there. If it's in the wrong spot or it's the wrong kind, move it or change its type instead. If
> it was there and has healed, leave it: it fades as the days pass, and other skaters can mark it healed. We
> erase it after 30 days, unless a moderator is looking into it.
> [Keep it] [Withdraw]

| Not offered when | The person reads |
|---|---|
| another skater said it's there | Another skater has reported this hazard is there, so it stays up. You can still say what you see now. *(server)* |
| it's combined with others' pins or counted in a pattern | This hazard has been combined with other reports of the same spot, so it is a shared record now and stays up. *(server)* |
| a moderator made it a permanent feature | A moderator made this hazard a permanent feature of the lake, so it is a shared record now and stays up. *(server)* |
| the phone is offline | You're offline. Try again when you're connected. |

**Move it, and change its type** (§9 Q1 decides the gate; the recommendation is drawn here). Offered when
withdrawing would be, and also: it's on the map (not taken down, not marked healed, not an expired
crossing), you may post hazards (not restricted by a moderator), and your account isn't closing.

- **Move** opens the hazard flow's placing step (web 3.2–3.6 on `?action=move`; phone the capture adjust
  bar) with the current shape loaded and its old footprint ghosted. A spot can be re-placed or dragged; a
  line or area dragged whole or redrawn; size adjusted (3.7). The spot must stay on the same lake.
- **Change type** opens *What did you see* (3.1) with the current type marked. Size, photos and note stay.
- **The nearby check runs again** (3.8's nudge): if another skater's pin is where you moved yours, you're
  asked whether it's the same one, and *Yes* offers **Confirm theirs and withdraw mine** in one step. If it
  is joined by the automatic merge anyway, you're told: "Your hazard is now combined with another skater's
  report of the same spot."

| Not offered when | The person reads |
|---|---|
| another skater said it's there | Another skater has said this hazard is there, so it stays as it is. If you saw it somewhere else too, add a new hazard there. |
| combined / permanent feature | the withdrawal's lines above |
| the type would turn a hazard into a suggested crossing, or a crossing into a hazard (the crossing isn't offered in the picker) | A suggested crossing and a hazard say different things, so one can't become the other. Withdraw this one and add the other. |
| marked healed by others | Other skaters marked this healed, so it's off the map. If it's back, add a new hazard. |
| taken down by a moderator | A moderator took this hazard down, so it can't be changed. You can still withdraw it. |
| posting restricted | You can't post hazards right now, so you can't change this one. You can still withdraw it. |
| account closing | Your account is closing, so you can't change this hazard. You can still withdraw it. |
| the new spot is off the lake | That spot isn't on this lake. Withdraw this one and add it where you saw it. |

**Retract an alert / It's open now.** Two different statements, offered side by side and labeled so they
can't be confused: **It's open now** (it was blocked and has cleared — the author's vote that resolves it,
pinned or not, always offered while it's live) and **Retract** (it was never blocked), offered while it's
live and no moderator has ever pinned it.

> **Retract this alert?** Say this only if it was never blocked. If it was blocked and has cleared since,
> choose It's open now instead. [Keep it] [Retract]

| Retract not offered when | The person reads |
|---|---|
| pinned now, or ever pinned | A moderator confirmed this, so it can no longer be retracted. If it has cleared, mark it open. *(server)* |
| resolved or expired | This is already closed, so there is nothing to retract. *(server)* |

**Withdraw a request.** Offered while it's open (the add-a-lake ask from the map, a landmark proposal filed
by a report, and every lake ask alike).

> **Withdraw your request?** The moderators won't decide it, and you can ask again later. [Keep it] [Withdraw]

Not offered once decided: the line shows the outcome (`describeRequestOutcome`) and the list says "A
moderator has already acted on this, so it can no longer be retracted." *(server)*

**Withdraw a flag** (and the no-public-access report). Offered while it's open or being looked at, if you
filed it yourself and no one else's report has been counted into it.

> **Withdraw your report to the moderators?** They won't look at it anymore. [Keep it] [Withdraw]

| Not offered when | The person reads |
|---|---|
| decided | A moderator has already acted on this, so it can no longer be retracted. *(server)* |
| others' reports were counted into it | Others have reported the same thing since, so this stays with the moderators. It can no longer be retracted. *(server)* |

**Delete a report, a comment, a post** (existing actions; the copy D248 owes):

> **Delete this report?** It comes off the lake and the feed now, and it can't be brought back. We erase it
> for good after 30 days, unless someone has reported it to a moderator or a moderator has acted on it —
> then we keep it for their records. *(When it carried hazards:)* The hazards you marked stay on the map; you
> can withdraw any that no one else has confirmed from your profile.

The comment gets the same confirmation (it has none today). A Post's own delete stays out of scope unless
the founder wants it (the Report delete already empties a Post with its last member). `PRIVACY.md`'s
deletion section gains the same statement; the lawyer's read is the L3 row in the legal checklist.

---

## §3 — Server gaps

### §3.1 — Amend a hazard: move it, change its type

> **2026-12-30:** moving and reshaping are built on the web, by a tighter rule than this one (`hazardReshape`, D543 to
> D545): any answer closes it, and so does a day. Changing the type, §3.5's line for other skaters and the phone are
> still this phase's.

One mutation, `hazards.amend({ hazardId, type?, shape? })` (shape = `geometryKind`, `geometry`,
`radiusMeters?`, `bufferMeters?`, the create's own validators), at least one of the two. Online only.

- **Gate** (§9 Q1): `requireProfile`, the author, `assertCanPostHazards`, not leaving, the
  withdrawal's refusals (another skater vouched, joined, a feature), plus: `moderationStatus` visible,
  `status` active, not an expired crossing, neither the old nor the new type `ridge_crossing` unless both
  are, `isValidHazardShape`, and the new footprint touching the same (survivor) lake's polygon.
- **What stays:** `firstReportedAt` (the season clock nobody moves), `lastConfirmedAt` (a correction of
  where is not a new sighting; standing on the ice, the author's own "Still there" already refreshes the
  clock, as today), photos, description, `originReportId`, `dismissedDuplicateOf`, `createdByUserId`.
- **What is recomputed:** `bbox`, `clippedFootprint`, the bay stamp (`resolveSubAreaForPoint`); the
  weather inputs `decayMultiplier`, `snowHidden`, `weatherAdjustedAt` are cleared on any amend — they
  were computed for the old type and the old place, absent reads as ×1 (never less visible), and an unset
  `weatherAdjustedAt` sorts first in the decay sweep's index, so the next tick refreshes it.
- **Freshness under a new type** is the new type's decay table applied to the same `lastConfirmedAt`, so a
  three-day-old pressure ridge corrected to thin ice reads stale at once. That is the truth about
  three-day-old thin-ice news; stale pins still draw (faded), never dropped.
- **Earlier "gone" votes stop counting.** A new `amendedAt` on the row; `deriveHazardLifecycle` gains a
  `countFrom` option, and other skaters' votes older than it move no threshold and set no healing state
  (the author's are unaffected; they never count). The rows themselves are never edited (D65): each stays a
  named person's statement about where the pin was, visible to moderators. A voter who votes again after
  the move counts from then. Property-tested with `fast-check`: an amend never lowers `confirmCount`, never
  raises `goneCount`, never archives.
- **Then, in the same mutation:** the lifecycle recompute, `tryAutoMerge` (the moved pin may now be a
  duplicate — and if it merges it is joined, so the author's later withdraw is refused, which is the point),
  `recomputeBodySummary` (the lake's map card), and an `author_amend_hazard` history row whose metadata
  holds the prior type and shape, so a moderator reading a pin flagged "never existed" sees it moved after
  the flag. Returns the survivor id and whether it merged.
- **Registered where every action is:** `MODERATION_ACTIONS` gains `author_amend_hazard`; the undo
  registry (`lib/undoPolicy`) classifies it as not a moderator's to undo; `auditWriters.test.ts` already
  keeps `lib/audit.ts` the only writer.
- **The erasure scrubs it.** When a hazard is erased, its `author_amend_hazard` rows lose their metadata
  (the prior coordinates are the observation too); the row stays as history, empty like the `erase` row.
- **Notifications:** none. A move is a correction, and the author's own `hazard_confirmation` notices still
  hang off phase changes only.
- **Core:** `draftFromShape(shape, type)` in `hazardDraft.ts`, so both clients load a stored hazard into
  the drawing model they already have.

### §3.2 — One rule, answered before the tap

- **The hazard's refusals move to core** (`withdrawal.ts`), as the request, flag and alert rules already
  did: a pure `hazardAuthorActions(facts)` returns, for `withdraw` and `amend`, either `ok` or a refusal
  key, from facts the server loads once (`othersSayItIsThere`, `isJoined`, the feature, the two statuses,
  type, posting restriction, leaving). The mutations call the same function, so the list, the card and the
  mutation can't disagree.
- **`othersSayItIsThere` is already exact** on the branch (§0.2 item 6); the `unknown` branch is gone.
- **`hazards.get` adds `yours`** — only when the viewer is the author — with those two answers (`ok` or a
  key). Additive; the list path (`listForBody`, the offline cache) is untouched and stays viewer-free.
- **The author's `canRetract` rides the own-alerts read, never `AccessAlertView`.** The shared reads
  (`accessForBody`, `listForBody`) carry nothing about the viewer; the branch's
  `accessAlerts.myAlertIdsForBody` is the per-viewer half. B04 widens it (or adds a sibling under a new
  name, so installed phone builds keep working) to return each own alert's `canRetract`, with
  `everPinned` read for those only. Additive.

### §3.3 — The list's read

`contributions.mine` — a query, the caller's own rows only, `[]` signed out, no username argument. Every
group bounded in the index, this season only — and **every row a group drops is left out of the range,
never filtered after the take**, or the cap is spent on rows the list then throws away (the bug the branch
fixed in `myAlertIdsForBody`):

- **Hazards:** a new index `by_author_withdrawn_first_reported` (`createdByUserId`, `authorDeletedAt`,
  `firstReportedAt`), read `eq('authorDeletedAt', undefined)` — an `eq`, so the optional field's
  `undefined` bucket is exactly the not-withdrawn rows — with the season's lower bound a range on the
  required `firstReportedAt`; `.order('desc').take(50)`. The facts for §3.2 per row; the cross-season
  pattern read is per lake (up to `MAX_BODY_CLUSTERS` rows), so it is read once per lake in the page, not
  per pin.
- **Alerts:** the live ones as `myAlertIdsForBody` reads them (`by_author_status_expires_at`, each live
  status capped apart, `active` by its clock); this season's closed ones by `by_author` in the season's
  `_creationTime` range, `desc`, `take(50)`, capped apart from the live ones. One cap over the season
  would let a reporter's later condition chips push a pin off the list.
- **Requests:** `by_requester_created`, `desc`, `take(50)` — `listMine`'s read, with the outcome line and
  the lake's name; `listMine` itself is left for a later cleanup (its comment is wrong, §0.2 item 7).
- **Flags:** a new index `by_flagger_origin` (`flaggerId`, `origin`), read `eq('origin', 'user')`,
  `desc`, `take(50)`, this season — not `by_flagger` filtered after the take: an automatic flag names a
  real rater as its `flaggerId` (`lib/autoFlag.ts`), so a busy rater's would crowd out what they filed.
  With what the target was (kind and lake; no excerpt of anyone's words).
- **Each row carries its actions** from the core rules (`hazardAuthorActions`, `requestRetraction`,
  `flagRetraction`, `alertRetractionByAuthor`, `accessAlertVoteControls`), so web and phone render one
  answer.

### §3.4 — Flag ids for the person who filed them

A new `contentFlags.myAccessReports` returns `{ waterBodyId, flagId, status }` for the caller's
no-public-access flags that are `open` **or `reviewing`**, bounded (`take`). Both clients move to it;
`myAccessFlags` stays, unchanged, until the phone builds in the field have updated, then goes. In the same
commit, `contentFlags.flag`'s one-open-flag dedupe also matches `reviewing` (§0.2 item 5).

### §3.5 — What a moved pin tells everyone else

`hazards.get` exposes `amendedAt` and what changed (`place`, `type`, or both, from the history row), so the
hazard card reads "Moved by the person who reported it, 2 hours ago" or "Changed from Thin ice by the person
who reported it". The card only — not the map, not the list rows. Erased with the row.

### §3.6 — The decision this mints

At build start (B04-1's first commit), one `D#` for §3.1–§3.5: the amend gate and semantics as the founder
answers §9 Q1, the earlier-votes rule, the crossing rule, the history scrub, and the owner-only list read.
No decision number is taken now.

---

## §4 — Safety (D3)

- **A withdrawal is "never here", and the map says nothing.** The pin stops drawing as if it had never
  been posted: no "cleared", "healed" or "removed" state, no toast to other skaters, no notification. The
  lake's map card drops the count. If it was the last pin, *Known hazards* shows its empty state, which
  keeps its full sentence (D237). A card left open on it, or an old link, gets the existing unavailable
  copy, which already refuses to say "gone": "This marker isn't available… it may have been removed from
  the map."
- **The gate is what makes this acceptable.** Nobody but the author has said the spot is dangerous, so the
  only warning that leaves is the author's own, and the author is saying it was never true. The withdraw
  confirmation steers a healed-but-real hazard away from withdrawal (it should fade, or be marked healed
  by others), because withdrawing is the one path where a real hazard leaves without anyone else's word.
- **A move removes a warning from the old spot.** Under the gate nobody else vouched for the old spot, so
  the move takes away only the author's claim about it; the spot is unsafe-unknown, as it was before the
  pin. During the move nothing changes for anyone else: the draft is local, and the commit is one
  transaction, so other skaters see the pin jump, never two pins and never none. After: the new spot
  draws at its stored freshness, the card says it moved (§3.5).
- **A move can never under-warn the new spot by borrowing the old spot's doubts:** others' earlier "gone"
  votes stop counting (§3.1), and nothing about a move can archive the pin.
- **A retype can't change what kind of claim the pin makes.** Hazard ↔ suggested crossing is refused
  both ways: a warning must never become "you can cross here". A retype to a faster-decaying type makes
  the pin read older, which is honest, and stale pins still draw.
- **Merges only widen.** If a moved pin merges, the survivor carries the union footprint (D80); a merge
  can't shrink warned area. A pooled neighbor (read-time clustering) keeps its own footprint when one
  member is withdrawn or moved, so the drawn union never shrinks below what another skater stood behind.
- **The phone's on-ice cache errs safe.** A cached lake keeps the old pin (and keeps alerting near it)
  until it refreshes; a moved pin's new spot reaches the cache on the next refresh, exactly as a newly
  posted hazard does today.
- **No copy predicts or reassures.** Every line in §2.3 says what a person or a moderator said, never what
  the ice is. "It's open now" is about a lot or a launch, never the ice.

---

## §5 — Design inventory

The boards are in Paper *Gli · Web app · Review 3* (`skating-mockups/skater-web/boards-all.tsv`). Names
follow the manifest's `<row>.<n> <Area> | <View> | <State>`; numbers are the designer's call.

**Boards that change:**

| Board | Change |
|---|---|
| 6.1, 6.2 Profile \| Yours (+ Light) | the *What you've shared* section under *Your bounties* |
| 6.7 Profile \| Yours \| Leaving | the section while the account closes: withdraw and retract offered, change not |
| 2.1, 2.2 Explore \| Hazard \| Open Water (+ Light) | unchanged for others; the "Moved by the person who reported it" line, as a variant |
| 2.9 Explore \| Panel \| Unavailable | check the hazard's wording (it's right today on the code) |
| 1.2 Explore \| Mascoma \| Reports | a "Yours" mark on one row of *Known hazards* |
| 1.8 Explore \| Mascoma \| Getting There \| Report an Access Problem | your own alert with *It's open now* and *Retract* |
| 1.9 Explore \| Mascoma \| About | "You reported this" with *Withdraw* on public access |
| 1.13 Explore \| George Pond \| Inactive | "You asked — … — with the moderators" with *Withdraw* |
| 2.4, 2.5 Explore \| Report (+ Light) | nothing on the card; the delete confirmation is new (below) |
| 9.2–9.4 Narrow \| Explore \| Mascoma | the lake drawer's own alert and the "Yours" mark at 390 |

**New boards:**

1. Profile \| Yours \| What You've Shared — the four groups populated: a free hazard, a confirmed one with its
   reason, a combined one, a live alert, a pinned alert, an open request, an open flag, a shared flag, and
   the folded *Off the map and answered* group
2. Profile \| Yours \| What You've Shared \| Empty
3. Profile \| Yours \| What You've Shared \| Light
4. Hazard \| Yours \| Free to Change — the *You reported this* block: Move · Change type · Withdraw
5. Hazard \| Yours \| Confirmed by Others — the reason line, the verdict buttons still there
6. Hazard \| Yours \| Withdraw — the confirmation
7. Move a Hazard \| Placing — the old footprint ghosted, the new one drawn, *Save the new spot*
8. Move a Hazard \| Same as Theirs? — the nearby check with *Confirm theirs and withdraw mine*
9. Move a Hazard \| Combined — the message after an automatic merge
10. Change Type \| What Did You See — the current type marked, no crossing
11. Getting There \| Your Alert \| Retract — the confirmation, with *It's open now* beside it
12. About \| Withdraw Your Report — the confirmation
13. Inactive \| Withdraw Your Request — the confirmation
14. Report \| Delete — the confirmation with the 30 days and the hazards line
15. Report \| Comment \| Delete — the new confirmation
16. Narrow \| Profile \| What You've Shared — at 390
17. A refusal after the tap — the list or card was stale (someone confirmed in between): the same line, in
    place, and the action gone

The native phone app has no boards in Paper; it follows its own components (§6) unless the founder wants
phone boards drawn too.

---

## §6 — The phone

- **Where:** the You tab (`app/(tabs)/you.tsx`) gains a *What you've shared* row opening a new screen
  (`app/shared.tsx`, deep link `skating://shared`) on `contributions.mine`; `HazardDetail` gets the *You
  reported this* block; `AccessSection` gets *Retract* for the author; `RequestLake` and
  `PublicAccessSection` get *Withdraw*; `ReportDetail` and `CommentThread` get the 30-day confirmations.
  `MapView` and `PublicAccessSection` move to `myAccessReports`.
- **Moving on the phone** reuses `HazardCapture`'s adjust bar and core's draft model (`applyDraftMapClick`,
  `switchDraftKind`, `resizeDraft`) seeded by `draftFromShape`, plus *Use where I'm standing* for a spot.
  Gloved hands are why capture is two taps; a move is not an on-ice emergency, so it may take more.
- **Online only.** Every take-back and amend reads live state (someone may have confirmed since), so none
  is queued in `flushService`; offline, the buttons show the offline line. A hazard still in the offline
  queue is not on the server at all: the existing Queue screen (`app/queue.tsx`) already deletes it.
- **Moderators' Retract on the phone** stays absent: moderation is the console's (§0.2 item 9).
- **No analytics on the phone** — PostHog isn't wired on mobile (D235).
- **Tests:** there is no React Native render harness, so the rules live in core with Vitest and the screens
  stay thin. **Device testing is an EAS `preview` build** (the standalone APK, env from EAS environments),
  on the founder's Pixel — not the dev client.

---

## §7 — Analytics

The web contract (`apps/web/src/lib/analytics.ts`, D235, D240) has no event for any take-back today, not
even `report_deleted`. Proposed, in its shape (`object_verb`, past tense, countable properties only — no
id, text, name, coordinate or anything about the ice; every enum value passes the D3 test's pattern):

| Event | Properties |
|---|---|
| `contributions_viewed` | `open_count_bucket`: `0`, `1-3`, `4-9`, `10+` |
| `contribution_withdrawn` | `item_kind`: `hazard`, `access_alert`, `request`, `flag`, `report`, `comment` · `surface`: `profile`, `in_place` |
| `hazard_amended` | `change`: `moved`, `retyped`, `both` · `merged`: boolean · `surface` |
| `contribution_action_refused` | `item_kind` · `refusal`: `vouched`, `joined`, `feature`, `decided`, `pinned`, `shared`, `closed` — only when the server refuses after the tap, which measures how stale the list gets |
| `access_alert_voted` | `verdict`: `still_blocked`, `open` · `own`: boolean — none of the alert votes has an event today |

Plus `data-attr` names on the controls (`hazard-withdraw`, `hazard-move`, `hazard-retype`,
`alert-retract`, `request-withdraw`, `flag-withdraw`). The founder's question these answer is his own: do
moves replace withdrawals? Compare `hazard_amended` with `contribution_withdrawn{item_kind: hazard}` over a
season.

---

## §8 — Size and order

Server first, then web, then the phone. Branch `phase-b04-skater-contributions`, cut from main once
`b01-1b-retention` has merged.

- §8.1 **B04-1 — the server** (≈1,800–2,600 lines with tests): §3.1–§3.5, the `D#`, the roadmap flip to 🟡.
  `convex-test` per mutation and read; `fast-check` on the amend's lifecycle rule and the gate. Ships
  without any mocks — nothing a skater sees changes. `convex dev --once` and codegen before the push.
- §8.2 **B04-2 — the small in-place controls** (≈700–1,100 lines, web and phone together): *Withdraw* on
  the request line and the no-public-access report, the author's *Retract* on an alert, the 30-day
  confirmations on report and comment delete, `myAccessReports`, `PRIVACY.md`. Each is one button and one
  confirmation on a line already drawn; it can ship before the boards if the founder agrees (§9 Q3) and
  reviews the copy in the PR.
- §8.3 **B04-3 — the list and the hazard's actions on web** (≈2,500–3,500 lines): the profile section, the
  hazard card's block, Move and Change type, the "moved" line, the events. **Needs the boards** (§5).
- §8.4 **B04-4 — the phone** (≈1,500–2,200 lines): §6. Needs B04-1; uses the web's boards for intent.
  Closes with the EAS preview pass, the roadmap close (🟢) and the build's findings here.

Four PRs, each well under the ~5,000-line bound. If the founder answers Q3 "wait", §8.2 folds into §8.3 and
§8.4 and it is three.

---

## §9 — Questions for the founder

1. **Moving and retyping use the withdrawal's gate?** *Recommended: yes* — free while no other skater has
   said it's there and it isn't combined or a permanent feature — **with two riders**: (a) other skaters'
   earlier "healed" or "never there" votes stop counting toward the moved pin (kept on the record, never
   edited), because a "not here" said about the wrong spot must not take down the right one; (b) a hazard
   can't become a suggested crossing or the reverse. *What it changes:* "no" to (a) means a disputed pin
   can be withdrawn but not moved, so the author re-posts and loses the photos and link; "no" to the gate
   itself needs a rule for confirmations about a spot the pin no longer marks, which is a new decision.
2. **What the list shows.** *Recommended:* this season's items that can still be acted on, each with its
   actions or the reason there are none, then a folded group of this season's closed ones with their
   outcome; withdrawn items not at all. *What it changes:* "only what can be acted on" makes it shorter but
   leaves a confirmed hazard's author wondering where theirs went (the hostility the founder named);
   listing withdrawn items would show content the person chose to remove.
3. **Can the small in-place controls ship before the boards?** *Recommended: yes* — §8.2 is a button and a
   confirmation on lines already drawn, the copy comes to you in the PR, and the 30-day statement is owed
   now. *What it changes:* "no" folds §8.2 into the board-bound PRs and the retraction rules stay
   unreachable until the boards are done.
4. **Others see that a hazard moved?** *Recommended: yes*, one line on the hazard card only ("Moved by the
   person who reported it, 2 hours ago"). *What it changes:* "no" drops §3.5; a skater who saw the pin in
   one place and finds it in another gets no explanation.
5. **Phase shape:** *recommended* B04, a phase (four PRs across server, web and phone, and a decision),
   not a feature doc. *What it changes:* as a feature it would be `features/skater-contributions.md`, a
   deferred-register row instead of a roadmap entry, deleted when it ships.

Not asked, because the docs or the code answer it: bounties (already listed and cancelable on the profile);
a moderator's controls (the console's); the retracted alert's erasure (settled: erased at 30 days,
D248, and nothing here depends on it); the clock on a move (unchanged — the author's own "Still there"
already refreshes it).

---

## §10 — Phase mechanics

This doc is the phase doc; the ⚪ roadmap entry was written at scoping (2026-11-13), flips to 🟡 in B04-1
and 🟢 at the last merge. The build's findings go in a §11 here, not in the roadmap. Workstreams are §8.1–§8.4.
Each PR runs `/code-review xhigh --fix`, `pnpm check-types`, the suites (`packages/guards` uncached) and
lint before it opens.
