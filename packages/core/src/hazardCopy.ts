/**
 * Hazard copy (D3) — **the one place allowed to turn hazard state into words.**
 *
 * This module exists because the dangerous failure of a safety app is not a missing feature, it's a
 * reassuring sentence. Every other module produces state (`stale`, `fully_healed`, `goneCount >= 2`);
 * only this one produces language, so the rule "we never assert that ice is safe" is enforceable by
 * reading a single file instead of auditing every component.
 *
 * The three rules, all of which the research pass turned up real deaths behind:
 *
 * 1. **Decay is confidence, not safety.** An aging `open_water` pin does not mean the water closed. It
 *    means nobody has looked recently. A refrozen lead *is* thin ice, so the honest phrasing is
 *    "was open — may now be thinly skinned", never "clear".
 * 2. **"Healed" never means "safe".** A pressure ridge that heals becomes *ice sharks* — a line of
 *    refrozen blocks you can still catch an edge on. That's why `healing_unsafe` keeps the pin.
 * 3. **Silence is not an all-clear.** No alert means nothing was *reported* nearby. It is not a
 *    statement about the ice, and it is an especially weak one in v1, where the proximity watcher only
 *    runs while the app is foregrounded.
 *
 * Vocabulary is borrowed from lakeice.info (Bob Dill et al., research §7) because those terms are both
 * precise and inherently non-reassuring: *overnight ice*, *splash-out ice*, *ice sharks*, *meringue
 * ice*, *ice edge*, *rotten candled ice*, *loose-plate ridge*.
 */

import type { HazardFreshness } from './hazardDecay';
import {
  type HazardHealingState,
  type HazardVerdict,
  isProvisional,
  PASSAGE_CONFIRM_THRESHOLD,
} from './hazardLifecycle';
import type { PassedVerdict } from './reportSheet';
import { HAZARD_TYPE_LABELS, type HazardType, isPassageMarker } from './types';

/** The human label for a hazard type — "Open water / lead", not `open_water`. */
export function hazardTypeLabel(type: HazardType): string {
  return HAZARD_TYPE_LABELS[type];
}

/**
 * How current the report is. Note that none of these say anything about the *ice* — they describe the
 * age of the observation, which is the only thing elapsed time actually tells us.
 */
export function freshnessLabel(freshness: HazardFreshness): string {
  switch (freshness) {
    case 'fresh':
      return 'Recently seen';
    case 'aging':
      return 'Not confirmed recently';
    case 'stale':
      return 'Old report — unverified';
  }
}

/**
 * What an aging or stale hazard most likely means *for this type* — the sentence that has to do the
 * work of not sounding like an all-clear.
 *
 * The types that "heal" are exactly the types whose healed state is still dangerous, so each one names
 * what it probably became rather than implying it went away.
 */
export function stalenessCaveat(
  type: HazardType,
  /** What the last skater to look said of it, as the hazard carries it. */
  healingState: HazardHealingState = 'none',
): string {
  // Seen again since, by someone who didn't say they got across: the words for one who did aren't true of it.
  if (isPassageMarker(type) && healingState !== 'none') {
    return 'Crossings change hour to hour. What was last said about this one says nothing about now.';
  }
  switch (type) {
    case 'open_water':
      return 'May have skinned over since — a refrozen lead is thin ice.';
    case 'thin_ice':
      return 'May have thickened or reopened since — thin new ice can weaken in under an hour.';
    case 'overflow_slush':
      return 'May have frozen into gray ice since, or may still be slush under a skin.';
    case 'drain_hole':
    case 'wind_hole':
    case 'slush_hole':
      return 'May have refrozen since — refrozen holes stay weaker than the ice around them.';
    case 'thawed_rotten':
      return 'Cold since then does not fix this. A thawed sheet grows a hard skin overnight and gives way as it warms.';
    case 'ridge_crossing':
      return 'Crossings change hour to hour. Someone got across when this was seen, which says nothing about now.';
    case 'wet_crack':
      return 'Working cracks reopen and close daily; may be wider or refrozen.';
    case 'drilled_hole':
      return 'Likely re-skinned, but a drilled hole stays a weak spot for days.';
    case 'shell_area':
      return 'Shell ice is hard to see and lingers days after the thaw that made it.';
    case 'air_pockets':
      return 'Air under the ice insulates it — cold weather since may not have thickened it at all.';
    case 'pressure_ridge':
    case 'ice_heave':
      return 'Ridges do not heal within a season. A warm spell can open one into water; a cold one leaves refrozen blocks ("ice sharks").';
    case 'spring_current':
    case 'gas_hole':
    case 'reef_hole':
      return 'This is a permanent feature — weak every season regardless of how cold it has been.';
  }
}

/**
 * The three-tier confirm control's button labels, relabeled for the passage marker (research §4). Its first
 * is what the person did, never what the ridge lets anyone do (D3).
 */
export function verdictLabel(verdict: HazardVerdict, type: HazardType): string {
  if (isPassageMarker(type)) {
    switch (verdict) {
      case 'still_there':
        return 'I got across here';
      case 'healing_unsafe':
        return 'Crossing looks dicey now';
      case 'fully_healed':
        return 'Ridge closed here';
      case 'never_existed':
        return 'No crossing here';
    }
  }
  switch (verdict) {
    case 'still_there':
      return 'Still here';
    case 'healing_unsafe':
      return 'Healing — still unsafe';
    case 'fully_healed':
      return 'Fully healed';
    case 'never_existed':
      return 'Nothing here — never was';
  }
}

/**
 * Helper text under each verdict button. The `fully_healed` line names the consequence out loud,
 * because it is the only destructive verdict and the asymmetry is deliberate: believing a hazard is
 * present when it isn't costs a detour, believing it's gone when it isn't can kill someone.
 *
 * **A passage marker inverts the meaning of every verdict, so it needs its own copy for all three.** On
 * a `ridge_crossing`, `fully_healed` means "the crossing is *gone*" (retire a now-useless marker), not
 * "the ice is sound". Falling through to the danger-hazard text — "only if the ice here is genuinely
 * sound" — is the D3 failure mode with the sign flipped: it would tell a skater standing at a closed
 * crossing not to retire it unless the ice is safe, leaving a stale "you can get across here" marker
 * pointing people at a passage that no longer exists.
 */
export function verdictHelp(verdict: HazardVerdict, type: HazardType): string {
  if (isPassageMarker(type)) {
    switch (verdict) {
      case 'still_there':
        return 'Only if you crossed at this spot yourself. It says that you did and when. Ridges change hour to hour, so it never says anyone still can.';
      case 'healing_unsafe':
        return 'The crossing has gotten worse. The marker stays up, now flagged as dicey.';
      case 'fully_healed':
        return 'The ridge has closed here — this is no longer a way across. Two of these retire the marker.';
      case 'never_existed':
        return 'There is no crossing at this spot and there never was — the marker is in the wrong place. A moderator is told.';
    }
  }
  switch (verdict) {
    case 'still_there':
      return 'You can see it. Resets the clock on this report.';
    case 'healing_unsafe':
      return 'It has changed but is still dangerous. The marker stays up so the next skater can read it.';
    case 'fully_healed':
      return 'Only if what was reported is truly gone, not just hidden under snow. Two of these retire the marker for everyone.';
    case 'never_existed':
      return 'Not that it cleared — that there was never anything here. Use this for a pin in the wrong place, not for ice that changed. A moderator is told.';
  }
}

/**
 * A skater's own answer, said back to them, and what it did. For them alone: anyone else is told the
 * hazard's state, and one person saying it's gone doesn't change that (D3). Without it a "gone" answer
 * leaves the page exactly as it was, since it rightly moves neither the clock nor the marker.
 *
 * `day` is when they looked, inside a sentence ("today", "Thursday").
 */
export function ownAnswerLine(
  verdict: HazardVerdict,
  type: HazardType,
  /** `more`: how many more skaters have to say it's gone, this one's answer counted if it counts. */
  { day, isAuthor, more }: { day: string; isAuthor: boolean; more: number },
): string {
  // On the hazard's own page, so in the words of that page's button.
  const said = youAnswered(verdictLabel(verdict, type), day);
  if (verdict === 'still_there' || verdict === 'healing_unsafe') return said;
  const takes = more > 1 ? `${more} other skaters` : 'another skater';
  const why = isAuthor ? 'You posted this one, so yours isn’t counted. ' : '';
  return `${said} ${why}It stays on the map until ${takes} ${more > 1 ? 'say' : 'says'} the same.`;
}

/**
 * The annotation on a **disputed** suggested crossing (D64) — one skater has said the ridge is closed
 * here, which is one vote short of retiring the marker.
 *
 * It never says the crossing is unusable, because one report isn't that; it says the thing a skater
 * standing at the ridge needs to know, which is that the last person to look disagreed with the pin.
 * Passage markers only: the same disclosure on a hazard would invite skaters to discount a live
 * warning, and one below-threshold "it's gone" vote must never do that.
 */
export function disputedNote(): string {
  return 'The safety of this crossing has been disputed — someone reported the ridge closed here. Judge it yourself before you rely on it.';
}

/**
 * The annotation shown on a pin whose latest verdict was `healing_unsafe`: a danger that has healed some,
 * **or a crossing that has gotten worse**. The two share a stored word and nothing else. Said in the danger's
 * words, a crossing somebody warned about read as getting better (D3), so every surface that shows this state
 * takes its words from here or from the two below, by type.
 */
export function healingNote(type: HazardType): string {
  if (isPassageMarker(type)) {
    return 'Reported dicey: the last skater who looked says this crossing has gotten worse.';
  }
  if (type === 'pressure_ridge' || type === 'ice_heave') {
    return 'Reported healing — likely refrozen blocks ("ice sharks"). Still a fall hazard.';
  }
  return 'Reported healing, but still called unsafe by the last skater who looked.';
}

/** The same, as the mark beside its name on its own page. */
export const healingBadge = (type: HazardType): string =>
  isPassageMarker(type) ? 'Reported dicey' : 'Reported healing';

/** And as the one word a row in a list has room for. */
export const healingTag = (type: HazardType): string =>
  isPassageMarker(type) ? 'Dicey' : 'Healing';

/** The state a hazard wears beside its name on any list of them, in the words of its page. */
export function hazardTags(h: {
  type: HazardType;
  healingState?: 'none' | 'healing_unsafe' | 'disputed' | undefined;
  provisional?: boolean | undefined;
}): string[] {
  const tags: string[] = [];
  if (h.healingState === 'disputed') tags.push('Disputed');
  if (h.healingState === 'healing_unsafe') tags.push(healingTag(h.type));
  if (h.provisional) tags.push('Unconfirmed');
  return tags;
}

/**
 * The report sheet's short answers about a hazard somebody else marked, as its chips say them. A crossing's
 * are its own, for the reason `verdictLabel`'s are.
 */
export function passedVerdictLabel(verdict: PassedVerdict, type: HazardType): string {
  const crossing = isPassageMarker(type);
  switch (verdict) {
    case 'still_there':
      return crossing ? 'Crossed here' : 'Still there';
    case 'healing_unsafe':
      return crossing ? 'Looks dicey now' : 'Healing, not safe';
    case 'fully_healed':
      return crossing ? 'Ridge closed' : 'Fully healed';
    case 'didnt_look':
      return "Didn't look";
  }
}

/**
 * What the report sheet's button for an answer says, wherever one is quoted beside those buttons or as given
 * from them. A hazard's page has one answer the sheet hasn't, and keeps its own word for it.
 */
export const sheetAnswerLabel = (verdict: HazardVerdict, type: HazardType): string =>
  verdict === 'never_existed' ? verdictLabel(verdict, type) : passedVerdictLabel(verdict, type);

/**
 * What a report said of a hazard that was already on the map, on the report's own page: "Said it was still
 * there". For readers these are only ever the answers that say it's there (`hazardAnswers.inReport`); the
 * author is told theirs that say it's gone too, and that nobody else is (D3).
 */
export function reportAnswerWords(
  verdict: HazardVerdict,
  type: HazardType,
  { own }: { own: boolean },
): string {
  const crossing = isPassageMarker(type);
  const who = own ? 'You' : 'They';
  switch (verdict) {
    case 'still_there':
      return crossing ? `${who} got across here` : `${who} said it was still there`;
    case 'healing_unsafe':
      return crossing
        ? `${who} said the crossing looked dicey`
        : `${who} said it was healing but still unsafe`;
    case 'fully_healed':
      return `${who} said ${crossing ? 'the ridge had closed' : 'it had fully healed'}. Only you see that here.`;
    case 'never_existed':
      return `${who} said there was nothing there. Only you see that here.`;
  }
}

/**
 * In place of what a report said of a hazard, once the skater who wrote it has answered about that hazard
 * again somewhere else: theirs is the one answer a hazard has, so the report's no longer stands and isn't
 * told as if it did (D614). Nothing of what the later one was.
 */
export function answeredAgainWords(day: string, { own }: { own: boolean }): string {
  return own
    ? `You answered about this one again ${onDay(day)}, and that answer is the one that stands`
    : `They answered about this one again ${onDay(day)}`;
}

const onDay = (day: string) => (day === 'today' || day === 'yesterday' ? day : `on ${day}`);

const youAnswered = (label: string, day: string) => `You answered “${label}” ${onDay(day)}.`;

/**
 * The answer a skater gave about a hazard before this report, in the list that asks again: in the words of
 * the button under it that gives the same one, wherever they gave it. Two words for one answer read as two.
 */
export const earlierAnswerLine = (verdict: HazardVerdict, type: HazardType, day: string): string =>
  youAnswered(sheetAnswerLabel(verdict, type), day);

/** Under an answer that one press gave: the same press undoes it. */
export const TAKE_BACK_WORDS = 'Press it again to take it back.';

/**
 * Under an answer given in the report sheet's list: that it's given, where it goes, and how to take it back.
 * One press gives an answer about somebody else's hazard, so one has to undo it, and a row says it has one.
 */
export function givenAnswerNote(
  verdict: HazardVerdict | PassedVerdict,
  /** `posted`: it's what the report being edited says already, which can be changed and not unsaid. */
  { editing, posted }: { editing: boolean; posted: boolean },
): string {
  if (editing && posted) return 'Your report says this. Choose another to change it.';
  if (verdict === 'didnt_look') return `Nothing goes in about this one. ${TAKE_BACK_WORDS}`;
  return `Goes in ${editing ? 'when you save' : 'with your report'}. ${TAKE_BACK_WORDS}`;
}

/** Why a hazard stays up though the skater who posted it would take it back. */
export const STAYS_UP = [
  'confirmed',
  'crossed',
  'crossing_answered',
  'crowded',
  'joined',
  'feature',
  'unknown',
] as const;
export type StaysUp = (typeof STAYS_UP)[number];

/** The answers that keep a hazard up: whoever gave one says there's still something there to warn about. */
export type HoldingAnswer = Extract<HazardVerdict, 'still_there' | 'healing_unsafe'>;

/** Which of them is told where a hazard has both: the one that leaves the reader the warier. */
export const holdingAnswers = (type: HazardType): readonly HoldingAnswer[] =>
  isPassageMarker(type) ? ['healing_unsafe', 'still_there'] : ['still_there', 'healing_unsafe'];

/**
 * Said to a hazard's author where the way to take it back would be. It gives the other skater's answer as
 * they gave it: a crossing somebody called dicey was never *said to be there*, and told so its author would
 * read a warning about it as word that it's good (D3).
 */
export function staysUpLine(
  why: StaysUp,
  { type, said }: { type: HazardType; said?: HazardVerdict | undefined },
): string {
  switch (why) {
    case 'confirmed':
      if (isPassageMarker(type)) {
        return said === undefined
          ? 'Another skater has answered on this crossing, so it stays on the map.'
          : `Another skater answered “${verdictLabel(said, type)}” on this crossing, so it stays on the map.`;
      }
      if (said === 'still_there')
        return 'Another skater has said it’s there, so it stays on the map.';
      return said === 'healing_unsafe'
        ? 'Another skater has said it’s healing but still unsafe, so it stays on the map.'
        : 'Another skater has answered on this one, so it stays on the map.';
    case 'crossed':
      return 'Another skater marked where they got across it, so it stays on the map.';
    case 'crossing_answered':
      // Never as an answer on the ridge, which nobody else has said anything of.
      return said === undefined
        ? 'Another skater has answered on the crossing you marked on this one, so it stays on the map.'
        : `Another skater answered “${verdictLabel(said, 'ridge_crossing')}” on the crossing you marked on this one, so it stays on the map.`;
    case 'crowded':
      return 'You marked more crossings on this one than can be checked at once, so it stays on the map.';
    case 'joined':
      return 'It’s one with other marks of the same spot now, so it stays on the map.';
    case 'feature':
      return 'A moderator made it a lasting feature of this lake, so it stays on the map.';
    case 'unknown':
      return 'This lake has too many past marks to check it against, so it stays on the map.';
  }
}

/**
 * "Confirmed by Alex R., Sam K. and 3 others" (D65).
 *
 * `named` are the confirmers whose profiles are public; `total` is everyone who said the pin is still
 * there, named or not. A private profile is **counted, never named** — the name follows the consent
 * the skater already gave, rather than a new one this feature invents — so the count is always the
 * honest number even when the list is short.
 *
 * Returns `null` when nobody has confirmed: "confirmed by nobody" is a sentence that reads as an
 * all-clear, and D3 forbids exactly that.
 *
 * No trailing full stop, unlike the rest of this file — a display name can perfectly well end in one
 * ("Alex R."), and "Alex R.." is the kind of detail that makes a safety surface look unmaintained.
 */
export function confirmerSummary(named: readonly string[], total: number): string | null {
  if (total <= 0) return null;
  const others = Math.max(0, total - named.length);
  const otherLabel = `${others} ${others === 1 ? 'other' : 'others'}`;
  if (named.length === 0) {
    return `Confirmed by ${total} ${total === 1 ? 'skater' : 'skaters'}`;
  }
  const parts = others > 0 ? [...named, otherLabel] : [...named];
  if (parts.length === 1) return `Confirmed by ${parts[0]}`;
  const last = parts[parts.length - 1];
  return `Confirmed by ${parts.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * The same summary as a **mid-sentence clause** — "reported 3 days ago by Alex · confirmed by Sam K.
 * and 2 others" — which is the only way either app actually uses it.
 *
 * It exists because the obvious way to write that call site is `confirmerSummary(...).toLowerCase()`,
 * and that is exactly wrong now that the string contains names: it renders *"confirmed by alex r. and
 * 3 others"*, quietly mangling the one thing D65 added. Lowering the leading word and nothing else is
 * a single-character edit that no call site should be trusted to remember, so it lives here with the
 * reason attached.
 */
export function confirmerClause(named: readonly string[], total: number): string | null {
  const summary = confirmerSummary(named, total);
  return summary === null ? null : summary.charAt(0).toLowerCase() + summary.slice(1);
}

/** What the evidence behind a hazard is counted from: `hazards.get` and the lake's list both carry it. */
export interface HazardEvidence {
  type: HazardType;
  confirmCount: number;
  /** Everyone besides its author who marked or confirmed it, across the pins drawn as one with it. */
  clusterConfirmCount?: number;
  /** How many people marked it, across those pins. */
  clusterReporterCount?: number;
}

/**
 * **Who stands behind a hazard, as every page says it**: *marked by 2 skaters · confirmed by Sam K.*
 * Someone who drew the same thing marked it and never said they'd seen this one, so the two are counted
 * apart, and nobody twice. `null` when it's one person's report and no more.
 *
 * A crossing takes two others before it's confirmed (`PASSAGE_CONFIRM_THRESHOLD`), and its page wears
 * *Unconfirmed* until then: one of them is said as having got across, never as having confirmed it.
 *
 * `named` are the confirmers whose names may be shown, as `confirmerSummary` takes them.
 */
export function evidenceClause(
  named: readonly string[],
  h: HazardEvidence,
  /**
   * Who marked it, one name a pin and `undefined` for one that can't be said, who isn't in `named` either
   * (D730). Unread, nobody is named.
   */
  markers?: readonly (string | undefined)[],
): string | null {
  const marked = h.clusterReporterCount ?? 1;
  const answered = Math.max(0, (h.clusterConfirmCount ?? h.confirmCount) - (marked - 1));
  // Someone who marked it is counted there already. Until it's read who did, no name is given.
  const known = marked === 1 || markers !== undefined;
  const onlyAnswered = known ? named.filter((name) => !markers?.includes(name)) : [];
  const said = onlyAnswered.length <= answered ? onlyAnswered : [];
  const short = isPassageMarker(h.type) && isProvisional(answered, PASSAGE_CONFIRM_THRESHOLD);
  const parts = [
    marked > 1 ? `marked by ${marked} skaters` : null,
    short && answered > 0
      ? `${said[0] ?? '1 other skater'} got across too, not yet confirmed by a second skater`
      : confirmerClause(said, answered),
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The person a hazard's page names and shows the face of, if it's known and there is one. Nobody for a
 * reader's own once they've asked to leave, which reads to them as it does to everybody (D730). Staff are
 * still sent what a deletion left of a name, and read that.
 */
export function hazardReporter<P extends { displayName: string; deleted?: true }>(
  /** Left out by the server where nobody is to be named. */
  reporterId: string | undefined,
  /** Whoever is reading: `null` signed out, `undefined` while it's read. */
  reader: { _id: string } | null | undefined,
  people: Readonly<Record<string, P>> | undefined,
): P | undefined {
  const person = reporterId === undefined ? undefined : people?.[reporterId];
  return person?.deleted && reader?._id === reporterId ? undefined : person;
}

/**
 * Who a hazard's page says it's by: "Reported Monday by Noreen", or "by a skater" where its reporter isn't named
 * to this reader. One answer for every reason there is, so it gives none of them (D730). `undefined` until
 * it's known which, so that no name takes the place of the other.
 */
export function hazardReportedBy(
  reporterId: string | undefined,
  reader: { _id: string } | null | undefined,
  people: Readonly<Record<string, { displayName: string; deleted?: true }>> | undefined,
): string | undefined {
  const known = reporterId === undefined ? reader !== undefined : people !== undefined;
  if (!known) return undefined;
  return hazardReporter(reporterId, reader, people)?.displayName || 'a skater';
}

/** Whether somebody besides its reporter has seen it, and if theirs is the newest sighting of it. */
export type SeenByAnother = 'last' | 'before';

/** Whose the sightings of a hazard are, where nobody stands behind it (`evidenceClause` is `null`). */
export interface HazardSightings {
  /** The newest one is its own reporter's. */
  seenAgainByReporter?: boolean | undefined;
  seenByAnother?: SeenByAnother | undefined;
}

/**
 * *Last seen yesterday by another skater*: whose the newest sighting is, or it would read as somebody else
 * having looked when they hadn't. Never what anyone has said of it since, which isn't shown (D518).
 */
export function lastSeenClause(
  day: string,
  { seenAgainByReporter, seenByAnother }: HazardSightings,
): string {
  const seen = `last seen ${day}`;
  if (seenByAnother === 'last') return `${seen} by another skater`;
  return seenAgainByReporter ? `${seen} by the same skater` : seen;
}

/**
 * Whether the newest sighting is said though it's no later a day than the first: somebody else's is, and so is
 * the reporter's own after one, or the line would leave off *nobody else* and say nothing for it.
 */
export const saysLastSeen = (
  { seenByAnother }: HazardSightings,
  firstReportedAt: number,
  lastSeenAt: number,
): boolean =>
  seenByAnother === 'last' || (seenByAnother === 'before' && lastSeenAt > firstReportedAt);

/** What's said where nobody stands behind it, and `null` once somebody else has seen it: it wouldn't be true. */
export const nobodyElseClause = ({ seenByAnother }: HazardSightings): string | null =>
  seenByAnother === undefined ? 'nobody else has confirmed it yet' : null;

/**
 * The note on a **suggested crossing that has aged out** (D64) — past its 72-hour window, so it has
 * already left the map and only a permalink can still reach it.
 *
 * Says the marker is old rather than that the crossing is closed, because nobody has reported either:
 * the whole point of passage-marker expiry is that *silence* retires the pin. The confirm buttons stay
 * offered under this note on purpose — a skater who just got across is precisely the evidence that
 * revives it.
 */
export function expiredCrossingNote(): string {
  return 'Nobody has reported getting across here in over three days, so this suggested crossing has aged off the map. It is not a report that the ridge has closed — just that nobody has looked. If you cross here, say so and it comes back.';
}

/**
 * A crossing off the map: past its time, or because what it was marked on has come off (D546), which says
 * nothing of the ice either way.
 */
export function crossingOffMapNote({ ridgeGone }: { ridgeGone?: boolean }): string {
  return ridgeGone
    ? 'What this crossing was marked on has come off the map, so the crossing has too. That doesn’t mean there’s nothing there now, or that anyone can still get across.'
    : expiredCrossingNote();
}

/** The same, as the mark beside its name. */
export const crossingOffMapBadge = ({ ridgeGone }: { ridgeGone?: boolean }): string =>
  ridgeGone ? 'Off the map' : 'Aged off the map';

/** The on-ice soft prompt for an unconfirmed hazard. Its answer *is* the confirmation (D54). */
export function confirmRequestPrompt(type: HazardType): string {
  return `Someone flagged ${hazardTypeLabel(type).toLowerCase()} near here — can you see it?`;
}

/**
 * The on-ice warning for a confirmed hazard. Distance is approximate on purpose ("~120 m"): a precise
 * number would imply a precision neither the GPS nor the reported footprint has (D3).
 */
export function warningHeadline(type: HazardType, distanceMeters: number): string {
  const approx =
    distanceMeters < 25 ? 'right here' : `~${Math.round(distanceMeters / 10) * 10} m away`;
  return `${hazardTypeLabel(type)} reported ${approx}`;
}

/**
 * Shown wherever proximity alerting is surfaced or configured. Non-negotiable (D54 amendment): a
 * proximity system that has only ever been quiet is the most dangerous signal we could emit, and
 * foreground-only coverage makes that worse, not better.
 */
export const NO_ALERT_IS_NOT_ALL_CLEAR =
  'No alert does not mean the ice is safe — it only means nothing has been reported near you.';

/**
 * A lake's hazard list carries no standing caveat: it is titled "Known hazards", and this sentence
 * sits behind the (i) beside that title. Founder-approved wording — it names the gap in what is
 * known, never the state of the ice (D3).
 */
export const UNREPORTED_HAZARDS_POSSIBLE =
  "It's possible there are unreported hazards on this ice.";

const NONE_KNOWN = 'No known hazards. That does not mean the ice is safe';

/**
 * A lake's hazard list with nothing on it. The absence of a marker is not information, so the empty
 * state says so in full rather than showing an empty list (D3).
 */
export const NO_KNOWN_HAZARDS = `${NONE_KNOWN} — only that nobody has reported one on this lake.`;

/** The same of one bay, which speaks for no more than itself: the rest of the lake may have some. */
export const NO_KNOWN_HAZARDS_IN_BAY =
  'No known hazards in this bay. That does not mean the ice is safe — only that nobody has reported one here.';

/** The same on a report's maps, which have a line's room (D690). It names the lake: another's hazards can be in view. */
export const NO_KNOWN_HAZARDS_SHORT =
  'No known hazards on this lake. That does not mean the ice is safe.';

/**
 * The standing caveat under any hazard footprint. Reinforces that the shape is an approximation drawn
 * by a person, not a surveyed boundary (D3/D51).
 */
export const FOOTPRINT_IS_APPROXIMATE =
  'Reported around here — the shape is an approximation, not a surveyed boundary.';

/** Explains why a permanent body feature has no age and no confirm loop (D53). */
export const BODY_FEATURE_CAVEAT =
  'A known seasonal feature of this water body — weak every season regardless of recent cold.';

/**
 * The one line a promoted pin carries in its drawer (D53 amendment, A05c).
 *
 * Promotion no longer hides the sighting it came from, so for the rest of that season the map shows
 * both: a hazard somebody reported on a date, and a permanent feature saying this is a thing the lake
 * does. Without a line joining them, that reads as two independent warnings about the same ice, which
 * over-counts the evidence — precisely the error the amendment exists to avoid in the other direction.
 *
 * Written to keep the two claims distinct rather than to merge them: *this* is a sighting, and the
 * spot is *also* marked as a standing feature. Neither sentence is a prediction (D3).
 */
export const ALSO_A_KNOWN_FEATURE =
  'This spot is also marked as a known feature of the lake — a standing note about what forms here, separate from this sighting.';

/**
 * The line above a consensus footprint — a pin and the ones folded into it (D80).
 *
 * Says what was actually observed and leaves the inference to the reader: *this many people marked
 * this*, not *this is definitely there*. The count is **people** who marked it: one skater's two pins
 * are one skater, said as such, and someone who only answered "still there" is in the confirmer clause.
 */
export function consensusSummary(people: number, pins: number): string {
  if (people > 1) {
    return `${people} skaters have marked this spot separately — shown as one area on the map.`;
  }
  const times = pins === 2 ? 'twice' : `${pins} times`;
  return `1 skater has marked this spot ${times} — shown as one area on the map.`;
}

/**
 * The two refusals of a hazard dated by its report: the window is the report's own
 * (`freshnessRefusal`), and the words say which answer to change. They fit a look from shore too: it has a
 * time, and nobody got off the ice (`seenOffIce`).
 */
export const STALE_HAZARD_MESSAGE =
  'Hazards can be posted up to a week after you saw them. Check the day and time on your report.';
export const FUTURE_HAZARD_MESSAGE =
  'That would date the hazard in the future. Check the day and time on your report.';
/**
 * The same bounds for one posted on its own, where the person said when they saw it (and a crossing past
 * its three days, which would be off the map as it went up).
 */
export const STALE_SIGHTING_MESSAGE = 'Hazards can be posted up to a week after you saw them.';
export const FUTURE_SIGHTING_MESSAGE = 'You can’t have seen it later than now. Check the time.';
export const CROSSING_TOO_OLD_MESSAGE =
  'A crossing comes off the map after three days, so this one would be off it already.';
/** One added to a report that's up, whose day as it's saved is past a crossing's three. */
export const CROSSING_REPORT_TOO_OLD_MESSAGE =
  'Crossings come off the map after three days, and your report is from before that. If you’ve just changed its day, save that first and then add the crossing.';
/** A report's day moved to where a crossing drawn in it would be off the map (`isPassageExpired`). */
export const CROSSING_PAST_MESSAGE =
  'Crossings come off the map after three days, and that day would put yours past it. Check the day and time on your report, or take the crossing back from its own page first.';

/**
 * A refusal of the day a report gives its hazards, or `null` for any other: its own words, without the
 * lake a Post with two of them puts in front. Each is said as a toast.
 */
export function hazardDayRefusal(message: string): string | null {
  const words = [STALE_HAZARD_MESSAGE, FUTURE_HAZARD_MESSAGE, CROSSING_PAST_MESSAGE];
  return words.find((w) => message.endsWith(w)) ?? null;
}

/**
 * "3 days ago" / "yesterday" / "less than an hour ago" — the relative phrasing the nudge reads in.
 *
 * Deliberately coarse. A hazard's age is a confidence signal, not a measurement, and printing it to
 * the minute implies a precision the observation never had (D3). `now` is passed rather than read so
 * every test can pin the clock, per the convention A05a's season work established.
 */
export function relativeWhen(at: number, now: number): string {
  const hours = (now - at) / 3_600_000;
  if (hours < 1) return 'less than an hour ago';
  if (hours < 24) return `${Math.round(hours)} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/**
 * The draw-time nudge (D80, layer 1) — *"there's already a pressure ridge marked here"*.
 *
 * Phrased as an observation with a date and, where we have one, a name, so the skater can judge
 * whether it is the thing in front of them. It deliberately does **not** say "you are duplicating" or
 * "are you sure": the app does not know which of them is right, and the person standing on the ice
 * knows more about this moment than the map does.
 */
export function duplicateNudge(
  type: HazardType,
  { reportedAgo, reporterName }: { reportedAgo: string; reporterName?: string },
): string {
  const who = reporterName ? ` by ${reporterName}` : '';
  return `There ${thereIsA(type)} marked here — reported ${reportedAgo}${who}.`;
}

/** The labels that name a plural thing — they take no article and "are", not "is a". */
const PLURAL_HAZARD_TYPES: ReadonlySet<HazardType> = new Set<HazardType>(['air_pockets']);

/** The labels that name ice or slush, which nobody counts: "already thin ice", never "a thin ice". */
const UNCOUNTED_HAZARD_TYPES: ReadonlySet<HazardType> = new Set<HazardType>([
  'thin_ice',
  'thawed_rotten',
  'shell_area',
  'overflow_slush',
]);

/**
 * "a" or "an" by the sound of the word that follows. The hazard vocabulary is closed and every label
 * that opens on a vowel letter opens on a vowel sound (open, overflow, ice, air), so the letter is the
 * rule; `hazardCopy.test.ts` pins the article for every type, so a new label that breaks it (a
 * "unit…", an "hour…") fails there rather than reaching a skater.
 */
export function indefiniteArticle(word: string): 'a' | 'an' {
  return /^[aeiou]/i.test(word.trim()) ? 'an' : 'a';
}

/** "is already open water or a lead" · "are already air pockets" — the nudge's verb and noun. */
function thereIsA(type: HazardType): string {
  // Two names for it in one label, and only the second is a thing to count.
  if (type === 'open_water') return 'is already open water or a lead';
  const label = hazardTypeLabel(type).toLowerCase();
  if (PLURAL_HAZARD_TYPES.has(type)) return `are already ${label}`;
  if (UNCOUNTED_HAZARD_TYPES.has(type)) return `is already ${label}`;
  return `is already ${indefiniteArticle(label)} ${label}`;
}

/**
 * The two ways out of the nudge. Confirming is primary because it is the outcome that helps everyone:
 * it turns what would have been a second pin into the corroboration the first one was missing.
 *
 * **Neither is a block, and the second is never discouraged.** A skater looking at something the map
 * has wrong must be able to file it in one tap, without an argument — which is also why the wording of
 * the second option asserts nothing about who is mistaken.
 */
export const DUPLICATE_NUDGE_CONFIRM = 'Confirm that one';
export const DUPLICATE_NUDGE_DISTINCT = 'No, this is a different hazard';
