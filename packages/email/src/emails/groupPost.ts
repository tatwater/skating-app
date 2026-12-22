/**
 * **A post shared to a skating group** (B08 §8, §17; D446, D451): the light HUD variant, from "Pat
 * Skater via Gli" to the group, with replies to the skater. The whole post: its title and words
 * under the head, then one numbered section per lake in the order they were skated, each with its
 * own map, the skate's time, the author's calls, its facts, its photos and one link to that report.
 * The footer's caution stays (D3). Every block is left out when its data is absent, so a post with
 * no title, words, track or photos still reads whole.
 *
 * **Thin ice** (D500): a lake whose report carries the warning says so right under its head, before
 * the author's words and photos; what that means is said once, above the footer; and the inbox
 * preview leads with it, because many people never open the email. The subject stays the author's,
 * since replies thread by it. The words are core's (`thinIce.ts`), and no input turns them off.
 *
 * **Someone went through the ice** (D501): *What happened* comes first in that lake's section, the
 * inbox preview leads with it ahead of any thin ice, the byline says the author *was on* the lake, and
 * that lake's thin-ice line moves down beside its readings.
 * The words are core's (`accident.ts`): that someone went through, where and when. How anyone is stays
 * with staff, so it never reaches this data ({@link GroupPostSection.accident} refuses it).
 */

import {
  type Accident,
  accidentShareBlock,
  accidentWhen,
  listWords,
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_MARK,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_TITLE,
  type ThinIce,
  thinIceLead,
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
  /** The report's thin-ice warning (core's `thinIceOf`), when it carries one. */
  thinIce?: ThinIce;
  /** When someone went through the ice there: core's `accidentForReaders`, which leaves out how anyone is. */
  accident?: Omit<Accident, 'outcome'> & { outcome?: never };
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

/**
 * "around noon", when that is all anyone said of a skate's time: with no time given for getting off,
 * the time they went in stands for it (core's sheet), and a rough one mustn't be told to the minute.
 */
function roughTime(input: GroupPostInput, section: GroupPostSection): string | undefined {
  const at = section.accident?.at;
  if (at === undefined || section.start !== undefined || section.end !== at) return undefined;
  const words = accidentWhen({ at, skateEndTime: at }, input.timeZone, input.now);
  const day = accidentWhen({ skateEndTime: at }, input.timeZone, input.now);
  return words.slice(0, -` ${day}`.length);
}

function sectionBlocks(input: GroupPostInput, section: GroupPostSection, n: number): Block[] {
  const blocks: Block[] = [
    {
      kind: 'section',
      head: sectionHead(n, section),
      time: roughTime(input, section)?.toUpperCase() ?? sectionClock(section, input.timeZone),
      ...(section.calls.who !== undefined || section.calls.rating !== undefined
        ? { calls: { label: `${upperFirst(possessive(input.first))} call`, ...section.calls } }
        : {}),
    },
  ];
  const thin: Block[] = section.thinIce
    ? [
        {
          kind: 'caution',
          tone: 'safety',
          lead: thinIceLead(section.thinIce),
          text: THIN_ICE_LINE,
        },
      ]
    : [];
  if (section.accident) {
    const story = accidentShareBlock(section.accident, {
      skateEndTime: section.end,
      timeZone: input.timeZone,
      now: input.now,
      firstName: input.first,
    });
    blocks.push({ kind: 'story', ...story, foot: upperFirst(story.foot) });
  } else blocks.push(...thin);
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
  // Under what happened, the thin-ice line would only crowd it: it goes by the readings instead.
  if (section.accident) blocks.push(...thin);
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

/** Whether someone went through the ice on any of the post's lakes. */
const hasAccident = (input: GroupPostInput): boolean =>
  input.sections.some((s) => s.accident !== undefined);

/**
 * The byline: one report, "Pat Lacasse skated Tue, Dec 16, 7:15–8:40 am"; more, "Pat Lacasse
 * skated two lakes on Tue, Dec 16" (or "… two lakes, Mon, Dec 15 to Tue, Dec 16" over two days).
 * When someone went through the ice, the author *was on* the lake, whatever they did there: "Pat
 * Lacasse was on Example Pond on Sat, Jan 9, around noon".
 */
export function groupPostByline(input: GroupPostInput): string {
  const first = input.sections[0] as GroupPostSection;
  const day = dayFormat(input.timeZone).format(first.start ?? first.end);
  const accident = hasAccident(input);
  if (input.sections.length === 1) {
    const time = roughTime(input, first) ?? sectionTime(first, input.timeZone);
    return accident
      ? `${input.author} was on ${first.lake} on ${day}, ${time}`
      : `${input.author} skated ${day}, ${time}`;
  }
  const lakes = new Set(input.sections.map((s) => s.lake)).size;
  const n = input.sections.length;
  const what =
    accident && lakes === 1
      ? first.lake
      : `${NUMBER_WORDS[lakes] ?? lakes} ${lakes === 1 ? 'lake' : 'lakes'}`;
  const words = lakes === n ? what : `${what} ${NUMBER_WORDS[n] ?? n} times`;
  const last = input.sections[n - 1] as GroupPostSection;
  const lastDay = dayFormat(input.timeZone).format(last.end);
  const did = accident ? 'was on' : 'skated';
  return lastDay === day
    ? `${input.author} ${did} ${words} on ${day}`
    : `${input.author} ${did} ${words}, ${day} to ${lastDay}`;
}

/**
 * The status line: "TUE 16 DEC 2026", "07:15–11:40 EST". A rough time reads "AROUND NOON", and one among
 * several lakes leaves the span out, since it has no edge to give; each lake's head says its own.
 */
export function groupPostMeta(input: GroupPostInput): string[] {
  const starts = input.sections.map((s) => s.start ?? s.end);
  const startAt = Math.min(...starts);
  const endAt = Math.max(...input.sections.map((s) => s.end));
  const rough = input.sections.flatMap((s) => roughTime(input, s) ?? []);
  if (rough.length > 0) {
    return [
      stampParts(startAt, input.timeZone),
      ...(input.sections.length === 1 ? rough.map((r) => r.toUpperCase()) : []),
    ];
  }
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
 * What the inbox preview opens on when someone went through: "Someone went through the ice on Example
 * Pond around noon on Saturday.", or the lakes alone when it happened on several. `null` with none.
 */
export function accidentPreview(
  input: Pick<GroupPostInput, 'sections' | 'timeZone' | 'now'>,
): string | null {
  const wet = input.sections.filter((s) => s.accident !== undefined);
  const [first] = wet;
  if (first?.accident === undefined) return null;
  const went = `Someone went through the ice on ${previewLakes(wet)}`;
  if (new Set(wet.map((s) => s.lake)).size > 1) return `${went}.`;
  const { at } = first.accident;
  const when = { ...(at !== undefined ? { at } : {}), skateEndTime: first.end };
  return `${went} ${accidentWhen(when, input.timeZone, input.now)}.`;
}

/**
 * What the inbox preview opens on when a lake's ice is thin: "Thin ice reported: 1.5″." for a post
 * of one report; with more, which lake it was ("Thin ice reported on Loon Pond: 1.5″."), or the
 * lakes alone when several are. `null` with none.
 */
export function thinIcePreview(sections: readonly GroupPostSection[]): string | null {
  const thin = sections.filter((s) => s.thinIce !== undefined);
  const [first] = thin;
  if (first?.thinIce === undefined) return null;
  if (sections.length === 1) return thinIceLead(first.thinIce);
  if (thin.length === 1)
    return `${THIN_ICE_MARK} reported on ${first.lake}: ${first.thinIce.found}.`;
  return `${THIN_ICE_MARK} reported on ${previewLakes(thin)}.`;
}

/** Whose words the long text is: the post goes out under its author's name, and this part isn't theirs. */
export const THIN_ICE_ASIDE_LABEL = 'Added by Gli';

/** Where core's rescue words end their first sentence: "… call 911 first." is the part to see. */
const CALL_FIRST = THIN_ICE_IF_SOMEONE_GOES_IN.indexOf('. ') + 1;

/** The long text about thin ice, the same for every post that carries the warning. */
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
  return {
    subject: input.subject,
    preview: [accidentPreview(input), thin, byline].filter((words) => words !== null).join(' '),
    variant: 'light',
    channel: 'SHARED FROM GLI',
    meta: groupPostMeta(input),
    kicker: lakesKicker(input),
    ...(input.title ? { title: input.title } : {}),
    byline,
    ...(credit ? { bylineStrong: credit } : {}),
    blocks,
    ...(thin !== null ? { aside: THIN_ICE_ASIDE } : {}),
    footer: { text: groupPostFooter(input.first), mark: 'GLI · SKATE.REPORT' },
  };
}
