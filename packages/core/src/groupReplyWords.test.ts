import { describe, expect, it } from 'vitest';
import { GROUP_REPLY_WORDS, isGroupReplyRefusal } from './groupReplyWords';

/** A `ConvexError` as the client builds one: core has no Convex, so it matches by name. */
function convexError(data: unknown): Error {
  return Object.assign(new Error(String(data)), { name: 'ConvexError', data });
}

describe('isGroupReplyRefusal', () => {
  it('knows a refusal by its exact words', () => {
    expect(isGroupReplyRefusal(convexError(GROUP_REPLY_WORDS.taken), 'taken')).toBe(true);
    expect(isGroupReplyRefusal(convexError(GROUP_REPLY_WORDS.noPending), 'noPending')).toBe(true);
    expect(isGroupReplyRefusal(convexError(GROUP_REPLY_WORDS.noPending), 'taken')).toBe(false);
  });

  it('is never a plain error with the same words, other data, or not an error at all', () => {
    expect(isGroupReplyRefusal(new Error(GROUP_REPLY_WORDS.taken), 'taken')).toBe(false);
    expect(isGroupReplyRefusal(convexError({ message: GROUP_REPLY_WORDS.taken }), 'taken')).toBe(
      false,
    );
    expect(isGroupReplyRefusal(convexError('That address is taken.'), 'taken')).toBe(false);
    expect(isGroupReplyRefusal(GROUP_REPLY_WORDS.taken, 'taken')).toBe(false);
    expect(isGroupReplyRefusal(null, 'taken')).toBe(false);
  });
});
