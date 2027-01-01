import { useMemo, useState } from 'react';

/** A comment typed and not posted yet, or on its way. */
export interface UnsentComment {
  body: string;
  sending: boolean;
}

/**
 * The words written in one box: a new comment's (nowhere), a reply's (the comment it answers), or an
 * edit's (`editOf` the comment it changes).
 */
export type CommentPlace = string | undefined;

/** Where an edit of a posted comment is kept: apart from a reply to the same one. */
export function editOf(commentId: string): CommentPlace {
  return `edit/${commentId}`;
}

/** The unsent words under one report, and their writer. */
export interface UnsentComments {
  /** `undefined` where nothing has been typed. An edit with every word taken out is still one: ''. */
  read: (place: CommentPlace) => UnsentComment | undefined;
  type: (body: string, place: CommentPlace) => void;
  /** Canceled: done with, posted or not. */
  drop: (place: CommentPlace) => void;
  /** It's on its way; then it either landed (its words are done with) or didn't (they stay). */
  sending: (place: CommentPlace) => void;
  sent: (body: string, place: CommentPlace) => void;
  failed: (place: CommentPlace) => void;
}

/** By the report, and the place under it. */
export type UnsentByPlace = Readonly<Record<string, UnsentComment>>;
type Change = (from: (was: UnsentByPlace) => UnsentByPlace) => void;

/** What can be done to the comments under one report, whoever holds them. */
export function commentsUnder(
  report: string,
  comments: UnsentByPlace,
  change: Change,
): UnsentComments {
  const keyOf = (place: CommentPlace) => (place === undefined ? report : `${report}/${place}`);
  const at = (
    place: CommentPlace,
    next: (was: UnsentComment | undefined) => UnsentComment | undefined,
  ) =>
    change((all) => {
      const key = keyOf(place);
      const { [key]: was, ...others } = all;
      const now = next(was);
      if (now === was) return all;
      return now === undefined ? others : { ...others, [key]: now };
    });
  return {
    read: (place) => comments[keyOf(place)],
    type: (body, place) => at(place, (was) => ({ body, sending: was?.sending === true })),
    drop: (place) => at(place, () => undefined),
    sending: (place) => at(place, (was) => was && { ...was, sending: true }),
    // Words changed while it was going out aren't in it: they stay.
    sent: (body, place) =>
      at(place, (was) => (was?.body === body ? undefined : was && { ...was, sending: false })),
    failed: (place) => at(place, (was) => was && { ...was, sending: false }),
  };
}

/** The words held by the thread itself, and forgotten with it. */
export function useOwnComments(): UnsentComments {
  const [comments, setComments] = useState<UnsentByPlace>({});
  return useMemo(() => commentsUnder('here', comments, setComments), [comments]);
}
