import { describe, expect, it } from 'vitest';
import { rankVerdict } from './rankCheck';

describe('rankVerdict: the prominence pass never fails a campaign on the queues’ rank', () => {
  it('reads in order when the repair left nothing', () => {
    expect(rankVerdict({ before: 499, left: 0 })).toEqual({
      line: '[cells] the Corpus queues are in order: 499 task bodies ranked by an old score, repaired',
      note: "Corpus queues in order (499 bodies' tasks re-ranked)",
      warn: false,
    });
    expect(rankVerdict({ before: 0, left: 0 }).warn).toBe(false);
  });

  it('warns, naming the count, when some are left for the drift repair', () => {
    const v = rankVerdict({ before: 1_204, left: 3 });
    expect(v.warn).toBe(true);
    expect(v.line).toContain('3 of 1,204');
    expect(v.note).toBe(
      "Corpus queues: 1,201 of 1,204 bodies' tasks re-ranked; 3 left to the drift repair",
    );
  });

  it('warns when either read failed, and says which', () => {
    expect(rankVerdict({ before: null, left: null })).toMatchObject({ warn: true });
    expect(rankVerdict({ before: null, left: null }).note).toContain('not checked');
    expect(rankVerdict({ before: 12, left: null }).note).toContain('12');
    expect(rankVerdict({ before: 12, left: null }).note).toContain('unread');
  });
});
