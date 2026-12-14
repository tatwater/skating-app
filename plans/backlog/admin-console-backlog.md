# Admin console backlog — the B01 register's open rows, sorted

*Backlog — sorted 2026-12-10 against `main` at `82de9111f`, brought up to date at `9e7f4bcde`
(after #243 and #244). The admin console's (the staff dashboard's) open follow-ups only: the
skater app's running list is [`phases/B04-skater-contributions.md`](../phases/B04-skater-contributions.md).*

The follow-up registers in [`phases/B01-admin-console.md`](../phases/B01-admin-console.md) (the
`Ma`, `Bo`, `Co`, `Pe`, `In` and `Sh` rows) stay the source of truth: a row's words, its history
and its status live there. This file is only the sorted view, one line a row, saying which rows
should land before launch, which wait on the founder, and which can wait. Where the two disagree,
the phase doc is right and this file is stale.

## The count

The register at `9e7f4bcde` holds 423 id-bearing rows; with Ma282, which the PR that added this
file registered, it holds 424. **272 are open**: 267 whose status isn't terminal
(*open*, *owed*, *blocked on …*, *scheduled*, *in PR #n*, *can't be verified*, or a partial
*(b) done; (a) open*), plus five marked *done* whose status names a remainder still open (Bo8,
Bo26, Pe14, Pe20, Sh3). Terminal words are *done*, *closed*, *moot*, *built*, *accepted*, *kept*,
*stands*, *ruled*, *superseded*, *moved* and their kin.

| Bucket | Rows |
|---|---:|
| Before launch | 8 |
| Founder's — gates launch | 12 |
| Founder's — the rest | 53 |
| Sometime | 198 |
| Can't tell | 1 |
| **Total** | **272** |

Thirty rows the first sort found already done or moot were closed in the register by #244.

Sizes are for code rows and are this sort's, not the register's line estimates: **S** is under
an hour of build time, **M** is one PR, **L** is several. A `group` tags rows that are one piece of
work.

## Keeping it current

- When a register row closes, delete its line here and fix the bucket's count and the table above.
- When a row is added (the next free `Ma#`, `Bo#`, … in the phase doc), add it to a bucket here in
  the same PR.
- Re-count mechanically now and then: parse every table row in the phase doc whose first cell is an
  id, read its *Status* cell, and count the non-terminal ones plus the *done …, X still open* kind.
  The total must equal the table above.

## Before launch (8)

Code and dev checks that should land before the first prod init. None needs a founder call first,
except Ma76's cadence half (with Ma91) and Ma281's words.

| id | the row | why before launch | size | group |
|---|---|---|---|---|
| Ma76 | The Bodies library's drift repair alone costs ≈75 MB a day of database I/O (≈2.2 GB a month; dev measured ≈3.7 GB), past the free plan's 1 GB | Prod pays the same cron I/O with no users. Skip bodies unchanged since their last refresh, read a slimmer row, or slow it; the cadence half rides with the founder's Ma91 call | M | `cron-cost` |
| Ma213 | Delete the old neighbor-search path and its gate now that the geo index is live on dev | Until it's gone, a fresh prod init has to replay the gate-shut backfill, audit and switch runbook; narrowed first, prod starts on the index | M | `geo-narrow` |
| Ma214 | Move the nearby-lakes lookup (reports, tracks, put-ins, hazards, asks) and bay holders onto the geo index | Rides with Ma213 (the same files, one PR); a cost saving, bounded today, so it could slip to Sometime alone | M | `geo-narrow` |
| Ma195 | Read the next dev campaign's slowest `importCanonical` batch, now that batches also cut outlines | Prod init is a full import where every body is new; a batch near Convex's 1 s limit fails the first prod load. Lower `MAX_BATCH_COUNT` if it's close | S | `dev-readings` |
| Ma178 | Read a chained cleanup page's execution time in dev's logs (3.5–10 s on a loaded laptop) | A page over Convex's limit on a real deployment fails its prune and the caches grow | S | `dev-readings` |
| Pe14 | Confirm the daily Clerk ban reconcile has run for real on dev | Ban correctness; only a dry run is recorded, and the first real run (due 2026-11-18) was never confirmed. A read of the cron's runs on Machinery Health, then the same at prod init | S | `dev-readings` |
| In3 | Check a photo takedown, restore and removal end to end on dev, the old link answering 404 | The only check that a taken-down photo's URL really stops serving, and it has never run. A dev operator run: re-apply the seed with photos, then take one down | S | `dev-readings` |
| Ma281 | An author's delete is erased for good 30 days later unless a moderator holds it, and nothing a skater reads says so | D248: the report delete confirmation (web and mobile), a comment's *Delete* (which asks nothing first) and `PRIVACY.md` must say so. Words at the founder's copy pass | M |  |

Of the rows #244 added, only Ma281 is here. Ma276–Ma280 are under Sometime: each is a remainder
of a before-launch fix whose launch risk the fix already took (prod init's cold start is paced;
a hung cut's Machine is destroyed at the hour), and each register row lands "if" a trigger shows
(`rateLimit` causes, a bigger bay tier, more bay favorites). Ma277 is the closest call: on a
cold day the bay and filter appends together reach ≈547 weighted calls a minute against the
provider's 600.

The four dev readings are one operator session, with no PR unless a number is bad. Ma76, Ma213
and Ma214 are two PRs (cost; the narrow), and Ma281 is a third once its words are settled.

## Founder's — gates launch (12)

Settled before the first prod init or the store launch.

| id | the row | what he does or decides |
|---|---|---|
| Ma91 | Dev's measured cron cost is ≈15 GB a month of database I/O against the free plan's 1 GB, mostly drift repairs every 2–3 minutes | Decide before prod init whether the drift repairs (Bodies every 2 min, Inbox and Corpus every 3 min) go hourly. He deferred cuts until the ledger shows real bills; prod pays the same with no users. The build after is S, with Ma76 |
| Ma44 | Open-Meteo's free tier is non-commercial | Decide with B02 whether the store app counts as commercial use; if so, buy the plan and check the terms |
| Ma27 | The real cloud action time limit (10 or 30 min) is unmeasured, and the leases assume 30 | Give the go for one sleeping-action run on dev; leases are rechecked against what it finds (an S build if they change) |
| Ma124 | The ledger's R2 meter is inert without a read-only Cloudflare analytics token | Create an account token with only *Account Analytics Read*, set the two Cloudflare variables on dev, and on prod at init (on the cutover list). Ma136 and Ma127 follow |
| In1 | No real support reply has ever gone out. The sender address is set on dev (2026-12-14); what's left is one reply sent end to end | Send one real reply to a staff ticket and see it arrive. B06-2's loop on dev is where it happens (B06 §9.3, step 7). Prod needs its own sender at init (on the cutover list) |
| In2 | The moderator-decision notification page, its toggle, the *Remove* hint and the cached photo were never seen on a phone | Install the next EAS `preview` build and check them |
| Bo22 | Staff can't edit or remove a parking lot, and nothing removes an imported one | Draw the *Edit a Lot* and *Remove a Lot* boards and call hide-versus-delete and one-lake-versus-everywhere; then an L build. Today a wrong lot shown to skaters can't be taken down |
| Ma86 | Machinery has no Privacy page for the erasure and consent crons | Draw the board; then an M build (Ma20 rides with it) |
| Ma174 | A sealed deletion record's exact times can be joined to other timestamps | With the lawyer (L3): coarsen deletion and consent times to the day, or not. An S build if yes |
| Bo42 | Bathymetry was withheld from contoured lakes until a coverage run refiles them | Give the go for the dev coverage run (the bathymetry README's coverage runbook); prod runs it at init (on the cutover list) |
| Pe28 | The ledger editor grant on dev | **Confirm**: the expensive-runs seed found exactly one ledger editor on dev, so it is likely done; confirm it's his and close the row. Prod's is a cutover step |
| Bo37 | Imagery must sit under hazard marks, and the crossing mark must draw right, on a real map | Look on dev (the automated browser can't load tiles). Hazard marks drawn under imagery would hide a hazard (D3) |

## Founder's — the rest (53)

Grouped by what he does. *Build after* is the size of the code that follows his answer.

### Read dev's Convex usage page (6)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Ma24 | Measure the cron backbone's real cost on dev against the design's ~6,800 calls / ~9 MB a day | Read dev's Convex usage page (needs his dashboard login); feeds the launch cost picture | — |
| Ma26 | Check whether the dispatcher's nested mutation call is billed as an extra function call | Read dev's usage page; decides whether frequent crons keep the wrapper | — |
| Ma85 | Measure the Overview's switch to the paced summary (saving ~13,000 calls/month) on dev's usage page | Read dev's usage page | — |
| Ma198 | Find out how long Convex caches results and whether cache hits bill as function calls (the map now subscribes 2-6 tiles per view) | Needs the Convex dashboard usage page a week after the 3x deploy: compare `mapTiles:mapTile` calls and bandwidth to the old single viewport read; a cost question for scale | — |
| Ma208 | On dev: a day after deploy, read back the flush's runs and day rows, compare the usage page to the estimate, and press Send a test to me | Needs his press of *Send a test to me* on dev and a look at the Convex usage page | — |
| Ma241 | On dev: read back the first rollup run and its 27 links, the first prunes, and the usage page a day later | Waits on his go-ahead for the dev read-back and a look at the usage page | — |

### Give the go for a dev run (2)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Ma254 | On dev: watch the two 03:00/03:05 UTC checks, then one Rollovers dry run so the page has real numbers | Needs his press or go-ahead for the dry run on dev | — |
| Ma266 | A read-only dev check for leftover bay re-fit rows an old unmerge left behind, and delete them only if found | Needs his go-ahead to run the read-only paged count on dev; deletion only if any are found | S |

### Open a page on dev, signed in, and look it over (4)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Ma81 | The 8d-2 pages were never driven live on dev | Do read-only checks of Machinery Corpus/Enrichment pages and the imports redirect on dev (signed in) | — |
| Ma186 | The Retention page was never driven signed in, live | Open Machinery > Retention on dev signed in and look it over | — |
| Ma229 | The Notifications page was never driven signed in, live | Open Machinery > Notifications on dev signed in and look it over (Clerk can't be driven offline) | — |
| Ma247 | The Analytics page was never driven signed in, live | Open Machinery > Analytics on dev signed in and look it over | — |

### Copy pass (7)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Co7 | Copy pass on Corpus words: "More may match: narrow the search" and History lines that show raw class codes like "lakePond" | The rack half is done (B05-2). The words half is still open: `corpus/words/corpusWords.ts:255`, and `corpusWrites.ts:120` still writes `Kept the class ${body.type}` with the raw token. He approves the words; mapping the class token to words is a one-line build | S |
| In23 | Copy pass over every word the Inbox wave made up, screen by screen | He reads the list in *The Inbox wave: what needs you*, part 3 and approves or rewrites each word | — |
| Ma17 | A stop between passes closes as *Stopped at* and the last pass's name which reads like that pass was cut | Stop is now drawn (`machinery/actions/RunActions.tsx:107`); needs the founder's copy pass to pick the words | S |
| Ma215 | The console's "more bodies stood nearby than the test read" wording now means something slightly different | Copy pass: confirm or reword the capped line for the new meaning (more than 32 bodies within reach) | — |
| Ma227 | A tick's Due panel lists lines that don't add up to its total | Copy pass on the plate's words (lands at his QA pass) | — |
| Ma264 | A restarted July pass's "of N active" counts bodies its earlier try already made dormant | Copy pass: e.g. "active when July began", or carry the count apart | — |
| Ma265 | Rollovers' wording for the QA pass: expense warning, landing, "Didn't run", "Neither job has started yet", seed tallies | His copy/QA pass over the Rollovers page | — |

### Boards to draw (6)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Bo4 | No console control lets staff pin a lake into a town; the server write exists unused | Still true: `setModeratorTowns` (waterBodies.ts:6067) has no web caller (only seed + undo). Needs the *Pin a town* board (5.4.2 Names / Pin a Town) before a build (M web + S read) | M |
| Ma87 | Machinery has no Lists page (library queue, drift repairs); needs a board | Make a Paper board; no route exists | — |
| Ma88 | Machinery has no People page (lapsed suspensions, Clerk ban reconcile); needs a board | Make a Paper board; no route exists | — |
| Ma89 | Machinery has no Geometry page (geometry facts, retries, repairs); needs a board | Make a Paper board; no route exists | — |
| Pe24 | History filters on People and Body history | Needs the *History filters* board; still no filter passed from any page | M |
| Pe25 | Record-sheet cross-links (item to its lake, report or post, Inbox item) | Needs the *Record-sheet cross-links* board; RecordItem.tsx has no links | S |

### Board against build: accept each difference or ask for a change (4)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Co16 | Map labels and graticule over the summer aerial are low-contrast (as low as 1.5:1) | He looks at the console map with the summer aerial on, in both themes, and decides whether to take his deferred fallback (halos or edged labels). Then a small build | S |
| Co20 | No board shows the narrow consequence ladder or the Body console rack at 9rem with Summer aerial | He looks at the built narrow layouts, or draws boards for them | — |
| Co35 | Pre-Season Pass board pieces not built (winter strip end, lane kickers, sub-area names, card names, thumbnail shores, Filter, Unmerge board) | He looks at the built pass group against boards 4.8–4.10 and accepts each difference or asks for builds. No Filter menu in code | — |
| In24 | Look over where the built Inbox differs from its boards | He reviews part 4 of *The Inbox wave: what needs you* and accepts each difference or asks for a change | — |

### Product and design calls (21)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Bo26 | What the console map draws for a hazard with no usable coordinate at all | The usual case (pin, "Shape unknown") shipped in #152; the no-coordinate case shows *Not on the map* and awaits his design call (founder call 4) | — |
| Bo28 | Filing a bathymetry survey from the Water tab | Call 7 still not ruled: he must decide what a filing records (builder proposed citation, optional URL, who/when, filed/loaded/withdrawn) | M |
| Bo34 | The Body console map only pans within 3x the lake's box | Not ruled: keep the fence or widen it | S |
| Bo35 | Mock-vs-code differences in the Bodies list and console (tab counts, completeness out of 10, etc.) | Not ruled: he picks mock or code for each listed difference | — |
| Ma108 | Health and the Overview can show a server walk as the latest enrichment run on your machine | Decide whether that slot should list only laptop runs; then a small listing change | S |
| Ma129 | Credits and refunds can't be entered (no negative invoice) | His question: allow a negative invoice later, or record credits as a note on the next bill | S |
| Ma147 | Imagery's page doesn't show dollars beside machine-minutes | Say whether he wants dollars on Imagery (they're on Health and the ledger) | S |
| Ma160 | A parked library body is retried daily forever | Decide whether a body should stop being retried after N days (needs a new field) | S |
| Ma161 | TypeSafe still shows as running in the Overview's AI group | Say whether TypeSafe runs the app (keep) or is tooling (move) | S |
| Ma163 | A failure a job's own walk keeps retrying stays amber however long it lasts | Fork R6: keep amber with its age shown, or turn red past N days (a core rule change, D356) | S |
| Ma171 | Retention shows last 30 days where the board says this season | Decide whether he wants season figures (needs the rollup kept a season) | M |
| Ma183 | Pages show a plain schedule-only line where the board drew a dashed pill | Look and choose: keep the line (then update the board) or restore the pill | — |
| Ma200 | The phone draws no lakes with no signal; saving the last tiles would let cached outlines draw offline | Product call: does he want offline lake outlines on mobile (≈150 lines)? Fork 4 recommended register-only and checking today's behavior on the device pass first | M |
| Ma245 | A failed run's dot is red on every family page, though nothing else on Analytics is red | Decide red (default, as built) or amber for failed/cut-off run dots across Machinery pages | — |
| Ma246 | A successful run whose storage reading was refused keeps an OK tone, only the words say so | Decide whether such rows go amber (`runRowTone`) | — |
| Pe10 | Undo-engine reads on Reversed/History/Decisions rows are counted, not weighed by size | Blocked on his yes/no on the audit-metadata cap proposal (Pe11); then an M build | M |
| Pe11 | Cap the remaining audit metadata (a lot's lakes list, suppression and status reasons) | He answers yes or no to the B01-4b proposal (*Owed: audit metadata, writer by writer*) | M |
| Pe20 | Restore-post is a dialog where the boards draw a sheet | He decides dialog vs sheet (a board check); the `@username` fix is done | S |
| Pe22 | Show superseded decisions under Reversed | Not ruled | M |
| Pe23 | Photos and Restore all on the person page | Not ruled: whether to add them | M |
| Pe29 | People's trust trend panel was deleted and its server query has no caller | `analytics.contributorTrend` still built and tested, no web caller; he decides: draw a trend (then a board) or delete the query | M |

### Provider facts (3)

| id | the row | what he does or decides | build after |
|---|---|---|---|
| Ma92 | ORS's isochrone quota isn't the directions endpoint's 2,000/day; Health needs the real figure | Read the isochrone daily and per-minute quota off the ORS dashboard and type it on the ledger's Rates/limits (limits are founder-typed since #207) | — |
| Ma127 | Whether R2's daily-average GB-month pricing matches Cloudflare's bill is unverified | Compare the first R2 invoice with the ledger's estimate once the meter runs | — |
| Ma136 | R2's live analytics query is unverified (bucketName may not be a dimension) | Blocked on Ma124's token; after he sets it, an agent reads the logs and fixes one query if refused | S |
## Sometime (198)

Nothing here is a launch risk: each is polish, a staff-only edge, a cost saving that's bounded
today, a dev-only reading, or conditional on a trigger the row names. Grouped by area.

### Natural PRs

The `group` tags, as the PRs they'd make (sizes summed loosely):

- **Machinery polish** (`machinery-polish`, 7 × S): Ma95, Ma98, Ma152, Ma155, Ma156, Ma158, Ma188.
- **Kit promotions** (`kit-promotions`, `kit`, `kit-tidy`; M–L): Ma107, Ma148, Ma153, Ma154,
  Ma182, Ma224, Ma244, Sh6, Sh7.
- **Enrichment runs recorded** (`enrichment-record`, 4 × M, likely two PRs): Ma55, Ma56, Ma61, Ma62;
  with **provider metrics** (`provider-metrics`): Ma4, Ma59, Ma64.
- **Corpus board gaps** (`corpus-board-gaps`, L): Co13, Co14, Co24, Co31.
- **Map read cost and tuning** (`map-read-cost`, `map-tuning`; driven by the usage page): Ma189,
  Ma190, Ma192, Ma193, Ma196, Ma278.
- **Staff read performance** (`read-perf`, 3 × M): Bo10, Bo11, Bo12.
- **Ledger meters** (`ledger-meters`, each optional): Ma120, Ma121, Ma122, Ma135, Ma137.
- **Corpus run words and liveness** (`afterwards-state`, `liveness-tuning`, `run-corpus-script`;
  S each, one PR): Ma1, Ma13, Ma77, Ma69, Ma70, Ma73, Ma58, Ma71, Ma72.
- **Notification counts and the test press** (`notif-counts`, `notif-test-press`; 5 × S): Ma202,
  Ma203, Ma212, Ma210, Ma211.
- **Weather pacing and the cut deadline** (`weather-pacing`, `cut-deadline`; 4 × S): Ma276, Ma277,
  Ma279, Ma280.
- **Small pairs**: `cron-cost` (Ma104, Ma110, Ma159, after Ma91), `rollup-accuracy` (Ma100,
  Ma166), `coverage-sweep` (Ma234, Ma235), `imports-redirect` (Ma67, Ma79), `inbox-tidy` (In11,
  In16), `legacy-retire` (In27, In29, with Bo23), `merge-timing` (Sh12, Sh13), `geo-walker-health`
  (Ma217, Ma218).
- **Dev readings, no PR unless a number is bad** (`dev-counts`, `usage-page`, `weather-dev-reads`,
  `campaign-measure`): Bo5, Bo33, Bo38, Pe26, Ma232, Ma251, Ma41, Ma46, Ma194.
- **Blocked elsewhere**: `B04` (Bo27, Pe27), `privacy-page` (Ma20, with Ma86), `aerial-map` (Co17,
  with Co16), `prod-init-steps` (Ma101, on the cutover list; Ma126, now dev-only and likely closable), `schema-narrows` (Ma18), `shell-360` (Ma230, with
  In15).

### Analytics (8)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma232 | Every analytics link at its caps at once is unproven on a real deployment; locally I/O timeouts left some unreported (never red) | Watch dev's first rollups; a stagger if timeouts show; failures settle honestly as unreported | S | `usage-page` |
| Ma234 | The coverage sweep's last page reads up to 8,000 reports plus 400 outlines in one transaction (over half its budget), and a capped read is only logged | Bounded under limits at today's volume; split only if report volume nears the cap | M | `coverage-sweep` |
| Ma235 | The sweep's byte bound assumed ~1 KB reports; long notes could push past half the budget | Read dev/prod real report size later; far from the limit at launch volumes | S | `coverage-sweep` |
| Ma236 | Delete the old one-transaction rollup jobs kept only for calls scheduled before the deploy | Still present (`analyticsRollup.ts:1224,1230,1301,1308`); dev deploy was weeks ago, so deletable; tidiness (prod never needs them) | S |  |
| Ma238 | A cut-off prune run's message doesn't say which of the three client-signal prunes it was | Wording detail, "if the founder wants it" | S |  |
| Ma240 | The season-reach metric's own capped list isn't shown between runs | Only the last run's link says the walk was short; display gap | S |  |
| Ma244 | The rollup parts' thin meter could be promoted to the kit | Kit review | S | `kit` |
| Ma248 | The list of metrics whose parts mustn't be summed is maintained by hand | Still hand-kept (`packages/core/src/analyticsPage.ts:472`); a test only if a third mixed record lands | S |  |

### Bodies list (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo9 | Intake counts stop at "50+"; an exact count needs a stored counter | Still capped (waterBodies.ts:6956); a figure, not a decision input; founder told, no objection | M |  |

### Body console (4)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo10 | Several staff reads load whole documents one by one where batches or summaries would do | Still sequential: searchSubAreas (waterBodies.ts:8735), bodyConsole.townLines (bodyConsole.ts:901), findContainingArea (adminAreas.ts:223); staff-only latency, no failure at launch scale | M | `read-perf` |
| Bo23 | Task modes: open a lake from a queue with the tool armed and return to the queue on save | Still its own wave (D304; D326 made the hand-offs live links). Queue-walk counter and return are the remainder | L |  |
| Bo30 | Staff reference links have no id, so another moderator's edit looks like a brand-new link | Still `{label, url}` only (schema.ts:1587); history readability, no data loss | M |  |
| Bo36 | A grab bag of small review leftovers in the Bodies list and console | Polish, each S; one (archived rows' zone vs the strip's UTC) may be settled by the local-time pass (#241/#242), unverified | S |  |

### Chord re-fits (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co26 | A campaign line whose lake has more than 16 chord-drawn bays to re-fit is skipped whole, and the cap was never measured on the cloud | Still true: `CHORD_REDERIVES_PER_LOAD_LINE = 16` and the refusal says "isn't built yet" (`subAreas.ts:425,451`). Dev has one chord bay, and prod won't have many soon. The fix is the re-fit in steps (~400+ lines) | L |  |
| Co30 | Undoing "Take the re-fit" doesn't bring back landmarks the re-fit retired | Still true: only `create_sub_area`'s undo restores retired landmarks (`lib/undoHandlersBody.ts:441-465`) | M |  |

### Console map (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co17 | Basemap roads and labels disappear under the summer aerial, and under the dark ground where tiles haven't loaded | Unchanged by B05, per the row. The layering wasn't re-checked visually | M | `aerial-map` |
| Co25 | The console map's zoom-out stops at the framing fence before its floor, and the minus button stays live while doing nothing | No fix in later commits. `atMinZoom` still reads only the floor (`inbox/map/InboxMap.tsx:268`, `body/map/BodyMap.tsx`). Behavior not reproduced | M |  |

### Console shell (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In15 | Console shell gaps: a failed read can't show the server's wording, the status bar overlaps itself at 360 px, and raw reads can throw into the layout | `ReadFailure` still holds only `failed/pending/retry`, no message (`reads/consoleReads.ts:46-51`). The 360 px overlap wasn't checked visually | M |  |

### Corpus / Drawings (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co23 | A skater's drawing that listed a lake isn't found again when that lake comes back (restored or unmerged) | No lister index exists. The repair's lap files the pair. Rare, and pinned by property tests | M |  |

### Corpus campaign (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co8 | Read how long each corpus-load batch takes on the cloud deployment, against the 1 s limit | Never read from dev's logs (Ma220 notes the local binary does enforce the limit). Campaigns have run on dev cloud since, so the risk is mostly retired, but reading the function times before prod's first full load is cheap | — |  |
| Co9 | The corpus loader's scope line has no test because the file runs on import | Test-only. The `load.ts` structure is unchanged | S |  |

### Corpus merge (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Sh12 | Time merges and unmerges on the real deployment, not just locally | One dev merge was timed (653 ms, roadmap 2026-11-23); heavy merges not yet | S | `merge-timing` |
| Sh13 | The merge estimate refuses heavy merges that would actually fit | `MS_PER_CALL` still conservative; loosen after Sh12's timing; refuses, never corrupts | S | `merge-timing` |

### Corpus runs (7)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma1 | Tune how long a laptop run may go quiet before it reads late, from a real campaign's events | Still provisional: `packages/core/src/runLiveness.ts:78` (comment at :92 says "Provisional (Ma1's mechanic)"); affects only admin liveness words | S | `liveness-tuning` |
| Ma10 | Each logger beat spawns a 1-3 s `convex run` subprocess; a hosted runner would keep a client | Deferred to the hosted runner (roadmap deferred register) | L |  |
| Ma13 | Silent stretches inside a single step aren't measured, so a long one can read late | Rides with Ma1 tuning | S | `liveness-tuning` |
| Ma15 | A failed log `append` drops that batch of lines; a lost `close` line matters most | Terminal and file keep the lines; requeue once is a small logger change | S |  |
| Ma69 | "Afterwards" judges a mark's walk request from counts now, not at the mark, so a failed load can read "waiting" for a request never made | Admin-only wording; schema widen | S | `afterwards-state` |
| Ma70 | While any registry walk runs, "Afterwards" says "No walk recorded yet" or "Waiting" wrongly | Needs a walking state plus words (copy pass) | S | `afterwards-state` |
| Ma73 | A by-hand pass that also asks for the walk shows it on its own page, not the campaign's | If wanted | S | `afterwards-state` |

### Corpus scripts (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma58 | `run-corpus.sh` has no resume-from-pass flag | No `--from` in `scripts/etl/run-corpus.sh` | S | `run-corpus-script` |
| Ma71 | `run-corpus.sh`'s printed seed-standing hint has a relative path that fails under `pnpm --filter` | Still relative at `scripts/etl/run-corpus.sh:461` | S | `run-corpus-script` |
| Ma72 | Core refuses a bad `--mentions=` even when the script won't read it | One-rule change (`core/src/corpusCommands.ts:156`) | S | `run-corpus-script` |

### Corpus tasks (5)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co13 | Class conflicts can't show "nearest named body, 1.1 mi north" for a body that touches nothing | Still not built: no nearest-named stored fact in `schema.ts` or `bodyGeo.ts`. Needs a new stored fact and a recompute | L | `corpus-board-gaps` |
| Co14 | Class conflicts board pieces not built: silent-catalog column, second (NHD) outline, per-name catalog tags, Acres sort, Filter menu | Still true: no Filter menu in `components/admin/corpus`, and `lib/corpusViews/knownFeatures.ts:12` says "Filter is owed (as 7a's Co14)". The second outline needs a stored fact | M | `corpus-board-gaps` |
| Co22 | Build a Contested as water lane only if campaigns start queuing more such bodies | Conditional by the founder's 2026-11-28 ruling. Dev queues two dormant bodies | M |  |
| Co24 | Duplicates and Orphan bays board pieces with no read behind them: B's catalog tag, Attached bays, the NHD second outline | Board fidelity only. Drawn blank, never guessed | M | `corpus-board-gaps` |
| Co27 | A page of Name or Class conflicts reads each lake's whole record, so 100 conflicts on huge lakes could pass the 16 MiB read limit | Still true per the 7c record. Conflicts sit mostly on small bodies, and dev's corpus is the same corpus prod will load | M |  |

### Cost (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma104 | The rail badge's summary read runs whenever any console page is open | At most 6 an hour per tab; judge from the usage page | S | `cron-cost` |

### Crons (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma172 | Two daily retry crons both run at 09:50 UTC | Still true: cronJobs.ts:598 and :1144; move one | S |  |
| Ma173 | The metrics rollup and imagery poll are intervals, so no fixed slot can be kept clear of them | Still intervals: cronJobs.ts:425, :968 | S |  |

### Docs (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma57 | Fix stale wording in a code comment and two READMEs | Partly done: `scripts/run-log/README.md:30` fixed; `packages/convex/convex/lib/enums.ts:722` still says elevation is Open-Meteo; etl README line names `/admin/dashboard`, still correct | S |  |

### Engine (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo32 | The Bodies library queue keeps its own copy of the parking/retry rule | Internal tidiness; switching changes behavior | M |  |
| Bo33 | Count dev rows written before the text caps that exceed one | A dev-only count; a fresh prod has no pre-cap rows | — | `dev-counts` |
| Sh8 | The verdicts backfill walks the whole audit log 4 rows a pass | Only matters for a big existing log; fresh prod has none | S |  |

### Enrichment (12)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma55 | The access (ORS walking route) transform records no run, so fallbacks and quota hits are invisible | No `access_transform` kind (`git grep` none) | M | `enrichment-record` |
| Ma56 | Three enrichment steps (lake-depth transform, bathymetry tile, build-bands) record no run | `core/src/enrichmentPlan.ts:288` notes `bathymetry_tiles` has no writer | M | `enrichment-record` |
| Ma59 | The elevation fetch has no 429 handling and records no retries or response times | Laptop-run enrichment; sibling of Ma4 | S | `provider-metrics` |
| Ma60 | Measure a region-stats recompute's real bytes on dev (~85 MB estimated) | Synthetic measure done (85.3 MB / 26 pages); only dev's own figure left | — |  |
| Ma61 | An enrichment failure can't name the lake it was for | Loader change | M | `enrichment-record` |
| Ma62 | Enrichment steps aren't linked as one pipeline, so an older run can stand in for a step | Add a parent run id | M | `enrichment-record` |
| Ma64 | The NREL wind toolkit's daily quota lives only in a comment | With Ma4 | S | `provider-metrics` |
| Ma65 | The board's "87% over 50 acres" under Depth needs size crossed with depth | Count key if wanted | S |  |
| Ma66 | Enrichment coverage counts take ~4 days to fill after deploy | A dev read; backfill if stalled | — |  |
| Ma77 | Tune when "Mark failed" is offered on elevation/wind runs (now 1 h) | `UNPACED_MARK_AFTER_MS` provisional at `machinery/actions/actionsShown.ts:20` | S | `liveness-tuning` |
| Ma78 | Depth head and ladder disagree because older depths have no recorded source | Count key + rung, copy pass | S |  |
| Ma80 | A depth run rolled back mid-run keeps an earlier partial sum | Only if a rollback happens | S |  |

### Hazards (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo11 | Per-lake hazard and feature lists read every row with no bound | Still `.collect()` (hazards.ts:540 listForBody); per-lake counts are small at launch; each read needs a shape decision; watch as seasons accumulate | M | `read-perf` |
| Bo12 | Every Hazards tab open reads the lake's whole archived hazard history | Still `includeArchived: true` on open (HazardsTab.tsx:118); archive grows a season at a time | M | `read-perf` |

### Health (14)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma4 | Record provider response times (Open-Meteo, NWS, Fly, ORS) per run | Observability only | M | `provider-metrics` |
| Ma31 | Season watch's same-day retries bypass the dispatcher, so Health keeps showing the morning failure after a successful retry | Misleads staff only until next tick | S |  |
| Ma33 | A manual tick that did nothing still lists as an "ok" run | Cosmetic noise in the runs list | S |  |
| Ma45 | Write-conflict resend covers only chained runs' writes, not every job's finish | Generalization; no observed failures cited | S |  |
| Ma49 | A tick that finds its chain still live is recorded with no counts | Page already draws it as "worked, nothing counted" | S |  |
| Ma90 | `recurringJobs.health` still reads up to a cap of rows per job for full counts | Bounded by `HEALTH_CAP` with `capped` (`recurringJobs.ts:~576-581`); only matters if a page draws full counts | S |  |
| Ma94 | A cron killed mid-tick reads as killed forever until a later tick; it never ages into stalled | cronLiveness.ts:9-10 still goes running then killed with no further aging; killed already reads as a failure, so nothing is hidden | S |  |
| Ma100 | A kill recorded after the day was rolled up never reaches the daily bars | Staff-only history accuracy; rare | S | `rollup-accuracy` |
| Ma102 | Inbox drift repair parks rows by the shared rule though its own walk keeps retrying them | Still true: inboxItems.ts:461 and :531 call recordFailure without park:false (recurringWork.ts:136 supports it); Health already reads them right | S |  |
| Ma110 | A held tail's stall or lateness can show up to ten minutes late on the sidebar | Accepted for cost (Ma91); tooltip says so | S | `cron-cost` |
| Ma156 | Health's ORS tile wraps oddly; Cloudflare vs R2 named inconsistently across pages | Still mixed: healthWords.ts:140,142, overviewData.ts:545, core ledger.ts:81 | S | `machinery-polish` |
| Ma159 | Health's owed-passes read scans the newest campaign's passes on every summary | ~22 KB typical; store an owed list if the usage page shows it | S | `cron-cost` |
| Ma166 | A gave-up chain's failed run shows red on Health's week but not on the rolled-up day | Staff history accuracy | S | `rollup-accuracy` |
| Ma282 | Machinery Health can keep showing *refresh hazard weather*'s failed tick (*0 hazards refreshed, 5 failed*) after later ticks succeed; seen on dev 2026-12-10 and 2026-12-11 | Display only. The heartbeat's `lastError` is set by a failed tick and never cleared by a good one, and Health draws it while the cron reads *retrying* — which a hazard still in `jobFailures` keeps it in; and a deferred hazard's quiet ticks write no run row, so the failed run stays the newest. Which of the two was seen isn't confirmed on dev | S |  |

### Imagery (8)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo27 | Controls to override which imagery pass a lake shows | Server write exists (imageryOverrides.ts) but neither skater app reads overrides (no `passOverrides` caller in apps); blocked on B04 honoring them | S | `B04` |
| Ma18 | Drop the `imageryRuns` table, unused since its history was copied | No longer written (`imageryLive.ts:245`), still in `schema.ts:2048` and read by the one-shot copy `cronRunJobs.ts:576`; harmless on a fresh prod | S | `schema-narrows` |
| Ma19 | Live tail of a cut's log while it runs | Feature nicety | M |  |
| Ma22 | Fly's app-log endpoint is undocumented; if it changes, a cut loses Fly's own lines | Watch item; exit event still kept | — |  |
| Ma25 | Health can't say how many stopped cut Machines are waiting to be cleared | `stoppedMachines` stored on the pump job row (`imageryLive.ts:295`, :372) but no Health read carries it (Ma106) | S |  |
| Ma106 | Health can't draw N stopped Machines waiting: no read carries the pump's count | Still open: healthModel.ts:224 takes stoppedMachines but no route passes it and no server read returns it | S |  |
| Ma279 | The cutter (`scripts/imagery/cut-granule.sh`) has no deadline of its own, so a hung cut ends only at the pump's hour (`HUNG_CUT_MS`) with no exit to record | Bounded since Ma32 (#244): the pump destroys a cut's Machine at the hour. A `timeout` in the image would end it sooner and say why | S | `cut-deadline` |
| Ma280 | A backfill's Machine (`fan-out.sh`, auto-destroy on) is bounded by nothing: the pump's sweep leaves it alone, so a hung one runs until destroyed by hand | Backfills are operator runs, watched, and not a prod-init step; the cost is one Machine's minutes. Ma279's deadline would bound it too | S | `cut-deadline` |

### Inbox (4)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In11 | The old `moderation.resolveFlag` mutation has no caller in the app any more, but 15 test files use it as a fixture | Still exported (`moderation.ts:1368`) with no web caller. It is guarded (capability, own-content rule, the Inbox verb check at :1404), so it's dead code, not a hole | M | `inbox-tidy` |
| In16 | Test gaps left by the Inbox wave: the carried `via`, alert verdicts and restore-and-dismiss in the heavy-rows matrix, and one-shot layout reads | Test-only debt. Nothing in the product is wrong because of it | M | `inbox-tidy` |
| In18 | Known Inbox limits: a row's permissions don't see a drawn bay's reach, an unfiled own ask is caught only by the write, undo reopens at most 500, and later flags close after the toast | Recorded as accepted limits. Each one fails safe: the write refuses, or the toast says so | — |  |
| In31 | A drawn-body item doesn't show nearby drawings, the drawing's distance or the skate's distance | No read serves them (no grep hits in convex or the inbox UI) | M |  |

### Inbox / Bodies (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In17 | One Bodies preview read asks for sibling requests without a byte budget | Still true: `askersOf` calls `openSiblings(ctx, request, ASKERS_CAP)` with no `room` (`bodies.ts:874`). That's up to 20 questions × 50 rows, so it could only pass the read limit if a body had many open asks carrying catalog polygons | S |  |

### Inbox / Reports (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In28 | Inbox links to Reports show *Coming soon* or are missing | Still true (`inbox/inspector/ComingSoonLink.tsx`, `AroundSheet.tsx:59`). Waits for the Reports mode | — |  |

### Inbox / legacy editor (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In27 | Lake asks filed by a script (the dev seed) are still decided only in the old lake editor | Still true: `origin: 'seed'` asks file no Inbox item (`corpusRequests.ts:1212`), and the old editor's route still exists (`routes/admin.water.$id.tsx`). Only the dev seed files them, so prod never gets any | S | `legacy-retire` |

### Inbox map (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In30 | An Inbox item's map has no aerial photo, and catalog candidates get no NAIP imagery | Still true: a test asserts no item map draws an aerial (`inbox/map/ItemMap.test.tsx:68-90`). `InboxMap` takes `aerial`, but only Class conflicts passes it | M |  |

### Inbox seed (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In19 | The Inbox seed logs to a gitignored JSON file instead of the import-runs table | No `seed_inbox` kind exists in schema or enums. The seed is dev-only tooling | S |  |

### Kit (9)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma50 | A Machinery lane's name truncates beside a long tail; the tail should truncate instead | Kit polish | S |  |
| Ma107 | Health's kit candidates still live in Health's folder | Not among the 2026-12-07 promotions; promote when a second page needs one | M | `kit-promotions` |
| Ma148 | Ledger kit candidates still live under ledger/ | Not promoted | M | `kit-promotions` |
| Ma153 | Change rate's Effective from uses the browser's native date input | Still true: ledger/sheets/ChangeRate.tsx:324 type="date"; needs a kit day field | S | `kit-promotions` |
| Ma154 | More kit candidates under ledger/ and weather/ (MonthPicker, LimitedMeter, day field, etc.) | Not promoted | M | `kit-promotions` |
| Ma182 | The WeekBars kit candidate stays in family/ | Not promoted | S | `kit-promotions` |
| Sh6 | Two InsetCard components for one idea | Both still exist (skater/panels/InsetCard.tsx, kit/inset-card.tsx) | M | `kit-tidy` |
| Sh7 | The kit AppShell doesn't use the console's narrow-screen rule | Kit polish | S | `kit-tidy` |
| Sh9 | The life strip jumps when web fonts land late | Preloads exist since #108 but the strip still re-lays on fonts.ready (life-strip.tsx:264); accepted by ruling 14 | S |  |

### Ledger (15)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma120 | Expo push sends aren't metered on the ledger | Only if the founder wants push counts; invoices cover the dollars | S | `ledger-meters` |
| Ma121 | Convex, Vercel and Clerk usage is never read by API | Invoices carry it; an API meter per provider is optional | M | `ledger-meters` |
| Ma122 | Anthropic and TypeSafe are invoice-only; no token meter | Waits on extraction moving onto Convex | M | `ledger-meters` |
| Ma125 | A level meter's month prices days with no reading as zero (undercounts) | Undercount only, never invented; carry last reading forward if it matters | S |  |
| Ma126 | The Fly backfill can miss an attempt settled between its cutoff and the deploy's first flush | Now marked not a prod step: prod has no attempt from before the live meter (the cutover list says so). A dev-only gap of a few minutes of machine time | — | `prod-init-steps` |
| Ma128 | No free allowance is subtracted, so a free-tier provider must have no price row | Documented design call; add freeUnits only if a provider bills past an allowance | S |  |
| Ma135 | Fly has one machine-minute rate, but the summer aerial runs other machine sizes | Only if aerial minutes are metered too | S | `ledger-meters` |
| Ma137 | Resend's meter counts an idempotent replay twice | Small overcount; fix if it disagrees with Resend's dashboard | S | `ledger-meters` |
| Ma138 | Ledger season/totals reads could reach ~868 KB a call at worst | Only at a 500-invoice ledger; ~9 KB measured | S |  |
| Ma141 | Only one limit per meter can be in force (Open-Meteo's four can't all be typed) | Fork 13 went (a) one per meter; (b) later changes no page types | M |  |
| Ma143 | A limit scheduled for a later day shows only after the next write or rollup | Accepted for cost; at most ~6 h | S |  |
| Ma145 | An ?invoice= link to another season reads as not found until that season is picked | Add the season to the link if it bites | S |  |
| Ma146 | A feed row on a rate version opens the Rates sheet, not that meter's history | Polish | S |  |
| Ma155 | Dollars by month's headers crowd and values touch dividers | Spacing pass on DollarsByMonth.tsx (untouched since #207) | S | `machinery-polish` |
| Ma162 | Many rate-note edits can push older rate changes out of the 500-row history window | Only if notes are edited often | S |  |

### Legacy (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma67 | Remove the old `/admin/imports` redirect once old logs no longer matter | Still present: `apps/web/src/routes/admin.imports.tsx` | S | `imports-redirect` |
| Ma68 | `CatalogCoverage` still lives on the legacy `/admin/dashboard` | `routes/admin.dashboard.tsx:5`, :132; moves when the page retires | M |  |
| Ma79 | An unknown `?campaign=` on the old imports URL lands silently on Enrichment | With Ma67 | S | `imports-redirect` |

### Legacy editor (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In29 | Bay-request queue, landmark tool and the review-watch pieces still live only in the old editor | All still present and used only by `routes/admin.water.$id.tsx` (`BayRequestQueue.tsx`, `LandmarkTool.tsx`, `ReviewClosedNotice.tsx`). They retire with task modes (Bo23) | M | `legacy-retire` |

### Machinery (5)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo38 | Confirm the dry-run row label fix on a real dry run | Code done; a dev look at any dry run's row; no launch risk | — | `dev-counts` |
| Ma109 | Health has no board status keys (tab panels, arrows, type to jump) | Still open: no usePaneKeys or type-to-jump in components/admin/machinery (present in bodies, corpus, people boards) | M |  |
| Ma152 | A quiet cron's runs drawer says No runs yet though it ticks daily | Family pages fixed (familyWords.ts:85 NOTHING_TO_DO_YET); the shared crons drawer still defaults to NO_RUNS (machineryWords.ts:145), not checked per caller | S | `machinery-polish` |
| Ma184 | On narrow Weather or Imagery pages, a cron opened from the keys loses focus | Accessibility polish; fixed on family pages only | S |  |
| Ma185 | A scrolled-away decided divider takes its description with it in the middle list | Virtualization polish | S |  |

### Machinery web (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma16 | Pages judge liveness on the browser's clock, so a skewed clock shows late/Wait early | No server-clock offset in web (`git grep serverClock` finds none); server refuses the press anyway (toast) | S |  |
| Ma52 | Server-only judgments lag the page's ten-minute read clock | Always errs toward refusing/showing more | S |  |
| Ma82 | Read failures are toasts on some Machinery lists but still printed in place on Imagery's granule list and other console lists | D268 sweep; Imagery's attempt log already toasts (`imagery/AttemptLog.tsx:165`), others not checked one by one | M |  |

### Merge/unmerge (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co21 | Merging into a very large lake (Winnipesaukee, Champlain) is refused as too heavy, so duplicate and orphan-bay decisions on those lakes can't be taken | Still true: the refusal text in `lib/mergeLoad.ts:48` says "isn't built yet". It refuses plainly and loses no data. The fix (the merge run in steps, like the unmerge) is large. Raise it if big-lake cleanup matters before launch | L |  |
| In9 | Drawings merged before B01-5d still say pending, and a skate that names the merged-away lake only in its secondary list isn't moved | Still true: the merge moves skates by `by_water_body` on the primary id only, and the comment says the list-only case "stays as it is" (`waterBodies.ts:5060-5085`). Pending legacy rows exist only on dev, so a fresh prod never has them | S |  |

### Neighbor index (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma216 | The search padding covers 30 m only up to about 48.2° N; the corpus stops at 47.5° | Only if the corpus extends north of 48° | S |  |
| Ma217 | A console button to discard a parked neighbor walk | Operator convenience, after B01 | S | `geo-walker-health` |
| Ma218 | Health shows a neighbor walk's failures only once it parks, not the halvings before | Visibility polish, after B01 | S | `geo-walker-health` |

### Notifications (9)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma202 | A notification tick's daily count can include a tick whose run record failed to write, overstating the day by one tick | Only if the recorder's failure log is ever seen; counts only, no delivery effect | S | `notif-counts` |
| Ma203 | The "prompt unreported skates" sweep can count prompts to the next UTC day when its tick straddles midnight | Still true: `cronJobs.ts:627-635` has no `passesTick` for the sweep (flush and retry do, l.376-391, 582-591); an off-by-a-day count | S | `notif-counts` |
| Ma210 | Send a test to me refuses an admin whose app profile has no address even though Clerk could reach them | Still true (`machineryNotifications.ts:81` refusal); a staff-only test tool; refusal is honest, not misleading | S | `notif-test-press` |
| Ma211 | Each test press is logged as an action on the presser themselves, so it shows in their People history | Still true (`machineryNotifications.ts:23` audit on presser's own user); admin-only, one a minute | S | `notif-test-press` |
| Ma212 | The prompt sweep's quiet ticks don't carry their counts into the run the way flush and retry do | Same fix as Ma203 (make the sweep `passesTick`) | S | `notif-counts` |
| Ma223 | The cron cards' last-run counts come from different sources because Health's summary carries no counts | Internal consistency, display only | S |  |
| Ma224 | Two notification-page pieces could be promoted to the kit when a second page uses them | Kit tidiness, conditional | S | `kit` |
| Ma225 | A 30-day total says "at least N" when the first days were simply quiet, though the number is exact | Wording precision; needs a recorded counter start | S |  |
| Ma226 | The "N due" amber warning is judged on a read up to ten minutes old, not the viewer's now | Only if a stalled flush is ever missed | S |  |

### Overview (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma95 | Overview cron card tints only the state word and truncates long cron titles | Render polish against the board | S | `machinery-polish` |
| Ma101 | Before the listing backfill runs, the Overview's corpus row is missing | Cosmetic; the listing backfill is on the prod cutover list (`docs/deployment-and-release.md`), so prod runs it at init | — | `prod-init-steps` |
| Sh5 | Every ETL import batch makes the Overview re-run its counts and feed | importRuns.ts still patches the run row per batch (`progressAt`); costs only while staff watch the Overview during an import | M |  |

### People (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Pe26 | Verify the People rows backfill on real suspended/banned people | A dev check on legacy rows; a fresh prod has no pre-existing rows to backfill | — | `dev-counts` |
| Pe27 | The post-restore chooser on the phone | The phone has no restore at all; belongs to the skater-app phase | M | `B04` |

### Photos (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Sh14 | "The same image" on a photo item isn't symmetric after a takedown | Ruled to wait (ruling 29); nothing public is hidden; needs a content hash on photos | M |  |

### Place names (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co31 | Place-names board pieces not built: "Names loaded <date>" in the status bar and the Filter menu | No Filter menu anywhere in Corpus. The status bar keeps *Last campaign* | S | `corpus-board-gaps` |

### Places/towns (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Bo5 | Two same-named, same-kind towns in one county would read alike | County label shipped in #138; the same-county case has no known instance; a dev count is a nicety | S | `dev-counts` |
| Bo8 | The namesake check could read a small mirror table of boundary names instead of polygons | Main problem fixed in #143 (one read per name per run); the mirror table is an optimization | M |  |
| Bo39 | Ownership / public-land data so border calls come from data | Blocked on choosing a parcel or protected-area source | L |  |

### Pre-Season Pass (3)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co32 | Recomputing hazard recurrence times out on lakes with thousands of hazards | Still open (no paged recompute). Such a lake is parked and the pass opens without it. No lake comes near that size on dev or at launch | M |  |
| Co33 | Each failed recompute costs the rollover a day, and a late first failure can leave the pass stuck computing | Partly eased: Rollovers now has *Resume the pass* (`machineryRollovers.ts:598`, D414, #233/#236) and a test for Co33's edge (`machineryRollovers.test.ts:1264`). The watchdog step itself isn't built | S |  |
| Co34 | The promotion member-link job's page time was never measured on the cloud, and a pin can be promoted alone before the job reaches it | The guard half was accepted by the governor and is pinned in `featureMembers.test.ts:683`. Only a dev timing read is left | — |  |

### Pre-Season Pass / Hazards (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Co2 | A list across all lakes of the season's automatic hazard merges, with Unmerge | Unmerge exists per lake (Body console Hazards and History, 7d). The cross-lake list needs a mock first and isn't scheduled | M |  |

### Privacy (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma20 | The erasure walks' continuations aren't recorded as runs of their cron (weather and retention parts done) | Remaining part waits on the Privacy page (Ma86) | M | `privacy-page` |

### Retention (9)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma164 | Retention doesn't show MB freed | Only if wanted; needs byte counts in the photo jobs | S |  |
| Ma168 | The photo-files sweep reads without a byte/row budget (~8,000 rows a transaction at worst) | photoPurge.ts:274-300 takes 20 attempts but each reconcile's window read is unbudgeted; worst case still under Convex's limits and photo volume is small | S |  |
| Ma169 | Two maps name the photo-rotation work differently | Still true: lib/cronJobState.ts:54 vs recurringJobs.ts:650 | S |  |
| Ma170 | The departed-skater sweep's per-account passes all patch one run row and conflict | Unmeasured; a page out of retries rolls back and is retried the next day (no data loss); measure on a seasonal batch before the first season close | S |  |
| Ma175 | Re-driven deletions and deferred photos count as work, so runs can look noisy | Per D376; narrow if the runs list gets noisy | S |  |
| Ma176 | Two concurrent chains of one deletion count kept twice | Count-only, rare | S |  |
| Ma177 | The cut-off check reads only the newest run, so an older pending pass that dies reads ok | Six-hour window, rare; add an index if seen | S |  |
| Ma187 | Account deletions without people.read can't happen today | Only matters if Machinery opens to moderators | — |  |
| Ma188 | At phone width the Account deletions heading truncates beside Leaving | Spacing pass | S | `machinery-polish` |

### Retry (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma258 | The daily retry's other lanes still give a piece 8 MiB against the real remaining budget, so one retry transaction can exceed half | Under Convex's real limit; a retry-wide ceiling with lane owners | M |  |

### Rollovers (5)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma255 | A lake whose rollover decision reads more than 4 MiB fails every July and every retry and stays active | Heaviest measured 0.5 MiB; raise the retry's limit only if dev parks one | S |  |
| Ma256 | "Resume the pass" can restart a pass whose unrecorded run is still going | Admin-only edge (same as `startNow` always could); fix by recording every start's run or refusing a recently changed pass | S |  |
| Ma257 | A walk's measured cost leaves out retried pages, so the expense warning can read a bit low | Page says "about"; minor | S |  |
| Ma261 | The standing check's run row can't link to its walk's run on Corpus | Navigation polish; words say where it is | S |  |
| Ma263 | For up to ten minutes after 1 July UTC the next July row is missing | Cosmetic once a year | S |  |

### Run reports (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma249 | Simultaneous reports on an idle fold lane conflict and retry; check dev's insights after deploy | All conflicts retried and landed locally; a scheduled wake only if dev shows many | S |  |
| Ma251 | The folds add roughly 1,500 function calls a day in season; confirm on the usage page | Small, estimated cost; a usage-page check | — | `usage-page` |

### Shell (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma230 | At phone width (360 px) the status bar overlaps its keys and the page kicker truncates | Shell phone-width pass; staff console on a phone; same shell issue as the Inbox register's status-bar row | S | `shell-360` |

### Skater map (9)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma189 | Serve body outlines as immutable files on R2 behind a CDN instead of a Convex read | Row itself says after launch, only if outline reads lead the usage bill; skater map already reads outlines through one function (B01-3x, D381) | M | `map-read-cost` |
| Ma190 | Move hazards, bounties and sub-area viewport reads onto the shared tile keys | Under a GB a month saved at 1,200 members; scaling that is not near | L | `map-read-cost` |
| Ma192 | Revisit the map tile size (one zoom finer) once dev usage is known | Tuning against usage data; no correctness risk | S | `map-tuning` |
| Ma193 | Add a third, coarser outline level for far-out zooms | Only if outline bytes lead the usage page | M | `map-tuning` |
| Ma194 | Unlisting a giant lake also reads its two outline rows, about doubling a prune page; measure on the next campaign | Measurement on a campaign; pages already bounded | S | `campaign-measure` |
| Ma196 | The tile row cap (1,000) and scan budget vs future corpus growth; densest real tile is 617 | Headroom exists for the current corpus | S | `map-tuning` |
| Ma197 | On dev: confirm a second session on the same tile is served from cache and a report doesn't re-run the tile read | A dev verification an operator can do with two browser sessions; design proven in tests | — |  |
| Ma199 | A tile cut short is only logged on the server; shrink the tile if one ever is | Conditional on a log line ever appearing | S |  |
| Ma278 | A bay favorite still reads its bay's whole `subAreas` row (outline included) for a name and whether it stands | Ma191's lake half is done; bay favorites are few. Needs a slim bay row, so worth it only if bay favorites grow | M | `map-read-cost` |

### Support / Export (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| In12 | The data export says "some support didn't fit" even when it all fit, once the 400-message read is used up | Still true: `room <= 0` sets `capped` for any later ticket even if it has no messages (`lib/supportThread.ts:404-413`). Over-reporting only, never under | S |  |

### Toasts (2)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Sh3 | Legacy pages' refusal toasts name only the server's words, not the subject | Retires with each legacy page (no new features on legacy pages) | — |  |
| Sh11 | No screen-reader pass over the console's toasts | Accessibility pass never run; staff-only surface | S |  |

### Undo (1)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Sh10 | A cross-console History with Undo is built but mounted nowhere | Still unmounted (BodyLeftColumn.tsx:201 notes it) | M |  |

### Weather (12)

| id | the row | why it can wait | size | group |
|---|---|---|---|---|
| Ma2 | Show whether the weather gap repair actually closed yesterday's gaps (a before/after count) | Reporting nicety; repair runs regardless | M |  |
| Ma5 | Forecast when the Open-Meteo quota runs out at the current rate | No quota model in code; D158's 7,000 cap already enforced by the meter refusal (`machineryWeather.ts:843-844`) | M |  |
| Ma37 | The Open-Meteo meter can't split a day's calls by source (crons, season watch, app) | Reporting nicety | S |  |
| Ma41 | The filter append's real length is unmeasured; the 10:00 UTC repair assumes it ends in 3 h | #244 paced the append at 3,000 weighted an hour (a routine day ≈75 minutes by design); a dev run-record read confirms it, and the repair moves only if it overruns | S | `weather-dev-reads` |
| Ma42 | A weather cell failing day after day shows only one run at a time | Reporting change | S |  |
| Ma43 | When Open-Meteo's daily counter resets is unknown (meter assumes UTC midnight) | Ask provider or read real traffic | — |  |
| Ma46 | A past day missing entirely from the refetch is re-asked every run until it ages out | Bounded by the run budget; read `partialStill` on dev | S | `weather-dev-reads` |
| Ma54 | The audit row's `meterWeighted` stores a float like 719.999 | Still unrounded: `machineryWeather.ts:855` | S |  |
| Ma98 | Weather's detail lists a parked key under Still failing while the row says Parked; chain words precede the reason | Wording/ordering polish; STILL_FAILING still in weatherWords.ts:285 (not re-rendered to confirm) | S | `machinery-polish` |
| Ma158 | A dead chain's log is labeled Live on Weather's detail | Staff-facing words pass; misleads an operator, not a skater | S | `machinery-polish` |
| Ma276 | The gap repair's hole refetches aren't paced or budgeted, so a repair after a 4–27 day append outage can pass 600 calls a minute and, with the append, D158's 7,000 a day | Only after a multi-day append outage, not on a cold start (Ma40/Ma47 paced that); not new, the old 14-day reach cost the same. Pace them as the append is (`appendPauseMs`) if `rateLimit` causes show on a repair | S | `weather-pacing` |
| Ma277 | The bay append isn't paced or budgeted per batch: on its cold day ≈307 weighted a minute beside the filter append's ≈240, and a hung bay batch runs to the action limit | Together ≈547 a minute, under the provider's 600; the bay tier is small. The filter append's pause and batch budget, if the bay tier grows | S | `weather-pacing` |
## Can't tell (1)

| id | the row | what's unclear | size |
|---|---|---|---|
| Co29 | A bay re-fit applied again while the first re-fit's review is unanswered leaves the review's figures (area, overlap, mouth moved, the old shore) describing the earlier re-fit | It looks mostly fixed: the unchanged-derivation path rewrites the side row when the record differs (`subAreas.ts` `writeRefitRow`; #236 made the comparison deep). Whether `notKept` on a second re-fit should name the original drawing needs a test or the builder's word; then close it or build the rule | S |
