import type { CorpusTaskDecision, CorpusTaskLane } from './corpusTasks';

/**
 * **Each corpus decision's word, in each lane's own** — the one map from a stored decision token
 * (`left_hidden`, `kept_as_drawn`, …) to the words a person reads. The inspector's lock line
 * (*Decided by Kate · 14:42 · left hidden*), a decided row's chip, and the server's lock sentence
 * that a raced write's toast carries (`taskLockRefusal`, *Decided by Kate · left hidden*) all read
 * it, so no raw token reaches a screen (B01-7d's review: the register's Co36), and the lane and the
 * toast can't word a decision apart. *Keep* takes the lane's own word. Invented, for the copy pass
 * (B01-7b's, B01-7c's and B01-7d's): `folded` is the fold into a bay the lake already holds (D323);
 * a re-fit's four ends and a place name's two are B01-7c's (`redrawn`: answered by a redraw in the
 * Body console); the pass's three are B01-7d's.
 */
function decisionWords(kept: string): Record<CorpusTaskDecision, string> {
  return {
    kept,
    renamed: 'renamed',
    reclassed: 'reclassed',
    merged: 'merged',
    dismissed: 'not duplicates',
    made_bay: 'made a bay',
    made_landmark: 'made a landmark',
    folded: 'folded into a bay',
    refit_taken: 're-fit taken',
    kept_as_drawn: 'kept as drawn',
    reclip_kept: 're-clip kept',
    redrawn: 'redrawn in Body',
    placed: 'placed',
    promoted: 'promoted',
    suppressed: 'suppressed',
    left_hidden: 'left hidden',
    // Co39's (invented, for the copy pass): an orphan bay reclassed outside its lane.
    reclassed_elsewhere: 'reclassed elsewhere',
  };
}

/** What each decision is called, lane by lane ("Decided by … · renamed"). */
export const CORPUS_DECISION_WORDS: Readonly<
  Record<CorpusTaskLane, Readonly<Record<CorpusTaskDecision, string>>>
> = {
  duplicates: { ...decisionWords('kept'), kept: 'looks right' },
  nameConflicts: decisionWords('name kept'),
  classConflicts: decisionWords('class kept'),
  orphanBays: decisionWords('kept'),
  chordRefits: decisionWords('kept'),
  placeNames: { ...decisionWords('kept'), dismissed: 'dismissed' },
  recurrence: decisionWords('kept'),
  promotion: decisionWords('kept'),
  knownFeatures: decisionWords('kept'),
};

/**
 * **The lock's sentence** (D283): who decided and what, in words — *Decided by Sarah · renamed*.
 * The server's refusal and the web's lock draw the same decision word from
 * {@link CORPUS_DECISION_WORDS}.
 */
export function decidedBySentence(
  by: string,
  lane: CorpusTaskLane,
  decision: CorpusTaskDecision,
): string {
  return `Decided by ${by} · ${CORPUS_DECISION_WORDS[lane][decision]}`;
}
