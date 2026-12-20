/**
 * **The group reply address's refusals** (B08 §8; D475): the words a skater reads for each, always a
 * toast. Convex throws each as a `ConvexError` whose data is the words themselves, the shape this
 * setting has always thrown, so a page from any build shows them as they are. The web reads two by
 * exact match (`isGroupReplyRefusal`): `taken`, to take the address its right code verified back off
 * the account, and `noPending`, to see whether a change whose answer was lost was stored after all.
 * Only `taken` says whose an address is, and only after a right code.
 */
export const GROUP_REPLY_WORDS = {
  invalid: 'That doesn’t look like an email address.',
  taken: 'That address belongs to another account.',
  // Not "the code we sent": for an address on another account Clerk sends none (D475, Strict).
  notConfirmed: 'That address isn’t confirmed yet. Enter its code first.',
  noPending: 'Start again: enter the address you want replies to go to.',
} as const;

export type GroupReplyRefusal = keyof typeof GROUP_REPLY_WORDS;

/**
 * Whether `error` is the group reply refusal `which`: a `ConvexError` (matched by name, as core's
 * `limitRefusalIn` does, so core needs no Convex) whose data is exactly its words.
 */
export function isGroupReplyRefusal(error: unknown, which: GroupReplyRefusal): boolean {
  if (!(error instanceof Error) || error.name !== 'ConvexError' || !('data' in error)) return false;
  return (error as { data?: unknown }).data === GROUP_REPLY_WORDS[which];
}
