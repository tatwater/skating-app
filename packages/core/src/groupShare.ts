/**
 * **Sharing a post to the skating groups** (B08 §8, §17; D442, D446, D451): the rules every side of
 * a share reads — the server's start, cancel and send, the web app's offers — held once, pure.
 *
 * - **The window.** A share waits {@link GROUP_SHARE_WINDOW_MS}, then sends; the skater can cancel
 *   it until the send claims it, and an edit made in the window goes out (the email is rendered at
 *   the send).
 * - **The day's three.** At most {@link GROUP_SHARES_PER_DAY} shares a day, counted in posts (one
 *   share of one post is one, however many reports or groups), the day being the US Eastern
 *   calendar day the share was asked for ({@link groupShareDayOf}). A share holds its slot while it
 *   waits and once it went; a canceled share, or one that couldn't be shared, gives it back
 *   ({@link holdsShareSlot}).
 * - **The groups.** The union of the groups whose states hold any of the post's lakes
 *   ({@link shareGroupsFor}): active ones only, and on a dev deployment only the test groups, never a
 *   real one; on any other deployment never a test group.
 * - **The words.** The subject ({@link groupShareSubject}: the lakes, then the title, never a date),
 *   the sender's name ({@link groupSenderName}: "Pat Skater via Gli") and the lists' states
 *   ({@link stateWords}: "NH and VT").
 *
 * Nothing here is a claim about the ice (D3): a share carries what the skater wrote.
 */

import { ACCIDENT_SUBJECT_PREFIX } from './accident';
import { haversineMeters } from './geometry';
import type { HeldWords } from './heldWords';
import { shownQuality } from './howItWas';
import { givenNameOf } from './profile';
import type { ChipInput, Snow } from './reportFields';
import type { MAY_HAVE_HAZARDS, MAY_HAVE_MORE_HAZARDS } from './reportHazards';
import {
  conditionsWords,
  describeSnow,
  humanizeEnum,
  OBSERVED_FROM_LABELS,
  type ReportConditions,
  SIGHTING_LABELS,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
  type ThicknessReading,
} from './reportView';
import { sightingKey } from './sightingHazards';
import { cleanHeaderText } from './supportEmail/headers';
import { thicknessCountLine } from './thicknessFound';
import { shownThickness } from './thicknessOffIce';
import {
  shownAudience,
  type ThinIceContext,
  thicknessReadingLine,
  thinIceContextLine,
  thinIceOf,
} from './thinIce';
import { shownThinIceContext } from './thinIceReach';
import {
  HAZARD_TYPE_LABELS,
  type HazardType,
  type ObservedFrom,
  type Sighting,
  type SkateQuality,
  type Suitability,
} from './types';
import { describeChipPlace, describeSightingPlace, type Where } from './where';
import { dayKeyIn } from './zonedTime';

/** How long a share waits before it sends, so the skater can still cancel it. */
export const GROUP_SHARE_WINDOW_MS = 10 * 60 * 1000;

/** The most shares one person makes in a day, counted in posts. */
export const GROUP_SHARES_PER_DAY = 3;

/** The day a share counts against: the US Eastern calendar day (the groups' own region). */
export const GROUP_SHARE_TIME_ZONE = 'America/New_York';

const easternDay = dayKeyIn(GROUP_SHARE_TIME_ZONE);

/** The key of the Eastern calendar day `at` falls on: that date's UTC midnight (`dayKeyIn`'s form). */
export function groupShareDayOf(at: number): number {
  return easternDay(at);
}

/**
 * Where a share stands: `waiting` in its window (and while its send runs), `sent` once Resend took
 * it for at least one group, `canceled` by its author, `failed` when it couldn't be shared (a check
 * at the send refused it, or nothing could be sent). The skater sees `failed` as "couldn't be
 * shared", with no reason given (D451).
 */
export const GROUP_SHARE_STATUSES = ['waiting', 'sent', 'canceled', 'failed'] as const;
export type GroupShareStatus = (typeof GROUP_SHARE_STATUSES)[number];

/**
 * Why a share couldn't be shared, kept for staff and tests, never shown to the skater: the post or a
 * report gone, an open flag, a moderator's hide or removal, the author no longer allowed, no group
 * to send to, sharing switched off on the deployment, no reply address to give, or every send
 * refused (or one whose answer never came).
 */
export const GROUP_SHARE_FAILED_WHYS = [
  'gone',
  'flagged',
  'moderated',
  'notAllowed',
  'noGroups',
  'unconfigured',
  'noAddress',
  'sendFailed',
  'outcomeUnknown',
] as const;
export type GroupShareFailedWhy = (typeof GROUP_SHARE_FAILED_WHYS)[number];

/** Whether a share in `status` holds one of its day's slots: waiting and sent do; the rest gave it back. */
export function holdsShareSlot(status: GroupShareStatus): boolean {
  return status === 'waiting' || status === 'sent';
}

/** How many shares are left today, given how many hold a slot. Never below zero. */
export function sharesLeftToday(held: number): number {
  return Math.max(0, GROUP_SHARES_PER_DAY - Math.max(0, Math.floor(held)));
}

// ── The groups ───────────────────────────────────────────────────────────────────────────────────

/** A group as the share reads it: the table's row, by whatever id the caller uses. */
export interface ShareGroupCandidate {
  name: string;
  states: readonly string[];
  test: boolean;
  active: boolean;
}

/**
 * **The groups a post goes to** (D451): every active group with a state among `lakeStates`, the
 * union, each once, by name. On a dev deployment only test groups, never a real one; elsewhere never
 * a test group. Empty: the post has no share option.
 */
export function shareGroupsFor<G extends ShareGroupCandidate>(
  groups: readonly G[],
  lakeStates: Iterable<string>,
  dev: boolean,
): G[] {
  const states = new Set<string>();
  for (const s of lakeStates) if (typeof s === 'string' && s !== '') states.add(s);
  return groups
    .filter((g) => g.active && g.test === dev && g.states.some((s) => states.has(s)))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/**
 * The states a share's lists cover, as words: the post's lake states that the chosen groups take,
 * sorted — "NH", "NH and VT", "ME, NH and VT".
 */
export function shareStates(
  groups: readonly Pick<ShareGroupCandidate, 'states'>[],
  lakeStates: Iterable<string>,
): string[] {
  const taken = new Set<string>();
  for (const g of groups) for (const s of g.states) taken.add(s);
  const out = new Set<string>();
  for (const s of lakeStates) if (taken.has(s)) out.add(s);
  return [...out].sort();
}

/** A list in words: "A", "A and B", "A, B and C". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** {@link listWords} over the states: "NH and VT". */
export function stateWords(states: readonly string[]): string {
  return listWords(states);
}

// ── The email's words ────────────────────────────────────────────────────────────────────────────

/** One lake of the post, in skate order, as the subject names it. */
export interface ShareSubjectLake {
  name: string;
  /** The report's sub-area, when it has one. */
  subArea?: string;
}

/** The longest subject a share writes; a title past it is cut. */
export const GROUP_SHARE_SUBJECT_MAX = 200;

/**
 * **The subject** (the founder's ruling): the lakes in skate order, then the title, never a date.
 * One lake: "Mascoma Lake, North Bay · Title" (the sub-area only when the report has one); two:
 * "Mascoma Lake and Crystal Lake · Title"; three or more: "Mascoma Lake, Crystal Lake and 1 more ·
 * Title"; no title, the lakes alone. A lake skated twice is named once. Clean of line breaks and
 * control characters, within {@link GROUP_SHARE_SUBJECT_MAX}. When someone went through the ice on any
 * of them it starts "Accident report: " (D503), because many people read only the subject.
 */
export function groupShareSubject(
  lakes: readonly ShareSubjectLake[],
  title?: string,
  accident = false,
): string {
  const names: string[] = [];
  for (const lake of lakes) {
    const name = cleanHeaderText(lake.name, GROUP_SHARE_SUBJECT_MAX);
    if (name !== '' && !names.includes(name)) names.push(name);
  }
  let where: string;
  if (names.length === 0) where = '';
  else if (lakes.length === 1 && names.length === 1) {
    const sub = cleanHeaderText(lakes[0]?.subArea ?? '', GROUP_SHARE_SUBJECT_MAX);
    where = sub !== '' ? `${names[0]}, ${sub}` : (names[0] as string);
  } else if (names.length <= 2) where = names.join(' and ');
  else where = `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  const words = cleanHeaderText(title ?? '', GROUP_SHARE_SUBJECT_MAX);
  const subject = where === '' ? words : words === '' ? where : `${where} · ${words}`;
  return cleanHeaderText(
    `${accident ? ACCIDENT_SUBJECT_PREFIX : ''}${subject}`,
    GROUP_SHARE_SUBJECT_MAX,
  );
}

/** The longest name a sender line carries before " via Gli". */
export const GROUP_SENDER_NAME_MAX = 60;

/**
 * **The sender's display name**: "Pat Skater via Gli". The skater's name on one line, without the
 * characters a `From` header would have to quote or escape (`"`, `\`, `<`, `>`, `,`, `;`), within
 * {@link GROUP_SENDER_NAME_MAX}; no name at all, "A skater via Gli".
 */
export function groupSenderName(displayName: string | undefined): string {
  const clean = cleanHeaderText(String(displayName ?? '').replace(/["\\<>,;]/g, ' '), 200)
    .replace(/\s+/g, ' ')
    .trim();
  const name = clean === '' ? 'A skater' : cleanHeaderText(clean, GROUP_SENDER_NAME_MAX);
  return `${name} via Gli`;
}

/** The `From` line: `"Pat Skater via Gli" <gli@post.skate.report>`. */
export function groupSenderFrom(displayName: string | undefined, memberAddress: string): string {
  return `"${groupSenderName(displayName)}" <${memberAddress}>`;
}

/**
 * The name a link says "See Pat's report" with: the author's given name (D476), or for a name from
 * before the two fields its first word (`givenNameOf`), else "the skater".
 */
export function sharerFirstName(
  author: { displayName?: string | undefined; givenName?: string | undefined } | undefined,
): string {
  const clean = (text: string | undefined) => cleanHeaderText(String(text ?? ''), 200);
  const first = givenNameOf({
    displayName: clean(author?.displayName),
    ...(author?.givenName === undefined ? {} : { givenName: clean(author.givenName) }),
  });
  return first === '' ? 'the skater' : first;
}

// ── A report's words, as the email gives them ───────────────────────────────────────────────────

/** One row of a section's facts: the email's `HudFact`, without the styling it never uses here. */
export interface ShareFact {
  label: string;
  value: string;
  /** Quieter words after the value, with their leading space: the chip's own note (" after noon"). */
  note?: string;
  /** A smaller line under the value: how many readings the thickness rests on, and where. */
  sub?: string;
}

/** What a report's section reads, as stored: every field optional but the chips. */
export interface ShareReportWords {
  observedFrom?: ObservedFrom;
  sightings?: readonly ChipInput<Sighting>[];
  /** The ones (`sightingKey`) whose hazard its author has moved since: the map says where those are (D615). */
  movedSightings?: readonly string[];
  iceTypes?: readonly ChipInput<string>[];
  surfaceTags?: readonly ChipInput<string>[];
  iceThickness?: {
    readings: readonly (ThicknessReading & { where?: Where })[];
    scope?: 'everywhere_tested' | 'at_spot';
  };
  /** Whom those held, and when (D659): the email names its author, so this does too. */
  held?: HeldWords;
  /** How the author was out there, asked under 2″ (D502). */
  thinIceContext?: ThinIceContext;
  snow?: Snow;
  conditions?: ReportConditions;
  /** The put-in's name, town and state, already resolved under the privacy rule ("Shaker Bridge launch, Enfield, NH"). */
  putIn?: string;
  /** The report's own hazards, by type, when the map couldn't show them. */
  hazardTypes?: readonly HazardType[];
  /** Not every mark its author made there could be read: said, or its silence would read as none (D3). */
  hazardsUnread?: typeof MAY_HAVE_HAZARDS | typeof MAY_HAVE_MORE_HAZARDS;
}

const chipType = <T extends string>(chip: ChipInput<T>): T =>
  typeof chip === 'string' ? chip : chip.type;
const chipNote = (chip: ChipInput<string>): string | undefined => {
  if (typeof chip === 'string') return undefined;
  const note = chip.note?.trim();
  return note ? note : undefined;
};

/**
 * Where a chip is about, in words ("north end", "the head of Malletts Bay"), or nothing for the whole
 * lake. A sighting is never left reading as the whole lake when its place can't be put in words — a
 * bay whose name isn't known — so it says "part of the lake", as the app does
 * (`describeSighting`, D210).
 */
function chipPlace(
  chip: ChipInput<string>,
  bayNames: Readonly<Record<string, string>>,
  sighting: boolean,
  moved: readonly string[] = [],
): string | undefined {
  if (typeof chip === 'string' || chip.where === undefined) return undefined;
  if (sighting && moved.includes(sightingKey({ type: chip.type as Sighting, where: chip.where })))
    return 'part of the lake';
  if (sighting) return describeSightingPlace(chip, bayNames);
  return describeChipPlace(chip.where, bayNames) || undefined;
}

/**
 * A chip list as one row, each chip with its place: one chip keeps its note apart ("Frozen over,
 * north end" + " after noon"); several read "Black ice, north end; Snow ice near the inlet" — a
 * semicolon between chips once any chip carries a place, so the place's comma can't run into the
 * next chip.
 */
function chipFact(
  label: string,
  chips: readonly ChipInput<string>[] | undefined,
  word: (key: string) => string,
  bayNames: Readonly<Record<string, string>>,
  sighting = false,
  moved?: readonly string[],
): ShareFact | null {
  const list = (chips ?? []).filter((c) => chipType(c) !== '');
  if (list.length === 0) return null;
  const named = (c: ChipInput<string>): string => {
    const place = chipPlace(c, bayNames, sighting, moved);
    return place !== undefined ? `${word(chipType(c))}, ${place}` : word(chipType(c));
  };
  if (list.length === 1) {
    const only = list[0] as ChipInput<string>;
    const note = chipNote(only);
    // The email draws a note straight after its value, so it carries its own space.
    return {
      label,
      value: named(only),
      ...(note !== undefined ? { note: ` ${note}` } : {}),
    };
  }
  const placed = list.some((c) => chipPlace(c, bayNames, sighting, moved) !== undefined);
  const value = list
    .map((c) => {
      const note = chipNote(c);
      return note !== undefined ? `${named(c)} ${note}` : named(c);
    })
    .join(placed ? '; ' : ', ');
  return { label, value };
}

/**
 * **A report's facts, as its section shows them** (the founder's "Group post" boards): how they saw
 * it (only when not from the ice), what they saw, the ice, the surface, each thickness reading on
 * its own line, the snow, the weather, the hazards (only when no map shows them), the put-in. A
 * field the report left blank is left out, so a sparse report reads as one line or none. The
 * author's words throughout, never ours about the ice (D3).
 *
 * Under the thickness is how few readings it rests on, in the words of the app's own cards (D715). On thin
 * ice (D502) a row says how the author went about it, and a report with no thin ice has none.
 */
export function groupShareFacts(
  words: ShareReportWords,
  bayNames: Readonly<Record<string, string>> = {},
): ShareFact[] {
  const rows: ShareFact[] = [];
  const push = (row: ShareFact | null) => {
    if (row !== null && row.value.trim() !== '') rows.push(row);
  };
  if (words.observedFrom !== undefined && words.observedFrom !== 'on_ice') {
    push({ label: 'Seen', value: OBSERVED_FROM_LABELS[words.observedFrom] });
  }
  push(
    chipFact(
      'Saw',
      words.sightings,
      (k) => SIGHTING_LABELS[k as Sighting] ?? humanizeEnum(k),
      bayNames,
      true,
      words.movedSightings,
    ),
  );
  push(chipFact('Ice types', words.iceTypes, humanizeEnum, bayNames));
  push(chipFact('Surface', words.surfaceTags, humanizeEnum, bayNames));
  const thickness = shownThickness(words);
  const thin = thinIceOf(thickness) !== null;
  // Each reading says where it was, as the report does: 3 to 4 at the south end isn't the whole lake's.
  const readings = (thickness?.readings ?? [])
    .map((r) => thicknessReadingLine(r, bayNames, 'us', undefined, words.held))
    .filter((r): r is string => r !== null);
  if (readings.length > 0) {
    const count = thicknessCountLine(thickness, bayNames);
    push({
      label: 'Thickness',
      value: readings.join('\n'),
      ...(count !== null ? { sub: count } : {}),
    });
  }
  const approach = thin
    ? thinIceContextLine(shownThinIceContext(words.thinIceContext, words.observedFrom))
    : null;
  if (approach !== null) push({ label: 'Approach', value: approach });
  if (words.snow) {
    const snow = describeSnow(words.snow);
    if (snow !== null) push({ label: 'Snow', value: snow });
  }
  if (words.conditions) {
    const weather = conditionsWords(words.conditions);
    if (weather.length > 0) push({ label: 'Weather', value: weather.join(', ') });
  }
  const types = [...new Set(words.hazardTypes)].map(
    (t) => HAZARD_TYPE_LABELS[t] ?? humanizeEnum(t),
  );
  push({
    label: 'Hazards',
    value: [...types, ...(words.hazardsUnread ? [words.hazardsUnread] : [])].join(', '),
  });
  if (words.putIn !== undefined) push({ label: 'Put-in', value: words.putIn });
  return rows;
}

/** The author's calls under a section's head: who the ice is for, and how it skated. Either may be absent. */
export function groupShareCalls(report: {
  suitability?: Suitability;
  skateQuality?: SkateQuality;
  observedFrom?: ObservedFrom;
}): { who?: string; rating?: string } {
  const who = shownAudience(report);
  const quality = shownQuality(report);
  return {
    ...(who !== undefined ? { who: SUITABILITY_LABELS[who] } : {}),
    ...(quality !== undefined ? { rating: SKATE_QUALITY_LABELS[quality] } : {}),
  };
}

/** A track's length in miles, to a tenth, from its `[lng, lat]` points; `null` under a tenth. */
export function trackMiles(line: readonly (readonly [number, number])[]): number | null {
  let meters = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as readonly [number, number];
    const b = line[i] as readonly [number, number];
    meters += haversineMeters({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
  }
  const miles = Math.round((meters / 1609.344) * 10) / 10;
  return miles >= 0.1 ? miles : null;
}
