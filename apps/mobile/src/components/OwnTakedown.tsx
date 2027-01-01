import type { api } from '@skating/convex/api';
import { formatSkateTime, HIDDEN_BY_MODERATOR, REMOVED_BY_MODERATOR } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import { H4, Paragraph, YStack } from 'tamagui';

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
      {told.title !== null && <Paragraph color="foreground">{told.title}</Paragraph>}
      {told.notes !== null && <Paragraph color="foreground">{told.notes}</Paragraph>}
    </YStack>
  );
}
