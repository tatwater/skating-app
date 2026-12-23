# The phone app opens offline: it starts with no signal, and the lake you're on is there

> **Feature — noted 2026-12-22, unscheduled.** The founder: come back to it after the mobile redesign,
> since the app on their phone is far behind. It blocks the
> [Emergency screen](./emergency-contacts.md) and should be done with it or before it. Delete this doc
> when it ships.

Two halves of one promise. Someone standing on a lake with no bars should be able to open Gli, and
should find everything the phone could have known about that lake already there.

## 1. The app may open to a blank screen

**From reading the code, not seen on a phone.** A signed-in skater who opens Gli from cold with no
signal gets nothing on the screen, for as long as there is no signal:

1. `RootNavigator` (`apps/mobile/app/_layout.tsx`) asks the server who is signed in:
   `useQuery(api.profiles.current)`. Convex keeps nothing between launches, so offline it stays
   `undefined`.
2. `resolveEntryRoute` (`packages/core/src/entryRoute.ts`) reads `undefined` as *loading*.
3. For *loading*, `entryGroup` answers `null` and `RootNavigator` draws nothing.

So the map, on-ice mode and offline reports are all behind a door that needs signal. It should only
happen from cold: an app that was already open when the signal went keeps its profile. A phone that
died and restarted, or an app Android closed to save memory, is from cold.

The *Report* tab waits on the same answer a second time, so opening the door isn't enough: until it is
fixed there too, nobody can start a report from cold with no signal. That includes *Someone went through
the ice* (D503), which is the one most likely to be written on a lake with no bars.

**How to check** (a current build, on the Pixel, two minutes):

1. Sign in with signal and open a lake.
2. Force-stop Gli from Android's app settings. Swiping it away isn't enough.
3. Turn on airplane mode, with Wi-Fi off too.
4. Open Gli and wait 30 seconds.
5. *Expected if the reading is right:* the splash screen or an empty background, and no tabs. Turn
   airplane mode off and it fills in.
6. Do it once more with the phone restarted in airplane mode. That also shows whether Clerk itself
   finishes loading offline (`isLoaded`), which reading the code can't settle.

**The likely fix.** Remember the last answer to "who is this" on the phone, and open from it.

- After each good answer, keep what the door needs: the Clerk user id, that onboarding and the
  acknowledgment were done, and the suspension fields. In `prefsDb.ts` beside the other preferences.
- With no answer after a few seconds, or as soon as the phone says it's offline, open on that memory
  if the Clerk user id matches. The server's answer replaces it whenever it comes.
- It opens the door to *reading* and to the offline queues only. The server still checks every write,
  so a suspended or deleted account gains nothing it could send.
- Nothing remembered (a new phone, or signed out): show a real screen that says there's no signal,
  with the Emergency button on it. Never a blank one.
- Signing out clears it, as it clears the other caches.
- `resolveEntryRoute` is shared with the website and pure, so the new input is tested there.

## 2. The lake you're on, with no network calls

**The founder's rule (2026-12-22):** the lake a skater is on should show any cached information
associated with it, with no network calls, emergency and rescue numbers included.

What the phone keeps today, and what it doesn't:

| About the lake | Kept on the phone today |
| --- | --- |
| Name, outline, state, time zone | Yes, for the 50 lakes opened last (`bodyCache.ts`) |
| Recent report cards | Yes (`reportCache.ts`) |
| Hazards | Only while the app stays open; nothing survives a cold start (the register's *On-ice path debts*) |
| Put-ins, parking, the nearest town | No |
| Weather and forecast | No (A06h hole 9) |
| Bays and landmarks | No |
| Emergency numbers | Not built. They ship inside the app rather than being fetched, so only the state is needed |
| Map tiles | Built and switched off (Phase 09b) |

What it should do:

- **Save the whole lake at once.** One stored row per lake with everything above, written when a lake
  is opened with signal and again when a skater is within about a mile of one, or taps *Directions*.
  They usually still have signal in the car.
- **Show it at once, then refresh.** The lake page draws the saved copy first and says how old it is:
  *Saved Saturday, 9:10 AM*. Old hazards keep their own age words, and a missing one never reads as
  clear (D3).
- **Nothing on this path waits for the network.** A test can hold that: the lake page renders from a
  stored row with every query left unanswered.
- **Bounded.** 50 lakes, as now. The founder's favorites question is open: keep favorites past 50?
  *Recommended: yes, favorites first.*

## Order

The blank screen first, since nothing else shows without it. Then the stored lake row, then the
Emergency screen on top of both.
