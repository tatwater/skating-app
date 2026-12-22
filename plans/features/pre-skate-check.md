# Pre-skate check — "Heading out?"

> **Feature — scoped 2026-12-22, unscheduled.** The founder: *"This one is interesting. I think we
> should scope it and put it into a feature doc we can come back to later!"* One pull request, no
> server work. No register row in `07-roadmap.md` yet: add one when it's scheduled. Delete this doc
> when it ships.

## The problem

The things that decide how a fall through the ice goes are mostly settled before anyone steps on it:
the dry suit's zipper is all the way closed, the claws are where cold hands can reach them, there are
dry clothes in the car, and someone knows where you are. People know this. They forget it on a cold
morning while they're looking at the ice.

A short list and a ready-made "I'm at X, back by 3" text would help. The risk is that a list with
every box ticked starts to feel like permission. Everything below is shaped by that.

## What exists today (checked 2026-12-22)

- **Know Before You Go** (`packages/core/src/knowBeforeYouGo.ts`, D296) asks seven questions at
  sign-up and once each season. Two overlap: *shore-plan* ("Someone on shore knows where I'll be and
  when I'm due back") and *gear* ("A helmet, ice claws, a throw rope, and a pole to test with").
  Answers are versioned, hashed and kept on record.
- **On-ice mode** (`OnIceDock.tsx`, `lib/onIce.ts`, `lib/onIceMode.ts`) is offered once the phone is
  on or within about 300 meters of a lake whose page is open. That's the parking lot, which is too
  late for anything left at home. Its panel already carries the line that a quiet phone isn't an
  all-clear.
- **Directions** is a button on the phone's lake page (`FavoriteButton.tsx`) and on the website's
  Access tab. It's the clearest sign that someone is going somewhere. On the phone it's missing for a
  lake with no known put-in or parking, so our button can't depend on it.
- **No share sheet yet, in either app.** `apps/mobile/src/lib/shareSheet.ts` is the other direction:
  photos shared *into* Gli. React Native's built-in `Share` needs no new package.
- **A link to a lake is no use to a friend without an account.** Both apps ask you to sign in first,
  and signed-out links are a deferred item in the roadmap.
- **Small settings kept on the phone** have a home (`lib/prefsDb.ts`). Signing out doesn't clear it.
- **With no signal, a lake's page on the phone only shows its loading state** (`WaterBodyDetail.tsx`
  waits for the server). The phone does keep recently viewed lakes: name, state, outline and center,
  but not the town or the parking (`lib/bodyCache.ts`). The website needs a connection to open at all
  (`OfflineScreen.tsx`).
- Nothing in the code or the decision log already covers a gear list, a trip plan or an overdue
  alarm.

## The recommended design

### Where it is, and when it speaks up

One quiet button on a lake's page, beside **Directions**: **"Heading out?"** It opens one screen. The
same screen is on the *You* tab as **"Heading out"**, because that's the way in when there's no
signal and the lake's page won't load.

It never opens itself. No notification, no badge, no reminder, nothing between a skater and on-ice
mode or a report. The only nudge: after someone taps *Directions*, the button's line changes to
**"Heading out? Quick look at your kit"** for the rest of that day.

If `plans/features/thin-ice-warning.md` ships, its banner is a good second place to link from. An
accident report (`plans/features/accident-reports.md`) is not: it would read as "here's what they
should have done".

### The screen

Two short lists, split by where you are when you can still fix it. Drafted words:

> **Before you leave**
> Dry clothes, in something waterproof
> Phone charged
> Helmet
> Someone knows where you're going → **Text someone your plan**
>
> **At the shore, before you step on**
> Dry suit zipped. *Look at the last inch, or have a friend look.*
> Claws where you can reach them with cold hands. *Give the cord a tug.*
> Rope where you can grab it, not under your lunch
> Pole in your hand
> Phone somewhere warm and waterproof
>
> *This is about your gear. It can't tell you anything about the ice. Test that yourself, from the
> first step and all day.*

The last line is always on the screen, not only at the end.

### Why it won't read as clearance

- **Nothing happens when you reach the end.** No "done", no "all set", no count, no progress bar, no
  color change and no checkmark on the lake.
- **You can tap a line to dim it** while you pack, because that's useful. The line dims and that's
  all. The app says nothing when the last one is dimmed, and nothing when one isn't.
- **It doesn't mention the ice, the weather or recent reports**, so the two never sit together as a
  verdict.
- **Nobody else sees it.** It never appears on a report, a profile or in the group email, and the
  server never hears about it. "They did the check" must not become a thing people say after an
  accident.

### Why it won't become a box to tap through

Mostly because it never gets in the way. It also stays short and stays yours: the first time, it
asks **"Which of these do you use?"**, and a person with no dry suit never sees a zipper line again.
You can add up to three lines of your own. If it turns out nobody opens it, we should take it out
rather than make it louder.

### The text

**Text someone your plan** makes a message you can edit, then opens the phone's own share sheet:

> I'm skating Example Pond in Sampleton with Sam. Back by 3.
> I'll text you when I'm off the ice. If you haven't heard from me by 4, call me, and if you can't
> reach me, call 911.
> Parking here: https://www.google.com/maps/dir/?api=1&destination=44.0,-72.0

- **Filled in for you:** the lake, the town, and a map link to the parking or put-in that
  *Directions* already uses. It's a map link because a Gli link would ask your friend to sign in.
- **You fill in:** who you're with, when you'll be back, and when they should worry (an hour later
  unless you change it).
- **Gli never says it was sent.** A phone doesn't reliably tell an app what happened in the share
  sheet; Android always reports success. Afterwards the screen says **"Check that it went."**
- **The second text matters as much.** The same screen has **"I'm off the ice"**, which shares
  "Off the ice at Example Pond. Heading home." It's there all day and Gli doesn't prompt for it.
- Under the button: **"Gli won't check on you or notice if you're late. The person you text is the
  one who will."**

### What it remembers

| Kept on this phone | For how long |
| --- | --- |
| Which gear you use, and your own lines | Until you change it or sign out |
| Dimmed lines | 12 hours, then clear |
| The plan you're writing, back-by time included | 12 hours, then gone |
| Whether you opened or finished the list | Never |
| Who you texted | Never. Gli doesn't know |

Sign-out has to clear these on purpose, since it doesn't clear that store today. A new phone starts
over, which costs one tap a line.

### Offline

On the phone the list works with no signal, from the *You* tab, since its words are in the app. The
message fills in the name of the lake you're nearest from the ones the phone has kept, or you type
it. The town and the parking aren't kept today, so without a signal the message leaves those out
rather than linking to the middle of a lake. The text itself needs service, so the button's line
reads **"Send it while you still have service."**

### On-ice mode

No connection. Starting on-ice mode never waits for the check, never asks whether you did it and
never mentions it. That panel has one safety line and it shouldn't have to share the space.

### The website

The same screen from the same lake page, for the night before. In a phone's browser the text uses the
browser's share sheet where there is one; on a computer it's **Copy**. Choices stay in that browser.
It can't be opened without a connection, so the phone app is the one to use at the lake.

### Beside Know Before You Go, and emergency contacts

Know Before You Go asks once a season whether you know this, and keeps a record. This helps you do
it on the day, and keeps none. They stay separate: this screen doesn't count toward the season's
questions, and its words aren't part of their hashed text. They must not contradict each other, so a
test holds that everything in the *gear* answer is on this list. That's why the list has a helmet and
a pole, which weren't in your first sketch.

Emergency contacts are being scoped in their own doc. If they ship, this screen could offer that
person first. The skater still presses *Send*; Gli still sends nothing by itself.

## Data shape and migration

No server tables, no schema change and no migration. In core, a new `preSkateCheck.ts` holds the
items and the message builder, so both apps say the same thing:

```ts
interface PreSkateItem { id: string; when: 'home' | 'shore'; text: string; hint?: string; kit?: KitKey }
interface PreSkateLocal {
  v: 1;
  kit: Partial<Record<KitKey, boolean>>;   // unanswered shows the line
  own: string[];                           // up to 3, 80 characters each
  day?: { at: number; dimmed: string[]; plan?: { withWho?: string; backBy?: number; worryBy?: number } };
}
```

It's stored as one row in the phone's `prefs` table, or one `localStorage` entry on the web. A copy
it can't read starts fresh. Analytics may count that the screen opened and that the share sheet
opened. It never records which lines were dimmed or anything from the message.

## Tests owed

- Core: the message with every part missing in turn; times in the lake's zone and around midnight;
  the 12-hour clearing; hidden gear and own lines; a broken saved copy.
- Words: nothing on the screen says or implies the ice will hold or that someone is ready ("all set",
  "ready", "good to go", "done", "you're covered"), and the last line is always there.
- Every item in the *gear* answer is on the list.
- Phone and web: dimming every line changes nothing else on the screen; nothing is sent to the
  server; the share sheet closing never says *Sent*; sign-out clears it; on-ice mode starts the same
  with or without it; the phone's list opens from a cold start in airplane mode.

## Size

One pull request, about 1,500 lines with tests: core, the phone screen, the web screen. It needs a
mock first. The phone half needs a new build to try on a device.

## Out of scope — what we won't build

- **An overdue alarm, a check-in timer or "you're late" of any kind.** People would rely on it, and a
  dead battery or no signal would break it exactly when it mattered.
- Sending a text for you, following your location, or sharing it live.
- A finished state, a score, a streak, a badge, or any trace of the check on a report or profile.
- Asking for the check before on-ice mode, recording or posting.
- Notifications about it.
- Reading the phone's battery and telling you it's fine.
- Advice on which gear to buy, or gear picked by ice thickness.
- Any wording about whether to go.

## Open questions for the founder

1. **Where should it live?** Options: (a) a button beside *Directions* on the lake page, and on the
   *You* tab for when there's no signal; (b) the *You* tab only; (c) inside on-ice mode. *I recommend
   (a).* By the time on-ice mode is offered you're at
   the lake, and the dry clothes are at home.
2. **Should it ever bring itself up?** Options: (a) only the changed line after someone taps
   *Directions*; (b) never; (c) a notification on a morning you've looked at a lake. *I recommend
   (a).* (c) would be the first thing people turn off.
3. **Can people tick things off?** Options: (a) lines dim when tapped, and nothing marks the end; (b)
   a list you only read; (c) real checkboxes with a finished state. *I recommend (a).* (b) is safest
   but clumsy when you're packing, and (c) is the green light we're trying to avoid.
4. **Should the text tell the friend when to worry and what to do?** Options: (a) yes: a time, call
   me, then 911; (b) only where I am and when I'll be back. *I recommend (a).* A friend with a plan
   does something. The skater can delete it.
5. **Should Gli prompt for the "I'm off the ice" text?** Options: (a) no, the button is just there;
   (b) offer it when you stop a recording. *I recommend (a) to start.* (b) is tempting, but people
   would come to expect the prompt, and it only works if they recorded.
6. **Is this the right list?** Mine adds a helmet and a pole to your sketch, to match Know Before You
   Go. Options: (a) that list; (b) your original six; (c) have two or three experienced skaters edit
   it first. *I recommend (c), starting from (a).*
7. **Should your gear choices follow you to a new phone?** Options: (a) no, they stay on the phone;
   (b) save them to the account. *I recommend (a).* Setting it up again takes a minute, and we'd
   rather not hold a record of what safety gear someone does or doesn't carry.
