/** What can be flagged here, and why: the server's own values (`FLAG_TARGET_TYPES`, `FLAG_REASONS`). */
export type FlagTarget = 'report' | 'comment' | 'hazard' | 'photo' | 'user';
export type FlagReason =
  | 'unsafe_false_report'
  | 'not_their_photo'
  | 'spam'
  | 'harassment'
  | 'inappropriate'
  | 'other';

/**
 * A dangerously false report leads: it's a safety issue (D3), the rest are manners. Not for a photo, which
 * says nothing about the ice by itself: that's the report's, the comment's, the hazard's or the person's.
 */
const FLAG_REASONS: ReadonlyArray<{
  value: FlagReason;
  label: string;
  /** A person is flagged for what they do, not for one report. */
  ofPerson?: string;
  on?: (target: FlagTarget) => boolean;
}> = [
  {
    value: 'unsafe_false_report',
    label: 'Dangerously false ice report',
    ofPerson: 'Dangerously false ice reports',
    on: (target) => target !== 'photo',
  },
  { value: 'not_their_photo', label: 'Not their photo', on: (target) => target === 'photo' },
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate' },
  { value: 'other', label: 'Other' },
];

/** The thing, as "Flag this …" names it. */
export const flagNoun = (target: FlagTarget): string => (target === 'user' ? 'profile' : target);

/** A reason, as the person who picks it reads it. */
export function reasonWords(reason: FlagReason, target: FlagTarget): string {
  const found = FLAG_REASONS.find(({ value }) => value === reason);
  return (target === 'user' ? found?.ofPerson : undefined) ?? found?.label ?? 'Other';
}

/** The reasons for flagging one kind of thing. */
export const flagReasons = (target: FlagTarget) =>
  FLAG_REASONS.filter(({ on }) => on === undefined || on(target)).map(({ value }) => ({
    value,
    label: reasonWords(value, target),
  }));

/** Who reads a flag on it, said over the reasons: of a false report only where that's one of them. */
export function flagReading(target: FlagTarget): string {
  const everyone = 'A moderator reads every flag.';
  if (target === 'photo') return everyone;
  return target === 'user'
    ? `${everyone} Dangerously false ice reports are treated as a safety issue.`
    : `${everyone} A dangerously false ice report is treated as a safety issue.`;
}
