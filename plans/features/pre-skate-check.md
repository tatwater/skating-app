# Pre-skate check — "Heading out?"

> **Feature — scoped 2026-12-22, cut down the same day to a page people read; unscheduled.** The
> founder: *"This one is interesting. I think we should scope it and put it into a feature doc we can
> come back to later!"* One small pull request, no server work. No register row in `07-roadmap.md`
> yet: add one when it's scheduled. Delete this doc when it ships.

## The problem

Much of how a fall through the ice goes is settled before anyone steps on it: the dry suit is zipped
all the way, the claws are where cold hands can reach them, there are dry clothes in the car, and
someone knows where you are. People know this. They forget it on a cold morning while they're looking
at the ice.

A short list helps. The risk is that finishing a list starts to feel like permission, so this one
can't be finished.

## What exists today (checked 2026-12-22)

- **Know Before You Go** (`packages/core/src/knowBeforeYouGo.ts`, D296) asks at sign-up and once each
  season, and keeps a record. Two of its seven questions overlap: *shore-plan* (someone on shore
  knows where I'll be and when I'm due back) and *gear* (a helmet, ice claws, a throw rope, and a
  pole to test with).
- **On the website, *Getting there* is a tab** on the lake page (`LAKE_TAB_LABELS` in
  `apps/web/src/components/skater/lake/lakeSearch.ts`, drawn by `AccessTab.tsx`). *Directions* is
  inside it. The tab is there for every lake, even with nothing on file.
- **On the phone, *Getting there* is a section, not a tab**, partway down the lake's page
  (`apps/mobile/src/components/AccessSection.tsx`). It isn't drawn for a lake with no known put-in
  or parking, which is most of them. *Directions* is a separate button near the top
  (`FavoriteButton.tsx`), also missing when there's nowhere to send you.
- **On-ice mode** is offered within about 300 meters of the lake: too late for anything left at home.
- **With no signal**, a lake's page on the phone only shows its loading state (`WaterBodyDetail.tsx`),
  and the website doesn't open.

## The design

### Settled 2026-12-22

- **It's read, never interacted with.** No ticking, no dimming, and nothing remembered from it.
- **There's no text to send.** One line says to make sure someone knows.
- **It shows in *Getting there*** as well as beside *Directions*.
- **No overdue alarm**, because people would rely on it.

### Where it is

A quiet button, **"Heading out?"**, opens one screen.

| | Where |
| --- | --- |
| Website | At the top of the *Getting there* tab, above the put-ins. *Directions* is in that tab, so one button covers both. |
| Phone | Near the top of the lake's page, beside *Directions*, and at the end of the *Getting there* section. The top one shows even when the other two don't. |
| Phone, no signal | On the *You* tab, since the lake's page won't load. |

It never opens itself, and it never stands between a skater and on-ice mode or a report.

### The screen

> **Before you leave**
> Dry clothes, in something waterproof
> Phone charged
> Helmet
> Make sure someone off the ice knows where you are and when you expect to be back.
>
> **At the shore, before you step on**
> Dry suit, if you wear one: zipped all the way. Have a friend look.
> Claws where you can reach them with cold hands. Give the cord a tug.
> Rope where you can grab it, not under your lunch
> Pole in your hand
> Phone somewhere warm and waterproof
>
> *This is about your gear. It can't tell you anything about the ice. Test that yourself, from the
> first step and all day.*

Plain lines, with no circles or boxes that look tappable. The last line is always there. Nothing about
the lake, its weather or its reports is on this screen, so it can't be read as a verdict on them.

**Gear choices go too.** "Which of these do you use?" was there to keep a tapped-through list short.
For ten lines you read in fifteen seconds, "if you wear one" does the same job, and the app keeps no
record of who carries what.

### Beside its neighbors

- **Know Before You Go** checks once a season that you know this. This reminds you on the day, and
  doesn't count toward it. A test holds that everything in the *gear* answer is on this list, which
  is why it has a helmet and a pole.
- **The thin-ice banner** (`plans/features/thin-ice-warning.md`) could link here. An accident report
  (`plans/features/accident-reports.md`) shouldn't: it would read as "here's what they should have
  done".
- **On-ice mode** doesn't mention it.

## Data shape and migration

None. The words are one constant in core that both apps show. Analytics may count that the screen
opened.

## Tests owed

- The words: nothing says or implies the ice will hold or that someone is ready; the last line is
  always there; the *gear* answer is covered.
- The screen has nothing to tap but the way out, and saves nothing.
- Phone: the button shows on a lake with no access on file, and the list opens from a cold start in
  airplane mode. Website: it's in *Getting there* with and without put-ins.

## Size

About 400 lines with tests, down from 1,500. It's small enough to ride along with another skater-app
pull request. It needs one quick mock.

## Out of scope — what we won't build

- An overdue alarm, a check-in timer, or following your location.
- Texts, whether sent for you or written for you.
- Ticks, a finished state, a streak, or any trace of the list on a report or profile.
- Asking for it before on-ice mode, recording or posting, or notifications about it.
- Gear advice by ice thickness, or any wording about whether to go.

## Open questions for the founder

1. **Should it ever bring itself up?** Options: (a) never, it's just there; (b) a notification on a
   morning after you've looked at a lake. *I recommend (a).* (b) would be the first thing people turn
   off. I've dropped my earlier idea of changing the button's words after someone taps *Directions*,
   since it meant remembering something for very little.
2. **Should it also be on the phone's *You* tab?** Options: (a) yes, so it opens with no signal; (b)
   no, only on the lake's page. *I recommend (a).* At a lake with no service it's the only way in.
3. **Is this the right list?** Mine adds a helmet and a pole to your sketch, to match Know Before You
   Go. Options: (a) that list; (b) your original six; (c) have two or three experienced skaters edit
   it first. *I recommend (c), starting from (a).*
