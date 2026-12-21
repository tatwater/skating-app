import { describe, expect, it } from 'vitest';
import { nextPickStep, PICK_ENDED_WORDS } from './googlePhotosPoll';

describe('nextPickStep', () => {
  it('adds once the person has picked', () => {
    expect(nextPickStep({ phase: 'picked' })).toEqual({ kind: 'add' });
  });

  it('ends when the pick is gone — declined, expired, failed', () => {
    expect(nextPickStep({ phase: 'gone' })).toEqual({ kind: 'end', words: PICK_ENDED_WORDS.ended });
    expect(nextPickStep({ phase: 'gone', why: 'ended' })).toEqual({
      kind: 'end',
      words: PICK_ENDED_WORDS.ended,
    });
  });

  it('says a pick past its session’s expiry timed out, rather than that Google closed', () => {
    expect(nextPickStep({ phase: 'gone', why: 'expired' })).toEqual({
      kind: 'end',
      words: PICK_ENDED_WORDS.expired,
    });
  });

  it("waits on Google's own interval while consenting or picking", () => {
    expect(nextPickStep({ phase: 'picking', pollIntervalMs: 4000 })).toEqual({
      kind: 'wait',
      ms: 4000,
    });
    expect(nextPickStep({ phase: 'consent', pollIntervalMs: 2000 })).toEqual({
      kind: 'wait',
      ms: 2000,
    });
  });
});
