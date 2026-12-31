# Phase B06 — One support lane: email in, replies threaded, and a Feedback button

> **Status:** scoped 2026-12-13; **build started 2026-12-14**; **complete 2026-12-16** with the
> legal hold's PR (D458). **The founder answered §12 on
> 2026-12-14** (§12.1, which wins wherever an older line in this doc disagrees); what the
> interrogation found before the build is §12.3, and his second round of answers is in §12.1. The
> decisions are minted in the first PR, B06-1, as **D428–D439** (§11); **D440** is B06-2's model
> ruling, **D441** (2026-12-14) lets a staff alert quote a short, cleaned excerpt, **D449** is the
> image cleaner (B06-6a), and **D450** writes up the founder's rulings on emailed images (B06-6). What the
> builds found is §12.4, and the slicing as built is §15. The roadmap entry is in `07-roadmap.md` (pasted from §13 by #246).
>
> **The brief** (founder, 2026-12-13): every support contact lands in one place, the Support lane of
> the staff Inbox, handled by every staff member, so nothing goes to a personal mailbox. Three doors
> into it: email to `support@skate.report`, staff replies that the person can answer by email (the
> answer joining the same ticket), and a Feedback button in the skater web app. The web app opens to
> the public in about two weeks. Web push and the phone app are out of scope.

Sources read: `CLAUDE.md`, `plans/README.md`, the roadmap's template, `backlog/admin-console-backlog.md`
(rows In1 and In12), `docs/notifications.md`, `docs/account-deletion.md`, `PRIVACY.md` as merged
by #246, D33 D35 D37 D38 D62 D248 D268 D284 D287 D289 in `01-decisions.md`,
`05-accounts-and-credentials.md`; in the code `convex/support.ts`, `lib/supportThread.ts`,
`lib/supportWrites.ts`, `lib/resend.ts`, `lib/clerkWebhook.ts`, `http.ts`, `operatorAlerts.ts`,
`lib/inboxItems.ts`, `lib/inboxViews.ts`, the `supportTickets` / `supportMessages` tables in
`schema.ts`, core's `inbox.ts`, `capabilities.ts`, `textCaps.ts`, and on the web
`skater/settings/SupportSection.tsx`, `SettingsPage.tsx`, `AboutView.tsx`, `AvatarMenuView.tsx` and
`admin/inbox/handlers/Ticket/`. Resend's docs were fetched 2026-12-13; §1.3 says which claims come
from them and which are still unverified.

---

## §1 — What exists, and what the interrogation found

### §1.1 — The ticket path today

- **Filing.** `support.create` takes a category (`bug`, `account`, `safety`, `other`), a body up to
  5,000 characters and an optional `context` (app version, platform, device, Sentry event id). It
  requires a Clerk identity and deliberately ignores account standing, so a banned person can appeal.
  Five tickets an hour per Clerk subject, read off `by_clerk_user_created`. It files the Inbox item
  (`fileMember`) and schedules a staff email (`operatorAlerts.send`, D38) for every ticket.
- **Where a skater reaches it.** Web: Settings → *Contact support* (`/settings/support`, the
  `SupportSection` form with four optional topic chips), and a *Contact support* button on About,
  shown only when signed in. Phone: `app/support.tsx`. A signed-out visitor has no way to write
  except the address printed in the Terms and the privacy notice.
- **Answering.** `supportMessages` holds staff notes and email replies. A reply is stored `settling`,
  sent after the 60-second window by `sendReply`, watched by `watchReply`, and recorded `sent` or
  `failed` with a class (`unconfigured`, `seed`, `noAddress`, `sendFailed`, `outcomeUnknown`). It is
  sent from `SUPPORT_FROM_EMAIL` to the profile's mirrored address, else the Clerk address; **the
  address is never stored** on the ticket or the message.
- **Who reads it.** `inbox.support.read` and `inbox.support` are both **admin** capabilities (D37's
  PII line). Support is the last lane so a viewer without the read takes a clean range below it.
- **Leaving.** Account deletion erases a person's tickets and every message on them
  (`eraseTicketsOf`, found by Clerk subject). The data export carries the person's tickets and the
  replies that reached them, never a note. No ticket is ever purged on a clock.

### §1.2 — What the code says that the brief did not

1. **Every reply tells the person not to answer it.** `SUPPORT_REPLY_FOOTER` reads "Replies to this
   email aren’t read. Write back from the app: Settings → Help", and D284 ruled that wording because
   the sending domain took no mail. Feature 2 reverses that ruling; it is not only an addition.
2. **No real support reply has ever been sent.** `SUPPORT_FROM_EMAIL` is set on dev (2026-12-14),
   but no reply has yet gone end to end (backlog row In1). The send path is tested but unproven
   against the provider.
3. **Moderators cannot see the Support lane.** The brief says every staff member handles support;
   the capability says admins. Lowering it is a one-line change in `capabilities.ts` and a change to
   D37, so it is a founder call (§12 Q1), not a detail.
4. **A ticket has no stored address and assumes a profile or a Clerk subject everywhere**: the rate
   limit, the reply's address, the erasure, the export, the Inbox item's filer, the own-filing rule
   (D289), the head's "Tickets 2 · 1 resolved" and the Related flags all key on `userId` or
   `clerkUserId`. An emailed ticket has neither.
5. **`supportMessages.authorId` is required** and is a profile id. A person's emailed answer has no
   staff author.
6. **Every new ticket sends one alert email,** to the single `OPERATOR_ALERT_EMAIL` address
   (`operatorAlerts.send`; the fan-out to every moderator and admin exists but support does not use
   it). So today only the founder hears about a ticket. (Corrected 2026-12-14: this line first said
   every staff member was emailed.)
7. **`05-accounts-and-credentials.md` still named the earlier domain** as the sending
   domain, "no MX, on purpose". The root MX for `skate.report` already exists (added with the email
   setup, 2026-12-14), so this phase does not add it; `05` is rewritten in B06-1 to match.
8. **`lib/resend.ts` says Resend's ceiling is 2 requests a second**; Resend's limits page fetched
   today says 10. Harmless (the wrapper honors `Retry-After` either way), noted so nobody tunes to
   the comment.

### §1.3 — What Resend Inbound does

**Read in Resend's docs on 2026-12-13:**

- Resend receives at a verified custom domain or at the account's own `<id>.resend.app` address.
  For a custom domain it needs one MX record, copied from the domain's page, and it must be the
  lowest-priority MX on that name. Once it verifies, Resend receives mail for **any address at that
  domain**. A domain already verified for sending can also receive. Resend recommends a subdomain
  when the name already has MX records for another mail service.
- Each received email is a `POST` to a webhook, event type `email.received`. The payload is
  **metadata only**: `email_id`, `created_at`, `from`, `to`, `cc`, `bcc`, `received_for`,
  `message_id`, `subject`, and per attachment `id`, `filename`, `content_type`,
  `content_disposition`, `content_id`. "Webhooks do not include the email body, headers, or
  attachments."
- The body is fetched with `GET https://api.resend.com/emails/receiving/{id}` (Bearer key). It
  returns `text`, `html`, a `headers` object (lowercase keys), `reply_to`, `message_id`, an
  `authentication` object with SPF, DKIM and DMARC results (`pass`, `fail`, `gray`,
  `processing_failed`, `unknown`), a `raw` download URL that expires in about an hour, and the
  attachments, each with its `id` and a `size`. `html_format=cid` keeps inline images as references; the default
  inlines them as base64.
- Attachments are listed through a separate API; each `download_url` lives one hour.
- Webhooks are signed the Svix way: `svix-id`, `svix-timestamp`, `svix-signature`, verified over the
  **raw** body. Failed deliveries are retried at 5 s, 5 min, 30 min, 2 h, 5 h, 10 h and 10 h; an
  endpoint that keeps failing is disabled and the team is emailed. A webhook is scoped to chosen
  event types.
- A threaded reply is an ordinary send with `In-Reply-To` set to the received email's `message_id`
  and `References` carrying the chain, subject prefixed `Re:`.
- **Received emails count toward the quota**: "Both sent emails and received emails (inbound) count
  towards your account's email quota." Free was 100 a day and 3,000 a month, the daily count
  resetting at midnight UTC; that is history, since Gli's Resend team went to Pro on 2026-12-14,
  and paid plans have no daily limit. Email data is retained 30 days on Free and Pro.

**Not stated in the docs read, so unverified:**

- What happens to an **inbound** email once the account is over quota. *Moot for a daily cap since
  2026-12-14, because Pro has none; still unknown for the monthly quota, whose number is itself
  unverified (§7).*
- Whether a **sending-access** API key can call the receiving API. *Settled 2026-12-14 without
  testing it: Resend offers only All Access and Sending Access, and the ingest has its own All
  Access key, `RESEND_INBOUND_API_KEY` (§9.3).*
- Whether the signature scheme is byte-compatible with the `standardwebhooks` verifier the Clerk
  route uses (it is Svix in both cases, so very likely; the first real delivery proves it).
- Whether a plus-tagged address (`support+tag@…`) is delivered like any other. "Any address at that
  domain" implies it; nothing says it.
- Any size limit on a received email, any spam filtering before the webhook, and whether a delivery
  can repeat after a 2xx.
- What exactly `authentication.dmarc: pass` asserts about alignment with the `From` domain.

---

## §2 — The data model

Widen the two tables; add one small ledger. A parallel "email tickets" table was considered and set
aside: the Inbox item, the thread, the reply state machine, the undo engine, the audit verbs and the
Ticket handler all hang off `supportTickets` and `supportMessages`, and a second table would need
every one of them twice (the *one rule, two answers* lens).

### §2.1 — `supportTickets`, widened

Every new field is optional, so this is a widen with **no backfill and no narrow**: an absent
`origin` reads as `app`, through one helper (`ticketOrigin`) that every reader calls.

| Field | What it holds |
| --- | --- |
| `origin` | `'app'` or `'email'`. Absent means `app`. Feedback is `app` with its own category (§8). |
| `fromEmail` | The sender's address, trimmed and lowercased, at most 320 characters. Email tickets only. |
| `fromName` | The display name from the `From` header, control characters removed, at most 120 characters. |
| `subject` | The subject line, control characters removed, at most 200 characters. |
| `emailAuth` | `'pass'`, `'fail'` or `'unknown'`, from Resend's DMARC result (§4). |
| `threadToken` | The per-ticket reply token (§5). Minted when the ticket is created by email, or at the first reply on an app ticket. |
| `emailMessageId`, `emailReferences` | The opening email's `Message-ID` and the chain of ids seen on the ticket (at most ten), each at most 255 characters; a longer id is not stored (D440). |
| `strayToken` | The email carried this deployment's token tag but no ticket was found for it: "Sent to a conversation we no longer have" (§5.3). |
| `inboundCount` | How many emails the ticket holds, its opening one included; the per-ticket total cap reads it (§6.2). |
| `lastInboundAt`, `lastInboundFiledAt` | *Since the first live delivery:* a person's newest emailed answer — never an auto-reply, a bounce or the opening email — as when it arrived (its ledger row's `receivedAt`, the time staff are shown) and when it was filed onto the ticket (its message's `createdAt`, the time "waiting" is judged by). Each the newest, never moved back (§12.4). |
| `lastReplyWrittenAt` | *Since the first live delivery:* when the newest staff reply that was **sent** had been written (its `createdAt`, not its `sentAt`). A failed, canceled or removed reply never counts. With the two above, whether the ticket waits on staff (`lib/supportWaiting`, §12.4). |

*Changed in B06-2 (D440):* the ticket row stays app-sized. An emailed ticket's `body` is an opening
excerpt, the new words cut to the app form's 5,000 characters; the email's full text, whether it was
cut (`bodyCut`) and what it dropped (`attachmentsDropped`) are on its **opening message** (§2.2), not
on the ticket. The plan's `bodyCut` and `attachmentsDropped` ticket fields were never built.

`category` gains `'feedback'` (§8). An emailed ticket is filed as `other`; the channel is `origin`,
the topic is `category`, and they stay two fields.

New indexes: `by_thread_token` (`threadToken`) and `by_from_email_created` (`fromEmail`,
`createdAt`). **Both are on optional fields and so are not sparse**: every app ticket sits in them
under `undefined`. Each is read only with `eq` on a concrete value, never a bare range, and the
convex tests include an app ticket beside every lookup to prove it is never returned.

`clerkUserId` and `userId` stay absent on an emailed ticket. `ticketFacts` already omits the filer
when `userId` is absent, so the Inbox item files with no subject and no filer, which is right: a
`From` header names nobody (§4).

### §2.2 — `supportMessages`, widened

- `kind` gains `'inbound'`: a message the person sent by email into an existing ticket.
- `authorId` becomes optional. Notes and replies always carry it (asserted where they are written,
  and by a test over every writer); an inbound message never does. It is not narrowed back.
- New optional fields on an inbound message: `fromEmail` (who it came from, which can differ from
  the ticket's address, §5.3), `via` (how it was matched: `'token'` or `'chain'`, §5.2),
  `automated` (`'autoReply'` or `'bounce'`), `emailMessageId` (its own `Message-ID`, at most 255
  characters, D440), `bodyCut`, `attachmentsDropped`, and `opening` (`true` on the one message that
  carries an emailed ticket's own email in full, D440, written with the ticket; the console draws it
  in place of the ticket's excerpt). *Since the B06-3 review:* `emailAuth` (`pass`, `fail` or
  `unknown`), the sender check of the email it came from, on every inbound message.
  *Since B06-4's automated review:* `receivedAt`, when the email arrived (its ledger row's), on
  every inbound message, copied at filing, which a fetch retried or put off can delay by hours.
  What its sender is read against (§5.1); thread order and display stay by `createdAt`. Optional,
  with no index; a row without it reads its `createdAt`.
- *As built in B06-4:* on an app ticket's answerable reply, `recipientEmail` (where it may have
  gone, in the account's key form) and `recipientFixedAt` (when that was fixed for the send), always
  written, kept and cleared together (§5.1). Optional, with no index; a row without the instant
  reads its `createdAt`.

Order of work: widen the validators and deploy; nothing needs a backfill; only then ship the code
that writes the new shapes. The readers that assumed an author (`messageByClientKey`, the thread
view, the export, the undo rule) are found by the type change, not by memory.

### §2.3 — `supportInbound`, the ledger

One row per received email that was addressed to support, written before anything is fetched. It is
what makes a retried webhook harmless, what the caps count, and the only trace of an email that was
dropped.

| Field | What it holds |
| --- | --- |
| `emailId` | Resend's `email_id`. Required; the idempotency key. |
| `receivedAt` | When the webhook arrived. Required. |
| `fromEmail` | Lowercased sender, at most 320 characters, for the per-sender caps and the chain match. Absent when no single plausible sender could be read (`badSender`). |
| `messageId` | The email's own `Message-ID`, at most 255 characters, for the fallback match in §5.2: the webhook's, else the fetched email's own, filled at filing. |
| `token` | A well-formed reply token a recipient address carried (§3.2), whether or not it finds a ticket. |
| `strayTag` | `true` when a recipient carried this deployment's token tag with no well-formed token in it; the email is filed as a new ticket marked `strayToken` (§5.3). |
| `outcome` | `pending`, `ticket`, `threaded` or `dropped`. Required. |
| `dropWhy` | `automated`, `bulk`, `ownDomain`, `badSender`, `senderCap`, `globalCap`, `threadFull`, `empty`, `fetchFailed`; present exactly when `outcome` is `dropped`. |
| `ticketId` | The ticket it opened or joined. |
| `accepted` | `true` once accept wrote it `pending`, whatever became of it after: what accept's own bound counts (§6.2). Absent on a row set aside at accept. |
| `attempts` | How many of its ordinary tries the fetch has spent; a rate-limited try is given back. Required. |
| `deferrals` | How many times a rate limit put the fetch off (§3.3); absent is none. |
| `fetchGen` | The fetch chain's generation: each put-off (a rate limit, or waiting for the sender's older mail, §5.2) starts a new one, and a job of an older one does nothing. Absent is `0`, the chain accept began. |
| `holds` | How many times it waited for the sender's older mail (§5.2), so only the first wait is the short one; a rate-limit put-off never moves it. Absent is none. Not indexed. |

| Index | Fields | What reads it |
| --- | --- | --- |
| `by_email_id` | `emailId` | A retried webhook finds its row. |
| `by_message_id` | `messageId`, `fromEmail` | The chain match (§5.2): `eq` on a concrete id and a concrete sender together, since both fields are optional. |
| `by_received` | `receivedAt` | The 30-day purge, with both bounds. |
| `by_outcome_received` | `outcome`, `receivedAt` | The day's global cap on emailed tickets (§6.2). |
| `by_accepted_received` | `accepted`, `receivedAt` | Accept's own bound on work (§6.2): `eq(true)` on the optional flag, never a bare range. |
| `by_from_received` | `fromEmail`, `receivedAt` | The per-sender caps, and a sender's mail filing in arrival order (§5.2): `eq` on a concrete address. |
| `by_ticket_received` | `ticketId`, `receivedAt` | The per-thread caps and a ticket's erasure: `eq` on a concrete ticket. |
| `by_token_received` | `token`, `receivedAt` | One token's day at accept (§6.2), still-pending rows included: `eq` on a well-formed token, never a bare range. |

Every lookup on these indexes goes through `lib/supportLookups.ts`.

No subject and no body, ever. Rows are purged 30 days after `receivedAt` by a daily cron (the same
window Resend keeps the email), through `by_received`. An email addressed to anything other than the
support address writes **no row at all** (§3.2).

`06-data-model.md` gains the table's row and the widened descriptions in the same PR
(`dataModelRegister.test.ts`).

### §2.4 — `inboxItems`, a ticket's reopen

*Since the B06-3 review:* two optional fields, on a ticket's item only, so the support queue's daily
depth can tell when a reopened ticket was waiting (§12.4).

| Field | What it holds |
| --- | --- |
| `reopenedAt` | When the decided item last opened again. |
| `priorDecidedAt` | The decision instant that reopen cleared. Written with `reopenedAt` by the one writer (`lib/inboxItems`), and kept through a later decision. |

Absent on an item never reopened since the fields existed, which reads as it did before. No index.

*Since the first live delivery:* `waiting` (`true`, or absent), on an open ticket's item that waits
on staff, written with the item's other facts by the same writer, and the `waiting:support` count in
`inboxCounts` moved with it, beside `open:support` (§12.4). Absent: not waiting, decided, or not a
ticket. No index: it is counted, never listed by.

---

## §3 — Email in: the webhook and the ingest

### §3.1 — The route and its verification

`POST /resend-inbound` in `http.ts`, verified in a new `lib/resendWebhook.ts` shaped like
`lib/clerkWebhook.ts`: the same `standardwebhooks` verifier, the `svix-*` headers mapped to its
names, the raw body read once, the secret from `RESEND_WEBHOOK_SECRET`.

- Secret unset or malformed: **500**, so the misconfiguration reads as itself and Resend's retries
  hold the mail (about 27 hours of them) until the secret is set.
- Signature rejected, or a timestamp outside the verifier's five-minute tolerance: **400**.
- Verified, any event type other than `email.received`: **200**, ignored.
- Verified and handled, including every drop and every duplicate: **200**.

Nothing in the body is believed before the signature passes. The handler logs event types and drop
classes, never an address, a subject or a name.

### §3.2 — Routing by recipient

Resend delivers mail for every address at the domain, and a later feature (posts to the Google
Groups) will receive on the same account. So the first step after verification is a pure
`inboundRoute(payload, supportAddress)`: an email is support's when `to`, `cc` or `received_for`
holds the address in `SUPPORT_INBOUND_EMAIL`, exactly, or that address carrying a token tag (`-t-`
on dev's tag, `+t-` on the bare address). Anything else is answered 200 and **nothing is stored**
beyond a count in the log. That same rule is what lets dev and the launch deployment share one
Resend account without reading each other's mail (§9.3). *Ruled 2026-12-14 (§12.1, second round):*
production acts on `support@skate.report` and `support+t-<token>@skate.report` only; dev receives at
`support+dev@skate.report` and acts on it and `support+dev-t-<token>@skate.report` only (D431).

### §3.3 — Accepting once

The route calls one internal mutation, `supportInbound.accept`, with the metadata only. In one
transaction it:

1. looks up `emailId`; a row that exists means a retry, and the answer is "already have it";
2. applies the caps that need no body (§6.2);
3. inserts the ledger row (`pending`, or `dropped` with its reason);
4. for a `pending` row, schedules `supportInbound.ingest` and its watch.

The route answers 200 as soon as the mutation commits. The fetch from Resend happens in the
scheduled action, never inside the webhook, so a slow provider can never time the webhook out and
cause a retry storm. Convex runs a scheduled action at most once, so the ingest gets the same kind of
watch a reply's send has (`watchReply`): up to three attempts five minutes apart, then
`dropped: fetchFailed`, with one staff alert that says an email could not be brought in and is still
in Resend for 30 days.

*Since the B06-3 review:* each watch's five minutes carry up to a minute of jitter derived from the
email's id, so emails that failed together aren't tried again in the same instant. A **rate limit**
(429) is never a failure. The fetch waits and tries again itself, twice, for the `Retry-After` or a
second, at most 5 seconds each; past that the try is given back and the fetch is put off: a minute,
doubling each time, or longer if the provider asked, at most 30 minutes. Each put-off is a new
generation of the chain, so the jobs it replaced do nothing. The email is given up as `fetchFailed` only once it has been put off 24 times or six hours
have passed since it arrived. A **404** is retried like any other failure (a just-received email
may lag its webhook); only a **malformed id** or **no inbound key** on the deployment gives up at
once. The staff alert names no number of tries, so it is true on every one of these paths.
*Since the PR's review:* a tokenless email whose sender has older mail still pending is put off the
same way before its fetch, with no try spent, until its first look after that mail settles: about
thirty seconds the first time, five minutes at a time after (§5.2).

### §3.4 — The body: text only, capped

The ingest fetches `GET /emails/receiving/{id}?html_format=cid` (so inline images are never base64
in the response) and refuses to read past 1 MB of response; a larger answer files the ticket from
its metadata with a line saying the body was too large to bring in. Each try has its own 30-second
timeout and never follows a redirect; how a failed try is retried is in §3.3.

- **Plain text wins.** If `text` is non-empty it is the body. Otherwise the body is derived from
  `html` by a pure `emailText()` in `@skating/core`: tags dropped, entities decoded, block elements
  turned into line breaks, `script` and `style` contents removed. **HTML is never stored and never
  rendered.**
- **Nothing in an emailed ticket is a link or an image.** The console renders the body as text. A
  stranger's URL is not clickable from the staff console.
- **Nothing in a body can reorder or corrupt what staff read.** Both paths take one cleaning step,
  for HTML after its entities are decoded (core's `cleanBodyText`): CRLF and CR become LF, and every
  control but LF and tab, the bidi controls (U+202A–U+202E, U+2066–U+2069), U+FEFF and any lone
  surrogate are removed. Other format characters stay, since U+200D joins an emoji.
- **Cap:** 20,000 characters (`MAX_INBOUND_BODY_LENGTH` in `textCaps.ts`), cut on a character
  boundary with `bodyCut: true`. Twenty thousand, not the app form's five, because a forwarded
  thread is long and cutting it hides the question; still far inside Convex's 1 MiB document limit.
- An email with no text after all that is dropped (`empty`) unless it has attachments, in which case
  it is filed with a line saying so.
- Quoted history ("On Tuesday, Sam wrote:" and `>` lines) is stored as it arrived; the console folds
  it by default (a pure `splitQuoted()`), so a cut never eats the new words in favor of old ones:
  when the body must be cut, the quoted tail is cut first. An HTML-only email's quoted history is
  marked the way plain text marks it (`emailText` prefixes each line in a `<blockquote>`, or in
  Yahoo's `yahoo_quoted` div, with `> ` per level), so it folds the same way.

Then one mutation, `supportInbound.file`, re-reads the ledger row (still `pending`, or nothing
happens), applies the body-dependent rules (§6.1), and either inserts a ticket with its Inbox item
(`fileMember`) and its opening message, or appends an `inbound` message to the ticket it threads to
(§5). *Since B06-2 (D440):* the 20,000-character body lives on the message; the ticket's own `body`
is an opening excerpt at the app form's cap. Every write here is bounded by the caps above: one
ticket and its opening message, or one message, one ledger patch, at most one audit row. None
of it scales with user data, so there is no large-write proof to run.

### §3.5 — Attachments

**Ruled 2026-12-14 (§12.1; D450, which amends D433): images are kept.** JPEG, PNG, WebP and HEIC, up to 10 MB each and five
per email, go to file storage **only after their metadata is removed on the server**; the photo
pipeline does that on the device today, so this is new code, and an image whose metadata cannot be
removed is not kept. Every other attachment is not fetched: the ticket or message records up to ten
of `{ filename, contentType, size }` and the console shows them as "2 attachments weren’t kept:
`notes.pdf` (2.1 MB) …", so staff can ask for what they need. Inline images (a signature logo:
`content_disposition: inline`) are neither kept nor listed. *Amended 2026-12-14 (the founder):* an
inline image is kept like an attached one when it is 50 KB or more, or gives no size — "I can think
of several report emails that dropped important photos inline instead of just attaching them" — and
only a smaller one, a signature's logo, is neither kept nor listed. Kept images are erased with their
ticket. This lands as its own PR after email-in works (§15), so text email is not held up by it.
Before B06-6's server half every attachment was listed and none kept; since it, images are kept as
below (2026-12-14).

**As built (B06-6, server half).** Filing picks the candidates from the listing (core's
`sortAttachments`: by declared type or extension, as hints only; an inline part under 50 KB
skipped) and writes one
`emailImages` row each in the message's transaction; a run (`emailImagesKeep.keep`) then claims,
fetches, cleans and stores them strictly one at a time. The type is decided by the bytes, never the
listing; a file is stored as `image/<type>; gli-email-image=<row>`, so a run that dies leaves
nothing its watch (15 minutes on) or the daily *sweep email images* (Retention, 06:47) can't
find and delete. The listing describes ten attachments in all, a not-kept image among them with its
reason (`tooLarge`, `notImage`, `notCleaned`, `notFetched`, `tooMany`, `dayFull`, `storageFull`,
`automated`, `removed`; the words staff read are in the table below). A failure that may pass (a reset, a 5xx) is tried once more in the run, and once more
by the watch's run; a rate limit is not tried again inside the run — the watch's run tries it once;
an unfetchable id or URL, or no inbound key, is listed at once. A run claims for about five minutes
and then hands the rest to a continuation of itself, so it never outlives its action. Day caps: ten
images from one sender, fifty in all and 100 MiB in all in any 24 hours, past which images are
listed `dayFull`; staff get one email that day when a kept image fills everyone's cap or one is
refused for it, whichever comes first (one sender's cap tells no one). **A ceiling on what is kept (2026-12-14; D450):** 5 GiB of kept images in all (core's
`SUPPORT_IMAGE_BYTES_MAX`, sized for the file storage the Professional plan includes — both
deployments are one team on it — and shared with skaters' photos; the one number to change if the
plan changes, the day caps staying as they are: they are the abuse brake, the ceiling the backstop),
counted exactly in `emailImageTotals`. Past it an
image is listed `storageFull` ("No room left to keep it") and its file let go, and staff get their
own email that day, at that refusal or as a kept image fills the room exactly, whichever comes
first (`supportImagesFull`: "Support has no room left for emailed images"). **Before either fills
(the founder, 2026-12-15):** when a kept image takes everyone's day cap (count or bytes) or the
ceiling across three-quarters (core's `IMAGE_NEAR_SHARE`, each cap's mark rounded up: 38 of fifty),
staff get an early email that day, once per cap on throttles apart from the full ones', with how
full it is (`supportImagesNearCap`, `supportImagesNearFull`). All four cap emails end with a prompt
for a coding assistant to raise that limit. An
auto-reply's or a bounce's images are listed `automated` ("Not kept from an automatic reply") and
never fetched. A storage id is a key both ways: a skater's photo paths refuse a file carrying a
support image's tag, and the window search never deletes a file a photo or the photo ledger names.
Kept images are erased with their message (every deleter of one, held by `emailImageMessageDeleters`
in `packages/guards`, `supportMessageDeleters` until the lane-neutral pass; the daily sweep's drift
check deletes a row of any state whose message is gone, a kept one's file with it, the Retention
run's *Left behind*), and are
served to staff only, at `GET /email-image?id=<row>`, as a download (`attachment`, `nosniff`, a
sandboxing CSP, `private, no-store`); every other answer is the same empty 404. The export stays
text: an answer carries its words and lists the images it kept by name, type and size, never the
files (2026-12-14).

**Inline photos (the founder, 2026-12-14; D450).** `sortAttachments` sorts an inline part like any other
attachment when its declared size is at least 50 KB (core's `INLINE_IMAGE_MIN_BYTES`) or missing or
zero, since an unknown leans toward keeping. A smaller inline part is neither kept nor listed. The
declared size is the sender's word and only a sorting hint; the fetch's 10 MB, the bytes' own type,
the cleaning, the five, the day caps and the ceiling all still apply. The email's own order is kept,
inline photos where they sit among the attachments, so the five kept are the first five the sender
put in. Choosing attachments ahead of inline parts would keep a different five than the sender sent
first, for no reason staff could see.

**Staff can delete a kept image (2026-12-14; D450).** `support.deleteImage({ imageId })` is open to every
staff member (`inbox.support`), on an open or a resolved ticket, never on one emailed from their own
address. In one transaction it lets the file go the way every file goes (a delete that fails leaves
a `doomed` tombstone that still counts its bytes until the sweep's retry succeeds), deletes the
image's row, and replaces the message's entry for it with a listing, `removed` ("Deleted by staff"),
in its slot of the ten. From then on the route answers its empty 404. It is permanent. Its audit row
(`delete_support_image`, "Deleted an emailed image") names the staffer and the message, never the
file, and its undo refuses: "A deleted image can’t be brought back." The refusals are coded and
reach a toast: `support_image_gone` ("This image is already gone."), `support_message_gone`,
`support_ticket_gone`, and the own-address refusal. *Amended 2026-12-25 (D505): a delete on a
conversation from the staff member's own address is no longer refused; the legal-hold refusal
(`support_conversation_held`) is the one a delete can still meet in place.*

| Reason | What staff read |
| --- | --- |
| `tooLarge` | Too large to keep |
| `notImage` | Not an image we keep |
| `notCleaned` | Couldn’t be cleaned of its hidden details |
| `notFetched` | Couldn’t be fetched |
| `tooMany` | Only the first five images are kept |
| `dayFull` | Too many images today |
| `storageFull` | No room left to keep it |
| `automated` | Not kept from an automatic reply |
| `removed` | Deleted by staff |

`tooLarge` reads "Too large to keep" since 2026-12-14; it said "(over 10 MB)" before.

**As built (B06-6, console half, 2026-12-14).** Each emailed message in the Inbox's view now carries
`images` (each kept image's id, type, size, cleaned name, and width and height *as shown*) and
`imagesPending` (how many are still being fetched and cleaned). Both are read nullishly, so a page
deployed before its backend draws neither. The cleaner's EXIF orientation is stored on the row
(`orientation`, optional), and for 5–8 the served width and height are swapped. The view never
serves a storage id, an attachment id, the original filename or a claim's times. `can.deleteImage`
is the Inbox's one rule for the write, the same rule `support.deleteImage` asks before its own
checks. The console draws Delete from it, and a refusal is said once, in place, with
the other refusals (the legal hold's; the own-address one left this verb with D505). `whyOfFetch` is an exhaustive switch over the fetch's outcomes.

- **Where.** The images sit under the message's words (after the quoted fold, never inside it),
  above "N attachments weren’t kept:". An email with no words keeps core's "only attachments" line,
  with its images under it.
- **Nothing is fetched before a press.** Each image is a tile in its own shape (a 128 × 96 frame,
  the ratio held between 1 : 3 and 3 : 1). *Show* fetches it, and so does *Show all*, offered when
  there is more than one. The fetch goes to the deployment's own HTTP origin (the `.convex.site`
  twin of `VITE_CONVEX_URL`) with the staffer's Convex token in the `Authorization` header: no
  cookies, no cache, no referrer, and a redirect is refused rather than followed. The answer must
  carry exactly the kept type's content type, and its bytes are rewrapped in a Blob typed from the
  kept type, never the answer's. The Blob becomes an object URL. The URL is revoked when the image
  is hidden, deleted or dropped from the message, or when the tiles unmount. A loading tile's lever
  reads Hide. Letting go of an image at any step (its fetch, decode, probe, turn or conversion)
  aborts what is still out, and the draw checks after every step that its press is still current,
  so nothing is made after it and everything made before it is revoked.
- **Refusals.** A 404 says "This image isn’t available anymore." Any other failure says "Couldn’t
  load this image. Try again." That includes no site, no token, a redirect and an answer of the
  wrong type. Each is a toast, and the tile goes back to rest.
- **Drawn upright.** The cleaner writes the image's orientation back as a 26-byte EXIF block, and
  whether a browser applies it differs by format. So the console probes each format, using a 2 × 1
  image the cleaner itself produced (white then black), tagged orientation 2, and keeps a definite
  answer for the page's life. Only a white-and-black contrast across both pixels is an answer, so a
  browser that blanks or fuzzes canvas readback can't tell (never "not applied"), and after a probe
  that couldn't tell or failed, the next image of that format probes again (the review's round,
  2026-12-14). A test rebuilds those bytes with core's writer and cleaner. Orientations 2–8, squares and mirrors
  included, are redrawn upright on a canvas as a PNG exactly when the probe says the browser leaves
  that format's orientation alone. A probe that can't tell means no turn. HEIC is never turned: its
  `irot` and `imir` are transformative properties, which a conforming reader applies and libheif's
  conversion bakes in. A story proves, in Chromium, that all eight orientations of core's cleaned
  JPEG, PNG and WebP fixtures, and a real HEIC, come out pixel for pixel upright.
- **Across browsers (run once, by hand, 2026-12-14).** Chromium 159 and Firefox 159 apply JPEG's
  and PNG's orientation but not WebP's. WebKit 27.2 (Safari) applies all three. In each browser the
  probe said so, and the console ended all 24 upright. Neither Chromium nor Firefox decodes HEIC, so
  the converter showed it upright. WebKit decodes HEIC natively, `irot` applied, and showed it
  upright without turning. A size rule would have turned WebKit's WebP twice.
- **HEIC.** The browser's own decode is tried first. Only a HEIC that fails to draw is converted, by
  libheif-js 1.23.7 (LGPL-3.0, its wasm embedded), in a worker of its own. Conversions run one at a
  time, and an abort ends a running conversion's worker or drops a queued one. The worker saves the
  JPEG itself with `OffscreenCanvas` where it can. Otherwise it hands its pixels back, and the page
  saves them. The worker and its decoder are a separate file of about 2 MB (about 0.7 MB gzipped),
  and the loader is a 1.2 kB chunk that is fetched only then. The console's own bundle grew about
  5 kB. The page sets no Content-Security-Policy today, so nothing was needed. One added later would
  need `script-src 'wasm-unsafe-eval'`, `worker-src 'self'` and `connect-src` for the `.convex.site`
  origin. "This browser can’t show HEIC images. Download it to open it." is said only when this
  browser can't convert at all: no workers, no WebAssembly, or a `new Worker` that throws. *Changed
  at the pre-PR review:* a worker's `error` event was read as that too, but its likeliest cause is a
  tab open across a deploy asking for the old build's worker file (a 404), where a reload converts
  fine, so it now reads as a failed conversion. A conversion that fails for any reason but those (a
  file it couldn't decode, an answer the page couldn't read, which ends the worker at once, a worker
  that erred or whose file didn't load, an abort, the deadline) says "This image couldn’t be shown.
  Download it to open it.", which promises nothing of trying again. The worker also answers "couldn't
  decode" at once for a promise rejected outside the decode (libheif draws in a timer of its own),
  so a trap there no longer spins the tile for the 30-second deadline and holds the queue behind it;
  and the decoder refuses a file that doesn't hold exactly one top-level image, the one the cleaner
  keeps.
- **A type this build doesn't know** (from a newer server) shows its size alone and Download. It
  never gets Show, and Show all never asks for it.
- **Download** is on every image and saves the file as kept, under its cleaned name.
- **The viewer.** A shown image opens larger in a viewer titled with its name (Esc closes it).
- **Delete.** It asks first. A deleted image goes for good, with no undo and no receipt. A refusal
  reaches a toast in the server's words.
- **Pending.** "2 images are still being brought in." sits under the tiles.
- **Not kept.** Each file is on its own line: its name, its size and core's reason, separated by
  " · ".
- **Analytics and names.** The images' list, each tile, the message's attachments slot and the
  viewer are out of analytics (`ph-no-capture`), so neither a name nor an image id reaches PostHog.
  A name is isolated (`<bdi>`), never uppercased, and wraps rather than losing its extension. No
  `alt`, `aria-label` or `title` carries a file's name. Those use position words instead.

Words for the wording pass (each coined here unless marked as the brief's):

| Where | Words |
| --- | --- |
| The tiles' list, for a reader | Images emailed with this message |
| Beside each image | JPEG · 2.1 MB (and PNG, WebP, HEIC) |
| A Show still fetching, for a reader | Loading the image |
| A shown image, for a reader | Emailed image 2 of 3 (one alone: Emailed image) |
| The shown image's button | Open image 2 larger (one alone: Open the image larger) |
| The viewer's close | Close |
| The refused delete's toast | Not saved · *subject* / Deleting the image: *the server's words* |
| Between a not-kept file's parts | " · " |
| The brief's | Show, Hide, Show all, Download, Delete; "1 image is still being brought in." / "N images are still being brought in."; This image isn’t available anymore.; Couldn’t load this image. Try again.; This browser can’t show HEIC images. Download it to open it. (only when this browser can't convert at all); This image couldn’t be shown. Download it to open it. (any other image that can't be shown, a failed conversion included); Delete this image? / It’s removed for good and can’t be brought back. The email will show it as deleted by staff. |


**As built (B06-6, lane-neutral pass, 2026-12-14).** Before any deploy, the image pipeline became
a mechanism every inbox can share, with support as its first lane: the founder's rule that the
cleaner, the caps and the keep pipeline are shared infrastructure (a `posts` inbox is expected).
The names above are the new ones; nothing a person reads changed.

| Before | Now |
| --- | --- |
| `supportImages` (table), `supportImageTotals` (table, one row) | `emailImages` (with a required `lane`, today `'support'`), `emailImageTotals` (one row per lane) |
| `convex/supportImages.ts`, `lib/supportImages.ts`, `lib/supportImageTotals.ts`, `lib/supportImageTag.ts`, `lib/supportImageRoute.ts` | `convex/emailImages.ts`, `lib/emailImages.ts`, `lib/emailImageTotals.ts`, `lib/emailImageTag.ts`, `lib/emailImageRoute.ts` |
| the keep action in `convex/supportImages.ts` | `convex/emailImagesKeep.ts`, a `"use node"` file of actions only |
| support's caps, alerts and message-side writes inside the mechanism | `lib/emailImageLanes.ts` (the binding's type and the registry) and `lib/supportEmailImages.ts` (support's binding) |
| `GET/OPTIONS /support-image?id=`, cron *sweep support images*, tag `gli-support-image` | `/email-image?id=`, *sweep email images* (same time, one sweep over every lane), `gli-email-image` |
| core `supportEmail/images.ts` | core `emailImages/` (`sortAttachments` by a lane's caps, the not-kept reasons, `notKeptWordsOf(caps)`, the inline floor, `EmailImageCaps`); support's numbers stay in `supportEmail/images.ts` as `SUPPORT_IMAGE_CAPS`, and its words as `SUPPORT_NOT_KEPT_WORDS` (`NOT_KEPT_WORDS` until the review's round) |
| `ROW_MAX.supportImage`; the row's `ticketId` | `ROW_MAX.emailImage` (same 3,140 bytes); `parentId` |
| web `handlers/Ticket/` image files, `SupportImageSource` | `blocks/emailImages/` (same file names), `EmailImageSource`; the ticket image stories stayed under the handler (`Admin/Inbox/Handlers/Ticket/Images`: they mount the ticket inspector) |

Unchanged on purpose: the staff-mail kinds (`supportImagesCapped`, `supportImagesFull`) and their
throttle keys, the audit action, every refusal code, support's not-kept words (byte for byte, now
computed from its caps), `support.deleteImage` (now a thin call into the mechanism) and its
`SupportImageDeleteResult`, and every budget: `DAY_CAP_READ` 194,680, `CLAIM_READ_MAX` 1,501,526,
`ATTACH_READ_MAX` 367,946, `IMAGE_ERASE_COST` 51,880, `IMAGE_DELETE_COST` 164,050 bytes, now each
computed from support's binding (the 1,024-byte slack in `ROW_MAX.emailImage` covers `lane` and the
row's four Convex ids). One word a person reads changed in the review's round: the sweep's Machinery
label, "Sweep support images" → "Sweep emailed images", since it sweeps every lane (for the
founder's wording pass).

- **The boundary.** The mechanism owns the ledger and its states, the fenced fetch's use, the
  cleaning, tagged storage, each lane's total and ceiling, the day caps, the sweep, the route and
  the delete of one image, and knows nothing of support, tickets or the Inbox. A lane's binding owns
  its name, caps and ceiling, its read and delete capabilities, how a kept or not-kept image joins
  its message row (support's: `supportMessages.images`, `imagesPending`, `attachmentsDropped`), how
  a view reads them (`imagesOn`, `pendingOn`, which `imageListsOf` hands `imageFactsOf`), what it
  does when a cap that is everyone's is reached (support's: its two staff emails), its message
  table as a literal (`messageTable`), and a typed slot for which facts about a photo it stores
  (`EmailImageFact`, `never` until the cleaner reports any). Erasing a message, or the parent it
  hangs from, is the lane's own code (support's `eraseImagesOf`, called by `eraseTicketsOf` and the
  seed's drop), held to the mechanism's `eraseImagesOfMessage` by `emailImageMessageDeleters` in
  `packages/guards`, which reads every binding's `messageTable` and holds every deleter of any of
  those tables to the erase or a lane's wrapper of it (checked by mutation: a scratch binding's
  table and a deleter of it without the erase go red).
- **Every row and total carries its lane**, and every index that scopes by lane leads with it
  (`by_lane_message`, `by_lane_kept`, `by_lane_from_kept`; the totals' `by_lane`). A row's
  `messageId` and `parentId` are **typed ids** (the review's round): a union of each lane's message
  table and of its parent table, declared once beside the lane literals (`lib/enums`'
  `EMAIL_IMAGE_LANE_TABLES`, one line a lane: lane, message table, parent table) and used by the
  schema and the internal steps' arguments (`claim`, `watch`, `keep`, `attach`'s lane). Each binding
  still tells its own table's ids from another lane's by `normalizeId`. A call's lane is one of the
  literals, and the registry refuses one with no binding.
- **Day caps and the room are a lane's own**, read through its own indexes and its own total. The
  route asks who is calling before it reads anything (no identity: the same 404, no read of the
  row), then the image's lane's read capability (support's `inbox.support.read`) once the row says
  which lane it is; every answer but the image is still the same empty 404.
- **A second lane, only in a test** (`emailImageLanes.test.ts`): a `notes` binding with tables of
  its own, its line added to `lib/enums` by a mock (so the schema's and the arguments' unions take
  it as a real lane's line would) and its binding to the registry. It keeps images end to end onto
  its own fields at its own per-message cap, cleaned, and a view reads them through its binding's
  lists (`photos`, `waiting`); its rule hears both caps and no staff email is scheduled; the route
  refuses a moderator (the lane's read is admin-only) and serves an admin; staff delete, the erase
  and the drift check work through its binding; support's binding never finds its rows. **What
  proves the lanes never read each other's**, each side asserted on its own and both ways (the
  review's round): a day full in one lane, for everyone and for one sender, is not full in the
  other; a claim refuses its own lane's full room without a fetch and claims while only the other's
  is full; an attach, the claim's check behind it, refuses its own lane's full room and keeps while
  only the other's is full; and the nightly drift check leaves a kept image of either lane on its
  live message, file, row and total, in a sweep that lets an orphan go. Five mutants that pass a
  lane's read to the other or to every lane (the day's two reads, the drift's binding, the claim's
  and the attach's totals) each go red. The real registry refuses an unknown lane.
- **The keep run moved to Convex's Node.js runtime.** The limits relied on, as Convex documents
  them (read 2026-12-14): [limits](https://docs.convex.dev/production/state/limits) — "Node runtime
  action execution time" 10 minutes (the default runtime's is 30), "Node.js runtime: 512 MiB RAM, or
  2048 MiB with `node.defaultMemoryMb`" (not raised), "Node actions only support arguments up to
  5MiB", scheduled arguments 4 MiB; [runtimes](https://docs.convex.dev/functions/runtimes) — a
  `"use node"` file holds no queries or mutations, and no other file may import it; the version is
  `convex.json`'s `node.nodeVersion`, and a self-hosted backend ignores it. The version stays `"24"`:
  Convex's default, and the newest the repo's Convex CLI (1.50.0) lists, though the docs now list 26
  too; 26 can't be proven anywhere but a hosted deploy, and nothing here needs it.
- **The constants, re-derived.** `ACTION_LIFETIME_MS` stays 10 minutes, now the platform's own limit
  for the run (under the default runtime's documented 30 minutes it understated a run's possible
  life; the claim's stamp fenced a slow run either way). `KEEP_RUN_MS` stays 5 minutes: with the last
  image's `IMAGE_FETCH_WORST_MS` (262 s) that is 562 s, 38 s inside the limit for a clean, a store
  and an attach that took about a quarter of a second. `KEEP_HOPS` is the lane's `perMessage` (5 for
  support). One image at a time stays; the memory is headroom, not a reason to hold five.
- **convex-test runs the `"use node"` action** like any other, and the harness still wraps it: its
  transform rewrites convex-test itself, so the array cap on every function's arguments and results
  covers the action. Neither enforces Node's 5 MiB argument limit; the run's arguments are a lane,
  an id and two numbers.
- **The inbound key.** `lib/resendInbound.ts` stays its one reader; the Node file imports its fetch
  and never names the variable. The guard (`inboundKeyReader.test.ts`) scans the Node file like any
  other, and fails when it reads the key (checked by mutation).
- **Proven on a throwaway local backend** (a copy of the package, its own anonymous deployment, crons
  emptied, dummy values only, the provider mocked over https on 127.0.0.1 with a throwaway
  certificate; stopped and deleted after). The local backend ran the action in Node 26.13.1, its
  own. Five 9,995,246-byte PNGs, each with a planted GPS line: all kept, 9,995,213 bytes each, the
  location in none of them, the one run 1.18 s from start to finish (about 0.2 s an image). A
  redirect on the API and on the CDN: each refused (`network`, left for the watch's run), the
  redirect's target never asked, the CDN never sent an `Authorization` header. The ceiling, 5 GiB
  exactly: with room for one image of three, the first was kept and the total stood at
  5,368,709,120; the other two were listed `storageFull` without a fetch; one staff email. Erasing
  that message freed exactly 9,995,213 bytes and one count. One byte short of room: the image was
  fetched, stored, refused at attach and its file let go, no file left, still one email that day.
  A run shortened to 1 ms handed five images to five runs (hops 0–4, about 0.2 s each), the last
  saying it was out of continuations with nothing left. Two allowances, both for the mock: 443
  couldn't be bound here, so the copy's download rule took the mock's one port as none; and the two
  provider URLs pointed at the mock. Protocol, host and redirect rules were untouched.

**The review's round (B06-6, lane-neutral pass, 2026-12-14).** What the review asked for, built:

- **The drift check takes a row of any state whose message is gone.** It used to let go only of
  kept rows; a queued (`pending`) or listed (`notKept`) row whose message was deleted kept the
  sender's address and the image's name with nothing ever to delete it. Now it pages every row in
  creation order (one `.paginate()` a pass, the cursor riding the sweep's continuation, as before)
  and deletes each kept, pending or not-kept row whose message is gone, a kept one's file let go and
  its bytes uncounted first. A claim (`storing`) waits for its window's search, which settles it
  first; a tombstone names no message. They count in the Retention run's existing *Left behind*
  (no new column). The now-unread `by_kept` index is dropped. Each pass's worst case per row is
  named once (`sweepCostsOf`). **Proven on a throwaway local backend** at the edge of one pass
  (a copy of the package, its own anonymous deployment, crons emptied, one dummy value; deleted
  after): 57 orphaned kept rows at their text caps, each with a stored, counted file, plus a full page
  of 20 stale queued rows and 20 due tombstones. The first pass let 50 orphans go, settled the 20 and
  deleted the 20: 1,045,368 bytes, 360 documents read, 170 written, 195 queries (of 16 MiB, 32,000,
  16,000 and 4,096), `more` with a cursor. The next pass, from the cursor, let the last 7 go
  (498,120 bytes, 68 read, 14 written) and finished the check. The total came out at 0 bytes and 0
  images, no file left, and the 20 rows on their live message untouched.
- **Every lane's costs, against a transaction.** One test walks the real registry and holds every
  binding's claim and attach under a transaction's budget, twenty erases within half of one (support's
  erase budget), a staff delete within a fiftieth, and a full page of each of the sweep's kinds
  within a fresh pass, swept alone or beside every other lane. Support's claim and attach also run at
  their worst under the harness's real limits: a message near its bound (its body at its cap, its
  ten slots full once the claim lists its five), five rows at their text caps, and a day full past
  both caps, every image listed `dayFull` in one claim; and an attach refused `dayFull` at the same
  worst.
- **The staff route asks who is calling first**: no identity costs no read of the row, the same 404.
- **The neutral modules carry no support numbers or words.** Core's not-kept words are
  `notKeptWordsOf(caps)` (only `tooMany` depends on a lane: its `perMessage`, spelled to twelve), and
  support's are `SUPPORT_NOT_KEPT_WORDS`, asserted byte for byte. The listing cap is the lane's
  (`EmailImageCaps.listed`; support's `MAX_DROPPED_ATTACHMENTS`, ten). The console's image block
  imports nothing of the Ticket handler: it takes its words as a prop (`EmailImageWords`), which the
  handler supplies whole, and its own tests use words of a made-up inbox. `imageFactsOf` takes a
  lane's lists (`imageListsOf`), never a message's field names.
- **One word changed**, for the founder's wording pass: the Machinery label "Sweep emailed images".

**A second inbox's checklist** — everything a new lane (a `posts` inbox, say) adds, and whether
forgetting it fails loudly.

Fails loudly if forgotten:

- **Its line** in `lib/enums`' `EMAIL_IMAGE_LANE_TABLES` (lane, message table, parent table): the
  schema's and the steps' typed-id unions follow from it. A line without a binding, or a binding
  whose `messageTable` has no line, fails `emailImageMessageDeleters`; the registry's type
  (`LANE_BINDINGS`, keyed by every lane) fails to compile without the binding.
- **Its binding** (`EmailImageBinding`): every member required, so a missing one fails to compile.
- **Its `ROW_MAX` entry** for its message row (`messageRow` is a `RowKind`): no entry, no compile;
  a bound too large for its claim, attach, erase, delete or sweep fails the every-lane budget test.
- **Its caps in core** (`EmailImageCaps`, `listed` and `nearShare` included): every field required.
- **Its message table's fields** (the kept images, the count still being kept, the not-kept
  listing): the binding's functions write them, and the schema refuses the first write without them.
- **Its delete verb's parts**: an audit action (the audit vocabulary and `auditWriters`), a write
  capability that exists (`capabilityGates`), and, if its messages are Inbox items, its kind's verbs
  (`KIND_VERBS` in `lib/inboxRules`, keyed by every kind, so a kind without them doesn't compile).
- **Staff-mail kinds, if it emails** on a cap, full or near (`onCapReached`, `onCapNear`): each a
  literal at its call site (`staffMailKinds`).
- **Every deleter of its messages** calls the erase or a wrapper of it (`emailImageMessageDeleters`,
  by its binding's `messageTable`), and its tables have rows in `plans/06-data-model.md`
  (`dataModelRegister`).

Silent if forgotten (nothing fails; each is the lane's own code and its own tests):

- **The email helpers still live under core's `supportEmail/`** (an attachment's listing shape, a cut
  by code units, a header's cleaning, imported by `emailImages/` with a comment saying so). A second
  lane imports them from support's folder and works; it only reads as support's. Moving them, with
  their tests, is a pass of its own.
- **Its `ROW_MAX` entry being true.** The budget test checks the bound fits; only a test of the
  lane's own, measuring a message at its worst (support's does), proves the row stays inside it —
  its `caps.listed` slots included.
- **Its view** shows its images only if it calls `imageFactsOf(imageListsOf(binding, message))`; one
  that doesn't simply shows none.
- **Its delete verb asking the Inbox's rule** (`assertInboxVerb`, as `support.deleteImage` does
  before its own checks): no guard holds a verb to asking it; the verb's own tests do.
- **Its export and its erasure of a departing person.** Whether a person's export lists the lane's
  images, and whether the person's messages are erased at all, is the lane's own export and erasure
  code: the guard holds a deleter to the image erase, but nothing makes a lane write one.

---

## §4 — A `From` address is a hint, never an identity

An email's `From` header is whatever the sender typed. So:

**What a match is.** The ticket view looks up `fromEmail` against `profiles` at read time,
**regardless of case** (ruled 2026-12-14, §12.1 second round; D430). `profiles` gains an optional
lowercased copy of the mirrored address (working name `emailKey`: trimmed, then lowercased), written
by every writer of `profiles.email`, backfilled, and indexed as `by_email_key`, read only with `eq`
on a concrete value (the index is not sparse: every profile with no address sits in it under
`undefined`). Widen, deploy, backfill; the field stays optional, so there is no narrow. An account
whose address was never mirrored still cannot match, which is the safe direction. Nothing about the
match is stored, so it is always current and there is nothing to erase.

(As built in B06-4: the read is `lib/supportAccountMatch.accountForEmail`, which answers only when
exactly one account holds the key, never a deleted, deleting or deletion-pending one; an address on
two accounts is no match. The key is `lib/profileEmail.profileEmailKeyOf`: trimmed, lowercased, and
absent for an empty or implausible address. It is the one rule for every account address keyed
anywhere, including the own-address refusal, the erase by address and an answerable reply's
recorded recipient. Email in stores a sender already in that form, so the lookups agree. The
console calls it at view time in B06-5. A suspended or banned account's mirror is not kept current,
§12.4.)

**What a match shows.** One line in the ticket's head, for staff: "This address is on @sam’s
account. Anyone can fake a sender, so don’t change anything on the account from an email alone."
With `emailAuth: 'pass'` it adds "The sender check passed"; with `'fail'`, "The sender check
failed — treat this as unverified." When the matched account is suspended or banned, the line says
so. A link to the person's People record.

**The one place a match counts: the Appeals lane** (ruled 2026-12-14, §12.1 second round; D438). An
emailed ticket whose sender matches a suspended or banned account **and** whose sender check passed
is listed in People's *Appeals open* lane, marked as arriving by email. It is read at view time, by
**one definition of an appeal** that the lane and the July erase's hold (§10.2) both use: an app
ticket of category `account` whose filer is suspended or banned; or an emailed ticket whose sender
address matches, regardless of case, a suspended or banned account and whose `emailAuth` is
`'pass'`. Nothing about the match is stored on the ticket; the rest of this section still holds.

**What a match never unlocks.**

- It never sets `userId` or `clerkUserId` on the ticket. So the email is not in that person's data
  export, not in their ticket counts, and the own-filing rule (D289) does not read it as theirs. The
  Appeals lane is the one exception, above, and it is a listing, not a link.
- It never authorizes an account action. A request by email to delete an account, export data,
  change the address, lift a suspension or reveal anything about an account is answered with the
  in-app path. The console's reply box carries a standing line under it on an emailed ticket saying
  so.
- It never changes where a reply goes: always to the ticket's `fromEmail`, never to the matched
  account's address.

**The one thing email can prove: the round trip.** A staff reply goes to the address; an answer that
comes back carrying that ticket's token (§5) from that same address shows the writer can read mail
there. The inbound message is marked "Answered from this address" in the thread. That is evidence of
mailbox control, good enough for staff to use judgment on a low-risk request (an appeal, a copy of
their own emails); it is still not a sign-in, and account deletion and address changes stay in the
app.

---

## §5 — Replies out, answers back in

### §5.1 — The reply

`claimReply` returns the ticket's `fromEmail` for an emailed ticket and the profile's or Clerk's
address for an app ticket, as today. What changes for **every** ticket, app-filed ones included,
when `SUPPORT_INBOUND_EMAIL` is set:

- **Reply-To** is the support address plus-tagged with the ticket's token:
  `support+t-<token>@skate.report` on production, `support+dev-t-<token>@skate.report` on dev
  (§3.2). The token is 26 lowercase base-32 characters from 16 random
  bytes, minted once per ticket and stored in `threadToken`.
- **Subject** is `Re: <their subject>` for an emailed ticket, and the existing "A reply to your
  message to Gli support" for an app ticket.
- **Headers** carry `In-Reply-To` (the newest inbound `Message-ID` on the ticket) and `References`
  (the chain, newest last, at most ten), so the person's mail program files the reply under their
  own message.
- **The footer** stops saying replies aren’t read. Proposed words: "Just reply to this email and
  it’ll come straight back to us." With the variable unset the old footer and
  `SUPPORT_REPLY_TO_EMAIL` behave exactly as they do today, which is what lets this deploy before
  the DNS is ready.

Subject and header values are built by one pure function that removes CR, LF and every other control
character and caps the length. A subject is the one place a stranger's text enters a header, and
header injection is the bug that turns a support desk into a relay.

`replyBlockedOf` gains one case: an emailed ticket whose sender looked automated (§6.1) is not
blocked, but the reply box says "This looks like an automated sender" above the Send button.

**As built (B06-4).** Where this differs from the lines above, this is right:

- `replyBlockedOf` is unchanged. Whether a sender looks automated is its own pure helper,
  `lib/supportThread.senderLooksAutomated` (the opening or the newest inbound message carries
  `automated`), which the console reads to draw the warning in B06-5.
- An app ticket's token is minted at its first reply's claim (`claimReply`), in the same
  transaction that fixes the reply address, subject and headers, so the email carries exactly the
  token the ticket stores. A seeded ticket mints none.
- `In-Reply-To` is the newest id in the ticket's stored chain (`emailReferences`, newest last), and
  `References` is the newest `MAX_EMAIL_REFERENCES` of it, built by core's `replyThreading`. A
  reply's own `Message-ID` is not recorded when it is sent (§12.4). It reaches the chain only when
  a person's answer names it in its own `References` (most mail programs do), and from then on a
  later reply's `References` carries it too. The chain match never reads it: that match is by the
  ledger, which holds only inbound mail's ids.
- The email is built in `lib/supportThread.supportReplyEmail` with the footer as proposed. No
  `packages/email` template carries a support reply.
- An app ticket's answerable reply records where it may have gone (`supportMessages.recipientEmail`,
  the account's key form), from the moment the address is known and before the email can leave,
  cleared only when the send is known not to have left. So an answer can be told "from this
  address" or "from a different address" (`inboundSenders`), even to a reply whose outcome is
  unknown. The address is the profile's mirror only when the mirror keys to one plausible address;
  anything else (empty, blank, a display-name form, junk) is looked up in Clerk like an absent one,
  and recorded before the email leaves; so is Clerk's answer, and one that isn't one plausible
  address fails the send `noAddress`, nothing sent. Beside it, `recipientFixedAt` says when it was
  fixed for the send (the claim; the record before the email left; or the send's answer, when it is
  the first to record an address or names another), and an answer is read against the newest
  recipient fixed before it arrived (its `receivedAt`, the ledger's accept, not its filing): `same` from
  that address, `different` from any other, `unknown` before any. A reply whose send is known not
  to have left counts for nothing; one whose outcome is unknown counts. An answer at the very
  instant a recipient was fixed reads the one before; recipients fixed at one instant are ordered by
  when their replies were written, then by id.
- Who may not answer: a staff member whose own mirrored address sent an emailed ticket doesn't
  erase it or keep it for a legal reason (`ownAddressRefusal`, D289 read by address, coded
  `support_own_address`). Until 2026-12-25 they didn't reply to, note, resolve or reopen it either;
  since D505 every answer is theirs. No reply goes to an address at our own domain. No staff or operator mail
  goes to the support address in any tagged form (`operatorAlerts.atSupportAddress`).

**As built (B06-5, 2026-12-14).** `senderLooksAutomated` is narrower than the B06-4 line above:
false unless the ticket is emailed; otherwise true only when the newest inbound message is an
automatic reply (`automated: 'autoReply'`, an out-of-office). A bounce of our own reply does not
count, since the thread already says the reply bounced, and an opening message stops counting once a
newer one arrives. The Inbox item is its one reader.

**As built (B06-5, 2026-12-14): the thread's window.** The Inbox thread shows a ticket's newest
100 messages, and authors near the document limit can cut it shorter (`keptCount`). Either way the
reply an answer is read against can fall outside what is shown. So when an app ticket's thread is
cut and shows an answer, the view also reads the ticket's replies by when their recipient was fixed,
newest first, through a new index, `supportMessages.by_ticket_fixed` (`ticketId`,
`recipientFixedAt`), with `repliesFixedNewest` as its one reader. The index is on an optional field,
so it isn't sparse: every range on it starts above zero, and notes, answers and replies with nothing
recorded never come back. The read takes at most 40 replies, plus one to learn whether more remain.
50 would not fit: a full window is charged 101 messages at their worst, which leaves 3,615,229 bytes
of the item's budget, and 51 more at that worst need 3,998,757. A budget left short by the authors'
cut reads fewer. `inboundSenders` takes the replies read as an optional third argument, counting
each reply once, under the same rule. When that read was whole, every verdict is the whole ticket's.
When it was cut, the oldest instant it read is the floor: every reply fixed after the floor was
read, and some fixed at or before it may not have been. An answer whose newest reply fixed before it
was fixed after the floor reads exactly as the whole ticket would. Any other answer reads `unknown`,
including one whose newest reply sits at the floor itself, since it may tie with a reply never read.
A whole thread, an emailed ticket (its replies always go to its `fromEmail`), and a cut window with
no answer in it read nothing more. The export needs none of this: it reads a ticket's oldest
messages, and every reply fixed before an answer arrived was written before that answer was filed.

### §5.2 — Matching an answer to its ticket

In order, first hit wins:

1. **The token.** A recipient of the form `support+t-<token>@…` (dev: `support+dev-t-<token>@…`)
   whose token finds a ticket through `by_thread_token`.
2. **The message chain.** No token, but `In-Reply-To` or `References` names a `Message-ID` in the
   ledger (`by_message_id`) whose row points at a ticket, **and** the sender is that ticket's
   `fromEmail`. This catches the person who replies to their own sent message ("forgot to say…")
   before staff have answered. The sender check is required here because a `Message-ID` is not a
   secret. *Since the B06-3 review:* the lookup is exact, the id and the sender together, so rows
   from other senders carrying the same id can't crowd the real one out; the chain read is the
   `References`, the `In-Reply-To` and the email's own id; and the match needs the email's DMARC
   check not to have failed (`pass` or `unknown`), since a forged `From` is exactly what DMARC
   fails. A token joins whatever the check said. What this holds, exactly: the lookup by id and
   sender stops an honest stranger's reply and stops other senders' rows crowding the real one out;
   a forged `From` is stopped only when the sender's domain makes DMARC fail it. With `unknown`, a
   stranger who knows the person's address and their first email's `Message-ID` (anyone copied on
   it) can forge an answer that joins the person's ticket, adds words and can reopen it; it reads
   nothing, and its message records its check for staff. The token is the secret path. *Since the
   PR's review:* a sender's tokenless mail
   files in the order it arrived, since an answer filed ahead of the email it answers finds no
   ticket on it and opens a second one. An email with no token and no stray tag is not filed while
   **any** earlier email from the same sender is still pending (arrival, then creation, then id:
   one strict order), whether or not it is the one this answers: the wait is decided before the
   fetch, so it can't see the headers that would say. It is put off as a rate limit puts it off,
   with no try spent. The first time it looks again after about thirty seconds (and up to a quarter
   minute of its own jitter), since the earlier email is most often just being fetched, which takes
   about a second; that is the ordinary case, a second email sent soon after the first, and its
   whole delay. Every later look is five minutes apart, plus its jitter. The wait ends at the first
   look after the earlier email settles, whatever became of it, and never runs past six hours from
   the email's own arrival. Those six hours are the same clock as its rate-limit grace: held to its
   deadline behind an email in a long run of rate limits, it has only its three ordinary tries
   left. An earlier row still pending past its longest life — 6 h 49 min from its arrival: the
   deadline, the longest put-off just before it, and a watch for each ordinary try — has lost its
   jobs and is stuck; nothing settles it but the 30-day purge, and it holds nothing.

   **What still splits a conversation in two**, so the answer opens a ticket of its own:
   - **Webhooks delivered out of order.** If the provider delivers a quick answer's webhook before
     its parent's, the answer is accepted first, so it is the earlier row: the parent is held
     behind its own answer, the answer finds no ticket on its chain and opens one, and the parent
     opens another. A hold made before the fetch can't see the headers that would tell which email
     answers which.
   - **The parent dropped or failed** — automated, empty, set aside by a cap, or given up
     (`fetchFailed`): it never becomes a ticket for the answer to join.
   - **The parent still pending at the answer's six-hour deadline**: the answer is fetched and
     filed as if nothing were pending.
   - **The parent sent from another address**: the wait and the chain both go by sender, so an
     answer from a second address of theirs neither waits for it nor matches it.
3. **Neither.** A new ticket.

### §5.3 — When the token is missing, wrong, or carried by someone else

| What arrived | What happens |
| --- | --- |
| No token, no chain match | A new ticket. Never dropped for that reason. |
| A well-formed token that finds no ticket (erased, or made up) | A new ticket, marked for staff: "Sent to a conversation we no longer have." No error goes back to the sender. |
| A token for a **resolved** ticket | The message joins the thread and the ticket reopens, with an audit row that has no actor (`reopen_ticket`, metadata `via: 'inboundEmail'`). An auto-reply does not reopen (§6.1). |
| A valid token, a **different sender** | It joins the thread, flagged "From a different address", with that address shown. Replies keep going to the ticket's original address. The token lets someone add to a thread; it never lets them read one. |
| A valid token on a ticket already holding 50 emails (D440; the plan said 200) | From a person: a new ticket, under the new-ticket caps, with its own token and not marked as stray. Automated (a bounce, an auto-reply): dropped (`threadFull`). |
| A valid token on a ticket that has taken 20 emails today | Dropped (`threadFull`), whoever sent it: the day's cap is an abuse bound. |

---

## §6 — Spam, loops and abuse

### §6.1 — Mail that never opens a ticket

Decided by one pure classifier, `inboundClass(headers, from)`, the piece of this phase that gets
property tests. An email is **automated** when any of these holds: `auto-submitted` present and not
`no`; `x-auto-response-suppress`; an empty `return-path` (`<>`); a `multipart/report` content type; or a
sender whose local part is `mailer-daemon`, `postmaster`, `no-reply`, `noreply`, `donotreply` or
starts with `bounce`.

- Automated, **no token**: dropped (`automated`).
- **List mail** (`precedence` of `bulk`, `junk` or `list`, or a `list-id` or `list-unsubscribe` header):
  filed as anyone's, so an answer joins its ticket and the rest opens one where staff see it, at most
  `INBOUND_LIST_TICKETS_PER_DAY` (30) of the day's 150, then dropped (`bulk`). List mail a machine sent (a
  list's own header and an automatic marker, or a `no-reply` sender) joins folded, as an auto-reply does;
  the ticket it opens shows it whole, and staff are told above Send that the sender looks automated. An
  out-of-office marked as list mail is an auto-reply, so with no ticket it is dropped (`automated`). List
  mail was all dropped until 2026-12-23 (D432's amendment); a `bulk` drop on an older ledger row is that
  rule.
- Automated, **with a ticket's token**, a bounce (`multipart/report`, `mailer-daemon`, empty
  return path): joins the thread as `automated: 'bounce'`, reopens the ticket, and the thread says
  "The reply to this address bounced." That is the only way staff learn a reply never arrived.
- Automated, **with a token**, anything else (an out-of-office): joins the thread as
  `automated: 'autoReply'`, folded, and **does not reopen**.
- **From our own domains** (`skate.report` or any subdomain): dropped (`ownDomain`). Our own senders
  can never talk to our own inbox.

**Gli never answers an email by itself.** No acknowledgment, no "we got it", no out-of-office. Every
email that leaves the support address was typed by a staff member and sat through the 60-second
window. With no automatic sender there is no loop to build, and no quota spent on strangers. The
founder answered Q5 on 2026-12-14 (§12.1): no automatic email, ever, with one in-app addition, whose
shape he settled in the second round (D432), built in B06-4 (§15):

- its own notification type, in the in-app list only: **no push and no email**, so the type needs a
  push exclusion, which does not exist yet (§12.3 item 9);
- its own settings toggle, default on (D16's one-to-one rule);
- a tap opens nothing;
- sent for a **new emailed ticket only**, never for an answer in a thread;
- only when the sender's address matches an account, regardless of case (§4), **and** the sender
  check passed. It says nothing of the message's content.

One more guard: `operatorAlerts` refuses to send to the support address or any plus-tagged form of
it, so a staff member whose account email is `support@…` cannot turn alerts into tickets.

### §6.2 — Caps

| Cap | Number | Over it |
| --- | --- | --- |
| New emailed tickets per sender | 5 an hour (the app's own number) | dropped, `senderCap` |
| Emails per sender, tickets and answers together | 20 a day | dropped, `senderCap` |
| Emails on one ticket, a day | 20 | dropped, `threadFull` |
| Emails carrying one ticket's token, a day | 20, counting every ledger row that carries the token, whatever became of it: still pending, filed, dropped at filing, or set aside at accept (by this cap or any other, an unreadable sender's too) | dropped at accept, `threadFull`, never fetched; nothing reaches the ticket — no message, no reopen, no change to its count |
| Emails on one ticket, in all (D440; the plan said 200) | 50, the opening email included (`inboundCount`) | a person's email opens a new ticket, under the caps any new ticket meets; automated mail is dropped, `threadFull` |
| Emailed tickets, everyone together | 150 a day, counted from tickets opened | dropped, `globalCap`; one staff alert the first time each day; an answer by token is no new ticket and isn't held to it |
| Emails accept leaves pending, everyone together | 600 a day (four times the above), answers by token included | dropped, `globalCap`; the same alert, at most one a day between the two |
| Feedback and app tickets per account | 5 an hour together (unchanged) | the existing refusal |

All counted from the ledger and the ticket indexes, in the accept mutation, before any fetch; the
per-ticket total is counted on the ticket itself (`inboundCount`), since the ledger is purged after
30 days. *Since the B06-3 review:* the ticket caps count only emails that **opened a ticket**,
never ones still pending, so accept never sets mail aside on a guess about what pending mail will
become; the day's 150 is checked again when a ticket would open. What bounds accept's own work is
the second everyone-together row, counted from the rows it left pending. *Since the PR's review:*
that bound holds for every email, an answer by token too, and one token is held to 20 rows a day
counted at accept with its still-pending rows, since a pending row names no ticket yet and the
ticket's own day counts only filed ones: a burst carrying one good token from many senders is set
aside before anything is fetched. A token that finds no ticket opens a stray ticket under the
opening caps instead. The staff alert names no count and promises only what both bounds keep: an
answer on a ticket's own reply address keeps coming in unless far more mail than usual has arrived;
a reply sent some other way, or one to a full conversation, may be set aside with the rest; anything
set aside stays with the provider for 30 days. *Changed in B06-2 (D440):* the total was 200 and a full thread dropped everything. It is 50
because the thread view reads a ticket's newest 100 messages in one query and a whole conversation
at the cap has to fit it (§12.4), and a person's email on a full thread opens a new ticket so it is
never silently lost. A dropped email is still in Resend for 30 days, so a wrong drop is recoverable by hand. The caps bound
our tables and the staff's attention. **They do not protect the Resend quota**: an email counts
there the moment Resend receives it, before our webhook runs.

---

## §7 — The quota, plainly

Gli's Resend team is on **Pro** (since 2026-12-14), which has **no daily cap**. A monthly quota still
applies, and both sent and received email count toward it; its number is unverified here. Today's
consumers are notification email, the terms copy, the data-export email, staff alerts and support
replies; sign-in codes join them when they move off Clerk's own sender (owed from the email
redesign).

What one support contact costs on today's alert path (one alert, to one address), as a count of
emails against the monthly quota:

| Event | Emails counted |
| --- | --- |
| An emailed ticket arrives | 1 inbound + 1 alert = 2 |
| A Feedback or app ticket | 1 alert |
| A staff reply | 1 |
| The person's answer | 1 inbound (no alert proposed, §12 Q4) |

With no daily cap, a burst of mail to the published address no longer stops outbound email until
midnight UTC. It still spends the month's quota, and it counts there the moment Resend receives it,
before our code runs. The caps in §6.2 still bound our tables and the staff's attention; they do not
bound what Resend counts.

What the plan does about it:

1. **Stop alerting per ticket, and tell every staff member** (D436, which amends D38's "every new
   ticket"; §12 Q4). One email per hour at most for the Support lane, sent to every active moderator
   and admin through the existing fan-out, which is new behavior: today only one address hears.
   There is **no pending-count row**. The first non-safety ticket after a quiet hour sends at once
   ("1 new in Support") and opens an hour's window; when the window ends, the tickets created inside
   it are counted from `by_created_at`, and if there are any, one email carries the count ("3 new in
   Support") and opens the next window. The email carries counts and a link, and — since D441
   (2026-12-14), amending D436's "never a ticket's text" — up to three tickets, the window's first
   by filing time and the rest as "And N more.", each with its topic, "from a signed-in member" or
   "by email" (lines that never carry a name or an address), and a quoted excerpt of at most 200
   characters: the person's own words with web links, email addresses and numbers replaced, which may hold a
   name they wrote. **Safety tickets are mailed at once**, to every active moderator and admin as
   well, under the "From {display name}" line it has always led with (corrected 2026-12-16: written
   "From @username" before; the founder kept the display name, D441), with the same one-ticket excerpt.
   Fake "Test-" people are never mailed (D287); a person's emailed answers do not alert. The alert
   count is bounded by hours and staff, not by tickets, and the excerpts add no read and no email:
   they are cut from rows the email's mutation already holds.
2. **No automatic replies** (§6.1).
3. **A reading on the console.** The Cost Ledger already meters accepted sends (`meterResend`); the
   ledger table adds the day's inbound count beside it, so what the support address costs is one
   number. (As built, by #261, B08-3a, not by this phase: `lib/apiMeter`'s `meterReceivedEmail`,
   called from support's accept for every email the ledger records, dropped ones too, and from the
   group archive's, counts each received email once on the Resend row, since the provider bills
   received mail against the same quota as sent. Sent and received are one Resend figure, with no
   separate inbound line; the governor kept it so on 2026-12-16.)
4. **A 429 on a staff reply is already honest**: it lands as `failed` / `sendFailed` and the staff
   member sees it and can send again. No change needed.
5. **Resend went to Pro on 2026-12-14** (§12 Q3), so the risk the free plan's daily cap carried is
   gone.

---

## §8 — The Feedback button

**What it is.** A new `feedback` literal in `SUPPORT_CATEGORIES`, filed through the existing
`support.create`. Not a new table and not a new mutation: it wants the same identity gate, the same
five-an-hour cap, the same Inbox item, the same replies. Adding a literal is a widen. It ripples to
core's `INBOX_FACETS.support` (a *Feedback* tab in the lane), the Ticket handler's words, and the
analytics rollups (which count by category and pick it up unasked). The Settings form's four topic
chips stay four: Feedback is its own door, not a fifth topic.

**Signed-in only.** `support.create` refuses an anonymous caller on purpose (an open mutation is
unbounded rows and unbounded staff email), and this keeps that. A signed-out visitor gets the email
door instead: About shows "Questions or ideas? Email support@skate.report" as a `mailto:` link to
everyone, which lands in the same lane through §3.

**Where it sits** (ruled 2026-12-14, §12.1): a *Send feedback* row in the avatar menu, at every
width, and nowhere else. It opens a small dialog. Signed-in only. It is absent on the admin console.

**The dialog.** One text area, one button. Proposed words:

- Title: "Tell us what you think"
- Under it: "Something broken, confusing, or missing? We read all of it."
- Placeholder: "What’s on your mind?"
- Button: "Send"
- After: "Got it — thanks. If we have a question we’ll email you."
- Over the cap (a toast, D268): "You’ve sent a few already — give us a bit to catch up."
- Failed (a toast): "That didn’t send. Try again in a minute."

None of it says anything about ice, and the dialog carries a second line only on a lake page:
"Seen something dangerous on the ice? Report a hazard so other skaters see it too." Feedback goes
to staff, not to skaters, and a person must not believe that telling us warned anyone. *Built
(B06-1):* the line says "Report a hazard", the app's own button; a send that goes through closes the
dialog and says thanks in a toast; a dialog closed by hand keeps its draft; the counter appears at
200 left; on the phone the dialog opens once the menu sheet has closed. *Settled in the final
review:* the counter counts the raw text, as the field's `maxLength` does, so the two never
disagree (the trimmed words the server checks then always fit); while a send is out the words are
read-only, and when it goes through the words that went are cleared whether or not the dialog is
still open, and only the opening that sent is closed, so a dialog closed mid-send never reopens on
sent words with Send live; focus returns to the avatar after the dialog in both skins. *Settled
in review:* the draft and the one dialog live in the skater shell's `FeedbackHost`, above both
skins, because the shell mounts one menu or the other by the phone breakpoint, so a draft held in a
menu was lost when a window was resized or a tablet turned mid-sentence; focus returns to the
opener in the layout on screen. (Sign out's draft-guard dialog lives in each menu the same way and
predates this phase.)

**What it attaches.** `context` gains two optional fields: `route` (the pathname only, no query
string and no hash, at most 200 characters) and `viewport` (`1280x720`). With the existing
`appVersion`, `platform: 'web'` and a recent `sentryEventId`. No location, no screenshot, no map
state. The text area is `ph-no-capture`; the PostHog event is `feedback_sent` with a length bucket
and nothing else (the no-PII rule).

**Caps.** 2,000 characters for feedback (the form says how many are left near the end); five an hour
shared with tickets. *Built (B06-1):* every other ticket past 5,000 characters is refused with a code
too (`support_too_long`, "That’s a bit long — could you trim it to 5,000 characters?"), and the
Settings form's field stops at 5,000.

**What the final review found in staff mail** (B06-1). A `staffEmails` row recorded kind, counts and
a reference, none of which tells a fan-out to one staff member from a send to the operator address,
or a past ticket email (every topic went to the operator address) from today's safety ticket one.
Senders now record `sentTo` (`operator`, `staff` or `admins`, core's `STAFF_EMAIL_SENT_TO`), an
optional field with no backfill; *To staff* reads the audience from it, and a row without it by its
kind's sender at the time, so an old ticket email reads "Support ticket" to the founder's address.
A safety ticket's excerpt goes to staff as a plain block, escaped and never formatted: a skater's
`**x**` is not ours to embolden. A ticket's path refuses every Unicode control and format character
(a bidi override would read the console's path line reversed).

---

## §9 — Permissions, audit, environment

### §9.1 — Who may read an emailed ticket

Whoever holds `inbox.support.read`; whoever holds `inbox.support` may note, reply, resolve and
reopen. Ruled (a) on 2026-12-14 (§12.1 Q1): both drop from `admin` to `moderator`, which is what
"every staff member" means and what the Settings form already promises skaters ("A Gli moderator
will read every message"). An emailed ticket shows a raw email address, which an app ticket never
does; that is the new exposure the founder approved. The proposed **erase** verb (§10.3) stays
admin-only. `capabilityGates.test.ts`, `inboxReads.test.ts` and `inboxWriters.test.ts` hold the
lines, though the floor itself is pinned elsewhere too (§12.3, item 4). The read opens more than
the lane, and the founder ruled on 2026-12-14 (§12.1, second round) that moderators get all of it:
People's *Appeals open* lane, the appeal text on a person's record, the Overview's support count
and Metrics' *Keeping up* support half (D429, which amends D37).

### §9.2 — The audit trail

- Staff verbs on an emailed ticket are audited exactly as today (default reasons, message ids, never
  text or an address).
- An inbound email writes **no** `moderationActions` row: nobody on staff did anything. Its record
  is the ledger row and the message itself.
- The automatic reopen writes `reopen_ticket` with no actor and `via: 'inboundEmail'`. `writeAudit`
  already accepts a row without an actor.
- The erase verb writes `erase_ticket` with the staff member, the ticket id and the default reason;
  never the address, so the trail survives the erasure without holding what was erased.
- `auditWriters.test.ts` gets the new verb and the actor-less writer.

### §9.3 — Environment and what the founder sets up

New variables, each registered in `05-accounts-and-credentials.md` § 2 in the PR that first reads it
(`credentialsRegister.test.ts`); `RESEND_INBOUND_API_KEY` is registered early, in B06-1, because it
was set on dev before any code reads it:

| Variable | Secret | What it is |
| --- | --- | --- |
| `RESEND_WEBHOOK_SECRET` | yes | The signing secret of the inbound webhook endpoint. Unset, the route answers 500 and Resend retries. |
| `SUPPORT_INBOUND_EMAIL` | no | The one address support receives at. Unset: no email is routed to support, and replies keep today's footer and reply-to. |
| `RESEND_INBOUND_API_KEY` | yes | A second Resend key, **All Access** (Resend offers only All Access or Sending Access), for fetching received email. Read only by the inbound ingest; set on Convex only. On dev since 2026-12-14. |

The inbound key's rules: only one module reads it, `packages/convex/convex/lib/resendInbound.ts`
(lands in B06-3), and a guard test in `packages/guards` (lands in B06-1) fails if any other file
does; it lives on Convex only, never in a local env file, on Vercel or in EAS; the sending key,
`RESEND_API_KEY`, is never widened; production gets its own key at the cutover. An All Access key
can also send and manage the account, and because dev and production share one Resend account it
can fetch any received email on the account, whichever deployment it was meant for. That is why its
reader is fenced.

The founder's checklist, in order:

1. *Done 2026-12-14.* **Resend → Domains → `skate.report` → turn on Receiving**, copy the MX
   record it shows. Receiving is on for the root and for `post.skate.report`.
2. *Done 2026-12-14.* **Vercel DNS:** add that MX on the root name, at the lowest priority number.
   Confirm no other MX is on the root first (§12 Q2). Point DMARC aggregate reports (`rua`)
   somewhere that is **not** an address on this domain, or drop `rua`: every report mailed to
   `dmarc@skate.report` would arrive at the webhook and count against the quota. The root and
   `post.` each carry a receiving MX (`10 receive.forge.rmta.net`), and both `_dmarc` records are
   `p=none` with no `rua`.
3. **Resend → Webhooks → add endpoint** `https://<deployment>.convex.site/resend-inbound`,
   subscribed to `email.received` only. Copy its signing secret into `RESEND_WEBHOOK_SECRET` on that
   deployment. *Still owed, per deployment.*
4. Set `SUPPORT_INBOUND_EMAIL` to `support@skate.report` and `SUPPORT_FROM_EMAIL` to
   `Gli Support <support@skate.report>`. *`SUPPORT_FROM_EMAIL` done on dev 2026-12-14;
   `SUPPORT_INBOUND_EMAIL` still owed.*
5. *Done 2026-12-14.* Check the API key's permission (§12 Q9). The sending key has Sending Access;
   a second key with All Access, `RESEND_INBOUND_API_KEY`, is on dev for the ingest (above).
6. **Dev:** a second webhook endpoint for the dev deployment, and `SUPPORT_INBOUND_EMAIL` on dev set
   to an address at the account's `<id>.resend.app` name. Each deployment ignores mail that is not
   for its own address (§3.2), so dev never files a real person's email and stores nothing about it.
   *Ruled 2026-12-14 (§12.1, second round): dev receives at `support+dev@skate.report`, not a
   `.resend.app` address, and its reply tokens ride the same tag (§3.2). Dev never takes the bare
   address.*
7. Send one email from a personal account, answer it from the console, reply to the answer, and see
   all three in one ticket. That is also the first real support reply ever sent. *Still owed.*

`05` § 3d ("there is deliberately no MX record") is rewritten in B06-1: there is one now, and why.

---

## §10 — Privacy, retention and deletion

### §10.1 — What is new

An email from someone with no account brings personal data we have never held about non-members: an
address, a display name, a subject, their words, and whatever their mail program quotes. Staff with
the support read can see it. Resend holds its own copy for 30 days.

**A copy outside Gli (D441, 2026-12-14).** The Support lane's staff email and a safety ticket's
email quote up to 200 characters of a ticket's words, web links, email addresses and phone numbers replaced,
into every staff member's mailbox (or the operator address). The lines we add carry no name and no
address, but the excerpt is the person's own words and may hold a name they wrote; a safety email
has always also led with its filer's username. That copy is outside Gli: the July erase, account deletion and
an erase on request cannot reach it. The privacy notice (§10.4) and `docs/account-deletion.md`
(§10.3) say so since B06-7b. (As built, the safety email's line is "From" and the filer's display
name, not their username; the notice says "your name". The founder kept the display name on
2026-12-16, his answer to question F, and D441 is corrected to say so.)

### §10.2 — Retention (ruled 2026-12-14, §12.1)

**One rule for every ticket, whatever door it came through: support is cleared at the season
switchover.** On 1 July, every resolved ticket whose last activity was before 1 June is erased,
with all its messages and any kept images. A ticket with activity on or after 1 June is held
through the next season and goes the following July. **An open ticket is never erased by the
clock.** So a conversation lives between one and thirteen months after it goes quiet. The erase
runs with the July rollover's other work, in bounded batches with the message-first order
`eraseTicketsOf` already uses; any index range on the optional resolved time carries both bounds.
(As built: a daily Retention sweep that reads `resolvedAt` and does anything only from 1 July;
§12.3, the governor's call 8.) Today tickets are kept until the account is deleted, so this is also
a tightening for account holders (D434, which amends D62).

**Appeals are held** (ruled 2026-12-14, §12.1 second round). A suspended or banned person's appeal
tickets, by the one definition of an appeal in §4 (D438), are kept out of the July erase for as long
as the suspension or ban stands. Once it lifts, or the account is deleted, they follow the ordinary
rule at the next July. The founder chose this over a staff-written appeal decision on the person's
History.

Nothing is due until 1 July 2027, so the erase itself can land after the launch cut. The promise in
the notice cannot.

### §10.3 — Erasure

- **Account deletion.** Besides tickets found by Clerk subject, the erase stage removes emailed
  tickets whose `fromEmail` is the account's address, through `by_from_email_created`. The address
  must be read before the deletion request scrubs the mirror; the build works out where (the stage
  runs while the Clerk user still exists, so a Clerk lookup is available; the interrogation found a
  simpler source, §12.3 item 8). Erasing on an unverified
  match is acceptable in this direction: the worst case is that a forged email is deleted. (As built
  in B06-4: the addresses are the account's consent records', the newest 25 of each kind; the
  mirrored address's key, kept by the deletion request as it scrubs the mirror
  (`profiles.deletionEmailKey`, read by this erase alone); and the mirror itself if it is still set,
  each keyed by `profileEmailKeyOf`. An address that keys to
  nothing erases no emailed ticket, and the account's tickets by Clerk subject still go. Each
  emailed ticket goes with its messages, its ledger rows and its Inbox item. The in-app notices go
  with the erase stage's drain of the account's `notifications`.)
- **On request, with no account** (D453, built in B06-7b, rebuilt to the founder's answer of
  2026-12-16). An admin-only *Erase this conversation* verb on the Ticket handler: by default, the
  conversation pressed alone; ticked for, and only on an emailed conversation whose sender check
  passed, every conversation emailed from that address that existed at the press and the address's
  ledger rows that never became a ticket (asked for anywhere else, refused, nothing erased). Each
  goes whole through the one shared erase of a ticket (`lib/supportThread.eraseTicket`, which
  `packages/guards`' `ticketDeleters` holds every ticket deleter to): its messages, their kept
  images, its ledger rows and its Inbox item. An open conversation or an appeal the July clear keeps
  can be erased only with the admin's confirmation, which the press checks again against what it
  takes; the audit row records who and what, without content. It can't be undone. The by-hand erase in the Convex dashboard, owed until the verb
  existed, is retired. What the build found is in §12.4, "What the housekeeping PR's second part
  found".
- **The ledger by address, at account deletion** (built in the housekeeping PR). Once the account's
  tickets are gone, the erase stage deletes the ledger's other rows from each of the account's
  addresses, ticket or none (`by_from_received`, `eq` on the address): mail set aside at the door,
  mail still waiting on its fetch, and an answer that joined someone else's ticket. Proven on a
  throwaway local backend: 5,000 rows from one address at every field's cap went in 25 stage pages of
  200; with no page limit a pass took at most 383 (the read budget), where the backend itself refused
  one transaction only past 4,096 reads.
- **Data export** (D439). An account's export does **not** include email matched by address (§4). A
  person who wants a copy of what they emailed asks, and staff send it to that address. An answer
  the person emailed back into their own **app** ticket does join their export (§12.3 item 6).
  (As built in B06-4: only an answer from the address the ticket's reply went to, and never an
  automated one. When the export's read is cut, its words now say the replies and "what you emailed
  back" may be missing.)
- `docs/account-deletion.md` gains the emailed-ticket paragraph under *Support tickets*, and (D441) a
  sentence that a staff alert may have quoted up to 200 characters of a ticket into staff mailboxes,
  which the deletion does not reach. (Both landed: the first in B06-4 and B06-7a, the second with the
  admin erase, the kept images and the support rows of *Retention at a glance* in B06-7b.)

### §10.4 — The privacy notice: exact wording

`PRIVACY.md` as revised by #246 (dated 2026-12-14) is merged; there are no uncommitted edits to land
after.

**Add to "What we collect":**

> - **Messages you send us** — when you write to us from the app (Contact support, or the Feedback
>   button) or email **support@skate.report**, we keep what you wrote so we can answer it. For an
>   email that means your message, your email address, the name your mail program shows, and the
>   subject line. From the app we also note the app version, the kind of device or browser, the page
>   you were on, and a recent error id if there was one. You don't need an account to email us. We
>   don't keep email attachments. Gli's moderators and admins can read these messages; nobody else
>   can.

*Editor's note (2026-12-14):* "We don't keep email attachments" is true from the PR that lands the
notice (B06-2 as first sliced, now B06-5) until images are kept. The images PR (B06-3 as first
sliced, now B06-6) amends it, and re-pins the notice's hash (§3.5, §15).

*Editor's note (2026-12-14, B06-6's review):* the notice, and its hash, change once, in the phase's
last PR (the housekeeping slice), and that wording is final before production receives any mail.
(Landed in B06-7b; see "As landed" below.)
Draft sentence, replacing "We don't keep email attachments." (amended 2026-12-14):

> Images you attach to an email (photos and screenshots) are kept with your message, with the hidden
> details your device adds (like location) removed first; other attachments aren't kept. Your data
> export lists those images by name and size but doesn't include the files.

True as built since 2026-12-14: the export lists each kept image on an answer by name, type and size
in bytes, and never a file, a storage id or an image's row id.

**Add to "Retention, deletion, and export":**

> - **Messages to support** are cleared out **each July**: a closed conversation that has been quiet
>   since before June is erased then, our replies included, and a later one is kept one more
>   season. A conversation about a suspension or ban is kept for as long as that suspension or ban
>   is in place. When your account's deletion completes, your support messages are erased with it,
>   including email sent from the address on your account. If you emailed us without an account,
>   write to **support@skate.report** and ask, and we'll erase your messages; we may reply to that
>   address first to check it's yours. Your data export includes what you sent from the app, our
>   replies, and anything you emailed back in answer to them. It doesn't include email you sent us
>   directly, because the sender line on an email isn't proof of who sent it — ask and we'll send a
>   copy to the address it came from.

*Editor's note (2026-12-14, D441):* the final notice also owes a sentence, in this list or under
"Sharing with third parties", that staff are emailed a short excerpt of a new message (at most 200
characters, web links, email addresses and phone numbers removed) and that the copy in their mailboxes isn't reached by the
July clear-out or by deleting an account. The founder words it with the rest; it lands with the PR
that carries the notice's final words.

*Editor's note (2026-12-14, second round):* the suspension-or-ban sentence is draft wording for the
hold in §10.2, which the notice promises from B06-2 (now B06-5) though the erase lands later; the
export sentences are the founder's agreed wording (D439). He reviews the notice's words before
production.

**Change in "Sharing with third parties":** "support replies" becomes "support email, both what you
send to support@skate.report and our replies", and add: "Resend keeps its own copy of email sent to
that address for up to 30 days."

**Bump** "Last updated", then paste the new version and hash into
`packages/core/src/legal/privacyNotice.ts` (`termsDocument.test.ts` prints both and holds the file
to them). A change to the notice alone asks nobody to re-accept (the notice's own rule).

**As landed (2026-12-16, B06-7b), dated 2026-12-16.** Every draft above landed, reworded where the
code made a draft untrue, on the governor's recommended answers to the PR's question D; the founder
changed one phrase on 2026-12-16 ("which way up it goes" became "its orientation") and reviews the
words before production. `PRIVACY.md` is the text; what changed from the drafts:
- *What an email stores:* besides the message, the address, the shown name and the subject, "the
  technical details our mail system needs, like message ids and whether the sender check passed".
- *What the app sends, by where it comes from:* every app message notes the platform (website, iPhone
  or Android) and the app version; only the Feedback button on the website adds the page, the window
  size and a recent error id (`supportContext`, `useFeedback`, the Settings form and the phone's
  support screen).
- *Images:* "kept with your message, with the hidden details your device adds, like where it was
  taken, removed first. We keep the file's name, size, type and dimensions, the time the photo says it
  was taken, and its orientation." Other attachments aren't kept, but their names, types and
  sizes are noted, and the notice says so. The export sentence is bounded to an email the export
  includes, since emailed conversations aren't in it.
- *Who reads them:* moderators and admins, with the services that carry them named under Sharing
  rather than denied.
- *Appeals:* "If you've appealed a suspension or ban, from the app as an account question or by email
  we can confirm came from the address on your account, that conversation is kept while the
  suspension or ban is in place." That is `isAppeal`'s reach: an appeal filed under another topic,
  from another address, or with a failed sender check is cleared with the rest.
- *The July rule, plainly:* closed before June, erased at the start of July; closed later, kept until
  the July after; open, kept while it's open; "(we count those dates in UTC)", and no times.
- *Your address:* "including conversations you started or answered by email from the address on your
  account". An answer emailed into someone else's conversation stays with that conversation (only its
  ledger row goes), and the notice doesn't imply otherwise.
- *On request, with no account:* "we'll erase the conversation, and, when we can confirm the email
  came from that address, every conversation from it" (D453).
- *Added:* the ledger's note of each email (the address and when, never what it says) for 30 days;
  "for feedback, the size of your window" among the app's notes, which the Feedback button sends.
- *The excerpt (D441):* its own item, *Copies in our team's mailboxes*, after *Messages to support*,
  saying "may get", since a lane email quotes at most three tickets and an emailed answer alerts no
  one; "web links, email addresses and phone numbers taken out", since a street address passes
  through; and that a safety message from the app also gives the filer's name.
- *Two practice sentences* ("We may reply to that address first to check it's yours"; "ask and we'll
  send a copy") were the founder's promises to keep or cut; he kept both on 2026-12-16.
- *Sharing:* "support email, both what you send to support@skate.report and our replies", and
  Resend's 30-day copy.

---

## §11 — The decisions

Minted in B06-1, 2026-12-14, as D428–D439 in `01-decisions.md`, D440 in B06-2, D441 the same
day with the live fixes, D449–D450 with B06-6's images, and D453–D455 with B06-7b (2026-12-16),
where D434 and D441 are also amended. Each entry says which PR builds it, by the slicing it was written under;
§15 is the slicing as built.

1. **D428 — Support has three doors and one lane.** The app form, the Feedback button and email
   all file `supportTickets`; a ticket has an `origin`, and channel and topic are separate fields.
2. **D429 — Moderators read and answer support, with everything that rides on the read** (amends
   D37's admin-only line for the Support lane; the erase verb stays admin-only).
3. **D430 — An email's sender is a hint, never an identity.** A match to an account, regardless of
   case, shows one line to staff and unlocks nothing but the Appeals listing (D438); the only thing
   email proves is the token round trip, and account deletion and address changes are never done
   from an email. *Amended by D480 (2026-12-21, after the launch):* with a passed sender check and
   the address on one account, the ticket's side also shows that account's User block, labeled as
   matched by address, with no lever; the ticket still belongs to no account.
4. **D431 — Every reply can be answered by email** (amends D284: its footer and its outbound-only
   line; a per-ticket plus-tagged reply-to with exact routing per deployment; an emailed ticket
   stores its sender's address, which no ticket does today: the "never stored" rule is in
   `06-data-model.md` and the code, not in D284's text).
5. **D432 — Gli never answers an email by itself,** and an auto-reply or a bounce never opens a
   ticket; the one automatic thing is the in-app notice (§6.1).
6. **D433 — Emailed text is text.** No HTML stored or rendered and no links. Images are kept once
   their metadata is removed on the server; nothing else attached is kept.
7. **D434 — Support is cleared at the July switchover** (amends D62): resolved tickets quiet since
   before 1 June are erased, whatever their door, appeals held while their ban or suspension stands,
   and any ticket on request before that.
8. **D435 — Feedback is a category on the existing path, signed-in only;** signed-out visitors get
   the email address.
9. **D436 — The Support lane's staff email is hourly at most, and goes to every staff member,**
   safety tickets at once (amends D38's "every new ticket").
10. **D437 — The inbound Resend key is fenced:** All Access because Resend offers nothing narrower,
    one reader, Convex only, guarded by a test; the sending key never widened (§9.3).
11. **D438 — An emailed appeal appears in the Appeals lane,** under one definition of an appeal that
    the lane and the July hold share (§4).
12. **D439 — What the data export holds of support:** app tickets, the replies that reached the
    person, and answers they emailed back into their own app tickets; never email matched by
    address (§10.3).
13. **D440 — A support ticket's row stays app-sized, and a thread holds at most 50 emails.** An
    emailed ticket's `body` is an opening excerpt at the app's cap and the full email is its opening
    message; a person's email on a full thread opens a new ticket; every stored message id is at
    most 255 characters (§2.1, §6.2, §12.4).
14. **D441 — A staff alert quotes a short, cleaned excerpt of each ticket it names** (amends D436's
    "never a ticket's text"): up to three per lane email and one per safety email, each with its
    topic and "from a signed-in member" or "by email", lines that never carry a name or an address
    (a safety email keeps its "From {display name}" line, corrected 2026-12-16); the excerpt is `staffExcerpt`'s, the person's
    own words at most 200 characters long with web links, email addresses and numbers replaced, so it may
    hold a name they wrote; its cost is a copy in staff mailboxes that no erase reaches, which
    the notice and the deletion doc must say (§7, §10).
15. **D449 — An emailed image is kept only as a copy core's cleaner rebuilt and a second, strict
    parse passed** (B06-6a): `cleanImage` writes the file anew around its compressed picture and a
    verifier parses the output against a grammar of what a cleaned file may hold; it refuses with
    one of six answers and a code from a closed list, and ships to be refined with experience.
16. **D450 — An emailed image is kept as a cleaned copy, within caps, and goes with its message**
    (B06-6b, amends D433): the capture time and orientation kept beside it, the position not kept
    for support, the caps and the 5 GiB ceiling, staff's delete, the export, erasure and the daily
    alerts, the early alerts at three-quarters, and the forged-sender trade-off, which the founder
    accepted on 2026-12-15.
17. **D453 — An admin erases a support conversation for good, and, asked to, a confirmed sender's
    whole address** (B06-7b, the founder's rule of 2026-12-16): admins only; one press takes the
    conversation pressed; ticked for, and only on a passed sender check, every conversation from the
    address that existed at the press and its ticketless ledger rows, refused anywhere else; an open
    conversation or a kept appeal only with the admin's confirmation, which the press checks again;
    the audit row says who and what; no undo; marked first, erased in passes, a stopped press
    finished by the daily support clear; its limits.
18. **D454 — A bounced reply says so on its row, and never counts as waiting** (B06-7b): "Our reply
    bounced · 2 h ago" in place of "Replied"; it can't tell which reply bounced, and a ticket bounced
    before the stamp has none.
19. **D455 — One rule for an appeal, on every screen that shows one** (B06-7b): the Appeals lane, the
    Overview, a person's record and the July hold read D438's definition, the lane and the record
    through one seam; emailed appeals are listed and marked "By email".

---

## §12 — Questions for the founder

### §12.1 — His answers, 2026-12-14

- **Q1: (a).** Moderators read and answer the Support lane; the erase verb stays admin-only.
- **Q2: (a).** Resend receives for the whole domain; only `support@` is acted on.
- **Q3: (a).** Resend goes to Pro the day the MX record goes in.
  *Done 2026-12-14.*
- **Q4: (b).** At most one staff email an hour for the lane, safety tickets still immediate. Push
  replaces the email when staff push exists. The question as asked said every staff member is
  emailed per ticket today; that was wrong (§1.2 item 6). The hourly email going to every staff
  member is this phase's change, in keeping with his brief that all staff handle support.
- **Q5: (a), with one addition.** No automatic email, ever. When the sender's address matches an
  account **and** the email passed DMARC, that account gets an in-app notification that the
  message arrived. It says nothing of the message's content, and a failed or missing DMARC result
  sends nothing.
- **Q6: cleared at the July switchover** (§10.2), his own proposal, replacing the 12-month clock.
- **Q7: (b).** Images are kept, after server-side metadata removal (§3.5).
- **Q8: (b), signed-in only.** The avatar menu at every width; no top-bar button.
- **Q9: the existing sending key first; if refused, a second key.** The build tries the sending
  key against the receiving API. If Resend refuses it, a new key, `RESEND_INBOUND_API_KEY`, is
  made for the ingest alone, at the narrowest permission Resend offers, and the sending key stays
  sending-only. The one key is never widened to full access.
  *2026-12-14:* he made the second key without trying the sending key first, since Resend offers
  only two levels (All Access and Sending Access); `RESEND_INBOUND_API_KEY` is All Access (§9.3).
- **Q10: production.** The public launch is the prod cutover (Phase B07); dev uses the account's
  `.resend.app` address.
  *2026-12-14, second round:* the dev half is replaced; dev receives at `support+dev@skate.report`
  (answer (c) below).
- **Q11: later.** He reviews the words once it works; the drafts ship to dev as written.
- **The sender address** for replies is expected to be `support@skate.report`, being set up in
  another thread (backlog row In1). *Done 2026-12-14:* `SUPPORT_FROM_EMAIL` is set on dev; support
  sends as `Gli Support <support@skate.report>`, as set up 2026-12-14. One real reply end to end is
  still owed.

**His second answers, 2026-12-14** (to the five questions §12.3 asked):

- **(a) Ban appeals and the July erase: held.** A banned or suspended person's appeal tickets are
  kept out of the July erase for as long as the ban or suspension stands; once it lifts, or the
  account is deleted, they follow the ordinary rule at the next July. He chose this over a
  staff-written appeal decision on the person's History (§10.2, D434).
- **(a), second half: emailed appeals are listed in the Appeals lane** when the sender's address
  matches a banned or suspended account and the sender check passed, marked as arriving by email.
  Read at view time; nothing about the match is stored on the ticket, and §4 still holds: no
  `userId`, not in the export, replies go to the ticket's address (D438).
- **(b) The in-app notice from Q5 is built in B06-2** (now B06-4, §15), in the governor's shape:
  its own type, the in-app list only (no push, no email), a settings toggle defaulting on, a tap
  opens nothing, a new emailed ticket only, and only on a matched address with a passed sender check
  (§6.1, D432). And **addresses are matched regardless of case** (§4).
- **(c) Dev receives at `support+dev@skate.report`,** not the `.resend.app` address. Its reply
  tokens ride the same tag (`support+dev-t-<token>@…`); production acts only on the bare address
  and `support+t-<token>@…`. Routing stays exact (§3.2, D431).
- **(d) Moderators get everything that rides on the Support read:** the lane, People's *Appeals
  open* lane, the appeal text on a person's record, the Overview's support count and Metrics'
  *Keeping up* support half (§9.1, D429).
- **(e) No answer,** so the governor's default stands: mail arriving at the published address before
  production exists stays in Resend (30 days), and the founder checks Resend's Receiving tab until
  the cutover. Dev never takes the bare address.
- **The export sentence:** agreed. An answer emailed back into a person's own app ticket joins their
  export; email sent to us directly does not (§10.4, D439).

### §12.2 — The questions as asked

*Q3 and Q9 were overtaken by events on 2026-12-14 (Resend went to Pro, and the second key was made),
and Q4's premise that every staff member is emailed today was wrong (noted in §12.1).*

**Q1 — May moderators read and answer the Support lane?** Today only admins can (D37: tickets carry
personal data). You asked for every staff member. Options: (a) lower both capabilities to moderator;
(b) keep admins only; (c) moderators read and note, admins reply. An emailed ticket shows the
sender's raw address, which no moderator sees today. **Recommendation: (a)**, with the erase verb
admin-only.

**Q2 — Is anything else meant to receive mail at `skate.report`?** Resend takes every address on the
name once its MX is there, and wants to be the lowest-priority MX. Options: (a) root MX to Resend,
nothing else receives there; `support@` is the only address we act on and the rest is ignored;
(b) keep or add a forwarder (ImprovMX was floated on 2026-12-10) on the root and forward `support@`
to an address on a Resend receiving subdomain, which adds a hop, weakens the sender check, and uses
a domain slot. **Recommendation: (a)**, and DMARC reports pointed off-domain or turned off.

**Q3 — When does Resend go to Pro?** Received email counts toward the free 100 a day, and it counts
before our code runs, so a burst of mail to the published address can stop every outbound email
until midnight UTC (§7). Options: (a) Pro from the day the MX record goes in; (b) Pro on announcement
day as planned, accepting that risk in between; (c) stay free and accept it. **Recommendation: (a)**
— it is the only thing that removes the risk, and the address is already public in the Terms.

**Q4 — How should staff hear about a new support item?** Today every ticket emails every staff
member at once. Options: (a) keep that; (b) one email an hour at most for the lane, safety tickets
still immediate, a person's emailed answers not alerting at all; (c) no email, staff watch the
Inbox. **Recommendation: (b)**. It is the difference between 4 and roughly 1 quota emails per
ticket, and it keeps the staff's own mailboxes quiet.

**Q5 — Should someone who emails get an automatic "we got it"?** Options: (a) never; the first thing
they hear is a person; (b) one acknowledgment per new ticket, never to an automated or no-reply
sender, never twice to one address in a day. **Recommendation: (a)** for launch: no loop is
possible, no quota goes to spam senders, and it can be added later behind the same classifier.

**Q6 — How long do support conversations live?** Today forever, until the account is deleted.
Options: 90 days after closing; 12 months after closing; 24 months; keep until asked. And: the same
clock for account holders' tickets, or only for email from non-members? **Recommendation: 12 months
after closing, for every ticket.** One rule, and long enough to read next winter's report of a
problem against this winter's.

**Q7 — Attachments on email.** Options: (a) keep none, list what was dropped so staff can ask;
(b) keep images only (JPEG, PNG, WebP, HEIC up to 10 MB, five per email) in file storage, with
server-side metadata removal built first. **Recommendation: (a) for launch, (b) as a follow-up** if
staff find themselves asking for screenshots.

**Q8 — Where does the Feedback button sit, and is it signed-in only?** Options for place: (a) a
quiet button in the top bar on wide screens plus a row in the avatar menu on phones; (b) the avatar
menu only; (c) a floating button on every page. Options for who: signed-in only (signed-out visitors
see the email address on About), or open to everyone behind a new anonymous cap. **Recommendation:
(a), signed-in only.** It needs a small board from you (the button, the dialog, the sent state)
before the web PR, or your word to build from the kit and adjust after.

**Q9 — The Resend API key.** Reading a received email's body is a different API from sending. If the
current key is "sending access" it may be refused (unverified). Options: (a) make the one key full
access; (b) add a second key, `RESEND_INBOUND_API_KEY`, that the ingest alone uses.
**Recommendation: (b)** if Resend offers a read-scoped key, else (a). Please check what the key's
permission is in the dashboard.

**Q10 — Which deployment does launch run on?** The webhook URL and all three variables are per
deployment, and the roadmap still says prod has never been initialized. If the public launch is the
prod cutover, steps 3–5 of §9.3 are done there and dev gets the `.resend.app` address; if launch
stays on dev for now, say so and dev takes `support@skate.report`.

**Q11 — The words.** The reply footer (§5.1), the Feedback dialog (§8), the staff-facing lines (§4,
§5.3) and the privacy paragraphs (§10.4) are drafts in your voice as best I can guess it. Happy to
workshop any of them.

### §12.3 — What the interrogation found, 2026-12-14

Read against the code before the build started. Where a line here and an older line above disagree,
this one is right.

**Found in the code, and binding on the build:**

1. `support.create`'s `context` validator is defined twice, in the mutation's args
   (`convex/support.ts`) and in `convex/schema.ts`. `route` and `viewport` widen both, and the server
   deploys before the web sends them: a strict object refuses unknown fields.
2. Three hand-kept copies of the category list besides `SUPPORT_CATEGORIES`: `SUPPORT_KEYS` in
   `convex/metrics.ts` (it filters, so `feedback` would vanish from Keeping up without a touch), the
   web's `components/admin/metrics/metricsModel.ts`, and core's `INBOX_FACETS.support`
   (`core/src/inbox.ts`); plus `TICKET_CHIP` in the web's
   `components/admin/inbox/words/inboxWords.ts`. §8's "picks it up unasked" is true of the rollups only.
3. The 2,000-character feedback cap needs a constant in core's `textCaps.ts` and a per-category
   check on the server; today the body cap is a local 5,000 in `convex/support.ts`.
4. The capability floor is pinned in `core/src/capabilities.test.ts`, the convex suites
   (`inboxReads`, `inboxSupportCut`, `console`, `undoOfferVsRun`) and four web tests, not in the
   guards §9.1 names. Lowering `inbox.support.read` also opens People's *Appeals open* lane, each
   person's appeal bodies, the Overview's support count and Metrics' Keeping up support half (asked
   of the founder, below).
5. An `inbound` message is not found "by the type change" (§2.2) on the web: the thread draws
   anything that is not a note as a staff reply, a missing author as "A former staffer", and a
   ticket with no filer as "Someone signed in, before their profile was made". Each is briefed
   explicitly. The reply dock's foot hard-codes that answers aren't read, so the item view needs a
   field saying whether inbound is on.
6. The data export keeps only `kind === 'reply'`. An emailed answer on an **app** ticket is the
   person's own words, and joins their export.
7. `profiles.email` is not normalized, has no index, and is often absent. Matching (§4) uses a new
   `by_email` index with the two-form lookup `consent.recordsByEmail` already uses (trimmed, and
   lowercased); a miss stays the safe direction for the hint. *Superseded the same day by the
   founder's "regardless of case" (§12.1, second round): `profiles` gains an indexed, lowercased
   copy of the mirrored address instead (§4).*
8. Account deletion scrubs the mirrored address on day 0 and erases tickets about 30 days later in a
   mutation, so the erase by address (§10.3) reads the address from `consentRecords` (through
   `by_profile`, still present at that stage) rather than adding a Clerk call.
9. Every notification type pushes when the person has push on; an in-app-only type needs a push
   exclusion that does not exist yet. A type also adds a settings toggle (D16's one-to-one rule).
10. `lib/resend.ts` already accepts `headers`, `replyTo` and an idempotency key, and needs no
    change. `supportReplyEmail` (`lib/supportThread.ts`) hard-codes the subject and needs a
    parameter.
11. A staff email kind must be a literal from `STAFF_EMAIL_KINDS` at every call site (the
    `staffMailKinds` guard); a cron is declared in `CRON_JOBS` (`convex/cronJobs.ts`) with a Health
    family, and a prune belongs in core's retention registry (`core/src/retention.ts`). There is no
    pending-digest mechanism; `lib/dailyThrottle.ts` gives a leading edge only.
12. There is no single July rollover job. The Rollovers family is corpus-only; the model for the
    July erase is the daily *purge last season notifications* sweep in the Retention family, and the
    "How long things are kept" ruler (`core/src/retentionRuler.ts`) needs a support row. No ticket
    has a last-activity field; `resolvedAt` is the last activity (every verb but Reopen is refused on
    a resolved ticket, and an auto-reply that joins without reopening is not activity).
13. A banned person cannot sign in (the ban locks the Clerk account), so `support.create`'s
    standing-blind gate serves suspended people only; a ban appeal can arrive only by email.
14. After a ticket is erased, the audit rows about it hold no text and no person id, and nothing in
    the console breaks on the dangling id (account deletion is the precedent).
15. Nothing on the server decodes or rewrites images today (no `"use node"` file, no image
    library); HEIC needs a decision in B06-3's spike (now B06-6; the spike's results are §12.4).
16. The web sends no `sentryEventId` today and `appVersion` is always `web`; the Settings form shows
    a failure inline, which D268 says is a toast.
17. A notice change must reach the web and the backend together: `convex/consent.ts` refuses a
    client whose bundled notice hash differs.

**The governor's calls, 2026-12-14** (each stands unless the founder says otherwise):

1. Routing is exact: a deployment acts on its own `SUPPORT_INBOUND_EMAIL` and on that address
   carrying a `t-<token>` tag, and on nothing else at the domain. That is what keeps two deployments
   on one Resend account out of each other's mail, whichever address dev uses.
2. The hourly staff email: the first ticket after a quiet hour is mailed at once to every active
   moderator and admin; anything else in that hour is held and sent as one count when the hour is
   up. Safety tickets stay immediate. Fake "Test-" people are never mailed (D287). A person's
   emailed answers do not alert. *Restated more exactly the same day, with no pending-count row:
   §7 item 1 and D436.*
3. A staff member whose own account address is an emailed ticket's sender does not answer or
   resolve it (D289's rule, read by address). *Amended 2026-12-25 (D505): they answer and resolve
   it like any other; only its Erase and legal hold stay another admin's.*
4. The automatic reopen offers no undo: nobody on staff did it, and Resolve is right there.
5. The over-cap refusal's words live on the server and the refusal carries a code, so the toast
   shows the server's own words (D268); the Settings form's failure becomes a toast in the same PR.
6. An emailed ticket's row in the Inbox list shows the subject as its title and the sender's name,
   else the address, beneath.
7. An inbound email is metered as one Resend call when it is accepted, keyed by its `email_id` so a
   retried webhook counts once.
8. The July erase reads `resolvedAt` (before 1 June), runs as a daily Retention sweep that only does
   anything from 1 July, and never touches an open ticket.
9. No Feedback board: the dialog is built from the kit (the founder's Q8 answer put it in the avatar
   menu, and the roadmap's Owed dropped the board). The emailed states of the Ticket handler follow
   board 2.8's handler and are adjusted after he sees them on dev.
10. *Make moderator* asks for confirmation first: since moderators read the Support lane, it grants
    support messages and people's email addresses at once. Immediate safety emails are bounded at
    ten an hour for the lane, and the staff fan-out falls back to the operator address when nobody
    on staff has one (D436).

**Asked of the founder 2026-12-14, and answered the same day** (§12.1, *His second answers*; the
questions are kept as the record):

- (a) What the moderation record keeps of a ban appeal once its ticket is erased in July, and
  whether an emailed appeal from a banned account's address appears in the Appeals lane.
- (b) The shape and slice of the in-app notice from his Q5 answer: push, the settings toggle, what
  a tap opens, new tickets only.
- (c) Which address dev receives at (§9.3 step 6).
- (d) Whether moderators get the appeals, Overview and Metrics reads that ride on the same
  capability (item 4 above).
- (e) Who reads mail arriving at the published address before production exists.

### §12.4 — What the builds found, 2026-12-14

Found while B06-2 was built and before its PR opened. Where a line here and an older line above
disagree, this one is right.

**The ticket row was too big to read in bulk (D440).** The plan put an email's whole body on its
ticket. The functions that read many tickets at once fetch whole rows: Keeping up's support half,
the day rollup and the depth rollup. On a real backend, 1,200 waiting tickets of 39 KB each were
refused: "Too many bytes read in a single function execution (limit: 16777216 bytes)". Two fixes,
both kept:

- The ticket row stays app-sized: an emailed ticket's `body` is an opening excerpt at the app's
  5,000 characters, and the full email is its opening message (§2.1, §2.2). A ticket's worst case is
  29,668 bytes, app or emailed.
- The mass readers no longer read tickets at all: they read each ticket's Inbox item, about 400 bytes,
  which lands in B06-3. The hourly staff email's close still reads up to 202 whole ticket rows in one
  mutation, about 5.7 MiB at the worst; a test pins that against the transaction's budget.

**The thread cap follows from the thread view (D440).** The view reads a ticket's newest 100
messages in one query. 101 messages at the row maximum measured about 7.55 MiB of the 12 MiB budget
a query charges itself, so a ticket holds at most 50 emails (the plan said 200), and a person's
email on a full thread opens a new ticket instead of being dropped (§6.2).

**The image spike, for B06-6.** Run outside the repo and rebuilt in the PR:

- Container-level strippers for JPEG, PNG, WebP and HEIF, about 935 lines, stripped 24 sample
  images clean and upright.
- On a local Convex backend, five 9 MB images stripped one at a time take 419 ms in all; run in
  parallel they exhaust the default runtime's 64 MiB.
- 24,000 fuzzed inputs never made it throw.
- 11 of 2,698 corrupted JPEGs kept planted GPS bytes inside the compressed data, which only a
  re-encode removes, so a verifier refuses any image it cannot prove clean.
- The prebuilt `sharp` cannot decode HEIC. How the console shows a HEIC is an open question for the
  founder.

**Resend, verified in its docs on 2026-12-14** (adding to §1.3):

- The `email.received` payload carries metadata only, as §1.3 lists it; the received-email endpoint
  returns `from`, `subject`, `text` and `html` (each a string or `null`), a `headers` object,
  `message_id`, an `authentication` object and `attachments` (`id`, `filename`, `content_type`,
  `content_disposition`, `content_id`, `size`).
- `authentication.dmarc` is one of `pass`, `fail`, `gray`, `processing_failed` or `unknown`, or the
  whole object is `null`. Anything but `pass` or `fail` is stored as `unknown`.
- Webhooks are signed the Svix way (`svix-id`, `svix-timestamp`, `svix-signature`) over the raw body.

**The independent review of B06-2, 2026-12-14.** It found nothing that had to be fixed before
merge, and a list of things that should be; the governor ruled on each, and all of them changed on
the branch:

- **The export settles at what it read.** `ROW_MAX.supportMessage` grew to 78,407 bytes for an
  emailed message, and a person's export charged every message at that, so 300 short replies on one
  ticket stopped at 105. Each page is now sized by the worst case of what the budget has left, so no
  read can pass it, and settled at the rows' real size (`ReadBudget.takeWeighed`), so the export
  pages on while real bytes remain: all 300 export. A property test holds the bytes really read
  inside the budget for any sizes. `profiles.emailKey` never leaves in an export.
- **The body's cleaning** (§3.4): the plain-text part was stored exactly as sent, and on the HTML
  path controls were stripped before entities were decoded, so U+202E, NUL, ESC and CR reached the
  console. One step now runs on both, after decoding.
- **Classing, the quote split and the head.** A local part counts as a machine's only when it is
  the automated name exactly or followed by `+`, `-`, `=` or `.` (`bouncehouse@` is a person). A
  trailing bare `>` run is quoted history only when an attribution or rule introduces it, or it is
  three `>` lines long, so a person's pasted error stays in the excerpt. `emailText` leaves an
  unclosed `<head>` at its first words instead of losing them. A display name holding an `@` is no
  name, and `isOwnDomain` reads both addresses through the same parser routing uses.
- **The header line.** `threadHeaders` budgeted a value at 995 characters, but the line is
  `Name: value`; each value is now 998 less its name and `": "`. `parseReferences`,
  `mergeReferences` and `threadHeaders` share one rule: each id once, at its newest mention.
- **The guard.** The support-message writers guard blanked code after a `/*` inside a string and
  missed a template-literal table name; its comment pass now knows strings, templates and regular
  expressions.
- **Words and the view.** Canceling an inbound message says it stays on the thread, not that it no
  longer exists; an undo reopen with no actor throws; the thread view marks the opening message and
  the console draws it in place of the excerpt.

**The PR's automated review, 2026-12-14,** found that `emailText` dropped a `<blockquote>`'s mark,
so an HTML-only reply's quoted history read as new words and filled the excerpt; quoted lines now
leave it prefixed `> ` per level (§3.4), and `splitQuoted`'s rules are unchanged.

**Its next pass, 2026-12-14,** found the new class reading hung on
`<div a=b=" > " class=yahoo_quoted>`: the tag's end and its attributes were two readings that
disagreed, and a `>` one handed the other was a step that never moved. A tag's attributes now have
one reader (`scanTag`, the HTML tokenizer's own states), and the rule is that every scan over
untrusted text advances on every step; its test runs every short attribute string over the
characters it branches on, counting its steps.

**Its review before push, 2026-12-14,** found four more. Reading `/>` as the tokenizer does made
`<svg width=16 height=16/>`, which is valid HTML, an open `<svg>` that hid the rest of the email; a
`/` just before an svg's or a math's `>` closes it again, erring toward showing words, and the start
tags and the `</p>` and `</br>` that end foreign content in a browser end it here, except inside an
integration point, which only its own end tag closes. A self-closed `<title/>`, `<style/>` or
`<script/>` inside an svg or a math holds nothing, as in a browser (in HTML it is still raw text to
its close). What foreign content holds before a breakout never shows, except in two shapes where a
browser ignores an end tag and this does not: an integration point's own end tag met while HTML
inside it is still open, and `<math><mi><desc/></mi><p>`. Gmail's and Apple Mail's Indent wrap a
person's own words in a `<blockquote>`; one that declares `border: none` is no quote unless it has
`type=cite` or a `gmail_quote` class, and a quote's close pops only a quote. `inboundBody` converts
at most five body caps of text and says it cut whenever it stopped, which can be when all that lay
past the limit was line breaks or trailing spaces, and is never a false no when words were lost; the
text dropped after conversion is blank-line runs, edge spaces and the characters the cleaning step
removes. A megabyte of quoted `<pre>` lines needed a 40 MB heap and now needs about 12 MB, building
the input included; the worst case is now one long run of text, about 24 MB at a megabyte, linear
and unchanged from before, since a run is decoded whole before it is cut, and the stacks of open
quotes and wrappers grow with the number of tags, not the limit. `parse5` is now a test dependency:
a property test holds `scanTag` to its tokenizer and the words shown to its tree, for the documents
its comment lists. Three differences are known limits: character references inside attribute values
are not decoded (so `class="yahoo&#95;quoted"` is not a wrapper, erring toward showing); quote depth
follows `<blockquote>` tags, not the open-element stack, so in malformed mail where an ancestor's
end tag would close a quote in a browser, later words can be marked quoted (they stay in the body,
behind the fold); and a `<head>` start tag met again in the body starts a head here, where a browser
ignores it.

// B06: the erase (`eraseTicketsOf`) still pages a ticket's messages by count, sized for notes and
replies. B06-4, which writes the first emailed messages onto app tickets, re-bounds that page by
what a message can weigh and proves it on a backend.

**What the review of B06-3 found, 2026-12-14.** An independent review before the PR opened; the
governor ruled on each, and the sections above say what is now true.

- **A rate limit lost mail.** A 429 counted as a failed try, so a burst could spend an email's three
  tries in minutes and drop it. It is now waited out or put off, for up to six hours (§3.3).
- **A 404 gave up at once**, though a just-received email can lag its webhook. It is retried; only a
  malformed id and a missing key give up at once, and the alert's words are true on every path.
- **The caps guessed.** Pending emails counted toward the ticket caps, so a burst of answers could
  set new tickets aside. The caps now count tickets opened, and accept has its own bound (§6.2).
- **The chain match trusted a forged sender**, and its lookup could miss: rows from other senders
  with the same id crowded the real one out of a bounded read. The match now needs DMARC not to
  have failed, and the lookup is exact on id and sender (§5.2). Every inbound message records its
  check (§2.2).
- **Small hardening.** The fetch refuses redirects and gives each try its own timeout; headers are
  read into a map with no prototype; a webhook missing any signature header is refused before its
  body is read.
- **A reopen rewrote yesterday.** The depth rollup re-measures yesterday, and a ticket resolved
  before yesterday and reopened today read as waiting since it was filed. A ticket's Inbox item now
  keeps its latest reopen and the resolution it cleared (`reopenedAt`, `priorDecidedAt`), and the depth
  reads both spans. Two reopens inside the two re-measured days can still over-count; an item
  reopened before the fields existed reads as before.
- **Keeping up showed a short count** while the Inbox was still filing. The support queue now reads
  as not recorded until the Inbox's backfill is done and none of it is parked.
- **Words and links.** Machinery's staff-mail page links both inbound alerts to the Support lane,
  and every "30 days" of the ledger reads core's keep.

**The PR's automated review of B06-3, 2026-12-14.** The governor ruled on each finding, and the
sections above say what is now true.

- **A good token skipped accept's bound on work.** Accept returned before counting work when a token
  found a ticket with room, and the ticket's day counted only filed rows, so a burst carrying one
  token from many forged senders was fetched without limit and refused only at filing. Every email
  now meets the 600 a day, and one token is held to 20 rows a day counted with its pending ones,
  through a new index on the token (§6.2). The cap on tickets opened still never holds an answer by
  token, and the filing-time checks are unchanged. The staff alert no longer says answers always
  come in.
- **A follow-up opened a second ticket** when it was filed before the email it answered: the
  parent's row was still pending (put off by a rate limit, or just being fetched), so the chain found
  no ticket on it. A sender's tokenless mail now files in arrival order (§5.2). The check sits at
  the fetch's claim, so no fetch is spent on a wait, and again in the filing's transaction, where it
  is a guard: an older row only ever settles, so a claim that found none pending stays right. A wait
  reads at most 21 of the sender's rows, puts the email off with no try spent and a new generation,
  and ends at the email's first look after the older row settles, or six hours from the email's
  arrival, whichever comes first. *Since the coordinator's review:* the first look is about thirty
  seconds after the first hold, not five minutes, since the older email is most often just being
  fetched; an older row past its longest life (6 h 49 min) is stuck and holds nothing; and §5.2 now
  lists the cases that still split a conversation, out-of-order webhooks first.
- **The support rollups counted while the Inbox was unfinished.** Keeping up read the queue as not
  recorded until the Inbox's backfill was done, but the day and depth rollups saved whatever the
  items held, so a count short of the tickets could be saved as complete and, once its day left the
  two re-measured days, never corrected. Both now ask the same question Keeping up asks
  (`inboxPending`), and until the Inbox is whole they save the day with no number, marked
  `notReady` (the pulse's way of saving a count that can't be whole, with its own mark, since no cap
  was hit). Every reader takes such a day as not recorded: Keeping up draws no depth for it and adds
  nothing of it to the season's resolutions, the old Tuning page shows the last day that had a
  number, with its date, and Machinery's *What we track* says *Not recorded*, with a line now true
  of both reasons. A day saved so while it is still re-measured is replaced once the Inbox is whole;
  one that ages out first stays not recorded, never zero. The Tuning page's skip is not support's
  alone: `analytics.latest` now passes over every row with no number, for every metric, a capped one
  as much as a not-ready one, and shows the newest day that has one. *Since the coordinator's
  review:* a not-ready run never destroys a number. Nothing is ever measured while the Inbox is not
  ready, and a day that already has a row with a number keeps it untouched; `notReady` is written
  only where the day has no row, or a row with no number (an earlier `notReady`, or a read that hit
  its cap). So a number saved while the Inbox was ready is never replaced by *not recorded*, and a
  day on which readiness was lost partway keeps its last whole measurement, which can be short of the
  day's end. That holds for all three support metrics and for the day backfill's replay; the depth
  can't be replayed at all, so a number overwritten there was gone for good.
- **The chain match's comments overclaimed.** They said a stranger quoting a `Message-ID` never
  joins someone else's thread, which holds only for a stranger who doesn't also forge the `From`.
  The behavior stays as §5.2 recorded it (a check that didn't fail, `pass` or `unknown`); the
  comments and §5.2 now say what holds, a test pins a forged `From` joining with `unknown` and
  opening its own ticket with `fail`, and tightening to `pass` is a question for the first live
  delivery (below).

**What the first real delivery on dev must prove,** since no doc settles it: the secret's format and
the timestamp tolerance; retry and duplicate behavior after a 2xx; size limits; whether `+`
addressing reaches us; whether `from` carries a display name; whether header values arrive as a
string or an array; the 404 and 429 shapes, and whether `Retry-After` is sent; whether `cc` and
`bcc` entries are strings; and what `authentication.dmarc` says for ordinary mail — if it is `pass`
for most of it, tighten the chain match to `pass` (§5.2), so a forged `From` from a domain with no
DMARC record no longer joins a person's ticket; and whether the provider delivers a quick
follow-up's webhook before its parent's, which splits the conversation in two (§5.2).

Found while B06-4 was built:

**A reply's own `Message-ID` is not recorded when it is sent.** Resend's docs (read 2026-12-14)
don't say a `Message-ID` we set on a sent email is honored, and the send response returns only an
id. So threading rests on the reply address and on `In-Reply-To` and `References` built from the
chain the ticket stores (§5.1). A person who replies to an older reply still lands on the right
ticket, by its token. *Corrected after the first live delivery:* the id does reach the chain once a
person answers. Ticket 1's `emailReferences` on dev holds our reply's id in the form the sending
service gave it, picked up from the answer's `References` like any other id there, so the next
reply's `References` names our mail as well as theirs. The chain is capped: at most
`MAX_EMAIL_REFERENCES` (10) ids, each at most 255 characters (a longer one is not stored, D440).
`mergeReferences` adds the new ids newest last, moves a repeat to the end, and keeps the newest ten,
so at the cap the oldest id drops off. The chain match reads at most ten ids of the answer's own
headers and looks each up in the ledger, so our id in the stored chain matches nothing.

**The notice holds no ticket id, and is written once by where it is written.** A ticket id on the
notice would link the account to the ticket, which is what D430 forbids. It isn't deduplicated by
a key either: it is written in the same transaction that files the new ticket, so an OCC retry
writes both again or neither. A person's email to a full thread opens a new emailed ticket (D440),
and that ticket's notice is sent like any other; that is accepted.

**No notice goes out on a deployment until its backfill has run.** `notificationPrefs.supportEmailReceived`
landed optional. A missing value reads as off in the notice and in `recipientWants` alike. A new
account is born with it on (`newProfileDefaults`), so only accounts from before the deploy wait.
(Narrowed back to required in B06-7c, so a deployment can no longer hold an account without it; the
gates read it as the boolean it always is.)

**The backfill's proof, on a throwaway local backend.** 20,560 profiles in 101 pages, in about 42
seconds. The first cut failed there, for two reasons no test harness showed. A `patch` re-reads its
document, so a page of heavy rows read past 16 MiB. And an unpaced chain of pages went past the
deployment's write throughput limit. The build reads at most 2 MiB a page by real weight and waits
between pages as long as the page's writes take at half the smallest deployment's write rate.
`countUnfinished` counts a row too close to the 1 MiB document limit to take its patch apart
(`tooLarge`), so a finished run reads `unfinished: 0`. Any such row still lacking the toggle is
dealt with by hand before the narrow.

**A suspended or banned account's mirrored address goes stale.** `applyClerkMirrorsTo`, the one
helper behind `syncFromClerk` and the Clerk webhook, writes nothing for a profile that
`canReceiveNotifications` turns away: any status but `active` (so `suspended`, including a lapsed
suspension not yet lifted, `banned`, `deleting` and `deleted`), or a pending deletion request.
`notificationDelivery.cacheEmail` sits behind the same gate. So `email` and `emailKey` stay as they
were when the account was turned away. An email from the address it has since moved to doesn't
match, and one from the address it gave up still does. That matters for the Appeals lane (D438),
which reads exactly these accounts. It isn't changed here: it is a question for B06-7, where the
one definition of an appeal is built.

**What the review of B06-4 found, 2026-12-14.** An independent review before the PR opened; the
governor ruled on each, and the sections above say what is now true.

- **An answer could drop out of the person's export.** A reply the watch marked failed with its
  outcome unknown had no recorded recipient, so the person's answer to it read as from an unknown
  sender. The recipient's key is now recorded once the address is known, before the email can
  leave, and cleared only when the send is known not to have left.
- **Deletion missed a recent address.** The erase read the account's addresses from its consent
  records, but the request scrubs the mirror on day 0, so an address switched to after the newest
  record was never erased. The request now keeps the mirror's key (`profiles.deletionEmailKey`) for
  the erase alone; a cancel and the tombstone clear it, and no export, client read or match reads it.
- **A refused undo lost its code.** `runUndo` threw the own-address refusal as a plain sentence, so
  `undo.run` and `cancelReply` reached the client without `support_own_address`. It is coded now;
  every other undo refusal is unchanged. An undo's viewer must name its address, so a viewer built
  from parts can't leave it out.
- **The backfill turned a fake person's notice on.** The dev seed's people have every toggle off;
  the backfill now fills theirs off.
- **Staff mail could still reach the support address.** The test staff email skips it, as every
  other staff mail does, and a broadcast's record counts only the staff it was meant to mail.
- **Tests and guards that didn't mean what they said.** The export's delivery-details test writes
  the address as the real writers do; the seeded-ticket test reaches the claim; the token test reads
  the ticket as the email leaves; the profile-email guard sees quoted and computed keys. D432 records
  that a passed sender check proves the domain, not the mailbox.
- **The rebase onto B06-3's review** kept the export's paged, settled read (`exportMessagesOf`) and
  built this branch's replies and answers from it. A 100-message thread is read whole even if every
  message weighed its cap, and a typical export carries far more.

**The PR's automated review of B06-4, 2026-12-14.** Two findings; the governor ruled on each, and
the sections above say what is now true.

- **An empty address lost the answer's record.** The send asked Clerk when the claim's address was
  empty, but recorded what Clerk said before the email left only when the address was absent. So a
  send that died after the email left was marked outcome unknown with no recipient, and the
  person's answer stayed out of their export. Worse, a blank or implausible mirror wasn't looked up
  at all: the email went to it as stored, and a display-name form could reach the person with
  nothing recorded. One rule now decides both: the claim carries the mirror only when it keys to
  one plausible address, and anything else is Clerk's to answer and recorded before the email leaves.
- **A later reply rewrote an earlier answer.** A reply's recipient counted from when staff wrote the
  reply, but it is chosen when the send claims it. So a reply queued before an answer and sent after
  the account's address changed made that answer "from a different address", and it left the
  export. Each reply now records when its recipient was fixed (`recipientFixedAt`), and an answer is
  read against the newest recipient fixed before it arrived (§5.1 has the rule for every ordering).
  The export reads it through `inboundSenders`, which the console must fold in too (B06-5, below),
  so the two can't disagree. An answer left out because it is
  `different` is not a cut, so the bundle's cap note doesn't mention it: by D439 the export holds
  only answers from where the reply went, and that is the rule, not a bound.

*Its next pass, after the independent review of those fixes, 2026-12-14:*

- **"Arrived" meant filed.** The rule read an answer at its `createdAt`, which is when it was filed,
  and a fetch retried or put off can file an answer hours after it arrived. So a reply fixed to a
  new address in that wait still turned an answer already on its way into one "from a different
  address", and it left the export: the same failure, delayed on the inbound side. Every inbound
  message now carries its ledger row's `receivedAt`, and the rule reads that (§2.2, §5.1). The
  row's worst case doesn't move: the number fits in the slack.
- **Clerk's answer is held to the claim's rule.** A junk mirror and a Clerk address that isn't one
  plausible address sent to that string, with nothing recorded. It now fails `noAddress`, nothing
  sent.
- **Two behaviors pinned by tests:** an unknown outcome that is the first to record an address
  fixes its instant then, and an emailed ticket whose sender is no usable address fails
  `noAddress` without asking Clerk.
- **What's owed to the console** now says a cut window can change a verdict, not only lose one.

**B06-6, images, server half (2026-12-14).**

- **A storage id is a key.** The run's attach first checks that the file carries its row's tag; any
  other is refused (`notOurs`) and left alone. Before that check, a stale claim attached with a photo's
  id would have deleted the photo.
- **The listing stays at ten in all.** Counting kept images on top of ten listed would have grown a
  message to 87,507 bytes, and a 100-message export would no longer be read whole. Every candidate
  holds one of the ten slots instead, so `ROW_MAX.supportMessage` stays at 78,407.
- **The sweep lists a dead claim instead of retrying it.** No run would pick up a row the sweep put
  back to `pending`, so it is listed `notFetched`.
- **Proven on a throwaway local backend** (crons emptied, the provider and the JWT issuer mocked on
  127.0.0.1, no provider key): one email of five images just under 10 MB (JPEG 9.84 MB, PNG 9.72,
  WebP 9.67, HEIC 9.49, JPEG 9.54) was kept in 1.8 s from webhook to the last attach, in one action.
  Every download went without the key. The planted location string was gone from all three files
  that carried one (PNG, HEIC, JPEG). The refusals each got their reason, with no file stored: over
  10 MB as listed, a PDF named `.png`, a truncated JPEG, and 11 MB behind a declared 5 KB (stopped by
  the download cap). Through the route, a moderator got 200 with the headers above, and no sign-in, a
  member, an unknown person and a bad id all got 404. A dead claim's tagged file was deleted by the
  sweep while a same-minute untagged file survived. Erasing the sender's tickets left no image file,
  and the route then answered 404. A message at its cap (five kept images and five listed PDFs, all
  with 200-character names) filed and kept.
- **Not done here:** the privacy notice still says attachments aren't kept (§10.4; it changes once,
  in the phase's last PR). The web app's side of the staff email kind and the Retention job landed
  in a later commit on this branch.

**What B06-6's independent review found, 2026-12-14.** The governor ruled on each; the sections
above say what is now true.

- **Nothing bounded what is kept.** The day caps bound a day, but a kept image lives until its ticket
  is erased, and the free plan's 1 GB of file storage is shared with photos. There is a ceiling now:
  300 MiB (core's `SUPPORT_IMAGE_BYTES_MAX`), counted to the byte in `emailImageTotals` — added in
  the transaction that attaches a file, taken off in the one that really deletes it (a `doomed`
  tombstone carries a counted file's bytes until then), never counting a file the window search
  lets go. One module reads and writes it (`emailImageTotals` in `packages/guards`), and a
  property test over random histories of attaches, erases, refused deletes, dead runs, watches and
  sweeps holds the total to the files it counts and under the ceiling after every step. No backfill:
  no deployment has kept an image.
- **The day cap's email told staff about one sender.** Only everyone's cap (by count or bytes)
  sends it now, in new words that say what happened and how long the provider keeps what wasn't
  kept (core's 30 days).
- **A storage id was a key one way only.** A photo's `create` and `removeBlob` now refuse a file
  carrying a support image's tag (`fileTaken`), and the window search leaves a file a photo or the
  photo ledger names.
- **A slow run could outlive its action, and an untried image could be given up.** A run stops
  claiming after about five minutes and hands on to a continuation (at most five); the watch's last
  round gives up only images that have had their two runs, and schedules a run for any that haven't.
- **Only a lint kept a deleter honest.** `supportMessageDeleters` (now `emailImageMessageDeleters`, every lane's message table) in `packages/guards` inventories
  every function that could delete a message and fails unless it calls `eraseImagesOf`; the daily
  sweep's drift check is the backstop.
- **The sweep could take a claim its watch still owned, starve behind a stuck file, and spend reads
  it didn't count.** It takes only claims dead past the action's lifetime and two watch rounds; a
  stuck file is put off (`nextTryAt`), read with a lower bound; a window searched in part is
  progress; every `_storage` read, call and document is charged to its budget, the erase's too
  (`IMAGE_ERASE_COST` 51,880 bytes, 21 calls, 15 documents; a claim's worst read 1,501,526 bytes, an
  attach's 367,946), and the seed's ticket drop passes its budget.
- **An auto-reply's images were kept.** They are listed `automated` and never fetched.
- **Small things:** the release's validator takes core's reasons; a download with no length is
  tested at the cap and one byte past (the buffer grows 1, 2, 4, 8 then 10 MiB, so at most the old
  buffer and its successor, 18 MiB, plus one chunk, are held at once); the worst-case message row
  carries a reason on all ten listed entries and still fits 78,407 bytes.
- **Proven on a throwaway local backend** (crons emptied; the provider, its CDN, the mail send and
  the JWT issuer mocked on 127.0.0.1; no real key). *Redirects:* an attachment answer that is a 302,
  and a download that is a 302, were each refused by the runtime as a `network` failure (`redirect:
  'error'` holds in Convex's own runtime), tried twice, never followed — the mock's redirect targets
  got no request at all, so the key went nowhere else — and nothing was stored. *The deadline*, with
  the run's five minutes shortened to 30 s in the copy and each download stalled 12 s: the run kept
  three, handed on to a continuation, and the continuation kept the other two. *The ceiling*, with
  ten-megabyte files and the kept rows' day moved back so the day caps didn't bind: seven emails
  filled it to 308,566,225 bytes in 37 files; three more were refused `storageFull`, their files let
  go (37 files, 37 counted), with one staff email; a 582-byte image was then kept in the 6 MB left;
  a 9.84 MB one was refused with no second email; erasing one sender's tickets took off exactly its
  48,261,289 bytes and five files; and the next 9.84 MB image was kept. Every count matched the
  files in storage at every step. The pin on the provider's hosts has no override: the module reads
  one variable (the key), and its API address and download host are constants a guard holds.

**What the governor's second round ruled, 2026-12-14.** The sections above say what is now true.

- **The ceiling is 5 GiB.** Both deployments are one team on Convex's Professional plan, so the
  ceiling is sized for its included file storage, which photos share. The comparisons are plain
  float arithmetic and the counter a `v.number()`, so a total past 2³² stays exact. A `convex-test`
  test seeds the counter to the ceiling less one real file's size, keeps that file to land on 5 GiB
  exactly, then lists the next without a fetch, and refuses a file one byte over. The real-file proof
  above, at 300 MiB, still stands for the mechanics.
- **Inline photos are kept** from 50 KB, or with no size, in the email's own order (above).
- **Staff can delete a kept image** (above). Its own part costs at most 164,050 bytes
  (`IMAGE_DELETE_COST`), on top of what every support verb reads, and runs under the harness's real
  limits on a message at its worst. The totals property test gained a staff-delete step, and the
  guard on the total inventories every caller of its writers and of `letFileGo`, the new one
  included.
- **The export lists kept images** on each emailed answer it carries, by name, type and size, read
  from the message row it already read: no new read, and a row's facts never weigh more than the row,
  so the export's budget arithmetic is unchanged. Nothing listed as not kept is exported.
- **`tooLarge` reads "Too large to keep"**, with no number.

**What the pipeline PR's review found, 2026-12-15.**

- **A kept image that filled a shared cap told no one** (Greptile, on the pipeline PR). The 50th
  image of a day, or one that landed exactly on the day's bytes or on the ceiling, was kept with no
  staff email; staff heard only when a later image was refused, and a day with nothing after it
  never told them. The founder chose on 2026-12-15 that the fill tells them too. The attach now
  tells the lane when it fills a cap: the day's count at its cap with this file, or the day's bytes
  or the room at theirs to the byte (equality is all a kept file can reach, since the checks refuse
  a file that would pass a cap). It reuses the reads its checks already made, so it reads nothing
  more. The lane's throttle is unchanged, so staff hear once a day for each cap kind, at whichever
  comes first. The two emails' words now hold before anything is refused: the day's lede says
  support has kept all the images it takes in a day, so any more are listed without being kept;
  the room's says any more are; and *Not kept* reads *Any not kept*. Tests cover the fill, the
  refusal first, one sender's cap, one image filling three caps at once, and an attach that fails
  after telling the lane; the totals property test now also holds the room's alert to once a New
  York day and to the day of every fill or refusal.
- **Staff heard only once a cap had filled, so the founder asked for an earlier word** (2026-12-15:
  "I'd like to get alerted if we ever get close, not once we've hit the limit and photos start
  getting lost. Maybe an alert at 75% or something? With a draft prompt for how to raise the
  limit?"). He also accepted the forged-sender trade-off in D450 for now: the caps stay, to be raised
  if we ever get close. Built:
  - **"Near"** is a crossing: a kept image takes a shared cap from not near to near. The day's
    count and bytes are one cap here, as for the full email: near when either rolling total is at
    or past its mark. The room is near when its total is at or past its own. The mark is
    `IMAGE_NEAR_SHARE` (0.75) of the cap, rounded up (core's `nearMarkOf`): 38 images, 75 MiB,
    3.75 GiB. A day already near tells nothing more; one that drops below and crosses again is
    throttled that day. An image that fills a cap sends only the full email; a refused image is
    never near; one sender's cap never is.
  - **The lane hears it** through a second method, `onCapNear`, beside `onCapReached`: it carries
    how full the cap is, which a fill or a refusal has no use for, and keeps "reached" meaning what
    it says. The attach uses the totals its checks already read, so it reads nothing more; a kept
    attach still calls the lane at most twice (one cap is never both near and full).
  - **Support's two near emails** (`supportImagesNearCap`, `supportImagesNearFull`) are built per
    send with how full the cap is, rounded down so near never reads as full, and naming no sender
    or file. Each says images are still being kept (true of the present, whatever happened before)
    and what happens if it fills. They throttle on keys of their own (`supportImages:dayNear`,
    `supportImages:storageNear`), so a day brings at most one near and one full email for each
    cap, and none near once that cap's full email went that day.
  - **All four emails end with a prompt** to paste into a coding assistant (core's
    `SUPPORT_DAY_CAP_PROMPT`, `SUPPORT_ROOM_PROMPT`), in the email library's quote block under a
    label. It names the constants and their file, says their values today from the constants
    themselves, leaves the new ones blank, and lists what moves with them. `packages/guards`'
    `capPrompts` holds every name and path in it to one that exists.
  - **Tests:** the crossing at 37 → 38, at the bytes' and the room's marks to the byte and one
    short, a day past the mark, a fill that crosses too, near then full on one day, a second
    crossing the same day and the next, the near keys apart from the full ones', one sender's cap,
    and a refusal at the attach; the totals property test holds the room's near email to once a
    day, only by a kept file crossing the mark, never by the step that told the fill.

**What the independent check of the near round found, 2026-12-16.**

- **A near email could follow that cap's full email the same day**, and then say two false things
  (that nothing had been lost, and that one more email might come) and make the full email's "the
  only email about it today" false. Support's `onCapNear` now reads that cap's full throttle row
  (`dailyThrottle`'s new `usedToday`, which marks nothing) and stays quiet if it went today; the
  other cap's full email doesn't hold it back. It is one more small row, inside the attach's stated
  worst read: a kept attach reads at most four (32 KiB) against the refused path's delete and
  second message read. The near ledes now open "Emailed images are still being kept.", which holds
  in every state a near email can still be sent in.
- **The day's count and bytes were one cap for the fill but two for the crossing**, so a day near
  by its count could be told near again when its bytes crossed (after midnight, past the throttle).
  The attach now asks one question of the day before and after the image: is either total at or
  past its mark.
- **The raise prompt left two things to be found by surprise**: that the day's image count sizes
  what each claim and attach reads (`CLAIM_READ_MAX`, `ATTACH_READ_MAX`), so a large raise can fail
  the read-budget tests, and that docs and comments quote the numbers too. The day-cap prompt says
  the first, both say the second, and `capPrompts` accepts a constant from any file a prompt names.
- **An attach told twice of one file would have deleted it** (hardening; unreachable today, since
  no run attaches twice and a retry re-runs the whole transaction). The attach's stale path let the
  stored file go whenever the claim wasn't the run's, including when the row had already kept that
  very file. It now leaves alone the file the row names as kept, and answers `stale`.
- **Owed:** if a staff broadcast fails at send, that day's alert is lost, since its throttle is
  spent in the transaction that schedules it. True of all four image alerts, as of the two before.

**What the first real delivery of an image on dev must prove** (since the mocks only stand in for
it): that an attachment's answer carries its `id` and it is the one asked for; that `download_url` is
exactly on `cdn.resend.app` over `https` and serves the bytes without a redirect; and that the
download works without the key. If any is false, every image is listed "Couldn’t be fetched" — no
alert says so, so the first deliveries are watched by hand. And one email from iPhone Mail with a
photo placed in its body: how the provider reports that photo's disposition and size (2026-12-14).
If it says `inline` with no size, or a size of 0, it is kept; if it gives a size under 50 KB for a
real photo, the threshold is wrong for it.

**What the next PRs owe:**

- **B06-5, the console:** call `accountForEmail` at view time for the ticket head's hint, and fold
  `ownAddressRefusal`, `senderLooksAutomated` and `inboundSenders` into the item view (the
  own-address line, the automated-sender warning, and "From a different address"). The view reads a
  thread's newest 100 messages, and a cut window can change a verdict, not only lose one. An answer
  whose governing reply falls outside the window reads `unknown`, or `different`: a reply written
  early but fixed late (released, then claimed again) can be cut off while a reply written after it
  to another address, and fixed before it, sits inside the window and is read in its place. The
  export reads oldest first and never meets this. (Built: a cut window also reads the ticket's
  replies by fix instant; see §5.1, "the thread's window".) Also: the
  reply dock reflects the own-domain refusal (today Send toasts `support_reply_own_domain`) beside
  the own-address lever, and each inbound message shows its own sender check
  (`supportMessages.emailAuth`).
- **B06-6, the images' console half:** draw each inbound message's `imageFactsOf` (its images
  without their storage ids, and how many are still pending) and fetch each one's bytes from
  `GET /email-image?id=` with the staffer's Convex token (CORS answers only `WEB_APP_URL`'s
  origin). Show a not-kept image's `why` in core's `SUPPORT_NOT_KEPT_WORDS` (`notKeptWordsOf` of support's caps since the lane-neutral pass); `inbox.ts`'s view type for
  `attachmentsDropped` doesn't declare `why` yet, though the field reaches the client. A *Delete*
  on each kept image calls `support.deleteImage({ imageId })`, behind a confirm that says it can't be
  undone; its answer (`SupportImageDeleteResult`: the item, the ticket, the audit row, `undoable:
  false`, and the message and image ids) offers no undo, the thread's live read redraws the message
  with the image gone and listed "Deleted by staff", and a refusal's `message` is the toast.
- **B06-7, housekeeping:** narrow `notificationPrefs.supportEmailReceived` to required once every
  deployment's `countUnfinished` reads zero. (Built in B06-7c.)
- **The last PR, with the founder: a bounce of our reply.** A bounce stamps the ticket item's
  activity, but it does not make the ticket read as waiting or give its row a line, so a bounced
  reply is only seen by opening the ticket. Whether it should count as waiting, or show its own row
  line, is to be decided with the founder; no code for it in B06-5a. (Built in B06-7b on the
  governor's recommended answer, D454: a row line, never waiting.)

**What the first live delivery found, 2026-12-14.** The founder sent three emails from a Gmail
account to `support+dev@skate.report`. All three were accepted, fetched once and filed within about
0.3 s: two tickets, the second email joining the first by its `Message-ID` chain.

- **The sender's name is in `headers.from`, not in `from`.** Both tickets were filed with an address
  and no name. Resend's docs say so in as many words: the webhook's `from` is "the bare email address
  only", and the display name "from the original `From:` header is preserved in `headers.from`"
  (https://resend.com/docs/webhooks/emails/received); the received email's own top-level `from` is
  bare too. The fetch read the top-level `from` first and never reached the header. It now reads the
  name from `headers.from` first and the top-level `from` second, the first whose address is the
  ledger's own sender (the rule as before), and decodes RFC 2047 encoded words before the name is
  cleaned and judged, since the docs don't say whether `headers.from` arrives decoded and Gmail
  encodes any name with an accent (`core/src/supportEmail/encodedWords.ts`). The tests' fixtures had
  put a display name in the top-level `from`, a shape Resend never sends; they now use the
  documented shape. **No backfill:** the two dev tickets stay nameless. A subject read from the
  `Subject` header (only when the email's own `subject` field is missing; that field is text
  already) goes through the same decoder before it is cleaned (`core` `headerSubject`), and one with
  a word that can't be read is no subject at all. The console already draws a subject-less emailed
  ticket: its list row is titled by the first line of its words, or "Untitled" when there are none,
  and its thread head leaves the subject line out and still says who sent it.
- **An answer on an open ticket left no trace in the Inbox.** The second email joined ticket 1 by
  its chain 33 seconds after the first, and the ticket's item kept the first email's filing time as
  its `lastActivityAt`. Nothing but the Inbox's own refresh ever wrote that field, and it moves only
  when a member is filed or a decision is made, so an answer joining an open ticket changed nothing.
  The reopen of a resolved ticket left it at the resolve instant, not the answer's arrival. The
  console doesn't read the field either: the open list ranks by filing, a row's age is from its
  filing, its snippet is the opening excerpt, and a person's emailed answer sends staff nothing
  (§12.1, Q4). So an answer on an open ticket, including the main round trip (staff reply, the
  person answers while it is still open), could be seen only by opening the ticket. It was never one
  rule with two answers: the app has no follow-up path (every app message is a new ticket), and
  staff notes and replies don't move the item either. The server half is built:
  - A person's answer (by token or chain) and a bounce stamp the ticket's item with their arrival
    (`lib/inboxItems.touchTicketItem`: `lastActivityAt` to the larger value, nothing else moved, no
    count, `rankKey` or `filedAt`; two point reads and at most one write), after the reopen when
    there is one. An auto-reply that joins without reopening is not activity (§12.3, item 12) and
    moves nothing. Every refresh keeps the larger value, so a stamp is never moved back. *Accepted
    as is:* a drift repair that recreates a ticket's item starts its `lastActivityAt` from the
    member's filing again, so the stamp of an answer before it is lost (the ticket's own fields
    are not). A bounce is activity but not an answer: it stamps the item and never reads as a
    new answer.
  - The ticket gains `lastInboundAt` (a person's newest answer, by arrival; never an auto-reply, a
    bounce or the opening email), and the list row and the item view carry `newAnswerAt`, read from
    the ticket row the list already reads, so it adds no read per row. *Reshaped by the founder's
    ruling the same day (below).*
  - The open list's order stays by filing (the founder: oldest first stays, no sort control):
    Today's counts and the queue metrics read the rank as the filing.

**What the Support lane says is waiting** (the founder's ruling, 2026-12-14: markers and a count, no
email alert for answers, no sort control):

- **The rule** (`convex/lib/supportWaiting.ts`, one module the Inbox's facts, the list row and the
  backfill all read): an open ticket **waits on staff** when it has no sent reply at all, or when a
  person's answer was **filed after the newest sent reply was written** — an answer staff could not
  have seen when they wrote it. Filed, not arrived, because an email held behind older mail can arrive
  before a reply is written and be filed after it; written, not sent, because a reply leaves after
  its window and what staff knew is what was on the ticket when they wrote it. The time shown is
  still the answer's arrival. A failed, canceled or removed reply never counts, and a bounce or an
  auto-reply is never an answer. Opening an item or writing a note changes nothing. A resolved
  ticket never waits.
- **The fields** (§2.1): `lastInboundAt` (arrival, shown), `lastInboundFiledAt` (filing, judged) and
  `lastReplyWrittenAt` (the newest sent reply's `createdAt`), in place of commit B's
  `lastReplySentAt`, which never deployed. `supportInbound.file` stamps the first two on a person's
  answer; `support.replySent`, the only place a reply becomes `sent`, stamps the third.
- **The count** is an `inboxCounts` row, `waiting:support`, moved in the same transaction as the
  item, as every other lane and tab count is: the item carries `waiting` from its source's facts
  (`ticketFacts`), `countKeysOf` adds the key for an open support item that waits, and the writer's
  `moveCounts` moves it. That is the lanes query's own mechanism (`open:support` and its tabs are
  counters, not reads), so the figure is one more point read and agrees with the lane's open count by
  construction. An indexed bounded read was the other way, and it would have needed a new index on
  an optional field and a read capped short of the truth. Every write that can change "waiting"
  reaches the item through the one reconcile: a ticket filed from the app or by email (its item is
  created with it), an answer filed (`joinTicket` reconciles the ticket after stamping it, unless its
  reopen already did), a reply becoming `sent` (`replySent` reconciles after the stamp), a resolve
  and a reopen by staff or by email (the item's status moves the count), and an erase, an account
  deletion's included (the member leaves, the item goes, the count with it). The drift repair checks
  `waiting` against the facts as it checks the tab (`waiting` drift, fixed by the same reconcile).
- **The list row** carries `newAnswerAt` and `repliedAt`; the console draws "New answer · 5 min ago"
  or "Replied · 2 h ago" under the row's sub-line, in words, and a ticket nobody has replied to shows
  neither. The Support lane shows "2 waiting" beside its open count (the kit lanes' new second
  figure), nothing at zero.
- **The backfill** (`supportWaitingBackfill`): a chained, budgeted stamp pass over every message
  (each ticket's stamps moved up to what its sent replies and its person's answers offer, never
  down, so a live write is never undone), then a settle pass reconciling every ticket into its item,
  which writes `waiting` and settles the count; `countUnfinished` reads both, and the stored count
  against the items that wait (`countDrift`). Run once on each deployment after the deploy (the
  roadmap entry's Owed list).

**What a staff alert quotes** (D441, the founder's call of 2026-12-14), as built:

- **Where the excerpt comes from.** The ticket row's own `body`: an app ticket's words, or an emailed
  ticket's opening excerpt, its new words with the quoted tail left out (D440). Not the opening
  message: that would be a read per ticket for text that is the same at 200 characters, plus the
  quoted tail an excerpt doesn't want. The window's close already holds the rows (its one bounded
  read), and a new ticket's caller holds its words, so the excerpts add no read at all.
- **The cut is 199 characters and the ellipsis**, so an excerpt is never longer than 200, and
  running the function on its own output changes nothing (a 200-character cut plus the ellipsis
  would be cut again). A cut inside a word of up to 40 characters backs up to the word before; a
  longer word stays cut and is checked again, since cutting `abc.de3…` at `.de` makes a domain.
- **The character boundary is a rule, not `Intl.Segmenter`**, which the Convex runtime isn't
  promised to have: never inside a surrogate pair, before a combining mark or variation selector, an
  emoji skin-tone modifier, or the second half of a flag. Zero-width joiners are removed as format
  characters, so a joined emoji family shows as its members. Hangul spelled in conjoining jamo can
  be cut between jamo.
- **The template is the staff email's own**, `lib/emailBlocks` through
  `operatorAlerts.broadcastToStaff`, which every staff alert uses. `packages/email` is the
  skater-facing react-email package and holds only the data-export email; no staff email renders
  through it. The excerpt is a new `quote` block: escaped, never formatted, a rule down its left in
  the HTML and `> ` before it in the text. The whole email is pinned by an inline snapshot in
  `supportDigest.test.ts`.
- **The words a person wrote are quoted as theirs.** Nothing in our copy speaks of ice, but an
  excerpt can ("the ice by the inlet cracked"): it is a quotation, drawn as one, never our claim.
- **A host is a link only when its ending is a registered top-level domain** (the founder,
  2026-12-14: "let's do this right"). The ending is checked against IANA's root-zone list, committed
  as generated data (`core/src/supportEmail/topLevelDomains.ts`, version 2026121400: 1,435 labels,
  151 of them internationalized and held in both their `xn--` and typed forms, 1,586 entries in
  about 12.7 KB), so `index.html`, `photo.jpg`, `notes.txt`, `v1.2`, `e.g.`, `a.m.` and `U.S.` stay as
  written while `example.com.`, `(example.co.uk)`, `example.com/win` and `пример.рф` become
  "[link]". `://`, `www.`, an IPv4 address and the `@` rule don't depend on the list. What the data
  showed: some file extensions are real endings, so `file.zip`, `clip.mov`, `script.py`,
  `readme.md` and `run.sh` still become "[link]", and `lake.It's` (a missing space; `.it` is Italy)
  does too: accepted false positives, as is a lone `@` becoming "[address]". An internationalized
  ending can carry combining marks (Devanagari `कॉम`), so a label is letters, marks, digits and
  hyphens. A label is also read where a mail program's link could end inside it, at the line between
  ASCII and the rest (ruled 2026-12-15). By its ASCII head when a letter or mark that is not an
  ASCII letter, digit or hyphen follows it with no space: `詳しくはevil.comを見てください`, `evil.ruпривет` and
  `evil.comé` become "[link]", while `evil.com-x` and `evil.com1` stay, as a hyphen or a digit goes
  on with the label. By its non-ASCII head when an ASCII letter or digit follows: `пример.рфtest`
  becomes "[link]". A line between two other scripts is not read, so `пример.рф漢` stays as typed: a
  known limit. The accepted cost: `Sjön.Björn` and `eis.Größe` become "[link]" too (`.bj` is Benin,
  `.gr` Greece), the same class as `lake.It's`, while `Mr.Müller` and `Dr.Ölz` stay as typed.
- **Refreshing the list.** Rebuild it every few months, or when a new ending is in the news, with
  the generator beside it (`pnpm --filter @skating/core run tlds:generate <fetched file>`; its header
  has the steps). An ending newer than the list is not recognized, so a link on it would reach a
  staff mailbox unreplaced until the list is refreshed; a stale list never turns a word into a link.
- **What an independent review found, and what changed** (2026-12-15):
  - *A character drawn as nothing, or a mark, could hide an ending.* `evil.com` with a combining low
    line (U+0332) or a variation selector (U+FE0F) inside its ending passed through. Now every
    default-ignorable character is removed with the control and format ones: variation selectors,
    the combining grapheme joiner, Mongolian selectors, Hangul fillers and the tag-range selectors,
    4,174 code points. Each word is also checked a second time with its combining marks taken off,
    against the list with its marks taken off too, so Devanagari's `कॉम` still matches as written.
    The same goes for `://`, `www.`, `@` and IPv4: a selector inside `example@x.com`, a joiner
    inside `http://`, a low line inside `www.`, or a selector inside `192.168.0.1` no longer gets
    past. The `\p{Default_Ignorable_Code_Point}` escape was checked on a throwaway local backend,
    through a real safety ticket's scheduled email.
  - *One long word took quadratic time*: 20,000 Cyrillic or CJK letters in one word cost about
    2.9 s. Now the excerpt reads only the text's first 512 units (`STAFF_EXCERPT_READ`), and every
    pattern after that is linear. Where 512 comes from: 199 units are shown; the cut judges the word
    it falls in as a whole, and the longest word a mail program still links is a host name, at most
    253 units (DNS's own limit), which makes 452; another 60 units cover the whitespace and unseen
    characters that cleaning removes ahead of the cut. A single word of up to 1,000,000 units now
    takes under 0.2 ms in each of these shapes: ASCII, Cyrillic, CJK, dots, `@`, digits, runs of
    dates, timestamps and numbers, and one letter followed by combining marks or skin-tone
    modifiers. The last two took 22 ms and 18 ms at 1,000,000 until the cut stopped scanning at the
    cap. The one bounded exception measured: a word of an Arabic ligature that grows under
    normalization (`﷽`, and `ﷺ`, which becomes a whole phrase) takes up to about 1.1 ms, flat from
    2,000 units to 1,000,000.
  - *Phone numbers reached staff mailboxes*, where a phone or a mail app turns them into a call.
    Now any run of seven or more digits, separated only by what Android's number finder
    (libphonenumber) reads a number through — spaces, hyphens and dashes, dots, parentheses,
    slashes, square brackets, the minus sign `−`, the tildes and swung dashes `~`, `∼`, `～` and
    `⁓`, and `ー`, full-width ones too — with an optional leading `+`, becomes "[number]", and so
    does a `tel:`, `sms:` or `callto:` word. (The brackets, tildes, swung dashes, minus sign and `ー`
    were added after the PR opened: the independent review and Greptile's security pass both found
    `555−1234` and `802~555~0142` reaching staff as typed.) A number in square brackets takes them
    with it (`[1234567]` reads "[number]"), while a parenthesis stays the sentence's (`(1234567)`
    reads `([number])`); each kind balances only with its own. A run that is exactly an IPv4 address
    becomes "[link]". Some false positives are accepted: coordinates (`44.475900, -73.212100` reads
    `[number], -[number]`), order numbers, long version strings (`v1.2.3.4.5.6.7`), a range of large
    numbers (`1200~1500 m` reads `[number] m`), and a time just before a number (`12:30 555-1234`
    reads `12:[number]`). Fewer digits stay as written: `v1.2`, `3 km`, `2026`, `12:30`, `555-123`.
    A run stays as typed when it is exactly a calendar date, judged with its trailing separators off
    and one leading parenthesis or square bracket set aside (`ref [2026-12-15]` stays): a year from
    1900 to 2099, one field 1–12 and the other 1–31, one separator both times, and either slashes,
    with one- or two-digit fields, the last at two digits when the year comes first (`1/5/2026`,
    `12/1/2026`, `(12/15/2026)`, `2026/1/15`, `2026/12/01`), or dashes or dots, with a two-digit
    month and day (`2026-12-15`, `15.12.2026`, `2026.12.15`). `2026/12/1`, `2026-12-1`,
    `2026-1-15`, `1-12-2026` and `1.12.2026` are seven digits and read `[number]`. Any other digits
    beside a date are judged as one number with it: `2026-12-15 555-1234`, `555 2026-12-15 1234`
    and `+1 30 12.15.2026` (the digits of +1 301-215-2026) read `[number]`, `2026-12-15 08:30`
    reads `[number]:30`, and `08:30 2026-12-15` reads `08:[number]`; `2026-12-15T08:30:12Z` stays,
    as the `T` ends the run. When the 200-character cut falls inside a run, that run is never kept
    as a date: one of seven digits or more reads `[number]`, and a shorter one stays as typed
    before the ellipsis (`2026/1/15` cut short can read `2026/1/1…`). The 512-unit read bound is
    stricter (fixed in the housekeeping PR; it had shown a date it landed inside cut short with no
    ellipsis, `12/15/20`): a text the bound cut ends in `…`, and the word the read cut is never
    shown, nor a digit run that reaches into it, so a date the read lands inside is not shown at all
    (`…`). When the read ends on whitespace, a run that reaches its end is judged as cut, since a
    run reads through spaces and what lies past the read could join it: a whole date the read ends
    on reads `[number]…`, and a run of under seven digits stays as typed (`lake 555 123…`), as it
    does at the cut.
    Other shapes that read `[number]`, found in review: a bracketed date before a time
    (`[12/15/2026] 10:45` reads `[number]:45`, the time's hour joining the run); a date in two
    openers (`([2026-12-15])` reads `([number])`, as only one is set aside); a range of years
    (`2019~2026` reads `[number]`, eight digits); single digits each in brackets
    (`[1][2][3][4][5][6][7]` reads `[number]`); and a number with spaces inside its brackets
    (`[ 1234567 ]` reads `[[number] ]`, the closing bracket after a space ending the run). Every
    figure here — the cut, the read and what it is derived from, the seven digits, the word
    backup, the date years, the separators and the two link-head rules — is one knob in
    `STAFF_EXCERPT_SETTINGS`, each pinned by a test, with the read derived from the cut so raising
    one raises the other. (Two other shapes were built and removed: a
    splitter that judged each side of a date alone, and a date-and-hour exception for
    `2026-12-15 08:30`. The review kept finding shapes of each that a phone dials.) The slash shapes
    follow what is known: Android's phone-number finder (libphonenumber) sets aside a slash date
    whose last field has two or four digits; other phones' detectors were not tested. A dashed or
    dotted date such as `2026-12-15` is eight digits, and a phone that treats eight digits as a
    possible number (Android, where eight-digit numbers exist) may offer to dial it: accepted, for
    the sake of reading when something happened.
  - *Chinese and Japanese text.* Sentences ending in `。` or `．`, and one with a Latin filename in
    it, pass through as typed, while `例子。中国` becomes "[link]". One false positive is accepted:
    `ありがとう。みんな。` becomes "[link]", because `みんな` is a registered ending.
  - *A display name made only of angle brackets* (an encoded `>`) is now no name. Brackets are
    dropped from every name, so `<admin>` reads `admin` and can't pass for an address beside the
    real one.
  - *Ties.* An answer filed in the same millisecond its reply was written reads as replied to (the
    rule is a strict `>`). This is accepted: filing and writing are separate mutations, and the
    answer is still in the thread.

**The first-delivery questions above, answered so far:**

- `+` addressing reaches us: `support+dev@` was delivered like any other address.
- The secret's format, and the verifier: three deliveries of three verified.
- Whether `from` carries a display name: no; the name is in `headers.from` (above).
- `authentication.dmarc` for ordinary mail: `pass` for all three, but that's three messages from one
  Gmail sender, which says nothing about how mail in general reads. The chain match stays at "pass
  or unknown" (§5.2), to be revisited at the production cutover or after a few dozen sender domains.
- A quick follow-up's order: the second email, 33 seconds after the first, was filed after it, in
  order, with no hold (its parent had already settled). One sample doesn't show the provider never
  delivers out of order.

Still open: the timestamp tolerance; retry and duplicate behavior after a 2xx (none seen); size
limits; whether a header value arrives as a string or a list (the chain worked, which reads both);
the 404 and 429 shapes and `Retry-After`; whether `cc` and `bcc` entries are strings; an attachment;
and an answer carrying a reply token, the round trip of §9.3's step 7.

**Images, second pass (2026-12-15): the finished cleaner, and what the pipeline keeps of a photo.**
The cleaner was replaced whole by its finished version. What the pipeline and the console changed
to meet it:

- *Refusals.* The cleaner now refuses in six kinds, not four: `unsupported` (an animated PNG or
  WebP, an arithmetic, lossless, hierarchical or 12-bit JPEG, a HEIC sequence) and `croppedContent`
  (a HEIC under 97 pixels wide that hides content in its conformance window) are new. Staff still
  read three plain reasons: `unsupported` is "Not an image we keep", `croppedContent` is "Couldn't
  be cleaned of its hidden details". `whyOfClean` is exhaustive over the kinds, so a new kind fails
  the build.
- *The rule behind a refusal.* Every refusal now names its rule (`detail`, one of about 390 codes in
  core's `IMAGE_CLEAN_DETAILS`). A not-kept row keeps it (`emailImages.detail`) so the rules that
  refuse real mail can be counted. It is checked against core's list at the write, an unlisted one
  is dropped with a warning, and it is never served, listed on the message or shown. It is a
  bounded string, not a union of literals, so a rule the cleaner adds is no migration; the row's
  worst case counts the list's longest code (`CLEAN_DETAIL_BYTES`, 59 bytes; `ROW_MAX.emailImage`
  3,199). The detail is *not* exhaustive at the type level: no detail changes the reason, so a
  400-line table restating core's list would hold only the same three answers. Instead the run
  releases a refusal through one pure step (`notKeptOfRefusal`: the reason from the kind, the code
  checked against core's list), and a test puts all 2,352 pairs (6 kinds × 392 codes) through it:
  for each, the words staff read are the kind's, hold neither the code nor its rule, and the row
  keeps the code.
- *A photo's facts.* The cleaner returns what the file's EXIF claims: when it was taken (the
  camera's clock, `YYYY-MM-DDTHH:MM:SS`, with an offset when the file gives one) and where (GPS).
  Both are the file's claims. A lane names the facts it keeps (`storedFacts`), and core's
  `takenAtToStore` and `positionToStore` are the caller contract. A time is kept only as a real date
  and time from 1980 on that is at most an hour ahead of now on any clock on Earth (a camera that
  missed a daylight-saving change runs an hour fast), with an offset only as a whole number of
  minutes within ±14 h. The offset is either stated or implied by the file's own UTC
  instant, to the quarter hour. A position is kept only inside the globe, with an altitude only
  within −1 km to 100 km. Support keeps `takenAt` and not the position: the founder asked on
  2026-12-14 that neither be thrown away where it needn't be, and support leaves the position out
  because the app keeps a photo's location only on its author's opt-in (D42), which an emailed
  sender hasn't given. That is the founder's decision of 2026-12-15 (D450).
  Keeping `position` would take a founder decision, then four changes: `'position'` in the lane's
  `storedFacts`, `position` back in the attach's `facts` validator (which refuses one today, so a run
  that handed one over fails at the boundary), the person's export listing it, and the privacy
  notice saying so. Only the entry's optional field and the message's worst case are ready for it.
  The run hands the attach only its lane's facts, and the attach checks them again against the
  row's own lane.
- *Where they show.* The served entry carries `takenAt`, never a position or a storage id. The
  console shows it as a second line of the image's facts, on the camera's clock and never converted
  to the viewer's zone (drafts: "Taken 3 Dec 2026, 14:14 (camera's clock, UTC−5)", or "Taken 3 Dec
  2026, 14:14 (camera's clock)"). The export adds `takenAt` beside each kept image's name, type and
  size, as ISO 8601 text (`2026-12-03T14:14:00-05:00`, or the clock alone).
- *Budgets.* The message's worst case counts five kept images with both facts at their widest:
  `ROW_MAX.supportMessage` is 78,827 bytes (was 78,407). At the absolute worst an emailed thread's
  window is cut at 92 messages, not 93. An older ticket's export room after the newest goes from 4
  to 3. The 100-message guarantee holds. `DAY_CAP_READ` 198,338, `CLAIM_READ_MAX` 1,522,631,
  `ATTACH_READ_MAX` 372,503, `IMAGE_ERASE_COST` 52,470, `IMAGE_DELETE_COST` 164,949 bytes.
- *Memory.* The cleaner asks for a 64 MiB runtime with nothing else held, and 10 MiB more for each
  further copy the caller keeps. The keep run holds more than that: the fetch's growing buffer, the
  `Blob` and the upload's copy. `KEEP_IMAGE_WORST_BYTES` counts every step as if nothing were
  collected, 114 MiB; twice that is under the Node action's documented 512 MiB. That is arithmetic
  on constants, which a test checks, not a measurement. The one measurement was taken by hand on
  2026-12-15, with a script that isn't in the repo and that no test reruns: the whole path, on the
  corpus's worst cases in a 24 MiB-heap child, added at most 62.4 MiB of resident memory (the most
  of two runs, one on each side of the cleaner's last round).
- *HEIC.* A cleaned HEIC holds no EXIF; its turn stays in `irot`/`imir`, with `miaf` carried only
  where the source had it. The console's libheif is now tested on the cleaner's output as well as
  its input, at the size the server serves.
- *The privacy notice's draft (§10.4) is owed an amendment, for the founder's call.* It says the
  hidden details are "removed first", which is true of the file. But the message now keeps when a
  photo says it was taken, and the export lists it. A draft, replacing the sentence: "Images you
  attach to an email (photos and screenshots) are kept with your message, with the hidden details
  your device adds (like location) removed first; we keep only the time the photo says it was taken.
  Other attachments aren't kept. Your data export lists those images by name, size and that time but
  doesn't include the files."
- *A delete that keeps failing is owed an escalation.* A night of only failed deletes records no
  run, in all three photo and image sweeps (orphan photos, removed photos, emailed images): a failed
  delete isn't a change, or a file that never deletes would make every night a run that "worked".
  Its count rides the chain into the run a later pass opens. An escalation for a delete that keeps
  failing is owed.

Found while the housekeeping PR was built, 2026-12-16:

- *An excerpt the read bound cut now says so.* `staffExcerpt` reads at most `read` units (512, now
  derived from the cut, the host maximum and a headroom), so a text longer than that was judged on
  a cut tail: a date the bound split read as an unknown run, and a short result showed without the
  ellipsis that says more followed. A read-cut result now ends in `…`. A date ending exactly at the
  read's edge reads `[number]…`, the safe side. Every knob is in `STAFF_EXCERPT_SETTINGS`, pinned by
  a test; the property that held is now "the excerpt of a long text equals the excerpt of its first
  `read + 2` units and any tail".
- *The read's headroom was carrying safety it couldn't promise.* The read was sized so that a host
  the cut could show part of would always be read whole, given that cleaning removes at most 60
  units ahead of the cut; nothing enforced that. 120 line breaks before a 253-unit host brought the
  read's cut into view, and 49 units of the host showed where the same text without the breaks read
  `[link]`. The word the read cut is now dropped, and a digit run reaching into it goes with it, so
  nothing shown is a piece of something that would have been removed, however much cleaning took;
  the headroom sizes only how much shows. The property is restated for any amount removed (runs of
  whitespace and unseen characters each up to the whole read, at the shipped values, the cut raised,
  and a read far short of the derived one). Three pins changed on purpose: `12/15/20…` is now `…`,
  a 512-unit `zzz….com3` is now `…` (it was `[link]…`), and a read cut inside `more` after a date
  reads `2026/12/15…`.
- *Account deletion left mail it should have erased.* Mail from the account's address with no ticket
  (set aside at the door, still waiting on its fetch) and an answer filed on someone else's ticket
  outlived the account. The erase stage now deletes them by address (§10.3).
- *One erase of a ticket.* `lib/supportThread.eraseTicket` is the only way a ticket, its messages,
  their images and its ledger rows go; `packages/guards`' `ticketDeleters` holds every deleter of a
  ticket to it. The dev seed's `dropTicket` and `sweepPeople` delete their own way and keep ledger
  rows; the guard names them, and why (seeded tickets have no ledger rows).
- *An Inbox link's prefix was looked up on a plain object.* `itemOfRef` read the prefix table with
  `[]`, so a link starting `constructor:` or `__proto__:` threw a TypeError rather than naming no
  item. It is a `Map` now, tested with the prototype's names.
- *A backfilled ticket sorts where a live one does.* The Support lane orders by its rank key, the
  ticket's filing time, and `supportWaitingBackfill` files through the same refresh a live answer
  does; only the row's shown activity time can lag.

**What the housekeeping PR's second part found, 2026-12-16 (B06-7b).** Built on the governor's
recommended answers to the founder's questions A to E, each behind one seam so a different answer is
a small edit. The founder answered on 2026-12-16: A, C and E as built; D's notice wordings with one
phrase changed and both practice sentences kept; B rebuilt to his option (c) with an addition
(below, "The erase, rebuilt"); F, the safety staff email keeps the filer's display name, as the code
always had it (nothing built; D441 corrected, where it had said username); G, the CI's wall time,
stops at about 9.7 minutes with no follow-up PR, and a faster harness for the Convex shard is
optional and unscheduled (built 2026-12-31, D619, at this section's end); H, a legal hold on a
support conversation, is decided and comes next as its own PR (below).

**Coming next: a legal hold on a support conversation (the founder's answer to H, 2026-12-16).** Not
built on this branch; its own PR, which takes the next free decision number. An admin can mark a
support conversation as kept for a legal reason, with a note, audit-logged; the July clear skips it;
*Erase this conversation* refuses it until an admin lifts the hold; and a held conversation survives
the person's account deletion, with the privacy notice saying so.

**Built (2026-12-16), its own PR after 7b, on the founder's answers L1 to L8 (D458).** What the build
found, against the read-only scoping pass:
- *The decision number.* The scoping's D456 was taken by an open B01 PR, and D457 by another; the
  hold is D458.
- *Why the doors read at the index.* `erasePass` and the account erase delete as they read and carry
  no cursor, so a held ticket read and skipped would be read again first on every pass: the stage
  would never converge. Every erase door reads through `erasableFromEmail` / `erasableOfClerkUser`
  (`by_from_email_hold_created`, `by_clerk_user_hold_created`, `eq` on the hold's absence, the
  precedent `notifications.ts`'s `parkedAt`). The account erase first stamps each `held` ticket its
  doors would reach `accountGone`, which moves it out of the `held` range that read it, so that read
  converges too; it is counted as `kept` on the stage's record. Proven at the worst address on a
  throwaway backend (the PR's body).
- *The note lives off the ticket.* `supportLegalHolds`, so `ROW_MAX.supportTicket`, which every
  ticket read charges, doesn't grow; a new `ROW_MAX.supportLegalHold` charges the record's reads.
- *A half-erased ticket can't be held.* The account erase's pass that stopped part-way through a
  ticket left it unmarked; it is now marked as being erased (`markUnfinished`, as the July clear's
  was), and a hold refuses a ticket being erased. A side effect: an account erase's half-erased
  ticket now leaves its Inbox item at the pass that stopped, not the pass that finished it.
- *Mail and replies past the account.* The token lookup and the chain match read a closed record as
  a conversation no longer here, as they read one being erased; a reply still settling when the
  account went is failed at its claim and never sent.
- *The ledger.* The account erase still takes the address's ledger rows, a held conversation's among
  them (they record its mail; L1 keeps the conversation). An address's Erase leaves a held sibling's
  rows with it, as it does any conversation outside its set.
- *What stays undecided, recorded.* A held emailed conversation from an address the account never
  went by isn't stamped (nothing links it to the account): its lift puts it back under the usual
  rules rather than erasing it. The six-year keep and the notice's sentence want a legal read before
  production.
- *What the independent review changed.* The notice's last sentence now says the record keeps who
  the conversation was with (the note may name them) and that the staff log keeps who placed and
  lifted a hold, and when, for good, never the reason. A re-driven account deletion kept the erase
  stage's `kept` at zero (opening the record clears every stage's `kept`, and a held ticket is stamped
  once): that stage's `kept` now sums across a re-drive, as `deleted` does. Machinery's list read
  every hold newest-placed first to 50, so a standing hold could drop off behind fifty newer lifted
  records: it now reads the standing ones and the most recently lifted separately, each to 50
  (`by_lifted_at`), in two sections, each "50+" past its own bound. The panel's byline says "a former
  staffer" for a placer no longer here.
- *Known limits, recorded, not built.* A reply refused on a closed record reads to staff as a reply
  with no address to send to. An image still being fetched when the account erase stamps its
  conversation is stored afterward, into the kept conversation. A new account on the same address can
  show as the account hint on an old closed conversation. A hold placed after an address's Erase was
  pressed, on a conversation past the press's bound, is honored (the conversation stays) but isn't in
  that Erase's history line.

- *One appeal rule (D455).* `lib/supportAppeal.appealOf` is D438's definition, read at view time and
  never stored. The Appeals lane reads each waiting status by each door to 50 (`by_status_category`
  for `account`, and the new `by_status_origin_auth` for emailed tickets whose check passed), every
  read weighed within what the lane's two reads were charged before email joined it. A person's record
  had its own rule (every open `account` ticket, whatever the standing, and never an email); it now
  reads its app tickets and the emailed tickets from the account's `emailKey`, to 50 each, through the
  lane's seam, and marks the emailed ones "By email". An active person's account question is no longer
  drawn as an appeal on their page; it is in the Support lane, where it always was, and nothing counted
  it from the page.
- *The July clear (D434, amended).* `supportClear`, daily at 06:35 UTC: one `.paginate()` an execution
  over `by_status_resolved_at` (`eq` on `resolved`, both bounds on `resolvedAt`), 25 tickets a page,
  at most 200 rows deleted a pass, inside the erase's read budget. It keeps every open ticket, every
  held appeal (counted `held`, the cursor moving past a page of them), and everything resolved on or
  after the cutoff. A ticket the budget ran out on is finished before the cursor moves. Proven on a
  throwaway backend: 28 held appeals (a full page and three past it) before the worst ticket (50
  replies and 50 answers at their caps, five kept images) and four more; five passes erased five and
  held 28, leaving no message, ledger row or image of the five.
- *The ruler.* The Retention ruler's row is "Resolved support tickets", gone for good at the season's
  end; its help says open conversations are never touched and the clear also finishes a stopped erase.
  "Tickets resolved before 1 June" is the wording that fits the phone, on the founder's list.
- *The erase (D453).* `lib/supportErase.eraseSetOf` is the rule the confirm, the press and each pass
  ask. The press marks up to 50 conversations `erasingAt` (its time) and leaves their Inbox items in
  the same write; each pass marks the next 50 ahead of deleting at most 200 rows through
  `eraseTicket`. A marked conversation refuses staff writes (coded `support_conversation_erasing`),
  files mail aimed at it as mail to a gone conversation, is left out of the Appeals lane, a person's
  record and the hourly email, and a reply still settling on it is failed as one whose ticket vanished
  rather than sent. Proven at the worst address (60 conversations, the worst with 50 replies and 50
  answers at their caps, 4,000 ticketless ledger rows, 457 messages, 8 images): two admins pressing
  at once both landed, a third press on a marked one was refused as gone, and afterwards only the
  other address's ticket and ledger row were left; the worst address took 34 chain passes. A failed
  sender check's press took its one conversation of four.
- *A stopped press is finished daily.* The clear's tick looks for a ticket still marked an hour after
  its press and, if there is one, schedules a stray chain of its own, each page a nested transaction:
  a page that throws is rolled back alone, the tick's run is marked failed with "Finishing an erase
  that stopped part-way failed and was rolled back; the next run tries again: …", Health reads the
  clear *retrying* (amber), and the July work goes on. Proven: a press stopped after one pass (29
  deleted, 51 marked) was untouched within the hour and finished an hour on (51 in 10 passes); a
  poisoned stray failed day 1 and day 2 beside a July ticket that went on day 1, and finished (2) on
  day 3 once cured, Health back to ok.
- *Three notes about a dead address chain.* Its unmarked tail stays as ordinary conversations (never
  hidden, a new press takes them); its ticketless ledger rows are left to the 30-day purge; and the
  address isn't recorded on the marks, so the daily finish takes the marked tickets only.
- *Two ledger limits of an address press, by design.* An address's ledger rows that belong to someone
  else's conversation, which survives the press (an answer from the address filed on another
  person's ticket), stay until the 30-day purge. And a row received before the press but written
  behind a pass's ledger cursor is left to the 30-day purge too: the same class of limit as mail that
  arrives after the account erase's stage has run.
- *The erase, rebuilt to the founder's rule (D453, 2026-12-16).* He chose one conversation a press
  over the built whole-address press, and added: "erasing an open ticket or a held appeal... should
  require additional confirmation from the staff member that it's intentional (and we should record
  in the blame log who did it) but it should probably be possible". As built:
  - `erase` takes `includeAddress`, `confirmOpen` and `confirmHeldAppeal`, all optional. With none,
    the set is the conversation pressed. `includeAddress` on a ticket that isn't emailed with a passed
    check is refused before any read (`support_erase_address_unconfirmed`); the set is then the
    address's, exactly the built (b) set.
  - Before marking anything, the press reads the set as the passes will (`pressCheckOf`: the one
    pressed, and for the address at most 51 of its conversations through `ticketsFromEmail`, inside a
    budget of 52 worst tickets) and asks each whether it is open and whether the July clear holds it
    (`heldByTheClear`, which `supportClear` now asks too; the address's holders are read once, at most
    two profiles, and an app ticket's filer, one). A condition without its flag refuses the whole press
    (`support_erase_changed`), so a reopen or a suspension since the confirm is caught. If the read
    came back full, both flags are required outright.
  - Choices the rule didn't settle, each taken the safer way: the kept-appeal question is asked of an
    open ticket too, not only a resolved one the clear would reach; a read that comes back with exactly
    51 is treated as past the bound even if nothing lies beyond it; a ticket an earlier press is
    already erasing counts toward neither condition (it goes either way); and the kit's armed action
    disarms when the address box changes, so a second press never erases more than the first was shown.
  - The audit row's metadata: `scope` (`one` or `address`), `conversations`, `capped`, `pressedOpen`,
    `pressedHeldAppeal`, and for the address `othersOpen` and `othersHeldAppeals`, or
    `othersBeyondBound`. History, a person's feed and the Overview say it in words
    (`shell/actionLabels.eraseWords`); a row from before reads as the plain verb.
  - An address press that read the whole address (`withinBound`: 50 or fewer conversations, the
    pressed one included) carries `markedOnly`: its passes take only marked conversations, read by
    the press's millisecond (`by_erasing_at`), and mark nothing more. That read isn't filtered by
    address, so it also takes a ticket marked in the same millisecond by another press or by the
    July clear part-way through it, which is harmless: only an erase writes `erasingAt`, so each such
    ticket is already being erased, and the end state comes out exact (a ticket two erases share is
    counted by the one that deletes it). So mail whose filing began before the press but committed
    after it, without touching anything the press wrote, survives with its ledger rows rather than
    going unchecked (found by the independent review). Past the bound, the passes take the tail as
    before. The daily stray chain is unchanged.
  - Proven on a throwaway local backend, read whole: 40 conversations from one address whose check
    passed (20 open, 20 resolved, its one account banned, so all 40 kept appeals), 4,000 of its
    ledger rows (480 threaded, 3,520 ticketless), and another person's ticket and row. The scope read
    39 others, not capped, 20 open, 39 kept; the address with only one yes was refused, nothing
    marked; with both, 40 conversations. Late mail (an open ticket dated a millisecond before the
    press, with its own row) was filed between passes, once with 19 conversations still marked and
    once in the ticketless-row stretch: each time the chain drained in 30 passes (3.0 s and 3.8 s),
    nothing failed, nothing stayed marked, the 40 and all 3,520 ticketless rows went, and the late
    ticket, its row and the other person's stayed. The late one, Erased alone, needed both yeses (it
    is a kept appeal too) and went. The same press with its chain dead after one pass (152 deleted,
    30 left marked) was left alone within the hour and finished an hour on, 30 in three stray passes;
    its 3,520 ticketless rows stay for the 30-day purge.
  - The confirm (`TicketErase`): title and body as before; an unticked box to add the address's
    others, with a sub-line when some are open or kept; a required box for each condition in what is
    selected; the action off until each is ticked. Changing the address box unticks every yes, so a
    yes for one conversation never carries to the others (found by the independent review).
  - Proven on a throwaway local backend at the worst address (60 conversations, the worst at its caps,
    4,004 of the address's ledger rows, its one account banned so every conversation was open and a
    kept appeal, plus another address's ticket and row): pressed with no yes, with the open yes only,
    and for the address with the open yes only, each was refused and nothing was marked; with both,
    one press took the worst alone (60 tickets and 4,002 rows left, the address's others untouched);
    then the address with both yeses from another of its conversations took the rest (50+ said), and
    only the other address's ticket and row were left.
- *The bounce line (D454).* `fileOnTicket` stamps `lastBounceAt` when a bounce of our reply is filed;
  `lib/supportWaiting.bouncedAt` reads it against the newest sent reply, and the row says "Our reply
  bounced · 2 h ago". It never waits. It can't tell which reply bounced, and a legacy bounce has no
  stamp.
- *A conversation the July clear only partly erased is marked (D434, found by Greptile on #264).* A
  conversation too large for one pass had some messages deleted and was left unmarked until the
  next pass; an answer or a bounce by its token or chain could join it in between, a person's
  answer reopened it, and the next pass, which reads only resolved tickets, never came back: a live
  conversation with the start of its history gone. Now the pass that stops part-way through one
  marks it in the same transaction (`lib/supportThread.markUnfinished`: `erasingAt` at the run's
  clock, its Inbox item left), so mail aimed at it opens a new conversation, nothing holds it as an
  appeal, no staff write or Erase reaches it, and the next pass (or, if the chain dies, the next
  day's run, or the stray finish after its hour) finishes it, counted once as erased. One ticket
  write and one Inbox leave on a pass that stops mid-conversation. Account deletion's stage has the
  same partial state but not the harm: its doors read a person's tickets whatever their status, so
  the next pass takes the reopened ticket and what joined it; and an admin's Erase marks before it
  deletes. The admin Erase's dead-chain test had aimed its mail at a malformed token, which the
  inbound path rejects before any lookup; it now uses a well-formed one. Re-proven on a throwaway
  local backend (28 held appeals, then the worst ticket, then four more): five passes as before,
  five erased and 28 held, the worst marked from the pass that started it to the one that deleted
  it, nothing failed and nothing left marked.
- *A resolved ticket is always stamped.* A guard (`ticketResolvedStamp`) holds every write of a
  resolved support ticket to stamping `resolvedAt` in the same write, since the clear reads nothing
  else; a behavioral test resolves a ticket every way the code can.
- *The schema, all additive, no backfill:* `supportTickets.lastBounceAt` and `erasingAt` (optional),
  and the indexes `by_status_origin_auth` and `by_erasing_at` (read with both bounds, never bare).
- *The review rounds.* Two must-fixes: a press whose chain stopped left its conversations hidden for
  good (now finished daily, in a chain that can't sink the July work), and an unconfirmed sender's
  press reached the whole address (now that conversation alone, said in the confirm). Should-fixes:
  mail and staff writes on a marked conversation, the press taking only what existed at it, a second
  press refused, a settling reply never sent, the hourly email skipping a marked conversation, an
  address press leaving another conversation's ledger rows alone, and the resolved stamp guarded.

**What the housekeeping PR's third part found, 2026-12-16 (B06-7c).** The narrow of
`notificationPrefs.supportEmailReceived`, on its own. It is the last step of the toggle's widen,
deploy, backfill and narrow, done as `moderatorDecision`'s was in B01-5d; it does not close the phase,
since the legal hold above comes after it.

- *The schema.* `notificationPrefs` is `boolFlags(NOTIFICATION_PREF_KEYS)` whole again; the
  `SettledPrefKey` filter and the rollout comment are gone.
- *The precondition.* A deployment refuses the narrowed schema while any profile lacks the key, so
  each deployment's `supportAccountBackfill:countUnfinished` reads `unfinished: 0`, on the build it
  already runs, before this one deploys there. Production has never been initialized and starts
  empty with the key required, so only dev needs it, and dev met it on 2026-12-16: on `a154e2b5b`,
  its `countUnfinished` read `scanned: 23, unfinished: 0, tooLarge: 0` with no backfill chain running
  (and `supportWaitingBackfill:countUnfinished` read `unfinished: 0, countDrift: 0`). Proven on a
  throwaway anonymous local backend:
  main's schema pushed, three profiles imported (two without the toggle), the narrowed push refused
  with "Object is missing the required field `supportEmailReceived`" at `.notificationPrefs`; main's
  backfill then filled two toggles and keyed two addresses, `countUnfinished` read 0, and the
  narrowed push succeeded, its `_generated` unchanged.
- *An older client.* A phone build older than the backend never sends the key: its settings save one
  toggle at a time. `setNotificationPrefs` takes a partial patch (`partialBoolFlags`) and merges it
  onto the stored full set, so such a save is neither refused nor able to store a row without the key.
  No other mutation writes the toggles from a client's arguments: a new profile takes
  `newProfileDefaults`, and the seed builds its fake people's from core's keys. Tested, with the
  schema's own refusal of a row without the key.
- *What tolerated the key's absence.* The notice's gate and the web's and the phone's switches read it
  as the boolean it now always is. `recipientWants` still reads `=== true` and the seed's
  `prefsDrifted` still sees a missing key, as after `moderatorDecision`'s narrow: both are generic over
  every key and cost nothing.
- *The backfill stays, smaller.* `supportAccountBackfill` keeps its `emailKey` half: that key stays
  optional for good, so the module is its record and `countUnfinished` the check a deployment can still
  run, as `photoRollout` stayed after its narrow. The toggle's half (its fill, the seed's off, the
  `prefsFilled` count) is gone, since no stored row can lack the key. A backfill chain must not be
  mid-run when the narrow deploys: its next page would carry the old totals.
- *The fixtures.* One line, `supportEmailReceived: false`, beside each full prefs literal's
  `moderatorDecision` (263 lines in 252 files); false is what each test read before.

**What the follow-ups found, 2026-12-16 (after #270).** Two things the dev sign-in break of
2026-12-16 taught, built in one PR on the founder's ask:

- *A sign-in Convex refuses no longer reads as a new account.* Dev's Convex had a placeholder Clerk
  issuer, so it refused every token; Clerk still said "signed in", `profiles.current` answered as
  nobody, and the shared entry rule sent existing people to *Create your account*. The rule now takes
  what Convex says about the sign-in (core's `readConvexSignIn`) and answers `signInFailed` for a
  refused session — a screen with *Try again* and *Sign out* in both apps, one Sentry event each time
  it opens — and a null profile means "no row" only once Convex has confirmed the session. Read
  against Convex 1.50's own source, and tested against its real provider with a stand-in client:
  - *A fresh load* reports loading until the server confirms; Clerk loading resets it to loading.
  - *A token refresh* keeps `isAuthenticated` true (it flags `isRefreshing`) and only drops it when
    Convex gives up, so a loaded app is never swapped for the screen; while Convex settles, a profile
    already in hand routes as it did.
  - *An in-app sign-in or sign-up* is the trap: the provider keeps the last sign-out's `false` until
    the server answers, which is a refusal's exact shape. Each app's `useAuthForConvex` (handed to
    `ConvexProviderWithClerk`) reports Clerk as loading for one render at each new session, so Convex
    starts from loading; the same switch is how *Try again* asks for a new token, with no reload.
  - *Offline*, Convex re-asks Clerk for a token about every minute, gets none, and reports the session
    failed. A "no" therefore counts only with the socket up, and a first one gets a quiet retry (a
    laptop waking reconnects before a fresh token is asked for); offline at start stays the existing
    offline hold. Before this, a long enough sleep could also have ended on *Create your account*.
  - *A sign-out* is Clerk's to answer, and the receipt hold keeps its precedence over a refusal.
  - *What a refusal looks like on the wire*, recorded against dev (the coordinator's review) and on a
    throwaway anonymous local backend with made-up tokens: a token the backend won't take gets no
    `AuthError` and no answer at all. The backend closes the socket with 1006, no message, 40–200 ms
    after each `Authenticate`; the client reconnects on its backoff (dev: after about 1.3, 1.7, 5.4,
    10.8, 20.8 and 15.7 s) and sends the token again, for good; Convex's `onChange` never fires, so
    `useConvexAuth` stays `isLoading: true`. The first build read that as `settling` and would have
    held the splash forever. So the read also counts the socket's drops since the attempt (or retry)
    began, while Convex hasn't confirmed, from the client's own connection state (`connectionCount`
    and up/down, never elapsed time), and calls the fourth a refusal
    (`CONVEX_SILENT_DROPS_BEFORE_REFUSED` in core says why four: the first screen shows about 9–11 s
    in). After a press of *Try again* one drop is enough (`CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN`):
    Convex's backoff isn't reset by a retry (about 8, 16, 16, 16 s), so four more would hold the
    splash for about a minute, and the backend has already shown the pattern. The gate's quiet retry
    keeps the count of four. A confirmation drops the count, so drops over a long healthy session
    never add up to the screen. Offline, or on one slow connection, the count stays at 0; the drop
    path takes no quiet retry, since the drops already were the retries. A link that drops four
    times before its first answer may see the screen; it leaves by itself the moment Convex
    confirms. A token Clerk can't give (none at all) is the other shape:
    Convex reports `false` at once and the socket then opens, so the "no" and its quiet retry apply.
  - *Why dev offered Create your account*, reproduced on a local backend: `profiles.current` is
    subscribed on the socket, which opens before the provider's `setAuth` has a token to send. The
    query went out at 30 ms on the first open and the server answered it as nobody (`null`) at 57 ms;
    the token went out at 1.5 s and the socket dropped then and four more times, with no answer, and
    the `null` was never replaced. Sent the other way round (token first), the query is never
    answered at all. The old rule read that standing `null` as "no row". Now a null counts only once
    Convex confirms, and the drops end on the failure screen; a hook test replays the sequence.
- *Offline codegen can't reach a real deployment.* CI's four codegen lines, copied by hand into a
  folder holding dev's `.env.local`, are what wrote the placeholder issuer to dev. `pnpm
  codegen:check` (`packages/convex/scripts/codegen-check.mjs`) is now the only way to run them, and
  CI calls it: it refuses before any `convex` command if an env file or the environment could aim
  the CLI at a real deployment, or if an env-file line mentioning one of those variables isn't a
  plain assignment it can read; checks again after `init`; and stops before the push unless
  `env set` says it wrote to an anonymous one. "Anonymous" is the CLI's own rule (the name after the
  last `:` starts with `anonymous-`, the type isn't `prod`, `dev` or `preview`), since the review
  found `anonymous:<real name>` reaches the real deployment; `local:` is refused too. It removes
  the `.env.local`, `.convex/` and `convex/tsconfig.json` it created, and never deletes what was
  there first; a `.env.local` that was there first must name an anonymous deployment, since `init`
  writes into it. A guard holds that CI runs it and nothing else sets the issuer raw.

**What the split into 19 jobs found, 2026-12-31 (D619).** A green pull request run was 8 to 10 minutes
when nothing else was running, and used about 87 minutes of runners. Three runs of this branch by hand:
7.0 minutes, then 6.0 (each with one failing test, fixed since), then, with Convex in five shards, one
that shared the 20 runners with two pull requests and took 8.1, though no job in it ran past 5 minutes.
Alone it would have been about 5½. Each used 65 to 69 minutes of runners.

- *Counting coverage was the largest cost.* V8 counts every line the process runs, so a suite that scans
  tables or loops over geometry pays for code nobody is measuring. Istanbul gave the same totals to 0.2
  points. The stories got slower under it and nothing else got faster, so those stay on V8.
- *The slowest test was the harness, not the test.* `convex-test` tries every row against every bound.
  Passing over a row whose plain value differs took `geoNearDenseBox` from 304 seconds on the runner to
  38, Istanbul's share included. `harnessIndexReads.test.ts` checks the shortcut against reads it
  doesn't touch.
- *Istanbul writes its counters into a function's text.* `scanTag.test.ts` read `scanTag.toString()`,
  so it reads the source file now.
- *What's left is the runners.* The same shard took 170 seconds on one and 290 on another. More shards
  don't help past 20 jobs, and two pull requests at once wait for each other whatever the split.

---

## §13 — Draft roadmap entry

Pasted into `07-roadmap.md` by #246, after Phase B05; the roadmap's copy is the live one and has
moved on since (build started 2026-12-14). What follows is the draft as scoped.

```markdown
## Phase B06 — One support lane: email in, replies threaded, and a Feedback button
⚪ **Scoped** 2026-12-13 · [plan](./phases/B06-support-email-and-feedback.md)

Every way of reaching the people who run Gli lands in the Inbox's Support lane, so no question sits
in a personal mailbox. Email to the support address arrives through Resend Inbound as a signed
webhook, is fetched as plain text, and becomes a ticket even when the sender has no account; a
sender's address is treated as a hint and never as an identity. Staff replies carry a per-ticket
reply address, so the person's answer joins the same ticket instead of opening another. A Feedback
button in the skater web app files into the same lane through the existing ticket path. An
auto-reply or a bounce never opens a ticket, Gli never answers an email by itself, and every conversation is
cleared out at the July season switchover. *A skater, or anyone, writes in by email or from the app, and
any staff member answers from one place.*

#### Owed
- The founder's answers to the plan's §12 questions before the first PR cuts
- Resend receiving turned on for the domain, its MX record in DNS, the webhook endpoint and its secret per deployment (the plan's §9.3)
- `SUPPORT_FROM_EMAIL` on dev, still owed from B01 (backlog row In1), and one real reply sent end to end
- A board for the Feedback button and its dialog
- The privacy notice's three changes (the plan's §10.4), landing with the PR that turns email on
```

---

## §14 — Tests that land with it

Vitest for logic, `fast-check` where a mistake is a security or safety bug, `convex-test` for
functions. Target is 100%; the only lines proposed as not worth a test are the route's two
`console.warn` branches for an unverifiable request, which the verifier's own tests already cover.

**Property tests (`fast-check`)**

- `inboundClass`: any header set with an automated marker is never classed as a person, whatever
  else it holds; header names match case-insensitively; arbitrary junk never throws.
- The header builder (§5.1): for any subject, name or message id, no CR, LF or control character
  reaches a header value, and every value is inside its cap.
- `emailText`: never throws on arbitrary strings; output never exceeds the cap; output contains no
  `<script` or `<style` content; idempotent on plain text.
- The token: `parse(format(token)) === token`; a token never parses out of an address on another
  domain or with a different local part; arbitrary local parts never throw.
- `inboundRoute`: an email is routed to support only when one of its recipient fields holds the
  configured address, bare or tagged, compared case-insensitively.
- `splitQuoted` and the cut: the new text is never cut while quoted text remains.

**Convex tests**

- The webhook: a good signature, a bad one, a stale timestamp, an unset secret, a malformed secret,
  a non-`email.received` event, a recipient that is not support (nothing stored).
- Idempotency: the same `email_id` delivered twice files one ticket; a delivery that arrives while
  the first is still `pending` schedules nothing new.
- The ingest: text preferred; HTML-only derived; empty dropped; over-cap cut with the flag; an
  oversized response filed from metadata; a failed fetch retried by its watch and then dropped with
  one staff alert.
- Threading: every row of §5.3's table; the chain match with and without the sender check; an
  auto-reply that does not reopen; a bounce that does.
- Caps: each row of §6.2 at the cap and one past it.
- The not-sparse indexes: an app ticket (no `fromEmail`, no `threadToken`) is never returned by
  either lookup, and the retention range never touches an open ticket or one with no `resolvedAt`.
- The sender hint: a match appears in the view and sets no `userId`; the export of the matched
  account does not contain the email; the People counts do not move.
- Replies: an emailed ticket's reply goes to `fromEmail`; with the inbound variable set the reply-to
  is the tagged address and the footer is the new one; unset, both are today's.
- Erasure: account deletion removes emailed tickets from the account's address; the erase verb
  removes ticket, messages, ledger rows and item and leaves an audit row with no address; it takes
  the conversation pressed unless the address is asked for on a confirmed sender, refuses the
  address anywhere else, and refuses an open conversation or a kept appeal it wasn't told yes to,
  a reopen or a suspension since the confirm included; the
  July erase takes a resolved ticket quiet since before 1 June and leaves an open one, and one
  active on or after 1 June, in bounded batches; a held appeal (§10.2) is left, and goes the July
  after the ban or suspension lifts.
- Matching: an address that differs only in case matches (`emailKey`); an account with no mirrored
  address never does; every writer of `profiles.email` writes the copy, and the backfill fills it.
- The appeal definition: an app `account` ticket from a suspended or banned filer and an emailed
  ticket from such an account's address with a passed sender check are both appeals, in the lane
  and in the hold; a failed or missing sender check is neither.
- The in-app notice: sent for a new emailed ticket on a matched address with a passed check, never
  for an answer in a thread, never pushed or emailed, and not sent with the toggle off.
- Permissions: a moderator reads and answers (Q1); a skater and a signed-out caller get
  nothing; only an admin erases.
- Feedback: the new category files, counts against the shared cap, carries `route` and `viewport`,
  and refuses an anonymous caller.

**Web tests**

- The Feedback dialog: empty disabled, sending, sent, the cap's toast, the failure's toast; the
  hazard line only on a lake page; stories for each state.
- The Ticket handler: an emailed ticket's head (address, sender-check line, account hint), dropped
  attachments, folded quotes, an inbound message, the different-address flag, the bounce line, the
  automated-sender warning over the reply box. Body text renders as text: a story with a URL and an
  `<img>` in the body shows both as characters.

**Guards that must stay green:** `credentialsRegister`, `dataModelRegister`, `capabilityGates`,
`auditWriters`, `inboxReads`, `inboxWriters`, `staffMailKinds`, `consoleTextCaps`, `storyRefusals`,
`termsDocument`, `roadmapShape`, `planConventions`, `planSections`.

---

## §15 — Slicing, and the cut that ships before launch

**As built (2026-12-14).** Seven PRs, B06-1 to B06-7, each closed on its own branch before the next
opens. The plan's B06-2 (email in and answers back, below as first scoped) came to about 9,500 lines
on the server alone, so it was cut at the review boundaries that exist, contract / receive / answer /
console, to keep each PR under about 5,000 lines. The numbers after it moved: what §12 and older
lines call B06-3 (images) is now B06-6, and B06-4 (housekeeping) is now B06-7.

- **B06-1 — Feedback and the lane** (PR #247). The `feedback` category and its facet, the two
  context fields, moderators in the lane (Q1), the dialog, the About page's email line, the hourly
  staff email (Q4).
- **B06-2 — The contract.** Core's pure email functions (caps, addresses, the token and routing,
  the classifier, HTML as text, the quoted tail, the opening excerpt), the widened `supportTickets`
  and `supportMessages`, the `supportInbound` ledger, `profiles.emailKey`, the typed lookups, and the
  model ruling (D440).
- **B06-3 — Email in, and the read budgets.** The route and its verifier, routing, accept, the fetch
  and its watch, filing and threading (the token, then the chain match), the caps (with D440's
  full-thread rule), the automatic reopen, the ledger's purge; and the support queue's counts
  (Keeping up, the day and depth rollups) reading each ticket's Inbox item instead of the ticket
  (§12.4).
- **B06-4 — Answers out.** The reply's address, reply-to, headers and footer, account matching by
  address (`emailKey`: widen, deploy, backfill), the in-app notice (§6.1), account deletion's erase
  by address, and the export's emailed answers (D439).
- **B06-5 — The console** (PR #252). The Ticket handler's emailed states (the head, the sender-check
  line, the account hint, the inbound message, dropped attachments, folded quotes, the bounce and
  automated lines). The privacy notice (§10.4) did not land with it and is still owed.
- **B06-5a — The first live emails** (PR #255). What the first real deliveries on dev showed: a
  sender's name and subject read as Resend sends them, an answer that shows in the Inbox, the lane's
  waiting count (with `supportWaitingBackfill`), and the cleaned excerpt in staff email (D441).
- **B06-6 — Images on email** (the Q7 ruling), in three PRs. **6a** (PR #257): the image cleaner,
  carried in whole — JPEG, PNG, WebP and HEIC rebuilt around their pictures and checked by a second
  reader, with its caps, attack corpus and fuzz seed. **6b** (PR #258): the pipeline — fetched,
  cleaned, stored, served to staff, erased and exported. **6c** (PR #259): the console — each image
  at rest until asked, fetched with the staffer's own sign-in, HEIC converted in a worker, drawn
  upright, and deletable where allowed.
- **B06-7 — Housekeeping**, in three PRs, cut where the founder's answers begin to matter. Planned
  as the July erase, the erase verb, the ledger's inbound count, `docs/account-deletion.md` and the
  one definition of an appeal (§4, D438); the inbound count was built by #261 instead (§7 item 3).
  **7a**, what no answer changes: the excerpt's knobs in one settings block, with its read-cut fix and
  the word the read cut dropped; one shared erase of a ticket, guarded; the ledger's rows by address
  at account deletion, and what a row holds and the limits that remain in
  `docs/account-deletion.md`; `itemOfRef`'s prefix lookup; #259's small console fixes, and the image
  tiles' focus and live region from review; comment and doc corrections (PR #263). **7b**, built on
  the governor's recommended answers to the founder's questions A to E, which he confirmed on
  2026-12-16 except B, where he chose one conversation a press with the address opt-in and an open
  conversation or kept appeal erased only on a confirmation (D453):
  one appeal rule on the lane, the record and the hold (D455); the July clear (D434); the admin's erase
  and the daily finish of a stopped one (D453); the bounce's row (D454); and the privacy notice's
  support paragraphs, re-pinned (§10.4). **7c**, the narrow of `supportEmailReceived`, on its own
  (§12.4, "the housekeeping PR's third part"). A legal hold on a support conversation, decided by
  the founder on 2026-12-16, is its own PR after 7c, and it closes the phase (§12.4, "Coming next",
  and "Built"; D458): the hold's contract, the erase doors and the backstop, the verbs and the closed
  record, the console, and the notice.

**The smallest cut that is safe to launch on:** B06-1 to B06-5. Together they are the whole brief.
Images and housekeeping can follow launch: until images land every attachment is listed and none
kept, nothing reaches the July erase before 1 July 2027, and an erasure request can be done by hand
until the verb exists; both are written into the roadmap entry's Owed when B06-5 merges. (As built,
images landed in B06-6 and the verb in B06-7b, so neither is owed; the notice is the one thing that
must be final before production receives mail.)

**If two weeks gets tight,** the order to shed is: the chain match (§5.2 step 2) first, then the
folded quotes, then the hourly alert (Resend is on Pro, so there is no daily cap for it to guard).
Not sheddable: signature verification, idempotency, the classifier, the caps, the sender rule in §4,
and the privacy notice.

**Before email is turned on:** `convex dev --once` is not run while a campaign is live; the widen
(B06-2) deploys before anything writes the new shapes (B06-3); `SUPPORT_INBOUND_EMAIL` stays unset
on a deployment until the code that reads it is there; one real email goes through the whole loop
on dev (§9.3 step 7) once answers go out (B06-4); and production receives nothing before the
privacy notice lands (B06-5). On a deployment's first deploy of B06-3, the Inbox's backfill runs
before any day backfill of the analytics rollups, or the past support days that replay are saved
as not recorded (§12.4).

**As first scoped (2026-12-14), kept as the record:**

Four PRs, B06-1 to B06-4, each closed on its own branch before the next opens, cut from
`origin/main` — five if B06-2 splits, which was then expected.

- **B06-1 — The Feedback button, and moderators in the lane.** Roughly **1,200–1,600 lines**.
- **B06-2 — Email in, and answers back.** The widened tables and the ledger, the route and verifier,
  routing, accept, ingest and its watch, the classifier, the caps, the token and both matches, the
  reply's address, reply-to, headers and footer, the Ticket handler's emailed states, account
  deletion's erase by address, the registers, the privacy notice, the in-app notice and the
  lowercased address copy. Roughly **3,800–4,800 lines** before the last two, expected to split at
  the server/console boundary.
- **B06-3 — Images on email.** A guess of **1,000–1,500 lines**, after a spike.
- **B06-4 — Housekeeping that nothing waits on.** Roughly **1,200–1,800 lines**.
