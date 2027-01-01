import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { isLeaving, isMinor } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';

import { useAnalytics } from '@/lib/analytics';
import { sending } from '@/lib/sends';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { useRole } from '@/lib/useRole';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { ModeratorActions } from '../../ModeratorActions';
import { useUnsentComments } from '../unsentWords';
import { type CommentNodeData, CommentThreadView } from './CommentThread';
import { FlagDialog } from './FlagDialog';
import { OwnCommentTakedowns } from './OwnTakedowns';

/**
 * The live thread: `comments.listByReport`, `create`, `update`, `remove`. Flag on anyone else's
 * comment; a moderator's takedown beside it.
 */
export function Comments({
  reportId,
  now: opened,
  note,
}: {
  reportId: string;
  /** When the report was opened. The thread's own clock goes on from there: a report is left open for hours. */
  now: number;
  note?: string;
}) {
  const now = Math.max(opened, useMinuteNow());
  const analytics = useAnalytics();
  const unsent = useUnsentComments(reportId);
  const rid = reportId as Id<'reports'>;
  const nodes = useQuery(api.comments.listByReport, useSignedInArgs({ reportId: rid }));
  const me = useQuery(api.profiles.current, {});
  const { canModerate } = useRole();
  const create = useMutation(api.comments.create);
  const edit = useMutation(api.comments.update);
  const remove = useMutation(api.comments.remove);

  // Signed-in, active adults may comment; minors read (D41), and a pending deletion reads too (D62).
  const canComment =
    me != null && me.status === 'active' && !isMinor(me.dateOfBirth, now) && !isLeaving(me);

  return (
    <>
      <CommentThreadView
        // Unknown is never "none" (B07-2): the thread draws no count until the read answers.
        nodes={nodes as CommentNodeData[] | undefined}
        now={now}
        viewer={
          canComment
            ? {
                displayName: me.displayName,
                ...(me.profileImageUrl !== undefined
                  ? { profileImageUrl: me.profileImageUrl }
                  : {}),
              }
            : null
        }
        {...(note !== undefined ? { note } : {})}
        unsent={unsent}
        onCreate={async (body, parentId) => {
          await sending(
            'comment',
            create({
              reportId: rid,
              body,
              ...(parentId !== undefined ? { parentCommentId: parentId as Id<'comments'> } : {}),
            }),
          );
          analytics.capture('comment_created', { is_reply: parentId !== undefined });
        }}
        onEdit={async (commentId, body) => {
          await sending('comment', edit({ commentId: commentId as Id<'comments'>, body }));
        }}
        onRemove={async (commentId) => {
          await remove({ commentId: commentId as Id<'comments'> });
        }}
        renderActions={(node) =>
          node.comment && !node.comment.isOwn ? (
            <>
              <FlagDialog target="comment" targetId={node.id} size="xs" />
              {canModerate ? <ModeratorActions targetType="comment" targetId={node.id} /> : null}
            </>
          ) : null
        }
      />
      <OwnCommentTakedowns reportId={reportId} now={now} />
    </>
  );
}
