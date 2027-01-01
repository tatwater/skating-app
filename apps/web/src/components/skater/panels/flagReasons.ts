/** What can be flagged here, and why: the server's own values (`FLAG_TARGET_TYPES`, `FLAG_REASONS`). */
export type FlagTarget = 'report' | 'comment' | 'hazard' | 'photo' | 'user';
export type FlagReason =
  | 'unsafe_false_report'
  | 'not_their_photo'
  | 'spam'
  | 'harassment'
  | 'inappropriate'
  | 'other';

/** A dangerously false report leads: it's a safety issue (D3), the rest are manners. */
const FLAG_REASONS: ReadonlyArray<{ value: FlagReason; label: string; only?: FlagTarget }> = [
  { value: 'unsafe_false_report', label: 'Dangerously false ice report' },
  { value: 'not_their_photo', label: 'Not their photo', only: 'photo' },
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate' },
  { value: 'other', label: 'Other' },
];

/** The thing, as "Flag this …" names it. */
export const flagNoun = (target: FlagTarget): string => (target === 'user' ? 'profile' : target);

/** The reasons for flagging one kind of thing: somebody else's picture is a reason for a photo only. */
export const flagReasons = (target: FlagTarget) =>
  FLAG_REASONS.filter(({ only }) => only === undefined || only === target);

/** A reason, as the person who picked it read it. */
export const reasonWords = (reason: FlagReason): string =>
  FLAG_REASONS.find(({ value }) => value === reason)?.label ?? 'Other';
