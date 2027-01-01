import { api } from '@skating/convex/api';
import {
  formatSkateTime,
  HIDDEN_BY_MODERATOR,
  OWN_REPORT_WORDS,
  ownPostWords,
  REMOVED_BY_MODERATOR,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import { H4, Paragraph, YStack } from 'tamagui';
import { useSignedInArgs } from '../lib/signedInArgs';
import { answerOf, useSpareRead } from '../lib/useSpareRead';

/**
 * Somebody's own report after a moderator took it down (D689): what happened, who can see it, and their
 * words while it is only hidden. Never why, or by whom. The web's `OwnReportTakedown`.
 */
export function OwnTakedown({
  told,
}: {
  told: NonNullable<FunctionReturnType<typeof api.moderation.ownReportTakedown>>;
}) {
  const hidden = told.status === 'hidden';
  // What was typed in the sheet's main box is the whole post's; absent from a server before it was sent.
  const post = told.post;
  const shared = post !== undefined && post.reports > 1;
  return (
    <YStack gap="2" padding="2">
      <H4 color="foreground">{`A moderator ${hidden ? 'hid' : 'removed'} this report`}</H4>
      <Paragraph color="foregroundMuted">
        {hidden ? HIDDEN_BY_MODERATOR : REMOVED_BY_MODERATOR}
      </Paragraph>
      <Paragraph color="foregroundMuted">
        {[told.lake, formatSkateTime(told.skateEndTime)]
          .filter((part) => part !== null)
          .join(' · ')}
      </Paragraph>
      {shared && <Paragraph color="foregroundMuted">{ownPostWords(post.reports)}</Paragraph>}
      {told.title !== null && <Paragraph color="foreground">{told.title}</Paragraph>}
      {post?.body && <Paragraph color="foreground">{post.body}</Paragraph>}
      {shared && told.notes !== null && (
        <Paragraph color="foregroundMuted">{OWN_REPORT_WORDS}</Paragraph>
      )}
      {told.notes !== null && <Paragraph color="foreground">{told.notes}</Paragraph>}
    </YStack>
  );
}

/**
 * Their comments on one report that a moderator took down, under its thread, which serves them to nobody:
 * what the notice about one leads to. The web's `OwnCommentTakedowns`.
 */
export function OwnCommentTakedowns({ reportId }: { reportId: string }) {
  // Under every report's comments, so one that can't be read never takes the report with it.
  const mine = answerOf(
    useSpareRead(api.moderation.ownCommentTakedowns, useSignedInArgs({ reportId })),
  );
  if (!mine || mine.length === 0) return null;
  return (
    <YStack gap="3">
      {mine.map((c) => (
        <YStack key={c.id} gap="1" paddingLeft="3" borderLeftWidth={1} borderColor="border">
          <Paragraph color="foregroundMuted">
            {c.status === 'hidden'
              ? `A moderator hid your comment from ${formatSkateTime(c.createdAt)}. ${HIDDEN_BY_MODERATOR}`
              : `A moderator removed your comment from ${formatSkateTime(c.createdAt)}. ${REMOVED_BY_MODERATOR}`}
          </Paragraph>
          {c.body !== null && <Paragraph color="foreground">{c.body}</Paragraph>}
        </YStack>
      ))}
    </YStack>
  );
}
