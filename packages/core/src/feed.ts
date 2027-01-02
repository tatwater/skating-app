/**
 * Pure logic for the cross-water-body **newsfeed** (Phase 05, D28) — the point-derived location label
 * and the feed-card view-model, framework-free so web + mobile render identically (D7/D40).
 *
 * The feed is global (all lakes, all regions) for now; Phase 04 later layers an additive drive-time /
 * favorites narrow onto the same query without touching this shaping. The card composes the existing
 * `reportView.ts` helpers (humanized ice/surface vocab, quality label, skate-window duration) so a
 * single source drives both surfaces.
 */

import { ACCIDENT_MARK } from './accident';
import type { SilhouetteData } from './bodySilhouette';
import { elsewhereLabel, type FilterFit, thicknessSpreadLine } from './filterGroups';
import { shownQuality } from './howItWas';
import type { ChipInput } from './reportFields';
import { cardHazardLabels, thinIceLabel } from './reportHazards';
import {
  humanizeEnum,
  OBSERVED_FROM_LABELS,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
  timeOnIce,
} from './reportView';
import type { TrustClass } from './reputationConfig';
import { describeSightings } from './sightingHazards';
import { type ThicknessFound, thicknessLabels } from './thicknessFound';
import { shownAudience, type ThinIce } from './thinIce';
import type {
  HazardType,
  IceType,
  ObservedFrom,
  Sighting,
  SkateQuality,
  Suitability,
  SurfaceTag,
  ThicknessMethod,
} from './types';
import type { Units } from './units';
import { calendarDaysBetween, calendarMonthsBetween } from './zonedTime';

/**
 * A feed/report author's public attribution + cosmetic trust (D50). `trustClass` drives the `TrustAvatar`
 * ring color (never a raw number); `profileImageUrl` is the Clerk avatar (initials fallback when absent).
 * Both are optional so a legacy card / offline-cached row without them still renders (no ring, no image).
 */
export interface FeedAuthor {
  displayName: string;
  username: string;
  profileImageUrl?: string;
  trustClass?: TrustClass | null;
  /**
   * A deletion tombstone (D33/D62). Present so a client renders the name **without a link**: the
   * `username` on a tombstone is a synthetic sentinel, and routing to `/u/<sentinel>` would be a dead
   * end dressed up as a profile. Absent on every live author, so a card that ignores it still works.
   */
  deleted?: true;
}

/** The point-derived admin place (from `reports.place`), stamped at create via `adminAreas` (Phase 05). */
export interface PlaceLabelParts {
  town?: string;
  county?: string;
  state?: string;
}

/**
 * The card's location string, town-first (`"Stowe, VT"`), county as the fallback
 * (`"Chittenden County, VT"`), then bare state (`"VT"`). Returns `null` when nothing resolved
 * (ocean / no-match), so the card omits the location segment entirely. The county name already
 * carries its `County` suffix (data model), so this only joins the place name to the state.
 */
export function formatPlaceLabel(place: PlaceLabelParts | undefined): string | null {
  if (!place) return null;
  const name = place.town?.trim() || place.county?.trim() || '';
  const state = place.state?.trim() || '';
  if (name && state) return `${name}, ${state}`;
  if (name) return name;
  if (state) return state;
  return null;
}

/** The pieces of a report's / hazard's location line, coarsest last. */
export interface LocationLineParts {
  /** The named sub-area stamped at create (A02 / D60) — "Malletts Bay". Absent on most bodies. */
  subAreaName?: string;
  /**
   * Every bay the report is a member of, primary first (A09 / D175) — present only on a skate that
   * crossed more than one. When present it replaces `subAreaName` in the line: *"Malletts Bay &
   * Shelburne Bay · Lake Champlain"*, because a skater who was in both was in both.
   */
  subAreaNames?: readonly string[];
  /** The parent water body — always present on a report or hazard. */
  bodyName: string;
  /** The point-derived admin place (`reports.place`), stamped at create via `adminAreas` (Phase 05). */
  place?: PlaceLabelParts;
}

/** Separator between location segments. Middot, not a comma — the town segment already has one. */
const LOCATION_SEPARATOR = ' · ';

/**
 * The location segments, finest name first: `["Malletts Bay", "Lake Champlain", "Colchester, VT"]`.
 *
 * **This is the one place the line is composed, and it has to be** (A02). Before this, the sub-area
 * would have been the third thing a card assembled by hand: `formatPlaceLabel` returned only the
 * `"Colchester, VT"` segment, and `bodyName` was a separate field each surface rendered beside it in
 * its own JSX. Adding a name to the front of that would have meant editing the feed card, report
 * detail, hazard lines and both mobile equivalents in parallel and hoping they stayed in agreement —
 * and "the label disagrees with itself depending on which screen you're on" is the kind of bug nobody
 * files and everybody notices.
 *
 * Absent segments are dropped rather than left as an empty gap, so a body with no sub-area and an
 * unresolved place reads as just its own name.
 */
function locationSegments(parts: LocationLineParts): string[] {
  return [
    formatSubAreaNames(parts),
    parts.bodyName.trim() || null,
    formatPlaceLabel(parts.place),
  ].filter((segment): segment is string => !!segment);
}

/** Joins the member bays of a two-bay skate; a comma list would read as a place-name with a county. */
const SUB_AREA_LIST_SEPARATOR = ' & ';

/** The bay segment: the list form when there is one, else the single stamped name, else nothing. */
function formatSubAreaNames(parts: LocationLineParts): string | null {
  const names = (parts.subAreaNames ?? [])
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (names.length > 0) return names.join(SUB_AREA_LIST_SEPARATOR);
  return parts.subAreaName?.trim() || null;
}

/** The whole line on one row — report detail's subtitle, the hazard reporter line, a search result. */
export function formatLocationLine(parts: LocationLineParts): string {
  return locationSegments(parts).join(LOCATION_SEPARATOR);
}

/**
 * The same segments split for a two-row card: the finest name as the heading, everything coarser
 * beneath it. Feed cards have always rendered a bold body name over a muted place line, and a bay is
 * the name a skater actually uses — so on Malletts Bay the heading becomes "Malletts Bay" and the
 * lake drops into the sub-line beside the town.
 *
 * It shares `locationSegments` with {@link formatLocationLine} rather than re-deriving, which is the
 * point: the two surfaces can differ in *layout* without being able to differ in what the label says
 * or what order it says it in.
 */
export function splitLocationLine(parts: LocationLineParts): {
  primary: string;
  secondary: string | null;
} {
  const [primary = '', ...rest] = locationSegments(parts);
  return { primary, secondary: rest.length > 0 ? rest.join(LOCATION_SEPARATOR) : null };
}

/** Thresholds for the relative-time label (ms). */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A compact "when" label relative to `now`, keyed off the skate-*end* time: `just now` · `5m ago` ·
 * `3h ago` · `2d ago`, then an absolute-ish `5w ago`. `now` is injected so the format is
 * deterministic in tests and the UI re-renders it live. A future instant (clock skew) reads `just
 * now` rather than a negative age.
 */
export function formatRelativeTime(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  const days = Math.floor(diff / DAY);
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

/**
 * The raw feed item the server (`reports.listFeed`) returns per report, already enriched with the
 * survivor water-body name, point-derived place, author, blocked flag, and photo thumbnail URLs.
 * `buildFeedCardView` turns this into render-ready strings. `blocked` de-emphasizes the author but
 * never hides the report (D3, safety-first) — a block is not a moderation action.
 */
export interface FeedCardData {
  reportId: string;
  waterBodyId: string;
  bodyName: string;
  /** The report's named sub-area (A02 / D60), stamped at create. Absent on all but a few giants. */
  subAreaName?: string;
  /** Every member bay of a two-bay skate, primary first (A09) — see `LocationLineParts`. */
  subAreaNames?: string[];
  place?: PlaceLabelParts;
  skateEndTime: number;
  skateStartTime?: number;
  iceTypes: IceType[];
  surfaceTags: SurfaceTag[];
  skateQuality?: SkateQuality;
  /** Who the ice is for, in the author's words (A10 / D190) — `dont_go` leads the card when set. */
  suitability?: Suitability;
  /** How the author saw it (A10 / D191). Absent means unstated. */
  observedFrom?: ObservedFrom;
  /**
   * What the author saw rather than skated (D189, D210) — located, any vantage; the server sends
   * the stored list (a pre-D210 row's single `sighting` is read through `sightingsOf`).
   */
  sightings?: ChipInput<Sighting>[];
  /** The ones whose hazard has been moved since (`describeSightings`). */
  movedSightings?: string[];
  /** The names of the bays its sightings are in, by id, as far as the server has them in hand. */
  bayNames?: Readonly<Record<string, string>>;
  /** @deprecated pre-D210 rows mid-backfill. */
  sighting?: Sighting;
  photoThumbUrls: string[];
  author: FeedAuthor;
  blocked: boolean;
  /**
   * Viewer has favorited this body or bay (Phase 04 / A09) — the card's badge, and what lets its Post
   * lead its recency section: `latestFeedSections` lifts a Post only while a member it shows has
   * this (D292).
   */
  isFavorite?: boolean;
  /**
   * The body's easiest known approach (A06d / D87), denormalized onto the row by the access join.
   *
   * **On the feed card because the drive-time filter is the thing it corrects.** A skater filtering
   * to "within 60 minutes" is filtering on *drive* time, and a hike-in lake inside that band is not
   * the trip they think they are being offered. The two are shown separately and never summed — a
   * 55-minute drive plus a 25-minute walk is not an 80-minute drive (D72 amendment).
   */
  accessKind?: string;
  /** The lake as a still image — outline, put-in, skate, the chips' where (A10 §12.3). */
  silhouette?: SilhouetteData;
  /** The author changed this after posting (A10-3): the card says *edited*; the history is a moderator's. */
  edited?: true;
  /** Somebody rated the lake very differently that week, and the weather doesn't explain it (D56, D660). */
  conflicting?: true;
  /** The readings at a glance (B03 §11) — `thicknessSummaryOf`. Absent when nothing was measured. */
  thickness?: ThicknessSummary;
  /** The same, a way of checking at a time, as the card says it (`thicknessForCard`). Absent on an older card,
   *  and where the thin-ice warning says all there is. */
  thicknessFound?: ThicknessFound[];
  /** The thin-ice warning (D502) — `thinIceOf`. Absent when there is none, which says nothing about the ice. */
  thinIce?: ThinIce;
  /** Its author marked thin ice on the map there that day (D655): the warning, with no figure to give. */
  thinIceMarked?: true;
  /** What else they marked there that day, one entry a hazard (D657). Absent for none, which says nothing. */
  hazardTypes?: HazardType[];
  /** There may be more than those: the server stops reading at what one query can hold. */
  hazardsUnread?: true;
  /** Someone went through the ice (D503). Absent when the report doesn't say so, which says nothing. */
  wentThrough?: true;
  /** Where it goes under the filters it was asked with (D675). Absent when they ask for no detail. */
  filterFit?: FilterFit;
  /**
   * The start of the author's notes (B03 §11) — `notesExcerpt`. Author content, so it rides only
   * where the whole report already rides: a card is only ever built for a visible report.
   */
  notesExcerpt?: string;
  /**
   * Its post's title, on a lake's own list only (D607): a post's card says it once over its reports.
   * The story never rides: it belongs to the post, and the note above is what's said of the lake.
   */
  postTitle?: string;
  /**
   * "Helpful" thumbs and the comments the viewer can see (blocked authors' and moderated comments
   * aren't counted, matching the thread). Each is read up to `CARD_COUNT_CAP`; the `…Capped` flag
   * says there were more. Set on every server-built card; absent on a card cached before B03.
   */
  helpfulCount?: number;
  helpfulCountCapped?: true;
  commentCount?: number;
  commentCountCapped?: true;
  /** The put-in's name (`resolvePutInName`) — only when the viewer may see the put-in at all. */
  putInName?: string;
}

/**
 * The most rows a card counts per tally (B03 §11). A page of feed cards is two capped reads each,
 * so the cap is what keeps a page of popular reports inside a query's read budget; past it the card
 * says "20+" rather than a number it didn't read.
 */
export const CARD_COUNT_CAP = 20;

/** How long a card's notes excerpt runs, in characters, before it is cut at a word. */
export const NOTES_EXCERPT_MAX = 140;

/**
 * The opening of a report's notes for a card: whitespace collapsed (a card is one or two lines), and
 * cut at the last word boundary inside `max` with an ellipsis. `undefined` for absent or blank
 * notes, so the card draws nothing rather than an empty quote.
 */
export function notesExcerpt(
  notes: string | undefined,
  max: number = NOTES_EXCERPT_MAX,
): string | undefined {
  const flat = (notes ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return undefined;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  // A single unbroken run longer than `max` is cut mid-word rather than not at all.
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:!?-]+$/, '')}…`;
}

/**
 * A report's thickness readings at a glance (B03 §11) — the thinnest and thickest figures given,
 * how many readings there were, and how they were taken. **The thinnest leads** wherever this is
 * drawn: a skater deciding from a card needs the weakest spot anyone found, not the average (D3 —
 * and a reading is the author's, never a verdict of ours).
 *
 * `minCm`/`maxCm` span every reading with a figure: a single value, either end of a range, a lower
 * bound's floor. `openEnded` marks that some reading was a lower bound ("4″+"), so the top of the
 * span is not a ceiling. A poke-only report has readings but no figures, and carries just the
 * count and methods. `undefined` when there are no readings.
 */
export interface ThicknessSummary {
  readingCount: number;
  minCm?: number;
  maxCm?: number;
  openEnded?: true;
  methods: ThicknessMethod[];
}

export function thicknessSummaryOf(
  iceThickness:
    | {
        readings: readonly {
          valueCm?: number;
          minCm?: number;
          maxCm?: number;
          method: ThicknessMethod;
        }[];
      }
    | undefined,
): ThicknessSummary | undefined {
  const readings = iceThickness?.readings ?? [];
  if (readings.length === 0) return undefined;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let openEnded = false;
  const methods: ThicknessMethod[] = [];
  for (const r of readings) {
    if (!methods.includes(r.method)) methods.push(r.method);
    const low = r.valueCm ?? r.minCm;
    if (low === undefined) continue;
    const high = r.valueCm ?? r.maxCm ?? low;
    if (r.valueCm === undefined && r.maxCm === undefined) openEnded = true;
    min = Math.min(min, low);
    max = Math.max(max, high);
  }
  return {
    readingCount: readings.length,
    ...(Number.isFinite(min) ? { minCm: min, maxCm: max } : {}),
    ...(openEnded ? { openEnded: true as const } : {}),
    methods,
  };
}

/**
 * The feed item the server (`posts.listFeed`) returns per Post (A10 / D186): the author's title and
 * prose over the member Reports the viewer's filters matched, in the author's order. A legacy Post
 * has one Report and no words, and renders exactly as the report card always did. `omittedCount`
 * is the members the *filters* hid (never moderation — those are not counted), so the header can say
 * so rather than let a two-lake day read as one.
 */
export interface PostCardData {
  postId: string;
  title?: string;
  body?: string;
  /** The words were edited after posting (A10-3). */
  edited?: true;
  /** The D28 sort key — the freshest visible member's end time. */
  latestSkateEndTime: number;
  author: FeedAuthor;
  blocked: boolean;
  /**
   * Any matched member is on a favorited body or bay (Phase 04 / A09). What lifts a Post is the
   * up-front read naming it and a shown member's own flag (`latestFeedSections`, D292), not this.
   */
  isFavorite: boolean;
  /** Empty only with `notLoaded`: a Post with no matching Report is not in the page. */
  reports: FeedCardData[];
  omittedCount: number;
  /** Its lakes that are under another of the list's headings (`postInGroup`). Never the server's. */
  elsewhereCount?: number;
  /** Only on the item a page ends with when it was asked for one, which is no post (`leftOutItem`). */
  leftOut?: LeftOutReport[];
  /**
   * The Post came without its Reports, because reading them failed even on their own (D705). One of its
   * Reports, to open it by, that Report's lake, and whether it holds others. Only a client that asks for
   * such a page is sent one.
   */
  notLoaded?: { reportId: string; bodyName: string; others: boolean };
}

/** A report a page read past because none of its readings reaches the thickness asked for, and its warnings. */
export type LeftOutReport = Pick<
  FeedCardData,
  'reportId' | 'suitability' | 'thinIce' | 'thinIceMarked' | 'wentThrough'
>;

/**
 * The Post header, render-ready (A10 / D186). `hasHeader` is the one decision both surfaces make
 * the same way: a legacy Post — one Report, no words — draws no header at all and is the report
 * card exactly as it always was; anything with a title, prose or a second Report gets the author
 * and the time once, up top, and the Reports as blocks under it. `omittedLabel` names the members
 * the viewer's own filters hid, so a two-lake day never silently reads as one.
 */
export interface PostCardView {
  postId: string;
  hasHeader: boolean;
  title: string | null;
  body: string | null;
  relativeTime: string;
  /** The words were edited after posting (A10-3) — the header says so. */
  edited: boolean;
  author: FeedAuthor;
  blocked: boolean;
  isFavorite: boolean;
  reports: FeedCardView[];
  omittedLabel: string | null;
  elsewhereLabel: string | null;
}

export function omittedReportsLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? '1 more lake outside your filters'
    : `${count} more lakes outside your filters`;
}

/**
 * The Posts minus the Reports the recommended strip already shows (D50: a permissive-filter viewer
 * must not see one twice). A member the strip took is removed from its Post; a Post left with no
 * member is dropped. Not counted as omitted — the reader saw it, one card up. A Post that came without
 * its Reports stays: it says so, and where to read it.
 */
export function withoutRecommended(
  posts: readonly PostCardData[],
  recommendedReportIds: ReadonlySet<string>,
): PostCardData[] {
  const out: PostCardData[] = [];
  for (const post of posts) {
    const reports = post.reports.filter((r) => !recommendedReportIds.has(r.reportId));
    if (reports.length === 0 && post.notLoaded === undefined) continue;
    out.push(reports.length === post.reports.length ? post : { ...post, reports });
  }
  return out;
}

/**
 * A cached report card as the one-Report Post it belongs to — for the mobile offline read-cache,
 * which stores `FeedCardData` per Report (the per-body cache reads it back that way too) and hands
 * the feed Posts. Renders as the legacy card: no header, no words.
 */
export function postCardForCachedReport(report: FeedCardData): PostCardData {
  return {
    postId: `cached:${report.reportId}`,
    latestSkateEndTime: report.skateEndTime,
    author: report.author,
    blocked: report.blocked,
    isFavorite: report.isFavorite ?? false,
    reports: [report],
    omittedCount: 0,
  };
}

export function buildPostCardView(
  data: PostCardData,
  now: number,
  units: Units = 'us',
): PostCardView {
  const reports = data.reports.map((r) => buildFeedCardView(r, now, units));
  const title = data.title ?? null;
  const body = data.body ?? null;
  return {
    postId: data.postId,
    hasHeader:
      title !== null ||
      body !== null ||
      reports.length + (data.elsewhereCount ?? 0) > 1 ||
      data.omittedCount > 0 ||
      data.notLoaded !== undefined,
    title,
    body,
    relativeTime: formatRelativeTime(data.latestSkateEndTime, now),
    edited: data.edited === true,
    author: data.author,
    blocked: data.blocked,
    isFavorite: data.isFavorite,
    reports,
    omittedLabel: omittedReportsLabel(data.omittedCount),
    elsewhereLabel: elsewhereLabel(data.elsewhereCount ?? 0),
  };
}

/** Render-ready feed card. `relativeTime` depends on `now`, so it's computed per render, not stored. */
export interface FeedCardView {
  reportId: string;
  waterBodyId: string;
  bodyName: string;
  placeLabel: string | null;
  /**
   * The card's two rows, composed (A02): `primary` is the finest name — the bay when there is one,
   * otherwise the lake — and `secondary` is everything coarser. Cards render **these**, never
   * `bodyName` + `placeLabel` by hand; see {@link splitLocationLine}.
   */
  locationPrimary: string;
  locationSecondary: string | null;
  skateEndTime: number;
  relativeTime: string;
  /** Another report of that week disagrees (`CONFLICTING_LABEL`, D660). */
  conflicting: boolean;
  /** Edited after posting (A10-3). */
  edited: boolean;
  durationLabel: string | null;
  qualityLabel: string | null;
  /**
   * The A10 axes (§12.1). `suitabilityLabel` leads the chip row when set — "Don't go" before
   * "Great" (D3: the who-claim outranks the how-good). `vantageLabel` is set only off the ice: the
   * default vantage says nothing a reader needs, while "From shore" and "Secondhand" change how a
   * thickness reads. `sightingLabels` are what the author saw rather than skated, each with its
   * place when it has one — "Open water, south end" (D210).
   */
  suitabilityLabel: string | null;
  vantageLabel: string | null;
  sightingLabels: string[];
  /** `true` when the author said don't go — the card leads with it, in the warning treatment. */
  isDontGo: boolean;
  /** `Thin ice: 1.5″`, or `null` when the report carries no thin-ice warning (D502). */
  thinIceLabel: string | null;
  /** The hazards its author marked, the worst named and the rest counted (`cardHazardLabels`). */
  hazardLabels: string[];
  /** `3″ · measured once`: all its author found, or nothing where the thin-ice mark says it all (D628, D704). */
  thicknessLabels: string[];
  /** `3 in, and 1.75 in near the inlet`, under a thickness filter only part of it reaches (D676). */
  thicknessSpread: string | null;
  /** `Went through the ice`, the first mark on the card, or `null` (D503). */
  accidentLabel: string | null;
  /** Humanized ice + surface vocabulary, ready as chip text (UI truncates if it wants). */
  chips: string[];
  photoThumbUrls: string[];
  author: FeedAuthor;
  blocked: boolean;
  /**
   * Viewer has favorited this body (Phase 04) — the card's heart/badge. Whether its Post leads its
   * recency section is `latestFeedSections`' call (D292).
   */
  isFavorite: boolean;
  /** `true` ⇒ render the Hike-In chip (D87). Only the hike-in case; the others are unremarkable. */
  isHikeIn: boolean;
}

/**
 * Recency section a report falls in, keyed off its skate-*end* time relative to `now` (Phase 04,
 * decision #5). Drives the feed's "Older than …" scroll-divider headers: a stable `key` for React
 * lists + a human `label`. Buckets widen with age (day → week → month) so a scrolling feed reads
 * "Today / Yesterday / Earlier this week / …". A future instant (clock skew) buckets as `today`.
 *
 * By the calendar, in the reader's own zone (D678): a skate from yesterday afternoon is *Yesterday* at
 * six in the morning, as it is on the report once it's opened.
 */
export interface FeedSectionMeta {
  key: 'today' | 'yesterday' | 'this-week' | 'this-month' | 'last-month' | 'older';
  label: string;
}

/**
 * The recency bucket for a single skate-end time relative to `now`, in the device's zone or the one given.
 * For a reader's device: a server's own zone is nobody's.
 */
export function feedSectionForTime(
  skateEndTime: number,
  now: number,
  timeZone?: string,
): FeedSectionMeta {
  const days = calendarDaysBetween(skateEndTime, now, timeZone);
  if (days < 1) return { key: 'today', label: 'Today' };
  if (days < 2) return { key: 'yesterday', label: 'Yesterday' };
  if (days < 7) return { key: 'this-week', label: 'Earlier this week' };
  // By the month on the calendar too: on January 1 nothing of December's was this month.
  const months = calendarMonthsBetween(skateEndTime, now, timeZone);
  if (months < 1) return { key: 'this-month', label: 'Earlier this month' };
  if (months < 2) return { key: 'last-month', label: 'Last month' };
  // A whole month lies between, so this is so even of January 31 on March 1.
  return { key: 'older', label: 'Older than a month' };
}

/** One recency section: its header meta + the cards that fall in it, in `groupFeedSections`' order. */
export interface FeedSection<T> {
  key: FeedSectionMeta['key'];
  label: string;
  items: T[];
}

/**
 * Where each section is drawn, newest first, whatever order the items came in. A `Record`, so a new
 * key can't be added without a place in the order.
 */
const SECTION_RANK: Readonly<Record<FeedSectionMeta['key'], number>> = {
  today: 0,
  yesterday: 1,
  'this-week': 2,
  'this-month': 3,
  'last-month': 4,
  older: 5,
};

/** A section's place in the feed, newest first: `today` is 0. */
export function feedSectionRank(key: FeedSectionMeta['key']): number {
  return SECTION_RANK[key];
}

/** A skate-end-time window, `[startMs, endMs)`. */
export interface TimeWindow {
  startMs: number;
  endMs: number;
}

/**
 * The windows the favorites that lead Latest's sections are read in, newest first (D292): about a section
 * each, so a busy day can't crowd out the older ones. In whole 24 hours back from `now` and not in days,
 * since the server doesn't know the reader's zone: which section a favorite is in is for their own device
 * to say ({@link feedSectionForTime}), and how many of it lead (`latestFeedSections`).
 */
export function favoriteReadWindows(now: number): TimeWindow[] {
  const ends = [0, 1, 2, 7, 30].map((days) => now - days * DAY + 1);
  return ends.map((end, i) => ({
    startMs: ends[i + 1] ?? Number.NEGATIVE_INFINITY,
    endMs: i === 0 ? Number.POSITIVE_INFINITY : end,
  }));
}

/** Which of {@link favoriteReadWindows} an instant is in. */
export const favoriteWindowAt = (t: number, windows: readonly TimeWindow[]): number =>
  windows.findIndex((w) => t >= w.startMs);

/**
 * Split a feed list into recency sections (Phase 04, decision #5), each key **once**, newest
 * section first, with the viewer's favorites leading inside each section (D292). Within a section,
 * favorites come before the rest, and each group runs newest first; ties keep their input order.
 *
 * The caller says what leads (`isFavorite`; Latest's rule is `latestFeedSections`'). The order is
 * decided here, not on the server: a page reordered favorites-first is no longer newest first, and
 * splitting it by time drew "Today / Older than a month / Today" (D292). Bucketing by key rather
 * than by run means no input order can repeat a header. `getTime` extracts the skate-end
 * time, so this works over raw `FeedCardData`, a built view or a Latest row alike. Empty in → empty out.
 */
export function groupFeedSections<T>(
  items: readonly T[],
  getTime: (item: T) => number,
  now: number,
  isFavorite: (item: T) => boolean,
): FeedSection<T>[] {
  const byKey = new Map<FeedSectionMeta['key'], { meta: FeedSectionMeta; rows: T[] }>();
  for (const item of items) {
    const meta = feedSectionForTime(getTime(item), now);
    const bucket = byKey.get(meta.key);
    if (bucket) bucket.rows.push(item);
    else byKey.set(meta.key, { meta, rows: [item] });
  }
  return [...byKey.values()]
    .sort((a, b) => SECTION_RANK[a.meta.key] - SECTION_RANK[b.meta.key])
    .map(({ meta, rows }) => ({
      key: meta.key,
      label: meta.label,
      // `Array.prototype.sort` is stable, so equal rows keep their input order.
      items: rows.sort(
        (a, b) => Number(isFavorite(b)) - Number(isFavorite(a)) || getTime(b) - getTime(a),
      ),
    }));
}

/**
 * How thick its author found it, a chip for each way. Beside a thin-ice warning for a reading it's the whole
 * range (D704), unless the filter's line already gives its two ends. Beside one their mark on the map
 * brings there's none (D657): a thicker figure there would read as the ice they marked.
 */
function thicknessBeside(data: FeedCardData, units: Units): string[] {
  const said = data.thinIce ? data.filterFit?.thinnest !== undefined : data.thinIceMarked === true;
  return said ? [] : thicknessLabels(data.thicknessFound, units, data.filterFit?.floorCm);
}

/**
 * Compose the render-ready feed card from a server item + the current time. Pure: no I/O, no
 * date-now — `now` is injected so the relative label is deterministic and stays live on the client.
 */
export function buildFeedCardView(
  data: FeedCardData,
  now: number,
  units: Units = 'us',
): FeedCardView {
  const chips = [...data.iceTypes.map(humanizeEnum), ...data.surfaceTags.map(humanizeEnum)];
  const location = splitLocationLine({
    ...(data.subAreaName !== undefined ? { subAreaName: data.subAreaName } : {}),
    ...(data.subAreaNames !== undefined ? { subAreaNames: data.subAreaNames } : {}),
    bodyName: data.bodyName,
    ...(data.place !== undefined ? { place: data.place } : {}),
  });
  const audience = shownAudience(data);
  const quality = shownQuality(data);
  const thinLabel = thinIceLabel(data, units);
  return {
    reportId: data.reportId,
    waterBodyId: data.waterBodyId,
    bodyName: data.bodyName,
    placeLabel: formatPlaceLabel(data.place),
    locationPrimary: location.primary,
    locationSecondary: location.secondary,
    skateEndTime: data.skateEndTime,
    relativeTime: formatRelativeTime(data.skateEndTime, now),
    edited: data.edited === true,
    durationLabel: timeOnIce(data),
    qualityLabel: quality ? SKATE_QUALITY_LABELS[quality] : null,
    suitabilityLabel: audience ? SUITABILITY_LABELS[audience] : null,
    vantageLabel:
      data.observedFrom && data.observedFrom !== 'on_ice'
        ? OBSERVED_FROM_LABELS[data.observedFrom]
        : null,
    // Two that read the same (two bays the card wasn't given the names of) are one line on a card.
    sightingLabels: describeSightings(data, data.bayNames),
    isDontGo: audience === 'dont_go',
    thinIceLabel: thinLabel,
    thicknessLabels: thicknessBeside(data, units),
    hazardLabels: cardHazardLabels(data.hazardTypes, data.hazardsUnread),
    thicknessSpread: thicknessSpreadLine(data.filterFit, units),
    accidentLabel: data.wentThrough ? ACCIDENT_MARK : null,
    conflicting: data.conflicting === true,
    chips,
    photoThumbUrls: data.photoThumbUrls,
    author: data.author,
    blocked: data.blocked,
    isFavorite: data.isFavorite ?? false,
    isHikeIn: data.accessKind === 'hike_in',
  };
}
