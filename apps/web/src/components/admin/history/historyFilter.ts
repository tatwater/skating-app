import {
  currentSeason,
  dayKeyStart,
  HISTORY_GROUP_LABELS,
  type HistoryGroup,
  MACHINE_ACTOR,
  seasonStartMs,
} from '@skating/core';
import { calendarDayMonthYear } from '../shell/timeWords';

/**
 * **History's filter** (board *5.4 Body | History | Filters*): one What / When / Who that the Body
 * console's History and a person's History share. The filter lives in the page's address — kept by
 * Back, dropped by leaving for another body or person, since those links carry none of it — in five
 * params of its own (`hwhat`, `hwhen`, `hfrom`, `hto`, `hwho`), so nothing else the page keeps
 * (the body's `from`, the list's `q`) is ever read as one.
 *
 * - **What** — a kind of change (`@skating/core`'s groups: a body's and a person's differ).
 * - **When** — any time, this season (from the 1 July it began), the last 30 days, or a range of
 *   two calendar days, both included, in the viewer's own zone.
 * - **Who** — one staffer by profile id, or the machine (a row no person wrote).
 */

export type WhenChoice = 'any' | 'season' | 'last30' | 'range';
export const WHEN_CHOICES: readonly WhenChoice[] = ['any', 'season', 'last30', 'range'];
export const WHEN_LABELS: Record<WhenChoice, string> = {
  any: 'Any time',
  season: 'This season',
  last30: 'Last 30 days',
  range: 'A range',
};

export interface HistoryFilter {
  /** A group of the page's own, or `null` for everything. */
  what: HistoryGroup | null;
  when: WhenChoice;
  /** A range's first and last calendar days (`2026-09-01`), while `when` is `range`. */
  from: string | null;
  to: string | null;
  /** A profile id, {@link MACHINE_ACTOR}, or `null` for anyone. */
  who: string | null;
}

export const NO_FILTER: HistoryFilter = {
  what: null,
  when: 'any',
  from: null,
  to: null,
  who: null,
};

/** The address's params, as the route keeps them. */
export type HistoryFilterSearch = {
  hwhat?: string;
  hwhen?: string;
  hfrom?: string;
  hto?: string;
  hwho?: string;
};

export const HISTORY_SEARCH_KEYS = ['hwhat', 'hwhen', 'hfrom', 'hto', 'hwho'] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A profile id's shape, or the machine. */
const WHO = /^[A-Za-z0-9_]{1,64}$/;

/** A calendar day as typed (`2026-09-01`), if it names a real one. */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/**
 * The route's half of `validateSearch`: the history params that are valid, nothing else. A group
 * not among `groups` (another page's, a stale link) is dropped, as is a range missing a day.
 */
export function validateHistorySearch(
  raw: Record<string, unknown>,
  groups?: readonly string[],
): HistoryFilterSearch {
  const out: HistoryFilterSearch = {};
  if (typeof raw.hwhat === 'string' && (groups === undefined || groups.includes(raw.hwhat))) {
    if (Object.hasOwn(HISTORY_GROUP_LABELS, raw.hwhat)) out.hwhat = raw.hwhat;
  }
  const when = raw.hwhen;
  if (when === 'season' || when === 'last30') out.hwhen = when;
  if (when === 'range' && isCalendarDay(raw.hfrom) && isCalendarDay(raw.hto)) {
    out.hwhen = 'range';
    const [a, b] = raw.hfrom <= raw.hto ? [raw.hfrom, raw.hto] : [raw.hto, raw.hfrom];
    out.hfrom = a;
    out.hto = b;
  }
  if (typeof raw.hwho === 'string' && WHO.test(raw.hwho)) out.hwho = raw.hwho;
  return out;
}

/** The filter the address holds (its params already validated). */
export function filterOf(search: HistoryFilterSearch): HistoryFilter {
  const when = (WHEN_CHOICES as readonly string[]).includes(search.hwhen ?? '')
    ? (search.hwhen as WhenChoice)
    : 'any';
  return {
    what: (search.hwhat as HistoryGroup | undefined) ?? null,
    when,
    from: when === 'range' ? (search.hfrom ?? null) : null,
    to: when === 'range' ? (search.hto ?? null) : null,
    who: search.hwho ?? null,
  };
}

/** The params that put `filter` in the address — defaults left out, so equal filters are equal URLs. */
export function searchOfFilter(filter: HistoryFilter): HistoryFilterSearch {
  const out: HistoryFilterSearch = {};
  if (filter.what !== null) out.hwhat = filter.what;
  if (filter.when === 'season' || filter.when === 'last30') out.hwhen = filter.when;
  if (filter.when === 'range' && filter.from !== null && filter.to !== null) {
    out.hwhen = 'range';
    out.hfrom = filter.from;
    out.hto = filter.to;
  }
  if (filter.who !== null) out.hwho = filter.who;
  return out;
}

/** `search` without any history param, then with `filter`'s. */
export function withFilter<S extends object>(search: S, filter: HistoryFilter): S {
  const rest = { ...search } as Record<string, unknown>;
  for (const key of HISTORY_SEARCH_KEYS) delete rest[key];
  return { ...rest, ...searchOfFilter(filter) } as S;
}

/** `search`'s history params alone (to carry across a change of tab). */
export function historyParamsOf(search: HistoryFilterSearch): HistoryFilterSearch {
  return searchOfFilter(filterOf(search));
}

/** Whether the filter narrows anything. A range still missing a day narrows nothing yet. */
export function isFilterOn(filter: HistoryFilter): boolean {
  return (
    filter.what !== null ||
    filter.who !== null ||
    filter.when === 'season' ||
    filter.when === 'last30' ||
    (filter.when === 'range' && filter.from !== null && filter.to !== null)
  );
}

const DAY_MS = 86_400_000;

/** A calendar day's key (its UTC midnight), as core's zoned helpers take it. */
const keyOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};

/**
 * The server's arguments for `filter` at `now`, in `timeZone` (the viewer's): the group, an instant
 * range with both ends included, the actor. *This season* starts on the 1 July the season began; a
 * range runs from its first day's midnight to the last instant before the day after its last.
 */
export function filterArgs(
  filter: HistoryFilter,
  now: number,
  timeZone: string,
): { group?: HistoryGroup; from?: number; to?: number; actor?: string } {
  const out: { group?: HistoryGroup; from?: number; to?: number; actor?: string } = {};
  if (filter.what !== null) out.group = filter.what;
  if (filter.who !== null) out.actor = filter.who;
  if (filter.when === 'season') out.from = seasonStartMs(currentSeason(now));
  else if (filter.when === 'last30') out.from = now - 30 * DAY_MS;
  else if (filter.when === 'range' && filter.from !== null && filter.to !== null) {
    out.from = dayKeyStart(keyOf(filter.from), timeZone);
    out.to = dayKeyStart(keyOf(filter.to) + DAY_MS, timeZone) - 1;
  }
  return out;
}

/** A range's days as the panel shows them ("1 Sep 2026"): calendar days, never shifted by a zone. */
export const dayWords = (day: string): string => calendarDayMonthYear(day);

/** How the When reads in a sentence ("in the last 30 days"), or `null` for any time. */
function whenPhrase(filter: HistoryFilter): string | null {
  if (filter.when === 'season') return 'this season';
  if (filter.when === 'last30') return 'in the last 30 days';
  if (filter.when === 'range' && filter.from !== null && filter.to !== null) {
    return filter.from === filter.to
      ? `on ${dayWords(filter.from)}`
      : `from ${dayWords(filter.from)} to ${dayWords(filter.to)}`;
  }
  return null;
}

/** A person's first name, as the chips and the summary name them. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/**
 * The closed filter's one line ("Places · by Teagan", "Hazards · last 30 days"): each part that's
 * on, in order. `whoName` names the actor (`null`: not among those read, said as "one staffer").
 */
export function filterSummary(filter: HistoryFilter, whoName: string | null): string {
  const parts: string[] = [];
  if (filter.what !== null) parts.push(HISTORY_GROUP_LABELS[filter.what]);
  if (filter.when === 'season') parts.push('this season');
  if (filter.when === 'last30') parts.push('last 30 days');
  if (filter.when === 'range' && filter.from !== null && filter.to !== null) {
    parts.push(
      filter.from === filter.to
        ? dayWords(filter.from)
        : `${dayWords(filter.from)} to ${dayWords(filter.to)}`,
    );
  }
  if (filter.who === MACHINE_ACTOR) parts.push('by the machine');
  else if (filter.who !== null)
    parts.push(`by ${whoName === null ? 'one staffer' : firstName(whoName)}`);
  const line = parts.join(' · ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * The empty filter's second line: what was looked for, plainly ("No Access changes in this body's
 * History in the last 30 days.") — what History holds, never a claim about what was done.. `subject` is the page's own ("this body", "this person").
 */
export function noMatchWords(
  filter: HistoryFilter,
  subject: string,
  whoName: string | null,
): string {
  const what = filter.what === null ? '' : ` ${HISTORY_GROUP_LABELS[filter.what]}`;
  const who =
    filter.who === null
      ? ''
      : filter.who === MACHINE_ACTOR
        ? ' by the machine'
        : ` by ${whoName === null ? 'that staffer' : firstName(whoName)}`;
  const when = whenPhrase(filter);
  // About History, never the world: a body's History doesn't hold every row that concerns it.
  return `No${what} changes in ${subject}’s History${who}${when === null ? '' : ` ${when}`}.`;
}

/**
 * History's head: an exact count only when the read was whole — "31 changes", or with a filter on
 * "6 of 31" (the whole's count beside it when that read was whole too); a capped read says how many
 * it shows, never a total ("Latest 50"); nothing while it shows none of a capped read.
 */
export function filteredHead({
  shown,
  capped,
  total,
  filtered,
  noun = ['change', 'changes'],
}: {
  shown: number;
  capped: boolean;
  /** The unfiltered count, when that read was whole; `null` otherwise. */
  total: number | null;
  filtered: boolean;
  noun?: readonly [string, string];
}): string | null {
  const n = shown.toLocaleString('en-US');
  if (capped) return shown === 0 ? null : `Latest ${n}`;
  if (filtered && total !== null) return `${n} of ${total.toLocaleString('en-US')}`;
  return `${n} ${shown === 1 ? noun[0] : noun[1]}`;
}

/** The foot under a capped list: how many are shown, in which order. */
export const shownWords = (shown: number): string =>
  `${shown.toLocaleString('en-US')} shown, newest first`;

/** History's words, in one place. */
export const HISTORY_WORDS = {
  filter: 'Filter',
  clear: 'Clear',
  clearFilter: 'Clear the filter',
  noMatch: 'No changes match',
  older: 'Older',
  failed: 'The history didn’t load.',
  tryAgain: 'Try again',
  anyone: 'Anyone',
  machine: 'The machine',
  whoCapped: 'Not everyone who made a change here is listed.',
  everything: 'Everything',
  rangeFrom: 'From',
  rangeTo: 'To',
} as const;
