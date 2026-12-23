# Emergency contacts: the right call from the ice, with cold hands and no data

> **Feature, scoped 2026-12-22, not scheduled.** The founder asked for an Emergency button in
> on-ice mode that sends anyone in real trouble to 911, and lists local non-emergency numbers for a
> skater who is unhurt but stranded. This doc answers whether public information supports that and
> recommends a design. Nothing is built, and nobody was called or contacted. Every number and its
> source is in [the sources table](emergency-contacts-sources.md). Delete both docs when it ships.

## Can we build this?

**Yes, all from public information, but not as a list of local numbers to try first.** In all four
states, being stranded on the ice is a search-and-rescue call even if nobody is hurt, and 911 is the
way in. The people the founder had in mind (wardens, the volunteer fire department, whoever has the
airboat) are the people 911 sends. So the button should be mostly 911 and *where you are*: a very
large call button, coordinates ready to read aloud, and a few words to say. Below that it can carry
one state agency line in Maine, New Hampshire and New York, each published by the agency itself.
County, fire-station and private-rescuer numbers should stay out. They go stale, they contradict
each other, and each one is a chance to lose twenty minutes calling somebody who then says to hang
up and dial 911.

**The one thing to decide first:** this turns the original idea around. The list for "okay but
stranded" becomes 911 too. The founder agreed on 2026-12-22 ([question 1](#open-questions-for-the-founder)).

## What the research found

All pages were read 2026-12-22. **Archive** means the Internet Archive's copy of the agency's own
page, with its capture date, because the live site refuses automated reads.

### 1. Stranded or lost, but not hurt: who do the authorities say to call?

| State | Answer | How directly it's said |
| --- | --- | --- |
| Vermont | **911** | In practice, and by State Police encouragement not to delay calling |
| New Hampshire | **911** | By practice only. No sentence from Fish and Game says so outright |
| Maine | **911** | Said outright for a lost person, by the agency responsible |
| New York | **The Forest Ranger line** on paper; in practice rangers send callers to 911 for a location | Contradictory, so read below |

**Vermont.** The State Police release on a stranded hiker says Vermont "does not hold people who
call for backcountry assistance financially liable for their rescues" and that people are encouraged
"not to delay calling the authorities for fear of being billed". That hiker called 911
([release](https://vtstatepolice.blogspot.com/2026/02/berlin-barracks-rescue-of-stranded.html),
archive 2026-02-10). The dispatch page says "If you have an emergency, please call 911. Otherwise,
please contact your local barracks"
([dispatch](https://vsp.vermont.gov/divisions/support/dispatch), archive 2026-05-01). The Green
Mountain Club, which isn't a government source, puts it plainest: "If you need help, call 911.
Rescuers would rather you contact them before it is too late"
([staying safe](https://greenmountainclub.org/hike/plan-and-prepare/staying-safe/), live).

**New Hampshire.** Fish and Game runs the rescues. Its releases show lost, uninjured people calling
911, and that call supplying the location: "that call provided GPS coordinates for their location"
([Mount Monadnock](https://nhfishgame.com/2025/11/24/lost-hikers-on-mt-monadnock-in-jaffrey/), live;
also [Chesterfield](https://nhfishgame.com/2026/07/28/lost-person-in-chesterfield/), live). I looked
for a Fish and Game sentence saying "if you're lost, call 911" and didn't find one. Its hiking and
ice-safety pages don't say who to call.

**Maine.** IF&W's guide for people lost in the woods says the Warden Service is responsible for
finding you, and "those concerned should call 911 and they will notify the Warden Service"
([*You Alone in the Maine Woods*](https://www1.maine.gov/ifw/docs/You-Alone.pdf), archive
2025-09-17). It's addressed to the people looking for you. A March 2023 IF&W release describes
people stranded on Moosehead ice who called 911 and were found from the coordinates their calls
sent ([release](https://www.maine.gov/ifw/news-events/single-release.html?id=10622017), archive 2025-09-03). **The counterweight:** Maine's 911 FAQ describes 911 as for immediate
action to save a life, report a fire or stop a crime, and *repeated* non-emergency calls can be fined
([FAQ](https://maine.gov/maine911/using-911/faq), archive 2025-11-07). Being unable to get off the
ice in winter isn't that kind of call, in my reading, but no page says those words.

**New York.** DEC is explicit: "For most emergencies (other than those listed below), call 911. If
you are lost in the woods or see a forest fire, contact the Forest Rangers"
([contact](https://dec.ny.gov/about/contact-us), live). But DEC's own weekly reports show what
happens next. In September 2025, "Dispatch directed the hiker to call 911 so they could obtain
coordinates" ([report](https://dec.ny.gov/news/press-releases/2025/9/dec-forest-rangers-week-in-review),
live). In September 2026 a ranger again asked a caller to dial 911 for updated coordinates
([report](https://dec.ny.gov/news/press-releases/2026/9/dec-forest-rangers-week-in-review-0), live).
DEC's words are about the woods and trails, not lake ice. So the ranger line belongs on the New York
screen, second. The screen has to say honestly that DEC gives it for people who are lost.

### 2. Who does search and rescue, and how many areas is that?

| State | Responsible by law | Published line | Areas a number would need to cover |
| --- | --- | --- | --- |
| Vermont | Commissioner of Public Safety, State Police with game wardens ([20 V.S.A. ch. 112](https://legislature.vermont.gov/statutes/fullchapter/20/112)) | Ten barracks, by town | 10 |
| New Hampshire | Fish and Game conservation officers ([RSA 206:26](https://gc.nh.gov/rsa/html/XVIII/206/206-26.htm)) | One statewide dispatch, 24 hours | 1 |
| Maine | IF&W, through the Warden Service ([12 M.R.S. § 10105](https://www.legislature.maine.gov/statutes/12/title12sec10105.html)) | Three state centers, 24 hours, by county | 3 |
| New York | DEC Forest Rangers in named districts, elsewhere on request ([ECL 9-0105](https://www.nysenate.gov/legislation/laws/ENV/9-0105)) | One statewide line | 1 |

Maine also has a legal duty to notify the Warden Service by the quickest means when someone is lost
or drowned (12 M.R.S. § 10655); 911 does that.

**State numbers look stable; county numbers don't.** Two of the thirteen New York counties we'd care
about contradict the state's own list of "24-hour non-emergency" lines. Clinton County prints the
same number for reporting a death to the coroner. Franklin County's site, by a search result, calls
its number the *emergency* line for outside callers. In New Hampshire, two different numbers turned
up for one county's dispatch. New York has 62 counties and Maine has 25 answering centers.

**Nobody with an airboat, sled, 4/6-wheeler or helicopter publishes a number for the public.** They
are fire departments, state police, wardens and the Coast Guard, and dispatch sends them. In February
2026 five stranded, unhurt skaters were brought in off Charlotte, Vermont, by the State Police, three
fire departments, Fish and Wildlife and the Coast Guard together
([the release, reprinted by Vermont Business Magazine](https://vermontbiz.com/news/2026/february/03/vsp-ice-rescue-lake-champlain),
live). No skater could have assembled that from a phone list.

### 3. What 911 can and can't do from the ice

- **"No service" may still reach 911.** The FCC requires carriers to pass on every 911 call "regardless
  of whether the caller subscribes to the provider's service or not"
  ([FCC guide](https://www.fcc.gov/sites/default/files/911_wireless_services.pdf), archive
  2026-03-21). If any compatible carrier has a tower in range, the call can go. With no tower at all,
  it can't. A phone with no active plan can't be called back.
- **911 may get your location, but not exactly.** Carriers must send one within set limits. Vermont's
  FAQ says it isn't exact
  ([FAQ](https://e911.vermont.gov/frequently-asked-questions-faq/frequently-asked-questions),
  archive). Reading coordinates aloud is still worth doing.
- **RapidSOS is confirmed only for New Hampshire texts**
  ([state release](https://www.desc.dos.nh.gov/news-and-media/nh-9-1-1-updated-text-911-solution-launches-august-31-2021)).
  Don't claim it anywhere else.
- **Texting 911 is a backup.** Vermont ([text-to-911](https://e911.vermont.gov/text-911)), New
  Hampshire ([text 911](https://desc.dos.nh.gov/resources/text-911)) and Maine take texts statewide.
  New York varies by county. The FCC prefers a voice call. A text needs your own carrier's signal,
  and Vermont warns that near the state line it may reach another state. An undeliverable text gets a
  bounce-back message, so the copy should say to watch for one.
- **Satellite SOS starts by dialing 911.** iPhone 14 and later offer it outdoors with a clear sky and no
  signal ([Apple](https://support.apple.com/en-us/101573), live). So do the Pixel 9 and later, except
  the 9a ([Google](https://support.google.com/pixelphone/answer/15254448?hl=en), live). T-Mobile's
  satellite texting is open to other carriers' customers, but only if they enrolled beforehand
  ([T-Mobile](https://www.t-mobile.com/news/network/t-mobile-text-to-911-available-for-everyone),
  live). **No app can start these.** Dialing 911 is the way in, which is one more reason it goes first.
- **Near a border, 911 can answer in the other state.** That's fine, provided the caller says which
  state and town they're in. The screen puts both next to the coordinates.

### 4. Are local fire stations' own numbers worth carrying?

**No.** Most of these departments have nobody at the station. The federal registry counts all-volunteer
departments as 69% in Maine, 53% in New Hampshire, 91% in New York and 88% in Vermont
([USFA, January 2024](https://www.usfa.fema.gov/downloads/pdf/registry-summary-2024.pdf), live). One
Maine department says it outright: "call 911 - do not call the Fire Station"
([Denmark](https://denmarkmaine.org/pages/emergency-services), live). It would also mean about 2,400
departments to keep current.

### 5. Does it cost anything?

- **Vermont:** no charge, in the State Police's words above. The exception is people who leave a ski
  area's marked trails ([12 V.S.A. § 1038](https://legislature.vermont.gov/statutes/section/12/027/01038)).
- **New Hampshire:** you can be billed for the reasonable cost **if you were negligent**, unless you hold
  a Hike Safe card, a hunting or fishing license, or a registered boat, snowmobile or OHRV
  ([RSA 206:26-bb](https://gc.nh.gov/rsa/html/XVIII/206/206-26-bb.htm)). The card is $25, or $35 for a
  family, runs a calendar year, and covers any outdoor activity
  ([Fish and Game](https://www.wildlife.nh.gov/get-outside/hiking-safety), archive 2026-11-23).
- **Maine:** the commissioner *may* recover costs (12 M.R.S. § 10105). Press reports say it's rare;
  unverified.
- **New York:** no official statement found.

"It's free" is true in one state of the four. The screen can't say it in general.

### 6. Store rules and the law

- **Apple's guideline 5.1.5 says "Location-based APIs shouldn't be used to provide emergency
  services"** ([guidelines](https://developer.apple.com/app-store/review/guidelines/), live). This
  screen shows a person their own position and opens the phone's dialer. It sends nothing. That
  should pass, but it's a judgment by a reviewer, so the review notes should explain it and the store
  listing shouldn't sell Gli as an emergency tool. iOS isn't built yet, so this can't hold up Android.
- **Google Play** wants an unaffiliated app that shows government information to link its sources and
  say it doesn't represent a government
  ([policy](https://support.google.com/googleplay/android-developer/answer/9514050?hl=en), live).
  Both belong on this screen and in the listing. The Play Console also has a government-apps
  declaration to answer.
- **Our terms already say it:** "Gli is not an emergency service. In an emergency, call 911." A lawyer
  should read this screen's words with them.

## Knowing where you are with no data

**What the phone has today, from the code:**

- A position from GPS, which needs no signal.
- The name, outline and state or states of up to 50 recently opened water bodies
  (`apps/mobile/src/lib/bodyCache.ts`). Standing on one
  opens it, which caches it if there was signal at the time.
- **No counties, no towns, no put-ins.** Those are on the server.

**The smallest thing that works is no boundary data at all.** 911 routes itself, so nothing we resolve
can send the main call to the wrong place. Only the second line depends on location:

| What the phone knows | What the second line shows |
| --- | --- |
| A cached water body in one state | That state's line |
| Lake Champlain or another border water body | Both states' lines, labeled |
| Maine | All three centers, each with its counties |
| Nothing cached, or no position | Every state's line, labeled |

If showing Maine's three rows tests badly, county outlines for the four states measure about 51 KB
(12 KB compressed), from the Census 1:20,000,000 file. That scale is rough near borders, so it could
sort the rows but never hide one.

**One addition to the cache** makes the screen better: the town and the nearest put-in, by name and
coordinates, saved with each water body. A put-in is how a crew finds the shore. It should be shown
as "nearest put-in on Gli", never as the way off the ice, because the straight line to it may be the
ice that stranded you.

### The app may not open at all without signal

**Written up on its own in [`mobile-opens-offline.md`](./mobile-opens-offline.md)** (2026-12-22), with the
check to run and the likely fix. The founder will test it once the app on their phone is current.

`resolveEntryRoute` answers `loading` until the profile arrives from the server, and
`apps/mobile/app/_layout.tsx` draws nothing while it's loading. From reading the code, a signed-in
skater who force-quit the app, or whose phone died and restarted, would get a blank screen with no
signal. **I haven't confirmed it on a phone, and it should be checked first.** If it's true, an
Emergency screen inside the app's normal navigation would be missing in the exact case it exists for.
So this screen has to sit outside that gate, and work before sign-in, Convex or the profile has
answered.

## The design

```
┌──────────────────────────────────┐
│ Emergency                    ✕   │
│ ┌──────────────────────────────┐ │
│ │          CALL 911            │ │  at least 96 px tall, full width
│ └──────────────────────────────┘ │
│ Hurt or not. If you can't get    │
│ off the ice on your own, call.   │
│                                  │
│ YOU'RE HERE                      │
│ 44° 18.510′ N                    │  the largest type on the screen
│ 73° 17.202′ W                    │
│ Lake Champlain · Charlotte, VT   │
│ Good to about 30 feet, just now  │
│ [ Read it aloud ]    [ Share ]   │
│                                  │
│ WHAT TO SAY                      │
│ …                                │
│ 911 WON'T CONNECT?             › │
│ OTHER NUMBERS                  › │
│                                  │
│ Gli isn't an emergency service.  │
│ Nobody here is watching.         │
└──────────────────────────────────┘
```

1. **911 comes first and largest, the same everywhere.** It opens the dialer with 911 filled in. The
   person presses call.
2. **Your position is second.** It shows at once from the last fix, then sharpens. It always shows its
   age and accuracy. An old fix says so in plain words and never looks current.
3. **What to say is third,** short enough to read while talking.
4. **If 911 won't connect** is one tap away: move and try again, text, satellite.
5. **Other numbers** is closed by default, last, and at most three rows for a state.

**Built for the conditions.**

- **Gloves:** nothing under 64 px tall, wide gaps, no swipes, holds or typing. *Call 911* gets its own
  space, so a clumsy tap on it can only open the dialer.
- **Battery:** no map, no images, no network, no animation. One accurate fix, then stop, with a button to
  update. Recording a skate keeps going unless the person stops it; the tips say that stopping it
  saves power.
- **Offline:** the words and numbers ship inside the app. Nothing on the screen loads.
- **Bright sun, big text, screen readers:** highest contrast, holds up at 200% text, and coordinates are
  labeled so a screen reader says "forty-four degrees", not "44 degree sign".
- **No location permission:** 911, the words and every state's line still show. Where the position would
  be, one button asks for permission.
- **Copy and read-aloud:** the first version can show the sentence to read, and use the phone's own share
  sheet. Copy buttons and a spoken voice each need a native module the app doesn't have (nor does it
  have a battery reader), so they need a new build, not an over-the-air update.

### When it shows

**Everywhere, not just in on-ice mode.** On-ice mode only appears when the phone has placed you on a
water body it knows. Someone on an unlisted pond, with no fix, or whose friend borrowed their phone, is
the last person who should have to find a mode.

- **In on-ice mode:** a clearly labeled *Emergency* button, on the panel and beside the on-ice button,
  at full size. The panel's other text is too small to copy. It also has to show while a hazard is
  being marked, when the panel is hidden today.
- **Everywhere else:** in Settings, and on the sign-in and "couldn't sign you in" screens.
- **Its own route at the root**, above the sign-in gate, for the reason above.

## The words

Draft, for the founder's ear. None of them says anything about whether ice is safe. The advice on what to
say, retrying, saving battery and someone in the water is my drafting, not quoted from an agency. A
dispatcher or rescue professional should read all of it before it ships.

**On the button:** Emergency

**Under Call 911:** Hurt or not. If you can't get off the ice on your own, call. They'd rather hear from
you now than after dark.

> The second sentence paraphrases what rescuers say, and only the Green Mountain Club says it in so many
> words. Drop it if that feels like speaking for dispatch.

**Your position**

- Fresh: *Good to about 30 feet, just now*
- Rough: *Rough: could be off by half a mile. Tap to update.* (Never "move somewhere clearer": we don't
  tell someone on ice where to go.)
- Old: *This is from 12 minutes ago. If you've moved, update it.*
- None: *We can't find you yet. Tell them the lake, the town, and what you can see on shore.*

**What to say**

> I'm on the ice on **Lake Champlain**, near **Charlotte, Vermont**.
> My coordinates are **44 degrees, 18.510 minutes north, 73 degrees, 17.202 minutes west**.
> There are ___ of us. We're hurt / not hurt. We can't get off because ___.
> My battery is at ___.

- Say you're on the ice, first. They need to bring the right gear.
- Say what's between you and shore: open water, a crack, thin ice.
- Do what they tell you. Stay on the line until they say to hang up, then keep the phone free. They may
  call back.

**Someone's in the water?** *Call 911 now. Don't go to them: reach or throw something, and stay back.*

> This one stays out until a rescue professional has approved it
> ([question 12](#open-questions-for-the-founder)). Someone will open this screen for exactly this reason.

**911 won't connect?**

- *Try it even with no bars. Your phone can use another carrier's tower for 911.*
- *Still nothing? Try again in a few minutes.*
- *Text 911 if a call won't go. Put where you are first. It doesn't work everywhere, and if it doesn't,
  you should get a message saying so.*
- *Newer iPhones and Pixels can reach 911 by satellite. Dial 911, then look for the option on the
  screen. You'll need a clear view of the sky.*
- *Someone on shore can call for you. Send them where you are.*

**Save your battery:** *Keep the phone inside your jacket. Turn the screen down. Close what you're not
using.*

**Other numbers**

*These reach the people who run rescues in each state. They're not faster than 911. Call if 911 told you
to, or if you need to follow up.*

| State | The row |
| --- | --- |
| Maine | *Maine game wardens, 24 hours.* Three rows, by county |
| New Hampshire | *New Hampshire Fish and Game dispatch, 24 hours* |
| New York | *New York Forest Rangers. The state gives this number for people lost in the backcountry. They may ask you to call 911 so they can find you.* |
| Vermont | *In Vermont, 911 is the number.* |

Each row ends *From [agency's site], checked October 2026.* The section ends *Gli isn't part of any of
these agencies.*

**At the bottom:** *Gli isn't an emergency service. Nobody here is watching, and opening this screen
doesn't tell anyone.*

## Keeping the numbers true

- **One typed table in `packages/core`**: number, agency, area, what the agency says it's for, source
  link, date last checked, who checked it. The app, the tests and the store listing read the same table.
- **An owner by name.** The founder, until there's staff. A shared inbox isn't an owner.
- **Checked every October, before the season.** Open each source page in a browser and confirm the number,
  the hours and the purpose. It's five numbers. Dialing one isn't part of the check.
- **A guard test fails the build** when any number's check is more than 13 months old. That's what makes
  the yearly check happen.
- **On the phone, a stale number changes too.** An app someone never updated can't fail a build. At 13
  months the row says *We haven't checked this number since October 2026*. At 25 months the row is gone
  and 911 stands alone. 911 never expires.
- **A wrong number found mid-season** goes out as an over-the-air update that day. A phone that hasn't
  updated keeps the old one, which is another reason to carry so few.
- **If a state reorganizes its dispatch,** drop the row until the new one is confirmed. Never guess.

## What we won't do

- **Call anyone automatically,** or offer to after a countdown.
- **Watch, or look as if we do.** No check-ins, timers, "are you all right?" prompts, or "help is on the
  way".
- **Send anyone's position to Gli.** Location stays on the phone, as it does today (D12). Opening this
  screen isn't counted in a way that ties it to a person.
- **Ask someone to sort themselves first.** No "is this an emergency?" question before 911.
- **List a number we can't trace** to the agency that answers it, or a private person's.
- **Say anything about the ice** (D3): no way off it, no safer direction, no guess about how long someone
  has.
- **Promise that a call, text or satellite message will go through.**

## Tests owed

With the feature (D40):

- 911 is present, first and enabled in every state of the screen: no position, no permission, no cached
  water body, offline, signed out, refused session, suspended account, profile still loading.
- **The app opens to this screen from a cold start with no network.** On a real phone, not just in a test.
- Coordinate formatting, with `fast-check`: round-trips to within a few feet, never prints 60.000 minutes,
  handles rounding up to the next degree, and always names north and west.
- The spoken sentence matches the numbers shown.
- The second line: one state, two states, Maine, none, unknown. It never shows *nothing* because it guessed
  wrong.
- The table: every row has a source, a purpose and a check date; every number dials (`tel:` links with only
  digits and a plus); nothing is marked 24 hours unless the source says so.
- Staleness at 13 and 25 months, with a wrong device clock both ways.
- The D3 word list over all the copy, with the exceptions written down.
- The button shows while a hazard is being marked and while a skate is recording.
- A fix's age and accuracy are always on screen with it.
- 200% text, a screen reader, dark and light.
- A phone in a freezer, gloves on, in airplane mode, by hand. **Nobody dials 911 to test this.** Check that
  the dialer opens with the number filled in, then back out.

## What it would take

One PR for the screen, the table, the words and the way in from every place above; a second for the town and
put-in in the cache. The table and formatting are small. Getting the screen outside the sign-in gate is the
part to be careful with.

**Before the first PR:** a person opens the short list's pages in a browser, and someone with rescue or
dispatch experience reads the words.

## Open questions for the founder

**1. Does the screen tell an unhurt, stranded skater to call 911? Settled 2026-12-22: yes.** 911 comes
first for everyone who can't get off the ice alone, and the other numbers stay lower on the same
screen. A person can always decide to skip our advice and call one of those instead. The founder's
reason: we should have done our best to get them to the right place.

**2. Do we carry any number besides 911?**
*Options:* (a) only 911; (b) 911 plus one state agency line in Maine, New Hampshire and New York; (c) also
counties, fire departments and local groups.
**I recommend (b).** They're published by the agencies that run the rescues, there are only five, and they
help with a follow-up call. (a) is a perfectly good first version if you'd rather not own the upkeep. I'd
rule out (c).

**3. What does Vermont show below 911?** The State Police send non-emergencies to ten barracks, by town, and
don't say the phones are always answered.
*Options:* (a) just "In Vermont, 911 is the number"; (b) all ten barracks to pick from; (c) the right
barracks, once the town is cached.
**I recommend (a).** Picking a barracks with cold hands isn't useful, and it's the state's own answer.

**4. In New York, do the Forest Rangers go above 911?** DEC tells people lost in the woods to call the
rangers, and its own reports show rangers sending callers to 911 to be located.
*Options:* (a) 911 first, rangers under "Other numbers"; (b) rangers first in New York; (c) both side by
side.
**I recommend (a).** One rule everywhere is easier to remember, and 911 sends a location. It does depart from
DEC's written advice, so it's worth asking DEC (question 9).

**5. Can people reach it outside on-ice mode, and signed out?**
*Options:* (a) on-ice mode only; (b) anywhere in the app, signed in; (c) anywhere, including signed out and
before the app has loaded.
**I recommend (c).** It costs more care in the app's front door, but (a) and (b) both fail when the phone has
no signal.

**6. Which way do we write coordinates?**
*Options:* (a) degrees and decimal minutes (44° 18.510′ N);
(b) decimal degrees (44.30850, −73.28670), as phone maps show them; (c) one large, the other small.
**I recommend (c), with decimal minutes large,** but this is my weakest recommendation. The national land
search guidance reportedly puts a map grid (USNG) first and decimal minutes second, and I couldn't open the
document (so that's unverified). One question to a dispatcher settles it.

**7. Who checks the numbers, and what happens if nobody does?**
*Options:* (a) you, each October, with a test that fails when a check is over 13 months old, and the row
disappearing from phones at 25; (b) the same without the failing test; (c) no expiry.
**I recommend (a).** A failing build is annoying in exactly the way this needs.

**8. What about Massachusetts?** It's one of the app's pilot states, but it wasn't in this request and I
didn't research it.
*Options:* (a) 911 only there for now; (b) research it before anything ships; (c) hold it out of the feature.
**I recommend (a).** 911 works there, and the second line can follow.

**9. Will you contact the agencies?** I contacted no one. Maine's warden service, New Hampshire Fish and Game,
DEC and the Vermont State Police could each confirm their number, say whether 911-first is what they want
from an unhurt, stranded skater, and say how they like coordinates read.
*Options:* (a) one short email to each before building; (b) build first, ask before release; (c) don't ask.
**I recommend (b).** They'll give better answers about a screen they can see. But a no from any of them should
change that state's screen.

**10. Is "send my position to a friend" in the first version?** It would open the phone's own share sheet with
the position, the water body and the time.
*Options:* (a) yes, below 911; (b) later; (c) never, in case someone texts a friend instead of calling.
**I recommend (a),** worded *Share*, and never as large as 911. A friend on shore can call for you when your
own call won't go through.

**11. Do we mention cost?** Fear of a bill keeps people from calling, but "it's free" is only documented in
Vermont.
*Options:* (a) nothing on this screen; (b) a line in Vermont only; (c) each state's rule.
**I recommend (a).** Nobody should be reading liability law on the ice. New Hampshire's Hike Safe card belongs
with the before-you-go material, where it's useful.

**12. May the screen say what to do when someone is in the water?** People will open it for that.
*Options:* (a) one or two lines, once a rescue professional has approved them; (b) nothing but "call 911".
**I recommend (a), and (b) until they have.**
