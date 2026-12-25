/**
 * The shapes every undo handler file shares (D226, B01 §11). Kept apart from the handler maps so the
 * per-area handler files (`undoHandlersBody.ts`, `undoHandlersCorpus.ts`) can import them without an
 * import cycle through `undoHandlers.ts`.
 */

import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { PersonWrite } from './peopleCan';
import type { RowKind, WaveCost } from './readBudget';

/**
 * Where an undo's refusal is asked (B01-3h): `one` — a single row in view (the toast, one target's
 * history), where a refusal may afford the reads a list can't; `list` — a page of rows.
 */
export type UndoScope = 'one' | 'list';

/**
 * What a refusal reads through — every read charged to the reservation its row was admitted with
 * (`ReadBudget.waves`), each row read once a query however many lines ask.
 */
export interface UndoRead {
  readonly scope: UndoScope;
  /** One row: the document, or `null` when it is gone. */
  row<T extends TableNames>(kind: RowKind, id: Id<T>): Promise<Doc<T> | null>;
  /** The action's snapshot when it is one stored document; `null` when none; `'parts'` when split. */
  snapshot<P>(kind: RowKind, actionId: Id<'moderationActions'>): Promise<P | null | 'parts'>;
  /** Up to `n` rows of `kind` in one read, `n` worst cases reserved and the difference handed back. */
  take<D>(kind: RowKind, n: number, read: () => Promise<D[]>): Promise<D[]>;
  /**
   * A body's short list of place names (`lib/bodyNames`, B01-3u): `null` before its row is built.
   * Read once a query however many lines ask, like {@link UndoRead.row}.
   */
  bodyNames(waterBodyId: Id<'waterBodies'>): Promise<Doc<'bodyNameLists'> | null>;
}

/** The undo mutation supplies these writers so eligibility reads don't import the mutations back. */
export type UndoWriters = Pick<typeof import('../admin'), 'grantRoleImpl' | 'revokeRoleImpl'> &
  Pick<
    typeof import('../moderation'),
    | 'banImpl'
    | 'revertPostVerdict'
    | 'setBountyLimitImpl'
    | 'setContentStatus'
    | 'setPostingPermissionImpl'
    | 'suspendImpl'
    | 'unbanImpl'
  >;

export interface UndoCall {
  ctx: MutationCtx;
  actor: Doc<'profiles'>;
  row: Doc<'moderationActions'>;
  reason: string;
  writers: UndoWriters;
}

/**
 * Who is asking — enough to refuse a self-targeting undo before it is offered, to read a per-person
 * grant a capability needs (D227), to see an operator on their way out (D62), and to read the
 * support lane's own-address rule (B06: `email`, the mirrored address). A whole profile, or exactly
 * these fields **with `email` named** — present even when it is `undefined` — so a caller that builds
 * a viewer from parts and leaves the address out fails to type-check, instead of the own-address
 * rule silently refusing nothing.
 */
export type UndoViewer =
  | Doc<'profiles'>
  | (Pick<
      Doc<'profiles'>,
      '_id' | 'role' | 'canEditLedger' | 'canRunExpensive' | 'deletionRequestedAt'
    > & { email: string | undefined });

/**
 * **Whether a person already stands where an undo would put them** — the forward write's own no-op
 * test (D270) — asked by the undo engine of what its person rule read (`lib/undo`), after the
 * viewer's capability and leaving, so every line reads its refusals in one order. A later audited
 * write overtakes the row first; what this catches is a change no row records (a repair by hand, an
 * import). History, the toast and `undo.run` all ask it, so what is offered is what the write accepts.
 */
export interface AlreadyBack {
  /**
   * From the person's People row: `false` when its facts show the undo still changes something, else
   * `'profile'` — the engine then reads the profile in the page's waves and asks {@link onProfile}.
   * Never `true`: a row that lags its profile (a repair by hand the drift repair hasn't reached)
   * would then withhold an undo the write accepts.
   */
  onRow: (light: Doc<'peopleRows'>, row: Doc<'moderationActions'>) => false | 'profile';
  /** From the profile as it stands — the write's own test: `true` means the write changes nothing. */
  onProfile: (person: Doc<'profiles'>, row: Doc<'moderationActions'>) => boolean;
}

export interface UndoHandler {
  /** Why this row can't be undone — by anyone, or (when it depends on who asks) by `viewer`. */
  blocked?: (row: Doc<'moderationActions'>, viewer?: UndoViewer) => string | null;
  undoTakesAway: (row: Doc<'moderationActions'>) => boolean;
  /**
   * For an undo on a person: the write it runs (the previous state, put back), so its refusal is the
   * one the forward write of that state gives (`lib/peopleCan.writeRefusal`) — what History offers is
   * what the write accepts. The handler's `run` makes this same write.
   */
  personWrite?: (row: Doc<'moderationActions'>) => PersonWrite;
  /**
   * For an undo on a person: whether they already stand where it would put them, so its write would
   * change nothing and it is refused (D270) — and so never offered ({@link AlreadyBack}). Its own
   * field, apart from `refusal`: the engine runs both, so a handler may declare both.
   */
  alreadyBack?: AlreadyBack;
  /**
   * Why running this undo now would be refused, read from the row as it stands (B01-3d): the same
   * refusal the forward write of the recorded state gives, so History never offers an undo the write
   * turns down — after an un-audited change (an import, a loader, a merge's moves) as after any other.
   */
  refusal?: (
    ctx: QueryCtx | MutationCtx,
    row: Doc<'moderationActions'>,
    read: UndoRead,
    /** Who would undo it: a refusal that turns on the person (a capability they lack) reads it. */
    viewer: UndoViewer,
  ) => Promise<string | null>;
  /**
   * What `refusal` reads at worst for this row, through `read`, where it is asked — reserved before
   * it runs (B01-3h, `ReadBudget.waves`). Absent: one row of a document's weight. `null`: this row has
   * nothing to check (its `refusal` would answer `null` without a read), so it reserves nothing and
   * never waits on a wave or reads "check elsewhere".
   */
  refusalCost?: (scope: UndoScope, row: Doc<'moderationActions'>) => WaveCost | null;
  /**
   * `false` for a row about **one part of a shared target** (B01-5f: a note or a reply on a support
   * ticket, every row of which names the ticket): a later row on the target doesn't overtake it — a
   * colleague's note must not take away the cancel of a reply still settling — and its `refusal`
   * reads that part as it stands instead (the note removed already, the reply no longer settling),
   * which is the "still current" check for it. Absent: the founder's simple rule, a later row on the
   * target means no undo.
   */
  overtakenByTarget?: false;
  run: (call: UndoCall) => Promise<void>;
}

// biome-ignore lint/suspicious/noExplicitAny: metadata is `v.any()` in the schema; each handler reads its own shape.
export type Meta = Record<string, any>;
export const meta = (row: Doc<'moderationActions'>): Meta => (row.metadata ?? {}) as Meta;

export const PREDATES = 'This was done before undo existed, and nothing records what it replaced.';

/**
 * A write that changed nothing — a row written before D270, when a repeat still recorded one (its
 * `prev` equals what it set). There is nothing to put back, and the write an undo would run would
 * change nothing either, so it is never offered.
 */
export const NOTHING_TO_UNDO = 'Nothing changed, so there is nothing to undo.';

/**
 * A person already back as a row found them, by a change no row records (a repair by hand, an
 * import): a later audited write would overtake the row instead. The undo's write would change
 * nothing, so it is refused (D270) — and, asked by the same test (`UndoHandler.alreadyBack`), never
 * offered while their People row is in step with their profile.
 */
export const ALREADY_PUT_BACK =
  'They’re already back to how this found them, so there is nothing to undo.';

/** The undo for each shared verb (`hide`, `remove`, `restore`) on one kind of target. */
export type TargetUndo = Partial<Record<'hide' | 'remove' | 'restore', UndoHandler>>;
