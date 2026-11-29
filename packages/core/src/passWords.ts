/**
 * **The Pre-Season Pass's words that both sides say** (B01-7d, GR50): the name the group, the Overview
 * row and the capability's description carry (D301), and the server's own sentences for the pass's
 * refusals and records, so a refusal the lane draws and the toast a write throws can't be worded apart.
 * The web's own words (the lanes', tabs', seasonal states') live in its `corpusWords.ts`.
 *
 * **D3 above all.** A pattern is *what was reported in these winters*, never what will form; a known
 * feature is drawn every winter until someone demotes it, never a promise; the meter counts
 * decisions, never conditions; a done pass, an empty lane or *Nothing to decide* says nothing about
 * any lake, spot or winter. Nothing here says a place is clear, safe, expected or due
 * (`passWords.test.ts` holds every word to the banned stems).
 *
 * The name and the note's placeholder are ruled (D301, GR50); the refusals and records are S8's
 * (B01-7d), every one invented, for the copy pass.
 */

/** The pass's name (D301): the group's kicker, the Overview's row, the capability's description. */
export const PASS_NAME = 'Pre-Season Pass';

/**
 * The note's placeholder on a pattern's *Becomes* (GR50): what was reported, never what forms — board
 * 4.8's *"A ridge forms here most winters"* invited a prediction into a note skaters see.
 */
export const PATTERN_NOTE_PLACEHOLDER = 'e.g. Reported here in most winters';

/** What a pass decision is told until its builder writes it (the seams' stubs; Known features' until S9). */
export const PASS_NOT_BUILT = 'This lane’s decisions aren’t built yet.';

// ── The refusals (the rung's and the writes': one sentence each, so a lane and a toast agree) ──────

/** *Promote* or *Suppress* on a pattern someone promoted since the pass opened. */
export const PATTERN_PROMOTED_SINCE = 'This pattern has been promoted since.';
/** *Promote* or *Suppress* on a pattern someone suppressed since. */
export const PATTERN_SUPPRESSED_SINCE = 'This pattern has been suppressed since.';
/** *Promote* asked of a suppressed pattern (the old editor once allowed it). */
export const PATTERN_SUPPRESSED = 'This pattern is suppressed; unsuppress it before promoting it.';
/** *Promote* asked of a stale pattern: no recompute matches it, so there is no current shape. */
export const PATTERN_STALE =
  'No recent pins match this pattern any more, so there is nothing current to promote.';
/** *Unsuppress* asked of a pattern no one suppressed. */
export const PATTERN_NOT_SUPPRESSED = 'This pattern isn’t suppressed.';
/** *Promote* with no type chosen, on a pattern or pin that suggests none. */
export const PASS_NO_TYPE = 'Choose what it becomes: nothing here suggests a type.';
/** A decision on a pin hidden, withdrawn or merged into another since the pass opened. */
export const PIN_CHANGED_SINCE =
  'This pin has been hidden, withdrawn or merged since, so there is nothing to decide.';
/** A decision on a pin someone promoted since (by itself, or with its pattern). */
export const PIN_PROMOTED_SINCE = 'This pin has been promoted since.';
/** *Reopen* asked of a task no one left hidden. */
export const PASS_NOT_LEFT_HIDDEN = 'Only a pin left hidden can be reopened.';
/** An undo of *Leave hidden* after the pin was decided again (a reopen, or a promotion since). */
export const PASS_DECIDED_AGAIN = 'This pin has been decided again since; decide it from its lane.';
/** An undo of *Reopen* once the pin's task isn't open any more. */
export const PASS_NOT_WAITING =
  'This pin isn’t waiting any more, so it can’t be left hidden again.';
/** A reason left blank where one is needed (*Promote*, *Suppress*). */
export const PASS_REASON_REQUIRED = 'A reason is required.';
/** A tab count asked of a tab the pass's lanes don't have. */
export const PASS_NO_SUCH_TAB = 'That lane has no such tab.';

// ── The records (audit reasons the system writes when a person gives none) ─────────────────────────

/** *Leave hidden* with no reason given: it takes nothing away, so none is asked. */
export const LEFT_HIDDEN_RECORD = 'Left hidden, no reason given';
/** *Reopen* with no reason given. */
export const REOPENED_RECORD = 'Reopened, no reason given';
/** *Recompute this lake*: the run's reread of the pins, recorded (it has no undo). */
export const RECOMPUTED_RECORD = 'Recomputed this lake’s patterns from its pins';
