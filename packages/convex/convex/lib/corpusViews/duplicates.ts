/**
 * **The Duplicates lane's rows and items** (B01-7b, D320), behind `lib/corpusTaskViews.ts`' switch: a
 * pair (A, the task's body; B, its paired body), a solo `duplicate-candidate` (no live partner:
 * *Looks right* only), or a *Catalog twice* (`same-source-duplicate`: what the merge folded in).
 *
 * **A row reads the partner's library row, never its body** (GR5): a partner can be a large lake,
 * and a page of rows reading partners whole would pass a query's bytes. So a row's B carries what
 * the library row does — name, states, class, acres, reports — and no catalog tag (`source`,
 * `externalId`: `null`) or town (its place is its states); its *Overlap* is A's own flag evidence
 * (`null` where only B's flag recorded it); and its *What differs* reads only the fields both library
 * rows carry (name, states, class, acres). **Only the item reads both bodies**: B's catalog tag and
 * town, the overlap from either flag, every compared field, *Kept either way* and what is attached to
 * B. Nothing here says or implies anything about the ice (D3).
 */

import {
  type ClaimSource,
  type DedupReason,
  PAIR_FIELDS,
  type PairFacts,
  type PairField,
  pairDifferences,
  pairWhy,
  SCOPE_ALL,
  SQM_PER_ACRE,
  type WaterBodyClass,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusCan } from '../corpusRules';
import { pairEvidenceOf } from '../corpusTaskKinds/pairs';
import { reasonOfTask } from '../corpusTasks';
import { MERGE_TOO_BIG, mergeLoadOf } from '../mergeLoad';
import { type AttachedView, acresOf, attachedOf, type LaneViewContext, placeOf } from './shared';

/** One side of a pair, as a row draws it: the body's (A) or its partner's library row (B). */
export type PairSide = {
  id: Id<'waterBodies'>;
  name: string;
  /** A's lead town with its state; a row's B: its states (the library row carries no town). */
  place: string;
  cls: WaterBodyClass;
  acres: number | null;
  /** The catalog it arrived from; `null` on a row's B (the library row doesn't carry it). */
  source: Doc<'waterBodies'>['source'] | null;
  /** Its id in that catalog; `null` on a row's B, and for a skater's drawing. */
  externalId: string | null;
  /** The library row's report count (`{ 0, false }` before the library has a row). */
  reports: { count: number; capped: boolean };
};

/** A Duplicates row's own facts (the frame adds the task, the body, `can` and the lock). */
export type DuplicatesRowFacts = {
  lane: 'duplicates';
  shape: 'pair' | 'solo' | 'sameSource';
  a: PairSide;
  /** `null`: a solo or a *Catalog twice* task. */
  b: PairSide | null;
  /** The overlap (IoU, 0–1) as the flag measured it (`dedupEvidence`); `null` where none did. */
  overlap: number | null;
  /** Core's `pairDifferences`, in board order (a row: the fields both library rows carry). */
  differs: PairField[];
};

/** A Duplicates item's own facts: the row's, and what its inspector adds. */
export type DuplicatesItemFacts = DuplicatesRowFacts & {
  /** *Why they are one body*: the stored reason and core's `pairWhy` words. */
  why: { reason: DedupReason | null; words: string };
  /** *Side by side*: each compared field, both sides' words, and whether they differ. */
  sideBySide: { field: PairField; a: string; b: string; differs: boolean }[];
  /** *Kept either way*, from the merge's own rule (`mergedModeratorLists`). */
  keptEitherWay: string[];
  /** *Catalog twice*: what the merge folded in; `null` before the campaign that records it. */
  absorbed: { source: ClaimSource; externalId: string; acres: number | null }[] | null;
  /** What is attached to B (A's is the item's own `attached`); `null` without a partner. */
  attachedB: AttachedView | null;
};

type LibraryRow = Doc<'bodyLibraryRows'>;

/** A body's library row (scope *All*), or `null` before the library has one. One small row. */
async function libraryRowOf(ctx: QueryCtx, id: Id<'waterBodies'>): Promise<LibraryRow | null> {
  return ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
    .first();
}

const reportsOf = (row: LibraryRow | null) => ({
  count: row?.reports ?? 0,
  capped: row?.reportsCapped ?? false,
});

/** A side from the body itself (A, and the item's B). */
function sideOfBody(body: Doc<'waterBodies'>, place: string, row: LibraryRow | null): PairSide {
  return {
    id: body._id,
    name: body.name,
    place,
    cls: body.type,
    acres: acresOf(body.surfaceAreaSqM),
    source: body.source,
    externalId: body.source === 'user' ? null : (body.externalId ?? null),
    reports: reportsOf(row),
  };
}

/** A row's B, from the partner's library row alone (GR5); the bare id when it has none yet. */
function sideOfRow(id: Id<'waterBodies'>, row: LibraryRow | null): PairSide {
  return {
    id,
    name: row?.name ?? '',
    place: (row?.states ?? []).join(', '),
    cls: row?.bodyClass ?? 'unclassified',
    acres: row?.areaSqM !== undefined ? row.areaSqM / SQM_PER_ACRE : null,
    source: null,
    externalId: null,
    reports: reportsOf(row),
  };
}

/** What both library rows carry, as the comparison reads it: name, states, class and area. */
function rowFacts(name: string, cls: string, states: readonly string[], sqM: number | undefined) {
  return {
    name,
    type: cls,
    // Neither row carries a catalog tag: one value both sides share, so it never differs here.
    source: '',
    states,
    ...(sqM !== undefined ? { surfaceAreaSqM: sqM } : {}),
  } satisfies PairFacts;
}

/** Every compared fact of a body (the item's). */
function bodyFacts(body: Doc<'waterBodies'>, place: string): PairFacts {
  return {
    name: body.name,
    type: body.type,
    source: body.source,
    ...(body.externalId !== undefined && body.source !== 'user'
      ? { externalId: body.externalId }
      : {}),
    place,
    states: body.states ?? [],
    ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
    bbox: body.bbox,
  };
}

/** The task's shape: a pair, or a reason task by its reason. */
function shapeOf(task: Doc<'corpusTasks'>): DuplicatesRowFacts['shape'] {
  if (task.kind === 'pair') return 'pair';
  return reasonOfTask(task) === 'same-source-duplicate' ? 'sameSource' : 'solo';
}

/** A pair task's other body id; `null` for a reason task. */
const partnerIdOf = (task: Doc<'corpusTasks'>) =>
  task.kind === 'pair' ? (task.pairedWaterBodyId ?? null) : null;

/** A Duplicates row: A from the body, B from its library row (GR5). */
export async function duplicatesRowOf(view: LaneViewContext): Promise<DuplicatesRowFacts> {
  const { r, task, body, geo } = view;
  const aRow = await libraryRowOf(r.ctx, body._id);
  const a = sideOfBody(body, placeOf(body, geo), aRow);
  const bId = partnerIdOf(task);
  if (bId === null) {
    return { lane: 'duplicates', shape: shapeOf(task), a, b: null, overlap: null, differs: [] };
  }
  const bRow = await libraryRowOf(r.ctx, bId);
  const b = sideOfRow(bId, bRow);
  const own = (body.dedupEvidence ?? []).find((e) => e.otherId === bId);
  const differs =
    bRow === null
      ? []
      : pairDifferences(
          rowFacts(body.name, body.type, body.states ?? [], body.surfaceAreaSqM),
          rowFacts(bRow.name, bRow.bodyClass, bRow.states, bRow.areaSqM),
        );
  return {
    lane: 'duplicates',
    shape: 'pair',
    a,
    b,
    overlap: own?.iou ?? null,
    differs,
  };
}

/** The catalog tag a side's words say. */
const SOURCE_WORDS: Readonly<Record<Doc<'waterBodies'>['source'], string>> = {
  osm: 'OSM',
  nhd: 'NHD',
  '3dhp': '3DHP',
  user: 'Drawn',
};

/** One compared field's words for one side (invented, for the copy pass). */
function fieldWords(field: PairField, facts: PairFacts, body: Doc<'waterBodies'>): string {
  switch (field) {
    case 'name':
      return facts.name.trim() || 'Unnamed';
    case 'source':
      return SOURCE_WORDS[body.source];
    case 'externalId':
      return facts.externalId ?? '—';
    case 'place':
      return facts.place || '—';
    case 'states':
      return (facts.states ?? []).join(', ') || '—';
    case 'cls':
      return facts.type;
    case 'acres': {
      const acres = acresOf(facts.surfaceAreaSqM);
      return acres === null ? '—' : Math.round(acres).toLocaleString('en-US');
    }
    case 'outline':
      return `Drawn by ${SOURCE_WORDS[body.geometrySource ?? body.source]}`;
  }
}

/**
 * *Kept either way*: what a merge keeps whichever body survives (invented words, from the merge's
 * own union rule): both bodies' states, the reports and bays of each, and their moderators' aliases,
 * pinned towns and links.
 */
function keptEitherWayOf(a: Doc<'waterBodies'>, b: Doc<'waterBodies'>): string[] {
  const kept: string[] = [];
  const states = [...new Set([...(a.states ?? []), ...(b.states ?? [])])];
  if (states.length > 1) kept.push(`Both states, ${states.join(' and ')}`);
  kept.push('The reports, bays and landmarks of both');
  const aliases = (a.moderatorAliases?.length ?? 0) + (b.moderatorAliases?.length ?? 0);
  if (aliases > 0) kept.push('The moderators’ aliases of both');
  const pins = (a.moderatorTownKeys?.length ?? 0) + (b.moderatorTownKeys?.length ?? 0);
  if (pins > 0) kept.push('The towns pinned on both');
  const links = (a.referenceLinks?.length ?? 0) + (b.referenceLinks?.length ?? 0);
  if (links > 0) kept.push('The reference links of both');
  return kept;
}

/** A Duplicates item: the row's facts, recomputed from both bodies, and what its inspector adds. */
export async function duplicatesItemOf(view: LaneViewContext): Promise<DuplicatesItemFacts> {
  const { r, task, body, geo } = view;
  const row = await duplicatesRowOf(view);
  const absorbed =
    body.absorbedFeatures === undefined
      ? null
      : body.absorbedFeatures.map((f) => ({
          source: f.source,
          externalId: f.externalId,
          acres: acresOf(f.areaSqM),
        }));
  const bId = partnerIdOf(task);
  const partner = bId === null ? null : await r.body(bId);
  if (row.b === null || partner === null) {
    return {
      ...row,
      why: { reason: null, words: '' },
      sideBySide: [],
      keptEitherWay: [],
      absorbed: row.shape === 'sameSource' ? absorbed : null,
      attachedB: null,
    };
  }
  const aPlace = placeOf(body, geo);
  const bPlace = placeOf(partner, await r.geo(partner._id));
  const aFacts = bodyFacts(body, aPlace);
  const bFacts = bodyFacts(partner, bPlace);
  const differs = pairDifferences(aFacts, bFacts);
  const evidence = pairEvidenceOf(body, partner);
  return {
    ...row,
    b: sideOfBody(partner, bPlace, await libraryRowOf(r.ctx, partner._id)),
    overlap: evidence.iou,
    differs,
    why: { reason: evidence.reason, words: pairWhy(evidence, aFacts, bFacts) },
    sideBySide: PAIR_FIELDS.map((field) => ({
      field,
      a: fieldWords(field, aFacts, body),
      b: fieldWords(field, bFacts, partner),
      differs: differs.includes(field),
    })),
    keptEitherWay: keptEitherWayOf(body, partner),
    absorbed: null,
    attachedB: await attachedOf(r.ctx, partner._id),
  };
}

/**
 * **An item's `can`, with each merge weighed** (B01-7b, the founder's ruling on merges past one
 * transaction): the rung leaves the merge's weight to the write (`assertMergeFits`), so a row stays a
 * few small reads; an item is one task, so it asks `mergeLoadOf` for each merge `can` allows —
 * *Keep A* merges B into A, *Keep B* A into B — and a merge too heavy for one transaction (a lake as
 * large as Winnipesaukee or Champlain) is the write's own sentence, never a button the write refuses.
 * `bayParents` weighs each fold the same way.
 */
export async function weighedPairCan(
  view: Pick<LaneViewContext, 'r' | 'task' | 'body'>,
  can: CorpusCan,
): Promise<CorpusCan> {
  const { r, task, body } = view;
  const bId = partnerIdOf(task);
  if (bId === null || (can.keepA !== null && can.keepB !== null)) return can;
  const partner = await r.body(bId);
  if (partner === null) return can;
  const out: CorpusCan = { ...can };
  if (can.keepA === null && (await mergeLoadOf(r.ctx, partner, body)).tooBig) {
    out.keepA = MERGE_TOO_BIG;
  }
  if (can.keepB === null && (await mergeLoadOf(r.ctx, body, partner)).tooBig) {
    out.keepB = MERGE_TOO_BIG;
  }
  return out;
}
