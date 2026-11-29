/**
 * **Known features, served from its own table in the frame's shapes** (B01-7d, GR44 — 7c's GR23 rule,
 * copied): `corpusTasks`' `listPage` and `item` dispatch the lane here, and this pages `bodyFeatures`
 * — never a task row, which no feature has — so the page reads one API: the same `endCursor` chain,
 * the same row and item unions (a `knownFeatures` variant each), the same `can` shape.
 *
 * - **The page**: *On the map* (`active`, the default) or *Demoted*, newest first through
 *   `by_active_created` (`eq` on `active`), one `.paginate()`; *By body* narrows to one lake
 *   (`by_water_body_active`, `eq` on both, newest first). A search (`q`) is one bounded read: the
 *   bodies it names — an id of ours exactly, else the library's search over names, at most
 *   {@link FEATURE_SEARCH_BODIES} — and each one's features in the tab, newest first, at most the page;
 *   `scanBudgetSpent` when it stopped at either bound. *Filter ▾* is owed (as 7a's Co14).
 * - **The counts**: the features on the map and the lakes they sit on, read to at most 1,001 rows
 *   (*1,000+*), never a count row.
 * - **The row**: the contract's facts. **No name is stored** (a board difference; a name field is a
 *   later call): a card's title is its bay's name, else its lake's — the lake's from its library row
 *   (one small row a lake, once a request), never the lake whole. The thumbnail is the feature's own
 *   shape alone ({@link thumbRingsOf}), never the lake's shore. Its source is its first audit row
 *   (`by_target`, oldest first): *From a pattern · 3 of 4 winters* (`promote_recurrence`, the winters
 *   as promoted), *From a pin · Jan 2026* (`promote_body_feature` from a pin, the pin's first report),
 *   *Drawn by …* (one created by hand). A feature with no audit row (a seed) falls back to its fields:
 *   its pin if it names one, else drawn. Why not the pattern's `by_promoted`: a demote clears that
 *   link, so it can't say where a demoted feature came from; and the row stays light.
 * - **The item**: the row, the lake, its whole shape and footprint (the head map's), *Where it came
 *   from* (the pattern or the pin, the promote row by `by_target`), *Since then* (pins that joined its
 *   pattern after the promotion, `memberReportedAt`, GR41), *Shown with it* (the note), who demoted it,
 *   and whether its pattern is in this season's pass (GR49).
 *
 * A known feature is drawn every winter until someone demotes it — never a promise about the ice
 * (GR50, D3). The `?item=` ref is `feature:<id>` (core's `featureRef`).
 *
 * **Bounds.** A page reads its rows (a feature's shape is at most 500 positions), and for each, once a
 * request, its lake's library row, its bay, its adder, its pin and its first audit row, and its
 * demote's audit row on the *Demoted* tab (small: its members are in a snapshot). The item reads one
 * lake whole (the head map's frame) and the feature's pattern (`by_promoted`, or the demote's record).
 * Nothing here ranges over an optional field without `eq`.
 */

import {
  BODY_FEATURE_TYPE_LABELS,
  type BodyFeatureType,
  type HazardShape,
  hazardFootprintOf,
  SCOPE_ALL,
  type Season,
  seasonOf,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { passTaskOfRef } from '../corpusPass';
import type { CorpusCan } from '../corpusRules';
import { knownFeatureCan, latestDemoteOf } from '../corpusRules/knownFeatures';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { CorpusReader, ThumbRing } from './shared';

/** Known features' tabs: *On the map* (the default) and *Demoted*. */
export type KnownFeaturesTab = 'onMap' | 'demoted';

/** Where a feature came from (*From a pattern*, *From a pin*, *Drawn by*). */
export type KnownFeatureSource =
  | { kind: 'pattern'; seen: number; window: number }
  | { kind: 'pin'; at: number }
  | { kind: 'drawn'; by: CorpusPersonRef | null; at: number };

/**
 * A Known features row (the frame's row for this lane: no task, no body). Its `can` is empty: the
 * item's holds *Demote* on a feature on the map and *Reactivate* on a demoted one, read whole; never a
 * lock (`decided: null`): a demote is a state of the row, read from its own fields.
 */
export type KnownFeatureRowView = {
  lane: 'knownFeatures';
  feature: Id<'bodyFeatures'>;
  /** The sub-area's name, else the lake's (no name is stored, GR44). */
  title: string;
  lake: string;
  type: BodyFeatureType;
  thumb: ThumbRing[];
  source: KnownFeatureSource;
  active: boolean;
  demotedAt: number | null;
  can: CorpusCan;
  decided: null;
};

/**
 * *Where it came from*, as the item tells it: the pattern's record (its pins, people and winters as
 * the pattern holds them now, its timing window's days — the web words them with core's
 * `timingWindowLabel`), or the pin's (its kind, when and by whom); `null` for one drawn by hand.
 */
export type KnownFeatureOrigin =
  | {
      kind: 'pattern';
      pins: number;
      people: number;
      seasons: { first: Season; last: Season } | null;
      firstReported: { p25: number; p75: number };
    }
  | { kind: 'pin'; type: Doc<'hazards'>['type']; at: number; by: CorpusPersonRef | null }
  | null;

/** A Known features item: the row's facts, and what its inspector adds. */
export type KnownFeatureItemView = KnownFeatureRowView & {
  body: { id: Id<'waterBodies'>; name: string };
  /** The shape whole (`[lng, lat]` rings; a line is one open ring). */
  rings: [number, number][][];
  /** Its footprint, as the map draws a hazard's (`hazardFootprintOf`); `null` when none can be made. */
  footprint: Polygon | MultiPolygon | null;
  /** On the map since. */
  createdAt: number;
  /** *Where it came from*, past the row's source line. */
  origin: KnownFeatureOrigin;
  /** *Promoted by Sarah · 28 Oct 2025 · "reason"*: the promote row; `null` for a drawn feature. */
  promoted: { by: CorpusPersonRef | null; at: number; reason: string | null } | null;
  /**
   * *Since then*: pins that joined its pattern after the promotion, and the newest one's first report;
   * `null` with no pattern, or one whose members' dates aren't recorded (GR41).
   */
  since: { pins: number; latest: number | null } | null;
  /** *Shown with it*: the note skaters see. */
  note: string | null;
  /** Who demoted it, when, and why; `null` while on the map. */
  demoted: { by: CorpusPersonRef | null; at: number; reason: string | null } | null;
  /** Whether the demote would send its pattern back to Recurrence (this season's pass, GR49). */
  patternInPass: boolean;
};

/** What `listPage` asks of the lane. */
export type KnownFeaturesPageArgs = {
  tab: KnownFeaturesTab;
  /** *By body*: one lake, or every lake (`null`). */
  body: Id<'waterBodies'> | null;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of the lane, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type KnownFeaturesPage = {
  rows: KnownFeatureRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** The features on the map the sidebar's count reads at most (*1,000+* past it, GR44). */
export const KNOWN_FEATURES_COUNT_CAP = 1_000;
/** The bodies a search reads at most (`scanBudgetSpent` past it). */
export const FEATURE_SEARCH_BODIES = 10;
/** The most points a thumbnail ring keeps (every ring decimated to it, its ends kept). */
export const THUMB_RING_POINTS = 48;
/** The points a thumbnail's circle (a point with a radius) is drawn with. */
const THUMB_CIRCLE_POINTS = 24;
/** Audit rows on a feature read oldest first to find the one that put it on the map. */
const ORIGIN_READ = 1;
/**
 * The bytes a page keeps unread before it reads a row's optional documents — its bay (an outline of
 * up to 8,000 points), its pin, a lake with no library row (B01-7d's proof: 50 rows each in its own
 * 8,000-point bay read 9.1 MB, and 100 passed 16 MiB). Past it a row's title is its lake's and a pin's
 * month its promotion's: the item, read alone, always reads them.
 */
export const PAGE_BYTES_RESERVE = 4 * 1024 * 1024;

/** Meters a degree of latitude spans, near enough for a thumbnail's circle. */
const M_PER_DEG_LAT = 110_540;
/** Meters a degree of longitude spans at the equator. */
const M_PER_DEG_LNG = 111_320;

/** `pts`, cut to at most `max` by an even stride, its first and last always kept. */
function decimate(pts: [number, number][], max: number): [number, number][] {
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1);
  const out: [number, number][] = [];
  for (let i = 0; i < max; i++) out.push(pts[Math.round(i * step)] as [number, number]);
  return out;
}

/** `[lng, lat]` positions out of stored coordinates, anything else dropped. */
function positions(coords: unknown): [number, number][] {
  if (!Array.isArray(coords)) return [];
  return coords.flatMap((p) =>
    Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number'
      ? [[p[0], p[1]] as [number, number]]
      : [],
  );
}

/** A feature's shape as stored (its kind, geometry and width). */
type StoredShape = Pick<
  Doc<'bodyFeatures'>,
  'geometryKind' | 'geometry' | 'radiusMeters' | 'bufferMeters'
>;

/** The shape's rings whole: a polygon's outer rings, a line as one open ring, a point as itself. */
export function shapeRingsOf(shape: StoredShape): [number, number][][] {
  const g = shape.geometry as { type?: string; coordinates?: unknown } | null;
  if (g == null) return [];
  if (g.type === 'Point') {
    const at = positions([g.coordinates]);
    return at.length === 0 ? [] : [at];
  }
  if (g.type === 'LineString') return [positions(g.coordinates)].filter((r) => r.length > 0);
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    return [positions(g.coordinates[0])].filter((r) => r.length > 0);
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    return (g.coordinates as unknown[])
      .map((poly) => positions(Array.isArray(poly) ? poly[0] : []))
      .filter((r) => r.length > 0);
  }
  return [];
}

/**
 * **A feature's thumbnail rings** (GR44): its own shape alone, at its own scale, never its lake — a
 * polygon's outer rings and a point's circle closed (first point last), a line one open ring; each
 * decimated to {@link THUMB_RING_POINTS}. No buffer is drawn (a line's band would need the
 * clipper per row); the web strokes an open ring. Cheap and pure: a page of a hundred costs nothing.
 */
export function thumbRingsOf(shape: StoredShape): ThumbRing[] {
  const g = shape.geometry as { type?: string } | null;
  if (g?.type === 'Point') {
    const [at] = shapeRingsOf(shape)[0] ?? [];
    if (at === undefined) return [];
    const r = Math.max(shape.radiusMeters ?? 0, 1);
    const k = Math.cos((at[1] * Math.PI) / 180) || 1;
    const ring: ThumbRing = [];
    for (let i = 0; i <= THUMB_CIRCLE_POINTS; i++) {
      const t = (2 * Math.PI * (i % THUMB_CIRCLE_POINTS)) / THUMB_CIRCLE_POINTS;
      ring.push([
        at[0] + (r * Math.cos(t)) / (M_PER_DEG_LNG * k),
        at[1] + (r * Math.sin(t)) / M_PER_DEG_LAT,
      ]);
    }
    return [ring];
  }
  return shapeRingsOf(shape).map((ring) => decimate(ring, THUMB_RING_POINTS));
}

/** The feature's footprint as the map draws a hazard's, or `null` when none can be made. */
function footprintOf(shape: StoredShape): Polygon | MultiPolygon | null {
  try {
    return hazardFootprintOf({
      geometryKind: shape.geometryKind,
      geometry: shape.geometry as HazardShape['geometry'],
      ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
      ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
    } as Parameters<typeof hazardFootprintOf>[0]) as Polygon | MultiPolygon | null;
  } catch {
    return null;
  }
}

/** A person as a row names them, or `null` when their profile is gone. */
async function personOf(
  r: CorpusReader,
  id: Id<'profiles'> | undefined,
): Promise<CorpusPersonRef | null> {
  const p = await r.profile(id);
  return p ? { userId: p._id, displayName: p.displayName } : null;
}

/** One request's own reads of what several rows share: each lake's name, bay, pin and first row once. */
class FeatureReads {
  private readonly lakes = new Map<string, Promise<string>>();
  private readonly bays = new Map<string, Promise<string | null>>();
  private readonly pins = new Map<string, Promise<Doc<'hazards'> | null>>();
  constructor(readonly r: CorpusReader) {}

  /** Whether the transaction has room for a row's optional document ({@link PAGE_BYTES_RESERVE}). */
  async room(): Promise<boolean> {
    const m = await this.r.ctx.meta.getTransactionMetrics();
    return m.bytesRead.remaining >= PAGE_BYTES_RESERVE;
  }

  /** The lake's name from its library row (one small row), or the lake's own when it has none yet. */
  lake(id: Id<'waterBodies'>): Promise<string> {
    return once(this.lakes, id, async () => {
      const row = await this.r.ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
        .first();
      if (row !== null) return row.name;
      // A lake with no library row (merged away, or before its backfill): read whole, rarely, and
      // only with room for it.
      if (!(await this.room())) return '';
      return (await this.r.body(id))?.name ?? '';
    });
  }

  /** The bay's name, or `null` (gone or removed). */
  bay(id: Id<'waterBodySubAreas'> | undefined): Promise<string | null> {
    if (id === undefined) return Promise.resolve(null);
    return once(this.bays, id, async () => {
      if (!(await this.room())) return null;
      const bay = await this.r.ctx.db.get(id);
      return bay === null || bay.removedAt !== undefined ? null : bay.name;
    });
  }

  /** The pin; `null` when gone — or, with `optional`, when the transaction has no room for it. */
  pin(id: Id<'hazards'>, optional = false): Promise<Doc<'hazards'> | null> {
    return once(this.pins, id, async () =>
      optional && !(await this.room()) ? null : this.r.ctx.db.get(id),
    );
  }

  /** The first audit row on the feature: what put it on the map. */
  async firstRow(id: Id<'bodyFeatures'>): Promise<Doc<'moderationActions'> | null> {
    const rows = await this.r.ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'bodyFeature').eq('targetId', id))
      .order('asc')
      .take(ORIGIN_READ);
    return rows[0] ?? null;
  }
}

/** The read cached under `key`, started once. */
function once<V>(cache: Map<string, Promise<V>>, key: string, read: () => Promise<V>): Promise<V> {
  let found = cache.get(key);
  if (found === undefined) {
    found = read();
    cache.set(key, found);
  }
  return found;
}

/** What put the feature on the map: the source line's facts, and the row that says so (if any). */
async function sourceOf(
  reads: FeatureReads,
  feature: Doc<'bodyFeatures'>,
): Promise<{ source: KnownFeatureSource; row: Doc<'moderationActions'> | null }> {
  const row = await reads.firstRow(feature._id);
  const meta = (row?.metadata ?? {}) as {
    seasonsObserved?: number;
    windowSeasons?: number;
    hazardId?: Id<'hazards'>;
    source?: string;
  };
  if (row?.action === 'promote_recurrence') {
    return {
      source: { kind: 'pattern', seen: meta.seasonsObserved ?? 0, window: meta.windowSeasons ?? 0 },
      row,
    };
  }
  const pinId =
    row?.action === 'promote_body_feature'
      ? meta.source === 'create'
        ? undefined
        : (meta.hazardId ?? feature.promotedFromHazardId)
      : feature.promotedFromHazardId;
  if (pinId !== undefined) {
    const pin = await reads.pin(pinId, true);
    return {
      source: { kind: 'pin', at: pin?.firstReportedAt ?? row?.createdAt ?? feature.createdAt },
      row,
    };
  }
  return {
    source: {
      kind: 'drawn',
      by: await personOf(reads.r, feature.addedByUserId),
      at: feature.createdAt,
    },
    row,
  };
}

/**
 * A known feature as a list row draws it, or (`withCan`) as its item does. A list row's `can` is
 * empty: the web draws *Demote* and *Reactivate* from the item alone, and the whole rule (the lake,
 * what was promoted since) read per row would cost a lake a row — a lighter answer on the row could
 * offer *Reactivate* where the item refuses it, so the row offers nothing.
 */
async function featureRowOf(
  reads: FeatureReads,
  feature: Doc<'bodyFeatures'>,
  withCan: boolean,
): Promise<{ view: KnownFeatureRowView; origin: Doc<'moderationActions'> | null }> {
  const lake = await reads.lake(feature.waterBodyId);
  const bay = await reads.bay(feature.subAreaId);
  // (A title is never empty: a lake out of room reads as its bay, else the kind's own words.)
  const { source, row } = await sourceOf(reads, feature);
  return {
    view: {
      lane: 'knownFeatures',
      feature: feature._id,
      title: bay ?? (lake === '' ? BODY_FEATURE_TYPE_LABELS[feature.type] : lake),
      lake,
      type: feature.type,
      thumb: thumbRingsOf(feature),
      source,
      active: feature.active,
      demotedAt: feature.demotedAt ?? null,
      can: withCan ? await knownFeatureCan(reads.r.ctx, reads.r.viewer, feature) : {},
      decided: null,
    },
    origin: row,
  };
}

/** The bodies a search names: an id of ours exactly, else the library's search over every name. */
async function bodiesOf(ctx: QueryCtx, q: string): Promise<Id<'waterBodies'>[]> {
  const exact = ctx.db.normalizeId('waterBodies', q);
  if (exact !== null) return [exact];
  const rows = await ctx.db
    .query('bodyLibraryRows')
    .withSearchIndex('search_text', (s) => s.search('searchText', q).eq('scope', SCOPE_ALL))
    .take(FEATURE_SEARCH_BODIES + 1);
  return rows.map((row) => row.waterBodyId);
}

/** A page of Known features: one tab, every lake or one, newest first — or a search within the tab. */
export async function knownFeaturesPage(
  r: CorpusReader,
  args: KnownFeaturesPageArgs,
): Promise<KnownFeaturesPage> {
  const { ctx } = r;
  const reads = new FeatureReads(r);
  const active = args.tab === 'onMap';
  if (args.q !== '') {
    // One page: a later page of a search reads nothing (there is none).
    if (args.cursor !== null) {
      return { rows: [], isDone: true, continueCursor: '', scanBudgetSpent: false };
    }
    const found = await bodiesOf(ctx, args.q);
    const bodies = (args.body === null ? found : found.filter((b) => b === args.body)).slice(
      0,
      FEATURE_SEARCH_BODIES,
    );
    const rows: KnownFeatureRowView[] = [];
    let spent = found.length > FEATURE_SEARCH_BODIES;
    for (const body of bodies) {
      const room = args.pageSize - rows.length;
      if (room <= 0) {
        spent = true;
        break;
      }
      const features = await ctx.db
        .query('bodyFeatures')
        .withIndex('by_water_body_active', (x) => x.eq('waterBodyId', body).eq('active', active))
        .order('desc')
        .take(room + 1);
      if (features.length > room) spent = true;
      for (const f of features.slice(0, room))
        rows.push((await featureRowOf(reads, f, false)).view);
    }
    return { rows, isDone: true, continueCursor: '', scanBudgetSpent: spent };
  }
  const features = ctx.db.query('bodyFeatures');
  const ranged =
    args.body === null
      ? features.withIndex('by_active_created', (x) => x.eq('active', active))
      : features.withIndex('by_water_body_active', (x) =>
          x.eq('waterBodyId', args.body as Id<'waterBodies'>).eq('active', active),
        );
  const page = await ranged.order('desc').paginate({
    cursor: args.cursor,
    numItems: args.pageSize,
    ...(args.endCursor !== null ? { endCursor: args.endCursor } : {}),
  });
  const rows: KnownFeatureRowView[] = [];
  for (const f of page.page) rows.push((await featureRowOf(reads, f, false)).view);
  return {
    rows,
    isDone: page.isDone,
    continueCursor: page.continueCursor,
    ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
    ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
    scanBudgetSpent: false,
  };
}

/** The pattern a feature came from: promoted to it now, else the one its demote recorded. */
async function patternOf(
  ctx: QueryCtx,
  feature: Doc<'bodyFeatures'>,
  demote: Awaited<ReturnType<typeof latestDemoteOf>>,
): Promise<Doc<'hazardRecurrence'> | null> {
  const promoted = await ctx.db
    .query('hazardRecurrence')
    .withIndex('by_promoted', (q) => q.eq('promotedToFeatureId', feature._id))
    .first();
  if (promoted !== null) return promoted;
  const recorded = demote?.prev?.clusters[0];
  return recorded === undefined ? null : ctx.db.get(recorded);
}

/** The first and last winter a pattern was reported in, or `null` for none on file. */
function seasonsOf(row: Pick<Doc<'hazardRecurrence'>, 'seasonsObserved'>) {
  const seen = row.seasonsObserved;
  const first = seen[0];
  const last = seen[seen.length - 1];
  return first === undefined || last === undefined ? null : { first, last };
}

/** Whether the row that put a feature on the map was a promotion (of a pattern or a pin), not a drawing. */
function isPromotion(row: Doc<'moderationActions'> | null): row is Doc<'moderationActions'> {
  if (row === null) return false;
  if (row.action === 'promote_recurrence') return true;
  return (
    row.action === 'promote_body_feature' &&
    (row.metadata as { source?: string } | undefined)?.source !== 'create'
  );
}

/** One feature's item; `null` for no such row. */
export async function knownFeatureItemOf(
  r: CorpusReader,
  id: Id<'bodyFeatures'>,
): Promise<KnownFeatureItemView | null> {
  const { ctx } = r;
  const feature = await ctx.db.get(id);
  if (feature === null) return null;
  const reads = new FeatureReads(r);
  const { view, origin: originRow } = await featureRowOf(reads, feature, true);
  const body = await r.body(feature.waterBodyId);
  const demote = feature.active ? null : await latestDemoteOf(ctx, feature._id);

  let origin: KnownFeatureOrigin = null;
  let since: KnownFeatureItemView['since'] = null;
  let patternInPass = false;
  if (view.source.kind === 'pattern') {
    const pattern = await patternOf(ctx, feature, demote);
    if (pattern !== null) {
      origin = {
        kind: 'pattern',
        pins: pattern.memberHazardIds.length,
        people: pattern.distinctAuthorCount,
        seasons: seasonsOf(pattern),
        firstReported: {
          p25: pattern.firstReportedDayOfSeasonP25,
          p75: pattern.firstReportedDayOfSeasonP75,
        },
      };
      const promotedAt = originRow?.createdAt ?? feature.createdAt;
      if (pattern.memberReportedAt !== undefined) {
        const after = pattern.memberReportedAt.filter((at) => at > promotedAt);
        since = { pins: after.length, latest: after.length === 0 ? null : Math.max(...after) };
      }
      // Its pattern's task in this season's pass, open — where a demote sends it back (GR49).
      const task = await passTaskOfRef(ctx, 'pattern', pattern._id);
      patternInPass = task !== null && task.season === seasonOf(Date.now());
    }
  } else if (view.source.kind === 'pin') {
    const pinId = ((originRow?.metadata as { hazardId?: Id<'hazards'> } | undefined)?.hazardId ??
      feature.promotedFromHazardId) as Id<'hazards'> | undefined;
    const pin = pinId === undefined ? null : await reads.pin(pinId);
    if (pin !== null) {
      origin = {
        kind: 'pin',
        type: pin.type,
        at: pin.firstReportedAt,
        by: await personOf(r, pin.createdByUserId),
      };
    }
  }

  return {
    ...view,
    body: { id: feature.waterBodyId, name: body?.name ?? view.lake },
    rings: shapeRingsOf(feature),
    footprint: footprintOf(feature),
    createdAt: feature.createdAt,
    origin,
    promoted: isPromotion(originRow)
      ? {
          by: await personOf(r, originRow.actorId),
          at: originRow.createdAt,
          reason: originRow.reason || null,
        }
      : null,
    since,
    note: feature.note ?? null,
    demoted:
      feature.active || feature.demotedAt === undefined
        ? null
        : {
            by: await personOf(r, feature.demotedByUserId),
            at: feature.demotedAt,
            reason: demote?.row.reason || null,
          },
    patternInPass,
  };
}

/**
 * **The sidebar's count**: features on the map, read to at most 1,001 rows (`capped` past 1,000), and
 * the lakes they sit on. A record, not a queue: the web adds it to no open total. Never throws, since
 * every lane's counts ride on the same read.
 */
export async function knownFeaturesCount(
  r: CorpusReader,
): Promise<{ open: number; capped: boolean; bodies: number }> {
  const rows = await r.ctx.db
    .query('bodyFeatures')
    .withIndex('by_active_created', (q) => q.eq('active', true))
    .take(KNOWN_FEATURES_COUNT_CAP + 1);
  const counted = rows.slice(0, KNOWN_FEATURES_COUNT_CAP);
  return {
    open: counted.length,
    capped: rows.length > KNOWN_FEATURES_COUNT_CAP,
    bodies: new Set(counted.map((f) => f.waterBodyId)).size,
  };
}
