# Legal & feasibility checklist

The register of everything deferred or constrained by a **legal, terms-of-service, consent,
privacy, license, or feasibility** question — so nothing gated gets built by accident, and nothing
gets forgotten. One row per gate (`L#`), each with its status, the guardrail already live, and what
clears it.

> **Not legal advice, and not the review.** The review is **Q10** — one lawyer engagement before
> any launch past the friends alpha, which clears most of the 🟡 rows at once. This is the
> engineering-side tracker.

**What lives elsewhere, on purpose:** the *attribution obligations* per data source are the
register in [`04-integrations.md`](./04-integrations.md) § Attribution (this doc holds only the
gates among them); the *policy narratives* are [`docs/minors-and-age-policy.md`](../docs/minors-and-age-policy.md)
and [`docs/account-deletion.md`](../docs/account-deletion.md); the *accounts* not set up for legal
reasons are in [`05-accounts-and-credentials.md`](./05-accounts-and-credentials.md) § *Not set up,
on purpose*. A row here says *what's gated and why*; the mechanics stay where they're built.

**How to use it.** A change touches a gated area → check the row: ⛔ doesn't ship until the gate
clears; 🟡 ships only if the interim guardrail still holds. A gate clears → flip the status, record
the resolution in one line, and put the decision in `01-decisions.md`. **When the gates apply:**
the friends alpha runs on the interim guardrails; a broad launch needs Q10 done and every ⛔ resolved
or explicitly accepted.

Legend: ⛔ blocked · 🟡 shipped behind an interim guardrail, review still required · 🔬 needs a
feasibility pass before it's even a legal question · 🟢 cleared · ⏸ dormant by design

---

## The register

| # | Gate | Refs | Status | What clears it |
|---|---|---|---|---|
| L1 | ToS, privacy policy, assumption-of-risk enforceability, disclaimers | Q10, D3, D45, D295, D296 | 🟡 | the lawyer |
| L2 | Minors: none admitted while the minimum is 18; the read-only posture for 16–17 is dormant | D41, D294, Q10 | 🟡 | the lawyer confirms 18+ is enough as built; decide whether, and how, the minimum ever comes down |
| L3 | Deletion, retention, export — the policy wording | D62, D297, Q10 | 🟡 | the lawyer confirms the wording matches what's built |
| L4 | AGPL §7 App Store / Play distribution exception | D43, Q10 | 🟡 | the lawyer confirms the exception text before any store listing |
| L5 | Forum / Facebook / Google Group **ingestion** — republishing others' posts | Q8, D21 | 🔬⛔ | feasibility → consent model → ToS pass |
| L5a | The one-time private corpus extraction for design | Q8 | 🟢 | done; guardrails held |
| L6 | Machine summaries of human reports | Q9, D160, D151 | ⛔ | a liability review of any sentence a skater could read as a safety judgment |
| L7 | Strava API terms | D24, D58 | 🟢 | read 2026-07-24; push-only, brand kit met |
| L8 | Watch / health-platform provider terms, brand, health-data review | D24, D485 | ⛔ | per provider, at integration; Garmin accepted 2026-12-20, nothing built; the others not applied for |
| L9 | Path-cluster hazard deduction over our own tracks | Q11, L14 | 🔬 | volume + calibration + the L14 pass |
| L10 | OSM ODbL share-alike | D5 | 🟡 | bites only if we *publish* the derived database |
| L11 | Landowner takedown — the wording and any obligation | D48, D179, Q10 | 🟡 | the lawyer |
| L12 | PostHog session replay with minors and location | D29, D235 | ⛔ | masking + minor exclusion + `PRIVACY.md` update, before enabling; the SDK now ships with recording disabled at init |
| L13 | Data-source license conditions — Open-Meteo non-commercial; radar sources' size-dependent terms | D158, D355, Q14 | 🟡 | stays plainly non-commercial; re-read at scale; paid key or not is a launch call |
| L14 | Aggregate / heatmap privacy for our own tracks | D41, D42, D58 | 🟡 | built (Phase 08); device verification owed; derivations need their own pass |
| L15 | AGPL §13 network-service obligation | D157 | 🟢⏸ | dormant unless we run AGPL code as a service |
| L16 | Datasets with no published terms — ALSC, NYSDEC CSLAP | D130 | 🟡 | credited, never assumed permissive; ask if it ever matters |
| L17 | Privacy law outside the US — Québec Law 25, PIPEDA | Q16 | 🔬 | a separate pass before the first non-US region |
| L18 | Donations vs. app-store billing rules | Q14 | ⛔ | choose the vehicle; a link-out avoids the store's cut and review |
| L19 | Email compliance — unsubscribe, sender identity, postal address | D174, Q10 | 🟡 | one-click unsubscribe built; the lawyer confirms the rest |
| L20 | Google OAuth verification for the Photos Picker; Play's photo-permission policy | D207 | 🟡 | unverified-app screen and Google's 100-user cap for the alpha; verification with the store registration; Android holds no photo permission |
| L21 | Lake cameras: YouTube's terms and player rules, the New England road data agreement, other people's pictures shown until they object | D731, D738, D759, Q10 | 🟡 | YouTube's lines in the terms and the privacy notice; the lawyer's answer, asked with the other open questions. Not a gate (the founder, 2027-01-01) |

---

## L1 — ToS, privacy, assumption of risk (Q10) 🟡
The umbrella. A safety app's terms have to survive the *"peer observation, never a guarantee"*
framing (D3) and the assumption-of-risk acknowledgment (D45) being enforced as written.
- **Live:** interim [`TERMS.md`](../TERMS.md) and [`PRIVACY.md`](../PRIVACY.md); the 18+ gate (D294);
  the terms acceptance below, which re-prompts when `TERMS.version` changes (it replaced the
  versioned risk-ack, `RISK_ACK_VERSION`, retired by B03 §9 — the profile keeps its old stamps,
  unread).
- [ ] Lawyer engaged. [ ] Final ToS + privacy policy supersede the interim files. [ ] Terms
      wording reviewed; bump `TERMS.version` if it changes. [ ] The policy states D248's retention
      (L3).
- **Built (B03 §9, D295, D296; on dev once deployed):** the risk-ack retired; the terms are read to the end in the app,
  accepted in one line that also names the Privacy Notice, and recorded with their version and hash,
  three server stamps, the IP from the sign-in provider's session and an emailed copy; seven Know Before
  You Go questions are answered at sign-up and each season, misses never stored. For counsel:
  - [ ] Is a scroll-to-the-end clickwrap with a recorded version, stamps and an emailed copy
        enforceable as built, in each state of the coverage area?
  - [ ] Can one line have the skater *agree to* the Privacy Notice, or does that turn a notice into
        contract terms we don't want? Should a notice change ever re-ask (built: it doesn't)?
  - [ ] Does the Know Before You Go record help or hurt (a completed set of correct answers on file,
        each season), and is its wording right for that?
  - [ ] An IP read from the session's latest activity, seconds after the acceptance: worth keeping as
        evidence, and disclosed correctly?

## L2 — Minors (D41, D294) 🟡
The minimum age is **18** (D294), so no account belongs to a minor and whoever accepts the terms
is of age to accept them. Age is self-attested from a stored DOB. The posture D41 built for
16–17-year-olds — read-only, profile forced private, DOB scrubbed on deletion, minor status derived
at read time — stays in the code, unreachable by a new signup, and everything it would take to
bring the minimum back down is
[`docs/minors-and-age-policy.md`](../docs/minors-and-age-policy.md).
- [ ] Lawyer confirms a self-attested 18+ gate, and DOB collection + retention, for our regions.
- [ ] Decide whether the minimum ever comes down. If it does: which ages, whether a minor's
      acceptance of the terms holds, and whether a parental-consent flow is needed.
- [ ] Decide then whether minors may ever post public reports (a one-line flip if cleared).

## L3 — Deletion, retention, export (D62) 🟡
Built and decided: the request *is* the deletion; three buckets (erased / redacted at 30 days /
anonymized); a 30-day login grace; a JSON export. [`docs/account-deletion.md`](../docs/account-deletion.md).
The **wording** in the terms and privacy policy waits on Q10.
- [ ] Lawyer confirms the three-bucket model and windows. [ ] Export contents meet portability
      obligations (no tokens, nothing of other users').
- [ ] **D297 (being built, B03 §9):** the consent record outlives a deleted account by six years —
      severed from the account at finalization, then purged. Confirm six years (Maine's limitation
      period, the longest in the coverage area) and how tolling bears on it; that keeping it through a
      deletion request is permitted (a legal-claims exception) in each state; and the disclosure in
      `PRIVACY.md` and on the delete screens.
- [ ] **D248 (must land before the store launch, Phase B02):** the policy and the in-app delete
      confirmation say that deleted content is kept 30 days and then erased, content under a
      moderator's verdict is kept as evidence, the verdict record outlives the content, and what a
      data export contains in each case — see the roadmap's lawyer register.
- [ ] **D378 (B01-8g-1):** each account deletion leaves a record that survives finalization for 30
      days, holding only dates (asked, started, finished, each stage's times) and stage counts — no
      handle, name, email, Clerk subject or pointer to the account. Confirm it may be kept, and for
      how long (30 days: the founder's ruling, 2026-12-02, as built), and whether its exact times
      should be coarsened to the day (they can be matched to the tombstone's, phase B01 register
      Ma174).

## L4 — AGPL §7 store exception (D43) 🟡
Drafted in [`LICENSE-EXCEPTIONS.md`](../LICENSE-EXCEPTIONS.md); sole-copyright-holder keeps it
clean. ⚠ Distinct from L15 — this is *distributing our client* through stores whose terms conflict
with AGPL; L15 is *running someone else's* AGPL code.
- [ ] Lawyer confirms the text before any store listing (which also waits on the name, Q15).

## L5 — Ingesting the community's posts (Q8) 🔬⛔
Turning Google Group / Facebook posts into in-app reports: no clean API, members-only groups, and
a **consent** question before an access one. The data model holds `imported` as a source; nothing is
built. Direction and status: [`02-open-questions.md`](./02-open-questions.md) § Q8.
- [ ] Feasibility: authorized access to the specific groups. [ ] A consent model a lawyer blesses.
      [ ] ToS pass on the access method. [ ] Only then a phase.
- **Not gated:** the *outbound* bridge — posting a skater's own report to a list they belong to,
  opt-in, under their name ([`backlog/email-group-bridge.md`](./backlog/email-group-bridge.md)).
  Their words, their consent, their list; each group's posting rules are the only constraint.
- **Not gated:** the D71 search link into the community's own archive — we store nothing.

## L5a — The private corpus extraction 🟢 done
Learning from the group's history as design input is not republishing it. Done: 2,472 messages
(three seasons, re-parsed 2026-09-19), in `training_data/` (gitignored), used only for derived
findings — vocabulary, the boost seed, the access / sub-area signals that became D72/D73 and D60,
and A10's report-corpus classification. Stays private and PII-aware; re-runnable by the founder's
own membership. **What "private" means since 2026-09-18:** every message went through Claude
(Sonnet for the field labels, Haiku for the mention inventory) under Anthropic's API terms; only
the derived labels and counts are kept in the tree, no message text leaves `training_data/`, and
nothing is republished. D200's replay of the corpus happens only on a private, disposable Convex
deployment — testing, not publishing (a third *Not gated* case for L5 above). **From B01-7c (D308)**
the mention inventory's counts load into Convex for the admin console's Place names and Name
conflicts — by body, name and winter, counts only, read by moderators; the line holds there too: no
message text, no sender, no date finer than the winter.

## L6 — Machine summaries of human reports (Q9) ⛔
"Weather since" is facts, not AI (D19). Two derived estimates exist and ship **dark, operator-only**
— the ice-thickness instrument (D160) and imagery-derived freeze-up dates (D151) — which is the
boundary holding. Anything that summarizes *reports* for a skater waits. **Outside this gate by
its shape (D196, A10):** the author-side extraction that reads a skater's *own* prose into fields
they review and claim before posting — the author is the claimant, nothing is summarized *for* a
reader. Recorded here so the lawyer sees the line the decision drew.
- [ ] Liability review of any generated sentence that could read as a safety judgment (D3).

## L7 — Strava API terms 🟢 (read 2026-07-24)
Cross-user display of Strava data is forbidden even when public; AI/ML use is banned. So: **no
pull, ever**; tracks are recorded here (or imported by the skater) and **pushed** with
`activity:write`. The binding privacy constraint moved to us (L14). Full read:
[`research/native-track-capture-and-strava-push.md`](./research/native-track-capture-and-strava-push.md).
- [~] Brand kit on the connect / push surface (mobile-only today; `@skating/core/strava.ts`) — the wording and color, yes; the official button asset is still owed (register).
- [x] The consent explainer says we upload on the skater's behalf and never read back.
- [ ] Re-check the brand kit if a web connect surface is added.

## L8 — Watch and health-platform providers (D24) ⛔
Garmin / COROS / Polar partner terms and brand; HealthKit entitlement; Health Connect's Play
health-data review — [`backlog/partnerships.md`](./backlog/partnerships.md).
- **Garmin: accepted into its developer program on 2026-12-20; nothing Garmin-specific runs yet.**
  The agreement the founder accepted is not recorded in this repo; the founder's rulings on what
  Gli does with a Garmin-delivered track are (`backlog/partnerships.md`, *Founder rulings,
  2026-12-21*). Done ahead of the build: account deletion erases a Garmin-delivered track even on a
  report that stays, and Strava push refuses one (D485); the terms name Garmin among the
  third-party services, and the privacy notice says what will happen once Garmin can be connected
  (both 2026-12-21).
- [ ] Garmin, before any Garmin screen ships: mockups of it to Garmin ahead of its release, with
  no date assumed for the reply; the "Garmin [device model]" credit on every display of its data
  and in any map image sent beyond the app; no AI extraction, eval set or path clustering reads
  one.
- [ ] COROS / Polar: not applied for (2026-09-17).
- [ ] Per-provider ToS + brand checklist when each adapter lands. [ ] Play health-data review.
- **Not gated:** GPX import — a skater's own export file is not a provider integration.

## L9 — Hazard deduction from clustered paths (Q11) 🔬
Runs over our own tracks, so no provider's terms reach it; what's left is volume, calibration, and
the L14 privacy pass on *inferring* anything from clustered paths. Not before real paths exist.

## L10 — OSM ODbL share-alike (D5) 🟡
Attribution is met on every map view. Share-alike bites only on *redistributing* the derived
`waterBodies` database; in-app display is a Produced Work. The public region `.pmtiles` on R2 is
Protomaps' own ODbL build, clipped by tile and served unmodified — a copy on a public bucket, under
the license it already carries; one sentence for the lawyer, not a gate.
- [ ] If the extract is ever published, publish it under ODbL (wording with Q10).

## L11 — Landowner takedown (D48, D179) 🟡
Built: the reversible soft-delist (Phase 01), the `takedown` request kind and moderator queue
(A07b), and the no-public-access ruling (A06f). The **wording** and whether there's an *obligation*
to honor a request wait on Q10.
- [ ] Lawyer confirms the policy and the intake wording.
- [ ] Hardening: a suppression list so a removed body can't be re-created from a track (D48 edge).

## L12 — PostHog session replay (D29, D235) ⛔
Ships off, never for `isMinor`, starts only after the profile resolves. **PostHog itself is now
wired on web** (D235) — events, identity, autocapture, a flags harness; errors stay Sentry's
alone — and replay is the one piece held back: `disable_session_recording: true` at init rather than left to the project's
dashboard toggle, so a remote switch cannot start a recorder the client never armed and turning it
on is a reviewed code change. `posthogOptions.test.ts` fails if that line is flipped.

Identity carries the Clerk `userId` only — no email, no name, no person properties — so what
PostHog holds today is counts and a pseudonym, not PII. That is deliberate while the minor-data
posture waits on Q10, and it is also what keeps this row's exposure limited to replay.
**Which product, if replay ever happens, is now an open question rather than an assumption.** D29
named PostHog because PostHog was the one being added; Sentry has replay too, and Sentry already
owns the redaction pipeline this row demands (`redactSentryEvent` strips coordinates, home
location, date of birth, bio and credentials). Picking the one that already has the machinery is
worth weighing against adding it twice. Either way replay is enabled in exactly one of them.
- [ ] Pick the product (PostHog or Sentry) — D29's naming predates PostHog's wiring.
- [ ] Clear the replay scaffolding the setup wizard left in the PostHog project: a 30-day
      `session_recording_retention_period` and a provisioned `recorder_script`. Both are inert
      while recording is off at init, and both become this row's business the day it is not.
- [ ] Input masking on (coordinates, PII); minor exclusion verified; `PRIVACY.md` updated — before
      enabling in prod.

## L13 — Data-source license conditions 🟡
The full attribution table is `04-integrations.md` § Attribution; the rows that are *gates*:
- **Open-Meteo's free tier is non-commercial.** A condition, not a courtesy, since A06h runs a
  corpus-wide cron on it. It's one of D158's three triggers for the paid plan, and the only legal one.
  ⚠ **Q14's donations must not turn the project "commercial"** in Open-Meteo's sense — check their
  definition before the donation vehicle goes live; a $319/yr plan is the fallback.
  **Through our own Worker (D355) changes nothing here:** the requests are still ours and still
  under the free, non-commercial terms. Whether launch needs the paid key (commercial license,
  dedicated endpoint, no shared-address limits) is open — a founder call before any launch past the
  friends alpha.
- **Radar (A06h §6, unbuilt):** RainViewer's free tier is *"personal, educational, small-scale
  community use"* with mandatory credit — a size-dependent license to re-read past ~1,000 users;
  the Iowa Environmental Mesonet is academic courtesy (cache and proxy, never point clients at
  it); NWS/MRMS is public domain. Applies when the workstream lands.
- **Copernicus** attribution is required and rendered (`copernicusCredit`, both clients) 🟢 —
  ESA's form is "Contains modified Copernicus Sentinel data"; the rendered string drops "Contains
  modified" (register: *Data credits the apps don't render*).
- **Synoptic / MesoWest** (the station-bias study, `backlog/weather-stations.md`): read the free
  tier's terms before registering — an AGPL non-university app may not fit them.
- **Lake Stewards of Maine** ice-in / ice-out data (A06e PR 4): "©", no license — validate our
  phenology against it freely; ask before republishing any of it.

## L14 — Privacy of our own aggregate tracks (D58) 🟡
The L7 pivot made *our* privacy model the only one protecting skaters. Decided and built
(Phase 08, `gpsActivities.listTracksForBody`, each gate convex-tested): **publish-is-consent** (no
k-anonymity), minors out by construction, put-in-gated endpoint clipping, a person-level opt-out on
both surfaces. Since D488 (2026-12-21) the layer reads only the last ten days of skates and draws
them as hexagons on a lattice, never as lines; a mark lights only for a cell a kept path passed
through, and on the coarser lattices a clipped path is trimmed further first, so a mark stays at
least a put-in mark's width on screen from where the put-in was wherever the cut could be made out
(`trackClipTrimMeters`, `marksRespectClip`), which keeps it off the put-in for a start that runs
straight; and the layer gives each skate's start out only to the hour. Still 🟡 for two reasons:
- [ ] Device verification of the aggregate layer (the roadmap's *Owed*).
- [ ] The derivations over it (L9) need their own pass; the substrate rules still govern them.

## L15 — AGPL §13 for a service we run (D157) 🟢⏸
Running a *modified* AGPL program as a network service obliges us to offer its source to the
service's users. D157 borrows LibreWXR's approach and deploys none of its code, so nothing applies.
Flips to 🟡 if we deploy LibreWXR, vendor AGPL code into the cutter, or adopt any AGPL component in
a server role. Cheap to satisfy if it ever bites — our own code is AGPL — the trap is deploying
without noticing. For our *own* §13 obligation the About screens' link to the public repository is
the source offer.

## L16 — Datasets with no published terms 🟡
- **Adirondack Lakes Survey** (D130): no terms anywhere on the site, a blanket `robots.txt`
  disallow, an invalid certificate. Founder call 2026-08-08: scraped **once**, serially, with an
  identifying User-Agent, archived so it never repeats; credited as the source; depth only (the
  coordinates are pre-GPS and unused).
- **NYSDEC CSLAP:** the hosting item's `licenseInfo` and `accessInformation` are both empty.
  Credited, never assumed permissive.
- **LAGOS-US DEPTH** is *not* in this row — its rights are recorded as CC BY 4.0 in
  `depthSources.ts`, and the fetcher refuses to run if the served statement differs.
- [ ] If either source ever objects, or before a broad launch if the lawyer wants it: ask.

## L17 — Privacy law beyond the US (Q16) 🔬
Québec's Law 25 and PIPEDA are a separate consent and privacy pass from Q10's US one, and the
first thing a Québec expansion needs after data sources. Not started; triggers with the demand
signal ([`02-open-questions.md`](./02-open-questions.md) § Q16).

## L18 — Donations vs. store billing (Q14) ⛔
An in-app "support the developer" payment can be read by Apple and Google as a digital purchase
that must run through store billing at their cut, and can draw review; a link out to a web page
generally isn't. This is why Q14 leans to a link-out (buymeacoffee). Nothing ships in-app until the
vehicle is chosen with this in mind — and see L13 for the Open-Meteo side of the same decision.

## L19 — Email compliance (D174) 🟡
Built: one-click unsubscribe (`List-Unsubscribe` + `-Post` headers, a per-person secret, honored
before the next send); mail only for the types a person opted into; the sending domain is
CNAME-verified. For the lawyer with Q10:
- [ ] Whether the digest counts as commercial mail under CAN-SPAM (which would require a physical
      postal address in every footer) or as transactional/relationship mail.
- [ ] Sender identity wording in the footer once the name is final (Q15).

## L20 — Google Photos and Google Play photo access (D207) 🟡
- **Google OAuth verification.** *From Google Photos* on the web (A10-8) asks for
  `photospicker.mediaitems.readonly`, from the Firebase project that also holds Clerk's Google
  client — so the project stays **in production** (publishing status is project-wide; testing mode
  would lock Google sign-in to test users too). Until Google verifies the scope, a picker sees
  Google's *unverified app* screen and clicks through *Advanced*, and Google caps an unverified
  app at 100 users — the alpha's guardrail. Verification comes with the Play and App Store
  registration (founder call 2026-09-28): the verification review (the consent screen's branding, the privacy notice's Limited Use
  disclosure, which `PRIVACY.md` carries since A10-8, and a demo of the scope's use). Nothing is
  stored past the pick, so there is no token-security assessment to prepare for.
- **Google Play's Photo and Video Permissions policy** (enforced since 2025-05-28): only apps
  whose core function needs broad library access may hold `READ_MEDIA_IMAGES` /
  `READ_MEDIA_VIDEO`. Gli holds neither — the manifest blocks them, and `appConfig.test.ts` fails
  a build that would bring them back — so there is no declaration to file. If a later feature
  wants the library on Android, this row is the gate.

## L21 — Lake cams: other people's pictures and players (D731) 🟡
Phase B10 shows public cameras that look at a lake. Three things decide what we may show. All were read
2027-01-01.
- **YouTube's terms and player rules.** Embedding is allowed when the owner left it on. The
  [player rules](https://developers.google.com/youtube/terms/required-minimum-functionality): nothing over the
  player, at least 200 by 200 pixels, one on a screen starting by itself, and our app identified to YouTube. The
  [developer policies](https://developers.google.com/youtube/terms/developer-policies) ask more:
  - *Storage (III.E.4):* what we keep from the API is deleted or fetched again within 30 calendar days. An
    "off" camera may not hold a video id, title or channel name from the API longer than that. What staff typed
    is ours to keep (B10 §2.5).
  - *Our terms (III.A):* they link [YouTube's terms](https://www.youtube.com/t/terms) and say that people using
    Gli agree to them.
  - *Our privacy notice (III.A):* it says Gli uses YouTube API Services, links
    [Google's privacy policy](http://www.google.com/policies/privacy), and says what is collected and shared,
    that YouTube may show ads, and that it may keep cookies in the browser. People agree to it before they use
    the feature, which our acceptance at sign-up already does (D295).
  - *Also:* no new metrics made from its data, each embedded video looked up for *Made for Kids*, and no extra
    Google Cloud projects to get more quota. One for dev and one for production is
    [allowed](https://developers.google.com/youtube/terms/developer-policies-guide).
- **The New England road data agreement.** The
  [terms](http://nec-por.ne-compass.com/DeveloperPortal/Home/Terms) grant "non-exclusive, limited, and revocable
  rights to use, reproduce, and redistribute the Data". We must credit Maine, New Hampshire and Vermont's
  transportation departments, use no logo of theirs, not misrepresent the data, and not claim it or speak for
  them. They can end it without notice.
- **Everyone else's still pictures.** We copy a picture from its owner's site and serve it again, unless its
  owner or its terms say no.
- **Live guardrail, to ship with the first cameras:** the credit and a link to the owner on every camera; the newest
  picture and the day before it kept, never more (D759); a way to ask that needs no account; every picture down before anyone proves anything;
  the "no" kept on the camera's row (D731). Nothing from a list of unsecured cameras.
- [ ] YouTube's lines in `TERMS.md` and `PRIVACY.md`, before the first YouTube camera shows. Written
  2027-01-01. The founder approved the wording as written that day, and asking everyone to accept again. It
  merges with that camera.
- **Not a gate** (the founder, 2027-01-01): all 37 cameras show in full at launch, the nine pictures with no
  terms found against them included, because the takedown ships at the same time.
- [ ] The lawyer's answer, asked later in one batch with the other open questions (Q10). **The question, as it
      should be sent:**

> Gli is a free app, run by one person, for people who skate on natural ice. We show still pictures
> from public lake webcams, such as a marina's or a resort's, on that lake's page. Our server copies the newest
> picture from the owner's own public web page every few minutes and shows it to our users, with the owner's
> name and a link to their site. We keep the last 24 hours of pictures, about one each half hour, so people can see what the
> lake looked like before dark, and delete each one after that. We choose the cameras ourselves. We leave out
> any whose owner or website terms forbid it, but where we find no terms either way we show the picture without
> asking first, and take it down as soon as the owner asks. Is that an acceptable copyright and terms-of-use
> risk in New York and New England; does taking pictures down on request protect us at all, given that we
> and not our users pick them; and is there anything we should change, such as asking each owner
> first, showing a smaller picture, loading it straight from the owner's site instead of copying it, or what we
> do about people who happen to be in view? Does holding a day of pictures rather than one change the copyright risk, does it change
> anything about those people, and is a day short enough?
