# The New Report flow on web, as built — capability inventory, 2026-12-28

Everything a signed-in skater can do in the web report sheet as it stood at `91f1727cc`, read from the code before its layout is iterated on, so that nothing is lost by accident. It also answers the founder's questions about the map-editing tools, sets out the minimum a post needs, and lists suspicions for the usability session to check. **Nothing here was run in a browser**: every statement is from reading, and line numbers are as of that commit.

**Paths are shortened.** `sheet/` is `apps/web/src/components/skater/sheet/`, `actions/` is `apps/web/src/components/skater/actions/`, `skater/` is `apps/web/src/components/skater/`, `lib/` is `apps/web/src/lib/`, `core/` is `packages/core/src/`, and `convex/` is `packages/convex/convex/`. A test is named by its file and its title; component tests sit beside the code they cover.

**Words used below.**

- *Phone* is the narrow layout: under 48 rem wide, or a touch screen under 31.25 rem tall (`sheet/sheetLayout.ts:12`). *Desktop* is everything else, tablets included.
- *The instrument* is the lake map in the sheet's left pane. A phone has none: it shows a small strip with the lake's outline, and opens a full-screen map when a question needs one (`sheet/PlacingFrame.tsx`).
- *Where mode* is the state in which a click on that map answers "where was this?" (`sheet/ConsoleMode.tsx:34-76`).

---

# Part 1 — What a skater can do

"No test found" means no unit test in the repo names the behavior. Storybook stories with play checks cover some of those; they were not counted as tests. Where a decision is blank, none is cited near the code.

## 1. Entering the flow

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 1 | Start a new report from the *New report* button in the top bar | `skater/SkaterTopBar.tsx:41` | Desktop and tablet only | `sheet/ReportSheetHost.test.tsx`: "leaves an in-app new sheet to the door that recorded it, and counts an edit" | |
| 2 | Start a new report from the phone's tab bar | `skater/phone/PhoneChrome.tsx:70` | Phone only | Same as row 1 | |
| 3 | Start on a lake from *Add a report* on its page | `skater/lake/LakePage.tsx:357` | Same | `sheet/ReportSheetHost.test.tsx`: "opens over the page from a landing with a lake, and counts it as the lake’s" | |
| 4 | Have the general *New report* start on the lake of the page being viewed (lake, report, hazard or bounty) | `sheet/newReportHere.ts:43` | Same | `sheet/newReportHere.test.tsx`: "starts on the lake of the report, hazard or bounty on screen" | |
| 5 | Open the sheet from a notification about a recorded skate | `skater/notificationRows.ts:107` | Same | `sheet/ReportSheetHost.test.tsx`: "opens the sheet on the skate over any skater page, and counts a recorded skate" | |
| 6 | Open the sheet from the email about a watch skate (`?postSkate=`), over any skater page | `sheet/ReportSheetHost.tsx:480`, `core/skateInvite.ts:121` | Same | Same as row 5 | |
| 7 | Be sent to the existing report when that skate is already posted | `sheet/watchSkateDoor.ts:150` | Same | `sheet/ReportSheetHost.test.tsx`: "goes to the report a skate is already posted on" | |
| 8 | Open the sheet from a typed or saved link, including the old `/post?body=` and `/post?edit=` | `sheet/sheetHostModel.ts:69` | Same | `sheet/ReportSheetHost.test.tsx`: "counts a bare landing as a deep link" | |
| 9 | When a draft about another lake is waiting, choose *Not now*, *Keep writing it*, or add this lake to it | `sheet/DraftQuestion.tsx:34` | Same | `sheet/ReportSheetHost.test.tsx`: "adds the lake as another stop on the same post, and opens on it" | D507 |
| 10 | Close the sheet while it is still loading | `sheet/ReportSheetHost.tsx:616` | Same | no test found | |
| 11 | Open their own posted report for editing | `skater/panels/OwnActions.tsx:39` | Same | `sheet/ReportSheet.test.tsx`: "reads as an edit, with Save changes" | |

These cover all seven values of the entry enum (`lib/analytics.ts:214`). Someone under 18 is told they can't post, in place of the form (`sheet/ReportSheet.tsx:507`); no test found for that message, though the server refuses separately (`convex/lib/reportWrite.ts:900`).

## 2. Which lake

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 12 | Search for a lake by name (two letters or more, up to six results) | `sheet/LakeNameSearch.tsx:57` | Phone puts this card first (`sheet/WhichLakeCards.tsx:166`) | `sheet/ReportSheet.test.tsx`: "picks the lake from the search, and the instrument takes its place" | |
| 13 | Work the search from the keyboard: `/` focuses, arrows move, Enter picks | `sheet/LakeNameSearch.tsx:45`, `:105` | A keyboard only | `sheet/sheetParts.test.tsx`: "/ focuses it; arrows move; Enter picks; a bay picks its lake" | |
| 14 | Pick a bay by name and get its lake | `sheet/LakeNameSearch.tsx:77` | Same | Same as row 13 | |
| 15 | Let a GPS file name the lake | `sheet/WhichLakeCards.tsx:85` | Same | `sheet/sheetSlotFills.test.tsx`: "seeds the lake and the times where the sheet is blank, never over an answer" | D239 |
| 16 | Let a watch skate name the lake | `sheet/WatchSkates.tsx:167` | Same | `sheet/WatchSkates.test.tsx`: "puts a postable skate on the Report: lake, times, track and the opened stamp" | |
| 17 | Let the photos' own places name the lake | `sheet/PhotoSorter.tsx:37` | Phone adds thumbnails and a *Find the lake* button (`sheet/WhichLakeCards.tsx:221`) | `sheet/ReportSheet.test.tsx`: "says photos that name no lake are in, points at the search, and takes their time once there is one" | |
| 18 | Change the lake of a report | `sheet/ReportSheet.tsx:473` | *Change* is phone only (single new report). Desktop removes the lake with the × on its tab | `sheet/ReportSheet.test.tsx`: "Change on a report nobody has touched goes straight to the search, and leaves it untouched" | |
| 19 | Add a second lake to the same post (up to ten reports) | `sheet/AnotherReport.tsx:107`, `core/post.ts:28` | Desktop: a plus by the tabs. Phone: *Another report* under the questions, then a plus by the tabs | `sheet/sheetSlotFills.test.tsx`: "the menu adds a Report and opens its tab, by keyboard" | |
| 20 | Add the same lake again for another time | `sheet/AnotherReport.tsx:94` | As row 19 | `sheet/sheetSlotFills.test.tsx`: "adds the same lake after the Report it is about, or a blank one for another lake" | |
| 21 | Switch between the post's reports by tab | `sheet/ReportSheet.tsx:991` | Phone shows tabs only once there are two | `sheet/ReportSheet.test.tsx`: "switches between the lakes of a Post by their tabs" | |
| 22 | Remove a report from the post, after a confirming question | `sheet/ReportSheet.tsx:1022`, `:641` | The × is larger on a phone | `sheet/ReportSheet.test.tsx`: "keeps a lake when the author thinks better of removing it" | |
| 23 | See how many of the ten sections are answered | `sheet/ReportSheet.tsx:1037` | Desktop: cells on the tab (times but no cells at tablet width). Phone: cells and "N of 10" in the foot | `sheet/ReportSheet.test.tsx`: "draws the instrument as its strip, the meter in the foot, and Change asks first" | D3 |

## 3. When, including the end time

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 24 | Pick the day, within the last seven | `sheet/DayCalendar.tsx`, `sheet/EndTimePanel.tsx:176` | Same | `sheet/sheetParts.test.tsx`: "opens two rows with only the last 7 days live, and picks one" | D199 |
| 25 | Pick when they got off, from half-hour chips | `sheet/EndTimePanel.tsx:211` | A touch device also gets a "now" chip | `sheet/sheetParts.test.tsx`: "on a desk, offers no \"now\" and preselects nothing — a few half hours and Another time" | D192 |
| 26 | Type an exact end time | `sheet/EndTimePanel.tsx:230` | Same | `sheet/sheetParts.test.tsx`: "Another time is a time-only input on the chosen day" | D192 |
| 27 | Reset the end and get the chips back | `sheet/EndTimePanel.tsx:207` | Same | `sheet/sheetParts.test.tsx`: "an end set off the chips collapses the row to the value, and Reset brings the chips back" | |
| 28 | Accept an end time already filled in from "now" or the last photo | `sheet/EndTimePanel.tsx:88` | Touch devices only | `sheet/sheetParts.test.tsx`: "under a finger, a photo’s own time wins over the guess, and never over the author" | |
| 29 | Be asked which day it was when reporting after dark | `sheet/EndTimePanel.tsx:199` | Same | `sheet/sheetParts.test.tsx`: "after dark, asks which day and when, and preselects nothing" | |
| 30 | Set the start from chips before the end | `sheet/EndTimePanel.tsx:342` | Same | `sheet/sheetParts.test.tsx`: "offers the half hours before the end as start chips, and one sets the start" | |
| 31 | Type a start time; its date is inferred | `sheet/EndTimePanel.tsx:359` | Same | `sheet/sheetParts.test.tsx`: "a typed start is time-only, its date inferred: a later clock reading is last night" | |
| 32 | Give a duration in minutes in place of a start | `sheet/EndTimePanel.tsx:387` | Same | no test found for typing one in the sheet | |
| 33 | Drag the start and end marks along the day's ruler | `sheet/Timeline.tsx:90` | Desktop only | `sheet/Timeline.test.tsx`: "waits an hour before the end, and dragging it places the start" | D192 |
| 34 | Click a half-hour tick on the ruler to set the end | `sheet/Timeline.tsx:254` | Desktop only | `sheet/Timeline.test.tsx`: "a tap on a ladder tick chooses that half hour as the end (D192)" | D192 |
| 35 | Move the ruler's marks by keyboard: arrows 1 minute, Page Up/Down 15, Home/End to the limits | `sheet/Timeline.tsx:124` | Desktop only | `sheet/Timeline.test.tsx`: "arrows step a minute, pages a quarter hour, Home and End go to the bounds — the label each step" | |
| 36 | See sunrise, sunset, photos and the day's other reports on the ruler | `sheet/Timeline.tsx:275`, `sheet/InstrumentPane.tsx:94` | Desktop only | `sheet/Timeline.test.tsx`: "shows the other Reports of the day as labeled spans" | |
| 37 | Have a track's exact times kept and locked | `sheet/EndTimePanel.tsx:187`, `:317` | Same | `sheet/Timeline.test.tsx`: "a track’s end is exact and does not drag" | |

## 4. Tracks from a GPX file

All behind the `gpx-import` flag (D240); with it off the card reads *Coming soon* (`sheet/WhichLakeCards.tsx:85`).

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 38 | Choose a GPX file | `sheet/GpxImport.tsx:440` | Same | `sheet/sheetSlotFills.test.tsx`: "reads, thins and ingests a picked file, then lands the track on the Report" | D239 |
| 39 | Drop a GPX file on the card | `sheet/GpxImport.tsx:398` | A mouse only, in practice | `sheet/sheetSlotFills.test.tsx`: "takes files dropped on its words" | D239 |
| 40 | Give several files at once and get a report for each | `sheet/GpxImport.tsx:193` | Same | `sheet/sheetSlotFills.test.tsx`: "starts a Report for each file past the first, when several are given at once" | |
| 41 | Add a track after the lake is chosen | `sheet/AddTrack.tsx`, `sheet/GpxImport.tsx:426` | Desktop: on the lake pane. Phone: in the strip | `sheet/ReportSheet.test.tsx`: "before the lake, on its card; after the lake, on the instrument" | |
| 42 | Give a track that doesn't fit this report its own report, automatically | `sheet/trackReport.ts:84` | Same | `sheet/sheetSlotFills.test.tsx`: "starts one for a track on another lake, and leaves the report it was given to alone" | |
| 43 | Be told in a toast why a file was refused, or that it is already on the post | `sheet/GpxImport.tsx:51` | Same | `sheet/sheetSlotFills.test.tsx`: "says what was wrong with the file, or what the server refused, in a toast and nowhere else" | D268 |
| 44 | See the track on the lake | `sheet/InstrumentMapCanvas.tsx:81` | Desktop only | `sheet/InstrumentPane.test.tsx`: "draws the linked track" | |
| 45 | Have photos placed along the track by their times | `sheet/usePlaceAlongTracks.ts` | Same | `sheet/usePlaceAlongTracks.test.ts`: "places the photos once the track and the outline are both here" | D478 |

There is no way to trim or edit a track, and none was found to take one off a report short of removing the report.

## 5. Tracks from a Garmin watch

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 46 | See recorded skates not yet reported, each with a small map, and press *Start* | `sheet/WatchSkatesList.tsx:82` | Same | `sheet/WatchSkates.test.tsx`: "lists the skates in the server’s order: Start for each, solid on the first, no delete" | |
| 47 | Connect a watch from the sheet, through an explainer | `sheet/WatchConnect.tsx:75` | Same | `sheet/WatchSkates.test.tsx`: "prompts someone who can connect, through Settings’ explainer to the maker’s sign-in" | |
| 48 | Add a watch skate after the lake is chosen, from a popover list | `sheet/WatchSkates.tsx:229` | Desktop: on the lake pane. Phone: in the strip | `sheet/WatchSkates.test.tsx`: "puts a skate that fits on this Report, and the link goes with it" | |
| 49 | Give a skate that doesn't fit its own report, automatically | `sheet/WatchSkates.tsx:85` | Same | `sheet/WatchSkates.test.tsx`: "gives a skate that doesn’t fit the Report one of its own, leaves that one alone, and says so" | |
| 50 | Use a skate recorded without a track for its lake and times alone | `sheet/watchSkateDoor.ts` | Same | `sheet/watchSkateDoor.test.tsx`: "brings the lake and times alone for a skate kept without a track: nothing to place along" | |
| 51 | See the watch named beside the lake | `sheet/InstrumentPane.tsx:293` | Desktop only | `sheet/InstrumentPane.test.tsx`: "names the watch beside the lake for a skate from a watch, in the maker’s own spelling" | |

## 6. How it was, and how they saw it

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 52 | Rate the skate, one chip | `sheet/ReportPanels.tsx:148` | Same | `skater/thinIce/thinIceSheet.test.tsx`: "leaves How was it? alone: a thin skate can be Great" | D190 |
| 53 | Say who it would suit | `sheet/ReportPanels.tsx:186` | Same | `sheet/AccidentPanel.test.tsx`: "can’t be Beginner-friendly, and says why; any other answer goes on and comes off" | D190, D502 |
| 54 | Say how they saw it: on the ice, from shore and so on | `sheet/ReportPanels.tsx:245` | Same | `sheet/ObservedFromPanel.test.tsx`: "from shore: any sighting, no where asked for" | D191 |
| 55 | Report a sighting of open water or thin ice | `sheet/ReportPanels.tsx:305` | Same | Same as row 54 | D210 |
| 56 | Say where a sighting from the ice was (required) | `sheet/ReportPanels.tsx:308` | Phone opens a map only when asked | `sheet/ObservedFromPanel.test.tsx`: "from the ice: asks for the part not skated, opens the where at once, and posts once it has one" | D210 |
| 57 | Give a sighting more than one place | `sheet/WhereCards.tsx:167` | Same | `sheet/ObservedFromPanel.test.tsx`: "a second place for the same sighting, and the pin it makes said aloud (Greptile P1/P2 on #82)" | |

## 7. Thickness readings

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 58 | Give one quick thickness band | `sheet/ThicknessPanel.tsx:163` | Same | `sheet/ThicknessPanel.test.tsx`: "takes a quick band, toggles it off, and asks for a scope only once there is a figure" | D195 |
| 59 | Say *Didn't check* | `sheet/ThicknessPanel.tsx:172` | Same | `sheet/ThicknessPanel.test.tsx`: "closes a blank editor on Didn’t check" | D195 |
| 60 | Say what the figure covers | `sheet/ThicknessPanel.tsx:187` | Same | Same as row 58 | D195 |
| 61 | Say whether the ice held them, on the band | `sheet/ThicknessPanel.tsx:206` | Same | `sheet/ThicknessPanel.test.tsx`: "asks a quick band whether it held them, takes it back, and keeps it when the band is corrected" | D502 |
| 62 | Add a measured reading in inches | `sheet/ThicknessPanel.tsx:268` | Same | `sheet/ThicknessPanel.test.tsx`: "records a measurement in inches, the method, and the skater’s own word" | D195 |
| 63 | Give a range, either end alone allowed | `sheet/ThicknessPanel.tsx:464` | Same | `sheet/ThicknessPanel.test.tsx`: "takes a range with either end alone, and a poke count with a guess" | |
| 64 | Give a count of pole pokes, with a guess in inches | `sheet/ThicknessPanel.tsx:489` | Same | Same as row 63 | |
| 65 | Say how it was measured | `sheet/ThicknessPanel.tsx:515` | Same | Same as row 62 | |
| 66 | Add a spot that held or didn't, without a number | `sheet/ThicknessPanel.tsx:271` | Same | `sheet/ThicknessPanel.test.tsx`: "adds a spot with no number: whether it held, and where" | D502 |
| 67 | Say where a reading was taken: sector, part, landmark or a map point | `sheet/ThicknessPanel.tsx:112` | Desktop clicks the lake at once; phone opens a map from a chip | `sheet/ThicknessPanel.test.tsx`: "keeps one where question open, moves it between readings, and closes it with its reading" | |
| 68 | Change any figure of a reading already added | `sheet/ThicknessPanel.tsx:219` | Same | `sheet/ThicknessPanel.test.tsx`: "opens a stored figure to the hundredth, so a quarter inch survives an edit" | |
| 69 | Remove one reading | `sheet/ThicknessPanel.tsx:447` | Same | `sheet/ThicknessPanel.test.tsx`: "settles one reading and opens the next; Remove drops a stored one and closes a blank one" | |

## 8. Hazards

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 70 | Open the hazard sheet over the report | `sheet/HazardsPanel.tsx:181` | Phone fills the screen, map above the questions | `sheet/sheetParts.test.tsx`: "opens the mounted flow over the report and records where it started" | |
| 71 | Choose what the hazard is | `actions/HazardFlowView.tsx:400` | Same | `actions/HazardFlow.test.tsx`: "places on one click, and posts the type, primitive and photo count" | D51 |
| 72 | Change the kind, keeping what was placed (a line may shrink to its first point; see Part 2) | `actions/HazardFlowView.tsx:186` | Same | `actions/hazardFlowModel.test.ts`: "a retype keeps what was placed" | |
| 73 | Choose how to draw it: spot, line, area, or along the shore | `actions/HazardFlowView.tsx:458` | Same | `actions/HazardFlow.test.tsx`: "a type, a way to draw and Cancel are all reachable and pressable from the keys" | D51 |
| 74 | Place a spot | `actions/hazardFlowModel.ts:299` | Same | `actions/hazardFlowModel.test.ts`: "a spot takes one click and the mode ends" | D51 |
| 75 | Move a placed spot (*Move on map*, then a click) | `actions/HazardFlowView.tsx:529` | Same | no test found | |
| 76 | Trace a line, undo its last point, and carry on | `actions/hazardFlowModel.ts:304`, `:328` | On a phone Undo and Done take over the foot | `actions/HazardFlow.test.tsx`: "a line: clicks append, undo steps back, Done leaves by a click" | |
| 77 | Draw an area by its corners, undo the last corner, and close it | `lib/polygonDraw.ts:400` | As row 76 | `actions/HazardFlow.test.tsx`: "an area: the drawing tool owns the map, its corners land, Done takes it off" | D51 |
| 78 | Drag the corners of a finished area, or add one at a midpoint | `lib/polygonDraw.ts:286` | Same | `lib/polygonDraw.engine.test.ts`: "can be dragged as soon as it closes, without a press on the shape first" (dragging only; none found for midpoints) | D51 |
| 79 | Mark a stretch of shore with two clicks, and flip which way round it goes | `actions/HazardFlowView.tsx:522` | Same | `actions/HazardFlow.test.tsx`: "along the shore: two clicks, then the toggle flips between the two ways round" | |
| 80 | Set the size, width or give, by a stepper | `actions/HazardFlowView.tsx:610` | Same | `actions/hazardFlowModel.test.ts`: "steps the draft’s own size" | |
| 81 | Add a note to the hazard | `actions/HazardFlowView.tsx:227` | Same | `sheet/StackedHazard.test.tsx`: "keeps every answer: the kind, the spot, its size, the words and the photo" | |
| 82 | Add and remove photos on the hazard | `actions/HazardFlowView.tsx:667` | Same | `actions/HazardFlow.test.tsx`: "uploads photos at Post and sends no location with them" (adding only) | |
| 83 | Say a nearby hazard is the same one, or file a separate one | `actions/HazardFlowView.tsx:155`, `:164` | Same | `actions/HazardFlow.test.tsx`: "confirming the one already here records that, not a second pin" | D80 |
| 84 | Post the hazard at once, before the report | `actions/HazardFlow.tsx:251` | Same | `sheet/sheetSlotFills.test.tsx`: "a hazard filed from a Report rides on it; a nearby one confirmed does not" | |
| 85 | Leave a hazard unfinished and finish it later | `sheet/HazardsPanel.tsx:175` | Same | `sheet/HazardsPanel.test.tsx`: "says it won’t go with the report, and the way back into it" | |
| 86 | Discard a hazard they are drawing, after a question | `actions/HazardFlow.tsx:413` | Same | `actions/HazardFlow.test.tsx`: "Cancel asks before it throws a drawing and a note away" | |
| 87 | Choose which of their own recent hazards go with the report | `sheet/HazardsPanel.tsx:188` | Same; new reports only, and only once an end time is set | `apps/web/src/components/HazardBundlePrompt.test.tsx`: "drops just the one the author unchecks" | D55 |
| 88 | Say whether other people's nearby hazards are still there (nearest eight) | `sheet/HazardsPanel.tsx:205` | Phone adds words for where each is | `sheet/HazardsPanel.test.tsx`: "files the answer the skater gives, and only that" | D52 |
| 89 | Look at one of those hazards on the map | `sheet/HazardsPanel.tsx:231` | Phone only; desktop always shows them on the lake | `sheet/HazardsPanel.test.tsx`: "on a phone, says where each one is, never how it is, and opens the lake on it" | |

## 9. Thin ice, and someone going through

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 90 | Answer three optional questions when a figure is under 2 inches: how far it reached, gear, company | `sheet/ThinIceQuestions.tsx:25` | Same | `skater/thinIce/thinIceSheet.test.tsx`: "go with the report, take back one at a time, and leave nothing behind" | D502 |
| 91 | Say someone went through, and take it back | `sheet/AccidentPanel.tsx:80`, `:175` | Same | `sheet/AccidentPanel.test.tsx`: "is one quiet row, and Add opens the section with the keyboard in it" | D503 |
| 92 | Say who (the one answer it needs) | `sheet/AccidentPanel.tsx:195` | Same | `sheet/AccidentPanel.test.tsx`: "takes both, asks nobody for a name, and lets each go again" | D503 |
| 93 | Say when it happened, or *Not sure* | `sheet/AccidentPanel.tsx:334` | Same | `sheet/AccidentPanel.test.tsx`: "asks for a clock alone, and reads the day from when they got off" | D503 |
| 94 | Say how everyone is | `sheet/AccidentPanel.tsx:223` | Same | `sheet/AccidentPanel.test.tsx`: "asks how everyone is, says who sees it, and lets it be taken back" | D503 |
| 95 | Mark the spot, move it, or put it on the map right away | `sheet/AccidentPanel.tsx:392`, `sheet/AccidentSpotFrame.tsx:42` | Desktop: a frame with *Done*. Phone: full-screen map | `sheet/ReportSheet.test.tsx`: "the spot can go up from the question, and the report then carries that pin" | D503, D508 |
| 96 | Say why it was weak, how they got out, who helped, and add words | `sheet/AccidentPanel.tsx` | Same | `sheet/AccidentPanel.test.tsx`: "takes the reasons, the way out and the words, an emptied box being no answer" | D503 |
| 97 | At Post, for the gravest answers, choose *Keep writing*, *Post it now* or *Save it for later* | `sheet/AccidentWaitDialog.tsx:21` | Same | `sheet/ReportSheet.test.tsx`: "for the hardest answer asks once at Post, and Post it now posts" | D503 |

## 10. Surface and conditions

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 98 | Pick kinds of ice and what the surface was like, several of each | `sheet/ReportPanels.tsx:409` | Same | `sheet/ReportSheet.test.tsx`: "folds Ice and surface to the board’s row, the whole list under More (5.9)" | D193 |
| 99 | Show the full list, or fewer | `sheet/ReportPanels.tsx:392` | Same | Same as row 98 | D193 |
| 100 | See what others recently said as faint chips, and click to agree | `sheet/ReportPanels.tsx:691` | Same | `sheet/SheetChip.test.tsx`: "a ghost reads as suggested and is not pressed" | D188 |
| 101 | Say where on the lake each chip was true, one card at a time, or skip | `sheet/WhereCards.tsx` | Desktop clicks the lake; phone opens a map from a chip | `sheet/WhereCards.test.tsx`: "Skip moves to the next card, in any order; the mode follows" | |
| 102 | Say how much of the lake a chip covered | `sheet/WherePicker.tsx:111` | Same | no test found | |
| 103 | Choose a compass sector, by chip or by the ring | `sheet/WhereCards.tsx`, `sheet/InstrumentOverlay.tsx:325` | The ring is on the desktop map and the phone's full-screen one | `sheet/instrumentWiring.test.tsx`: "where: the ring around the lake, the chip’s sector lit and washed, an arc takes a click" | |
| 104 | Choose a bay | `sheet/WherePicker.tsx:123` | Chips only on both | no test found for the bay chips | |
| 105 | Choose a part of the lake (shore, middle, and the head or mouth of a bay) | `sheet/WherePicker.tsx:149` | Same | no test found | |
| 106 | Choose a named place, or search the rest | `sheet/WherePicker.tsx:161` | Same | `sheet/WherePicker.test.tsx`: "offers the most prominent as chips, and the rest behind a search" | D202 |
| 107 | Choose a point on the water | `sheet/WherePicker.tsx:178` | Desktop: click the lake. Phone: chip, tap, *Done* | `sheet/instrumentModes.test.ts`: "places a point from inside the ring" | |
| 108 | Name a spot, which is proposed to the moderators | `sheet/WherePicker.tsx:218` | Same | `sheet/WherePicker.test.tsx`: "a tapped spot no landmark answers to can be named, and says the name will be proposed" | D202 |
| 109 | Reject the place name the app matched, and use their own | `sheet/WherePicker.tsx:205` | Same | `sheet/WherePicker.test.tsx`: "can be let go of, and named something else" | D202 |
| 110 | Say how much snow covered the ice | `sheet/ReportPanels.tsx:554` | Same | no test found | D194 |
| 111 | Say how much the snow slowed them | `sheet/ReportPanels.tsx:585` | Same | no test found | D194 |
| 112 | Say whether it had drifted | `sheet/ReportPanels.tsx:596` | Same | no test found | D194 |
| 113 | Say how deep, from *A dusting* to 12 inches | `sheet/ReportPanels.tsx:604` | Same | no test found | D194 |
| 114 | Say there was a plowed path | `sheet/ReportPanels.tsx:634` | Same | no test found | D194 |
| 115 | Fold and unfold any section, by keyboard too | `sheet/SheetPanel.tsx` | Same | `sheet/ReportSheet.test.tsx`: "folds and unfolds a question from its row, by keyboard too" | |

## 11. Access and parking

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 116 | Choose a known launch as the put-in | `sheet/AccessPanel.tsx:199` | Desktop lists the nearest four (`sheet/AccessPanel.tsx:27`); phone lists all | `sheet/AccessPanel.test.tsx`: "choosing a launch stores its id and its coordinate as the report’s point" | D197 |
| 117 | Set a put-in elsewhere on the shore, on the map | `sheet/instrumentPick.ts:94`, `sheet/AccessPanel.tsx:228` | Desktop: click the lake. Phone: *Choose on the map* | `sheet/instrumentModes.test.ts`: "a put-in is on the shore, and nowhere near the lake is refused in words (D508)" | D508 |
| 118 | Clear the put-in | `sheet/AccessPanel.tsx:199` | Same | `sheet/AccessPanel.test.tsx`: "un-choosing the launch un-places the pin it placed" | |
| 119 | Choose where they parked | `sheet/AccessPanel.tsx:244` | Phone can also choose on a map when there are two lots or more | `sheet/AccessPanel.test.tsx`: "two lots of one name are chosen on the map, and say where they are when they can" | D197 |
| 120 | Hover a launch or lot chip to light it on the lake | `sheet/AccessPanel.tsx:352` | Desktop only | `sheet/AccessPanel.test.tsx`: "a hovered lot lights its own pin, with no question open, and lets go on leaving" | |
| 121 | Report the access conditions | `sheet/AccessPanel.tsx:268` | Same; new reports only | `sheet/AccessPanel.test.tsx`: "are offered only once a put-in or a lot is chosen" | D198 |
| 122 | Add a one-line note to those conditions | `sheet/AccessPanel.tsx:268` | Same; new reports only | `sheet/AccessPanel.test.tsx`: "the one-line note appears only once a condition is chosen" | D198 |
| 123 | Keep the put-in off the public report | `sheet/AccessPanel.tsx:327` | Same | `sheet/AccessPanel.test.tsx`: "is a checkbox, checked by default, that turns the put-in off and back on" | |

## 12. Photos

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 124 | Add photos from the device (100 per report, 300 per post) | `sheet/SheetWords.tsx:295`, `core/report.ts:233`, `core/post.ts:35` | Same | `sheet/sheetParts.test.tsx`: "adds photos from the device and counts them" | |
| 125 | Drop photos on the sheet | `sheet/WhichLakeCards.tsx:302` | A mouse only, in practice | `sheet/sheetParts.test.tsx`: "takes dropped photos, and a dragged-over zone says so" | |
| 126 | Bring photos from Google Photos, and cancel while waiting | `sheet/GooglePhotos.tsx:194`, `:252` | Same | `sheet/sheetSlotFills.test.tsx`: "waits on Google’s window with a Cancel, then brings the picks over and counts them" | D207 |
| 127 | Have a pile of photos sorted into a report per lake and day | `sheet/PhotoSorter.tsx:67`, `sheet/photoSort.ts` | Same | `sheet/sheetSlotFills.test.tsx`: "looks the pool’s places up, opens a tab per lake and day, and says so" | D240 |
| 128 | Move a photo to another report | `sheet/PhotoTileMenu.tsx:131` | Same; new reports only | `sheet/sheetSlotFills.test.tsx`: "lists the lakes by tab and moves the photo to the one chosen" | |
| 129 | Place a photo on the lake, or move it | `sheet/PhotoTileMenu.tsx:151` | Desktop: one click and done. Phone: tap, then *Done* | `sheet/sheetSlotFills.test.tsx`: "on a phone, places it through the map that opens over the sheet" | D478 |
| 130 | Take a photo off the map and keep it on the report | `sheet/PhotoTileMenu.tsx:159` | Same | `sheet/sheetSlotFills.test.tsx`: "takes a placed photo off the map, keeping it on the report" | |
| 131 | Turn a photo into a hazard | `sheet/PhotoTileMenu.tsx:168` | Same | `sheet/sheetSlotFills.test.tsx`: "opens a hazard over the report with the photo; filed, the photo goes with it" | |
| 132 | Leave a photo out | `sheet/PhotoTileMenu.tsx:176` | Same | `sheet/sheetSlotFills.test.tsx`: "leaves it out" | |

No way was found to reorder photos or caption one.

## 13. Words

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 133 | Write a title, or leave the suggested one as a hint | `sheet/SheetWords.tsx:69` | Same | `sheet/sheetParts.test.tsx`: "names the report’s own lake, and its day there once that’s known" | D186 |
| 134 | Write the story, in a box that grows | `sheet/SheetWords.tsx:79` | Same | `sheet/sheetParts.test.tsx`: "writes the title and the story into the Post, and keeps them out of analytics" | D186 |
| 135 | Write one line for the lake's own page | `sheet/ReportPanels.tsx:653` | Same | no test found | D186 |
| 136 | Turn a thin figure written in the story into an estimate, or dismiss the offer | `sheet/WritingNudges.tsx:107`, `:163` | Same | `skater/thinIce/thinIceSheet.test.tsx`: "offers a thin figure as an estimate, which brings the questions under 2″ with it" | D502 |

## 14. Weather

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 137 | See the archived weather for the hours they were out | `sheet/WeatherBand.tsx:70` | Desktop: a card per hour and a line. Phone: the line only | `sheet/WeatherBand.test.tsx`: "draws one card per hour the skate touched and says what the weather did" | |
| 138 | Correct it: air, wind, direction, sky, precipitation | `sheet/WeatherCorrection.tsx:23` | Same | `sheet/keptParts.test.tsx`: "starts from the archive’s hour and stores what the author saw, as theirs" | |

No way was found to put the archive's figures back after a correction.

## 15. Drafts, leaving and resuming

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 139 | Have the draft saved on the device as they go, and see that it is | `sheet/ReportSheet.tsx:468` | Same | `sheet/ReportSheetHost.test.tsx`: "lands back on the draft a reload left, and says so" | |
| 140 | Close and be asked: keep writing, discard, or keep the draft | `sheet/KeepDraftDialog.tsx:21` | Same | `sheet/ReportSheetHost.test.tsx`: "Keep draft closes it, and the next open has it back" | |
| 141 | Cancel from the foot, with a question if anything was written | `sheet/ReportSheet.tsx:432` | Same | `sheet/ReportSheet.test.tsx`: "Cancel on a touched sheet asks first: Keep writing stays, Leave discards" | |
| 142 | Leave with Esc | `sheet/ReportSheetHost.tsx:572` | A keyboard only | `sheet/ReportSheetHost.test.tsx`: "Escape closes the sheet" | |
| 143 | Use the browser's Back to close what is on top, one layer at a time | `sheet/ReportSheetHost.tsx:214` | Same | `sheet/ReportSheetHost.test.tsx`: "Back closes what is open over the sheet, one at a time, before it means leave" | |
| 144 | Be warned before a reload that would lose photos or a file on its way | `sheet/ReportSheetHost.tsx:319` | Same | `sheet/ReportSheetHost.test.tsx`: "asks before the page goes with photos this browser couldn’t keep, but not to close over them" | |
| 145 | Be told how many photos a restore could not bring back, and dismiss the notice | `sheet/ReportSheet.tsx:1136` | Same | `sheet/ReportSheet.test.tsx`: "says what a restore could not keep, and lets the author dismiss it" | |

## 16. Posting, refusals and retries

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 146 | Post everything at once | `sheet/ReportSheet.tsx:361` | Same | `sheet/ReportSheet.test.tsx`: "fades everything while posting, the tab included, then hands over the posted report" | |
| 147 | Be shown what is missing: sections open, the tab switches, focus moves there | `sheet/ReportSheet.tsx:367`, `sheet/firstGap.ts` | Same | `sheet/ReportSheet.test.tsx`: "goes to the report that needs it, on its own tab" | |
| 148 | At Post, finish an unfinished hazard or post without it | `sheet/UnfinishedHazardDialog.tsx` | Same | `sheet/ReportSheet.test.tsx`: "asks at Post, and posts without it when told to, the hazard kept" | |
| 149 | Try again after a failure, without uploading photos twice | `sheet/ReportSheet.tsx:425`, `lib/sheetActions.ts` | Same | `lib/sheetActions.test.ts`: "a retry resumes from the failed attempt — the photo that landed is not uploaded twice" | |
| 150 | Try again when an answer never came, without posting twice | `sheet/ReportSheet.tsx:1128` | Same | `sheet/ReportSheet.test.tsx`: "a Post sent with no answer says it may be up, takes no change, and offers Try again" | |
| 151 | Keep writing offline; Post waits | `sheet/ReportSheet.tsx:1257` | Same | `sheet/ReportSheet.test.tsx`: "offline, the sheet keeps working and the Post waits" | |
| 152 | Have a failed post go out by itself on reconnecting, or when a limit clears | `lib/sheetReconnect.ts:34` | Same | `lib/sheetReconnect.test.ts`: "sends itself a little after the window the refusal named, and not before" | |
| 153 | Wait at Post while a track file is still arriving | `sheet/ReportSheet.tsx:362` | Same | `sheet/ReportSheet.test.tsx`: "is busy while a file given to the Post is on its way, and comes back once it’s in or refused" | |

## 17. Sharing after posting

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 154 | Tick *Also share* to send the post to their groups, ten minutes after it goes up | `sheet/SheetShare.tsx:30` | Same | `sheet/ReportSheet.test.tsx`: "one unticked box; ticked, Post reads Post and share and the post carries it" | |
| 155 | Share from the posted report | `skater/panels/GroupShare.tsx:72` | Same | `skater/panels/GroupShare.test.tsx`: "offers the share" (title begins so) | |
| 156 | Cancel a share during its ten minutes | `skater/panels/GroupShare.tsx:72` | Same | `skater/panels/GroupShare.test.tsx`: "waiting: when it goes, the time left, and a cancel while it can still land" | |

## 18. Editing a posted report

| # | What the skater can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 157 | Change any answer and *Save changes* (dead until something changes) | `sheet/ReportSheet.tsx:401`, `:1257` | Same | `sheet/ReportSheet.test.tsx`: "saves an edit and hands over the report" | |
| 158 | Remove a photo already on the report | `sheet/SheetWords.tsx:444` | Same | `sheet/sheetParts.test.tsx`: "removes a kept photo from an edit, by its own button" | |
| 159 | Add new photos | `sheet/SheetWords.tsx:295` | Same | `sheet/sheetParts.test.tsx`: "in an edit, adds new photos to the Report and removes one again" | |
| 160 | Add where someone went through | `sheet/ReportSheet.tsx:404` | Same | `sheet/ReportSheet.test.tsx`: "puts a spot added now on the map, and gives the report that pin" | D503 |
| 161 | Delete the report | `skater/panels/OwnActions.tsx:31` | Same | `skater/panels/ReportPanel.test.tsx`: "gives the author edit and a delete that asks, then arms red, then acts" | |

**Not offered on an edit:** reporting a new hazard and choosing own hazards (`sheet/HazardsPanel.tsx:181`), access conditions (`sheet/AccessPanel.tsx:268`), adding a track (`sheet/AddTrack.tsx`), another report, and the photo menu on photos already posted, so those can't be placed, moved or unplaced.

---

# Part 2 — The map tools

## 1. Thickness readings

| Question | Answer | As coded |
|---|---|---|
| Place one on the map | **Yes** | Desktop: `+ A measurement`, type the figure, *Choose on the lake*, click the water (`sheet/ThicknessPanel.tsx:268`, `:314`). A reading starts from the panel; a click on the bare map does nothing (`sheet/instrumentPick.ts:77`). Phone adds two taps: *A point on the lake* opens the full-screen map, and *Done* keeps the answer (`sheet/WherePicker.tsx:178`, `sheet/PlacingFrame.tsx:212`) |
| Place several in a row without re-entering a mode | **No** | Each reading repeats all of it: 3 clicks plus typing on desktop, 5 taps plus typing on a phone. `+ A measurement` opens a blank editor, not its where (`sheet/ThicknessPanel.tsx:67`), and only one where question is open at a time (`:98`). While it is open, another click on the water **moves the same reading** |
| Set or change the number | **Yes, typed only** | A decimal box in inches, no stepper and no unit choice (`sheet/ThicknessPanel.tsx:452`). Ranges and poke counts are typed too (`:464`, `:489`). Added readings stay editable in place (`:219`) |
| Move a reading by dragging | **No** | Nothing on the instrument drags. To move one, open its where again and click elsewhere; the new point replaces the old |
| See all placed readings on the map | **No** | The map is not given readings at all (`sheet/instrumentFeatures.ts:29`). Only the point of the open question is drawn (`sheet/InstrumentOverlay.tsx:393`), so it disappears when the question closes |
| Delete one | **Yes** | *Remove* on its editor: one click, no question asked (`sheet/ThicknessPanel.tsx:447`). Not from the map |
| Undo the last action | **No** | No undo exists for readings, and a removed one can't be brought back |
| Limit on count | **50, found out at Post** | `REPORT_MAX_READINGS` (`core/report.ts:230`) is checked by the validator; the panel does not stop at 50 |
| Keyboard | **Partial** | Everything but a map point: sectors, bays, parts and named places are chips. No key handler was found that places a point |

Mouse and touch behave alike apart from the phone's extra full-screen step.

## 2. Hazards: what can be drawn

| Shape | How it is drawn | Its size |
|---|---|---|
| Spot (a circle) | One click; the mode then ends (`actions/hazardFlowModel.ts:299`) | Radius 5 to 400 m in seven steps, shown in feet (`core/hazardDraft.ts:60`) |
| Line | A click per point, then *Done* (`actions/hazardFlowModel.ts:304`) | Width 2 to 60 m in seven steps (`core/hazardDraft.ts:67`) |
| Area | A click per corner; close by clicking the first or last corner, or *Done* from three corners (`lib/polygonDraw.ts:271`, `actions/hazardFlowModel.ts:240`) | Its corners, plus a margin stepper |
| Along the shore | Two clicks near the shore; the band between is worked out, and can be flipped (`actions/HazardFlowView.tsx:522`). Two hazard kinds only | A width stepper |

Every kind offers a spot, a line and an area; only the two shore-shaped kinds add the shore (`actions/hazardFlowModel.ts:91-95`). A press off the lake is refused in a toast (D508).

## 3. Hazards: editing while drawing and after

| Question | Spot | Line | Area | Along the shore |
|---|---|---|---|---|
| Undo the last click without losing the hazard | **No undo.** Re-place instead | **Yes.** *Undo point*, repeatable to empty (`actions/HazardFlowView.tsx:568`, `core/hazardDraft.ts:181`) | **Yes while open.** *Undo corner* (`lib/polygonDraw.ts:400`). **No once closed** | **No.** *Pick a different stretch* starts it over (`actions/hazardFlowModel.ts:212`) |
| Change location after the first draw | **Yes, by re-clicking.** *Move on map*, one click; no drag (`actions/HazardFlowView.tsx:529`) | **No**, except by undoing and retracing | **Partial.** Corner by corner; dragging the whole shape is turned off (`lib/polygonDraw.ts:284`) | **Restart only** |
| Move a vertex | n/a | **No** | **Yes.** Drag, mouse or touch; live as soon as it closes, or after *Adjust corners* | **No** |
| Add a vertex | n/a | **Partial.** Only at the end, by *Keep tracing* | **Yes.** Drag a midpoint (`lib/polygonDraw.ts:286`) | **No** |
| Remove a vertex | n/a | **Partial.** Only the last | **Partial.** Mouse right-click only, by the drawing library's default, and only with four corners or more. Nothing on screen says so, and there appears to be no touch way | **No** |
| Resize | **Yes.** Stepper (`actions/HazardFlowView.tsx:610`) | **Width only** | **Margin** by stepper, shape by corners | **Width only** |

| Question | Answer | As coded |
|---|---|---|
| Change its kind before posting | **Yes, with losses** | The × by the kind goes back to the list. A spot or an area keeps its place. **A line changed to a kind that is normally a spot becomes a spot on its first point**, and the rest of the line is gone; a shore band is thrown away (`actions/hazardFlowModel.ts:174`, `core/hazardDraft.ts:152`). The size goes back to the new kind's default |
| Change its details before posting | **Yes** | Note, photos and size stay editable until *Post hazard* |
| Change anything **after** *Post hazard* | **No** | The hazard is live at once, separately from the report (`actions/HazardFlow.tsx:251`). No function to move or edit it was found for its author. The server can withdraw one that nobody else has confirmed (`convex/hazardWithdrawal.ts:123`), but **nothing on web calls it** |
| Delete one without affecting others | **Partial** | Before posting, yes: there is one draft per lake. Afterwards it can be left off the report by unticking it, but it stays on the map (`sheet/HazardsPanel.tsx:188`) |
| Add several in a row | **Yes, starting over each time** | The hazard sheet closes after each one (`sheet/StackedHazard.tsx:75`). Each more costs: a spot, 4 clicks (*Report a new hazard*, kind, map, *Post hazard*); a line, 3 plus its points; an area, 3 plus its corners and the closing click. Add 1 if a nearby hazard is found, and 1 for *Done* on a phone's line. Up to 25 per report (`convex/hazards.ts:123`) |
| What happens to an unfinished one | **Kept** | Close, Esc and Back keep it on the device, one per lake (`apps/web/src/stores/hazardDraftStore.ts:237`); photos on it are lost by a reload. The report notes it, and Post asks about it (`sheet/UnfinishedHazardDialog.tsx`). *Cancel* discards it, asking first if there is work in it (`actions/HazardFlow.tsx:413`) |
| Keyboard | **Partial** | Kinds, shapes, steppers, Undo and Done are reachable; no key places a point. Esc puts the drawing down and keeps it; a second Esc leaves (`actions/HazardFlow.tsx:107`) |

## 4. Everything else on the map

| Topic | Answer | As coded |
|---|---|---|
| Photo pins | **Placed by click, never dragged** | Tile menu, *place*, one click (desktop leaves the mode by itself, `sheet/PhotoTileMenu.tsx:80`). Moving repeats it. The click isn't checked against the lake (`sheet/instrumentPick.ts:111`) |
| Put-in | **By click, with snapping** | Snaps to a launch or lot within 14 px by mouse and 22 px by touch (`sheet/instrumentPick.ts:34`, `:37`), else to the shore |
| Accident spot | **By click; another click moves it** | `sheet/AccidentSpotFrame.tsx:42`; no size, no drag |
| Track | **Display only** | A dashed line on desktop (`sheet/InstrumentMapCanvas.tsx:81`); no trimming |
| Pan and zoom while placing or drawing | **Yes** | The map's own drag, wheel and pinch stay on; rotation and pitch are off (`lib/mapCanvas.ts:390`). Placing listens for the map's click, which a drag does not produce. The area tool also calls off a corner when a second finger lands (`lib/polygonDraw.ts:144-193`; `lib/polygonDraw.map.test.ts`: "calls off the corner the first was dragging, and puts it back"). Whether a fast touch gesture ever drops a stray point needs a device |
| Zoom buttons | **Phone placing map only** | `sheet/PlacingFrame.tsx:294`. None on the desktop instrument (`sheet/InstrumentMapCanvas.tsx:65`) or either hazard map |
| Precision aids | **Few** | Put-in snapping, naming a point after a nearby landmark, and refusing a corner that would cross the shape (`lib/polygonDraw.ts:255`). No crosshair, magnifier or coordinates |
| Hit sizes | | Area corners and closing: 40 px (`lib/polygonDraw.ts:90`). Ruler start and end marks: 24 × 40 px (`sheet/Timeline.tsx:303`). Ruler ticks: 12 × 20 px (`sheet/Timeline.tsx:263`). Compass ring: an 18 px stroke (`sheet/InstrumentOverlay.tsx:323`) |

---

# Part 3 — The minimum to post, and the nudges toward more

## 1. What Post needs

The sheet checks first (`core/postSheet.ts:464-504`), then the server checks again. Each report in a post needs:

1. **A lake.** Photos that belong to no report are asked about before anything else.
2. **When they got off** (the end time), within the last seven days and not in the future (D199).
3. **How it was**: a rating **or** who it would suit. One is enough.
4. **One thing they saw**: an ice or surface chip, a thickness reading, a hazard of their own, or a sighting (`core/report.ts:929-946`).

If someone went through, items 3 and 4 are waived and the only need is **who** (D503).

Then the validator: a sighting from the ice needs a where, the start must precede the end, and a reading needs a number, a range or whether it held (`core/report.ts:391`). **None of these count toward item 4:** snow, photos, a track, a put-in, the story, the line for the lake's page, or answering about someone else's hazard.

**So the shortest desktop post, starting from a lake's page, is four clicks:** a half-hour tick on the ruler, a rating, one surface chip, *Post*. Setting the end in its own section costs one more, because that section starts folded. A touch device may fill in the end time, making it three.

**On the server.** The sheet calls `posts.create` (`convex/posts.ts:87`), which shares `createPost` with `reports.create` (`convex/reports.ts:107`). `convex/lib/reportWrite.ts:874-990` refuses minors and people barred from posting, more than ten reports, too many photos, and more than twenty reports a day (never when a hazard is filed with it, D3). `reports.update` (`convex/reports.ts:644`) runs the validator but **not** the minimum or the seven-day window, so an edit can take a report below the minimum.

**When Post refuses,** the sections it needs open and are marked, the right tab comes forward, focus goes to the first gap, and the foot says what to add (`sheet/ReportSheet.tsx:367-381`, `core/report.ts:959`).

## 2. The order it asks

Title, story and photos, then: *How was it?*, someone went through, *How did you see it?*, when, ice and surface, snow, thickness, hazards, access, and a line for the lake's page (`sheet/ReportPanels.tsx:124-143`, D187). A new report opens with the first and *Ice and surface* unfolded and the rest folded (`sheet/sheetModel.ts:29`). **The end time is required, yet its section starts folded and sits fourth.**

## 3. What is filled in or guessed

- **The lake:** from the page they came from, a track, or the photos' places.
- **The end time:** exact from a track; on touch devices, the last photo's time or "now" in daylight (`sheet/EndTimePanel.tsx:88`).
- **The start time:** from a track only. Otherwise the ruler shows a waiting mark an hour before the end, which counts for nothing until moved (`sheet/Timeline.tsx:183`).
- **The weather:** from the archive, once an end time is set.
- **Photo positions:** along the track, or from the photos' own places.
- **A title:** as a hint only (`sheet/SheetWords.tsx:117`).
- **What others said recently:** as faint chips that count for nothing until clicked (D188).

## 4. What encourages more than the minimum

| Mechanism | Where it appears |
|---|---|
| Ten cells for the ten sections; never says "ready" (D3) | Lake tab on desktop, foot on phone (`sheet/ReportSheet.tsx:1037`) |
| Faint chips for what others said | Ice and surface (`sheet/ReportPanels.tsx:691`) |
| "Where? N of M to answer", then one card per chip | Under the ice and surface chips (`sheet/ReportPanels.tsx:505`) |
| "+ Another place" | A where card with an answer (`sheet/WhereCards.tsx:167`) |
| What a figure covers, and whether it held | Thickness, once a band is chosen (`sheet/ThicknessPanel.tsx:187`) |
| Three questions under 2 inches | Beneath the thickness readings (`sheet/ThinIceQuestions.tsx:25`) |
| "Add it as an estimate", when the story mentions a thin figure | Under the story (`sheet/WritingNudges.tsx:107`) |
| A reminder about promising that ice is safe | Under the story (`sheet/WritingNudges.tsx:50`, D502) |
| Other people's hazards to answer about | Hazards (`sheet/HazardsPanel.tsx:205`) |
| Their own recent hazards, already ticked | Hazards, once there is an end time (`sheet/HazardsPanel.tsx:188`) |
| Depth, drift and the rest, once there is snow | Snow (`sheet/ReportPanels.tsx:554`) |
| Access conditions, once a put-in or lot is chosen | Access (`sheet/AccessPanel.tsx:268`) |
| *Add your GPS track*, and the watch's list | The lake pane or strip (`sheet/AddTrack.tsx`) |
| "Set when you got off and the hours you were out fill in here." | Empty weather band (`sheet/WeatherBand.tsx`) |
| "This is a hazard…" on a photo | Photo menu (`sheet/PhotoTileMenu.tsx:165`) |

---

# Part 4 — Suspected rough edges

Every item is a **suspicion from reading, to confirm in a browser**. Roughly in order of how much they would cost a skater.

## 1. Repeated work and lost places

1. **Suspicion: several readings are slow to place.** Each re-opens the where question, and each opening moves the camera to the whole lake and each closing puts it back (`sheet/InstrumentOverlay.tsx:58-75`).
2. **Suspicion: placed readings seem to vanish.** Nothing marks them once their question closes (`sheet/instrumentFeatures.ts:29`), so a skater can't see what they have covered.
3. **Suspicion: zooming in to place a point precisely sets a compass sector instead.** The ring's size depends on where the lake's origin is on screen, and a click outside it is read as a sector (`sheet/instrumentPick.ts:79-91`, `core/compassRing.ts:70`). After panning toward a bay, clicks on open water there may land outside the ring.
4. **Suspicion: another hazard means the whole flow again.** The sheet closes after each (`sheet/StackedHazard.tsx:75`).
5. **Suspicion: a slip is permanent once a hazard is posted.** The web app gives its author no way to move, fix or withdraw it (the server's withdrawal, `convex/hazardWithdrawal.ts:123`, has no caller there), and it is live even if the report is never posted.

## 2. State that resets

6. **Suspicion: correcting the hazard's kind loses work.** A size already set goes back to a default, and a traced line can collapse to a spot on its first point (`core/hazardDraft.ts:152`).
7. **Suspicion: *Pick a different stretch* also resets the width and direction** (`actions/hazardFlowModel.ts:158-166`, `:212`).
8. **Suspicion: *Didn't check* looks broken once there are measured readings.** It clears only the band and never lights (`sheet/ThicknessPanel.tsx:172`, `core/reportSheet.ts:599`).
9. **Suspicion: pressing Delete while adjusting corners wipes the whole area.** The drawing library's default keys are left on, and an empty shape is accepted (`actions/useHazardMap.ts:203`, `actions/hazardFlowModel.ts:314`).

## 3. Refusals

10. **Suspicion: some refusals show field names from the code.** Validator errors are joined as `field: message` (`core/postSheet.ts:490-496`), so the foot may read "iceThickness.readings[0]: …", with no section marked and focus going nowhere. Clearing the number of an added reading, then pressing Post, should show it.

## 4. Lag

11. **Suspicion: dragging an area's corner lags, most on a phone.** Each change writes the draft to local storage synchronously (`apps/web/src/stores/hazardDraftStore.ts:238`), rebuilds the footprint and serializes it (`actions/useHazardMap.ts:53`), and re-renders both the hazard sheet and the report sheet behind it (`sheet/unfinishedHazard.ts:32`, `sheet/ReportSheet.tsx:188`).
12. **Suspicion: panning feels heavy on lakes with many marks.** Every map move re-renders all the marks through React (`sheet/InstrumentOverlay.tsx:78-95`).

## 5. Precision

13. **Suspicion: a double-click while tracing a line adds two points and zooms.** Double-click zoom is not turned off (`sheet/InstrumentMapCanvas.tsx:58`).
14. **Suspicion: small areas are hard to draw on a phone,** because a tap within 40 px of the first corner closes the shape (`lib/polygonDraw.ts:90`).
15. **Suspicion: a photo can be placed on land** (`sheet/instrumentPick.ts:111`).
16. **Suspicion: nobody will find how to remove an area's corner.** It is an unadvertised right-click, and seems impossible by touch.

## 6. Differences between the layouts, and wording

17. **Suspicion: a phone gives no way to stop placing a spot except to place it or go back.** The map's bar drops its exit button there (`sheet/HazardSheetFrame.tsx:172-179`) and a spot has no *Done* (`actions/HazardFlowView.tsx:553`).
18. **Suspicion: the hazard sheet's Close shows an "Esc" key on phones** (`sheet/HazardSheetFrame.tsx:256`).
19. **Suspicion: the desktop banner promises something the map doesn't do.** It says to click "a bay", but a click inside a bay places a point (`sheet/InstrumentPane.tsx:177`, `sheet/instrumentPick.ts:91`). It also says "click" on touch tablets.
20. **Suspicion: photos are removed in two different ways:** in a menu on a new report (`sheet/PhotoTileMenu.tsx:176`), by a × on an edit (`sheet/SheetWords.tsx:444`).
21. **Desktop only** (certain from the code): the day's ruler, hourly weather cards, the always-visible lake with its track and hazards, hover-lit launches, the watch's name.
22. **Phone only** (certain from the code): *Change* lake, *See on map* for a hazard, the parking-lot map, zoom buttons, *Find the lake* after adding photos.
