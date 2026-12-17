# Privacy notice

**Last updated: 2026-12-16**

This app helps ice skaters share peer reports about ice conditions. Because it's a
location-based app, it necessarily handles some location data. This notice explains what
we collect, why, who can see it, and your choices.

Some of it describes Gli's **phone app**, which is in private testing and not yet publicly
available: the photo library, recorded skates, on-ice mode and push notifications. Those parts
apply only if you use that app.

## Who this is
Gli is run by Teagan Atwater. It is a free, volunteer-run project, not a company. Questions or requests: **support@skate.report**.

## Age requirement
You must be **at least 18 years old** to use the app. We collect your **date of birth**
at signup to enforce that minimum; it is treated as **sensitive personal information**: used
only for age and eligibility and in the [record of what you agreed to](#the-record-of-what-you-agreed-to),
and removed from your profile when your account's deletion is final. The app is not directed at
anyone under 18, and an account cannot be created for one.

## What we collect

- **Account info** — handled by our auth provider (Clerk): your email and any social
  login you choose, display name, and username.
- **Date of birth** — collected at signup to verify you meet the 18+ minimum. Treated as
  sensitive data: used only for age and eligibility, and kept in the record of your acceptance
  (below); it is removed from your profile when your account's deletion is final. We do not
  display it or share it.
- **The record of what you agreed to** — when you accept the Terms of Use, and each time you
  answer Know Before You Go, we keep a record of it, including your name, email, date of birth,
  the IP address your sign-in was using, and the kind of device you used. See
  [the record of what you agreed to](#the-record-of-what-you-agreed-to) for what it holds and how
  long it is kept.
- **Your home location** — a single coordinate you set, used **only** to compute your
  drive-time filter. It is **private**: it is never shown to other users and is not part
  of any report. You may optionally show a **town label** (not an address) on your
  profile. If you set it by **typing an address**, what you type is sent from our server to
  Geoapify, our geocoding provider, to suggest matching addresses — with nothing that says who
  you are. Only the coordinate of the suggestion you pick is stored; the text you typed is never
  stored or logged by us.
- **Reports you create** — the water body, the time you skated, ice/surface
  observations, optional thickness readings, optional weather snapshot, notes, and photos.
  **All reports are public** — they're shared with the community by design.
- **Photos** — we **strip embedded metadata (EXIF) on your device before upload**. The
  only metadata we may keep is the photo's **timestamp** and **GPS coordinate**, and
  **only if you opt in** to placing that photo on the map. If you don't, the coordinate
  is not retained.
- **Choosing photos** — Gli never looks through your photos until you ask it to. On an iPhone,
  if you allow it, the report sheet shows the photos from your library taken during your skate's
  hours; nothing leaves the phone until you post the ones you chose. On Android, Gli does not
  read your photo library at all: you choose photos in the phone's own picker, or share them to
  Gli from another app, and only those reach Gli.
- **Google Photos (optional, on the web)** — when you choose *From Google Photos*, Google asks
  you to let Gli see the photos you pick in Google's own window. We receive **only the photos you
  pick, without their location**, and keep only the ones you post, processed like any other
  photo. The access Google grants lasts at most an hour, is held on our server only while you
  pick, and is deleted when you're done; Gli keeps no ongoing access to your Google account.
  Gli's use and transfer of information received from Google APIs adheres to the
  [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
  including the Limited Use requirements.
- **Recorded skates (optional)** — the app can record your GPS track while you skate,
  using the phone's own location. Recording is something you start and stop; it never runs
  on its own. A recorded track is stored with your account, is used to work out which water
  body you skated and to prompt you to make a report, and is shown on your report and on the
  water body's page. If you publish a report from a track, that track can also appear —
  without your name — in a faded **community skate-paths layer** on that water body, so others
  can see where people have been going. Each report has a **"Show where I got on the ice"**
  switch: leave it on and the path is shown whole, including where you got on and off the ice;
  turn it off and the report keeps the water body's name but not the exact spot, and the ends of
  the path are trimmed near the shore. The switch remembers your last choice for the next
  report. If you skated from private property, turn it off, don't publish that track, or turn
  the community layer off for all your own tracks in Settings.
- **Device location while the map is open** — with your permission, the app reads the phone's
  location to frame the map, work out which water body you are on, and warn you near a
  reported hazard. To work out the water body it sends that position, rounded to roughly
  300 m, to our server; the lookup is not stored.
- **On-ice mode (optional)** — if you turn on on-ice mode during a skate, the app keeps
  reading your location in the background for that session only, so it can warn you as you
  approach a reported hazard with the phone in your pocket. Those location readings stay on
  the phone, are used only for the warning, and are not uploaded. The mode turns off when the
  session ends, and the phone's own location indicator shows while it is on.
- **Connected fitness accounts (optional)** — if you connect Strava, we can **push** a
  recorded skate to your Strava account on your behalf. We never read activities or data
  from Strava. You control the connection and can disconnect it, which deletes the token we
  hold. Other providers (Garmin, COROS, Polar, Apple Health, Google Health Connect) are not
  connected yet.
- **Messages you send us** — when you write to us from the app (Contact support, or the Feedback
  button) or email **support@skate.report**, we keep what you wrote so we can answer it. For an
  email that means your message, your email address, the name your mail program shows, and the
  subject line, and the technical details our mail system needs, like message ids and whether the
  sender check passed. A message from the app notes whether it came from the website, iPhone or
  Android, and the app version. The Feedback button on the website also notes the page you were
  on, the size of your window, and the id of a recent error if there was one. You don't need an
  account to email us. Images you attach to an email (photos and screenshots) are kept with your
  message, with the hidden details your device adds, like where it was taken, removed first. We
  keep the file's name, size, type and dimensions, the time the photo says it was taken, and its
  orientation. Other attachments aren't kept: we note only their names, types and sizes, so we
  can ask you for them. Where your data export includes an email (see below), it lists its images
  by name, size and that time, but not the files. Gli's moderators and admins can read these
  messages. The services that carry them are listed under Sharing. Nobody else can.
- **Device & diagnostic data** — for crash, error, and performance monitoring (Sentry)
  we collect technical data like app version, device model, OS, and error details, plus
  timing information about how the app performs: how long screens and pages take to
  load, and how long the app's network requests take (to our backend, the weather and
  map services, and sign-in). Performance data is labeled by screen or route type
  (e.g. "lake detail"), and any web address in it has its query string removed before
  it leaves your device. We **do not** send your IP address, cookies, request bodies,
  or the contents of any form to Sentry, and before anything is sent we remove
  location fields (coordinates, your home location, and everything derived from it),
  your date of birth, bio, and connected-account credentials.
- **Product analytics (PostHog), on the website** — we record *that* certain actions
  happened, so we can see where the app is confusing or broken: posting a report,
  filing a hazard, commenting, favoriting a lake, finishing sign-up, and which pages
  you visit. What we send is the **shape** of the action, never its content — for a
  hazard, its type and how many photos it had, never your description or where it
  was; for a comment, only whether it was a reply. We **do not** send report text,
  comment or note text, coordinates, or your email or name. Alongside those, the
  analytics tool automatically records the buttons and links you click and the page
  addresses you visit, which includes the **on-screen label** of what you clicked —
  so the name of a lake or a town can appear there. **People's names and @handles
  are deliberately excluded** from that, yours and everyone else's, as are profile
  pictures; and web addresses have anything after the `?` removed before they are
  sent. Once you're signed in all of this is tied to an account identifier, not to
  your name or email, and signing out stops the link. Crashes and errors are **not**
  sent to the analytics tool — they go only to the monitoring service described
  above, where the removals listed there apply.
  **Session replay — recording what you see and do on screen — is switched off**, and
  it is off in the app's own code rather than only in a setting. If it is ever turned
  on, this notice will be updated first; where it is used it will mask inputs and location data.
  The mobile app sends no product analytics at all.

## The record of what you agreed to
When you accept the Terms of Use, we keep a record of it, and we keep another each time you answer
Know Before You Go (the seven questions at signup and at the start of each season). The records exist
so that, if a question ever comes up about an accident on the ice, there is an honest account of what
was read and agreed to, and when.

Each record holds:
- your **full name, email, and date of birth**, as they stood on your account at that moment;
- **which version** of the terms you accepted (and which version of this notice was current), or
  which version of the questions you answered, and **when**. For the terms, it also holds when you
  opened them and when you reached their end, and in which reader;
- for the questions, which season was current. It records only that you finished them: **a wrong
  answer is never stored**, by us or by anyone we work with;
- the **IP address** your sign-in was using. The app doesn't see your device's address itself: right
  afterward, our server asks our sign-in provider, Clerk, for the address on its record of
  your session, and stores it with a note of how your session was matched. If Clerk can't say, the
  record notes that instead;
- the **kind of device and browser** you used, as your device reports it, and labeled as
  reported by your device rather than checked by us.

How the records are kept:
- **Never public.** They aren't shown on any screen of the app, and there is no staff screen for
  them; one is looked up only if it is needed.
- **Sealed.** Once written, a record isn't changed, except to add the IP address, to note whether
  the emailed copy of the terms was sent, and to unlink it from your account when your deletion is
  final.
- **Kept while your account exists, and for six years after your deletion is final**, then deleted
  automatically. Six years matches the longest time limit for bringing an injury claim in the areas
  the app covers. When your deletion is final, each record is unlinked from your account, so it
  can't connect you back to the reports you leave behind; the name, email, and date of birth inside
  it stay until the record itself is deleted.
- **Included in your data export**, without your email or our internal ids.

When you accept the terms, we also email you a copy of the version you accepted.

## How we use it
- To show peer ice reports on a map and feed, filtered to your drive-time range.
- To let you share reports, comments, and hazards with the community.
- To turn a recorded skate into a prompt for a report, and to show where people have skated.
- To send you the notifications you choose (in-app, push, or a daily email digest) about the
  water bodies you follow; every email carries a one-click unsubscribe.
- To keep the app working (crash/error diagnostics) and safe (moderation of flagged
  content).
- To keep the record of what you agreed to, as described above, and to email you a copy of the
  terms you accept.

We do **not** sell your data, and we do **not** use it to train AI models. We do not
predict or assert ice safety — reports are peers' observations only.

## Who can see your reports
**Every report is public.** The app is a community reporting resource, not a private log or a
social network — there's no "friends," no "followers," and no private-report option. When you post
a report it goes on the shared map/feed that other skaters in range see, attributed to your name.
If you don't want to share an observation with the community, don't post it. A public report
reveals that you (by name) were at that location around that time — so post only what you're
comfortable sharing.

Your **profile** is a separate privacy choice:
- **Public** — searchable by name; shows your name, photo, town/state, bio, report/comment counts,
  reputation, and your report history.
- **Private** — your name and photo only; not searchable, no public profile page.

You may choose either, and change it at any time. Note that even with a private
profile your individual reports are still public and show your name — a private profile means
*you're not a browsable, searchable person on the platform*, not that your reports are hidden.

## Sharing with third parties (processors)
We use these services to run the app; they process data on our behalf:
Convex (database & file storage), Clerk (authentication, and the IP address in the record of
your acceptance), Cloudflare (map tiles and the
satellite-imagery archive), OpenRouteService (drive-time and walking routes), Geoapify (address
suggestions when you type a home address), Open-Meteo and
the US National Weather Service (weather), Sentry (crash/error), PostHog (website product
analytics), Resend (sign-in codes, email notifications, the copy
of the terms you accept, support email, both what you send to support@skate.report and our replies,
and operator email), Expo and Apple/Google (app distribution & push), Google Photos — only when you pick from
it — and — only if you connect it — Strava. Data you push to a fitness provider is also governed by that
provider's own terms and privacy policy. Resend keeps its own copy of email sent to
support@skate.report for up to 30 days.

## Retention, deletion, and export
- You can **export your data** (a JSON bundle of your own content, the records of what you
  agreed to, and your uploaded photos) and **delete your account** at any time.
- **Deleting one thing you posted** — a report, a post or a comment — takes it out of the app
  right away, and it can't be brought back, by you or by a moderator. It is kept out of sight for
  **30 days** and then erased for good. The one exception: if a moderator had acted on it, or
  someone had flagged it, it is kept as a record of that for as long as the flag is open or the
  moderator's decision stands, and erased only after. Until it is erased it is part of your data export.
- When you ask to delete your account, your name, photo, bio, town, home location and email
  are **erased immediately** and your profile disappears from the app. Every bounty you posted
  — open ones included — is **removed** at the same time, since it is a standing request nobody
  is making any more. **Canceling does not bring any of that back.** Your sign-in stays usable
  for **30 days** so you can change your mind about the account itself; after that the deletion
  is final: your date of birth, connected-account tokens, notifications, favorites and
  unpublished recordings are erased and your login is removed.
- **The record of what you agreed to is kept apart, and longer.** It keeps the name, email, and date
  of birth your account had at each acceptance, unlinked from your account, for **six years after your
  deletion is final**, and is then deleted automatically. Canceling a deletion leaves your old
  records as they were, and accepting the terms again adds new ones.
- **Messages to support** are cleared out **each July**. A conversation closed before June is
  erased at the start of July, with our replies and any images kept with it; one closed later is
  kept until the July after (we count those dates in UTC). A conversation that's still open is
  kept while it's open. If you've appealed a suspension or ban, from the app as an account question
  or by email we can confirm came from the address on your account, that conversation is kept while
  the suspension or ban is in place.
  When your account's deletion is final, your support messages are erased with it, including
  conversations you started or answered by email from the address on your account. An admin may
  keep a conversation for a legal reason, such as a legal claim or a request we're required to
  answer. While it's kept, it isn't cleared out in July, it isn't erased if you ask, and it isn't
  erased when your account's deletion is final: what you wrote, our replies and any images kept
  with it stay as they were, along with the address it was emailed from. Once the reason has
  passed, an admin lifts the hold and it follows the usual rules again; if your account has
  already been deleted by then, it's erased right away. We keep only what we'd already kept, never
  the original email. We keep a short record of the hold itself (who placed it, when, the reason,
  and who the conversation was with) for six years after it's lifted, even if the conversation and
  your account are gone by then. Our staff log keeps who placed and lifted a hold, and when, for
  good, but never the reason. If you emailed
  us without an account, write to **support@skate.report** and ask: we'll erase the conversation,
  and, when we can confirm the email came from that address, every conversation from it. We may
  reply to that address first to check it's yours. We also keep a note of each email that reaches
  support@skate.report (the address it came from and when, never what it says) for 30 days, to
  stop spam and loops. Your data export includes what you sent from the app, our replies, and
  anything you emailed back in answer to them. It doesn't include email you sent us directly,
  because the sender line on an email isn't proof of who sent it; ask and we'll send a copy to the
  address it came from.
- **Copies in our team's mailboxes.** When you write to us, the people who answer support may get an
  email with up to 200 characters of what you wrote, with web links, email addresses and phone
  numbers taken out; for a safety message sent from the app, it also gives your name. Those copies sit in their
  mailboxes, so the July clear-out and deleting your account don't reach them.
- Your past reports, comments, hazard reports and published skate paths are **kept, detached
  from your identity**, so the community's historical ice record is preserved. They show as
  "Deleted skater". This is **pseudonymization, not full anonymization**: each of those
  contributions stays linked to a single anonymous placeholder for your former account rather
  than being scattered, so they can still be recognized as the work of one departed person, and
  a distinctive pattern of places and dates could in principle be recognizable to someone who
  already knew it was yours.
- The free text you wrote is cleared on a rolling **30-day** clock, and **everything still
  standing is cleared when the deletion is finalized**, so no free text of yours remains public
  more than 30 days after your request. What the clock runs from depends on the item: report
  notes and thickness-reading notes are cleared 30 days after the **skate they describe**;
  comments, photo captions, flag notes and access-alert notes 30 days after **you posted or
  uploaded them**; and a hazard description 30 days after that hazard was **last confirmed by
  anyone** — so if other skaters keep confirming a hazard you reported, its description stays up
  until finalization rather than aging out sooner. In practice, older text comes off right away
  when you ask and newer text stays visible until its own clock runs out or the deletion is
  finalized, whichever comes first. Published skate paths stay in the community layer only if you
  had left that on; the links back to you (your Strava activity id, provider photo links) are
  removed either way.

## Security
Provider secrets and access tokens are held **server-side** and are never shipped in the
app. We follow reasonable measures to protect data, but no system is perfectly secure.

## Changes
Material
changes will be communicated in-app. A change to this notice alone doesn't ask you to accept
anything again; each record of your acceptance notes which version of this notice was current.
A change to the Terms of Use does ask you to read and accept them again.

## Contact
Questions, data export, or deletion requests: **support@skate.report**.
