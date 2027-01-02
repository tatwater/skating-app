# Reading reports on web, as built — capability inventory, 2027-01-02

Everything a signed-in reader can see or do on Latest, on a feed card and in an open report, **as of 2027-01-02, at `04ace2ca7`**. It was first written on 2026-12-31, from `197d118f5`, before a usability session on reading reports, so that a tester would know what should be there and the lead could tell a bug from a ruling. That session's fixes, and other work merged beside it, changed much of it, and it was brought up to date at the end. **It is read from the code, and nothing here was run in a browser.** Line numbers are as of that commit.

**Paths are shortened.** `latest/`, `cards/`, `panels/`, `phone/`, `profile/`, `thinIce/` and `accident/` are folders of `apps/web/src/components/skater/`, which is `skater/`. `kit/` is `apps/web/src/components/kit/`, `web/` is `apps/web/src/`, `lib/` is `apps/web/src/lib/`, `core/` is `packages/core/src/`, and `convex/` is `packages/convex/convex/`.

**The Test column** names a component test by its file and title; the files sit beside the code they cover. "None found" means no component test names the behavior. "Server" means the rule is the server's, and its tests were not looked up. Stories were not counted.

**The Decision column** gives the `D#` in `plans/01-decisions.md` that makes the behavior deliberate. "Comment" means only a comment in the code says so. Blank means neither was found, so a complaint about it is not answered by a ruling.

**Row numbers** run on across sections, with gaps left between some. One added since has a letter.

**Words used below.**

- *Phone* is under 48 rem wide. *Middle width* is 48 to 80 rem. *Desktop* is 80 rem and up (`lib/usePhoneLayout.ts`).
- *The drawer* is a report opened over Latest (`?report=`). *The inset card* is the same report at `/report/$id`, over its lake. *The phone sheet* is the inset card on a phone.
- *A post* is what someone wrote in one go. It holds one or more *reports*, one per lake or outing (D186).
- *The foot* is the bar of actions at the bottom of an open report.

**For testers.** Rate, comment on and flag only lab posts. Start every comment and flag note with `TEST`. Never choose the reason about a dangerously false ice report: it emails staff at once, and taking the flag back doesn't take back the email (rows 123 and 130). Never flag a lake, a launch or a photo that isn't the lab's. Unblock anyone you block.

---

# Part 1 — Latest

## 1. The page at each width

| # | What the reader sees or can do | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 1 | Three columns: filters, the feed, then accidents, Recommended and Wanted | `latest/LatestFrame.tsx:101-153` | Desktop only | `latest/LatestPage.test.tsx`: "draws the three columns: filters, the feed, Recommended and Wanted (4.1, 4.16)" | |
| 2 | Two columns: the right one goes, and accidents, Recommended and one line per wanted place lead the feed | `latest/LatestFrame.tsx:120-134` | Middle width | `latest/latestViews.test.tsx`: "never lets the right column take its strips with it (D50): one copy, wherever it shows" | D50 |
| 3 | One column at a time, switched by *Reports*, *Filters* and *Wanted*; the number of filters on sits beside *Filters* | `phone/LatestPhoneBar.tsx:65-95` | Phone only | `phone/phone.test.tsx`: "switches panes, and Esc brings the reports back" | D507 |
| 4 | Esc or the phone's Back goes from Filters or Wanted to Reports; leaving Latest resets to Reports, but Back to the same page finds the column it was left on | `phone/LatestPhoneBar.tsx:43-63` | Phone only | `phone/LatestPhoneBar.test.tsx`: "finds the column it was left on when Back returns to the same page" | |
| 5 | One page, one scroller, with its bar at the window's right edge. The wheel moves the feed from anywhere on the page: the margins, the side columns, the top bar. The side columns stay in view with no bar of their own | `skater/SkaterFrame.tsx:84-100`, `latest/HeldColumn.tsx:24` | A phone's one column is the page | `latest/columnHold.test.ts` holds the sums | D640 |
| 6 | A window made wider or narrower keeps the post at the top of the view where it was | `latest/useKeptPost.ts:17` | Same | None found | D640 |
| 7 | The page's place is kept across Back, one for the feed, one for each search and each skater's list. The app holds it while the page fills, for up to 8 seconds, and lets go at the first wheel, touch, press or key. A phone's three columns each keep their own | `lib/pageScroll.ts:27-32`, `latest/LatestFrame.tsx:171-194` | Same | `latest/LatestPage.test.tsx`: "opens a report in the drawer, from the feed, without resetting scroll" | D640 |
| 8 | A new search, one skater's list, or a filter the reader changes starts the list at its top. Saved filters arriving, and more of the list, move nothing | `latest/LatestFrame.tsx:186-193`, `latest/LatestPage.tsx:311-320` | Same | `latest/LatestPage.test.tsx`: "starts the list over when its reader changes a filter, and not when more of it or a saved filter comes" | D640 |

## 2. The filters

Filters are one saved setting, shared with the Explore map, where they dim lakes that don't match (D166). They are kept in the browser and on the account (`lib/feedFiltersStore.ts:56-90`). They are never in the address (D242). If the save to the account fails, nothing says so (`lib/feedFiltersStore.ts:84`).

| # | Filter | What it does to the list | Where | Test | Decision |
|---|---|---|---|---|---|
| 9 | Drive time: any, or within 30, 60 or 90 minutes | Hard: a lake outside goes, unless it's a favorite. With no home set it leaves nothing out, and a box over the list says so, with *Set home* | `latest/FilterColumn.tsx:137-171`, `core/feedFilters.ts:139-142`, `latest/LatestPage.tsx:113-116` | `latest/LatestPage.test.tsx`: "says why it leaves nothing out, and leads to setting one" | D677 |
| 10 | *Change home*, beside "From your home"; *Set home*, beside "No home set yet" | Goes to Settings. Drive time is really measured from a travel base while one is in force (`convex/lib/feedCards.ts:533`) | `latest/FilterColumn.tsx:165-168`, `latest/LatestPage.tsx:443-451` | `latest/LatestPage.test.tsx`: "changes home in Settings" | |
| 11 | Quality: any, good or better, great | A report with no quality still shows | `latest/FilterColumn.tsx:173-195`, `core/feedFilters.ts:155` | `latest/latestViews.test.tsx`: "sets quality and posted from their segments, and Any drops them" | |
| 12 | Posted: any time, 24 h, 48 h, 7 d | Goes by when the **skate ended**, not when it was posted. Favorites are not exempt | `latest/FilterColumn.tsx:197-222`, `core/feedFilters.ts:149-152` | `latest/latestViews.test.tsx`: "clears posted from Any time" | |
| 13 | Thickness at least: up to 60 inches or 150 cm, applied on Enter, blur or a step | One reading reaching the figure is enough to stay, and a card with a thinner one says both. No figure, or only "at least", still shows. A line at the top counts the reports left out, and how many of them warn | `latest/FilterColumn.tsx:224-252`, `core/feedFilters.ts:164-173` | `latest/latestViews.test.tsx`: "commits a thickness floor in inches, stored in cm, and blank drops it" | D195, D676 |
| 14 | Ideal ice: black ice, glass, smooth | Any one of the ice types, and any one of the surfaces. Unstated still shows | `latest/FilterColumn.tsx:254-289`, `core/feedFilters.ts:181-190` | `latest/latestViews.test.tsx`: "keeps ideal ice split into ice types and surface tags" | |
| 15 | Weather: nights below 32, 20, 10 or 0 °F; at least 1, 2, 3, 4, 5, 7, 10 or 14 nights (starts at 3); no snow since the first night | Hard, favorites included. Lakes that match join the feed as cards of their own, newest first. Says it describes the weather, never the ice | `latest/FilterColumn.tsx:351-492`, `core/feedFilters.ts:146`, `core/coldChain.ts:44` | `latest/latestViews.test.tsx`: "draws the weather box when on: its date, nights, no snow since, reports only, the map" | D165, D166, D3 |
| 16 | *Only show reports*, inside the weather box | Takes the matched lakes out again | `latest/FilterColumn.tsx:469-478` | `latest/LatestPage.test.tsx`: "skips the lakes when the skater asked for reports only" | D165 |
| 17 | *Show on the map*, inside the weather box | Opens the map view (row 31). There is no other door to it | `latest/FilterColumn.tsx:479-484` | `latest/LatestPage.test.tsx`: "is reached from the weather box" | |
| 18 | Weather is turned off with "No weather data yet this season" before the first freeze | | `latest/FilterColumn.tsx:406`, `:485-489` | `latest/latestViews.test.tsx`: "disables weather out of season and says why (4.13)" | |
| 19 | No snow cover | Takes out only reports that say snow-covered or drifted | `latest/FilterColumn.tsx:299-304`, `core/feedFilters.ts:176` | `latest/latestViews.test.tsx`: "toggles no snow cover" | |
| 20 | The count, *Clear all*, and the line "A report that leaves one of these out still shows." | | `latest/FilterColumn.tsx:121-135`, `:306-308` | `latest/latestViews.test.tsx`: "counts what is on and clears it all" | |

## 3. Search, one skater, and the map view

Search and one skater's list are each behind a flag that is **off by default** (`latest/LatestPage.tsx:104-108`). With the flag off, `?q=` and `?skater=` are ignored and nothing says so.

| # | What the reader can do | Where | Test | Decision |
|---|---|---|---|---|
| 21 | Search reports by words, up to 200 characters. It runs 300 ms after typing stops. Esc or the × clears it | `latest/SearchReportsInput.tsx:10-82` | `latest/latestViews.test.tsx`: "waits for typing to rest 300 ms, then commits the trimmed words" | D242 |
| 22 | See a count of matches, only when no filter is on. Past 100 it says it is showing the closest 100 | `latest/latestModel.ts:205-224`, `convex/posts.ts:558`, `:609` | `latest/LatestPage.test.tsx`: "says it is showing the closest hundred, and never counts under a filter" | |
| 23 | Search covers every season, newest first, with no favorites or strips pulled out of the list | `convex/posts.ts:609`, `latest/LatestPage.tsx:158-159`, `:248` | `latest/latestModel.test.ts`: "keeps a search newest first: its result line says so (D292)" | D292 |
| 24 | See one skater's posts at `?skater=`, with *Show everyone*. Nothing on these screens links to it | `latest/LatestPage.tsx:413-419` | `latest/LatestPage.test.tsx`: "narrows the feed to one person and says so" | |
| 25 | A private, blocked, deleted or unknown skater all get the same sentence: "This skater’s reports aren’t available here." | `latest/FeedColumn.tsx:443-453`, `convex/lib/feedCards.ts:711-724` | `latest/LatestPage.test.tsx`: "says when that person’s reports can’t be shown (skaterUnavailable)" | D13, D32 |
| 26 | Search everything from any page with `/` | `skater/chrome.ts:69-90` | Not looked up | |

**In the address:** `report`, `q`, `skater`, and `view=map` (`latest/latestSearch.ts:26-38`, D242). **Not in the address:** filters, scroll places, the phone's column, an open photo, *Read more*, what is typed in a comment. A bad value falls back to the plain feed (`latest/latestModel.test.ts`: "keeps the transient view, and a bad link degrades to the plain feed").

| # | The map view | Where | Desktop vs. phone | Test | Decision |
|---|---|---|---|---|---|
| 31 | The region map with the same filters, a list of what is in view, and a banner saying what dims it | `latest/LatestMapView.tsx:23-93` | A phone has the map and banner, no list | `latest/LatestPage.test.tsx`: "declares the Latest map spec, shows the In view list and the banner" | D166 |
| 32 | *Back to Latest* and *Clear* (the weather filter only) | `latest/LatestMapView.tsx:83-90` | Same | `latest/latestViews.test.tsx`: "says what the map dims by, goes back, and clears the weather" | |
| 33 | A report named in the same address is not drawn while the map is | `latest/LatestPage.tsx:388-397` | Same | None found | |

## 4. The feed

| # | What the reader sees or can do | Where | Test | Decision |
|---|---|---|---|---|
| 41 | Sections by the day the skate ended, on the reader's own calendar: *Today*, *Yesterday*, *Earlier this week* (two to six days back), *Earlier this month*, *Last month*, *Older than a month*. They change over by themselves at midnight | `core/feed.ts:573-588` | `latest/LatestPage.test.tsx`: "calls today’s report yesterday’s once the page has been open over midnight (D678)" | D292, D678 |
| 42 | Favorites lead their own section, so the order inside one is not strictly by time. Up to five a section; past that a favorite keeps its star and its time slot. Not under a search, in one skater's list, or in the groups of row 42a | `core/latestFeed.ts:33`, `:85-136`, `latest/LatestPage.tsx:158-159` | `latest/latestModel.test.ts`: "lifts favorites to the top of their own section, never above a newer section (D292)" | D292 |
| 42a | Under a filter a report can leave unanswered (quality, thickness, ideal ice, no snow), groups in place of days: what gives the detail, then, for a thickness, readings that are or may be under it, then what leaves it out. Each has its own *Load more* or *Show 1 more*. A box at the top counts the warnings further down, with *Show it* | `latest/FeedColumn.tsx:208-305`, `core/filterGroups.ts:260`, `core/latestFeed.ts:259` | `latest/LatestPage.test.tsx`: "puts what gives the thickness first, then what has a thin spot, then what says nothing" | D675, D676 |
| 43 | The list waits up to 1.5 seconds for favorites and strips before it first draws. Past that it draws without lifting any | `core/latestFeed.ts:40`, `latest/LatestPage.tsx:227-246` | `latest/LatestPage.test.tsx`: "draws the loaded posts once the wait runs out, though the favorites never answered" | D292 |
| 44 | *Load more*, 20 posts at a time. It is a button, never automatic. A gray block stands in while it loads, then "That’s everything". A page with nothing in it says "No more found. Look further back". A page too big for one answer is asked for in halves, and a post that still can't come says so, with *Try again* | `latest/FeedColumn.tsx:142-150`, `latest/LatestPage.tsx:72` | `latest/latestViews.test.tsx`: "offers Load more, a skeleton while it loads, and the matched-lakes cap" | D705 |
| 45 | Before this season's first report, last season's feed, under "From the … season" | `latest/FeedColumn.tsx:390-406`, `convex/lib/feedCards.ts:676` | `latest/latestViews.test.tsx`: "says when it is showing last season (D63)" | D63 |
| 46 | Loading: a heading and three gray blocks | `latest/FeedColumn.tsx:110-120` | `latest/LatestPage.test.tsx`: "shows the first page loading (4.15)" | |
| 47 | Empty, in eight forms. Each says why, and all but one offer the way out: clear the filters, turn off the weather, clear the search, show everyone, load more, or open the map | `latest/FeedColumn.tsx:442-553`, `latest/latestModel.ts:99-109` | `latest/LatestPage.test.tsx`: "clears every filter when nothing this season matches them" | |
| 48 | With no reports this season, lakes with three nights below 20 °F, labeled *Recent cold weather* | `latest/FeedColumn.tsx:530-549`, `latest/latestModel.ts:116` | `latest/LatestPage.test.tsx`: "fills an empty season with recent cold weather (4.10)" | D3 |
| 49 | If the page crashes: "Latest couldn’t load. The map and the rest of the app still work." and *Try again* | `latest/LatestCrash.tsx`, `web/routes/_skater.latest.tsx:14` | None found | |
| 50 | Offline: a strip under the top bar with a retry, covering nothing, and the page stays. If it never connected, a whole offline screen. Something sent and still waiting says "No connection. Keep Gli open and it’ll send when you’re back online." | `skater/OfflineBoundary.tsx:51-88`, `skater/StillWaiting.tsx:19-20` | `skater/OfflineBoundary.test.tsx`: "says how old the page is once the connection goes, and tries again" | D700 |

## 5. The strips beside or above the feed

| # | What the reader sees or can do | Where | Test | Decision |
|---|---|---|---|---|
| 51 | *Went through the ice*: up to two recent accidents, on lakes they favorited or could drive to. It lasts 72 hours after the skate, or a day after posting if later | `latest/AccidentStrip.tsx:28-56`, `core/accident.ts:215-241`, `convex/accidents.ts:78` | `latest/LatestPage.test.tsx`: "leads with the card, and takes its report out of the list below" | D503 |
| 52 | *Hide* one. It returns to its place in the feed, still marked. Kept in this browser only, with no undo | `latest/AccidentStrip.tsx:33`, `latest/hiddenAccidents.ts:6-8` | `latest/LatestPage.test.tsx`: "hidden, it’s out of the strip on this device and back in its place in the list" | D503 |
| 53 | *Recommended*: a great report the filters may hide. Needs two photos, three that agree, a trusted author and the last 48 hours. At most two lakes | `latest/RecommendedStrip.tsx`, `core/reputationConfig.ts:282-291`, `convex/reports.ts:550` | `latest/latestViews.test.tsx`: "labels itself a filter-breaker and opens the newest report of each lake" | D50 |
| 54 | A report in either strip is left out of the feed below | `latest/LatestPage.tsx:197-200` | `latest/LatestPage.test.tsx`: "subtracts recommended reports from the feed (D50)" | D50, D503 |
| 55 | A lake with an accident is never recommended beside it, even once hidden | `latest/LatestPage.tsx:194-195` | `latest/LatestPage.test.tsx`: "never praises the same lake beside it, hidden here or not" | D503, D3 |
| 56 | *Wanted near you*: up to three places someone asked about. A press opens the ask. Absent when there are none, except on the phone's own column, which says so | `latest/WantedColumn.tsx:40-48`, `latest/LatestPage.tsx:75-76` | `latest/latestViews.test.tsx`: "says so instead when it has a pane to itself, but not before the answer is in" | |
| 57 | A weather match: the lake or bay, its nights, a star or hike-in mark. No author, no photos. A press opens the lake | `latest/WeatherMatchCard.tsx` | `latest/latestViews.test.tsx`: "names the weather, never the ice, with the hike-in, the star and the caveat" | D165, D3 |

---

# Part 2 — A feed card

| # | Part | When it shows, and what a press does | Where | Test | Decision |
|---|---|---|---|---|---|
| 61 | Author, photo, device | In a header when the post has words, more than one report, or one the filters hid. Else on the report's block. **Not a link** anywhere on a feed card | `cards/FeedCard.tsx:100-122`, `core/feed.ts:440` | `cards/ReportCard.test.tsx`: "is just its report, with the byline, when the post has no words and one lake" | D186 |
| 62 | *Blocked* mark and a dimmed name | Only to the one who did the blocking | `cards/FeedCard.tsx:114`, `:121`, `convex/blocks.ts:110-116` | `cards/ReportCard.test.tsx`: "dims a blocked author and says so — the report itself is never hidden (D3)" | D3, D719 |
| 63 | When, and "edited" | The day and clock the newest skate ended | `cards/FeedCard.tsx:128-134` | `panels/panelTime.test.ts`: "gives a report’s corner its day and clock" | D205 |
| 64 | Title | When given. A link to the post's first report | `cards/FeedCard.tsx:136-153` | `cards/ReportCard.test.tsx`: "open the post’s first report, and the title is a link to it" | D186, D716 |
| 65 | Story | Cut at four lines. A press on the words opens the post's first report. *Read more* appears past 240 characters or four typed lines, and opens it in place | `cards/FeedCard.tsx:61-62`, `:87-89`, `:154-177` | `cards/ReportCard.test.tsx`: "folds a long body behind Read more" | D716 |
| 66 | A block for each report | Lake or bay, town, star, hike-in mark, hours, time on the ice or "Watched from shore", the marks, up to four ice and surface chips, a drawing of the lake with the skate. **The whole block is one link** to the report | `cards/ReportCard.tsx:124-175`, `:305-403`, `:434` | `cards/ReportCard.test.tsx`: "draws a block: the lake, the silhouette and the hours, the byline only when asked" | D186, D87 |
| 67 | The marks, in this order | Went through the ice; who it's for (*Don't go* in red); thin ice in amber; the hazards its author marked, the worst two and a count of the rest; how thick and how it was found (straight after those where the ice is thin); quality; how they saw it; what they saw and didn't skate; *Conflicting reports* | `cards/ReportChips.tsx:87-121` | `cards/ReportCard.test.tsx`: "says someone went through before anything else, Don’t go included (D503)" | D190, D191, D210, D502, D503, D628, D657, D660 |
| 68 | "1 more lake outside your filters", and how many are under another heading (row 42a) | When the filters hid or moved part of the post. Not a link | `cards/FeedCard.tsx:227-232`, `core/feed.ts:426`, `core/filterGroups.ts:306` | `latest/LatestPage.test.tsx`: "splits a post whose lakes are under two headings, and says so under each" | D186, D675 |
| 69 | Photos | 96 px squares in one row that scrolls sideways. A press opens the viewer over the feed, with no need to open the report. The viewer has a flag for the photo that's open | `cards/PostPhotos.tsx:171-202` | `cards/PostPhotos.test.tsx`: "asks for the full photos only once one is opened, and shows that one" | D670 |
| 70 | Helpful and comment counts | Never on Latest: it passes none, though the server sends them. They show in a lake's own list | `latest/FeedColumn.tsx:181-191`, `skater/lake/ReportsTab.tsx:100-103` | `cards/ReportCard.test.tsx`: "shows a capped count as a floor, never as the whole tally" | |

**What a card leaves out that the report has:** photo captions, each thickness reading (it has the range and how it was found), snow, weather at the time, getting there, the lake's own notes, more than four chips (with no "+2"), weather since, comments, both ratings, and the report's flag. A hidden or removed photo has no slot (`convex/lib/feedCards.ts:486-501`).

Three lists use these cards differently. A lake's Reports tab draws rows with counts, the post's title (D607) and the start of the notes. A profile leads each card with the day (`profile/ProfileView.tsx:132-140`). Opened from a profile, a report lands on `/report/$id`, not in a drawer.

---

# Part 3 — The open report

## 1. Where it opens, and how it closes

| # | Where | How it behaves | File | Test | Decision |
|---|---|---|---|---|---|
| 81 | Over Latest (`/latest?report=`) | A drawer that slides in from the right over a scrim, under the top bar, and out again. Head: *Report* and *Back to Latest*, Esc. The feed can't be pressed or tabbed to, and keeps its place. Under the warnings, a picture of its map | `panels/PanelDrawer.tsx:64-193`, `latest/LatestFrame.tsx:114`, `panels/ReportPanel.tsx:782-796` | `panels/PanelDrawer.test.tsx`: "opens in the page it covers, names its kind once, and moves focus in" | D242, D641, D690 |
| 82 | Closing the drawer | The head, Esc, or a press on the scrim. Opened from this feed, it steps back; from a link, it drops the parameter | `latest/LatestPage.tsx:345-362` | `latest/LatestPage.test.tsx`: "closes a deep-linked report by dropping the param with replace" | |
| 83 | Over its lake (`/report/$id`) | A card over the lake's column, with the map live beside it. Head: *Back to* the lake or bay, Esc. A press outside never closes it | `panels/InsetCard.tsx:106`, `:322-323`, `:401-433` | `panels/InsetCard.test.tsx`: "never closes on a press outside it — the map beside it stays live" | |
| 84 | Closing it | Back to the lake's page as it was, if it was opened from there. Back to the report over Latest, if it was opened from that one's picture. Else the lake's page takes its place. With no lake, Explore. A hazard opened from a report goes back to the report | `panels/panelNavigation.ts:260-303` | `panels/panelWayBack.test.tsx`: "a hazard opened from a report over Latest closes to it there, with focus on the link pressed" | D754 |
| 85 | On a phone, over its lake | A sheet at half height with the map above. It drags to full. Esc steps full, half, closed. Typing opens it to full. The × or a swipe down closes it | `panels/InsetCard.tsx:270-350` | `panels/InsetCard.test.tsx`: "steps down on Esc: full, half, closed" | D507 |
| 86 | On a phone, over Latest | The drawer, at full width | `panels/PanelDrawer.tsx:152-161` | None found | |
| 87 | Esc | One thing a press. An open search, bell or menu takes it first, then a question inside, then the report. A second Esc within a second is ignored | `panels/panelNavigation.ts:236-244`, `:329-333` | `panels/panelNavigation.test.tsx`: "steps back once: a second Esc doesn’t step past the lake, before the step lands or after" | |
| 88 | Focus | Into the report as it opens, and back to the card that opened it | `panels/panelNavigation.ts:391-430` | `panels/PanelDrawer.test.tsx`: "puts focus back on the row that opens it when it goes" | |
| 89 | Loading, and gone | A loading card, or "Report not available. This report may have been removed, or it isn’t visible to you." The same words for a mistyped link, a hidden report and a deleted one, but for two people. Its author reads that a moderator hid or removed it, with their own copy. Staff read who did | `panels/ReportPanel.tsx:519-532`, `panels/ReportGone.tsx:17-54` | `panels/ReportPanel.test.tsx`: "says so inside the card when the report isn’t there, and goes back to Explore" | D685, D689 |
| 90 | A crash inside | At `/report/$id` the card says "Something broke" with *Try again*, and the map stays. In the drawer there is no such guard: the whole of Latest turns to its crash page | `web/routes/_skater.report.$id.tsx:15`, `web/routes/_skater.latest.tsx:14` | `panels/PanelCrash.test.tsx`: "keeps a crash inside the card, reports it once, and retries" | |

## 2. The sections, in order

Each is absent when its author said nothing. There is never a blank or a "none" in its place.

| # | Section | What it says, and when it's absent | Where | Decision |
|---|---|---|---|---|
| 91 | Title | The bay and lake, a link to the lake | `panels/ReportPanelView.tsx:158-170` | D656 |
| 92 | Who and when | The author, linked to their profile, with the device. A deleted author has a name and no link. The day, "off the ice" and the clock, time on the ice, "from the … season" when it's an old one, "edited" | `panels/ReportPanelView.tsx:171-187`, `panels/ReportPanel.tsx:598-610` | D62, D63, D205 |
| 93 | The post's title | In full | `panels/ReportPanelView.tsx:189-196` | D186 |
| 94 | What warns | The marks, when they say *Don't go* or that someone went through. An accident on the lake, without a name. Then the thin-ice banner, when a reading is 2″ or less, a pole went through in two pokes, a spot didn't hold, or its author marked thin ice on the map. It can't be dismissed. *Why it matters* opens a long dialog, with links to other people's guides in a new tab | `panels/ReportPanelView.tsx:197-211`, `thinIce/ThinIceBanner.tsx:38-125`, `core/thicknessShown.ts:16` | D502, D655, D693 |
| 95 | The map as a picture | Over Latest only. Row 113 | `panels/ReportPanelView.tsx:212`, `panels/ReportPicture.tsx` | D690 |
| 96 | What happened | Only on an accident report: who in general words, about when, where with a link to the spot, why, what gear, how they got out, who helped. How everyone is isn't there unless a moderator showed it | `accident/AccidentStory.tsx:42-106` | D503, D542 |
| 97 | The post's story, then the other marks | In full, never folded. The marks are a card's, less the thickness and hazards, which have sections here. *Conflicting reports* says what it means when pressed | `panels/ReportPanelView.tsx:220-228` | D186, D660 |
| 98 | Hazards | The ones it reported or answered about, then the ones its author marked apart from it, under their name. Each links to the hazard. One off the map says what became of it | `panels/ReportPanelView.tsx:230-256`, `panels/reportHazards.ts` | D530, D655, D3 |
| 99 | The lake's other hazards | Counted, with a link. Never that the lake has none, unless with "That does not mean the ice is safe" | `panels/ReportPanelView.tsx:257`, `panels/ReportLake.tsx` | D655, D3 |
| 100 | Ice types, then Surface | Chips, each with where on the lake. Pressed, a word says what it means | `panels/ReportPanelView.tsx:258-267` | D661 |
| 101 | Thickness | Each reading in words, in the reader's units, with the letter it has on the map, or "not placed on the map". Then how few readings that is, and how far a thin-ice skater went and with whom | `panels/ReportPanelView.tsx:268-295` | D195, D502, D560, D659, D691, D715 |
| 102 | Snow, then Conditions | The (i) beside *Conditions* says whether the weather was looked up or the skater's | `panels/ReportPanelView.tsx:296-329` | |
| 103 | Weather since this report | Highs, lows, nights below freezing, sun, rain, snow, wind, from Open-Meteo. Only between 6 hours and 14 days after the skate. It appears when it answers, and says nothing while loading or if it fails | `panels/ReportPanel.tsx:716-728`, `core/weatherStrip.ts:97-108`, `panels/WeatherSince.tsx:55-102` | D56, D3 |
| 104 | Notes | What they wrote about this lake | `panels/ReportPanelView.tsx:331-335` | D186 |
| 105 | Getting there | Where they got on, what they found, where they parked. What the author kept back is for the author and staff, and the author is told so | `panels/ReportPanelView.tsx:336-347` | D58 |
| 106 | Also in this post | The post's other lakes, each a link to `/report/$id` | `panels/ReportPanelView.tsx:348-365` | D186 |
| 107 | Photos, then a line on the track | A grid, each numbered as its pin is. "The start and end of this track are hidden…" when the skater didn't share their put-in | `panels/ReportPanelView.tsx:366-379` | D58, D651 |
| 108 | Author only | Thanks, with how many were waiting; *Share to a skating group*; *Edit report* and *Delete*; who helped, on an accident | `panels/ReportPanelView.tsx:380-390`, `panels/OwnActions.tsx:36-140` | D170, D205 |
| 108a | Comments, then the lake's foot | Part 4. Then *Open lake detail*, and *More reports*, *Weather* and *Getting there* | `panels/ReportPanelView.tsx:391-397`, `panels/ReportLake.tsx:67-135` | D21, D693 |

The tests that hold the order are `panels/ReportPanel.test.tsx`: "reads from the person down: who, their title, the warnings, the map, their words, and the lake last" and "draws board 2.4 from the fixture: sections in order, photos opening in the viewer".

## 3. Photos, the map, and the links out

| # | What the reader can do | Where | Test | Decision |
|---|---|---|---|---|
| 109 | Open a photo full screen, from the grid or its pin on the map. Move with the arrows on screen, ← and →, Home and End, or a swipe. It stops at the ends | `kit/photo-viewer.tsx:57`, `:195`, `:314-354` | `panels/CardPhotos.test.tsx`: "opens the one pressed, credited, and hands focus back to it" | D651 |
| 110 | Zoom by a pinch, a double tap or a trackpad's pinch, and drag around. No zoom button. A plain mouse wheel only moves a photo already zoomed in; with Ctrl held it zooms | `kit/photo-viewer.tsx:58-59`, `:601-618`, `:680` | Not looked up | |
| 111 | Close by the ×, Esc, a press beside it, a swipe down, or Back | `kit/photo-viewer.tsx:60`, `:189` | Not looked up | |
| 112 | Read the caption, who took it, the lake, its number on the map and the nearest place with a name. Flag it. A full photo that fails says so, with *Try again* | `kit/photo-viewer.tsx:489-504`, `panels/reportMap.ts:57-62` | `panels/CardPhotos.test.tsx`: "numbers the ones on the map as their pins are, and says so in the viewer" | D670, D692 |
| 113 | See the track, numbered photo pins, lettered thickness readings and the accident spot on the lake's map. Over Latest, a picture of the lake with those and the hazards known there now; the whole picture is one link to the full map | `panels/reportMap.ts:33-140`, `panels/ReportPicture.tsx` | `panels/reportMap.test.ts`: "pins only the placed photos, numbered from 1, and the card’s the same" | D542, D690, D691 |
| 114 | Read whose track it is, and the device | `panels/ReportPanel.tsx:247-255` | `panels/ReportPanel.test.tsx`: "names the author’s track and the device the server credits for it" | |

**Links from the drawer leave Latest**: the lake, a hazard, the accident spot, a sibling, a profile, the full map. Closing a hazard or the full map comes back to the report over Latest, where it was being read (D754). Closing a sibling goes to its lake.

---

# Part 4 — Rating, commenting, flagging, blocking

## 1. Helpful and Not helpful

Only reports and hazards can be rated (`core/reputationConfig.ts:128`). A comment, a photo and a post can't.

| # | What happens | Where | Test | Decision |
|---|---|---|---|---|
| 115 | Anyone signed in may rate someone else's report, under-18s included. On their own report there are no thumbs, and no count either | `panels/ReportPanel.tsx:742-776`, `convex/ratings.ts:230-234` | `panels/RatingsRow.test.tsx`: "casts on a press, and is inert for the author, while loading, or mid-write" | D50 |
| 116 | *Helpful* shows its count to everyone. It gives the author points and may give a badge, and it **notifies the author**, once a person and report | `panels/RatingsRow.tsx:62-76`, `convex/ratings.ts:287-313` | `panels/RatingsRow.test.tsx`: "shows the helpful count, never an unhelpful one, and marks your own thumb" | D50, D169 |
| 117 | *Not helpful* shows no number to anyone. It tells nobody, costs no points and hides nothing | `panels/RatingsRow.tsx:77-93`, `convex/ratings.ts:301-310` | Same as row 116 | D50, D3 |
| 118 | At three more Not helpful than Helpful, one flag is filed for moderators. No email | `convex/ratings.ts:101-147`, `core/reputationConfig.ts:136` | Server | D50, D3 |
| 119 | Change the answer with the other button. Points given for a Helpful are taken back, and if it changes inside the first minute no notice goes | `convex/ratings.ts:260-274`, `convex/lib/notificationQueue.ts:86` | Server | D169 |
| 120 | Take it back: press the lit one again. Its count, the points and a notice not sent yet go with it. A second press within half a second is a double tap, and does nothing | `panels/RatingsRow.tsx:149-177`, `convex/ratings.ts:330-355` | `panels/RatingsRow.test.tsx`: "takes back the one that’s already yours, and only that one" | D665 |
| 121 | Not helpful isn't offered on somebody the reader has blocked, and isn't counted where a block stands either way | `panels/RatingsRow.tsx:144-147`, `convex/ratings.ts:236-240` | `panels/RatingsRow.test.tsx`: "offers no Not helpful on somebody you blocked, unless it’s yours from before" | D647, D730 |
| 122 | A refusal, or a press that never landed, is a toast. With no signal, a line says what the press is waiting for | `panels/RatingsRow.tsx:169-176`, `:97` | `panels/RatingsRow.test.tsx`: "toasts the server’s refusal, and a thumb that never landed: never words in the foot" | D268, D700 |

## 2. Flags

| # | What happens | Where | Test | Decision |
|---|---|---|---|---|
| 123 | The reasons: *Dangerously false ice report*, *Spam*, *Harassment*, *Inappropriate*, *Other*. A photo has *Not their photo* in place of the first. **Only the first emails staff, at once**, whatever was flagged | `panels/flagReasons.ts:15-33`, `convex/contentFlags.ts:210-228` | `panels/FlagDialog.test.tsx`: "asks for a reason, sends it with the note, then thanks" | D32, D38, D3, D670 |
| 124 | Flag a report (in the foot), a comment (under it), a photo (in the viewer), or a hazard (its own page). One form for them all | `panels/ReportPanel.tsx:770-774`, `panels/Comments.tsx:84`, `panels/FlagDialogView.tsx:79-383` | Same as row 123 | D32, D670 |
| 125 | Flag a person, from their profile, with the same form | `profile/ProfilePage.tsx:188` | `profile/ProfilePage.test.tsx`: "flags with the form everything else is flagged with" | D32, D674 |
| 126 | Flag a post: **the server takes it, and no control on web sends it** | `convex/contentFlags.ts:75`, `panels/flagReasons.ts:2` | None | |
| 127 | An optional note, up to 1,000 characters. The box stops there, and counts down the last of it. Not sent, it's kept for that person and that thing while the tab lives | `core/writeCaps.ts:27`, `panels/FlagDialogView.tsx:292-336`, `skater/unsentWords.ts:12-23` | `panels/FlagDialog.test.tsx`: "stops the note at its limit, and counts down the last of it" | D646, D668, D669 |
| 128 | After sending: "Thanks. A moderator will review it." *Flag* pressed again shows what they sent and when, until a moderator decides | `panels/FlagDialogView.tsx:237-260` | `panels/FlagDialog.test.tsx`: "asks only once it’s open, and says what they sent and when" | D671 |
| 129 | One open flag each for a thing and a reason. Another reason is another flag, and does all that its reason does. The same one again adds its words to the note | `convex/contentFlags.ts:163-182` | `panels/FlagDialog.test.tsx`: "can say more, and thanks them for adding to it rather than for a new one" | D645 |
| 130 | Take one back, until it's decided: *Flag* again, then *Take it back*. An email to staff can't be taken back, and it says so | `panels/FlagDialogView.tsx:158-173`, `convex/contentFlags.ts:283-305` | `panels/FlagDialog.test.tsx`: "takes each back by itself, and says an email to staff can’t be" | D248, D671 |
| 131 | When a moderator decides, the flagger is told only that action was taken, or that it was left up | `convex/lib/flagResolution.ts:110-117`, `core/notifications.ts:633-637` | Server | D169, D174 |
| 132 | No number of flags hides anything. Moderators' eyes do, and hiding a thing closes the open flags on it | `convex/contentFlags.ts:187-230`, `convex/moderation.ts:733-743` | Server | D3, D32, D685 |
| 133 | Twenty new flags a day, then a toast saying when the next can go | `core/rateLimits.ts:56`, `:403`, `convex/contentFlags.ts:184-185` | Server | D467 |

## 3. Comments

| # | What happens | Where | Test | Decision |
|---|---|---|---|---|
| 134 | Who may write: 18 and over, active, not leaving. Anyone else can read, with no box and no reason given | `panels/Comments.tsx:42-44` | `panels/CommentThread.test.tsx`: "keeps a minor read-only (D41)" | D41, D62 |
| 135 | Write up to 2,000 characters and press *Post*. The box grows, and counts down the last of them. Enter adds a line; there is no key to send. Esc leaves the words first, and closes the report at the next press | `panels/CommentThread.tsx:430-539` | `panels/CommentThread.test.tsx`: "posts from the compose box, and keeps the words when it fails" | D668 |
| 136 | Oldest first, with a count of the ones the reader can see. The box is under the last one | `panels/CommentThread.tsx:111-148` | `panels/CommentThread.test.tsx`: "counts what can be read, indents replies, and says what’s hidden or gone" | D21 |
| 137 | Reply to a top comment only | `panels/CommentThread.tsx:281-296`, `convex/comments.ts:84-88` | `panels/CommentThread.test.tsx`: "replies under a top-level comment only" | D25 |
| 138 | Posting **notifies the report's author**, and a reply **notifies the one replied to**. Never oneself, never across a block | `convex/comments.ts:107-139` | Server | D21, D169 |
| 139 | Edit one's own, in place. It then says "edited", with no history for readers. *Cancel* drops the change; leaving keeps it, as row 143 | `panels/CommentThread.tsx:254-268`, `:297-309` | `panels/CommentThread.test.tsx`: "lets the author edit and delete their own" | D25, D669 |
| 140 | Delete one's own, after a question and a second press. Final. Erased after 30 days | `panels/CommentThread.tsx:558-627`, `convex/comments.ts:297-340` | `panels/CommentThread.test.tsx`: "asks first, in the founder’s words, and Cancel keeps the comment" | D248, D666, D667 |
| 141 | A deleted, hidden or blocked comment leaves nothing. With replies under it, a line stands in: "Deleted by the person who wrote it." or "This comment is hidden." | `panels/CommentThread.tsx:236-239`, `convex/comments.ts:187-263` | Same as row 136 | D25, D32, D666 |
| 142 | Someone who left the app: their comments say "This comment was deleted." | `core/profile.ts:379`, `panels/CommentThread.tsx:278` | Same as row 136 | D62 |
| 143 | Typed and not posted: kept for that person on that report, replies and edits too, while the tab lives. A reload, or signing out, loses it | `skater/unsentWords.ts:12-23`, `panels/CommentThread.tsx:164-176` | `panels/CommentThread.test.tsx`: "is there when they come back to the report, and only to that one" | D669 |
| 144 | *Cancel* on a reply drops its words without asking. *Reply* pressed again closes an empty box, and never one with words in it | `panels/CommentThread.tsx:287-291`, `:511-523` | `panels/CommentThread.test.tsx`: "a second press on Reply closes an empty box, and never one with words in it" | |
| 145 | On an accident, a line over the box: "They shared this so the rest of us can learn. Be kind." | `panels/ReportPanel.tsx:807`, `core/accident.ts:370` | `panels/CommentThread.test.tsx`: "is read by someone about to write, once, and not by someone who can’t" | D503 |
| 146 | Not posted: the server's own reason in a toast, the limit of 30 an hour with it. "Not posted. Check your connection and try again." only when nothing answered. The words stay | `panels/CommentThread.tsx:451-456`, `:532-536`, `lib/limitToast.ts:41-49`, `core/rateLimits.ts:54` | `panels/CommentThread.test.tsx`: "says why the server wouldn’t post it in a toast, and keeps the words" | D268, D467, D646 |
| 146a | One a moderator hid: its writer alone reads so under the thread, with its words | `panels/Comments.tsx:90`, `panels/OwnTakedowns.tsx` | `panels/OwnTakedowns.test.tsx`: "says what happened to each, with the words of a hidden one" | D689 |

## 4. Blocking

Block is the only tool. There is no separate mute (D32).

| # | What happens | Where | Test | Decision |
|---|---|---|---|---|
| 147 | Block someone from their profile, after a question that says what each can still see, that they aren't told, and that their ice reports stay | `profile/ProfilePage.tsx:183`, `profile/ProfileDialogs.tsx:25-84` | `profile/ProfilePage.test.tsx`: "blocks through the dialog — the reports stay, it says" | D32, D3 |
| 148 | Both ways at once: each one's profile and comments go for the other. The one who blocked reads that they did, with *Unblock*; the one blocked reads "Profile not available" | `convex/lib/reportVisibility.ts:86-121`, `core/visibility.ts:67-76` | `profile/ProfilePage.test.tsx`: "is unavailable when it doesn’t exist or a block stands between" | D32, D674 |
| 149 | Reports stay everywhere. To the one who blocked they're dimmed and marked *Blocked*. They leave Recommended and the accident strip | `panels/ReportPanel.tsx:534`, `convex/reports.ts:556`, `convex/accidents.ts:78` | `panels/ReportPanel.test.tsx`: "dims a blocked author and says so, and never hides the report (D3)" | D3, D719 |
| 150 | The one blocked isn't told, and sees no mark | `convex/blocks.ts:106-116` | `profile/ProfilePage.test.tsx`: "never says it to the one who was blocked: their page is as good as not there" | D719 |
| 151 | Unblock on their page, or in Settings | `profile/ProfilePage.tsx:101-111`, `skater/settings/SettingsPage.tsx:522`, `convex/blocks.ts:50` | `profile/ProfilePage.test.tsx`: "says so on their page, with the way to undo it" | D674 |

---

# Part 5 — Moderators, and what tells anybody

## 1. What a moderator has on these screens

All of it needs the role, and not to be leaving. None of it shows on a moderator's own report or comment (D269; `panels/ReportPanel.tsx:811`, `panels/Comments.tsx:73`).

| # | Control | What it asks | What others then see | Undo from here | Where | Decision |
|---|---|---|---|---|---|---|
| 152 | *Moderate*, under a report: *Hide* or *Remove* | A reason. The box says what goes, what stays and who is told | The report is gone from the feed, the lake and its link, which says "Report not available". Its comments go with it, and the open flags on it close | A receipt with *Undo* | `web/components/ModeratorActions.tsx:105-238`, `convex/moderation.ts:705` | D32, D685 |
| 153 | *Moderate post* | A reason | Every report in the post goes with it. The box and the receipt count them | The same | `panels/ReportPanel.tsx:840-842`, `convex/moderation.ts:1102-1116` | D186, D685 |
| 154 | *Moderate*, under a comment | A reason | It goes, or leaves "This comment is hidden." over its replies | The same | `panels/Comments.tsx:85`, `convex/moderation.ts:1152` | D32, D685 |
| 155 | *Edit history*, with a count, for the report and the post | Nothing | Nothing. Readers only ever see "edited" | Read only | `web/components/RevisionHistory.tsx:34-75` | D205 |
| 156 | On an accident: *Show* or *Stop showing how everyone is* | Showing needs a reason | One line under *What happened*. No alert goes | The other button | `web/components/admin/accident/accidentAdminWords.ts:27-38`, `convex/accidents.ts:326-350` | D503 |
| 157 | On an accident: *Clear the rescue words* | A reason if there is one | Those words go. The author can write more | No | `convex/accidents.ts:277` | D503 |
| 158 | On an accident: *Take it out of the strip* | A reason if there is one | It stops leading Latest. The report stays, marked | No | `convex/accidents.ts:300` | D503 |
| 159 | On a profile: posting rights for reports, hazards and comments, a cap on asks, suspend (1, 3, 7 or 30 days), ban, reinstate, and a link to the console | A reason | Row 165 on | The same lever | `profile/ModeratorTools.tsx:96-130` | D57, D222 |

**The author is told** a minute later that a moderator hid, removed or brought back their report or comment, with no reason and no name, unless it was undone by then (D689). Their own report says so at its link (row 89), and their comment under its thread (row 146a). A hazard's author isn't.

**The moderator gets a receipt**, with an *Undo* while one is open (D226, D685). After that, the report's page says who hid it and links to its author's page, where it can be restored. A refusal is a toast (D268).

## 2. Where the console takes over

The Inbox (`/admin/inbox`) holds every flag as a question, in its Safety lane, with the dangerous ones first (`core/inbox.ts:16`, `:31`, `:89`). Flags from Part 4, and the automatic one at three Not helpful, land there. Deciding one, restoring something after its receipt has gone, taking down a photo, and stopping someone flagging (D222) are only in the console. Nothing on the reading screens links a report to its flags. A flag about somebody on staff isn't theirs to read (D688).

## 3. Everything here that tells somebody

Notices wait about a minute, join up, and are checked again before they go, so a thumb or comment undone in time tells nobody (D169, `convex/lib/notificationQueue.ts:86`). Each kind has its own switch, and push and email have one each (D174). "Email" is from `core/notifications.ts:213-222`.

| # | Action | Who hears | Bell | Push | Email |
|---|---|---|---|---|---|
| 160 | Press *Helpful* | The report's author | Yes | Yes | No |
| 161 | Post a comment | The report's author | Yes | Yes | No |
| 162 | Reply | The one replied to, and the report's author | Yes | Yes | No |
| 163 | Flag as *Dangerously false ice report* | Staff, at once | No | No | **Yes** |
| 164 | A moderator decides a flag, by a verdict or by hiding what it's on | The one who flagged | Yes | Yes | **Yes** |
| 164a | A moderator hides, removes or brings back a report or a comment | Its writer, with no reason and no name | Yes | Yes | **Yes** |

Also here, for the author only: *Share to a skating group* emails a whole list ten minutes later, and can be canceled until then (`panels/GroupShare.tsx:72-110`). **A tester must never press it.**

**These tell nobody:** Not helpful, changing to Not helpful, taking a rating back, any other flag, more words on one or taking it back, block and unblock, editing or deleting a comment, hiding a hazard, anything a moderator undoes within the minute, showing how everyone is.

---

# Part 6 — Who the reader is

| # | Reader | What changes | Where | Decision |
|---|---|---|---|---|
| 165 | Signed out | No report, comment or photo is served: the app sends them to sign in. Coming from a report's link, the sign-in card names its lake and nothing else | `convex/reports.ts:342`, `convex/comments.ts:190`, `lib/signedInArgs.ts` | D467, D672 |
| 166 | Under 18 | Reads, rates, flags and blocks. Can't comment, and isn't told why | `panels/Comments.tsx:42-44`, `convex/comments.ts:59-62` | D41 |
| 167 | Suspended | Still gets into the app and reads (`core/entryRoute.ts:261`). No comment box. The thumbs and the flag are drawn, and refused when pressed, with the server's reason in a toast | `convex/lib/auth.ts:44-56`, `panels/ReportPanel.tsx:769` | D646 |
| 168 | Commenting taken away | The box is still there. Posting fails with a toast: "Your comment posting has been restricted". The words stay | `panels/Comments.tsx:42-44`, `convex/lib/auth.ts:291-295` | D57, D646 |
| 169 | Flagging taken away | The dialog is still there. Sending fails with the server's reason in a toast | `convex/contentFlags.ts:96-99`, `panels/FlagDialogView.tsx:185-190` | D222, D646 |
| 170 | Leaving (deletion asked for) | Reads. No comment box. The thumbs are there but can't be pressed. Flagging and blocking still work. Their own profile offers *Cancel deletion* | `panels/ReportPanel.tsx:535`, `:730`, `:769` | D62 |

**Names and keys worth knowing.** `/` opens search from any page. Esc closes one thing at a time. ←, →, Home and End move between photos. The columns are named *Filters*, *Latest* and *Recommended and wanted* to a screen reader, the last *Wanted* on a phone (`latest/LatestFrame.tsx:102`, `:112`, `:139`). A card's link is named with its lake, when, its warnings, its thickness and its title (`cards/ReportCard.tsx:117-123`). Lit thumbs say they're pressed (`panels/RatingsRow.tsx:65`, `:81`). Useful product events: `latest_report_opened`, `report_viewed` (with how it was opened), `latest_filter_changed` (which filter, never its value), `comment_created`, `wanted_bounty_opened` (D240). `lib/analytics.ts` has none for a rating or a flag.

---

# Part 7 — Deliberate, and likely to be reported as a bug

1. **Filters aren't in the link**, and changing them changes the Explore map too (D166, D242).
2. **A report that doesn't state a detail gets past the filter for it** (`core/feedFilters.ts:154-190`; the column's foot says so). It's under a heading of its own, after the ones that do (D675).
3. **A favorite sits above a newer report** in the same section (D292), and not once a filter puts the list in groups (D675).
4. **A report seen in Recommended or the accident strip isn't in the feed** (D50, D503). One hidden from the strip comes back to it.
5. **Recommended ignores the filters** (D50).
6. **The feed shows last season's reports** before this season's first (D63).
7. **A blocked person's reports still show** (D3). Blocking hides comments and profiles only, and only whoever did it sees *Blocked* (D719).
8. **Not helpful has no number** (D50), and isn't offered on somebody the reader has blocked (D647).
9. **No thumbs and no flag on one's own report** (D50; the foot has *Edit* and *Delete*).
10. **The thin-ice warning can't be dismissed**, and a report without one says nothing in its place (D502, D3).
11. **"No known hazards" is only ever said of a lake or a bay, with "That does not mean the ice is safe"** (D3). "No accidents here" is never said.
12. **Nothing says how the people in an accident are** (D503). It is asked, and staff see it.
13. **Weather since is missing** on a report under 6 hours or over 14 days old (`core/weatherStrip.ts:97-108`).
14. **A track stops short of the shore**, with a line that says why (D58).
15. **Replies go one level deep** (D25).
16. **An under-18 has no comment box** (D41). That nothing explains it has no ruling.
17. **A press outside doesn't close the card beside the map** (comment, `panels/InsetCard.tsx`: the map stays live), and questions that take something away never close that way (D642).
18. **Delete takes two presses**, and can't be undone (D248).
19. **A deleted comment with replies leaves a line in its place** (D25): "Deleted by the person who wrote it." or, taken down, "This comment is hidden." (D666).
20. **The flagger hears only a verdict**, never what was done (`core/notifications.ts:634`).
21. **Signed out, a link to a report shows its lake's name and nothing else** (D467, D672).
22. **A phone shows one column at a time** (board 9.7, `phone/LatestPhoneBar.tsx:18-27`).

---

# Part 8 — Still looks wrong from the code

The first version listed 27 suspicions. These are the ones the code still shows, each **a suspicion from reading, to confirm in a browser**, with the input that would show it. The rest were fixed or ruled on since (D640 to D754).

1. **"Posted: 24 h" means "skated in the last 24 hours".** A report posted today about three days ago is dropped (`core/feedFilters.ts:148-152`). *Post a lab report for an earlier day, then pick 24 h.*
2. **"From your home" is wrong while a travel base is set** (`latest/FilterColumn.tsx:166`, `convex/lib/feedCards.ts:533`). *Set a travel base in Settings, then read the line.*
3. **A crash in one report takes down all of Latest** (row 90). It needs a report that crashes, so it may not be testable by hand.
4. ***Read more* is missing on some cut stories.** The cut is by lines on screen, but the button goes by characters (`cards/FeedCard.tsx:87-89`, `:162`). A press on the words still opens the report, which has them all. *On a narrow phone, a story of about 230 characters with no line breaks.*
5. **Opening a card in a new tab loses the search or the skater** (`latest/LatestPage.tsx:334-337`). *With search on, search, then open a result in a new tab and close the report.*
6. **Map view: *Back to Latest* adds a step** (`latest/LatestPage.tsx:393`). *Show on the map, Back to Latest, then the browser's Back: the map returns.*
7. **A card's chips stop at four with no sign of more** (`cards/ReportCard.tsx:336`, `:434`). *A lab report with six ice and surface answers.*
8. **"No lake matches… on this page" shows even when every page was read** (`latest/latestModel.ts:104-106`), with no *Load more* to press. *A strict weather filter with Only show reports on.*
9. **A moderator's dialogs wear the old console's look** (`web/components/ModeratorActions.tsx:185-237`). A comment in `panels/ReportPanel.tsx:820-824` says that's for now.
10. **A post can't be flagged on web**, though the server takes it (row 126). Each report in it can.
