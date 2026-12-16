# Phase B08 — Every email in one voice: the HUD library, our own sign-in codes, and reports shared to the groups

*Every email Gli sends renders from one library in the HUD style, with a reference a person can
quote to support; sign-in codes come from our own sender; new bounties also reach skaters who live
nearby; and a skater can share a report to their state's Google Group.*

> **Status:** in progress, 2026-12-14. The designs are final in the Paper file *Gli · Emails*
> (pages *HUD direction*, *Group post*, *Sign-in codes*, *Notifications*, *From Gli Support* and
> *Staff*; the pre-HUD pages below the divider are archive only). §1 records the founder's rulings
> from the design rounds of 2026-12-09 to 2026-12-14. D442–D448 are minted here.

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
  *Account locked*, and Clerk's *Sign in from new device* is switched off.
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
  meanwhile). Turning Clerk's delivery off per template, *Sign in from new device* off, and the prod
  side all happen at the cutover. Clerk's delivery stays the documented fallback.
- **Which Clerk emails become ours:** `verification_code` (one Clerk template: sign-in, sign-up and
  new-address codes), `primary_email_address_changed` and `account_locked`. `new_device_sign_in` is
  switched off, not replaced. Every other template stays on Clerk's delivery; none of them can fire
  while sign-in is email-code only.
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

## §8 — Sharing a report to a group (D442, D446)

- **Groups** are a small staff-edited list: name, address, states, and a dev-test flag. All four
  groups are entered at launch.
- **The group address** is a profile setting, defaulted to the Gli sign-up email, changeable to an
  address confirmed with a code. The first share to a group shows it, filled in, with a link to it.
- **The share step** lists the groups for the lake's states; none, no share option.
- **The undo window.** A share waits 10 minutes; the skater can cancel; a report flagged, removed or
  edited in that time doesn't go as it was (an edit sends the edited version).
- **Limits.** Not suspended or banned, at most 3 group posts a day, own reports only, and a
  per-person *Can share to groups* switch on the person's console page.
- **The email.** From "Name via Gli" at `post.skate.report`, reply-to the group address, subject
  "Lake, sub-area · title" with no date, the light HUD layout, a full-width static track map, the
  photo thumbnails, the facts, *See Pat's report* and *Comment on Pat's post in the app*, and the
  footer's time-of-day phrase. Links open the normal report page; signed out, that is sign-in.
- **The track map** is drawn on the server: the lake's outline, the track, the put-in, hazards and
  numbered camera pins, rasterized to a PNG and stored once per share.

## §9 — The group archive (D447)

Gli's member address receives everything each group sends. Inbound mail to `post.` is stored
whole (sender, subject, headers, text), admins only, read by no feature, and deleted at the July
switchover. A count per group per day shows on Machinery › Notifications so the address can be seen
working. A request to delete someone's messages is honored by address.

## §10 — Owed by the founder

- Gli's member address joined to each of the four groups, and each group's posting address.
- The test groups for dev.
- Clerk's per-template switches on dev once the second-account proof passes: the founder's test
  account of 2026-12-15 ran before the router was deployed, so the proof is the next sign-in on dev,
  which now gets both Clerk's email and ours.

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
3. **B08-3** — the group bridge and its archive (§8, §9).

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
   locked* → "Delivered by Clerk" off. *Sign in from new device* is switched off, not replaced.
   Whether these switches need Clerk Pro is unconfirmed (B07 §10).
5. **Switching back:** turn "Delivered by Clerk" on again for each template, then unset
   `AUTH_FROM_EMAIL` so a skater doesn't get two. A code already sent stays valid either way.
