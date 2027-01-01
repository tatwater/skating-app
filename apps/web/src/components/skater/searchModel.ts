import type { SilhouetteData } from '@skating/core';
import {
  type LakeHitSaid,
  lakeHitSections,
  lakeHitWords,
  nameInFull,
  type Units,
  waterBodyDisplayName,
} from '@skating/core';

import type { SearchResultKind } from '@/lib/analytics';
import type { RecentPick } from '@/stores/searchStore';

/**
 * Global search's pure half (boards 3.17–3.20): turning the two server searches, the recent-report
 * cards and the recents into the grouped rows the plate draws. Everything here is a function of
 * its inputs, so the grouping, the caps and the sub-lines are tested without Convex.
 */

/** The most rows the plate shows — the analytics `rank` runs 1 to this. */
export const MAX_SEARCH_ROWS = 6;
/** Skaters keep this many rows when lakes would otherwise fill the plate. */
const SKATER_SHARE = 2;

/** A water-body search hit, as `waterBodies.searchByName` returns it. */
export interface WaterHit {
  kind: 'body' | 'subArea';
  _id: string;
  waterBodyId: string;
  name: string;
  parentName?: string;
  /** Its other names: a bay's spellings, a lake's names in the catalogs. */
  aliases?: string[];
  type: string;
  states: string[];
  /** The lake's towns and counties: there when the search was asked for them (`towns: true`). */
  towns?: string[];
  counties?: string[];
  inactive?: boolean;
  surfaceAreaSqM?: number;
}

/** A public-profile hit, as `profiles.searchProfiles` returns it. */
export interface SkaterHit {
  userId: string;
  username: string;
  displayName: string;
  profileImageUrl?: string;
  /** The lifetime count, on rows that have the counter. */
  reportCount?: number;
}

/** A shape at card scale, as a row draws it: the outline only, never anyone's track or put-in. */
export type RowOutline = Pick<SilhouetteData, 'rings' | 'bbox'>;

/** One hit's outline as `search.hitOutlines` is asked for it: a bay by its own sub-area id. */
export interface OutlineAsk {
  kind: 'water_body' | 'sub_area';
  id: string;
}

/**
 * The outlines the plate has been told, by row key: a shape, or `null` for a hit with none to draw.
 * A key that isn't there hasn't been answered.
 */
export type OutlinesKnown = ReadonlyMap<string, RowOutline | null>;

/** The slice of a recent-report card the sub-lines read. */
export interface RecentCard {
  waterBodyId: string;
  skateEndTime: number;
  subAreaName?: string;
  subAreaNames?: string[];
  silhouette?: SilhouetteData;
}

export interface SearchRow {
  /** Unique across the plate. */
  key: string;
  kind: SearchResultKind;
  name: string;
  /**
   * Where or who it is: "Enfield and Lebanon", "In Mascoma Lake", "@mochs". On a row too narrow for
   * the whole sub-line, this is the part that's cut short. '' for a lake with no town or county to
   * say, whose line is all `subKeep`.
   */
  sub: string;
  /**
   * What follows `sub` and is never cut: a lake's states and size (", NH · 1,143 acres"; "NY, VT ·
   * 271,000 acres" with no town before it).
   */
  subKeep?: string;
  /** What a lake is ("Reservoir"), said last by a plate with room: never the phone's. */
  subWide?: string;
  /** The recent-report line at the row's end ("3 reports today"), when there is one. */
  meta?: string;
  /** Where picking it goes. */
  href: string;
  /** What picking it records in the recents. */
  pick: RecentPick;
  /** A lake's or a bay's outline. Without one the row shows a pin. */
  silhouette?: RowOutline;
  /**
   * Its outline was asked for and hasn't answered: the slot shows it is loading, so a pin never
   * flashes where the shape is about to be.
   */
  outlineAsked?: true;
  /** A skater's photo. */
  imageUrl?: string;
}

export type SearchGroupId =
  | 'recent'
  | 'lakes'
  | 'inactive'
  | 'other_lakes'
  | 'other_inactive'
  | 'bays'
  | 'skaters';

export interface SearchGroup {
  id: SearchGroupId;
  label: string;
  items: SearchRow[];
}

// ── Labels ───────────────────────────────────────────────────────────────────────────────────

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** A sub-line with an extra fact on the end: "@mochs · 14 reports". */
function withFact(line: string, fact: string | undefined): string {
  return fact ? `${line} · ${fact}` : line;
}

/** The calendar day of `ms` in `timeZone`, as a sortable key. */
function dayKey(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString('en-CA', timeZone ? { timeZone } : {});
}

/**
 * The row-end line from the reports skated there in the last few days: "3 reports today", or the
 * latest day's count by weekday ("1 report Tue"). Nothing when nobody has reported — silence here
 * says only that, and never anything about the ice.
 */
export function recentReportsLabel(
  cards: readonly Pick<RecentCard, 'skateEndTime'>[],
  now: number,
  timeZone?: string,
): string | undefined {
  if (cards.length === 0) return undefined;
  const latest = Math.max(...cards.map((c) => c.skateEndTime));
  const day = dayKey(latest, timeZone);
  const count = cards.filter((c) => dayKey(c.skateEndTime, timeZone) === day).length;
  const when =
    day === dayKey(now, timeZone)
      ? 'today'
      : new Date(latest).toLocaleDateString('en-US', {
          weekday: 'short',
          ...(timeZone ? { timeZone } : {}),
        });
  return `${plural(count, 'report', 'reports')} ${when}`;
}

/** A bay's cards: the reports stamped with its name (a two-bay skate counts for both). */
function cardsInBay(cards: readonly RecentCard[], waterBodyId: string, bay: string): RecentCard[] {
  return cards.filter(
    (c) =>
      c.waterBodyId === waterBodyId &&
      (c.subAreaName === bay || (c.subAreaNames ?? []).includes(bay)),
  );
}

/** A water hit's row key, which is also what its outline is kept under. */
const waterKey = (hit: Pick<WaterHit, 'kind' | '_id'>) =>
  `${hit.kind === 'subArea' ? 'sub_area' : 'water_body'}:${hit._id}`;

/**
 * The outlines to ask for: every lake and bay the plate can show (D576), in a stable order so the
 * same hits in another order are the same question.
 */
export function outlineAsks(water: readonly Pick<WaterHit, 'kind' | '_id'>[]): OutlineAsk[] {
  return water
    .slice(0, MAX_SEARCH_ROWS)
    .map(
      (hit): OutlineAsk => ({
        kind: hit.kind === 'subArea' ? 'sub_area' : 'water_body',
        id: hit._id,
      }),
    )
    .sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
}

/**
 * `known` with an answer to `asks` added. The answers are kept from one question to the next, so a
 * lake still listed after another letter keeps its shape while the new hits' are fetched.
 */
export function withOutlines(
  known: OutlinesKnown,
  asks: readonly OutlineAsk[],
  answer: readonly (RowOutline | null)[],
): Map<string, RowOutline | null> {
  const next = new Map(known);
  asks.forEach((ask, i) => {
    next.set(`${ask.kind}:${ask.id}`, answer[i] ?? null);
  });
  return next;
}

/** What a row's leading slot draws when no report brought the lake's shape: what was fetched. */
function fetchedOutline(
  key: string,
  outlines: OutlinesKnown | undefined,
): Pick<SearchRow, 'silhouette' | 'outlineAsked'> {
  if (outlines === undefined) return {};
  const outline = outlines.get(key);
  if (outline === undefined) return { outlineAsked: true };
  return outline === null ? {} : { silhouette: outline };
}

function outlineFrom(cards: readonly RecentCard[]): SearchRow['silhouette'] {
  const s = cards.find((c) => c.silhouette)?.silhouette;
  return s ? { rings: s.rings, bbox: s.bbox } : undefined;
}

// ── Recents ──────────────────────────────────────────────────────────────────────────────────

/**
 * A bay's recent pick needs its lake to resolve (a bay is a name on a lake, D60), so its id is the
 * pair. Lakes store their own id; skaters their username.
 */
export function bayPickId(waterBodyId: string, subAreaId: string): string {
  return `${waterBodyId}/${subAreaId}`;
}

export function parseBayPickId(id: string): { waterBodyId: string; subAreaId: string } | null {
  const [waterBodyId, subAreaId, ...rest] = id.split('/');
  if (!waterBodyId || !subAreaId || rest.length > 0) return null;
  return { waterBodyId, subAreaId };
}

/** Where a pick goes. */
export function hrefForPick(pick: RecentPick): string | null {
  switch (pick.kind) {
    case 'water_body':
      return `/water/${encodeURIComponent(pick.id)}`;
    case 'sub_area': {
      const bay = parseBayPickId(pick.id);
      return bay
        ? `/water/${encodeURIComponent(bay.waterBodyId)}?sub=${encodeURIComponent(bay.subAreaId)}`
        : null;
    }
    case 'skater':
      return `/u/${encodeURIComponent(pick.id)}`;
  }
}

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────

/** A lake's sub-line in its parts: what's cut short, what never is, and what it is (`lakeHitWords`). */
function lakeSubLines(
  lake: Parameters<typeof lakeHitWords>[0],
  units: Units,
  said: LakeHitSaid = {},
): Pick<SearchRow, 'sub' | 'subKeep' | 'subWide'> {
  const { where, rest, kind } = lakeHitWords(lake, units, said);
  return {
    sub: where,
    ...(rest !== '' ? { subKeep: rest } : {}),
    ...(kind !== undefined ? { subWide: kind } : {}),
  };
}

export function rowFromWaterHit(
  hit: WaterHit,
  cards: readonly RecentCard[],
  now: number,
  timeZone?: string,
  units: Units = 'us',
  said: LakeHitSaid = {},
  /** The outlines fetched for the hits; left out, a row draws only what a report brought. */
  outlines?: OutlinesKnown,
): SearchRow {
  const name = waterBodyDisplayName(hit.name);
  const key = waterKey(hit);
  if (hit.kind === 'subArea') {
    const pick: RecentPick = { kind: 'sub_area', id: bayPickId(hit.waterBodyId, hit._id) };
    const meta = recentReportsLabel(cardsInBay(cards, hit.waterBodyId, hit.name), now, timeZone);
    return {
      key,
      kind: 'sub_area',
      name,
      sub: hit.parentName ? `In ${hit.parentName}` : 'A bay',
      ...(meta ? { meta } : {}),
      ...fetchedOutline(key, outlines),
      href: hrefForPick(pick) as string,
      pick,
    };
  }
  const mine = cards.filter((c) => c.waterBodyId === hit._id);
  const meta = recentReportsLabel(mine, now, timeZone);
  const silhouette = outlineFrom(mine);
  const pick: RecentPick = { kind: 'water_body', id: hit._id };
  return {
    key,
    kind: 'water_body',
    name,
    ...lakeSubLines(hit, units, said),
    ...(meta ? { meta } : {}),
    // A report's card has the lake's shape already; otherwise it is the one fetched for the row.
    ...(silhouette ? { silhouette } : fetchedOutline(key, outlines)),
    href: hrefForPick(pick) as string,
    pick,
  };
}

export function rowFromSkater(hit: SkaterHit): SearchRow {
  const pick: RecentPick = { kind: 'skater', id: hit.username };
  return {
    key: `skater:${hit.userId}`,
    kind: 'skater',
    name: hit.displayName,
    sub: withFact(
      `@${hit.username}`,
      hit.reportCount !== undefined ? plural(hit.reportCount, 'report', 'reports') : undefined,
    ),
    href: hrefForPick(pick) as string,
    pick,
    ...(hit.profileImageUrl ? { imageUrl: hit.profileImageUrl } : {}),
  };
}

/** How well a name matches: it's what was typed, a word of it starts so, or it's only close. */
const MATCH = { exact: 0, start: 1, close: 2 } as const;

const plain = (s: string) => s.toLowerCase().replace(/['’]/g, '').trim();

function bestMatch(query: string, hits: readonly (readonly string[])[]): number {
  let best: number = MATCH.close;
  // As typed, and with "St." in full: a lake of the name is one whichever way either is written.
  for (const as of [plain, nameInFull]) {
    const typed = as(query);
    for (const name of hits.flat().map(as)) {
      if (name === typed) return MATCH.exact;
      if (name.startsWith(typed) || name.includes(` ${typed}`)) best = MATCH.start;
    }
  }
  return best;
}

const waterNames = (hit: WaterHit) => [
  hit.name,
  waterBodyDisplayName(hit.name),
  ...(hit.aliases ?? []),
];

/**
 * The plate's groups for a query: lakes, then bays, then skaters, at most {@link MAX_SEARCH_ROWS}
 * rows. Water fills first, but skaters keep {@link SKATER_SHARE} rows when there are any, so a
 * person's name never disappears under a page of fuzzy pond matches. Empty groups are dropped.
 *
 * The dormant lakes are a group of their own, right under the active ones (D575): its label says
 * what each row's badge said, so the rows leave it out. The two go as one where the groups are put in
 * order, by the best match in either. Where a dormant lake is the one whose whole name was typed, the
 * lakes that aren't called that are groups of their own under it (`lakeHitSections`).
 */
export function buildResultGroups(
  query: string,
  water: readonly WaterHit[],
  skaters: readonly SkaterHit[],
  cards: readonly RecentCard[],
  now: number,
  timeZone?: string,
  units: Units = 'us',
  outlines?: OutlinesKnown,
): SearchGroup[] {
  const skaterRoom = Math.min(skaters.length, SKATER_SHARE);
  const waterShown = water.slice(0, MAX_SEARCH_ROWS - skaterRoom);
  const skatersShown = skaters.slice(0, MAX_SEARCH_ROWS - waterShown.length);
  const rowsOf = (hits: readonly WaterHit[]) =>
    hits.map((h) =>
      rowFromWaterHit(h, cards, now, timeZone, units, { underLabel: true }, outlines),
    );
  const lakes = waterShown.filter((h) => h.kind === 'body');
  const lakeGroups = lakeHitSections(lakes, query).map(
    ({ label, inactive, other, hits }): SearchGroup => ({
      id: other ? (inactive ? 'other_inactive' : 'other_lakes') : inactive ? 'inactive' : 'lakes',
      label: label ?? 'Lakes',
      items: rowsOf(hits),
    }),
  );
  const groups: SearchGroup[] = [
    ...lakeGroups,
    { id: 'bays', label: 'Bays', items: rowsOf(waterShown.filter((h) => h.kind === 'subArea')) },
    { id: 'skaters', label: 'Skaters', items: skatersShown.map(rowFromSkater) },
  ];
  // The group with the best match leads, and where two are as good they keep the order above.
  const ofLakes = bestMatch(query, lakes.map(waterNames));
  const best: Record<string, number> = {
    lakes: ofLakes,
    inactive: ofLakes,
    other_lakes: ofLakes,
    other_inactive: ofLakes,
    bays: bestMatch(query, waterShown.filter((h) => h.kind === 'subArea').map(waterNames)),
    // A person never goes over a lake that matches: this is a search for water first.
    skaters: Math.max(
      MATCH.start,
      bestMatch(
        query,
        skatersShown.map((s) => [s.displayName, s.username]),
      ),
    ),
  };
  return groups
    .filter((g) => g.items.length > 0)
    .sort((a, b) => (best[a.id] as number) - (best[b.id] as number));
}

/** A recent pick once its query has answered: enough to draw its row. */
export type ResolvedPick =
  | {
      kind: 'water_body';
      name: string;
      type: string;
      states: string[];
      /** Where it is and how big, so its row reads as its search hit did. */
      towns?: string[];
      counties?: string[];
      surfaceAreaSqM?: number;
      inactive?: boolean;
      /** The lake's outline at card scale, for a row no recent report brought one to. */
      outline?: RowOutline;
    }
  | {
      kind: 'sub_area';
      name: string;
      parentName: string;
      /** The bay's outline at card scale: a recent bay draws its shape as its search hit did. */
      outline?: RowOutline;
    }
  | { kind: 'skater'; displayName: string; username: string; imageUrl?: string };

/** The key a pick resolves under. */
export function pickKey(pick: RecentPick): string {
  return `${pick.kind}:${pick.id}`;
}

/**
 * The Recent group (3.19), in the order picked. A pick still loading, gone (a removed lake, a
 * deleted or blocking account) or stored in a shape that no longer parses is left out rather than
 * drawn half-known.
 */
export function buildRecentGroup(
  picks: readonly RecentPick[],
  resolved: ReadonlyMap<string, ResolvedPick>,
  cards: readonly RecentCard[],
  now: number,
  timeZone?: string,
  units: Units = 'us',
): SearchGroup[] {
  const items: SearchRow[] = [];
  for (const pick of picks.slice(0, MAX_SEARCH_ROWS)) {
    const r = resolved.get(pickKey(pick));
    const href = hrefForPick(pick);
    if (!r || r.kind !== pick.kind || href === null) continue;
    if (r.kind === 'water_body') {
      const mine = cards.filter((c) => c.waterBodyId === pick.id);
      const meta = recentReportsLabel(mine, now, timeZone);
      const silhouette = outlineFrom(mine) ?? r.outline;
      items.push({
        key: pickKey(pick),
        kind: 'water_body',
        name: waterBodyDisplayName(r.name),
        ...lakeSubLines(r, units),
        ...(meta ? { meta } : {}),
        ...(silhouette ? { silhouette } : {}),
        href,
        pick,
      });
    } else if (r.kind === 'sub_area') {
      const bay = parseBayPickId(pick.id) as { waterBodyId: string };
      const meta = recentReportsLabel(cardsInBay(cards, bay.waterBodyId, r.name), now, timeZone);
      items.push({
        key: pickKey(pick),
        kind: 'sub_area',
        name: r.name,
        sub: `In ${r.parentName}`,
        ...(meta ? { meta } : {}),
        ...(r.outline ? { silhouette: r.outline } : {}),
        href,
        pick,
      });
    } else {
      items.push({
        key: pickKey(pick),
        kind: 'skater',
        name: r.displayName,
        sub: `@${r.username}`,
        href,
        pick,
        ...(r.imageUrl ? { imageUrl: r.imageUrl } : {}),
      });
    }
  }
  return items.length > 0 ? [{ id: 'recent', label: 'Recent', items }] : [];
}

/** The lakes a list of recent picks touches (a bay's lake included), for their report lines. */
export function recentBodyIds(picks: readonly RecentPick[]): string[] {
  const ids = picks.flatMap((p) => {
    if (p.kind === 'water_body') return [p.id];
    if (p.kind === 'sub_area') {
      const bay = parseBayPickId(p.id);
      return bay ? [bay.waterBodyId] : [];
    }
    return [];
  });
  return [...new Set(ids)].slice(0, MAX_SEARCH_ROWS).sort();
}

/** The water bodies whose recent reports the plate wants — a bounded, stable list. */
export function cardBodyIds(water: readonly Pick<WaterHit, 'waterBodyId'>[]): string[] {
  return [...new Set(water.map((h) => h.waterBodyId))].slice(0, MAX_SEARCH_ROWS).sort();
}

/** The flat 1-based rank of a row in the plate: what `search_result_opened` reports. */
export function rankOf(groups: readonly SearchGroup[], key: string): number {
  const flat = groups.flatMap((g) => g.items);
  return flat.findIndex((r) => r.key === key) + 1;
}

/**
 * The name split around the first case-insensitive match of the query, for the underlined
 * highlight. `null` when the query isn't in the name (a fuzzy or alias hit): then nothing is lit.
 */
export function splitMatch(
  name: string,
  query: string,
): { before: string; match: string; after: string } | null {
  const q = query.trim();
  if (q.length === 0) return null;
  const at = name.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return null;
  return {
    before: name.slice(0, at),
    match: name.slice(at, at + q.length),
    after: name.slice(at + q.length),
  };
}
