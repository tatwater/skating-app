# Thin-ice warning: every report at 2″ or less says what that means

> **Feat — scoped and being built 2026-12-22** (branch `thin-ice-warning`). D500. Delete this doc
> when it ships; what it leaves behind is D500 and its roadmap register row.

More people are reporting, and many who read a report have never been on wild ice. We take every
report, thin ones above all, and put the context beside them: the founder's rule is that people need
more information, not less. Nothing here refuses, hides or ranks down a report.

## The founder's calls (2026-12-22)

- A report with a reading of **2″ or less** carries a warning besides the author's own words. Only
  over 2″ drops it. One or two pokes count, and so does a spot that didn't hold.
- The line is short and opens the long text in a dialog. It goes with the report into the group email.
- *Great* stays available on thin ice: the surface can be wonderful and the risk high.
- **With nothing over 2″ in the report, the audience is held to *Experienced only*** (or *Don't go*).
  One thin spot on a thicker lake leaves the author's choice alone; the warning shows either way.
- **Alerts:** no push for a report under 2″, unless the reader has ticked a box saying they are
  experienced on thin ice and want them, for favorites and nearby.
- Questions under 2″ are optional. *Held* and *didn't hold* can be said of each reading.
- Our own words throughout, never someone's from the groups, and links out to the guides.

## The rule, in core (`packages/core/src/thinIce.ts`)

| | the warning (`thinIceOf`) | under two (`.underTwo`) | thin throughout (`.throughout`) |
| --- | --- | --- | --- |
| lowest figure | 2″ or less | strictly under 2″ | under two, and nothing thicker |
| pokes | 0–2 | 0–2 | under two, and nothing thicker |
| *didn't hold* | yes | no | no |
| what it does | the banner, the mark on cards, the email | the questions, recommendations | the audience, the alerts |

Read from the stored readings at display time: old reports have it, and nothing is backfilled. The
*2–3″* button starts at 2″, so it carries the warning and nothing narrower.

*Don't go* stays pickable: it is the more careful answer, and D3 and D190 never soften it.

## The pieces

1. **Core** (done): the rule, the words, `audienceFor`, `ThinIceContext`, *held* on a quick band
   and on a spot with no figure, `thicknessTestedLine`, the two nudges.
2. **Server:** `thinIceContext` on reports (additive), the card's `thinIce`, the audience held as it
   validates, the alert rules and the new preference, the recommended card.
3. **Web** and 4. **phone:** the banner and dialog on an open report; the mark on feed cards and
   lists; the author's answers and the tested line by the thickness; the sheet's audience, questions,
   *held* / *didn't hold* and nudges; the setting.
5. **Group email:** the line under its lake, the long text above the footer, in HTML and plain text.

### Alerts

| who | a report thin throughout |
| --- | --- |
| favorited the lake, box not ticked | in the bell, marked *Thin ice*; no push |
| favorited the lake, box ticked | bell and push, which says *Thin ice* and the figure |
| nearby *great ice*, box not ticked | nothing |
| within their drive radius, box ticked | bell and push, whatever the rating; never *Great ice reported* |

It stays in digests, marked. A *Don't go* report on a favorite is news whatever its thickness, so its
push is unchanged.

## Out of scope

Refusing or hiding a report, a "thick enough" mark, a score. The accident report, the pre-skate check
and the emergency contacts have docs of their own.

## Open, for the founder

1. **The *2–3″* button carries the warning**, since it starts at 2″. It is the common early-season
   answer, so the warning will be common then too. *Recommended: leave it, and look again in January.*
