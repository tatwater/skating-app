/**
 * **Someone went through the ice** (D503): a section on a report for when its author, or someone with
 * them, went in. Its shape, its limits, every word Gli says about it, and the rules for when it is
 * told, once per accident. The spot is an ordinary pin on the map that remembers a person went in there.
 *
 * What it must never do:
 *
 * - **say how anyone is, unless a moderator chose to.** `outcome` is for staff; {@link accidentForReaders}
 *   takes it off every read that isn't the author's or theirs. Where sharing it would help the community a
 *   moderator can let the report itself show it (`outcomeShown`). No alert, card, pin or email line ever
 *   hints at it;
 * - **name the companion.** The author is asked not to, and no field holds it;
 * - **count.** A lake with no accident reports isn't a lake where nobody went through (D3), so nothing
 *   adds them up and nothing says there were none.
 */

import { possessive } from './profile';
import { gearWords, THIN_ICE_GEAR_ROW, type ThinIceGear } from './thinIce';
import type { HazardType } from './types';
import { dayKeyIn, yearIfOld } from './zonedTime';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ── The shape ───────────────────────────────────────────────────────────────────────────────────

/** Who went in. One accident may be both: the author, and someone with them. */
export const ACCIDENT_WHO = ['me', 'companion'] as const;
export type AccidentWho = (typeof ACCIDENT_WHO)[number];
/** How everyone is now. Staff read it, and nobody else until a moderator shows it. */
export const ACCIDENT_OUTCOMES = ['okay', 'hurt', 'serious', 'died'] as const;
export type AccidentOutcome = (typeof ACCIDENT_OUTCOMES)[number];
/** What staff are mailed about one report, each once: that it was posted, and each grave answer. */
export const ACCIDENT_STAFF_NEWS = ['posted', 'serious', 'died'] as const;
/** Badly hurt, or dead: the author is asked to think about waiting, and staff hear of it by name. */
export const isGraveOutcome = (outcome: AccidentOutcome | undefined): boolean =>
  outcome === 'serious' || outcome === 'died';
/** Why the author thinks it was weak there. */
export const ACCIDENT_REASONS = [
  'thin_spot',
  'snow_cover',
  'current',
  'crack',
  'rotten',
  'near_shore',
  'not_sure',
] as const;
export type AccidentReason = (typeof ACCIDENT_REASONS)[number];
/** How they got out, by whose hand. */
export const ACCIDENT_EXITS = ['self', 'group', 'bystander', 'crew'] as const;
export type AccidentExit = (typeof ACCIDENT_EXITS)[number];

export const ACCIDENT_NOTE_MAX_CHARS = 1_000;
export const ACCIDENT_RESCUE_MAX_CHARS = 500;

/** What the author says, as the sheet holds it and a client sends it. Only `who` is ever required. */
export interface AccidentInput {
  who: AccidentWho[];
  /** About when, epoch ms. Absent: they weren't sure. */
  at?: number;
  outcome?: AccidentOutcome;
  whyWeak?: AccidentReason[];
  whyNote?: string;
  gotOut?: AccidentExit[];
  gotOutNote?: string;
  /** Who helped. The server stamps when it last changed. */
  rescue?: string;
}

/** As stored: the rescue words carry when they were last changed. */
export interface Accident extends Omit<AccidentInput, 'rescue'> {
  rescue?: { text: string; updatedAt: number };
  /**
   * A moderator chose to let readers see `outcome`. It goes with that one answer: the author changing or
   * clearing theirs takes this off ({@link accidentToStore}), and no client can send it.
   */
  outcomeShown?: true;
}

/** The accident with nothing about how anyone is, whoever may see it: all an email is ever given. */
export function accidentWithoutOutcome(
  accident: Accident,
): Omit<Accident, 'outcome' | 'outcomeShown'> {
  const { outcome: _staffOnly, outcomeShown: _shown, ...rest } = accident;
  return rest;
}

/** The accident as anyone but the author and staff may read it: how everyone is only once a moderator shows it. */
export function accidentForReaders(accident: Accident): Accident {
  return accident.outcomeShown === true ? accident : accidentWithoutOutcome(accident);
}

/**
 * The section as the server keeps it. The rescue words keep their date while they stay the same, so
 * *Rescue details added* moves only when they do. How everyone is stays shown only while the answer a
 * moderator chose to show is still the author's.
 */
export function accidentToStore(
  input: AccidentInput,
  before: Accident | undefined,
  now: number,
): Accident {
  const { rescue, ...said } = input;
  const stillShown =
    before?.outcomeShown === true && said.outcome !== undefined && said.outcome === before.outcome;
  const rest: Accident = { ...said, ...(stillShown ? { outcomeShown: true as const } : {}) };
  if (rescue === undefined) return rest;
  const kept = before?.rescue?.text === rescue ? before.rescue : { text: rescue, updatedAt: now };
  return { ...rest, rescue: kept };
}

/** The stored accident as the sheet edits it. */
export function accidentInputOf(accident: Accident): AccidentInput {
  const { rescue, outcomeShown: _moderators, ...rest } = accident;
  return { ...rest, ...(rescue !== undefined ? { rescue: rescue.text } : {}) };
}

/** How long before coming off the ice an accident can have been, and how long after they put down. */
const BEFORE_END_MS = DAY;
const AFTER_END_MS = HOUR;

const listOf = <T extends string>(known: readonly T[], given: unknown): T[] | null =>
  Array.isArray(given) && given.every((g) => (known as readonly unknown[]).includes(g))
    ? // In the list's own order, each once, whatever order they were tapped in.
      known.filter((k) => given.includes(k))
    : null;

/** Validate and tidy the section. Pushes what is wrong, and answers `undefined` with any error. */
export function validateAccident(
  input: AccidentInput,
  skateEndTime: number,
  errors: { field: string; message: string }[],
): AccidentInput | undefined {
  const before = errors.length;
  const bad = (field: string, message: string) =>
    errors.push({ field: `accident.${field}`, message });
  const who = listOf(ACCIDENT_WHO, input.who);
  if (who === null || who.length === 0) bad('who', 'say who went in');
  if (input.at !== undefined) {
    if (!Number.isFinite(input.at)) bad('at', 'is not a time');
    else if (
      Number.isFinite(skateEndTime) &&
      (input.at < skateEndTime - BEFORE_END_MS || input.at > skateEndTime + AFTER_END_MS)
    )
      bad('at', 'should be within the day before you got off the ice');
  }
  if (input.outcome !== undefined && !ACCIDENT_OUTCOMES.includes(input.outcome))
    bad('outcome', 'is not a known answer');
  const whyWeak = input.whyWeak === undefined ? [] : listOf(ACCIDENT_REASONS, input.whyWeak);
  if (whyWeak === null) bad('whyWeak', 'is not a known list of reasons');
  const gotOut = input.gotOut === undefined ? [] : listOf(ACCIDENT_EXITS, input.gotOut);
  if (gotOut === null) bad('gotOut', 'is not a known list of answers');
  const text = (field: 'whyNote' | 'gotOutNote' | 'rescue', max: number) => {
    const words = input[field]?.trim() ?? '';
    if (words.length > max)
      bad(
        field,
        `is ${words.length.toLocaleString('en-US')} characters; shorten it to ${max.toLocaleString('en-US')} or fewer`,
      );
    return words === '' ? {} : { [field]: words };
  };
  const words = {
    ...text('whyNote', ACCIDENT_NOTE_MAX_CHARS),
    ...text('gotOutNote', ACCIDENT_NOTE_MAX_CHARS),
    ...text('rescue', ACCIDENT_RESCUE_MAX_CHARS),
  };
  if (errors.length > before || who === null) return undefined;
  return {
    who,
    ...(input.at !== undefined ? { at: input.at } : {}),
    ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
    ...(whyWeak !== null && whyWeak.length > 0 ? { whyWeak } : {}),
    ...(gotOut !== null && gotOut.length > 0 ? { gotOut } : {}),
    ...words,
  };
}

/**
 * What the spot is filed as: *Thin ice*, or *Thawed / rotten ice* when that is the reason they gave. A current
 * or a spring stays in the story: those types tell readers a spot is weak every season, which one bad
 * day can't establish.
 */
export function accidentPinType(accident: Pick<AccidentInput, 'whyWeak'> | undefined): HazardType {
  return accident?.whyWeak?.includes('rotten') ? 'thawed_rotten' : 'thin_ice';
}

// ── When it is told ─────────────────────────────────────────────────────────────────────────────

/** Two times at least this far apart, on one lake, are two accidents. People remember a time loosely. */
export const SAME_ACCIDENT_MS = 2 * HOUR;

/** An accident as the once-per-accident check compares it. All on one lake. */
export interface AccidentMoment {
  at?: number;
  skateEndTime: number;
  /** The bay, when the report has one: Champlain's bays are lakes to the people who skate them. */
  subAreaId?: string;
}

/**
 * **Are these two reports of one accident?** Then the second sends no alert. Two bays, or two known
 * times two hours or more apart, are two accidents; with either time unknown, the same day at the lake
 * is one. It leans toward *the same* only where nobody said otherwise.
 */
export function isSameAccident(a: AccidentMoment, b: AccidentMoment, timeZone: string): boolean {
  if (a.subAreaId !== undefined && b.subAreaId !== undefined && a.subAreaId !== b.subAreaId)
    return false;
  if (a.at !== undefined && b.at !== undefined) return Math.abs(a.at - b.at) < SAME_ACCIDENT_MS;
  const dayOf = dayKeyIn(timeZone);
  return dayOf(a.at ?? a.skateEndTime) === dayOf(b.at ?? b.skateEndTime);
}

/** An accident older than this, off the ice, is news to nobody: no alert and no place at the top. */
export const ACCIDENT_NEWS_MS = 7 * DAY;
const STRIP_AFTER_SKATE_MS = 72 * HOUR;
const STRIP_AFTER_POST_MS = DAY;
/** The most lakes the strip above Latest shows, one card each. */
export const ACCIDENT_STRIP_LAKES = 2;

/** Is it recent enough to send an alert, or to lead Latest? */
export function accidentIsNews(skateEndTime: number, postedAt: number): boolean {
  return postedAt - skateEndTime <= ACCIDENT_NEWS_MS;
}

/** Until when a report leads Latest: 72 hours after the ice, or a day after posting if that is later. */
export function accidentStripUntil(skateEndTime: number, postedAt: number): number | null {
  if (!accidentIsNews(skateEndTime, postedAt)) return null;
  return Math.max(skateEndTime + STRIP_AFTER_SKATE_MS, postedAt + STRIP_AFTER_POST_MS);
}

/** The strip's cards: the newest accident first, one a lake, two lakes at most. */
export function accidentStrip<T extends { waterBodyId: string; happenedAt: number }>(
  rows: readonly T[],
): T[] {
  const lakes = new Set<string>();
  return [...rows]
    .sort((a, b) => b.happenedAt - a.happenedAt)
    .filter((r) => !lakes.has(r.waterBodyId) && lakes.add(r.waterBodyId))
    .slice(0, ACCIDENT_STRIP_LAKES);
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────

/** The first mark on a card, ahead of *Don't go*. */
export const ACCIDENT_MARK = 'Went through the ice';
/** Before the lakes in a group email's subject (the founder's words). */
export const ACCIDENT_SUBJECT_PREFIX = 'Accident report: ';
/** Over the section on a report and in the group email. */
export const ACCIDENT_STORY_TITLE = 'What happened';
/** The link from the strip, the lake page and a pin to the report. */
export const ACCIDENT_READ = 'Read what happened';
/** Over the strip above Latest. */
export const ACCIDENT_STRIP_TITLE = 'Went through the ice';

export const ACCIDENT_WHO_LABELS: Record<AccidentWho, string> = {
  me: 'Me',
  companion: 'Someone in my group',
};
export const ACCIDENT_OUTCOME_LABELS: Record<AccidentOutcome, string> = {
  okay: 'We’re okay',
  hurt: 'Someone was hurt',
  serious: 'Someone was badly hurt',
  died: 'Someone died',
};
/** Beside that answer, on the report and for staff. */
export const ACCIDENT_OUTCOME_ROW = 'How everyone is';
/** How everyone is, as a reader sees it where a moderator shows it. */
export const ACCIDENT_OUTCOME_WORDS: Record<AccidentOutcome, string> = {
  ...ACCIDENT_OUTCOME_LABELS,
  okay: 'Everyone’s okay',
};
export const ACCIDENT_REASON_LABELS: Record<AccidentReason, string> = {
  thin_spot: 'Thin spot I didn’t see',
  snow_cover: 'Snow was hiding it',
  current: 'Current or a spring',
  crack: 'By a ridge or crack',
  rotten: 'Warm or rotten ice',
  near_shore: 'Near shore or a dock',
  not_sure: 'Not sure',
};
/** The reasons as a reader sees them. */
export const ACCIDENT_REASON_WORDS: Record<AccidentReason, string> = {
  thin_spot: 'a thin spot they didn’t see',
  snow_cover: 'snow was hiding it',
  current: 'a current or a spring',
  crack: 'by a ridge or crack',
  rotten: 'warm or rotten ice',
  near_shore: 'near shore or a dock',
  not_sure: 'not sure',
};
export const ACCIDENT_EXIT_LABELS: Record<AccidentExit, string> = {
  self: 'On their own',
  group: 'My group',
  bystander: 'Someone else nearby',
  crew: 'A rescue crew',
};
export const ACCIDENT_EXIT_WORDS: Record<AccidentExit, string> = {
  self: 'on their own',
  group: 'their group',
  bystander: 'someone nearby',
  crew: 'a rescue crew',
};

/** `on their own`, `with help from their group and a rescue crew`, `on their own and with help from …`. */
function exitWords(exits: readonly AccidentExit[]): string[] {
  const helpers = exits.filter((e) => e !== 'self').map((e) => ACCIDENT_EXIT_WORDS[e]);
  const last = helpers.pop();
  const help =
    last === undefined
      ? []
      : [`with help from ${helpers.length > 0 ? `${helpers.join(', ')} and ` : ''}${last}`];
  // Someone hauled part of the way out did both, so it's *and*: a comma would read as a contradiction.
  const said = [...(exits.includes('self') ? [ACCIDENT_EXIT_WORDS.self] : []), ...help];
  return said.length > 0 ? [said.join(' and ')] : [];
}

/** The section as the sheet asks it. */
export const ACCIDENT_QUESTIONS = {
  row: 'Someone went through the ice',
  add: 'Add',
  remove: 'Remove',
  emergency: 'Still out there, or someone’s hurt? Call 911. Gli can’t send help.',
  who: 'Who went in?',
  companion: 'Leave out their name, and ask them before you post this.',
  at: 'About when?',
  atHint: 'A rough time is fine. It helps us tell one accident from another.',
  atUnsure: 'Not sure',
  outcome: 'How’s everyone now?',
  outcomeHint: 'Only moderators see this answer, unless sharing it would help the community.',
  where: 'Where was it?',
  whereHint: 'Tap the spot. Close is fine.',
  pinNow: 'Put it on the map now',
  /** Picked, and going out with the report: nothing more to do. */
  spotPicked: 'Got the spot. It goes on the map with your report.',
  /** Picked, on a report whose author is asked to think about waiting: the warning needn't. */
  spotPickedNow: 'Got the spot. It goes on the map with your report, or you can warn people now.',
  pinned: 'It’s on the map. The rest can wait.',
  why: 'Why do you think it was weak there?',
  whyNote: 'Anything you’d tell a friend about it?',
  out: 'How did they get out?',
  outNote: 'What worked, what didn’t',
  rescue: 'Who helped?',
  rescueHint: 'Don’t know yet? You can add this any time.',
  rescueThanks:
    'Crews and fire departments love to be thanked. Check with a person before you use their name.',
  rescueLater: 'Know who helped? Credit them',
  foot: 'Post what you’ve got. You can come back and add the rest.',
  audience: 'After someone went through, this can’t go out as Beginner-friendly.',
} as const;

/**
 * Said when they answer *Someone was badly hurt* or *Someone died*, and again as they post. It asks them to wait
 * and never makes them (the founder, 2026-12-22): someone may have to be warned today.
 */
export const ACCIDENT_WAIT = {
  sorry: 'We’re so sorry.',
  title: 'You might want to wait a little',
  reminders: [
    'Family may not know yet, and the lake and the day can be enough to work out who it was. Please leave out who it was and how they are.',
    'First accounts are often wrong, and crews may still be working there.',
    'An alert will be sent to the broader community within minutes, and it can’t be taken back.',
  ],
  spot: 'If people need to stay away from the spot, put it on the map now. The story can wait.',
  save: 'Save it for later',
  post: 'Post it now',
} as const;

/** On the comment box under one of these. */
export const ACCIDENT_COMMENT_NOTE = 'They shared this so the rest of us can learn. Be kind.';

/**
 * `Pat went through the ice`, `Someone in Pat’s group went through the ice`, `Pat and someone in their
 * group went through the ice`: said beside the author's own first-person words, so it says which of them
 * it was. `where` is `on Example Pond`, for a line read away from its lake.
 */
export function accidentWent(who: readonly AccidentWho[], firstName: string, where = ''): string {
  const subject = !who.includes('me')
    ? `Someone in ${possessive(firstName)} group`
    : who.includes('companion')
      ? `${firstName} and someone in their group`
      : firstName;
  return `${subject} went through the ice${where === '' ? '' : ` ${where}`}`;
}

export const accidentLead = (who: readonly AccidentWho[], firstName: string): string =>
  `${accidentWent(who, firstName)}.`;

const parts = (ms: number, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(ms);

/** `Sat, Jan 9`, or `Sat, Jan 9, 2027` once that could be two winters'. */
const dateWords = (ms: number, timeZone: string, now: number): string =>
  parts(ms, timeZone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...yearIfOld(ms, now, timeZone),
  });

/** `Saturday`, or its date once a weekday alone could be two of them. */
function dayWords(ms: number, timeZone: string, now: number): string {
  return now - ms < 6 * DAY
    ? parts(ms, timeZone, { weekday: 'long' })
    : dateWords(ms, timeZone, now);
}

/** Someone's account of a time is loose, so it is said to the quarter hour: `around noon`, `around 2:15 PM`. */
function aboutTime(ms: number, timeZone: string): string {
  const quarter = Math.round(ms / (HOUR / 4)) * (HOUR / 4);
  const clock = parts(quarter, timeZone, { hour: 'numeric', minute: '2-digit' }).replace(
    /[\u00a0\u202f]/g,
    ' ',
  );
  const words =
    clock === '12:00 PM' ? 'noon' : clock === '12:00 AM' ? 'midnight' : clock.replace(':00', '');
  return `around ${words}`;
}

type When = Pick<AccidentMoment, 'at' | 'skateEndTime'>;

/** `around noon on Saturday`, or `on Saturday` when they weren't sure of the time. In the lake's zone. */
export function accidentWhen(accident: When, timeZone: string, now: number): string {
  const day = `on ${dayWords(accident.at ?? accident.skateEndTime, timeZone, now)}`;
  return accident.at === undefined ? day : `${aboutTime(accident.at, timeZone)} ${day}`;
}

/** The alert's: `Saturday afternoon`, or `Saturday`. */
export function accidentDaypart(accident: When, timeZone: string, now: number): string {
  const day = dayWords(accident.at ?? accident.skateEndTime, timeZone, now);
  if (accident.at === undefined) return day;
  const hour = Number(parts(accident.at, timeZone, { hour: 'numeric', hourCycle: 'h23' }));
  // After midnight is that day's morning: *Saturday night* for 3 AM on Saturday would name the wrong night.
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  return `${day} ${part}`;
}

/** Everything a lake's page says: that it happened, and when. */
export const accidentHereLine = (accident: When, timeZone: string, now: number): string =>
  `Someone went through the ice here ${accidentWhen(accident, timeZone, now)}.`;

/**
 * Is the only time on this report the one they went in? With none given for coming off the ice, that
 * stands for it (`toReportInput`), so a reader is told the day and never that it was when the skate ended.
 */
export function endIsAccidentTime(report: {
  accident?: Pick<Accident, 'at'>;
  skateStartTime?: number;
  skateEndTime: number;
}): boolean {
  return report.skateStartTime === undefined && report.accident?.at === report.skateEndTime;
}

/** On the pin itself, which outlives the week: always the date. */
export function accidentPinLine(wentThroughAt: number, timeZone: string, now: number): string {
  return `Someone went through the ice here on ${dateWords(wentThroughAt, timeZone, now)}.`;
}

export interface AccidentRow {
  label: string;
  /** The picks, as words. Absent when they only wrote. */
  value?: string;
  /** The author's own words. */
  note?: string;
}

/**
 * What the author said, on a report and in the email, with no blank for what they didn't. Never how anyone is.
 * `gear` is the report's own (`thinIceContext`), and only the report's page passes it: the email says what it
 * always has.
 */
export function accidentRows(
  accident: Omit<Accident, 'outcome' | 'outcomeShown'>,
  gear?: readonly ThinIceGear[],
): AccidentRow[] {
  const sentence = (words: string[]) => {
    const line = words.join(', ');
    return line.charAt(0).toUpperCase() + line.slice(1);
  };
  const row = (label: string, picks: string[], note?: string): AccidentRow[] =>
    picks.length === 0 && note === undefined
      ? []
      : [
          {
            label,
            ...(picks.length > 0 ? { value: sentence(picks) } : {}),
            ...(note !== undefined ? { note } : {}),
          },
        ];
  return [
    ...row(
      'Why it was weak there',
      (accident.whyWeak ?? []).map((r) => ACCIDENT_REASON_WORDS[r]),
      accident.whyNote,
    ),
    ...row(
      THIN_ICE_GEAR_ROW,
      [gearWords(gear)].filter((words) => words !== null),
    ),
    ...row('Getting out', exitWords(accident.gotOut ?? []), accident.gotOutNote),
    ...row('Who helped', [], accident.rescue?.text),
  ];
}

/** The section as the report itself shows it: {@link accidentRows}, after how everyone is where that's shown. */
export function accidentStoryRows(
  accident: Accident,
  gear?: readonly ThinIceGear[],
): AccidentRow[] {
  const { outcome } = accidentForReaders(accident);
  return [
    ...(outcome !== undefined
      ? [{ label: ACCIDENT_OUTCOME_ROW, value: ACCIDENT_OUTCOME_WORDS[outcome] }]
      : []),
    ...accidentRows(accident, gear),
  ];
}

/** The section on one line, for a moderator reading what an edit changed. Staff may see every answer. */
export function accidentRevisionLine(accident: Accident): string {
  return [
    `Who: ${accident.who.map((w) => ACCIDENT_WHO_LABELS[w]).join(' and ')}`,
    ...(accident.at !== undefined ? [`When: ${new Date(accident.at).toISOString()}`] : []),
    ...(accident.outcome !== undefined
      ? [`${ACCIDENT_OUTCOME_ROW}: ${ACCIDENT_OUTCOME_LABELS[accident.outcome]}`]
      : []),
    ...accidentRows(accident).map(
      (r) => `${r.label}: ${[r.value, r.note].filter((w) => w !== undefined).join('. ')}`,
    ),
  ].join('; ');
}

/** `Rescue details added Jan 11`, in place of marking the report *Edited*. */
export const rescueAddedLine = (updatedAt: number, timeZone: string, now: number): string =>
  `Rescue details added ${parts(updatedAt, timeZone, { month: 'short', day: 'numeric', ...yearIfOld(updatedAt, now, timeZone) })}`;

/** The last line of the email's block: rescue details added later never reach the list. */
export const accidentEmailFoot = (firstName: string): string =>
  `${firstName} may add more later. The report on Gli is the latest version.`;

// ── The group email's block ─────────────────────────────────────────────────────────────────────

export interface AccidentShareBlock {
  title: string;
  lead: string;
  rows: AccidentRow[];
  foot: string;
}

/**
 * *What happened*, first in the lake's section of a group email. Its own words say only who of them went
 * through, and when; every row is what the author wrote or picked.
 */
export function accidentShareBlock(
  accident: Omit<Accident, 'outcome' | 'outcomeShown'>,
  skate: { skateEndTime: number; timeZone: string; now: number; firstName: string },
): AccidentShareBlock {
  const when = {
    ...(accident.at !== undefined ? { at: accident.at } : {}),
    skateEndTime: skate.skateEndTime,
  };
  return {
    title: ACCIDENT_STORY_TITLE,
    lead: `${accidentWent(accident.who, skate.firstName)} ${accidentWhen(when, skate.timeZone, skate.now)}.`,
    rows: accidentRows(accident),
    foot: accidentEmailFoot(skate.firstName),
  };
}
