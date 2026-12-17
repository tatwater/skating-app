import type { api } from '@skating/convex/api';
import {
  HAZARD_TYPE_LABELS,
  type HazardType,
  type Season,
  seasonEndMs,
  waterBodyDisplayName,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { firstName } from '../../body/frame/bodyModel';
import type { Count } from '../../overview/overviewModel';
import { countText } from '../../overview/overviewModel';
import { clock, dayMonth, utcDayMonth, weekdayDayMonth } from '../../shell/timeWords';
import { MERGES_WORDS as W } from './mergesWords';

/**
 * **What Hazard merges draws, from the server's rows** (Co2) — pure, so every word and state is
 * tested without Convex or a page: a row's cells, each pin's facts, the merge's, what an unmerge
 * would do (this winter, a past one), and whether Unmerge is offered. Times in the viewer's zone.
 */

/** A page of the list. */
export type MergePage = FunctionReturnType<typeof api.hazardMerges.listPage>;
/** The town `hazardMerges.item` resolves for the open merge. */
export type MergeTown = NonNullable<
  NonNullable<FunctionReturnType<typeof api.hazardMerges.item>>['town']
>;
/**
 * One merge, as each row of `listPage` and `hazardMerges.item` answer it — the item adds the town
 * the hazard is in (`null` when none), which a list row never carries.
 */
export type MergeView = MergePage['rows'][number] & { town?: MergeTown | null };
export type MergePinView = NonNullable<MergeView['kept']>;
export type MergePersonView = NonNullable<MergePinView['by']>;
/** The map's read. */
export type MergeShapes = NonNullable<FunctionReturnType<typeof api.hazardMerges.shapes>>;

/** A hazard type in the board's words. */
export const typeWord = (type: string): string =>
  HAZARD_TYPE_LABELS[type as HazardType] ?? type.replace(/_/g, ' ');

/** A person's name as a row says it (their first name), or *Not on record*. */
export const shortName = (p: MergePersonView | null): string =>
  p === null ? W.nobody : p.deleted ? p.name : firstName(p.name);

/** The overlap as a whole percentage, or `null` when it wasn't recorded. */
export const overlapPct = (overlap: number | null): number | null =>
  overlap === null ? null : Math.round(overlap * 100);

/** The lake's name, as a row heads it. */
export const lakeName = (view: MergeView): string =>
  view.lake === null || view.lake.name === ''
    ? W.lakeNotRecorded
    : view.lake.name === null
      ? W.lakeUnlisted
      : waterBodyDisplayName(view.lake.name);

/**
 * The town the hazard's center is in, as the where line says it (*Enfield, NH*): the kept pin's own
 * drawing, or the folded pin's once the kept one is erased (the server's choice) — never the lake's
 * town. `null` when the item names none, or this is a list row.
 */
export const townOf = (view: MergeView): string | null => {
  const town = view.town ?? null;
  if (town === null || town.name.trim() === '') return null;
  return town.state.trim() === '' ? town.name : `${town.name}, ${town.state}`;
};

/** The sub-area either pin was drawn in, when one was. */
export const subAreaOf = (view: MergeView): string | null =>
  view.kept?.subArea ?? view.folded?.subArea ?? null;

/** The hazard words of a row: the kept pin's type, and the folded one's when they differ. */
export function typesLine(view: MergeView): string {
  const kept = view.kept === null ? null : typeWord(view.kept.type);
  const folded = view.folded === null ? null : typeWord(view.folded.type);
  if (kept === null) return folded ?? '';
  return folded === null || folded === kept ? kept : `${kept} + ${folded}`;
}

/** The row's state cell: its word, and the line under it. */
export function stateCell(view: MergeView): {
  word: string;
  line: string;
  by: MergePersonView | null;
} {
  switch (view.state.kind) {
    case 'unmerged':
      return {
        word: W.unmerged,
        line: view.state.by === null ? W.unmergedByUnknown : shortName(view.state.by),
        by: view.state.by,
      };
    case 'erased':
      return { word: W.merged, line: W.pinErased, by: null };
    case 'merged':
      return { word: W.merged, line: W.confirms(view.kept?.confirms ?? 0), by: null };
  }
}

/** When it merged: the day, and the clock under it. */
export const whenCell = (at: number, timeZone?: string): { day: string; time: string } => ({
  day: weekdayDayMonth(at, timeZone),
  time: clock(at, timeZone),
});

/** A moment as the inspector says it: *Tue 13 Oct · 08:52*. */
export const dayAndClock = (at: number, timeZone?: string): string =>
  `${weekdayDayMonth(at, timeZone)} · ${clock(at, timeZone)}`;

/** The count line under the title: the season's count, then why pins are here. */
export function countLine(count: Count | null): string {
  if (count === null) return W.whyAlone;
  if (count.count === 0 && !count.capped) return `${W.noneYet} · ${W.why}`;
  return `${W.merges(countText(count), count.count === 1 && !count.capped)} · ${W.why}`;
}

/**
 * The day a season's pins left the map: its end, *1 Jul* — a named day (the console's July rule),
 * never shifted into the viewer's zone, where it would read as the evening before.
 */
export const seasonEndDay = (season: Season): string => utcDayMonth(seasonEndMs(season));

/** Whether the merge's season is past (its pins left the map on 1 July). */
export const isPast = (view: MergeView, current: Season): boolean => view.season < current;

/** Whether the pair stands apart now. */
export const isApart = (view: MergeView): boolean => view.state.kind === 'unmerged';

/**
 * Whether Unmerge is offered: still merged, the folded pin on record (a kept pin erased since
 * leaves it inside a pin nobody sees — unmerging brings it back), and the viewer may unmerge.
 */
export const canUnmerge = (view: MergeView, may: boolean): boolean =>
  may && view.state.kind === 'merged' && view.folded !== null && view.keptId !== null;

/**
 * Whether a pin is drawn on the map standing on its own: on record, active, shown to skaters and not
 * withdrawn. While merged, the kept pin draws the pair's union if it is; the folded pin draws nothing
 * of its own.
 */
export const drawnAlone = (pin: MergePinView | null): boolean =>
  pin !== null && pin.status === 'active' && !pin.hidden && !pin.withdrawn;

/** Why a pin isn't drawn on its own, in words: hidden, withdrawn, off the map since, erased. */
function offWhy(pin: MergePinView | null, timeZone?: string): string {
  if (pin === null) return W.whyErased;
  if (pin.withdrawn) return W.whyWithdrawn;
  if (pin.hidden) return W.whyHidden;
  return pin.leftLakeAt === null
    ? W.whyArchived
    : W.whyOffSince(dayMonth(pin.leftLakeAt, timeZone));
}

/** A pin's owner as the unmerge's words name them. */
const ownerOf = (view: MergeView, which: 'kept' | 'folded'): string => {
  const by = view[which]?.by ?? null;
  return by === null ? (which === 'kept' ? W.theFirst : W.theSecond) : shortName(by);
};

/** Where a pin is drawn now, in words. */
export function pinNow(
  view: MergeView,
  which: 'kept' | 'folded',
  current: Season,
  timeZone?: string,
): string {
  const pin = view[which];
  if (pin === null) return W.nothingLeft;
  if (pin.withdrawn) return W.nowWithdrawn;
  if (pin.hidden) return W.nowHidden;
  // A folded pin still merged is inside the kept one, whatever the winter: the kept pin's line
  // says where the pair is.
  const own = which === 'kept' || isApart(view);
  if (own && isPast(view, current)) return W.nowOffSince(seasonEndDay(view.season));
  if (own && pin.status === 'archived' && pin.leftLakeAt !== null) {
    return W.nowOffSince(dayMonth(pin.leftLakeAt, timeZone));
  }
  if (which === 'kept') return isApart(view) ? W.nowOwn : W.nowMerged;
  if (isApart(view)) return W.nowBack;
  // Inside a pin nobody sees: the kept one erased, or not drawn itself.
  if (view.kept === null) return W.nowInsideErased;
  if (!drawnAlone(view.kept)) return W.nowInsideUndrawn(ownerOf(view, 'kept'));
  return W.nowInside(ownerOf(view, 'kept'));
}

/** A pin's facts, as its column lists them. */
export function pinFacts(
  view: MergeView,
  which: 'kept' | 'folded',
  current: Season,
  timeZone?: string,
): { label: string; value: string }[] {
  const pin = view[which];
  const when = which === 'kept' ? W.firstSeen : W.seen;
  if (pin === null) {
    // An erased pin: the folded one was seen when it was folded in; the kept one's date went with it.
    return which === 'folded'
      ? [
          { label: when, value: dayAndClock(view.mergedAt, timeZone) },
          { label: W.now, value: W.nothingLeft },
        ]
      : [{ label: W.now, value: W.erased }];
  }
  const confirms =
    which === 'kept'
      ? isApart(view) || isPast(view, current)
        ? String(pin.confirms)
        : W.keptConfirms(pin.confirms)
      : W.foldedConfirms(pin.confirms);
  return [
    { label: when, value: dayAndClock(pin.reportedAt, timeZone) },
    { label: W.confirmsKey, value: confirms },
    { label: W.now, value: pinNow(view, which, current, timeZone) },
  ];
}

/**
 * *as Pat drew it* — the author of the pin whose drawing set off the merge, as the row recorded it
 * (either pin: the earlier sighting survives). Unrecorded (a row from before), unknown or deleted:
 * *as it was drawn*, never a guess.
 */
export function drawnBy(view: MergeView): string {
  const by = view.triggeredBy === null ? null : (view[view.triggeredBy]?.by ?? null);
  return by === null || by.deleted ? W.asItWasDrawn : W.asDrawnBy(shortName(by));
}

/**
 * What an unmerge does to the map this winter, from each pin's real state — never assumed: a pin
 * hidden, withdrawn, archived or erased isn't drawn on its own, so its outline comes off (the kept
 * one drew it as part of the union) or doesn't come back (the kept one wasn't drawn).
 */
function outcomeOf(view: MergeView): 'both' | 'kept' | 'folded' | 'neither' {
  const kept = drawnAlone(view.kept);
  const folded = drawnAlone(view.folded);
  return kept && folded ? 'both' : kept ? 'kept' : folded ? 'folded' : 'neither';
}

/**
 * *If it's unmerged*: what pressing it does, from each pin's state. This winter: which pins are
 * drawn after, what comes off the map (the folded pin's outline, when its pin isn't drawn on its
 * own — the area only it reached stops being marked) or goes on it, where the confirms are, never
 * folded again. A past winter: neither comes back (its pins left the map on 1 July), recurrence
 * counts the folded pin on its own, the confirms stay.
 */
export function ifUnmerged(
  view: MergeView,
  current: Season,
  timeZone?: string,
): { label: string; value: string }[] {
  const kept = ownerOf(view, 'kept');
  const folded = ownerOf(view, 'folded');
  const confirms = {
    label: W.confirmsKey,
    value: view.kept === null ? W.ifConfirmsGone : W.ifConfirms(kept),
  };
  if (isPast(view, current)) {
    return [
      { label: W.mapKey, value: W.ifMapPast(seasonEndDay(view.season)) },
      { label: W.recurrenceKey, value: W.ifRecurrence(folded) },
      confirms,
    ];
  }
  const outcome = outcomeOf(view);
  const map =
    outcome === 'both'
      ? W.ifMap
      : outcome === 'neither'
        ? W.ifMapNone
        : W.ifMapOne(outcome === 'kept' ? kept : folded);
  const warning =
    outcome === 'both'
      ? W.ifWarning(folded)
      : outcome === 'kept'
        ? W.ifWarningOff(folded, offWhy(view.folded, timeZone))
        : outcome === 'folded'
          ? W.ifWarningOn(folded)
          : W.ifWarningNone;
  return [
    { label: W.mapKey, value: map },
    { label: W.warningKey, value: warning },
    confirms,
    { label: W.againKey, value: W.ifAgain },
  ];
}

/** What the bar says the press does, in the same terms. */
export function unmergeWhat(view: MergeView, current: Season): string {
  if (isPast(view, current)) return W.whatPast;
  const outcome = outcomeOf(view);
  return outcome === 'both'
    ? W.whatBoth
    : outcome === 'neither'
      ? W.whatNeither
      : outcome === 'kept'
        ? W.whatKeptOnly(ownerOf(view, 'kept'), ownerOf(view, 'folded'))
        : W.whatFoldedOnly(ownerOf(view, 'folded'));
}

/** The receipt after an Unmerge: *Unmerged · Thin ice on Mascoma Lake*, and what it did. */
export function receiptOf(
  view: MergeView,
  current: Season,
): { title: string; description: string } {
  const outcome = outcomeOf(view);
  return {
    title: W.receipt(
      view.kept === null ? typesLine(view) : typeWord(view.kept.type),
      lakeName(view),
    ),
    description: isPast(view, current)
      ? W.receiptWhatPast
      : outcome === 'both'
        ? W.receiptWhat
        : outcome === 'kept'
          ? W.receiptKeptOnly(ownerOf(view, 'kept'), ownerOf(view, 'folded'))
          : outcome === 'folded'
            ? W.receiptFoldedOnly(ownerOf(view, 'folded'))
            : W.receiptWhatPast,
  };
}

/** The seasons the picker offers: this one and the four before it, newest first. */
export const SEASONS_BACK = 4;
export const seasonChoices = (current: Season): Season[] =>
  Array.from({ length: SEASONS_BACK + 1 }, (_, i) => current - i);
