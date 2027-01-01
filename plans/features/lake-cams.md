# Lake cams — see the lake before you drive to it

> **Feature — scoped 2027-01-01, unscheduled.** The founder: show public lake cameras in the app, in our
> own viewer if at all possible, with a gallery, a minimap, and a mark on the map showing where each
> camera is and which way it points. Linking out is fine where nothing else works. The founder answered
> the scoping questions the same day (*Settled*, below). Nothing is built. Delete this doc when it ships.

**It's feasible, in our own viewer, for a useful set of cameras.** Playing video is the easy part. The
work is in three other places: permission to show each camera, noticing when one dies or freezes, and
somebody placing each one on the map, because no source says which way a camera points.

## Why it's worth building

- **Skaters already do this by hand.** 43 of the 2,472 messages in the community corpus mention a
  webcam, and the links go to marinas, yacht clubs and a steamboat company. A morning email that
  prompted this doc was one person's tour of four of them.
- **It fills the gap between satellite passes.** Sentinel-2 comes every few days and can't see through
  cloud. A camera is there this morning.

## Settled 2027-01-01

Each gets its `D#` when it's built.

1. **Staff may add cameras by hand,** as an exception to D70. What D70 fears is text nobody can tell has
   gone stale. A camera row is checked by a machine many times a day and says so itself when it goes
   dark. The direction it points is the one part nothing checks.
2. **Cameras on the lake's page and still pictures are built together,** steps 1 and 2 below.
3. **The founder writes to camera owners,** from their own address (*The letter*, below). Since ruling 7,
   only two owners need a yes first; to anyone else a letter is a courtesy.
4. **The app won't ask for reports made from a webcam** (the founder's leaning: "we might not allow"
   them). Once a camera is in the app, everyone can look for themselves. This narrows D191, which counts
   one as a report from the shore.
5. **Skaters can suggest cameras,** and staff should need little more than *Approve*.
6. **A camera that goes dark stays listed, marked off.** People can see we know about it, so nobody adds
   it again. Only its picture goes. **The same goes for a camera that was already dark when we found
   it,** as long as it looks at a lake. One with no lake in view is kept for staff only.
7. **Only an explicit "no" stops us showing a camera.** Silence doesn't. Anything else we show, and take
   down when its owner asks. The way to ask ships with the first cameras (*Taking a camera down*).
8. **A camera we may not show is still listed,** and opens its owner's site in a new tab. That covers an
   owner who forbids it now and one who asks later. The one exception: staff can hide a camera completely
   when its owner doesn't want the link either, or it shows somebody's home.
9. **An old picture goes amber at six hours and red at a day,** and comes off at three days. (The founder
   said two or three; three is my pick.)
10. **Forms open the way a report does,** as the inset card over the lake's sidebar (`InsetCard`), so the
    map stays put: suggesting a camera, and asking for one to come down.
11. **Machinery watches every camera as if it were a job** (*Watching them*, below).
12. **No gallery for now.** Browsing by camera belongs in a later Explore that filters, not on a page of its
    own (*Later: browsing by camera*, below).

## What I checked (2027-01-01, late morning)

### The cameras the founder was sent

| Camera | How it's served | Can we show it? |
| --- | --- | --- |
| Mirror Lake, Lake Placid | Skyline's page wraps a YouTube stream that belongs to the Ausable Freshwater Center | **Yes.** Live, and its owner allows embedding. Use YouTube, not Skyline |
| Memphremagog at Newport | WCAX's YouTube stream | **Yes.** Live, and embedding is allowed |
| Moosehead at Rockwood | maine-webcams.com embeds four fixed YouTube videos | **Yes, but not from that page.** None of its four played. The same cameras were live on YouTube at newer addresses |
| Lake Morey | One picture on the resort's page, replaced every five minutes | **Yes.** An ordinary picture, not a stream, and nothing forbids it |
| Island Pond | A YouTube stream | **Yes.** Live, embedding is allowed, and the founder has looked at the view |

**The Moosehead result shapes the design.** A YouTube stream gets a new address when it restarts, so a
saved address goes dead. We have to follow the channel, not the video.

**The launch list is in [`lake-cams-sources.md`](./lake-cams-sources.md):** 37 cameras to show, 6 that open
their owner's site, and 13 that go in marked off.

### Is there a national database?

Two come close, and one regional feed is better than either.

| Source | What's there | Terms | Verdict |
| --- | --- | --- | --- |
| **New England road cameras** ([developer portal](http://nec-por.ne-compass.com/DeveloperPortal)) | 494 cameras in Vermont, New Hampshire and Maine, 395 online. Still pictures, no key | Use and redistribution allowed, with credit; revocable | **Use it, for a hand-picked few** |
| **USGS river and lake cameras** ([API](https://api.waterdata.usgs.gov/docs/nims)) | 1,471 nationwide; 110 usable entries in New York, 3 in Maine, 9 in Massachusetts, **none in Vermont or New Hampshire**. Stills every 5 to 60 minutes, with history and a time-lapse | Federal; published for public use | **Use it.** Few, but the cleanest source there is |
| **YouTube** | Most private lake cameras I found | Embedding allowed with [firm rules](https://developers.google.com/youtube/terms/required-minimum-functionality) | **Use it** |
| **Windy webcams** ([API](https://api.windy.com/webcams/docs)) | The largest worldwide catalog. I couldn't count ours without a key | Free: small pictures, credit and a link, Windy may show ads. Full size is €9,990 a year | **Use it to find cameras.** Display only if the count is worth it |
| **New York and Massachusetts road cameras** | Separate state systems | Not read yet | Later |
| **Skyline, EarthCam, maine-webcams.com** | Directories of other people's cameras | Skyline forbids copying and allows only its own embed code | **Use them to find the owner,** then go to the source |

### Do road cameras see lakes?

I measured every government camera against our corpus, then opened pictures from those nearest a shore.

| | Online | Within 250 m of a listed water body (2 ha and up) | Of those, pictures opened | Show the water well |
| --- | --- | --- | --- | --- |
| Vermont roads | 86 | 14 | 12 | **5**, and 2 more catch a sliver |
| New Hampshire roads | 180 | 13 | 4 | 0 |
| Maine roads | 129 | 5 | 4 | 0 |
| USGS, New York | 80 | 6 | 3 | **2** |

I also opened 13 road cameras between 250 and 500 m from a shore. None showed water, so it isn't worth
looking farther out.

**The good ones are very good.** The Vermont causeway cameras look straight across Lake Champlain: US-2
at the Milton sandbar, US-2 and VT-78 at Alburgh. VT-14 shows Hardwick Lake. USGS has Champlain at Port
Henry and the lake's outlet at Rouses Point. **The rest look at pavement.** A camera 15 m from Canobie
Lake shows only the highway, and USGS's Owasco Lake camera shows a measuring stick.

**The feed can also have the wrong place.** Two Maine pictures print a different town from the one the feed
gives: its Sherman camera says Hampden, and its Waldoboro camera says Wesley.

So **nearness can suggest a camera, but a person has to look at the picture before it goes in.** Nothing
is added automatically.

### The "huge public IP camera site"

That's Insecam, or something like it. **Don't use it, even to look.** It lists cameras whose owners
never changed the password, so being listed isn't permission. We'd be showing people's property without
their knowledge, under our name. The practical case is as strong: there's no one to ask, and nothing
reliable says which lake a camera is on. Every camera we show has an owner we can name.

## The design

### Three kinds of camera, one viewer

| Kind | In the viewer | What the skater is told |
| --- | --- | --- |
| **Live video** (YouTube) | YouTube's own player, started by a tap | "Live", the channel's name, when we last checked |
| **Still picture** (USGS, roads, any owner who hasn't said no) | Our viewer, refreshed while open | How old the picture is, always |
| **Link** (an owner who says no, or a player we can't use) | A card with the name and place, and a button that opens the owner's page in a new tab | That it only plays on the owner's site |

Nobody's yes is needed for a link, so a "no" never makes a camera disappear.

**YouTube's rules shape the screen.** Nothing may cover the player, so our time and credit go beside it.
The player is at least 200 by 200 pixels. Only one on a screen may start by itself, so a list of cameras shows
pictures and plays nothing until it's tapped.

### Where it shows

1. **The lake's page,** first and most important: *Lake cams*, opened the way satellite imagery is. Like
   imagery, a camera is something about one lake, not a way to look at the whole map (D146). A lake with
   no camera shows nothing.
2. **The map:** a camera mark with a wedge for the direction it looks. Always there for the open lake;
   a *Lake cams* switch in the layers menu shows them everywhere. Hazard marks stay on top and always
   win a tap (D3).

**Later: browsing by camera.** The founder is exploring an Explore that filters the map instead of listing
the lakes in view (*Drift · Map modes* in Paper, *Gli • Web App • Review 4*). My suggestion for it: a *Has a
camera* filter beside *Favorites only*, a small camera on the lake labels, and a picture with its age in the
label when one is pointed at. Then nobody has to find a page, and it combines with the others: favorites that
have a camera and a report this week. The gallery boards are kept in the mock, marked *Later*.

### What a picture may and may not say (D3)

- **Its age is always with it,** in a bar under the picture. Never on top: these cameras print their own
  captions, in every corner. **At six hours** it's called the *last picture*, in amber. **At a day** it
  turns red and says the lake may have changed. **At three days** the picture comes off, and the page says
  when the camera was last seen. Someone could drive to a lake because of an old picture of good ice.
- **One standing line,** to be workshopped: *"One view, from a distance. It can't show how thick the ice
  is, or what's out of frame."*
- **The app never reads the picture.** No "looks frozen", no score, no label from a model. A later idea
  that does needs its own ruling (L6).
- **A camera changes nothing else:** not a hazard's age, a lake's rank, or a report.
- **No "report what you see" button,** and the report sheet's shore choice says it means being there in
  person. We can't tell when somebody looked at a camera instead, so this is wording, not a refusal. The
  same goes for marking a hazard. Email already read into reports under the old rule stays as it is.

### How we know a picture is fresh

- **The road feed's own time can't be trusted.** Every camera in a state had nearly the same time, which
  is when the feed was put together. The clocks printed in Vermont's pictures ran two to seven minutes
  behind it. One New Hampshire camera's printed clock was 17 minutes ahead.
- So we keep **when the picture last changed**, and say "picture changed 11:50 AM", not "taken at".
- **A picture that stops changing ages like any other,** whatever its page says: amber, red, then off. One at Schoodic
  Lake has been stuck since June 23, 2026, and its page still shows the picture.
- **YouTube's poster is never shown as the lake.** Many are old photos: Chocorua's shows summer water, and
  Champlain Marina's is dated September 2023. A card for a YouTube camera has our own drawing of the
  lake and *Watch live*, never the poster.

## How it works

- **A `lakeCams` table.** One row per camera: its water body, name, kind, address or channel, where it
  stands, the direction and width of its view, its owner, the credit line, **why we may
  show it** (written terms, or none found against it, and the date we looked), any "no" from its owner, and
  its last check. At most 24 to a lake (Champlain has 17 on the list already) and 500 in all, so reading them all stays
  bounded. Merging or removing a lake carries its cameras, like its landmarks.
- **Staff add cameras in the console:** paste an address, look at the picture, drop a pin, turn the
  wedge. Nothing upstream gives the direction, so that step is always a person's.
- **A checker runs on a schedule.** YouTube allows 10,000 units a day. One unit checks 50 streams, so
  100 cameras every ten minutes costs about 290. When a stream ends, we find its new address in the
  channel's public feed, which lists its newest 15 videos and isn't counted against that. It had
  Moosehead's. A channel with several cameras is matched by title, and staff are asked when that's
  unclear. YouTube's own search, limited to 100 a day, is the fallback.
- **Stills go through our own relay,** a Cloudflare Worker that keeps **only the newest picture** in R2,
  over the last one. Skaters' phones then never hit a marina's server or a state's. USGS pictures can
  load directly.
- **The road feed is heavy.** It has no list of single pictures: it sends a whole state at once, 15.6 MB
  for Vermont. Every half hour in daylight is about 300 MB a day for Vermont alone. Before building, ask
  whether one camera can be requested. Start with Vermont only.
- **A dark camera stays where it is, marked off:** *"This camera is off. Last seen December 28."* Its mark
  on the map turns hollow, and it drops to the end of the lake's list. The checker keeps trying, and it comes
  back by itself. After a week it's listed for staff, in case it has moved. Only staff remove one, when
  its owner says it's gone for good.
- **One that has never worked for us says so:** *"This camera is off. We haven't seen it working yet."*
- **A camera with no lake in view is kept as a staff-only row** with the reason, so a suggestion of it is
  recognized. Skaters never see it.
- **Cameras on the same spot share one mark,** with a count.

### Watching them

A *Lake cams* page in the console's Machinery, one row for each camera, those needing a look first.

- **On every row:** its type, its lake, how often it was opened this week, and how old its picture is or
  whether it's live.
- **For one camera:** when its picture last changed and how often it usually does, how much of the last 30
  days it was up, its past trouble, what skaters see right now, what lets us show it, and who placed it.
- **Health marks:** how fast it answers; stuck on one picture; a blank or black picture; a sudden change in
  the picture's size; a new address or a certificate about to lapse; embedding switched off; open flags. The
  blank check looks at brightness only, and never at the ice.
- **Across the top:** how many are showing, live, fresh and off, and the day's YouTube units.
- **"Usually" is learned from each camera,** so one that changes every two minutes and one that changes
  hourly are each late by their own clock. What skaters see keeps to six hours, a day and three days.
- **Opens are counts by day, never who.** They come from our own table, so the page needs no analytics tool.
- **Actions:** check now, edit, take it down.

### Suggesting a camera

*"Know a camera here?"* sits with a lake's cameras, below any that are off, and in *About* on a lake that
has none.

1. **The skater pastes a link.** They can also drop the pin and turn the wedge, and somebody who knows
   the spot will do that better than we can.
2. **We check what we can:** whether we have it already, dark ones included, and for YouTube, whether it's live and may be
   embedded. Our server looks up YouTube addresses only. It never opens any other address a stranger
   typed.
3. **It lands in the console's Inbox, with the other requests.** Staff see the link, the map with the pin
   and wedge in place, and *Approve* or *Decline*. They move the pin or wedge only if it's wrong.
4. **Staff look for a "no" first.** The request carries a link to the owner's site and its terms. If
   nothing there forbids it, *Approve* shows the camera. If something does, it goes up as a link.
5. **The skater hears back,** as with any request.

One look by a person stays: does the picture show the lake, and not somebody's yard?

### Taking a camera down

Showing a camera until its owner objects only works if objecting is easy. **This ships with step 1.**

1. **Two ways to ask.** Most owners won't have an account, so the public support page gets a *Camera
   owners* section with the support address. In the app, the flag on an open camera asks *What's wrong?*, and
   *It's my camera* opens a short form. The other choices there are a wrong place, a wrong direction, the wrong
   lake, and somebody's home.
2. **Both land in the Inbox's Support lane,** where email to support already goes. A request from the app
   arrives with its camera attached; staff pick the camera for one that came by email.
3. **Staff press *Take it down*, then check who asked.** A wrong takedown costs skaters one picture for a
   day, and staff can undo it. So nobody has to prove anything first.
4. **The picture stops at once, everywhere.** Our copy is deleted and the cache cleared, our relay refuses
   that address, and the YouTube player goes.
5. **The camera stays as a link** to the owner's site, in a new tab. The "no" stays on its row, so neither a
   new suggestion nor a staff edit can turn the picture back on without the owner's yes.
6. **One exception** (the founder, 2027-01-01)**:** if the owner doesn't want the link either, or the camera
   shows somebody's home, staff hide it from skaters and keep the row.

## Privacy and permission

- **People appear in these pictures.** One Ebeemee picture had somebody at the shore beside their
  vehicle. We keep one picture, never an archive, and don't show cameras aimed at a house or a beach.
  Anyone can flag a camera, and an owner can have it taken down (above).
- **YouTube learns something about the viewer** once its player loads, so it loads on a tap, through
  YouTube's privacy-enhanced address. `PRIVACY.md` names it.
- **A picture belongs to its owner even when nothing forbids copying it.** Our relay copies it and serves it
  again. Offering a takedown lowers that risk but doesn't remove it, since we choose the pictures, not our
  users. Worth one question to a lawyer before launch.
- **A new `L#`** in the legal register at build: YouTube's terms, the road agreement, and
  pictures shown with takedown on request. The credits join the register in `04-integrations.md`.

## The work

| Step | What a skater gets | Size with tests |
| --- | --- | --- |
| **1. Cameras on the lake's page (web)** | YouTube and links on a lake's page. The table, the console editor, the checker, **taking a camera down, the Machinery page** | ~5,000 lines, at the limit for one pull request |
| **2. Still pictures and the map mark (web)** | Lake Morey, the Champlain causeways, USGS and the marinas. The relay, the frozen-picture rule, the wedge | ~3,000 lines |
| **3. Suggest a camera (web)** | The form, the Inbox item, the answer back | ~1,200 lines |
| **4. The map's switch (web)** | Every camera on the whole map, from the layers menu | ~600 lines |
| **5. The phone** | All of it. Video needs a web view the app doesn't have (`react-native-webview`), so a new build; YouTube also requires the app to identify itself there | ~2,500 lines |

About 12,500 lines in five pull requests, estimated from ones of similar shape. **Steps 1 and 2 are one
build in two pull requests,** back to back, since together they pass the 5,000-line limit. Neither waits
on an owner's answer. If all five are scheduled at once,
this is a phase by `plans/README.md`'s rule and should become one.

**The mock:** *Gli · Lake cams* in Paper, 28 boards, for the founder to review.

## Tests owed

- Age: no path shows a picture without its age, without amber at six hours or red at a day, or at all past
  three days (`fast-check` over clocks that run ahead, behind, or stop).
- Words: nothing about a camera says or implies ice will hold.
- The checker: a stream that ends, restarts under a new address, or goes private; a picture that
  freezes; a source that's down. One camera's failure never stops the others. A dark camera stays
  listed, shows no picture, and comes back by itself.
- The relay fetches only the addresses it's given, and keeps one picture each.
- Machinery: late is judged by a camera's own pace, and opens are counted without a user.
- A hazard mark over a camera mark takes the tap.
- A suggestion: a duplicate is caught, only YouTube addresses are looked up, and approving one whose
  owner forbids it gives a link and never a picture.
- A takedown: the stored picture is deleted, the relay refuses its address, the camera still shows as a link,
  and no suggestion, edit or checker run brings the picture back without the owner's yes.
- Merging, splitting and removing a lake.

## Not building

- An archive or our own time-lapse of anyone's camera.
- Reading ice from pictures with a model.
- Anything from a list of unsecured cameras.
- Copying video through our servers. YouTube forbids it, and elsewhere it's the expensive part.
- Automatic import from any directory.

## Not checked

- Whether the channel feed catches every restart. It worked for four channels on one day.
- How many listed lakes Windy covers. Needs a free key, which is a founder sign-up.
- New York's and Massachusetts's road cameras.
- What the good cameras show at night.

## The letter

A draft for the founder to change and send to the two owners whose cameras we can't show without a yes:
Point Bay Marina and Hero's Welcome. The answer is kept with the camera.

> **Subject:** Your lake camera, and people who skate
>
> Hi,
>
> I skate on wild ice around here, and a lot of us check your camera before we drive out. Thank you for
> keeping it running.
>
> I make a free app called Gli, where skaters share what they find on the ice. I'd like to show your
> camera on the page for [lake], with your name on it and a link to your site. We'd keep only the newest
> picture, never a collection, and your server would hear from us about every [ten] minutes, however many
> people are looking.
>
> If you'd rather we only link to you, or leave it out, that's fine. If you ever change your mind, tell
> me and it comes down that day.
>
> Is it all right if we show it?
>
> [name]
