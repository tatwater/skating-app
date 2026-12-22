# Phase B08 — Every email in one voice: the HUD library, our own sign-in codes, and reports shared to the groups

*Every email Gli sends renders from one library in the HUD style, with a reference a person can
quote to support; sign-in codes come from our own sender; new bounties also reach skaters who live
nearby; and a skater can share a report to their state's Google Group.*

> **Status:** in progress, 2026-12-14. The designs are final in the Paper file *Gli · Emails*
> (pages *HUD direction*, *Group post*, *Sign-in codes*, *Notifications*, *From Gli Support* and
> *Staff*; the pre-HUD pages below the divider are archive only). §1 records the founder's rulings
> from the design rounds of 2026-12-09 to 2026-12-14, and the B08-3 rulings of 2026-12-15 and
> 2026-12-16. D442–D448, D451 and D452 are minted here.

Sources read: `CLAUDE.md`, `plans/README.md`, the roadmap's template and its deferred register,
`backlog/email-group-bridge.md`, phases B06 and B07, `04-integrations.md` § Forum / Facebook
bridging, Q8 and L5, and in the code `packages/email`, `lib/resend.ts`, `lib/emailBlocks.ts`,
`lib/notificationEmail.ts`, `lib/seasonWatchEmails.ts`, `lib/supportDigest.ts`,
`lib/supportInbound.ts`, `lib/supportThread.ts`, `lib/deployment.ts`, `operatorAlerts.ts`,
`notificationDelivery.ts`, `dataExport.ts`, `consent.ts`, `machineryNotifications.ts`,
`bounties.ts`, `core/notifications.ts`, `core/notificationsPage.ts` and `core/supportEmail/*`. The
dev Clerk instance's template list was read through its API on 2026-12-14.

---

## §1 — What the founder ruled

- **The HUD style everywhere** (corner brackets, a mono reference and time line, an uppercase
  tracked title, label-and-value rows, END OF MESSAGE). Group posts use a lighter version: no
  brackets, no REF, no END OF MESSAGE.
- **Every email ships with a dark mode**; the mocks are light only.
- **The REF is real** (D443): every email we send gets one row in a send log, its short code is the
  REF, the same code goes to Resend as a tag, and staff can look it up in the console.
- **Full names, never handles,** in staff mail. **Every heading** wraps evenly.
- **Notification footers quote the real settings label** they were sent under.
- **Sign-in codes move off Clerk's sender** (D444). This phase takes B07 §8 over. We send our own
  *Account locked*, and Clerk's *Sign in from new device* is switched off (since B08-4, D484, it is
  ours too).
- **New bounties also go to skaters who live nearby** (D445): home within their own digest drive
  time, the bounty switch on, no cap.
- **The group bridge is built here** (D446): a report goes only to its lake's states' groups (a
  border lake lists both, a lake in no group's state can't be shared); a 10-minute undo window; any
  skater not suspended or banned, at most 3 group posts a day, their own reports only, with a
  per-person switch staff can turn off; the reply address is the skater's group address (D442);
  group members who click through meet the sign-in screen. All four groups (VT, NH, Adirondacks,
  Maine) from the first day.
- **Gli keeps every message the groups send it** (D447): admins only, used by no feature, cleared at
  each July switchover, and not named in the privacy notice while nothing uses it.

The B08-3 rulings (2026-12-15 and 2026-12-16):

- **The whole post is shared** (D451), every report in it, to every group whose states hold one of
  its lakes: the union ("Share to 2 groups"). Sharing is offered on the skater's own post and in the
  New Report sheet's footer ("Also share to NHNordicSkating", unticked every time, per report tab; the
  button becomes "Post and share"). The designs are the Paper file *Gli · Web app · Review 3*, page
  *Sharing to groups*, boards 9.1–9.8.
- **A flag inside the 10-minute window cancels the share** (D451); the skater sees that it couldn't
  be shared, with no reason.
- **The group email carries** the skate's date and time, a caution line, and only the report's own
  hazards (D451).
- **The skater's group reply address is added to Clerk** as a secondary email (D451).
- **Gli's member address is `gli@post.skate.report`** (D452). It joins all four groups and sends the
  group posts.
- **The Adirondacks group covers all of New York; Maine's group is the Google Group
  `menordicskating@googlegroups.com`** (D452); the reference links follow it.
- **The archive starts on dev now, with the real groups** (D452).
- **The sign-in code is one box**: its six digits one unbroken run, unbroken in the plain text too,
  and never in the subject or the preview.
- **Two PRs**: B08-3a (the groups, the archive, the code box), then B08-3b (sharing).

The B08-4 rulings (2026-12-20, after the phase closed):

- **The five more of Clerk's emails become ours** (D479): passkey added, passkey removed, the two
  notices Strict user enumeration protection sends, and the invitation, each as a Paper mock and a
  template, in one PR.
- **The sign-in code comes first in its email**, the *Valid for the next 10 minutes.* line after it.
  The code is still never in the subject or the preview line (re-confirmed the same night).
- **Two more, the next morning** (2026-12-21): the sign-in code's *nobody can access your account
  without the code* goes, untrue since passkeys; and *Sign in from new device* becomes a sixth
  notice of ours (D484, §19), on with our sender rather than off.

## §2 — The library

`packages/email` becomes the only place an email's markup lives. It has one layout and a set of
blocks, and every sender passes data, never HTML:

- **The layout.** The masthead (the logo, the channel dot and label), the rule, the meta row (REF,
  the time in the recipient's zone, extras), the title, the body blocks, the footer and the END OF
  MESSAGE row. A `tone` of `ice` or `safety` colors the brackets, the dot and the rule segment.
  A `light` variant for the group post drops the brackets, the REF and END OF MESSAGE.
- **Blocks.** A lede, label-and-value rows, a quote block (a person's words, escaped, never
  formatted), a code display (one box, the digits one unbroken run), a button with the mono arrow, a caution line, a
  table (the season emails' lake lists), a report preview, and a list.
- **Dark mode.** A `prefers-color-scheme: dark` stylesheet with `color-scheme` meta. Apple Mail and
  iOS honor it; Gmail applies its own inversion, so the light colors are chosen to survive it.
- **Fonts and the logo.** Saira and Martian Mono load from `skate.report` with system fallbacks;
  the logo is a PNG (2×) served by the web app, since Gmail drops inline SVG.
- **Plain text** is rendered from the same tree, so the two parts cannot drift.
- **Previews.** `pnpm --filter @skating/email dev` serves every template with fixture data, and a
  story-style test renders each one in both modes.

**To prove first:** that `react-dom/server` renders inside a Convex action. If the default runtime
can't, the senders render in a `"use node"` action and nothing else changes.

## §3 — The send log and the REF

- **One table for mail a person gets** (`sentEmails`): kind, recipient profile (or none), the
  Resend id, when, and the outcome. The REF is a short random code (`XXXX-XXXX`, hex), minted
  before the render so the email and its row carry the same one. Staff mail keeps its existing
  `staffEmails` record, which gains the same REF.
- **The REF** appears in the meta row, goes to Resend as a tag, and is searchable in the console:
  a REF box on Machinery › Notifications, which finds the row and links to the person or ticket.
- The log stores no body and no address, only what the row needs to be found (D443).

## §4 — Dev never reaches a stranger

One shared step before every send, reading the tier from `lib/deployment.ts` (B07 replaces its
check with a tier variable, and this reads whatever it says):

- On dev, the subject gets a `[DEV]` prefix and the layout an amber banner: "Test mail from the dev
  app. Its links open dev, not prod."
- On dev, every reply address uses its `+dev` form, so an answer routes back to dev.
- On dev, group posts go only to an allowlist of test groups.

## §5 — Moving every sender

Each sender keeps its own logic and hands the library data:

| Email | Sender today | What changes |
| --- | --- | --- |
| The six notification emails | `lib/notificationEmail.ts` | A per-type detail read at flush: the digest's reports per lake (who, sub-area, time, rating), the bounty's posting time and the reader's last report or drive time, the answering report's preview, the recorded skate's where and when, the moderator's note |
| Operator alerts and the season emails | `operatorAlerts.ts`, `lib/emailBlocks.ts`, `lib/seasonWatchEmails.ts` | Blocks map onto the library's blocks; the safety kinds take the safety tone; full names |
| Support lane, safety ticket, setting email aside, couldn't be brought in | `lib/supportDigest.ts`, `lib/supportInbound.ts` | The failed-fetch email carries the Resend email id so it can be found under Emails › Receiving. The lane and safety emails quote each ticket's cleaned excerpt (D441, from B06-5a) as a HUD quote under its topic and how it came in; an emailed ticket names no sender |
| Support reply | `lib/supportThread.ts` | Both footers kept; the "You wrote" quote block added |
| Data export, terms copy, console test | `dataExport.ts`, `consent.ts`, `machineryNotifications.ts` | Into the library as they are |

## §6 — Sign-in and account emails (D444)

- Clerk's `email.created` webhook, on the existing Clerk endpoint, hands each email to our sender,
  keyed by Clerk's email id as Resend's idempotency key (Clerk retries until it gets a 2xx).
- Our templates: sign-in code, sign-up code, new-address code, email changed (to the old address)
  and account locked. If Clerk's payload can't tell sign-in from sign-up, one code email serves both.
- **The code is never in the subject or the preview line** (founder, 2026-12-15, from Greptile's
  security review of #253): a lock screen or a watch shows both, so a code there could be read off a
  locked phone. Subjects: *Your Gli sign-in code*, *Your Gli sign-up code*, *Confirm your new Gli
  email*; the digits are in the body alone. The Paper mocks still show the old subject.
- **Clerk is left alone until the cutover** (agreed with the B07 thread, founder 2026-12-15), with one
  exception: the dev instance gets the `email.created` subscription early, with Clerk's own delivery
  still on, so a second test account proves the path end to end (it gets two emails per sign-in
  meanwhile). Turning Clerk's delivery off per template, *Sign in from new device* off (since B08-4,
  on with our sender: §19), and the prod side all happen at the cutover. Clerk's delivery stays the documented fallback.
- **Which Clerk emails become ours:** `verification_code` (one Clerk template: sign-in, sign-up and
  new-address codes), `primary_email_address_changed` and `account_locked`. `new_device_sign_in` was
  switched off, not replaced, until B08-4 made it ours (D484, §19). B08-4 (D479, §18) adds the five more that can reach a skater since
  passkeys and Strict user enumeration protection came in (B07-7, D475): *Passkey added*, *Passkey
  removed*, *Sign in attempt with non-existent email*, *Sign up attempt with existing email* and
  *Invitation*. Every other template stays on Clerk's delivery, and the webhook logs each one's slug
  as it leaves it to Clerk.
- **No tracking in sign-in mail:** no open pixel and no rewritten links; Resend's open and click
  tracking stay off on `skate.report`, the domain the codes send from.
- The code emails count against Resend's quota like any other, so the Cost Ledger shows Resend's
  own running total (read from its response headers) beside our count.
- **Limits** (D448, the founder, 2026-12-15): a sign-up code at 10 an hour to one inbox and 10 an
  hour from one network (an IPv4 address, or an IPv6 /64); a sign-in or new-address code at 10 an
  hour to one inbox from one network, so someone asking for a person's codes from elsewhere never
  keeps them out. Aliases of one inbox count as one. The 50th code of any hour mails the operator,
  once an hour; it blocks nothing. A code that reaches us after its ten minutes isn't sent. Each
  number is one setting (`AUTH_EMAIL_SETTINGS`).

## §7 — Bounties for skaters nearby (D445)

The bounty fan-out adds skaters whose home is within their own digest drive time of the lake and
whose bounty switch is on, after the recent reporters, deduplicated, no cap. The email and the push
say which reason applies ("You reported there recently" or "You live nearby"). The recipient query
reuses the digest's, so it stays bounded the same way.

## §8 — Sharing a post to a group (D442, D446, D451, D460, D461, D462)

- **Groups** are a small staff-edited list: name, address, states, and a dev-test flag. All four
  groups are entered at launch, from core's one list (`SKATING_GROUPS`, D452), which the lake page's
  community link reads too. Staff add and change them on Machinery › Notifications › Groups
  (B08-3a).
- **The group reply address** is a profile setting (Settings › Reports and tracks), stored as "use my
  sign-in address" until the skater changes it to a second address on their account, confirmed with
  a code (D460). The sheet and the share block show it, with a link to change it.
- **The share step** goes to the groups for the post's lakes' states, the union (D451); none, no share
  option. It's offered on the skater's own post and in the New Report sheet's footer, one box for the
  whole post, unticked each time the sheet opens.
- **The undo window.** A share waits 10 minutes; the skater can cancel until the send claims it; a
  post flagged, hidden or deleted in that time doesn't go, and an edit goes out edited (D461).
- **Limits.** Not suspended, banned or barred from posting reports, at most 3 posts shared a day (US
  Eastern), own posts only, and a per-person *Can share to groups* switch on the person's console page.
- **The email.** From "Name via Gli" at the member address, reply-to the group reply address,
  subject "Lake, sub-area · title" with no date, the light HUD layout: one section per lake in skate
  order, each with its map, legend, photos, facts, *See Pat's report on Lake* and the caution line,
  and plain text beside it. Links open the normal report page; signed out, that is sign-in.
- **The map** is drawn on the server: the lake's outline, the track, the put-in, hazards and numbered
  photo pins, rasterized to a PNG and stored once per share (D462).

## §9 — The group archive (D447)

Gli's member address (`gli@post.skate.report`, D452) receives everything each group sends. Inbound
mail to it is stored (sender, subject, the threading and list headers, text), admins only, read by
no feature, and deleted at the July switchover. A count per group per day shows on Machinery ›
Notifications so the address can be seen working. A request to delete someone's messages is honored
by address. Built in B08-3a; §16 has what it stores and how.

## §10 — Owed by the founder

- Gli's member address joined to each of the four groups.
- After B08-3a deploys to dev: `GROUP_MEMBER_EMAIL`, the seed and the two test groups (§16).
- Clerk's per-template switches on dev once the second-account proof passes: the founder's test
  account of 2026-12-15 ran before the router was deployed, so the proof is the next sign-in on dev,
  which now gets both Clerk's email and ours.
- For B08-3b on dev: Resend's sending domain `post.skate.report` verified for sending (the From is
  the member address); Clerk allowing more than one email address per account (the group reply
  address is a second one); the two test groups added (§16), since dev shares to test groups only.

## §11 — Tests that land with it

- Every template rendered in both modes from fixtures, HTML and text, with snapshot-free asserts on
  what must appear (REF, footer label, links) and must not (a stranger's markup).
- The dev step: prefix, banner, `+dev` reply address, test-group allowlist, each on and off.
- The send log and the REF lookup in `convex-test`.
- The Clerk webhook: signature refused, idempotent on retry, each template routed.
- The bounty fan-out: both reasons, dedup, the switch off, a recipient past their drive time.
- The share window: cancel, a flag inside the window, the daily cap, the per-person switch.
- The archive: stored whole, admins only, the July clear.

## §12 — Slicing

1. **B08-1** — the library, the send log and REF, the dev step, and every existing sender moved
   (§2–§5), plus the plan commits that ride with it.
2. **B08-2** — sign-in and account emails (§6) and bounties nearby (§7).
3. **B08-3a** — the groups list, the archive (§9) and the sign-in code box; then **B08-3b** — sharing
   (§8). Two PRs (D452).
4. **B08-4** — a follow-up after the close (2026-12-20): five more of Clerk's emails (D479, §18),
   the code email's line order, and *Sign in from new device* (D484, §19).

Each is expected under the 5,000-line guide.

## §13 — What B08-1 found

- **The render runs in Convex's default runtime.** §2's proof passed on a throwaway local backend
  (2026-12-15): `renderForSend` in a plain `internalAction` returned the HTML and the text, so no
  sender needs `"use node"`.
- **React Email's `Body` paints its background on an inner cell**, which left a gray page around
  the card in dark mode. The layout writes its own `<body>` and wrapper table instead.
- **The REF is random, not made from the row's id.** A person's row is written after Resend
  answers, and the code has to be in the email before it goes. `mintRefCode` (core) makes it,
  `XXXX-XXXX` hex, and the send passes it to the row. Staff mail stores it on `staffEmails.refCode`.
- **Jobs queued before the deploy still send.** Operator alerts still take the old
  `subject`/`heading`/`lines`/`blocks` arguments, the terms copy its rendered `{subject, html, text}`,
  and the export's `markEmailed` a call with no send facts. A queued job sends what it was given,
  without a REF.
- **Mail from Support answers to support.** The terms copy and the data export now carry the support
  inbound address as reply-to when replies are read there (`answersComeBackIn`), so the footer's
  "Reply to this email" is true; otherwise their footer says to write from Settings → Help.
- **Times.** A skater's email tells time in their device's zone (`profiles.timezone`), else the
  digest's pilot default (New York). Staff mail is always in New York's zone.
- **The notification detail is its own read.** A batch can hold 200 digests, and reading each one's
  reports inside `loadForDelivery` would pass Convex's per-transaction query limit. The action asks
  `loadEmailDetails` for ten email-due rows at a time; one chunk's failure fails only those emails.
- **The digest shows up to 6 lakes and 5 reports per lake**, posted in the 24 hours before it, from
  each lake's 12 newest visible reports, never the reader's own, a blocked author's, or a seed
  person's. The subject counts the whole digest. The range in miles isn't on the meta line: profiles
  store drive minutes, not miles.
- **An email with nothing left to say isn't sent.** A row whose payload can't be read, or a digest
  whose every report has gone, sends nothing and stays unstamped. The old renderer mailed "an older
  notification that can no longer be shown".
- **Where the build differs from the mocks:** the lock-check email gives counts, not names (the run
  keeps none); the digest's lede says "within your range today", not "since this morning"; the safety
  ticket shows the REF where the mock showed a ticket id. A bounty's `nearby` reason waits for B08-2.
- **The REF box** on Machinery › Notifications is admin-only (`machinery.read`, as the page's other
  reads). A person's email links to their console page by a plain "Open their page", with no name,
  since the lookup returns none.
- **Copy for the copy pass:** the moderator-decision emails other than "lake added" (their channels,
  ledes and footer reasons) and the REF box's words were written in the build, not mocked.

## §14 — What B08-2 found

- **Clerk's payload tells the three codes apart.** One template, `verification_code`, carries every
  code. A sign-up has no `user_id`. A new address has a `user_id` and goes to an address that isn't
  the profile's. Anything else is a sign-in. The request's IP is in
  `event_attributes.http_request.client_ip` (dev's payloads, 2026-12-15).
- **Clerk's lockout length is words** ("1 hour"), so the locked email says "an hour", and "a while"
  when it can't be read.
- **Clerk's payload can't tell every sign-in from a new address**: a code to an address that isn't
  the profile's may be a sign-in to an address kept on the account. The webhook asks Clerk whether
  that address is already verified (3 seconds at most), and keeps its guess when Clerk can't say.
- **What's kept** (`authEmails`): Clerk's email id, the kind, keyed hashes (HMAC under the webhook
  secret) of the inbox and, for a code, of its network, how the send ended, and its REF, for two
  days. Never the code, the address or the network itself.
- **Retries.** A send whose outcome Resend left unknown, or that Resend's limit refused, answers
  Clerk 503, so Clerk retries. So does a retry that arrives while the first try is still sending (a
  slow Resend can outrun Clerk's own timeout); a claim is taken over only after two minutes, longer
  than one send can run. A retry sends the same email (stamped with Clerk's time), so Resend's
  idempotency key matches it. A refusal that's the sender's setup (no key, a 401 or 403) mails the
  operator once an hour: after the cutover it would stop every code.
- **Clerk's test addresses** (`…+clerk_test@…`) get nothing from us, as from Clerk: they sit at
  reserved domains that bounce.
- **Resend's own count runs on its billing period**, which starts on the 14th on our Pro plan, and
  it counts mail received too. So the ledger says it under Free tiers, beside the calendar month's
  count, never in it. Only paid plans' monthly header is read; the daily one is the free plan's.
- **Bounties nearby use each skater's own drive time** (`allRadiusMinutes`) from home, or from where
  they're staying, and the email says which. Nobody who can't post a report is asked: not a minor,
  not someone barred from posting. The fan-out is its own paginated job, 50 profiles a page: a
  profile with its drive-time shapes runs to ~130 KB (dev's largest), so a page stays near 6.5 MB.
- **Support replies close with the staffer's first name** (the founder, 2026-12-15): the console
  fills it in under the reply and the staffer can change or clear it. The email draws a last
  paragraph that matches as the letter's sign-off.
- **The founder's test account (2026-12-15) found four sign-up bugs**, fixed here:
  - *Start the questions* crashed every new account. The gate drew the page being left while the
    router loaded the next one, and that page set its URL back, until React stopped with "Maximum
    update depth exceeded". The gate now holds until the router has drawn the new page.
  - No address suggestions showed while typing: each keystroke dropped the answer still out, and the
    lookup is slower than typing. When typing stopped, the list opened under the pointer, and the
    click away picked its first place. A late answer now draws while the field still starts with what
    it asked, and leaving the field closes the list.
  - The birthday's day and year show DD and YYYY.
  - Change email: the field says "Your new address", has a placeholder, and takes the focus, and
    the code's first slot takes it once the code is sent.
- **Sentry missed the founder's crash** on the deployed dev site, but got the same crash from a
  local build. Either a content blocker stopped the report or the Vercel build has no DSN. That's
  still open with the founder.

## §15 — The cutover, for B07

What B07 §3 runs to move the code emails onto our sender on an instance: dev at the founder's word,
prod at the cutover. Every step can be undone, and nothing here runs until the proof in step 3 passes.

1. **Settings on the Convex deployment** (names only; `05-accounts-and-credentials.md` § 2 has each):
   `AUTH_FROM_EMAIL` (`Gli <auth@skate.report>`), `CLERK_WEBHOOK_SIGNING_SECRET`, `RESEND_API_KEY`,
   and `SUPPORT_INBOUND_EMAIL` so a reply to a code email reaches support. Unset `AUTH_FROM_EMAIL`
   and the router acknowledges every email and sends none.
2. **Clerk, with its own delivery still on:**
   - Webhooks → the `/clerk-webhook` endpoint → subscribe to `email.created`.
   - Attack protection → bot sign-up protection on.
   - Resend: open and click tracking stay off on `skate.report`.
3. **The proof.** Sign in, sign up and change an address with a real inbox, not a `+clerk_test`
   one: each should bring two emails, Clerk's and ours, with the same code. Each of ours is a
   `sentEmails` row (`signInCode`, `signUpCode`, `newAddressCode`) with outcome `accepted`, and
   Resend's log shows it from `auth@skate.report`.
4. **Clerk's delivery off**, one template at a time, re-running its row of step 3 after each:
   Customization → Emails → *Verification code*, *Primary email address changed* and *Account
   locked* → "Delivered by Clerk" off. *Sign in from new device* was switched off, not replaced;
   since B08-4 it is on with Clerk's delivery off (§19).
   The founder is on Clerk Pro (2026-12-16), so the switches are available (B07 §10). The five
   B08-4 added (§18) follow the same order once B08-4 is deployed, each after its own proof there.
5. **Switching back:** turn "Delivered by Clerk" on again for each template, then unset
   `AUTH_FROM_EMAIL` so a skater doesn't get two. A code already sent stays valid either way.

## §16 — What B08-3a found

- **What a message keeps.** Its Resend email id, when it came, whether it is stored, still being
  fetched or failed, its group and how it matched, the `From` address and name, the original
  sender's address (Google's `X-Original-Sender`, else `From`), the subject (998 characters at
  most), the text (the plain part, else the HTML read down to text; 64 KiB of UTF-8 at most, marked
  when cut), and seven headers: `List-Id`, `Message-ID`, `In-Reply-To`, `References` (4,096 at most),
  `Date`, `Sender` and `X-Original-Sender` (998 each). Never the HTML, an attachment or any other
  header. A row at every cap is about 100 KB; the store, a deletion page and a clear page of such rows
  pass the harness's limits (`groupMail.test.ts`). An answer too large for the fetch keeps the
  metadata only, marked so.
- **Google rewrites `From`.** A group's message arrives "'Pat Skater' via VTNordicskating
  <vtnordicskating@googlegroups.com>"; the poster's own address is only in `X-Original-Sender`. So a
  deletion by address matches the original sender, folded the way sign-in folds an inbox (a `+tag`
  and Gmail's dots don't hide one). A group's own address deletes only the mail Google sent as the
  group (its notices), never a member's post: a message still being fetched (its sender reads as the
  group's until then) is never touched by a deletion pass.
- **Matching** is by `List-Id` (`<slug.googlegroups.com>` against each group's address), else by
  `Sender` when it is exactly a group's address, else a group address among the recipients, else none:
  an unmatched message is kept and counted under *Unmatched*. The day's count is taken when the
  webhook arrives, by recipient, and moves if the fetched headers name another group. Every group
  matches, test groups and ones turned off alike. *`Sender` was added on 2026-12-22:* of the first 32
  group messages on production none had a `List-Id` in the archive, and the 5 no group matched all
  carried their group's address as `Sender`. It outranks the recipients because it names the group
  that sent this copy: a post to two groups arrives twice with the same recipients. Messages stored
  before it are filed again by `groupMail:refile`, run once by hand (the runbook's *Reading the group
  emails*).
- **Why no `List-Id` came** (2026-12-22, from public sources; `groupMail:headerShapes` confirms it on
  a real message once deployed): Resend's parser folds every `List-*` header into one named `list`,
  sent as JSON text, and sends a header with several values (`References`) as a JSON list. The reader
  (`lib/resendInbound.ts`) undoes both, for support as well, where `list-id` and `list-unsubscribe`
  mark list mail, which support now files where staff see it (B06 §6.1).
- **Limits.** At most 300 messages a UTC day for each group, and 300 for the unmatched mail, so one
  noisy group can't use up the others' room. Past its group's cap a message is counted *past 300 a
  day* and kept by its Resend id alone (no sender, no words), so a redelivery is still a duplicate,
  even after midnight; it is never fetched. The cap is spent when the webhook lets a message in and
  is never given back: a cross-post whose fetched headers move it to another group moves the count
  the tab shows, but the group it left stays as full as it was, and when the group it moves to is
  already at its cap that day the message is kept by its id alone, counted past that group's cap,
  its words dropped. A fetch is tried three times, at support's spacing, then
  the message is kept as failed and counted *not fetched*; with no inbound key it fails at once. A
  fetch Resend rate-limits is put off by support's rule and doesn't spend a try: Resend's
  `Retry-After` or the backoff, whichever is longer, never past six hours from the email's arrival or
  24 put-offs, after which it counts as an ordinary try. Each email received is one call on the Cost
  Ledger's Resend row, capped mail included, and an email filed by both support and the archive is
  counted once. Logs carry outcomes only, never an address, name or subject.
- **Routing.** Mail addressed exactly to `GROUP_MEMBER_EMAIL` (in `to`, `cc` or `received_for`; no
  tag, no other address at the domain) is archived; unset, nothing is, and the log says so.
  `received_for` (the envelope's recipients) is read on its own, so a message with a hundred `to` and
  `cc` values can't crowd the member address out. Support's routing is unchanged, and an email to
  both addresses is filed by each. The two run independently: one that fails doesn't keep the other
  from filing, and either failing answers 500 so Resend sends the webhook again, which the one that
  filed answers as a duplicate.
- **Deleting by address** deletes a page in the press and continues on its own, one page each run;
  its record counts what went, and the tab reads it live. What it deletes stays as a tombstone (the
  Resend id and the time it came, nothing else), so a webhook Resend sends again is a duplicate and
  never brings the message back, counts it or fetches it; nothing shows or counts tombstones. It
  takes stored messages, and messages kept as not fetched only when they hold nothing but their
  `From` (all a failed fetch ever keeps); one holding more whose original sender was never read is
  left to the July clear. The audit row is on the admin's own record
  and names no address. The day counts are left as they were. A message still being fetched when the
  deletion starts can't be matched yet (its sender is the group until the fetch reads
  `X-Original-Sender`), so the deletion then waits: while any message that arrived before it is still
  being fetched, it looks again every five minutes, and the tab says *waiting for N messages still
  coming in*; once none are, it makes one last pass and is done. The address is never stored, only
  carried in the scheduled steps. A message pending past its longest possible life (its jobs lost) is
  not waited on.
- **The July clear** is the Retention cron *clear group archive*, daily at 06:05 UTC: on the first
  run after July 1 (D63's boundary) it deletes every message from before it (the capped ones' ids
  and the tombstones too), then the day counts and deletion records, a page a run. Health now counts 56 crons.
- **The groups list** has no delete: a group is turned off instead. It holds at most 25 groups; the
  seed keeps to that too, and reports any group it had no room for. The Maine group's display name,
  *MENordicSkating*, was a guess; staff can change it on the Groups tab.
- **The sign-in code** is one box with the six digits as one run, in the HTML and the plain text.

**On dev, once B08-3a is deployed** (the founder's deploy; each line pasted alone):

```
pnpm convex-dev env set GROUP_MEMBER_EMAIL gli@post.skate.report
pnpm --filter @skating/convex exec convex run machineryGroups:seed
pnpm --filter @skating/convex exec convex run machineryGroups:addGroup '{"name":"Gli test group 1","address":"gli-test-group-1@googlegroups.com","states":["VT"]}'
pnpm --filter @skating/convex exec convex run machineryGroups:addGroup '{"name":"Gli test group 2","address":"gli-test-group-2@googlegroups.com","states":["NH"]}'
```

`seed` adds only the groups not there yet, and `addGroup` keeps an address it already has, so each
can be run again. A group added by `addGroup` is a test group unless `"test": false`. Test group 1 is Vermont's and
test group 2 New Hampshire's; any admin can change a group's states on the Groups tab.

## §17 — What B08-3b found

- **The map renderer** is `@resvg/resvg-wasm` 2.6.2 in a Node action, its WebAssembly read from the
  package at run time (an external package in `convex.json`, so the 2.4 MB module isn't bundled). On
  this machine a two-lake map is a PNG of about 34 KB, drawn in about 50 ms after a 13 ms start
  (`groupShareMap.test.ts` draws one for real). There's no font in the renderer: the photo pins'
  numbers are seven-segment digits drawn as shapes, and the two labels the mock puts inside the map
  (the lake, the put-in) sit just outside the image, in the email's text. One light palette serves
  both modes, since an email client may invert a dark image badly.
- **No map, sometimes.** A report whose map would show only its outline (no track, no put-in shown,
  no hazards, no placed photos) gets none, and its legend lists only what the map has. With no map,
  its hazards are a fact row instead, and the plain text gives its photo count without "On the map".
  A skater with no name to go by reads as "The skater" where a sentence or a label starts.
- **The switch** is like the other rights: absent means on, and an admin's switch-off applies to
  staff too (sharing is a skater's act, unlike flagging, D222). Switching it off fails a share still
  waiting.
- **Bounds.** No one under 18 shares (D41: a minor never broadcasts, as every other public surface
  refuses them; checked at the start and again at the send). Three posts a day by US Eastern day, a canceled or failed share's slot given back; one
  live share per post (waiting or sent), shared again only after a cancel or a failure (the Report
  view's *Couldn't be shared* state offers no button, as the board draws it, so a second try is from
  the server's side only); and 20 share rows a person a day, canceled ones included, so cancel and
  share again can't run up rows. A page left open past midnight (US Eastern) asks its share reads
  again, so "0 left today" turns back to three without a reload; the count is always the server's.
- **"Post and share"** never refuses the post: a share refused at the post comes back with its words
  and the post opens as usual, the refusal a toast. A retry of the same post (a lost answer) answers
  with the share its first try started, not with *already shared*.
- **The claim** reads everything the email needs in one transaction (sections, facts, photos' URLs,
  map inputs, groups, the reply address), so what goes out is what was true at the claim. It doesn't
  draw the maps: at the edge (ten reports on lakes of 8,000-point outlines, each with an 8,192-point
  track) drawing them took the claim to 918 ms in the test harness, against a mutation's one second.
  The send reads each lake's outline in its own query and draws in the Node action; the claim is
  404 ms there now, and reads each lake once where `posts.create` reads it several times (lakes of
  two such rings already take a ten-report post's create past Convex's 16 MiB, so no bigger post
  exists to claim). A send that reached some groups and not others counts as sent. One that failed
  sending nothing drops its maps; one whose answer never came is *outcome unknown*, keeps its maps
  (the email may hold their links), gives the slot back, and the Report view says it may have gone
  out. One Resend rate-limited, sending nothing, lets the claim go and the watch sends it again.
- **What's left off, and what stops it.** A photo or hazard a moderator hid is left off the email,
  as the app leaves it off the report; a hidden or deleted post or report stops the share. An open
  flag on anything in it stops it too, and one already there when the skater presses *Share* is
  refused at once (*This post can't be shared*), rather than counting down and failing.
- **A map that won't draw** (resvg, storage or the attach failing) leaves its section without one,
  and its hazards are named in the facts instead, so a hazard never drops out of the email. Each map
  is on the share the moment it's stored; one stored and not attached is deleted by the send, and
  one storage won't delete then is handed to a job that tries again (its arguments the file's only
  pointer), as is one stored after its share was gone.
- **Maps go with what they show.** An erased report's map leaves every share of its post (in a job
  of its own, as the post's own re-derive is, paging through all the post's shares, 200 a run); one storage won't delete stays pointed at — kept on
  the share, the report's job trying again (a minute, then four times longer each time, then every
  six hours until it goes, an error logged from the eighth try), the post's erase retrying it, the
  account's erase stopping its page for the finalize tick to re-drive — never dropped with its only
  pointer. A moderator's removal leaves the map be.
- **"Post and share" survives a failed send.** The choice is kept with the failed attempt, so a
  retry, the resend when the connection comes back and a reload all share as asked, and the sheet
  that comes back after a reload is still ticked. A sheet opened fresh starts unticked.
- **Each chip says where.** A sighting, ice type or surface chip carries its place, as the app says
  it ("Frozen over, north end"; "Black ice, north end of Malletts Bay; Snow ice"), the bay's name read
  at the claim; a sighting whose place can't be put in words reads "part of the lake", never as the
  whole lake (D210).
- **The reply address at send time.** A chosen one goes out while Clerk still holds it verified;
  Clerk unreachable keeps it; Clerk saying no — unverified, or no longer on the account at all — falls
  back to the sign-in address, from the profile or else Clerk. With none at all the share fails (*no
  address*). *Send a new code* begins the change again, so its window restarts with the new code.
- **The export** leaves out the group reply address and a pending one, as it leaves out `email`; a
  share is a delivery record, like the send log, and isn't in it.
- **Times in the email** are US Eastern, the groups' own zone; the subject has no date and the byline
  has the day (Dec 16, 2026 is a Wednesday; the mock's "Tue" was the mock's).
- **The caution line** reads "one skater's report from one outing", where the mock said "one
  morning": a skate may be any time of day.
- **Weather** is a fact in each section rather than a line in the email's status bar: a two-lake post
  can have two weathers.
- **Echoes (D459).** Accept matches a message's `From`, the fetch its `X-Original-Sender` (or
  `From`); either way it becomes an id-only tombstone, its day count given back. An id-only dedup
  key is all that's kept.
- **The reply address form** sits under its own heading in Settings › Reports and tracks (9.5, 9.6),
  only while sharing is on and the account isn't leaving. A chosen address also offers *Use my
  sign-in address*, which the boards don't show. Our server's refusals (an address another account
  holds, a code not yet confirmed) are toasts; Clerk's own words for a code or an address it refuses
  sit under the field, as Change email's do.
- **The sheet's box** shows only when sharing is on, a group takes the lakes and the skater may share;
  with three shared today it shows, can't be ticked, and says why. *Change* opens Settings and leaves
  the sheet, whose draft is kept.
- **Stored files** are `_storage` ids kept as strings on the share, as every other stored file is.
- **Mobile** has none of this yet (a B04 line).
- **A retried post never starts a share.** Only the create that writes the post may start one; a
  retry of it (the same key, its answer lost) reports the share only while it still waits, so a
  share canceled in between, or refused the first time, stays that way.
- **Decision numbers.** Main took D456 (B01-8i) and then D457 (B01's pins, lots and History filters)
  while this branch was open, so the share window is D461 and the share map D462.
- **The live test (2026-12-17)** — a two-lake post, VT and NH, shared from a test account on dev,
  reached both test groups ten minutes on, and both echoes came back and were known as Gli's own
  and not kept. The maps didn't draw: the Convex CLI takes a package as external only when it finds
  it in `packages/convex/node_modules`, and our hoisted linker installs into the root, so the
  renderer was bundled without its WebAssembly file, without a word. `packages/convex`'s
  `postinstall` now links each external package into place, a guard in `packages/guards` fails CI
  when the link is missing, and the send's log line carries the error's words, not just its name.
- **A put-in only where the skater put one (2026-12-17).** The second live share drew its maps, and
  showed a put-in on a report that had none: a pinless report stores its lake's default point, and
  the map drew it. The founder chose to record it: `reports.pointPlaced` is set when a report comes
  with a point and when an edit moves it (the sheet re-sends its seeded point, the default included).
  The map draws a put-in only for a placed point, and so do the app's derived put-in clusters, which
  were piling pinless reports onto the lake's default point. No real reports existed, so no backfill.
- **The map squeezed on a phone (2026-12-17).** The founder read the shared post in the Gmail app:
  the map kept its 320-pixel height while the width shrank, so it drew tall. An email image now
  carries a width and no height, with `height: auto`, so it keeps its shape at any width.
- **A pinless report names no bay (2026-12-17).** The third live share's pinless Mascoma report was
  stamped with a bay from its lake's default point, so its section (and the app) could name a part
  of the lake the skater never gave. A bay now comes only from a placed point or a track (and the
  chips the skater locates themselves). Its `place` is kept: for a pinless report it's the lake's
  own location, and the per-state counts read its state.

## §18 — B08-4: five more of Clerk's emails, and the code first (D479)

A follow-up after the phase closed, on the founder's ruling of 2026-12-20. Since B07-7 (D475) a
skater can add and remove passkeys in Settings, and user enumeration protection is Strict on both
Clerk instances, so five more of Clerk's templates can now reach a person. §6 had said none could.

**The five, as ours.** Each comes through the same `email.created` route as the codes (§6, §14),
under Clerk's email id as Resend's idempotency key, with a REF and a `sentEmails` row of its own
kind, from `auth@`, replies to support:

| Clerk's template | Slug we route | Our kind | What it needs from Clerk |
| --- | --- | --- | --- |
| Passkey added | `passkey_added` | `passkeyAdded` | the email's id and address |
| Passkey removed | `passkey_removed` | `passkeyRemoved` | the email's id and address |
| Sign in attempt with non-existent email | `sign_in_attempt_email_not_found` | `signInNoAccount` | the email's id and address |
| Sign up attempt with existing email | `sign_up_attempt_email_claimed` | `signUpExisting` | the email's id and address |
| Invitation | `invitation` | `invitation` | the id, the address, and `action_url` (an `https` URL); `invitation.expires_in_days` when present |

A payload missing what its template needs is logged by slug alone and ignored, never sent half
filled; Clerk's own delivery is still on until the founder's step below, so the person still hears.

**What's confirmed and what isn't.** Clerk publishes no list of its template slugs or of each
template's `data`:

- `invitation` is confirmed: Clerk's Backend API names it as *Create an invitation*'s default
  `template_slug`, and `clerk/javascript`'s `InvitationApi.ts` types it.
- `sign_in_attempt_email_not_found` is named in a public issue of another app on Clerk
  (2026-11-30), not in Clerk's docs.
- `passkey_added`, `passkey_removed` and `sign_up_attempt_email_exists` were read off the
  dashboard's template names the way `primary_email_address_changed` and `account_locked` are
  spelled. Unproven.

*Since, 2026-12-21:* all six slugs (these five and §19's `new_device_sign_in`) are confirmed
against the dev instance's own template list, read through the Clerk CLI (names only). The sign-up
notice's is `sign_up_attempt_email_claimed`, not the guessed `sign_up_attempt_email_exists`, which
never matched, so Clerk alone sent that one until the rename (a later commit on the *Confirm it's
you* PR, D490). `passkey_added` and `passkey_removed` are proven end to end on production as well:
both emails arrived, ours and Clerk's, and then Clerk's delivery of those two was turned off. The
fields each handler reads are all in the variables Clerk lists for its template, and none of them is
required: `action_url` (the invitation's one required field), `invitation.expires_in_days` (read
nested, as Clerk's `app.*` are, or under its dotted name), and for a new device `sign_in_method`,
`browser_name`, `operating_system`, `location`, `ip_address` and `revoke_session_url`. The others
read only the email's id and address. What Clerk writes in `sign_in_method` was still unknown that
day.

*Since, 2026-12-23:* all six are proven end to end, Clerk's email and ours both arriving.

| Slug | Proven | Where |
| --- | --- | --- |
| `passkey_added`, `passkey_removed` | 2026-12-21 | production; Clerk's delivery then off on both instances |
| `sign_in_attempt_email_not_found` | 2026-12-21 | production; Clerk's delivery then off on both instances |
| `invitation` | 2026-12-22 | dev; Clerk's delivery then off on both instances |
| `new_device_sign_in` | 2026-12-22 | production; Clerk's delivery read back off on dev 2026-12-23, production's switch not recorded |
| `sign_up_attempt_email_claimed` | 2026-12-23 | production; Clerk's delivery then off on both instances (dev read back that day, production by the founder's word) |

**The sign-up notice took a second day.** On 2026-12-23 at 16:04 UTC one sign-up try on production,
with an address that already has an account, brought both emails: Clerk's *Sign up attempt matching
email address on your account* and our *You already have an account*, drawn right, with its *Sign in*
button and the line that says nothing about the account has changed. Clerk stays quiet for a while
after it sends this one to an address: a try 80 minutes after its send of 2026-12-22 brought nothing,
and this one, about 24.5 hours after that send, brought both. So the quiet lasts more than 80 minutes
and less than 24.5 hours. Ours is sent on Clerk's event, so the try in between brought neither.

**Each was proven on one instance**, not on both as D479 has it: dev runs the same code, so the other
instance took the first one's proof. What that leaves unseen is an invitation from production, where
ours has never been seen to arrive and Clerk's is off.

A sign-in by an emailed code reads *Email code* in `sign_in_method` (§19). What was still expected
rather than seen when this section was first written:

- `action_url` and `invitation.expires_in_days` are the variables Clerk's template docs list; the
  three B08-2 slugs' `data` held exactly their templates' variables, so these are expected there,
  unproven until a real invitation's payload is read.

A wrong slug fails safe while Clerk's delivery is on: that email is ignored here and Clerk sends its
own. So the webhook now logs every `email.created` slug it leaves to Clerk (a template's name, never
a person's), and warns when Clerk isn't delivering one either: dev's log names the real slug the
first time each fires.

**Which can fire today.** A passkey added or removed: Settings › Account › Passkeys on the web
(`usePasskeys`: `user.createPasskey()`, `passkey.delete()`). A sign-in to an address no account has:
the sign-in card's emailed code under Strict, which B07 measured answering `needs_first_factor` on
both instances, so Clerk mails the notice in the code's place. An invitation: only when the founder
invites someone from Clerk's dashboard. A sign-up with an address that has an account: not while
sign-up is Restricted, since both a known and an unknown address answer `sign_up_mode_restricted`
before any email (B07, measured 2026-12-19); it can fire once sign-up opens (B07's runbook step
5.5). Adding an address already on another account in Settings sends nothing (Clerk's docs on
Strict).

**The invitation's link lands on Clerk, not on us.** The email carries `action_url` exactly as
Clerk gave it. With no redirect URL set on the invitation, Clerk sends the person to its Account
Portal's sign-up page with `__clerk_ticket` (Clerk's docs). Our `/sign-up` doesn't read a ticket:
`SignUpFlow` calls `signUp.create` and the emailed code, never `signUp.ticket()`, and `/sign-in`
reads `__clerk_ticket` only as a sign-in token (the headless test path). So an invitation whose
redirect URL points at our app lands on a sign-up form that ignores it, and, while sign-up is
Restricted, is refused. Whether the Account Portal path completes and hands the new account to
onboarding isn't proven. B07 had already flagged it (an invitation's completion there "not
confirmed"); no landing page is built here.

**The Strict notices are counted with the codes** (D448's marks), as they stand in for one. Both,
like a sign-up code, are held to every code to their inbox and to `networkSignUpsPerHour` from one
network, the network's count taking all three kinds: none of them is a way into an account someone
has, so there's no owner a network's mark could lock out. (Only a sign-in or new-address code is
held per inbox *per network*, and only those codes count there, kind by kind on `by_to_ip_kind`, so
a stranger's sign-ups with an owner's address from the owner's own network never hold back the
owner's sign-in code.) A late one is dropped as a late code is: past `codeValidMinutes` it
says someone "just" tried when they didn't. They count toward the operator's 50-an-hour heads-up,
whose words now say so. The passkey notices and the invitation aren't counted, like the change and
the pause.

**No sign-up link in *no account*, while sign-up is closed.** Restricted sign-up refuses
`signUp.create` (`sign_up_mode_restricted`), so a *Sign up* button would lead to a refusal; the
email says only that they may have used another address. A button can come back when sign-up opens
(B07's runbook step 5.5): one block in `signInNoAccountEmail`. *Already has an account* links our
own `/sign-in`.

**The code email.** The six digits come first, *Valid for the next 10 minutes.* after them. The
preview line is still that sentence alone (React Email pads it, so no body text follows it into a
message list), and a test pins that no sign-in or account email has a code, or any run of four
digits, in its subject or preview.

**Found on the way.** The account-locked email said *every sign-in needs a code sent to this inbox*,
untrue since passkeys, Google, Apple and a phone number, and *nobody got in*, which a pause can't
prove; it now says only *the wrong codes were all turned away*. The sign-in code's own note said
*Nobody can access your account without the code*, untrue for the same reason; it now says *You can
safely ignore this. The code is no use to anyone who doesn't have it, and it stops working on its
own.* A test holds every code email to no *only way*, *every sign-in* or *without the code*. And
*Sign in from new device*, which D444 switched off because every sign-in needed the inbox, is now
ours (§19).

**The Paper mocks** are on *Gli · Emails*, page *Sign-in codes*, beside the existing auth emails.

**After it deploys, the founder's steps on each Clerk instance** (dev first, production after):

1. Trigger each one for real on dev, with Clerk's delivery still on: add a passkey and remove it
   (Settings › Account), sign in with an address that has no account, and invite a test address from
   Clerk's dashboard. Each should bring two emails, Clerk's and ours. Ours is a
   `sentEmails` row of its kind with outcome `accepted`. *Sign up attempt with existing email*
   needs a sign-up try with an address that has an account, and after one Clerk stays quiet for that
   address for some hours.
2. Where one brought only Clerk's email, the slug is wrong: dev's Convex log has the line
   `email.created (<slug>) is Clerk's to send`, naming the real one (the endpoint's message log on
   Clerk's Webhooks page shows the payload's `slug` too). Tell the build thread; it's a one-line
   change in `lib/authEmail.ts` (`CLERK_NOTICE_SLUGS`).
3. Only for a template whose proof passed: Customization → Emails
   (`https://dashboard.clerk.com/~/customization/email`) → the template → "Delivered by Clerk" off.
   Until then a person gets both emails, which is the safe order.
4. Switching back is §15's step 5: "Delivered by Clerk" on again for that template.
5. *Sign in from new device* (§19) goes the other way, since it is off today: only after this code
   is deployed on that instance, turn the template **on with "Delivered by Clerk" off**. Until then
   it stays off. Then sign in on a browser that hasn't been used with the account: one email should
   come, ours, as a `newDeviceSignIn` row with outcome `accepted`. If none comes, the slug is wrong:
   dev's log has `email.created (<slug>) — not ours, and Clerk isn't sending it`, naming the real
   one. Turn the template off again until it's fixed.

## §19 — B08-4: *Sign in from new device* becomes ours (D484)

The founder's call of 2026-12-21: D444 switched Clerk's template off because, with email-code
sign-in, every sign-in already needed the inbox. Passkeys, Google, Apple and a phone number ended
that, so a sign-in nobody saw coming is worth an email again, and it comes from our sender like the
rest.

**The slug and its fields** — none of them in Clerk's docs, which say only what the email shows by
default (device type, operating system, IP address, location, the sign-in method) and that a
sign-out button may come with it on a paid plan:

| What | Where it comes from | Status |
|---|---|---|
| `new_device_sign_in` | Two other apps' public code: one matches its `email.created` on it, one lists its dashboard template | Proven on production, 2026-12-22 |
| `sign_in_method` | The same two; Clerk's docs name it too | Proven on production, 2026-12-22: *Email code* |
| `browser_name`, `operating_system`, `location`, `ip_address` | The same two; Clerk's docs name the same four things | Unproven |
| `revoke_session_url` | The second app's template list; Clerk's docs: a button that "immediately revokes the session", a paid plan's in production | Unproven |
| `session_created_at`, `support_email` | The same list | Unused: the event's own time is the *When*, and replies come to us |

B08-2 found that a template's `data` holds exactly its template's variables, so these are expected
there. Unlike §18's five, a wrong slug can't bring two emails: the template is off today, so nobody
sends it until §18's step 5 turns it on, and then the log names the real slug.

**What the email shows**, each line only when Clerk gave it and it reads as plain words: *When* (the
event's time, in the reader's zone), *How* (Clerk's sign-in method), *Device* (*Chrome on macOS*),
*Near* (Clerk's rough place) and *IP address*. A browser's name comes from its user agent, which
whoever signed in chooses, so a detail holding anything but letters, digits, spaces and a little
punctuation, a run of digits a phone number could hide in, or more than 60 characters (80 for the
place) is left out, not cleaned up; the browser and system, from the user agent, also may not have a
dot before a letter (a domain). The place is Clerk's own lookup and keeps its dots. With Clerk's `revoke_session_url`, an https link sent byte for byte as the
invitation's is, a *Sign that device out* button. Without it, the reader is told to reply and we'll
help sign that device out. Either way its closing line names what Settings → Account on the web
has: *Sign out everywhere else*, which ends every session but the browser the reader is using (D486,
added after B08-4), and the passkeys and connected accounts to remove. It says *on the web* because
the phone app's Settings has none of the three yet (B04's running list). Before D486, Settings had no way to sign
another device out, and the line named only those two. The line, before and after:

- *You can also remove any passkey or connected account you don’t recognize in Settings →
  Account.*
- *In Settings → Account on the web you can also choose “Sign out everywhere else” to stay signed
  in only on the browser you’re using, and remove any passkey or connected account you don’t
  recognize.*

The email holds its own copy of the button's words (`@skating/email` can't import the web app), and
`packages/guards`' `signOutOthersLabel.test.ts` fails the day it and the web's part. The Paper frame
for this email still shows the line before.

**What it keeps: nothing of the sign-in.** The details go into the email and nowhere else: not the
`authEmails` row (its kind, the inbox's digest and the REF, as for the passkey notices; no network
key), not the `sentEmails` row, not a log line, not analytics. Resend's own log holds the sent email,
as it does every email.

**Its mark**: ten an hour to one address, from any network, counted by its own kind
(`newDevicePerHour`, index `by_to_kind`). It needs a sign-in that worked, so a stranger can't start
one; the mark holds an account signing in over and over from fresh devices. Codes never count here
and it never counts against them, so a stranger filling an inbox's code mark can't hold back word of
a sign-in. A late one is still sent, like the passkey notices: its *When* says when. The hour is
counted back from the earlier of now and Clerk's time, so a batch Clerk delivers hours late after an
outage still counts itself and is held to the same ten.

**A sign-in by a code to this same inbox sends nothing** (founder, 2026-12-21: not to inundate
people): they just showed they hold the inbox, and it already got the code. Both must hold: Clerk's
`sign_in_method` is one of `quietNewDeviceMethods`' words for an emailed code, and a sign-in code we
sent to this same address was sent in the code's ten minutes before the sign-in. The second alone
won't do: anyone can have a code sent to someone's inbox and then sign in another way. A quiet one
leaves no row and a log line that says only that.

**The word for an emailed code is *Email code*, so such a sign-in is quiet now** (2026-12-22).
`sign_in_method` is Clerk's own words and nobody has published them, so the list began empty and every
new-device sign-in was told of: a wrong guess could have quieted a sign-in by a passkey or a provider.
Then the founder signed in on production with an emailed code from a browser the account hadn't used.
Both emails came, Clerk's and ours, and both read *Email code*, so that one word is the whole of
`quietNewDeviceMethods`. The words for a passkey, Google, Apple and a texted code aren't seen yet, and
needn't be: anything not in the list is told of.

## §20 — *Confirm it's you*, in our own dialog (D490, added after B08-4)

The founder, 2026-12-21, after *Add a passkey* opened Clerk's own *Verification required* card:
"Let's build our own please." Removing the passkey then opened the card's passkey form (*Use your
passkey*, *Use another method*, *Secured by Clerk*). B08 made the code email ours (§6); the screen
around it was still Clerk's. It is ours now, and Clerk's card can't open on the web.

**Every Settings change Clerk guards**, each through `useReverification` from
`apps/web/src/components/skater/auth/reverification.tsx` and so through the dialog:

| Where | The guarded calls |
|---|---|
| Passkeys (`usePasskeys.ts`) | `user.createPasskey`, `passkey.update` (rename), `passkey.delete` |
| *Sign out everywhere else* (`useOtherSessions.ts`, D486) | `session.revoke` for each other session |
| Group reply address (`GroupReplies.tsx`) | `createEmailAddress`, `prepareVerification`, `attemptVerification`, `destroy` |
| *Change email* (`useChangeEmail.ts`) | the new address added and its code sent, then the code checked and the address made primary |
| Phone number (`usePhoneNumber.ts`) | add, resend, confirm, remove |
| Google and Apple (`useSignInLinks.ts`, D477) | `createExternalAccount` (after clearing a stale link), `destroy` |

Account deletion is ours on Convex (`accountDeletion.requestDeletion`) and isn't guarded by Clerk; a
profile photo isn't either. The web uses none of Clerk's prebuilt profile components. The phone app
makes none of these calls today, so it has no stock card to replace (B04's running list holds the
day it does).

**How it is driven.** Clerk's `onNeedsReverification` hands over `cancel` and `complete`; the dialog
calls the session's own verification methods, as the installed `@clerk/shared` 4.54 types and
clerk-js 6.44 name them: `startVerification({ level })`, then `prepareFirstFactorVerification`
(`email_code` with the address's id, `phone_code` with the number's id),
`attemptFirstFactorVerification`, `prepareSecondFactorVerification` and
`attemptSecondFactorVerification` for a texted second step, and `verifyWithPasskey({ level })`,
which prepares, shows the browser's passkey sheet and checks it in one call. Each answers with the
verification's `status` and the ways it lists (`supportedFirstFactors`, `supportedSecondFactors`).
At `complete` the dialog calls `setActive` on the same session, as Clerk's own card does, then
`complete()`, which runs the change again once. The ways are read in `confirmWays.ts`; the screen is
`ConfirmItsYou.tsx`; the code field, the submit under it, the resend timer and its button are
`CodeStep.tsx`, shared with the sign-in card.

**What it says**, in each state (`CONFIRM_COPY`):

- Title *Confirm it's you*; under it *Some changes in Settings need a quick check that it's really
  you.* On a second step, *One more step.* leads the line.
- A passkey on the account leads, as in Clerk's own: *Confirm with your passkey. Your device may ask
  for your fingerprint, face or screen lock.* and one button, *Use your passkey*, with *Email me a
  code instead* (and *Text me a code instead*) under an *or* rule. Nothing is emailed until asked for. A sheet closed
  before it finished: *The passkey check didn't finish. Try your passkey again, or get a code
  instead.* in the line's place.
- Emailed: *Sending a code to kate@example.com…*, then *We've emailed a code to kate@example.com. It
  comes as your Gli sign-in code and works for 10 minutes.* A send that failed leaves *We'll send a
  code to …* with the toast.
- Texted: *Texting a code to the number ending in 0123…*, then *We've texted a code to the number
  ending in 0123. It works for 10 minutes.*
- Without a passkey (or in a browser that can't use one) the code is emailed as the dialog opens.
- *Confirm* right under the code; it waits for six digits and for a code other than the one just
  refused. Under it, another code by the way in use, naming it: *Email a new code · 0:27* or *Text a
  new code · 0:27*.
- Other ways, under an *or* rule: *Email me a code instead*, *Text me a code instead* (*Text ···0123
  instead* when there are two numbers), *Use a passkey instead*. Last, *Cancel*.
- No way of ours: *There's no way to confirm it's you in this browser. Try another browser, or write
  to support@skate.report and we'll help.* and *Close*.
- Under the field, sign-in's own words for a wrong code, an expired one and too many tries. As
  toasts: *We couldn't send a code just now. Try again in a moment.*, *We couldn't check that code
  just now…*, *We couldn't start the check that it's you…*, *That passkey didn't go through. Try
  again, or use a code instead.*, and sign-in's words for a rate limit and for no connection.

Closing the passkey sheet from a code's screen, where the passkey was a second choice, says
nothing. The dialog is a modal over the page (and over an
open confirm, as a passkey's *Remove* has), focus goes to the code field or to
*Use your passkey*, Escape cancels, the field is labeled *Code* with `autocomplete="one-time-code"`,
and a whole code pasted into its first box fills it.

**The email.** A reverification code is Clerk's `verification_code` template (Clerk has no template
of its own for it), to the account's own address, so `codePurpose` reads it as a sign-in and our
sender sends *Your Gli sign-in code*; its wording ("someone asked to sign in") is close enough that
it stays. Only the primary address is offered: a code to any other address would come as a
new-address or group-reply code. It counts against the codes to one inbox (D448, §6), so a person
confirming twice in a minute meets the same limit sign-in does. That the template is
`verification_code` is read from Clerk's code, not seen in a payload; the send log's kind on the
dev walk settles it.

**What isn't offered.** A password (not a way in, D475), an authenticator app or backup codes (the
instance has neither) and enterprise SSO. If Clerk ever offers only those, the dialog says there's
no way in this browser and never opens Clerk's card. A second step is built (a texted code or a
passkey) though the instance asks for none today.

**The guard.** `packages/guards/src/reverificationDialog.test.ts` reads `apps/web/src` and fails
when Clerk's `useReverification` is imported anywhere but the wrapper, a file makes a call Clerk
guards (by method name) without our hook, Clerk's prebuilt profile or user button components are
imported, `__internal_openReverification` or `openUserProfile` is called, or `AppProviders` loses
`<ReverificationProvider>`.

**The code step's buttons, everywhere** (the founder's option A, 2026-12-21). On the sign-in and
sign-up cards, *Use a different email* and *Send a new code · 0:21* sat side by side under the main
button, and the second ran past the card's edge on a phone, past its border once the countdown's
digits were wide. They now stack full width (`CodeStepActions` in `auth/CodeStep.tsx`), *Use a
different email* (or *number*) first, then *Send a new code* with its countdown kept in the button
and set in tabular digits, so the label doesn't shift each second. Settings' phone code
step uses the same label. The card's foot (*Nothing after a minute? …* beside *Create an account* or
*Sign in*) squeezed its words into a column at a phone's width; it now wraps by its own width.
The code step's words keep a 10rem measure beside the way out and stack above it, whole, when the
row can't hold that; step 1's short *New to Gli?* keeps its own width and goes above only when the
two don't fit. `CodeStepNarrow` (the sign-in stories) holds every variant at 320 px, 360 px and a
desktop's card: nothing passes the card, the two quiet buttons match, and the foot stacks on a phone
and sits side by side on a desktop.

**The dialog drawn as the sign-in card** (the founder, 2026-12-22, after using it on production).
The first version was a small kit dialog: a kicker-sized title, *Send a new code* and *Text me a code*
at full width right under the field, and a small *Confirm* in the foot. With the emailed code typed
in, he nearly pressed *Text me a code*, taking the big buttons beside the code for the submit. Now:

- *Confirm it's you* is a heading at the size of *Check your email*, its line under it as body text,
  on the card's ground.
- *Confirm* is the card's own submit (`CodeSubmit`: solid, full width, 2.625rem, off until the code is
  whole), directly under the code. With a passkey leading, *Use your passkey* has that place and size.
- Everything under it is small and outlined, one size, in order: a new code by the way in use, naming
  it; the *or* rule; the other ways, a step fainter, each ending in *instead*; and *Cancel*, plain
  text, last. Escape and a press outside still cancel.
- The stories measure it (`expectSubmitLeads`): nothing to press between the code and the submit,
  every other button under it and shorter. `EveryWayNarrow` holds two numbers' worth of ways at 320 px.

**A lost digit, found by a flaky story.** *Wrong Code* failed once on main's CI with no refusal to
find. The code had five digits: the emailed code's send finished while the sixth was being typed, and
its refocus put the cursor back on the slot the field roves to, a beat behind the slot being typed
into, so two digits went into one. On a throttled Chromium it dropped a digit in 9 tries of 60, and a
person typing an earlier code would have lost one the same way. A code being typed is now left alone
(`focusCodeField`): none in 160. *Cancel* also keeps one place in every state, since it holds focus as
the dialog opens and moving it had the dialog take focus back. The stories type only once the email
has gone and press Enter only once the slots hold the whole code.

**The *or* rule, tightened** (the founder, 2026-12-22, on the dialog: less space above and below it,
everywhere it's used like this). It is one piece now, `OrSplit` (`settings/SettingsParts`), which takes
the way above and the way below and sets the space itself, 10 px on each side: the gap between the
cards' method buttons, and close to the 8 px between the dialog's. Before, each place set its own: 22 px on each side in the dialog, 22 above
and 14 below on the sign-in and sign-up cards, 20 in the welcome's home step and 14 in Settings' home
form. With one way missing it draws the other alone, with no rule. The stories measure it in all five
places (`expectOrRuleSpacing`).

**The row's buttons.** The same report found the Passkeys row's *Rename* and *Remove* touching and
unlike: *Rename* the outlined kicker button, *Remove* the kit's `bare` text button, whose bleed
hands its padding back as negative margin and so ate the row's gap. A row's destructive action is
now the kit's `danger` button at `sm` (outlined at rest, red only when armed in its confirm), the
look *Delete my account* has in *Data and account*; the row's actions keep their `--space-2` gap.
The phone number's *Remove* and Google's and Apple's *Disconnect* changed with it, so every row on
the Account page reads the same. At a phone's width the row crushed its value to a word a line;
`Row` now wraps, keeping the value at least 120 px and moving the actions to their own line at the
right (`AccountPasskeysPhone` holds it).

**Owed: a walk on dev**, since no test reaches real Clerk. On a session older than ten minutes (or
after signing in again with a code): add a passkey, rename it, remove it (confirming with that same
passkey), *Sign out everywhere else*, and a phone number added and removed. With no passkey yet,
each should open *Confirm it's you*, email a code that arrives as *Your Gli sign-in code* from our
sender, take it, and finish the change by itself, with no Clerk card at any point. Once a passkey is
on the account it should lead: *Use your passkey* confirms without a code; closing the browser's
sheet says the check didn't finish and leaves *Email me a code instead* a press away. Cancel should leave the
page as it was with no toast; a wrong code should say so under the field.

---

## §21 — Signed out from elsewhere (D500)

The founder used *Sign out everywhere else* on production with his phone open. The phone went on
working for a couple of minutes, said in Settings that it couldn't check where else he was signed in
and to check his connection, and only then went to sign-in. He expected it to leave at once.

**Why it took minutes.** clerk-js answers `getToken()` from the token it holds, good for about a
minute, and Convex goes on taking that token until it runs out: both check its signature, and
neither looks the session up. Where Clerk mints tokens at its edge, a refresh can pass once more
before the edge has heard. And the call behind Settings' list turns every failure into an empty
list, a session that is over included, which the page could only read as a list it couldn't get.

**The nudge.** `sessionNudges` (`nudge`, `mine`) holds one row a person: who, and when. A table of its
own rather than a field on the profile, because writing a profile re-runs every query that reads it.
`useOtherSessions` calls `nudge` after a run that ended at least one session and doesn't wait for it
(Convex holds a call made offline). `SessionWatch`, mounted once in `AppProviders`, watches `mine`
while Convex has the sign-in: the first time a session sees is its starting point (asked about only when
it's from the last two minutes, since it may have come as the tab loaded), and each later one is a
reason to ask. The query answers `null` for nobody rather than refusing, because a revoked tab is
still subscribed as its token lapses, and a refusal would take the page down as it should be leaving.
A suspended or banned person may nudge; an account being finalized may not. Limit: `sessionNudge`,
twenty a day. It goes in the export (`signedOutOtherDevicesAt`), is erased with the account, and stays
behind at the seed and on a refresh.

**Asking Clerk** (`lib/askClerk`). `getToken({ skipCache: true })` always asks. Run against the clerk-js
the CDN serves today (6.50.6) and the one installed (6.44.0), with a pretend Clerk answering:

| Clerk answers | What happens |
|---|---|
| a new token | nothing; the session stays |
| 401 | clerk-js itself reads the client again, sets the session to `null` and tells this browser's other tabs |
| 404, and no longer lists the session | clerk-js does nothing by itself; we reload its client, see the session gone from the list, and call `setActive({ session: null })` |
| 404, and still lists it | nothing; the session stays |
| 500, or no network | clerk-js retries on its own; the session stays |

**Leaving** (`AuthGate`, `lib/signedOutHere`). The gate already told a session that ended by itself from a
*Sign out* pressed in the tab, to keep the page for its owner; it now says so too. New around it:

- **The map.** Signed out, `/` is the public home page, so the gate would have left a revoked phone
  there. It goes to sign-in like any other page, held on the way so the home page never flashes.
- **Another tab's *Sign out*** ends this tab's session as well. That tab names the session over a
  `BroadcastChannel` before it asks Clerk, so this one stays quiet. Nothing is stored for it, and it
  holds for two minutes: with no network, clerk-js finishes a sign-out it never sent as though it had.
- **The first load after.** A phone's browser drops a tab it hasn't shown for a while, so the session
  is often found over by a fresh load. The boot cookie that says which screen to draw first already
  tells the two apart: it still names a page of the app, where after a *Sign out* it reads signed out
  (now written at the press).
- **An open *Confirm it's you*** closes when the session it was asking about ends, rather than sit
  over sign-in.
- **The dock before the gate.** On that first load the gate can have its toast ready in the same
  moment the page mounts, and a toast queued before the dock is listening is lost. The root now mounts
  the dock first.

**The words.** The toast says only *You were signed out on this device.* As first built it went on
*Sign in again to keep going*, which is wrong for someone whose account was just deleted or banned,
and their session ends the same way (the founder, 2026-12-22; noted under D500).

**Settings.** A list that can't be read asks Clerk about this session before saying anything, for four
seconds at most. Over: the gate has the words. Otherwise the connection line stands.

**On production** since 2026-12-23, 08:08 UTC: *Deploy production* run 51283133237, on main at
`eb9bd2288`, which carries PR #321.

**Owed: a two-device walk.** Sign in on a computer and a phone's browser, leave the phone on the map,
and press *Sign out everywhere else* on the computer. The phone should go to sign-in within a few
seconds with the toast, and signing in should take the toast away. Then the same with the phone
locked, and unlocked a few minutes later. An ordinary *Sign out*, with a second tab open, should show
no toast in either.
