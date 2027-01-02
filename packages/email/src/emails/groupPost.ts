/**
 * **A post shared to a skating group** (B08 §8, §17; D446, D451): the light HUD variant, from "Pat
 * Skater via Gli" to the group, with replies to the skater. The whole post: its title and words
 * under the head, then one numbered section per lake in the order they were visited, each with its
 * own map, the skate's time, the author's calls, its facts, its photos and one link to that report.
 * The footer's caution stays (D3). Every block is left out when its data is absent, so a post with
 * no title, words, track or photos still reads whole.
 *
 * **Thin ice** (D502): a lake whose report carries the warning says so right under its head, before
 * the author's words and photos; what that means is said once, above the footer; and the inbox
 * preview leads with it, because many people never open the email. The subject stays the author's,
 * since replies thread by it. The words are core's (`thinIce.ts`), and no input turns them off. A reading
 * brings it, or a thin ice mark of the author's on the map (D718), which is told with no figure.
 *
 * **Someone went through the ice** (D503): the same email, with *What happened* added first in that
 * lake's section and the inbox preview leading with it. Nothing else about the email changes, so a report
 * with a track, photos and readings keeps them all. The words are core's (`accident.ts`): who of them went
 * through, where and when. What thin ice means is said above the footer as on any thin-ice report, since
 * the ice was thin enough to go through whether or not anybody measured it. How anyone is never reaches
 * this data ({@link GroupPostSection.accident} refuses it), even where a moderator lets the report show it:
 * an email can't be taken back.
 */

import {
  ACCIDENT_WHO,
  type Accident,
  type AccidentWho,
  accidentShareBlock,
  accidentWent,
  accidentWhen,
  endIsAccidentTime,
  listWords,
  type ObservedFrom,
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_MARK,
  THIN_ICE_MARKED,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_TITLE,
  type ThinIceWarning,
  thinIceWarningLead,
} from '@skating/core';
import type { HudAside, HudFact, HudSpec, HudThumb } from '../hud/spec';

type Content = Omit<HudSpec, 'ref' | 'dev'>;
type Block = HudSpec['blocks'][number];

/** A drawn map: the stored PNG's address and its size in CSS pixels. */
export interface GroupPostMap {
  src: string;
  alt: string;
  width: number;
  height: number;
}

/** One report of the post, as its section shows it. Everything but the lake, the time and the links may be absent. */
export interface GroupPostSection {
  /** The lake's name: "Mascoma Lake". */
  lake: string;
  /** The report's sub-area, when it has one: "South". */
  subArea?: string;
  /** When they got on, when they said. */
  start?: number;
  /** When they got off. */
  end: number;
  /** Where the author saw it from. Absent is on the ice. */
  observedFrom?: ObservedFrom;
  /** The author's calls: who it's for ("Experienced only") and how it skated ("Good"). */
  calls: { who?: string; rating?: string };
  /** The map image, when one was drawn. */
  map?: GroupPostMap;
  /** The drawn track's length, in miles. */
  trackMiles?: number;
  /** How many of the report's hazards the map shows. */
  hazards: number;
  /** How many photos the report has (the map's numbered pins and the thumbnails). */
  photos: number;
  /** The lake's page on Gli. */
  exploreHref: string;
  /** The author's words on this lake. */
  notes?: string;
  /** The first photos, numbered as their pins. */
  thumbs: HudThumb[];
  /** Photos past the ones shown. */
  more?: number;
  /** The report's facts (core's `groupShareFacts`). */
  facts: HudFact[];
  /** The report's page on Gli. */
  reportHref: string;
  /** The device a watch recorded the skate on ("Garmin fēnix 8"), while its track exists. */
  credit?: string;
  /** The report's thin-ice warning, when it carries one: a reading's, or its author's mark on the map. */
  thinIce?: ThinIceWarning;
  /** When someone went through the ice there: core's `accidentWithoutOutcome`, which leaves out how anyone is. */
  accident?: Omit<Accident, 'outcome' | 'outcomeShown'> & { outcome?: never };
}

export interface GroupPostInput {
  /** The subject line (core's `groupShareSubject`): the lakes, then the title, never a date. */
  subject: string;
  /** The author's full name. */
  author: string;
  /** The first name the links use: "See Pat's report". */
  first: string;
  /** The post's title, when it has one. */
  title?: string;
  /** The post's words, when it has them. */
  body?: string;
  /** The zone the times are told in. */
  timeZone: string;
  /** As the email is written: a day within the week is its weekday ("on Saturday"), an older one its date. */
  now: number;
  /** In skate order; never empty. */
  sections: GroupPostSection[];
}

/** The footer's sentence: why it came, and the caution every group post carries (D3). */
/** A name or "the skater" at the start of a sentence or a label. */
const upperFirst = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

export function groupPostFooter(first: string): string {
  return `${upperFirst(first)} posted this from Gli and chose to share it here. This is one skater’s report from one outing. Ice changes fast, so check it yourself before you head out.`;
}

/** "Pat's", "James'". */
function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`;
}

const clockFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
const dayFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' });
const stampParts = (ms: number, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')}`.toUpperCase();
};
const twelveFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });

/** "07:15–08:40", or "08:40" with no start: the section head's clock. */
export function sectionClock(
  section: Pick<GroupPostSection, 'start' | 'end'>,
  timeZone: string,
): string {
  const f = clockFormat(timeZone);
  const end = f.format(section.end);
  return section.start !== undefined && section.start < section.end
    ? `${f.format(section.start)}–${end}`
    : end;
}

/** "7:15 am" from Intl's "7:15 AM". */
function twelve(ms: number, timeZone: string): { clock: string; half: string } {
  const text = twelveFormat(timeZone).format(ms).replace(/ /g, ' ');
  const [clock = text, half = ''] = text.split(' ');
  return { clock, half: half.toLowerCase() };
}

/** "7:15–8:40 am", "11:30 am–1:10 pm", "8:40 am": the plain words' and the byline's clock. */
export function sectionTime(
  section: Pick<GroupPostSection, 'start' | 'end'>,
  timeZone: string,
): string {
  const end = twelve(section.end, timeZone);
  const endWords = `${end.clock} ${end.half}`.trim();
  if (section.start === undefined || section.start >= section.end) return endWords;
  const start = twelve(section.start, timeZone);
  return start.half === end.half
    ? `${start.clock}–${endWords}`
    : `${start.clock} ${start.half}–${endWords}`;
}

function zoneName(ms: number, timeZone: string): string {
  return (
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
      .formatToParts(ms)
      .find((p) => p.type === 'timeZoneName')?.value ?? ''
  );
}

/** "01 · MASCOMA LAKE · SOUTH": the section's number and where. */
export function sectionHead(
  n: number,
  section: Pick<GroupPostSection, 'lake' | 'subArea'>,
): string {
  const where = section.subArea ? `${section.lake} · ${section.subArea}` : section.lake;
  return `${String(n).padStart(2, '0')} · ${where.toUpperCase()}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The map legend's words, for what exists: "Track 6.2 mi", "2 hazards", "5 photos". */
export function legendWords(section: GroupPostSection): {
  track?: string;
  hazards?: string;
  photos?: string;
} {
  return {
    ...(section.map && section.trackMiles !== undefined
      ? { track: `Track ${section.trackMiles} mi` }
      : {}),
    ...(section.map && section.hazards > 0
      ? { hazards: count(section.hazards, 'hazard', 'hazards') }
      : {}),
    ...(section.photos > 0 ? { photos: count(section.photos, 'photo', 'photos') } : {}),
  };
}

/** No time was given for the skate, only for when someone went in: that is said there, and not as this. */
const untimed = (section: GroupPostSection): boolean =>
  endIsAccidentTime({
    ...(section.accident ? { accident: section.accident } : {}),
    ...(section.start !== undefined ? { skateStartTime: section.start } : {}),
    skateEndTime: section.end,
  });

function sectionBlocks(input: GroupPostInput, section: GroupPostSection, n: number): Block[] {
  const blocks: Block[] = [
    {
      kind: 'section',
      head: sectionHead(n, section),
      ...(untimed(section) ? {} : { time: sectionClock(section, input.timeZone) }),
      ...(section.calls.who !== undefined || section.calls.rating !== undefined
        ? { calls: { label: `${upperFirst(possessive(input.first))} call`, ...section.calls } }
        : {}),
    },
  ];
  if (section.accident) {
    const story = accidentShareBlock(section.accident, {
      skateEndTime: section.end,
      timeZone: input.timeZone,
      now: input.now,
      firstName: input.first,
    });
    blocks.push({
      kind: 'story',
      ...story,
      lead: upperFirst(story.lead),
      foot: upperFirst(story.foot),
    });
  }
  if (section.thinIce) {
    blocks.push({
      kind: 'caution',
      tone: 'safety',
      lead: thinIceWarningLead(section.thinIce),
      text: THIN_ICE_LINE,
    });
  }
  if (section.notes) blocks.push({ kind: 'paragraph', text: section.notes });
  if (section.map) {
    blocks.push({
      kind: 'image',
      src: section.map.src,
      alt: section.map.alt,
      width: section.map.width,
      height: section.map.height,
    });
  }
  const legend = legendWords(section);
  if (section.map || legend.photos !== undefined) {
    blocks.push({
      kind: 'legend',
      ...legend,
      link: { label: 'Explore in Gli', href: section.exploreHref },
    });
  }
  if (section.thumbs.length > 0) {
    blocks.push({
      kind: 'thumbs',
      items: section.thumbs,
      ...(section.more !== undefined && section.more > 0 ? { more: section.more } : {}),
    });
  }
  if (section.facts.length > 0) blocks.push({ kind: 'facts', rows: section.facts });
  blocks.push({
    kind: 'button',
    label: `See ${possessive(input.first)} report on ${section.lake}`,
    href: section.reportHref,
  });
  return blocks;
}

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

/**
 * The byline: one report, "Pat Lacasse was on Example Pond on Tue, Dec 16, 7:15–8:40 am"; more, "Pat
 * Lacasse was on two lakes on Tue, Dec 16" (or "… two lakes, Mon, Dec 15 to Tue, Dec 16" over two days).
 * With no time given, its day alone. *Was on*, never *skated*: whoever reports may have walked or fished.
 * Someone who saw it from shore *observed* it, and someone passing it along *heard about* it: neither is
 * ever said to have been on it.
 */
export function groupPostByline(input: GroupPostInput): string {
  const first = input.sections[0] as GroupPostSection;
  const day = dayFormat(input.timeZone).format(first.start ?? first.end);
  if (input.sections.length === 1) {
    const saw = `${input.author} ${sawWords(first)} ${first.lake} on ${day}`;
    return untimed(first) ? saw : `${saw}, ${sectionTime(first, input.timeZone)}`;
  }
  const lakes = new Set(input.sections.map((s) => s.lake)).size;
  const n = input.sections.length;
  const what = `${NUMBER_WORDS[lakes] ?? lakes} ${lakes === 1 ? 'lake' : 'lakes'}`;
  const words = lakes === n ? what : `${what} ${NUMBER_WORDS[n] ?? n} times`;
  const last = input.sections[n - 1] as GroupPostSection;
  const lastDay = dayFormat(input.timeZone).format(last.end);
  // Lakes seen in different ways leave only what is true of them all.
  const ways = new Set(input.sections.map(sawWords));
  const did = ways.size === 1 ? sawWords(first) : 'reported on';
  return lastDay === day
    ? `${input.author} ${did} ${words} on ${day}`
    : `${input.author} ${did} ${words}, ${day} to ${lastDay}`;
}

/** What the author did there: "was on", unless they say they saw it another way. */
function sawWords(section: GroupPostSection): string {
  if (section.observedFrom === 'shore') return 'observed';
  if (section.observedFrom === 'secondhand') return 'heard about';
  return 'was on';
}

/**
 * The status line: "TUE 16 DEC 2026", "07:15–11:40 EST". A lake with no time for its skate leaves the span
 * out, since it has no edge to give; every other lake's head says its own.
 */
export function groupPostMeta(input: GroupPostInput): string[] {
  const starts = input.sections.map((s) => s.start ?? s.end);
  const startAt = Math.min(...starts);
  const endAt = Math.max(...input.sections.map((s) => s.end));
  if (input.sections.some(untimed)) return [stampParts(startAt, input.timeZone)];
  const hasStart = input.sections.some((s) => s.start !== undefined);
  const clock = sectionClock(
    { ...(hasStart ? { start: startAt } : {}), end: endAt },
    input.timeZone,
  );
  return [
    stampParts(startAt, input.timeZone),
    `${clock} ${zoneName(endAt, input.timeZone)}`.trim(),
  ];
}

/** The lakes, in skate order, each once: the head's kicker. */
function lakesKicker(input: GroupPostInput): string {
  const names: string[] = [];
  for (const s of input.sections) if (!names.includes(s.lake)) names.push(s.lake);
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The most lakes the preview names before it counts the rest, as the subject does. */
const PREVIEW_LAKES = 2;

/** Lakes as a list, each once: "A and B", "A, B and 2 more". */
function previewLakes(sections: readonly GroupPostSection[]): string {
  const lakes = [...new Set(sections.map((s) => s.lake))];
  const more = lakes.length - PREVIEW_LAKES;
  return listWords(more > 0 ? [...lakes.slice(0, PREVIEW_LAKES), `${more} more`] : lakes);
}

/**
 * What the inbox preview opens on when someone went through: "Pat went through the ice on Example Pond
 * around noon on Saturday.", or the lakes alone when it happened on several. `null` with none.
 */
export function accidentPreview(
  input: Pick<GroupPostInput, 'sections' | 'timeZone' | 'now' | 'first'>,
): string | null {
  const wet = input.sections.filter((s) => s.accident !== undefined);
  const [first] = wet;
  if (first?.accident === undefined) return null;
  const who: AccidentWho[] = ACCIDENT_WHO.filter((w) =>
    wet.some((s) => s.accident?.who.includes(w)),
  );
  const went = upperFirst(accidentWent(who, input.first, `on ${previewLakes(wet)}`));
  if (new Set(wet.map((s) => s.lake)).size > 1) return `${went}.`;
  const { at } = first.accident;
  const when = { ...(at !== undefined ? { at } : {}), skateEndTime: first.end };
  return `${went} ${accidentWhen(when, input.timeZone, input.now)}.`;
}

/**
 * What the inbox preview opens on when a lake's ice is thin: "Thin ice reported: 1.5″." for a post
 * of one report; with more, which lake it was ("Thin ice reported on Loon Pond: 1.5″."), or the
 * lakes alone when several are. One marked on the map is *marked* ("Thin ice marked by Pat.", "Thin ice
 * marked on Loon Pond."), and several are where none has a reading. `null` with none, and nothing is said of that (D3).
 */
export function thinIcePreview(sections: readonly GroupPostSection[]): string | null {
  const thin = sections.filter((s) => s.thinIce !== undefined);
  const [first] = thin;
  if (first?.thinIce === undefined) return null;
  if (sections.length === 1) return thinIceWarningLead(first.thinIce);
  if (thin.length === 1)
    return 'markedBy' in first.thinIce
      ? `${THIN_ICE_MARKED} on ${first.lake}.`
      : `${THIN_ICE_MARK} reported on ${first.lake}: ${first.thinIce.found}.`;
  const marked = thin.every((s) => s.thinIce !== undefined && 'markedBy' in s.thinIce);
  return `${marked ? THIN_ICE_MARKED : `${THIN_ICE_MARK} reported`} on ${previewLakes(thin)}.`;
}

/** Whose words the long text is: the post goes out under its author's name, and this part isn't theirs. */
export const THIN_ICE_ASIDE_LABEL = 'Added by Gli';

/** Where core's rescue words end their first sentence: "… call 911 first." is the part to see. */
const CALL_FIRST = THIN_ICE_IF_SOMEONE_GOES_IN.indexOf('. ') + 1;

/** The long text about thin ice, the same for every post that carries the warning or an accident. */
const THIN_ICE_ASIDE: HudAside = {
  label: THIN_ICE_ASIDE_LABEL,
  title: THIN_ICE_TITLE,
  points: [...THIN_ICE_POINTS],
  notes: [
    {
      lead: THIN_ICE_IF_SOMEONE_GOES_IN.slice(0, CALL_FIRST),
      text: THIN_ICE_IF_SOMEONE_GOES_IN.slice(CALL_FIRST + 1),
    },
    { text: THIN_ICE_NOT_ALL_CLEAR },
  ],
  links: THIN_ICE_LINKS.map((l) => ({ label: l.label, href: l.url })),
};

/** The group post as a spec, for the library to render. */
export function groupPostEmail(input: GroupPostInput): Content {
  const blocks: Block[] = [];
  if (input.body) blocks.push({ kind: 'paragraph', text: input.body });
  input.sections.forEach((section, i) => {
    blocks.push(...sectionBlocks(input, section, i + 1));
  });
  const byline = groupPostByline(input);
  // The device the first report's skate was recorded on, as the boards end the byline (the others
  // are credited inside their own maps).
  const credit = input.sections[0]?.credit;
  const thin = thinIcePreview(input.sections);
  // Going through says the ice was thin, with a reading beside it or without.
  const wentThrough = input.sections.some((s) => s.accident !== undefined);
  return {
    subject: input.subject,
    preview: [accidentPreview(input), thin, byline].filter((words) => words !== null).join(' '),
    variant: 'light',
    channel: 'SHARED FROM GLI',
    meta: groupPostMeta(input),
    kicker: lakesKicker(input),
    ...(input.title ? { title: input.title } : {}),
    byline,
    ...(credit ? { bylineTail: credit } : {}),
    blocks,
    ...(thin !== null || wentThrough ? { aside: THIN_ICE_ASIDE } : {}),
    footer: { text: groupPostFooter(input.first), mark: 'GLI · SKATE.REPORT' },
  };
}
