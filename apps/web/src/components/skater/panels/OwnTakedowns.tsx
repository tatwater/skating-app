import { api } from '@skating/convex/api';
import {
  HIDDEN_BY_MODERATOR,
  OWN_REPORT_WORDS,
  ownPostWords,
  REMOVED_BY_MODERATOR,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { useSignedInArgs } from '@/lib/signedInArgs';

import { dayInSentence, dayLabel } from './panelTime';
import { answerOf, useSpareRead } from './useSpareRead';

/**
 * What somebody reads of their own report or comment after a moderator takes it down (D689): what happened,
 * who can see it, and their words while it is only hidden. Never why, or by whom.
 */

/** Their report, in place of its page. */
export function OwnReportTakedown({
  told,
  now,
}: {
  told: NonNullable<FunctionReturnType<typeof api.moderation.ownReportTakedown>>;
  now: number;
}) {
  // What was typed in the sheet's main box is the whole post's; absent from a server before it was sent.
  const post = told.post;
  const shared = post !== undefined && post.reports > 1;
  const from = [told.lake, dayLabel(told.skateEndTime, now)].filter((part) => part !== null);
  return (
    <>
      {told.status === 'hidden' ? HIDDEN_BY_MODERATOR : REMOVED_BY_MODERATOR}
      <span data-slot="own-takedown-copy" className="mt-(--space-4) flex flex-col gap-(--space-2)">
        <span className="text-assist text-fg3">{from.join(' · ')}</span>
        {shared && <span className="text-assist text-fg3">{ownPostWords(post.reports)}</span>}
        {told.title !== null && (
          <span className="ph-no-capture font-medium break-words text-fg">{told.title}</span>
        )}
        {post?.body && (
          <span className="ph-no-capture break-words whitespace-pre-wrap text-fg1">
            {post.body}
          </span>
        )}
        {shared && told.notes !== null && (
          <span className="text-assist text-fg3">{OWN_REPORT_WORDS}</span>
        )}
        {told.notes !== null && (
          <span className="ph-no-capture break-words whitespace-pre-wrap text-fg1">
            {told.notes}
          </span>
        )}
      </span>
    </>
  );
}

/** Their comments on one report, under its thread, which serves them to nobody. */
export function OwnCommentTakedowns({ reportId, now }: { reportId: string; now: number }) {
  // Under every report's comments, so one that can't be read never takes the report with it.
  const mine = answerOf(
    useSpareRead(api.moderation.ownCommentTakedowns, useSignedInArgs({ reportId })),
  );
  if (!mine || mine.length === 0) return null;
  return (
    <ul
      data-slot="own-comment-takedowns"
      aria-label="Your comments a moderator took down"
      className="m-0 flex list-none flex-col gap-(--space-3) p-0"
    >
      {mine.map((c) => (
        <li
          key={c.id}
          className="flex flex-col gap-(--space-1) border-0 border-s border-solid border-line ps-(--space-3)"
        >
          <span className="text-assist leading-body text-fg2">
            {c.status === 'hidden'
              ? `A moderator hid your comment from ${dayInSentence(c.createdAt, now)}. ${HIDDEN_BY_MODERATOR}`
              : `A moderator removed your comment from ${dayInSentence(c.createdAt, now)}. ${REMOVED_BY_MODERATOR}`}
          </span>
          {c.body !== null && (
            <span className="ph-no-capture text-body leading-body break-words whitespace-pre-wrap text-fg1">
              {c.body}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
