# Accident reports — "Someone went through the ice"

> **Feature — scoped 2026-12-22; building the same day on `accident-reports` (D501).** The founder's calls
> are folded into the design below, and the last section lists what was taken as recommended. It amends
> D54 and D189. Delete this doc when it ships; its register row becomes the record.

## The problem

When someone goes through, the people who most need to know are whoever skates there next, and
everyone who'd learn from it. Gli has no way to say it. A skater can write it into a post's words,
where it looks like any other report, or drop a *Thin ice* pin, which doesn't say that a person went
in there.

The founder's calls so far:

- It marks a report where the reporter, or someone in their group, had a real accident.
- It holds where they went through, why they think the ice was weak there, how they got out, and who
  helped.
- Who helped can be added later on its own. People often find out a day or two afterwards.
- It looks different in the feed, and may sit higher so more people see it.
- It's probably not anonymous.
- **2026-12-22: an alert goes out.** The community needs to know. It has its own words and never says
  *Great ice reported*.
- **2026-12-22: a companion is never named by the author**, who is reminded to ask them first.
- **2026-12-22: nobody is made to wait after a serious injury or a death**, and no moderator has to
  approve it first. They are encouraged to wait, with the reasons, and can post anyway: someone may have
  to be warned today.
- **2026-12-22: it asks about when it happened**, so a second report of one accident sends no second
  alert and a different accident later that day does.
- **2026-12-22: the pin warns at full strength right away.**
- **2026-12-22: the group email's subject starts "Accident report:".**
- **2026-12-23: the group email is the standard one**, with *What happened* added. One post, one email.
- **2026-12-23: badly hurt and died are two answers**, and moderators are the ones told who sees them.
- **2026-12-23: the alert waits five minutes**, not two.
- **2026-12-23: an accident has no date of its own.** It's the report's.
- **2026-12-23: a moderator can let readers see how everyone is**, where that would help the community.
- **2026-12-23: an accident's email carries the thin-ice advice**, measured or not.
- **2026-12-23: every group email says the author "was on" the lake**, never "skated". Someone who walked
  or fished is welcome to report, and the app asks only whether they were on the ice.

## What exists today (checked 2026-12-22)

| Question | What the code does |
| --- | --- |
| Is there an edit window? | **No.** An author can edit a visible report forever (`reports.update`, `packages/convex/convex/reports.ts`). Only *creating* one has a limit: seven days after leaving the ice (D199, `assertMayPost` in `lib/reportWrite.ts`). |
| Can one field be edited alone? | Not today. An edit re-sends the whole report and a missing field is a cleared one. It also marks the report *Edited*, keeps the old text for moderators (`contentRevisions`), and needs a signal: edits aren't queued. |
| What orders Latest? | Time off the ice, newest first, in recency sections; favorites lead their section (`latestFeed.ts`, `groupFeedSections` in `feed.ts`). There's no score to nudge. |
| Is anything promoted? | One strip, *Recommended* (`recommended.ts`, `reports.recommended`): great, corroborated black ice from the last 48 hours, at most two lakes. It's a separate read placed above the list, which is the pattern to copy. |
| What does a hazard need? | Exactly one type, a shape and a decay rate (`HAZARD_TYPES`, `HAZARD_DECAY`). It keeps a link to its report (`hazards.originReportId`). |
| How loud is a new pin? | Quiet. Until a second skater confirms it, on-ice mode only asks "can you see it?" (D54, `isProvisional`, `hazardProximity.ts`). |
| How long does it last? | *Thin ice* reads as old after 72 hours. It fades on the map but never leaves, and the website's list tucks it behind *Show older* (`isHazardVisibleByDefault`). |
| Who gets notified? | People who favorited the lake, on posting; nearby people by the evening digest; and *Great ice reported* for any report rated great (`notifications.ts`). Nothing is sent on an edit. A lake alert waits two minutes, then goes without checking whether the report is still up. |
| The group email? | One share per post, sent after ten minutes (D446, D451). Later edits never reach the list. |
| Deleting a report? | Its pins stay on the map, since a hazard is moderated and withdrawn separately (`applyReportStatus` in `moderation.ts`). |
| Deleting an account? | The report stays, by "Deleted skater". Typed words are cleared at 30 days, field by field (`reportRedaction` in `lib/contentPurge.ts`), so a new text field has to be added there or it's kept. |

## The recommended design

### A section on a report, plus an ordinary pin

**Both.** The story is a section on a report, because a report already has a lake, a day, an author,
photos, comments and moderation. The spot is a hazard, because a hazard is what draws on the map,
works offline and warns someone skating toward it.

It is **not a new hazard type**. A type says what's wrong with the ice, and "someone went through"
says what happened there. The pin is filed as *Thin ice*, or *Thawed / rotten ice* when that's the
reason they gave, and carries a mark that a person went in. Their guess about a current or a spring
stays in the story: those two types tell readers the spot is weak every season, which one bad day
can't establish.

### Asking, without a form

Someone writing this may be cold, shaken or embarrassed. So:

- **Nobody is asked.** The New Report sheet gets one quiet row under *How was it?*: **"Someone went
  through the ice"**, with **Add**. It isn't one of the sheet's counted sections, since an unfilled
  one would nag every ordinary report. Leaving it alone says nothing: no report or lake ever says
  that no one went through.
- **It has its own door**, for someone who hasn't posted anything: the same row on the Report tab
  and in the lake page's *Add a report* menu. It opens the usual sheet with this section on top and
  everything else folded away.
- **Three things are enough to post:** the lake, when, and who it was. Everything else can wait. The time
  they went in stands for the time they got off until they say otherwise, so one time is asked, not two.
  The day is always the report's and is changed there, so this section never shows or asks for one.
  Today a report also needs a rating and an observation (`minimumSetGaps`); an accident counts as
  both, so nobody has to rate the skate they fell in on.
- **The spot goes up with the report**, and the section says so once it's tapped. It can go first only
  when someone was badly hurt or died, since that's when we suggest waiting to post: **"Put it on the map
  now"** sends the pin through the existing hazard queue, and the report picks it up later through the
  bundling that already exists (D55).

Drafted words:

> **Someone went through the ice**
> Still out there, or someone's hurt? Call 911. Gli can't send help.
>
> **Who went in?** Me · Someone in my group
> **About when?** A rough time is fine · Not sure
> **How's everyone now?** We're okay · Someone was hurt · Someone was badly hurt · Someone died ·
> Skip
> *Only moderators see this answer, unless sharing it would help the community.*
> **Where was it?** Tap the spot. Close is fine.
> **Why do you think it was weak there?** Thin spot I didn't see · Snow was hiding it · Current or a
> spring · By a ridge or crack · Warm or rotten ice · Near shore or a dock · Not sure
> *Anything you'd tell a friend about it?*
> **How did they get out?** On their own · My group · Someone else nearby · A rescue crew
> *What worked, what didn't*
> **Who helped?** *Don't know yet? You can add this any time.*
>
> Post what you've got. You can come back and add the rest.

### Adding who helped, later

*Who helped* has its own small action, separate from *Edit report*. On the author's own report it
reads **"Know who helped? Credit them"** until it's filled. There's no deadline, matching reports
today. It changes only those words, keeps the earlier version for moderators, and shows
**"Rescue details added Jan 11"** rather than marking the whole report *Edited*. A report a moderator
has taken down can't be changed, as now. Only the author can add it; anyone else who knows can
comment.

Under the box: **"Crews and fire departments love to be thanked. Check with a person before you use
their name."**

### Named, not anonymous

Recommended: the author's name shows, as on every report.

- **What a name gives.** People believe it, can ask questions and can say thanks. It discourages
  made-up accidents, which matters more once these are promoted.
- **What it costs.** Some people will stay quiet out of embarrassment, and some will worry about
  strangers judging them. A named account of a mistake could also be read by an insurer, or by a
  state that bills for rescues. My understanding is that New Hampshire can do that when it finds
  negligence; a lawyer should check before we say anything about it.
- **What softens it.** The words never ask what they did wrong. The comment box on these reports
  says **"They shared this so the rest of us can learn. Be kind."** Someone who won't put their name
  to a story can still drop a pin, though a pin shows a name too.

**The companion is never named (settled 2026-12-22).** The report says "Someone in my group". There's
no field for their name, no tagging, and the box says **"Leave out their name, and ask them before
you post this."** They don't have to approve it in the app: they may not have an account, and waiting
would hold back the warning. A companion who objects can flag the report or write to support.

### How it looks

- **On a card and the report:** the first chip, ahead of *Don't go*, in the warning treatment:
  **Went through the ice**. The section opens with **"Someone in Pat's group went through here"** or
  **"Pat went through here"**. The mark never expires, though the card's place in the feed does.
- **On the pin:** **"Someone went through the ice here on Sat, Jan 9."** with a link to the report.
  The usual line about how old the pin is stays beneath it. If the report is taken down, the line
  goes and the pin stays.
- **On the lake page, for the same time as the strip:** **"Someone went through here on Saturday.
  Read what happened."**

### Higher in the feed, with limits

A strip above *Recommended*, titled **"Went through the ice"**, copied from how that strip works:

- **Which:** lakes the reader favorited, plus lakes inside their farthest drive-time band. With no
  home set, any lake.
- **How many:** two lakes at most, newest accident first, one card each.
- **How long:** until 72 hours after they left the ice, or 24 hours after posting if that's later.
  Adding the section to a report over a week old promotes nothing.
- **After that:** the card sits in its ordinary place by time. While it's in the strip it isn't also
  in the list below.
- **Off switches:** a reader can hide a card on their device. A moderator can take one out of the
  strip without hiding the report. A blocked author's report stays out of the strip and stays in
  the feed.
- **Not while a lake is being praised.** An accident report never sends *Great ice reported*, and
  its lake stays out of *Recommended* while the strip shows it.

### The alert

One goes out for an accident report (settled 2026-12-22). Drafted words:

> **Someone went through the ice on Example Pond**
> Saturday afternoon. Read what happened.

It never says how anyone is, never uses a name and never mentions the rating. A bay is named the way
other lake alerts name one. The rest of this section is recommended, not yet ruled:

- **Who gets it:** everyone who favorited the lake or that bay, at any distance, plus everyone whose
  drive-time area includes it. "Nearby" is the larger of the two distances a person has already
  picked in Settings, or 60 minutes if they've picked neither. Someone with no home set gets it for
  favorites only. The author doesn't get it. Someone who has blocked the author does, because it
  names nobody and it's a warning about a place.
- **On by default, with its own switch.** Today's two nearby alerts are off until someone turns them
  on, so this would be the first nearby one that starts on. It should be rare, and it's the one
  people would be upset to have missed. The switch: **"Someone went through the ice nearby or on a
  lake I've favorited"**, and under it **"No alert doesn't mean nobody went through."**
- **It replaces the others.** Nobody also gets *New report*, *Great ice reported* or a thin-ice alert
  for the same report. It goes out even when a thin reading would have kept the report quiet under
  `plans/features/thin-ice-warning.md`. Someone who turned this switch off gets whatever an ordinary
  report would have sent them, but never *Great ice reported*.
- **Once per accident** (`isSameAccident`). When two people in a group each write it up, the second sends
  no alert. Both are in the feed. Two known times two hours or more apart are two accidents, and so are
  two different bays; with either time unknown, the same day at the lake is one. A report that already
  sent its alert counts even if it was removed since. It's decided as the alert goes, not at posting.
- **An edit** sends it only when the section is added for the first time, within seven days of the
  skate. Changing the story, moving the pin or adding who helped sends nothing. Removing the section
  and putting it back doesn't send it again.
- **Five minutes after posting** (the founder, 2026-12-23), where other lake alerts wait two. That's long
  enough to undo a mistap or fix the story. This one checks again before it goes, and is dropped if the report or the section is gone.
- **Where it shows:** a push on the phone, and a row in the bell on both. It has no email of its own,
  like the other lake alerts, so someone who only uses the website sees it in the bell. The evening
  digest lists it first.

### The group email

The author still chooses whether to share, and a post is always one email. An accident's is the standard
email in every other way (track, photos, hazards, readings), with a *What happened* box first in that lake's
section. Its fixed words say who went in, as the report does (**"Pat went through the ice"**, or **"Someone in
Pat's group"**), and about when; the rest is what the author wrote. Rescue details added later won't reach the list, so the block ends **"Pat may add more
later. The report on Gli is the latest version."**

*Skating on thin ice*, marked **Added by Gli**, always comes above the footer, as on a thin-ice report. The
red *Thin ice reported* line still needs a reading or a spot that didn't hold.

### A bad injury or a death

**Nothing is held (the founder, 2026-12-22).** The report posts, goes in the strip and sends its alert
like any other accident report, and no moderator approves it first. What's different:

- **They're encouraged to wait, and can post anyway.** Picking *Someone was badly hurt* or *Someone died* shows
  three short reminders, and *Post* asks once, with **Save it for later** beside **Post it now**
  (`ACCIDENT_WAIT`). The reasons: family may not know yet and could work out who it was from the lake and
  the day; first accounts are often wrong and crews may still be there; an alert reaches the wider
  community within minutes, and it can't be taken back.
- **The spot doesn't have to wait.** The same place offers to put it on the map now, which warns people
  without a story.
- **They're asked to leave out who it was and how they are** until family knows.
- **Staff are told at once.** Every accident report sends staff an email as it's posted, the way a
  safety ticket does (`lib/staffAlerts.ts`). For these two answers the subject says which. They can then hide
  the report, clear the rescue words or take it out of the strip.
- **Gli doesn't say it.** Readers don't see the answer to *How's everyone now?*, on any report, so a
  missing "we're okay" can't give it away. The alert, the strip, the pin and the email's fixed words
  say only that someone went through and where. The one exception is a moderator's to make, below.

The app never asks for details of an injury, and never sums up accidents as a count or a record for a
lake, since a zero would read as a good sign.

**An accident to strangers** isn't this feature. A witness can mark the spot, and the report belongs
to the people it happened to.

### Offline

The section is part of the sheet, so drafts and the offline queue carry it. The pin goes through the
hazard queue, which already runs before reports. Edits still need a signal, *Who helped* included.
The seven-day posting limit applies: a draft older than that is refused in today's words, and the pin
is already on the map if they put it there.

### Moderation

Flags work as they do now; *unsafe false report* covers an invented accident. Three gaps:

- A moderator can only hide a whole report today. Someone named as a rescuer needs a way out, so
  staff get **Clear the rescue words**, recorded like any moderator action.
- Staff can also take a card out of the strip without hiding the report. Hiding the report within five
  minutes of posting stops the alert too.
- An open flag already stops a group share. It should take a report out of the strip too.

**Showing how everyone is.** Where it would help the community (people keep asking, or the family is glad
to say), a moderator can let the report show it, first under *What happened*:

- They have to give a reason, which is kept, and see the exact words readers will see. For *badly hurt* and
  *died* they're reminded to make sure the family already knows.
- It's only on the report. It never sends an alert or an email, and an email the author shares later leaves
  it out too, since an email can't be taken back.
- It covers the one answer they read. If the author changes or clears it, it comes off by itself, and a
  moderator has to look again. If the answer changed while they were deciding, they're told.
- It can be taken off at any time. The author isn't messaged; they see it on their own report, and the
  sheet says it may happen.

## Data shape and migration

The new report and hazard fields are optional, so they need no backfill. The new switch does. Every
profile's switches are required, and a missing one counts as off today (`recipientWants`), so it
lands optional and reads as on, a backfill fills it, and then it narrows to required.

```ts
// reports
accident: v.optional(v.object({
  who: v.array(literals(['me', 'companion'])),             // at least one
  at: v.optional(v.number()),                              // about when
  outcome: v.optional(literals(['okay', 'hurt', 'serious', 'died'])),
  whyWeak: v.optional(v.array(literals(ACCIDENT_REASONS))),
  whyNote: v.optional(v.string()),                         // 1,000 characters
  gotOut: v.optional(v.array(literals(ACCIDENT_EXITS))),
  gotOutNote: v.optional(v.string()),                      // 1,000
  rescue: v.optional(v.object({ text: v.string(), updatedAt: v.number() })), // 500
  outcomeShown: v.optional(v.literal(true)),               // a moderator's, never a client's
})),

// hazards
wentThroughAt: v.optional(v.number()),   // the mark; the story is read through originReportId

// new: what the strip reads. A handful of rows, instead of scanning three days of reports
accidentNotices: defineTable({ reportId: v.id('reports'), expiresAt: v.number(), createdAt: v.number() })
  .index('by_expires', ['expiresAt']).index('by_report', ['reportId'])

// reports: set once, when the alert is sent or skipped, and kept if the section is removed
accidentAlertedAt: v.optional(v.number()),

// core's notification list: 'accident_report', with the switch `accidentReport`, on by default
```

What the build has to get right:

- **An older phone must not erase it.** `reports.update` treats a missing field as cleared. Here,
  missing means *leave it alone* and `null` means *remove it*.
- **Two pins can merge automatically** (D80, `lib/hazardMerge.ts`). The surviving pin must show the
  mark if any pin folded into it has one.
- **The strip re-reads each report** and shows only visible ones. The notice row holds no lake, so
  merging two lakes needs no extra step.
- **`outcome` never leaves the server** except to the author and staff, until a moderator shows it. It has to be taken out of
  every read that returns a report, not only hidden on screen.
- **The nearby alert reuses the paged walk over profiles** (`fanOutNearbyNotifications`). Like the
  other nearby alerts it skips a lake that isn't active; favorites still hear.
- **Older phones** get the push, but their bell leaves out a type they don't know.
- **Every list of report fields:** the revision snapshot (`lib/revisions.ts`), the 30-day clearing
  (`reportRedaction`), and the data model register (`06-data-model.md`). The export already sends
  whole report rows.
- **Search** covers the story's words, not the rescue words, so nobody's name becomes a search
  result.
- **No AI reads it.** The section isn't sent to the extraction step. Analytics gets that one was
  added, never what it says. The Strava upload carries only a title and a type, so nothing leaks.
- **`PRIVACY.md`** gains a line on accident details and other people mentioned in them.
- **Server first.** The phone sends the new field only after production accepts it.

## Tests owed

- Core: the shape and its limits; an accident meets the minimum set; the expiry math (`fast-check`);
  reason to pin type; which accidents a reader's strip shows; every drafted line against the D3
  rules. `D3_BANNED` can't be used whole, since it bans the word "ice".
- Convex: create, edit, the old-client edit that must keep the section, `null` removing it, *Who
  helped* alone and by someone who isn't the author; the pin's mark through a merge and an unmerge;
  the strip's limits, blocks, flags and takedowns; no *Great ice* push, ever; account
  deletion clearing every typed field.
- The alert: favorites, a bay, each distance, no home, the switch on, off and never set; one alert for
  someone who qualifies twice; a second report of the same accident; the section added by edit inside
  and outside seven days, then removed and put back; the report hidden before the alert goes.
- The serious case: it posts, promotes and alerts exactly like the others; staff are told; no read by
  anyone else includes the answer, and no alert, strip, pin or fixed email line hints at it.
- Both apps: the row, the door, three answers posting, a draft surviving a restart, the card's first
  chip, hiding a strip card. The email's block, with and without rescue details.

## Size

1. **The report, the pin and *Who helped*:** core, server, both sheets, card, detail, deletion, the
   staff emails, and no *Great ice reported* for these. About 4,000 lines.
2. **Being seen:** the alert and its switch, the strip, the lake line, the digest, the group email.
   About 3,000.

The line about family and the staff email ship in the first one, so nothing is ever promoted without
them.

## Out of scope

- Anonymous reports, tagging people, and a companion's in-app approval.
- Accident counts, maps of past accidents, or any rating of a lake by them.
- Medical details, or anything that contacts 911 or a rescue crew.
- Telling skaters apart by whether they've had an accident: no badge, no change to trust.
- **A future idea, noted only:** helping people raise money for the rescue organizations that came.

## Settled, and taken as recommended

Ruled 2026-12-22: the alert and its words, no second alert for one accident, the pin at full strength, the
email's subject, no wait and no approval, staff told at once. The rest were put to the founder that day with
a recommendation, and are built that way until they say otherwise:

1. The author's name always shows. If few of these arrive in a season, let an author hide it from readers.
2. The alert is on by default for favorites and for the larger drive distance already picked, or 60
   minutes, with its own switch.
3. A pin alone sends no alert: it has no story to read, and one mistap would reach everyone nearby.
4. Latest promotes them for 72 hours, two lakes at most, near the reader or favorited.
5. No reminder to add who helped, only the line on the author's own report.
6. An author may name a rescuer, with a note to check first, and staff can clear it.
7. *Beginner-friendly* is unavailable on these. The other three stay, unless a thin reading holds it tighter.
