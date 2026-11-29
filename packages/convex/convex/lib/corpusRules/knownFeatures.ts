/**
 * **Known features' rule** (B01-7d, GR44 — GR23's shape): the Corpus rule asked of a known feature
 * (`bodyFeatures`), never of a task — no task row carries the lane. For a viewer and a feature, each of
 * the lane's verbs answers `null` (allowed) or the sentence its write refuses with, and every feature
 * write asks the same function before it writes ({@link assertKnownFeatureVerb}): the demote, the
 * reactivate, and the undo of either.
 *
 * In order, the first that refuses answers:
 *
 * 1. the capability (`corpus.preIce`, in `requireCapability`'s words);
 * 2. the feature's own state — *Demote* only on a feature on the map, *Reactivate* only on a demoted
 *    one (`offers` draws only the one that fits, so a row never carries the other);
 * 3. for *Reactivate* (GR46): the demote that took it off has to have recorded what it cleared (a
 *    demote from before B01-7d recorded nothing, and nothing could be put back as it was); its lake
 *    has to be live; and nothing it cleared may have been promoted to another feature since — the
 *    pattern or the pin it came from (*"This feature's pattern has been promoted again since; demote
 *    that one first."*). A pattern suppressed since refuses too: putting the link back would make a
 *    pattern both suppressed and promoted, which no decision can make.
 *
 * **A row's rule reads less than an item's** (B01-7b's fold, the same trade): a list row asks rules
 * 1–2 and the demote's record (the audit row, small — its member ids are in a snapshot), never the
 * pin, the patterns or the lake, so a page of a hundred stays light. The item and every write ask the
 * whole rule, so the button the inspector draws is the one the write accepts; a row's *Reactivate* is
 * a hint until its item is open.
 *
 * Nothing here says anything about the ice (D3): *on the map* and *off the map* are what the app
 * draws, never a state of a lake.
 */

import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import {
  CORPUS_LANE_VERBS,
  type CorpusCan,
  type CorpusLaneRung,
  type CorpusVerb,
  laneVerbRefusal,
  NOT_THIS_LANE,
  verbLane,
} from '../corpusRules';
import { goneBecause } from '../corpusTasks';

/** *Demote* asked of a feature already off the map. */
export const FEATURE_OFF_MAP = 'This feature is already off the map.';
/** *Reactivate* asked of a feature on the map. */
export const FEATURE_ON_MAP = 'This feature is already on the map.';
/** *Reactivate* of a feature demoted before a demote recorded what it cleared. */
export const FEATURE_DEMOTE_UNRECORDED =
  'This feature came off the map before its demote was recorded in full, so it can’t be put back as it was. Draw it again instead.';
/** *Reactivate* of a feature whose lake was merged away or removed since. */
export const FEATURE_LAKE_GONE = 'This feature’s lake was merged into another or removed.';
/** *Reactivate* of a feature whose pattern was promoted to another feature since (GR46). */
export const FEATURE_PATTERN_REPROMOTED =
  'This feature’s pattern has been promoted again since; demote that one first.';
/** *Reactivate* of a feature whose pin was promoted to another feature since (GR46). */
export const FEATURE_PIN_REPROMOTED =
  'This feature’s pin has been promoted again since; demote that one first.';
/** *Reactivate* of a feature whose pattern was suppressed since. */
export const FEATURE_PATTERN_SUPPRESSED =
  'This feature’s pattern has been suppressed since; unsuppress it first.';

/**
 * **What a demote cleared** (GR46), its audit row's `prev`: the pin whose backlink it cleared, each
 * pattern whose promotion it cleared, and how many members it handed the job that clears their
 * backlinks (`featureMembers.ts`, B01-7d) — their ids in the row's snapshot (`auditSnapshots`,
 * {@link FeatureMembersSnapshot}), so the audit row itself stays small for every reader of the
 * history, and a list's rule can read it. A demote from before the job recorded the members it had
 * cleared itself, in the same shape.
 */
export type DemotePrev = {
  source: Id<'hazards'> | null;
  clusters: Id<'hazardRecurrence'>[];
  members: number;
};

/**
 * What a feature decision's snapshot holds (a pattern's promotion, a demote, a reactivate): the
 * members its job walks, at most one per pin — the pattern's members as it was promoted, handed on.
 */
export type FeatureMembersSnapshot = { members: Id<'hazards'>[] };

/** The rows on a feature read to find the demote that took it off (it is the newest while demoted). */
const DEMOTE_READ = 5;

/** A demote row's `prev`, or `null` for a row from before B01-7d (it recorded `priorActive` alone). */
export function demotePrevOf(row: Pick<Doc<'moderationActions'>, 'metadata'>): DemotePrev | null {
  const prev = (row.metadata as { prev?: Partial<DemotePrev> } | undefined)?.prev;
  if (prev === undefined || !Array.isArray(prev.clusters) || typeof prev.members !== 'number') {
    return null;
  }
  return { source: prev.source ?? null, clusters: prev.clusters, members: prev.members };
}

/**
 * The demote that took `featureId` off the map — the newest `demote_body_feature` on it — and what it
 * recorded; `null` when there is none on file (a feature written off the map by hand).
 */
export async function latestDemoteOf(
  ctx: QueryCtx,
  featureId: Id<'bodyFeatures'>,
): Promise<{ row: Doc<'moderationActions'>; prev: DemotePrev | null } | null> {
  const rows = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'bodyFeature').eq('targetId', featureId))
    .order('desc')
    .take(DEMOTE_READ);
  const row = rows.find((a) => a.action === 'demote_body_feature');
  return row === undefined ? null : { row, prev: demotePrevOf(row) };
}

/**
 * Whether what a demote cleared has been taken since (GR46), from the rows as they stand: a pattern
 * promoted to another feature or suppressed, or the pin promoted to another feature — `null` when all
 * of it is still free. A pattern or pin gone has nothing to take. Pure, so the rule and the undo's
 * offer (which reads through its own budget) ask one function.
 */
export function takenSinceRefusalOf(
  featureId: Id<'bodyFeatures'>,
  pin: Pick<Doc<'hazards'>, 'promotedToFeatureId'> | null,
  clusters: readonly (Pick<
    Doc<'hazardRecurrence'>,
    'promotedToFeatureId' | 'suppressedAt'
  > | null)[],
): string | null {
  for (const cluster of clusters) {
    if (cluster === null) continue;
    if (cluster.promotedToFeatureId !== undefined && cluster.promotedToFeatureId !== featureId) {
      return FEATURE_PATTERN_REPROMOTED;
    }
    if (cluster.suppressedAt !== undefined) return FEATURE_PATTERN_SUPPRESSED;
  }
  if (pin?.promotedToFeatureId !== undefined && pin.promotedToFeatureId !== featureId) {
    return FEATURE_PIN_REPROMOTED;
  }
  return null;
}

/**
 * {@link takenSinceRefusalOf} over the rows `prev` names, read here: the pin and each pattern (a
 * feature carries one pattern by construction; at most a handful).
 */
export async function takenSinceRefusal(
  ctx: QueryCtx,
  featureId: Id<'bodyFeatures'>,
  prev: DemotePrev,
): Promise<string | null> {
  const clusters = [];
  for (const id of prev.clusters) clusters.push(await ctx.db.get(id));
  const pin = prev.source === null ? null : await ctx.db.get(prev.source);
  return takenSinceRefusalOf(featureId, pin, clusters);
}

/**
 * *Reactivate*'s refusal past the state (rule 3), from the rows as they stand: the demote's record,
 * the lake, then what the demote cleared. Pure, as {@link takenSinceRefusalOf}.
 */
export function reactivateRefusalOf(
  featureId: Id<'bodyFeatures'>,
  prev: DemotePrev | null,
  body: Parameters<typeof goneBecause>[0],
  pin: Pick<Doc<'hazards'>, 'promotedToFeatureId'> | null,
  clusters: readonly (Pick<
    Doc<'hazardRecurrence'>,
    'promotedToFeatureId' | 'suppressedAt'
  > | null)[],
): string | null {
  if (prev === null) return FEATURE_DEMOTE_UNRECORDED;
  if (goneBecause(body) !== null) return FEATURE_LAKE_GONE;
  return takenSinceRefusalOf(featureId, pin, clusters);
}

/** How much of the rule to read: a list row's (rules 1–2 and the demote's record) or the whole. */
export type KnownFeatureRuleDepth = 'row' | 'whole';

/** The feature's own refusals (rules 2–3), read once a feature. */
async function knownFeatureRefusals(
  ctx: QueryCtx,
  feature: Doc<'bodyFeatures'>,
  depth: KnownFeatureRuleDepth,
): Promise<CorpusLaneRung> {
  let reactivate: string | null = null;
  if (!feature.active) {
    const demote = await latestDemoteOf(ctx, feature._id);
    if (demote === null || demote.prev === null) {
      reactivate = FEATURE_DEMOTE_UNRECORDED;
    } else if (depth === 'whole') {
      const body = await ctx.db.get(feature.waterBodyId);
      reactivate =
        goneBecause(body) !== null
          ? FEATURE_LAKE_GONE
          : await takenSinceRefusal(ctx, feature._id, demote.prev);
    }
  }
  return {
    refusal: (verb) => {
      if (verb === 'demoteFeature') return feature.active ? null : FEATURE_OFF_MAP;
      if (verb === 'reactivateFeature') return feature.active ? FEATURE_ON_MAP : reactivate;
      return null;
    },
    // A feature on the map draws *Demote*; one off it, *Reactivate* — never both.
    offers: (verb) => (verb === 'demoteFeature' ? feature.active : !feature.active),
  };
}

/** A known feature's `can`: the verb that fits its state, `null` or the write's refusal. */
export async function knownFeatureCan(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  feature: Doc<'bodyFeatures'>,
  depth: KnownFeatureRuleDepth = 'whole',
): Promise<CorpusCan> {
  const rest = await knownFeatureRefusals(ctx, feature, depth);
  const can: CorpusCan = {};
  for (const verb of CORPUS_LANE_VERBS.knownFeatures) {
    if (rest.offers !== undefined && !rest.offers(verb)) continue;
    can[verb] = laneVerbRefusal(viewer, rest, verb);
  }
  return can;
}

/** The rule's whole answer for one verb, drawn or not: another lane's verb first, then the feature's. */
export async function knownFeatureVerbRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  feature: Doc<'bodyFeatures'>,
  verb: CorpusVerb,
): Promise<string | null> {
  const lane = verbLane(verb);
  if (lane !== 'knownFeatures') return NOT_THIS_LANE[lane];
  return laneVerbRefusal(viewer, await knownFeatureRefusals(ctx, feature, 'whole'), verb);
}

/** The write's side: refuse `verb` on the feature in the rule's words (a `ConvexError`, for a toast). */
export async function assertKnownFeatureVerb(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  feature: Doc<'bodyFeatures'>,
  verb: CorpusVerb,
): Promise<void> {
  const refused = await knownFeatureVerbRefusal(ctx, viewer, feature, verb);
  if (refused !== null) throw new ConvexError(refused);
}
