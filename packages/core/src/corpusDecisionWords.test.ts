import { describe, expect, it } from 'vitest';

import { CORPUS_DECISION_WORDS, decidedBySentence } from './corpusDecisionWords';
import { CORPUS_TASK_DECISIONS, CORPUS_TASK_LANES } from './corpusTasks';
import { d3Banned } from './d3Words';

describe('the decision words (Co36)', () => {
  it('word every decision of every lane, never as its stored token', () => {
    for (const lane of CORPUS_TASK_LANES) {
      for (const decision of CORPUS_TASK_DECISIONS) {
        const word = CORPUS_DECISION_WORDS[lane][decision];
        expect(word, `${lane} ${decision}`).toMatch(/^[a-z][A-Za-z -]*$/);
        expect(word, `${lane} ${decision}`).not.toContain('_');
        expect(d3Banned(word), `${lane} ${decision}`).toBeNull();
      }
    }
  });

  it('the lock’s sentence says the word', () => {
    expect(decidedBySentence('Kate', 'promotion', 'left_hidden')).toBe(
      'Decided by Kate · left hidden',
    );
    expect(decidedBySentence('Kate', 'nameConflicts', 'kept')).toBe('Decided by Kate · name kept');
  });
});
