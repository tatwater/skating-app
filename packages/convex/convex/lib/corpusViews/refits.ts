/**
 * **The Chord re-fits lane's rows and items** (B01-7c, D324), behind `lib/corpusTaskViews.ts`' switch:
 * a chord bay its lake's moved shore re-derived — the re-fit held back (`kept`), applied unseen
 * (`refitted`), or the mouth gone stale — with the outline it didn't keep and the figures the side
 * table recorded (`subAreaRefits`, GR20). The task's body is the bay's lake; its subject, the bay.
 *
 * **Which outline is which.** The bay's outline *before the answer* is its stored outline while the
 * task is open, and — once a settle or a redraw answered it — the outline that answer's snapshot
 * recorded (it replaced it). Then: a `kept` review's drawing is that outline and its re-fit the side
 * row's; a `refitted` review's re-fit is that outline and its drawing the side row's; a stale mouth
 * has a drawing (re-clipped) and no re-fit.
 *
 * **Bounds** (GR25). A row reads the bay, its side row and (once decided) the answer's snapshot, and
 * serves the two bay outlines from rings simplified in core to at most `REFIT_RING_MAX_POINTS` (200)
 * each — never the lake's shore. The item reads the lake once (the frame's body), both outlines
 * whole, and each outline's contents from one bounded read of the lake's reports, landmarks and
 * hazards ({@link HOLDS_SCAN} each), counted in memory to a cap (`capped`). A figure the side table
 * didn't record reads `null`, never a guess; a review with no side row reads `null` for every figure.
 */

import {
  type LatLng,
  pointInPolygon,
  polygonBBox,
  type RefitCause,
  type RefitFacet,
  type RefitOutcome,
  type RefitRing,
  refitOutcomeOf,
  ringsOf,
  SQM_PER_ACRE,
  simplifyRings,
  snapToOutline,
  surfaceAreaSqM,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { readSnapshot } from '../audit';
import { bayOfTask } from '../corpusRules/refits';
import { refitRowStands } from '../corpusTasks';
import type { CorpusPersonRef } from '../corpusTaskViews';
import { hazardCenter } from '../sampling';
import { ATTACHED_CAP, type CorpusReader, type LaneViewContext } from './shared';

/** A point as the side table and the mouth store it. */
export type LatLngView = { lat: number; lng: number };

/** A chord's two ends: the mouth's line across the bay. */
export type ChordView = [LatLngView, LatLngView];

/** A count of what lies inside an outline, to a cap; `capped`: `count` is a floor. */
export type CappedCount = { count: number; capped: boolean };

/** What one outline holds (*The two outlines*): its acres, and the reports, landmarks and hazards inside it. */
export type OutlineHolds = {
  acres: number;
  reports: CappedCount;
  landmarks: CappedCount;
  hazards: CappedCount;
};

/** A Chord re-fits row's own facts (the frame adds the task, the lake as its body, `can` and the lock). */
export type RefitsRowFacts = {
  lane: 'chordRefits';
  /** The bay under review: the task's subject. */
  bay: { id: Id<'waterBodySubAreas'>; name: string };
  /** The bay's lake, as named (the task's body). */
  lake: string;
  outcome: RefitOutcome;
  /** *Re-fit held back* (`kept`) or *Re-fit applied unseen* (`refitted`, or a stale mouth). */
  facet: RefitFacet;
  /** The drawing's rings, simplified (GR25); `null`: not recorded. */
  drawn: RefitRing[] | null;
  /** The re-fit's rings, simplified; `null`: not recorded, or a stale mouth (no re-fit). */
  refit: RefitRing[] | null;
  /**
   * The mouth as drawn and as re-snapped; `null` where not recorded. The re-snapped ends are the side
   * row's (`refitMouth`), so a row never reads the lake; an item whose row predates them snaps the
   * mouth onto the lake it reads.
   */
  chords: { drawn: ChordView | null; refit: ChordView | null };
  /** The re-fit's area over the drawing's; `null`: not recorded. */
  areaRatio: number | null;
  /** The two outlines' intersection over union, 0–1; `null`: not recorded. */
  overlap: number | null;
  /** What re-derived the bay, and when; `null`: a review with no side row. */
  cause: { kind: RefitCause; at: number; campaignId: string | null } | null;
  /** The review's age: when it was raised (the side row's `at`, else the task's filing). */
  since: number;
};

/** A Chord re-fits item's own facts: the row's, and what its inspector adds. */
export type RefitsItemFacts = RefitsRowFacts & {
  /** The drawing, whole; `null`: not recorded. */
  drawnOutline: RefitRing[] | null;
  /** The re-fit, whole; `null`: not recorded, or a stale mouth. */
  refitOutline: RefitRing[] | null;
  /**
   * The lake's shore before the move, clipped near the bay (imports only); `null` where not recorded.
   * Each ring is cut at a window around the bay (its box grown by its diagonal): the window's edges
   * are not shore.
   */
  shoreBefore: RefitRing[] | null;
  /** How far the re-snapped mouth's farther end moved; `null` where not recorded. */
  mouthMoved: { meters: number; end: 'a' | 'b'; bearingDeg: number } | null;
  /** Who drew the bay, and when: the newest drawing's audit row, else the bay's own. */
  drew: { by: CorpusPersonRef | null; at: number };
  /**
   * *The two outlines*: what each holds; `null` where that outline isn't on file — no re-fit to weigh
   * (a stale mouth), or a refitted review whose drawing the side table never recorded. Never zero
   * acres for an outline that isn't there.
   */
  holds: { drawn: OutlineHolds | null; refit: OutlineHolds | null };
};

/** Rows of each kind the item reads from the lake to count what lies inside each outline. */
export const HOLDS_SCAN = 400;
/** Audit rows of the bay the item reads for who drew it, newest first. */
export const DREW_SCAN = 20;

type Outline = Polygon | MultiPolygon;

/** What a row and an item share: the bay, its side row, and which outline is which. */
type RefitState = {
  bay: Doc<'waterBodySubAreas'> | null;
  row: Doc<'subAreaRefits'> | null;
  outcome: RefitOutcome;
  drawn: Outline | null;
  refit: Outline | null;
  mouth: { a: LatLng; b: LatLng } | null;
};

/**
 * The bay's re-fit as the task stands: open, from the bay and its side row; answered, from the side
 * row and the outline the answer's snapshot recorded. A bay gone outright reads every outline `null`.
 */
async function refitStateOf(ctx: QueryCtx, task: Doc<'corpusTasks'>): Promise<RefitState> {
  const bay = await bayOfTask(ctx, task);
  const row =
    bay === null
      ? null
      : await ctx.db
          .query('subAreaRefits')
          .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay._id))
          .first();
  // An open task's review is the bay's; an answered one's, the side row's (kept after the answer)
  // while that row was raised before the answer — a later review replaces the row, and its outcome
  // is that review's, never this one's — else its tab's (a re-clip kept was a stale mouth's).
  const open = task.status === 'open' && bay !== null;
  const live = open ? refitOutcomeOf(bay) : null;
  const answeredAt = task.decidedAt ?? task.leftAt ?? task.refreshedAt;
  const rowOutcome = row !== null && (open || row.at <= answeredAt) ? row.outcome : null;
  const outcome: RefitOutcome =
    live ??
    rowOutcome ??
    (task.facet === 'heldBack' ? 'kept' : task.decision === 'reclip_kept' ? 'stale' : 'refitted');
  // The side row stands for this review only while it is of this outcome — open, unanswered; answered,
  // raised before the answer (a later review's row is that review's, never this one's).
  const usable =
    row !== null &&
    (task.status === 'open' && bay !== null
      ? refitRowStands(row, bay, outcome)
      : row.outcome === outcome && row.at <= answeredAt)
      ? row
      : null;
  let before: Outline | null = bay === null ? null : (bay.polygon as unknown as Outline);
  let mouth = bay?.mouth ?? null;
  if (task.status === 'decided' && task.decisionActionId !== undefined) {
    const prev = await readSnapshot<{ polygon?: Outline; mouth?: typeof mouth }>(
      ctx,
      task.decisionActionId,
    );
    if (prev?.polygon !== undefined) before = prev.polygon;
    if (prev?.mouth !== undefined) mouth = prev.mouth;
  }
  const notKept = (usable?.notKept as unknown as Outline | undefined) ?? null;
  return {
    bay,
    row: usable,
    outcome,
    drawn: outcome === 'refitted' ? notKept : before,
    refit: outcome === 'kept' ? notKept : outcome === 'refitted' ? before : null,
    mouth: mouth === null ? null : { a: mouth.a, b: mouth.b },
  };
}

const chordOf = (m: { a: LatLng; b: LatLng }): ChordView => [
  { lat: m.a.lat, lng: m.a.lng },
  { lat: m.b.lat, lng: m.b.lng },
];

/** The row's facts from the state (both builders' shared half). */
function rowFactsOf(
  view: { task: Doc<'corpusTasks'>; lake: string },
  s: RefitState,
): RefitsRowFacts {
  const { task, lake } = view;
  return {
    lane: 'chordRefits',
    bay: {
      id: (s.bay?._id ?? task.subjectId) as Id<'waterBodySubAreas'>,
      name: s.bay?.name ?? '',
    },
    lake,
    outcome: s.outcome,
    facet: task.facet as RefitFacet,
    drawn: s.drawn === null ? null : simplifyRings(s.drawn),
    refit: s.refit === null ? null : simplifyRings(s.refit),
    chords: {
      drawn: s.mouth === null ? null : chordOf(s.mouth),
      refit:
        s.row?.refitMouth === undefined || s.outcome === 'stale' ? null : chordOf(s.row.refitMouth),
    },
    areaRatio: s.row?.areaRatio ?? null,
    overlap: s.row?.overlap ?? null,
    cause:
      s.row === null
        ? null
        : { kind: s.row.cause, at: s.row.at, campaignId: s.row.campaignId ?? null },
    since: s.row?.at ?? task.filedAt,
  };
}

/**
 * A Chord re-fits row: both outlines simplified, the figures, the cause and the review's age. Handed
 * the lake's name only: a row never reads the lake (its library row names it, B01-7c).
 */
export async function refitsRowOf(view: {
  r: CorpusReader;
  task: Doc<'corpusTasks'>;
  lake: string;
}): Promise<RefitsRowFacts> {
  return rowFactsOf(view, await refitStateOf(view.r.ctx, view.task));
}

/**
 * A Chord re-fits item: the row's facts, both outlines whole, the old shore and the mouth's move where
 * recorded, the re-snapped mouth (snapped onto the lake as it stands, the same rule the derivation
 * snapped by), who drew the bay, and what each outline holds.
 */
export async function refitsItemOf(view: LaneViewContext): Promise<RefitsItemFacts> {
  const { r, body } = view;
  const s = await refitStateOf(r.ctx, view.task);
  const facts = rowFactsOf({ task: view.task, lake: body.name }, s);
  const lake = body.polygon as unknown as Outline;
  let refitChord: ChordView | null = facts.chords.refit;
  if (refitChord === null && s.mouth !== null && s.row !== null && s.outcome !== 'stale') {
    const a = snapToOutline(lake, s.mouth.a);
    const b = snapToOutline(lake, s.mouth.b);
    if (a !== null && b !== null) refitChord = chordOf({ a: a.point, b: b.point });
  }
  const contents = await lakeContentsOf(r.ctx, body._id);
  const shore = s.row?.shoreBefore as unknown as Outline | undefined;
  return {
    ...facts,
    chords: { ...facts.chords, refit: refitChord },
    drawnOutline: s.drawn === null ? null : ringsOf(s.drawn),
    refitOutline: s.refit === null ? null : ringsOf(s.refit),
    shoreBefore: shore === undefined ? null : ringsOf(shore),
    mouthMoved: s.row?.mouthMoved ?? null,
    drew: await drewOf(view, s.bay),
    holds: {
      drawn: s.drawn === null ? null : holdsOf(s.drawn, contents),
      refit: s.refit === null ? null : holdsOf(s.refit, contents),
    },
  };
}

/** Who drew the bay and when: its newest drawing row (a create or a redraw), else the bay's own. */
async function drewOf(
  view: LaneViewContext,
  bay: Doc<'waterBodySubAreas'> | null,
): Promise<{ by: CorpusPersonRef | null; at: number }> {
  if (bay === null) return { by: null, at: view.task.filedAt };
  const rows = await view.r.ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'waterBodySubArea').eq('targetId', bay._id))
    .order('desc')
    .take(DREW_SCAN);
  const drawing = rows.find(
    (a) => a.action === 'create_sub_area' || a.action === 'redraw_sub_area',
  );
  const userId = drawing?.actorId ?? bay.createdByUserId;
  const profile = await view.r.profile(userId);
  return {
    by: profile === null ? null : { userId: profile._id, displayName: profile.displayName },
    at: drawing?.createdAt ?? bay.createdAt,
  };
}

/** The lake's points an outline may hold: reports, live landmarks and hazards, each read to a bound. */
type LakeContents = {
  reports: LatLng[];
  reportsCapped: boolean;
  landmarks: LatLng[];
  landmarksCapped: boolean;
  hazards: LatLng[];
  hazardsCapped: boolean;
};

async function lakeContentsOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<LakeContents> {
  const reports = await ctx.db
    .query('reports')
    .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
    .order('desc')
    .take(HOLDS_SCAN + 1);
  const landmarks = await ctx.db
    .query('bodyLandmarks')
    .withIndex('by_water_body_removed', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('removedAt', undefined),
    )
    .take(HOLDS_SCAN + 1);
  const hazards = await ctx.db
    .query('hazards')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(HOLDS_SCAN + 1);
  return {
    reports: reports.slice(0, HOLDS_SCAN).map((x) => x.point),
    reportsCapped: reports.length > HOLDS_SCAN,
    landmarks: landmarks.slice(0, HOLDS_SCAN).map((x) => x.point),
    landmarksCapped: landmarks.length > HOLDS_SCAN,
    hazards: hazards.slice(0, HOLDS_SCAN).map((x) => hazardCenter(x)),
    hazardsCapped: hazards.length > HOLDS_SCAN,
  };
}

/** What an outline holds, counted in memory over the lake's bounded reads, each to {@link ATTACHED_CAP}. */
export function holdsOf(outline: Outline, c: LakeContents): OutlineHolds {
  const box = polygonBBox(outline);
  const count = (points: LatLng[], scanCapped: boolean): CappedCount => {
    let n = 0;
    for (const p of points) {
      if (p.lat < box.minLat || p.lat > box.maxLat || p.lng < box.minLng || p.lng > box.maxLng) {
        continue;
      }
      if (pointInPolygon(p, outline)) n++;
    }
    return { count: Math.min(n, ATTACHED_CAP), capped: scanCapped || n > ATTACHED_CAP };
  };
  return {
    acres: surfaceAreaSqM(outline) / SQM_PER_ACRE,
    reports: count(c.reports, c.reportsCapped),
    landmarks: count(c.landmarks, c.landmarksCapped),
    hazards: count(c.hazards, c.hazardsCapped),
  };
}
