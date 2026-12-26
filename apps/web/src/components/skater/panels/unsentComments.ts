import { useState } from 'react';

/** A comment typed and not posted yet, or on its way. */
export interface UnsentComment {
  body: string;
  sending: boolean;
}

const NO_COMMENT: UnsentComment = { body: '', sending: false };

/** The unsent words under one report, and their writer. A `parentId` is the comment being answered. */
export interface UnsentComments {
  read: (parentId?: string) => UnsentComment;
  type: (body: string, parentId?: string) => void;
  /** It's on its way; then it either landed (its words are done with) or didn't (they stay). */
  sending: (parentId?: string) => void;
  sent: (body: string, parentId?: string) => void;
  failed: (parentId?: string) => void;
}

/** By what they're under: a report, or a comment of someone's. */
export type UnsentByPlace = Readonly<Record<string, UnsentComment>>;
type Change = (from: (was: UnsentByPlace) => UnsentByPlace) => void;

/** What can be done to the comments under one place, whoever holds them. */
export function commentsUnder(
  place: string,
  comments: UnsentByPlace,
  change: Change,
): UnsentComments {
  const keyOf = (parentId?: string) => (parentId === undefined ? place : `${place}/${parentId}`);
  const at = (
    parentId: string | undefined,
    next: (was: UnsentComment | undefined) => UnsentComment | undefined,
  ) =>
    change((all) => {
      const key = keyOf(parentId);
      const { [key]: was, ...others } = all;
      const now = next(was);
      if (now === was) return all;
      return now === undefined ? others : { ...others, [key]: now };
    });
  return {
    read: (parentId) => comments[keyOf(parentId)] ?? NO_COMMENT,
    type: (body, parentId) =>
      at(parentId, (was) => {
        const sending = was?.sending === true;
        return body === '' && !sending ? undefined : { body, sending };
      }),
    sending: (parentId) => at(parentId, (was) => was && { ...was, sending: true }),
    // Words changed while it was going out aren't in it: they stay.
    sent: (body, parentId) =>
      at(parentId, (was) => (was?.body === body ? undefined : was && { ...was, sending: false })),
    failed: (parentId) => at(parentId, (was) => was && { ...was, sending: false }),
  };
}

/** The words held only where they're drawn, starting from `body`: an edit of a posted comment. */
export function useOwnComments(body = ''): UnsentComments {
  const [comments, setComments] = useState<UnsentByPlace>({ here: { body, sending: false } });
  return commentsUnder('here', comments, setComments);
}
