/**
 * **Per-row `can` for the Corpus tasks: one rule shared by read and write** (B01-7a), in
 * `lib/inboxRules.ts`' shape. For a viewer and a task, each verb its lane draws answers `null`
 * (allowed) or the sentence its write refuses with — and every Corpus write asks the same function
 * before it writes ({@link assertCorpusVerb}), so a lever is never drawn that its write refuses
 * (D217), and a refusal that comes anyway is the server's sentence for a toast (D268).
 *
 * In order, the first that refuses answers:
 *
 * 1. **The capability** (D217) — the verb's ({@link CORPUS_VERB_CAPABILITY}), in `requireCapability`'s
 *    words: a decision that changes the body needs that change's own capability; one that changes
 *    nothing but the queue needs `corpus.intake`. A verb may need two (B01-7b: a fold is a merge
 *    *and* a new bay or landmark), each required, the first missing named.
 * 2. **The lock** (D283) — a task someone decided (*Decided by Sarah · renamed*), or one that left
 *    with no decision (its question went away): the writer's own `taskLockRefusal`, the sentence
 *    `taskToDecide` throws, so the read and the write can't word it apart.
 * 3. **The subject changed under it** — an open task whose body is gone, merged away or removed, in
 *    the writer's words for a task that left for that reason (`TASK_LEFT`); then, for a write that
 *    says what its lever was drawn against ({@link Drawn}: the name or class it showed, the task's
 *    evidence), a body that moved since ({@link drawnRefusal}, Co38, Co40). The read has nothing
 *    drawn to compare, so its `can` never says it.
 * 4. **The verb's own precondition** — the lane's rung (`LANE_RUNGS`), read once a task: for the two
 *    7a lanes from the body's stored facts (*Pick* needs a catalog name to pick that isn't the one
 *    shown); for B01-7b's lanes from their own files (`lib/corpusRules/duplicates.ts`, `bays.ts`),
 *    which may read the pair's partner or the bay's holders, and may leave a verb undrawn.
 *
 * A verb absent from {@link CorpusCan} is not the task's lane's (never drawn); asked of the write, it
 * is refused first, before the capability, since no capability makes it this lane's. What a write's
 * argument names (which name, which class) is checked by the write after the rule
 * ({@link namePickRefusal}): the read has no argument to check.
 */

import {
  type Capability,
  type CorpusTaskLane,
  type CorpusTaskRowLane,
  PASS_NOT_LEFT_HIDDEN,
  type WaterBodyClass,
  waterBodyClassLabel,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { baysRung } from './corpusRules/bays';
import { duplicatesRung } from './corpusRules/duplicates';
import { promotionRung, promotionTaskRung, reopenRefusal } from './corpusRules/promotion';
import { recurrenceRung, recurrenceTaskRung } from './corpusRules/recurrence';
import { refitsRung, refitsRungOf } from './corpusRules/refits';
import { evidenceOf, goneBecause, reasonOfTask, TASK_LEFT, taskLockRefusal } from './corpusTasks';
import { capabilityRefusal } from './inboxRules';

/**
 * Every lane's verbs: 7a's four, then B01-7b's Duplicates and Orphan bays. `foldIntoBay` folds an
 * orphan bay into a bay its lake already holds (D323), drawn only where the lake holds one. B01-7c's
 * Chord re-fits draws by its review (GR22: `takeRefit` / `keepAsDrawn` on a kept review, `keepRefit`
 * on a refitted one, `keepReclip` on a stale mouth, `keepAsIs` on a review with no side row — the rung's
 * `offers` says which), and Place names its four, asked of a place name, never a task
 * (`lib/corpusRules/placeNames.ts`). B01-7d's Pre-Season Pass adds Recurrence's four (`unsuppressPattern`
 * drawn on the Suppressed tab alone, `recompute` *Recompute this lake*), Promotion candidates' two and
 * Known features' two — the last asked of a feature, never a task (`lib/corpusRules/knownFeatures.ts`).
 * The Contested lane adds its own (`keepContested`, `reclassContested`, `setDormant`, `remove`).
 */
export type CorpusVerb =
  | 'pickName'
  | 'keepName'
  | 'setClass'
  | 'keepClass'
  | 'keepA'
  | 'keepB'
  | 'notDuplicates'
  | 'looksRight'
  | 'makeBay'
  | 'bayToLandmark'
  | 'notABay'
  | 'foldIntoBay'
  | 'takeRefit'
  | 'keepAsDrawn'
  | 'keepRefit'
  | 'keepReclip'
  | 'keepAsIs'
  | 'setLake'
  | 'dismissPlaceName'
  | 'reopenPlaceName'
  | 'setSpellings'
  | 'promotePattern'
  | 'suppressPattern'
  | 'unsuppressPattern'
  | 'recompute'
  | 'promoteCandidate'
  | 'leaveHidden'
  | 'reopenCandidate'
  | 'demoteFeature'
  | 'reactivateFeature';

/** `null`: allowed. A sentence: the write's own refusal. A verb absent: not this lane's. */
export type CorpusCan = Partial<Record<CorpusVerb, string | null>>;

/** Each lane's verbs, in the order its handler draws them. */
export const CORPUS_LANE_VERBS = {
  duplicates: ['keepA', 'keepB', 'notDuplicates', 'looksRight'],
  nameConflicts: ['pickName', 'keepName'],
  classConflicts: ['setClass', 'keepClass'],
  orphanBays: ['makeBay', 'bayToLandmark', 'notABay', 'foldIntoBay'],
  chordRefits: ['takeRefit', 'keepAsDrawn', 'keepRefit', 'keepReclip', 'keepAsIs'],
  placeNames: ['setLake', 'dismissPlaceName', 'reopenPlaceName', 'setSpellings'],
  recurrence: ['promotePattern', 'suppressPattern', 'unsuppressPattern', 'recompute'],
  promotion: ['promoteCandidate', 'leaveHidden', 'reopenCandidate'],
  knownFeatures: ['demoteFeature', 'reactivateFeature'],
} as const satisfies Record<CorpusTaskLane, readonly CorpusVerb[]>;

/** One lane's verbs (`CorpusLaneVerb<'nameConflicts'>` is `'pickName' | 'keepName'`). */
export type CorpusLaneVerb<L extends CorpusTaskLane> = (typeof CORPUS_LANE_VERBS)[L][number];

/**
 * What each verb needs (D217): a change to the body takes that change's own capability — the one
 * `setWaterBodyName` and `setClass` gate on — and a *Keep*, which changes nothing but the queue,
 * takes `corpus.intake`. A merge takes `corpus.duplicates`; a fold that also creates a bay or a
 * landmark takes that write's own capability too (B01-7b: a list, every one required). Each Corpus
 * write gates on the same capabilities, one literal `requireCapability` each, so the capability
 * guard sees them.
 */
export const CORPUS_VERB_CAPABILITY = {
  pickName: 'body.identity',
  keepName: 'corpus.intake',
  setClass: 'body.identity',
  keepClass: 'corpus.intake',
  keepA: 'corpus.duplicates',
  keepB: 'corpus.duplicates',
  notDuplicates: 'corpus.duplicates',
  looksRight: 'corpus.intake',
  makeBay: ['corpus.duplicates', 'body.shape'],
  bayToLandmark: ['corpus.duplicates', 'body.places'],
  notABay: 'body.identity',
  // The merge alone (D323): no bay or landmark is created.
  foldIntoBay: 'corpus.duplicates',
  // A re-fit's every end writes the bay's outline or mouth through `rederiveSubArea` (B01-7c).
  takeRefit: 'body.shape',
  keepAsDrawn: 'body.shape',
  keepRefit: 'body.shape',
  keepReclip: 'body.shape',
  keepAsIs: 'body.shape',
  setLake: 'corpus.placeNames',
  dismissPlaceName: 'corpus.placeNames',
  reopenPlaceName: 'corpus.placeNames',
  setSpellings: 'corpus.placeNames',
  // The Pre-Season Pass's every verb (B01-7d, GR45): moderators, as the old editor's were.
  promotePattern: 'corpus.preIce',
  suppressPattern: 'corpus.preIce',
  unsuppressPattern: 'corpus.preIce',
  recompute: 'corpus.preIce',
  promoteCandidate: 'corpus.preIce',
  leaveHidden: 'corpus.preIce',
  reopenCandidate: 'corpus.preIce',
  demoteFeature: 'corpus.preIce',
  reactivateFeature: 'corpus.preIce',
} as const satisfies Record<CorpusVerb, Capability | readonly Capability[]>;

/** The capabilities a verb needs, in order: the first missing is the one its refusal names. */
export function verbCapabilities(verb: CorpusVerb): readonly Capability[] {
  const needs: Capability | readonly Capability[] = CORPUS_VERB_CAPABILITY[verb];
  return typeof needs === 'string' ? [needs] : needs;
}

/** The lane each verb belongs to. */
const VERB_LANE: Record<CorpusVerb, CorpusTaskLane> = {
  pickName: 'nameConflicts',
  keepName: 'nameConflicts',
  setClass: 'classConflicts',
  keepClass: 'classConflicts',
  keepA: 'duplicates',
  keepB: 'duplicates',
  notDuplicates: 'duplicates',
  looksRight: 'duplicates',
  makeBay: 'orphanBays',
  bayToLandmark: 'orphanBays',
  notABay: 'orphanBays',
  foldIntoBay: 'orphanBays',
  takeRefit: 'chordRefits',
  keepAsDrawn: 'chordRefits',
  keepRefit: 'chordRefits',
  keepReclip: 'chordRefits',
  keepAsIs: 'chordRefits',
  setLake: 'placeNames',
  dismissPlaceName: 'placeNames',
  reopenPlaceName: 'placeNames',
  setSpellings: 'placeNames',
  promotePattern: 'recurrence',
  suppressPattern: 'recurrence',
  unsuppressPattern: 'recurrence',
  recompute: 'recurrence',
  promoteCandidate: 'promotion',
  leaveHidden: 'promotion',
  reopenCandidate: 'promotion',
  demoteFeature: 'knownFeatures',
  reactivateFeature: 'knownFeatures',
};

/** The lane `verb` belongs to. */
export function verbLane(verb: CorpusVerb): CorpusTaskLane {
  return VERB_LANE[verb];
}

/** A write asked of a task in another lane (a client's mistake; never drawn). */
export const NOT_THIS_LANE: Record<CorpusTaskLane, string> = {
  duplicates: 'This task isn’t a duplicate.',
  nameConflicts: 'This task isn’t a name conflict.',
  classConflicts: 'This task isn’t a class conflict.',
  orphanBays: 'This task isn’t an orphan bay.',
  chordRefits: 'This task isn’t a chord re-fit.',
  placeNames: 'This isn’t a place name.',
  recurrence: 'This task isn’t a recurrence pattern.',
  promotion: 'This task isn’t a promotion candidate.',
  knownFeatures: 'This isn’t a known feature.',
};

/**
 * A lane's own rung (rule 4), read once a task: each verb's precondition, and — where a lane draws a
 * verb only sometimes (the fold into an existing bay, only where the lake already holds a bay) — whether it is drawn at
 * all. A verb not drawn is absent from `can`; asked of the write anyway, `refusal` answers it.
 */
export type CorpusLaneRung = {
  /** The verb's precondition: `null` allowed, or the write's sentence. */
  refusal: (verb: CorpusVerb) => string | null;
  /** Whether `verb` is drawn on this task; every verb of the lane when absent. */
  offers?: (verb: CorpusVerb) => boolean;
};

/** A lane's rung, from the task and its live body (the lock and a gone body are answered before). */
export type CorpusLaneRungOf = (
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'>,
) => Promise<CorpusLaneRung>;
/** *Pick* on a body no catalog gives another name. */
export const NO_OTHER_NAME = 'No catalog gives this body another name to show.';
/** A pick that isn't one of the catalogs' names for the body. */
export const NOT_A_CATALOG_NAME = 'That name isn’t one the catalogs give this body.';
/** A pick of the name already shown: that is *Keep*. */
export const ALREADY_SHOWN = 'That name is the one shown now; keep it instead.';

/** The case- and space-insensitive key two spellings are the same name by (`nameClaims`' rule). */
const nameKey = (value: string) => value.trim().toLowerCase();

/** The catalogs' names for the body (never a moderator's own claim). */
const catalogNames = (body: Doc<'waterBodies'>) =>
  (body.nameClaims ?? []).filter((c) => c.source !== 'user');

/** Rule 4 for the two 7a lanes: the verb's own precondition, from the body's stored facts. */
function preconditionRefusal(verb: CorpusVerb, body: Doc<'waterBodies'>): string | null {
  if (verb !== 'pickName') return null;
  const shown = nameKey(body.name);
  return catalogNames(body).some((c) => nameKey(c.value) !== shown) ? null : NO_OTHER_NAME;
}

/** The 7a lanes' rung: the body's stored facts, read already. */
const storedFactsRung: CorpusLaneRungOf = async (_ctx, _task, body) => ({
  refusal: (verb) => preconditionRefusal(verb, body),
});

/**
 * Each task lane's rung (rule 4): B01-7b's, B01-7c's and B01-7d's lanes' in their own files. Place
 * names and Known features have none: no task row carries either (GR23, GR44), and each rule is asked
 * of its own row (`lib/corpusRules/placeNames.ts`, `knownFeatures.ts`).
 */
const LANE_RUNGS: Record<CorpusTaskRowLane, CorpusLaneRungOf> = {
  duplicates: duplicatesRung,
  nameConflicts: storedFactsRung,
  classConflicts: storedFactsRung,
  orphanBays: baysRung,
  chordRefits: refitsRung,
  recurrence: recurrenceRung,
  promotion: promotionRung,
};

/**
 * Rules 2–4, which are the same for every verb of a lane: the lock, the body gone, merged or
 * removed, then the lane's rung per verb. The lock reads the decider's profile (one row) when the
 * task is decided; the 7a lanes read nothing else (B01-7b's rungs say what they read).
 */
async function taskRefusals(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
  drawn?: Drawn,
): Promise<CorpusLaneRung> {
  return withReopen(ctx, task, await lockedOrRung(ctx, task, body, drawn), body);
}

/**
 * Rules 2–4 for every verb but *Reopen*, in one order: the lock (*Decided by …*), the lake's
 * standing, what the write's lever was drawn against (`drawn`, a write's only), the lane's rung — so
 * a person who lost a race is told who decided, and one whose body moved is told what moved, before
 * any precondition that move may have broken (item 4 of the 2026-11-30 follow-ups).
 */
async function lockedOrRung(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
  drawn?: Drawn,
): Promise<CorpusLaneRung> {
  const locked = await taskLockRefusal(ctx, task);
  if (locked !== null) return { refusal: () => locked };
  const gone = goneBecause(body);
  if (gone !== null || body === null) return { refusal: () => TASK_LEFT[gone ?? 'deleted'] };
  const moved = drawn === undefined ? null : drawnRefusal(task, body, drawn);
  if (moved !== null) return { refusal: () => moved };
  return LANE_RUNGS[task.lane](ctx, task, body);
}

/**
 * **Promotion candidates' *Reopen*** (`reopenCandidate`, B01-7d): a decision on a task already
 * decided, so the lock doesn't answer it — `reopenRefusal` does, the rule `reopenCorpusTask` asks
 * (the pin left hidden by the current pass, still waiting). Offered only on a task left hidden: an
 * open task has nothing to reopen, and a promotion's way back is its undo (the demote).
 */
async function withReopen(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  rest: CorpusLaneRung,
  /** The lake, when the caller read it (the item, a write); a row's rule reads its library row. */
  lake?: Doc<'waterBodies'> | null,
): Promise<CorpusLaneRung> {
  if (task.lane !== 'promotion') return rest;
  const leftHidden = task.status === 'decided' && task.decision === 'left_hidden';
  const reopen = leftHidden ? await reopenRefusal(ctx, task, lake) : PASS_NOT_LEFT_HIDDEN;
  return {
    refusal: (verb) => (verb === 'reopenCandidate' ? reopen : rest.refusal(verb)),
    offers: (verb) => (verb === 'reopenCandidate' ? leftHidden : (rest.offers?.(verb) ?? true)),
  };
}

/**
 * Rule 1 — each capability the verb needs, the first missing named — then the task's own rungs.
 * Exported for Place names' rule (`lib/corpusRules/placeNames.ts`), which asks a place name the same
 * way.
 */
export function laneVerbRefusal(
  viewer: Doc<'profiles'>,
  rest: CorpusLaneRung,
  verb: CorpusVerb,
): string | null {
  for (const capability of verbCapabilities(verb)) {
    const refused = capabilityRefusal(viewer, capability);
    if (refused !== null) return refused;
  }
  return rest.refusal(verb);
}

/**
 * The task's `can`: every verb its lane draws, each `null` or the write's refusal — in one order:
 * capability (D217) → the lock (D283: decided, or left) → the body merged away or removed → the
 * verb's preconditions. `body` is the task's, read by the caller (`null`: gone). It reads the
 * decider's profile for a decided task's lock, and nothing else.
 */
export async function corpusCan(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
): Promise<CorpusCan> {
  return canOf(viewer, task, await taskRefusals(ctx, task, body));
}

/**
 * A Chord re-fits task's `can` from its lake's standing alone (`gone`: merged, removed, deleted, or
 * `null` for a live lake) — the same rules in the same order as {@link corpusCan}, for a row that
 * reads its lake's library row rather than its outline (B01-7c): the re-fits rung reads the bay and
 * its side row, never the lake.
 */
export async function refitCanByStanding(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  gone: ReturnType<typeof goneBecause>,
): Promise<CorpusCan> {
  const locked = await taskLockRefusal(ctx, task);
  const rest: CorpusLaneRung =
    locked !== null
      ? { refusal: () => locked }
      : gone !== null
        ? { refusal: () => TASK_LEFT[gone] }
        : await refitsRungOf(ctx, task);
  return canOf(viewer, task, rest);
}

/**
 * A Recurrence or Promotion candidates task's `can` from its lake's standing alone (`gone`, or `null`
 * for a live lake) — the same rules in the same order as {@link corpusCan}, for a row that reads its
 * lake's library row rather than the lake (B01-7d: a page of pass tasks spans many lakes, each up to
 * ~1 MiB whole). The pass rungs read the pattern or pin and the pass, never the lake.
 */
export async function passCanByStanding(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'> & { lane: 'recurrence' | 'promotion' },
  gone: ReturnType<typeof goneBecause>,
): Promise<CorpusCan> {
  const locked = await taskLockRefusal(ctx, task);
  const rest: CorpusLaneRung =
    locked !== null
      ? { refusal: () => locked }
      : gone !== null
        ? { refusal: () => TASK_LEFT[gone] }
        : task.lane === 'recurrence'
          ? await recurrenceTaskRung(ctx, task)
          : await promotionTaskRung(ctx, task);
  return canOf(viewer, task, await withReopen(ctx, task, rest));
}

/** Every verb the task's lane draws, each `null` or its refusal, from rules 2–4 already asked. */
function canOf(viewer: Doc<'profiles'>, task: Doc<'corpusTasks'>, rest: CorpusLaneRung): CorpusCan {
  const can: CorpusCan = {};
  for (const verb of CORPUS_LANE_VERBS[task.lane]) {
    if (rest.offers !== undefined && !rest.offers(verb)) continue;
    can[verb] = laneVerbRefusal(viewer, rest, verb);
  }
  return can;
}

/**
 * The rule's answer for one verb, drawn or not: `null` (allowed) or the write's sentence — a verb of
 * another lane first ({@link NOT_THIS_LANE}), then {@link corpusCan}'s answer for it.
 */
export async function corpusVerbRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
  verb: CorpusVerb,
  /** What the write's lever was drawn against (a write's only; the read has nothing drawn). */
  drawn?: Drawn,
): Promise<string | null> {
  if (VERB_LANE[verb] !== task.lane) return NOT_THIS_LANE[VERB_LANE[verb]];
  return laneVerbRefusal(viewer, await taskRefusals(ctx, task, body, drawn), verb);
}

/**
 * The write's side: refuse `verb` on `task` in the rule's words (a `ConvexError`, for a toast) — the
 * rule's one order, with what the lever was drawn against (`drawn`) after the lock and the body's
 * standing and before the lane's rung.
 */
export async function assertCorpusVerb(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
  verb: CorpusVerb,
  drawn?: Drawn,
): Promise<void> {
  const refused = await corpusVerbRefusal(ctx, viewer, task, body, verb, drawn);
  if (refused !== null) throw new ConvexError(refused);
}

/**
 * What *Pick* is told of the name it names, after the rule allowed the verb: the catalog claim it
 * picks, or the refusal — a name already shown (that is *Keep*), or one no catalog gives this body
 * (the refused name stays a claim and searchable; free text never becomes a name here).
 */
export function namePickRefusal(
  body: Doc<'waterBodies'>,
  pick: string,
): { claim: { source: string; value: string } } | { refused: string } {
  const key = nameKey(pick);
  if (key === nameKey(body.name)) return { refused: ALREADY_SHOWN };
  const claim = catalogNames(body).find((c) => nameKey(c.value) === key);
  return claim ? { claim } : { refused: NOT_A_CATALOG_NAME };
}

/**
 * **A decision names what it was drawn against** (`shown`: the name or class the task showed when
 * its lever was drawn) — for one value, the compare-and-set `lib/listCas` does for a list
 * (`decideName`, `decideClass`, `notABay`). A Body console rename or reclass leaves the question
 * open, so a decision drawn before it can arrive after it (a slow subscription; a mutation queued
 * offline and replayed); against a body that no longer shows `shown` it is refused, writing
 * nothing. Before it, a class *Keep* named the old class, which the body no longer had, so it
 * became a reclass back to it — the newer class silently undone, the task decided `reclassed` under
 * a *Kept* receipt — and a pick or reclass wrote over the newer value. A decision whose answer
 * matches the body now is refused too (both chose *Wetland*): the person looks again, and *Keep*
 * settles it. A name is compared exactly, not by the lane's `nameKey`: a case or spacing fix is a
 * change the person didn't see, and *Keep* would keep it.
 */
export function nameMovedRefusal(now: string): string {
  return now.trim()
    ? `This body’s name changed to “${now}”. Look again, then decide.`
    : 'This body’s name was cleared. Look again, then decide.';
}

/** {@link nameMovedRefusal}'s twin for a class: `now` is the class the body has. */
export function classMovedRefusal(now: WaterBodyClass): string {
  return `This body’s class changed to ${waterBodyClassLabel(now)}. Look again, then decide.`;
}

/**
 * **A task refreshed under a decision** (Co40): the evidence its settle would record (D306) is not
 * what the lever was drawn on — a catalog load added or withdrew a spelling or a class claim, an
 * orphan bay's outline moved, a pair's partners changed — though the name or class shown didn't.
 * Settled anyway, D306 would never ask it again.
 */
export const TASK_REFRESHED = 'This task has new information. Look again, then decide.';

/**
 * **What a decision's lever was drawn against** (Co38, Co40): the name (`name`) or class (`cls`) the
 * task showed, and the task's evidence as drawn (`evidence`, the item's {@link drawnEvidenceOf}). A
 * pair's partner (`partner`) is read by the write, so the evidence of both its bodies is compared.
 */
export type Drawn = {
  name?: string;
  cls?: WaterBodyClass;
  evidence: string;
  partner?: Doc<'waterBodies'> | null;
};

/**
 * **The evidence a decision on `task` settles on** (Co40): what its settle records on the body
 * (D306, `settleReason`'s `evidenceOf`) — a reason task's reason on its body; a pair's duplicate
 * reason on both bodies, the partner's after the body's. `null` for a task whose decision records no
 * evidence (a re-fit, a pass task) or a pair whose partner is gone (its rule refuses that). The item
 * sends it; every decision that settles sends it back as drawn.
 */
export function drawnEvidenceOf(
  task: Pick<Doc<'corpusTasks'>, 'kind' | 'key'>,
  body: Doc<'waterBodies'>,
  partner?: Doc<'waterBodies'> | null,
): string | null {
  if (task.kind === 'reason') return evidenceOf(reasonOfTask(task), body);
  if (task.kind !== 'pair' || partner === null || partner === undefined) return null;
  const reason = reasonOfTask(task);
  return `${evidenceOf(reason, body)}\n${evidenceOf(reason, partner)}`;
}

/**
 * **Whether the body moved under the lever** (rule 3's last step, a write's only): the name or class
 * it showed changed ({@link nameMovedRefusal}, {@link classMovedRefusal}), else the task's evidence
 * did ({@link TASK_REFRESHED}), else `null`. A pair whose partner is gone is left to the rung.
 */
export function drawnRefusal(
  task: Pick<Doc<'corpusTasks'>, 'kind' | 'key'>,
  body: Doc<'waterBodies'>,
  drawn: Drawn,
): string | null {
  if (drawn.name !== undefined && body.name !== drawn.name) return nameMovedRefusal(body.name);
  if (drawn.cls !== undefined && body.type !== drawn.cls) return classMovedRefusal(body.type);
  const now = drawnEvidenceOf(task, body, drawn.partner);
  if (now === null) return null;
  return now === drawn.evidence ? null : TASK_REFRESHED;
}
