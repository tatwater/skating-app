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
 *    the writer's words for a task that left for that reason (`TASK_LEFT`).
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

import type { Capability, CorpusTaskLane } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { baysRung } from './corpusRules/bays';
import { duplicatesRung } from './corpusRules/duplicates';
import { goneBecause, TASK_LEFT, taskLockRefusal } from './corpusTasks';
import { capabilityRefusal } from './inboxRules';

/**
 * Every lane's verbs: 7a's four, then B01-7b's Duplicates and Orphan bays. `foldIntoBay` folds an
 * orphan bay into a bay its lake already holds (D323), drawn only where the lake holds one. The
 * Contested lane adds its own (`keepContested`, `reclassContested`, `setDormant`, `remove`).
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
  | 'foldIntoBay';

/** `null`: allowed. A sentence: the write's own refusal. A verb absent: not this lane's. */
export type CorpusCan = Partial<Record<CorpusVerb, string | null>>;

/** Each lane's verbs, in the order its handler draws them. */
export const CORPUS_LANE_VERBS = {
  duplicates: ['keepA', 'keepB', 'notDuplicates', 'looksRight'],
  nameConflicts: ['pickName', 'keepName'],
  classConflicts: ['setClass', 'keepClass'],
  orphanBays: ['makeBay', 'bayToLandmark', 'notABay', 'foldIntoBay'],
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
};

/** A write asked of a task in another lane (a client's mistake; never drawn). */
export const NOT_THIS_LANE: Record<CorpusTaskLane, string> = {
  duplicates: 'This task isn’t a duplicate.',
  nameConflicts: 'This task isn’t a name conflict.',
  classConflicts: 'This task isn’t a class conflict.',
  orphanBays: 'This task isn’t an orphan bay.',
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

/** Each lane's rung (rule 4): B01-7b's lanes' in their own files. */
const LANE_RUNGS: Record<CorpusTaskLane, CorpusLaneRungOf> = {
  duplicates: duplicatesRung,
  nameConflicts: storedFactsRung,
  classConflicts: storedFactsRung,
  orphanBays: baysRung,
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
): Promise<CorpusLaneRung> {
  const locked = await taskLockRefusal(ctx, task);
  if (locked !== null) return { refusal: () => locked };
  const gone = goneBecause(body);
  if (gone !== null || body === null) return { refusal: () => TASK_LEFT[gone ?? 'deleted'] };
  return LANE_RUNGS[task.lane](ctx, task, body);
}

/** Rule 1 — each capability the verb needs, the first missing named — then the task's own rungs. */
function laneVerbRefusal(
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
  const rest = await taskRefusals(ctx, task, body);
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
): Promise<string | null> {
  if (VERB_LANE[verb] !== task.lane) return NOT_THIS_LANE[VERB_LANE[verb]];
  return laneVerbRefusal(viewer, await taskRefusals(ctx, task, body), verb);
}

/** The write's side: refuse `verb` on `task` in the rule's words (a `ConvexError`, for a toast). */
export async function assertCorpusVerb(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'> | null,
  verb: CorpusVerb,
): Promise<void> {
  const refused = await corpusVerbRefusal(ctx, viewer, task, body, verb);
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
