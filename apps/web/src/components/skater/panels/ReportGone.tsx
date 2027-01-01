import { api } from '@skating/convex/api';
import { Link } from '@tanstack/react-router';
import { useQuery } from 'convex/react';

import { useSignedInArgs } from '@/lib/signedInArgs';
import { useRole } from '@/lib/useRole';

import { Button } from '../../kit/button';
import { PanelLoading, PanelUnavailable } from './InsetCard';

/**
 * A report `reports.get` answers with nothing (D685). Everybody reads that it may have been removed;
 * staff, who can read it in the console anyway, read that a moderator took it down and who, with the way
 * to its author's page, where it can be restored once the receipt's Undo has gone.
 */
export function ReportGone({ reportId }: { reportId: string }) {
  const { can } = useRole();
  const staff = can('content.read');
  const told = useQuery(
    api.moderation.reportTakedown,
    useSignedInArgs(staff ? { reportId } : 'skip'),
  );
  // Never the words for a missing report first, and the true ones after.
  if (staff && told === undefined) return <PanelLoading />;
  if (!told) {
    return (
      <PanelUnavailable title="Report not available">
        This report may have been removed, or it isn’t visible to you.
      </PanelUnavailable>
    );
  }
  const did = told.status === 'hidden' ? 'hid' : 'removed';
  return (
    <PanelUnavailable
      title={
        told.by === null
          ? `This report was ${told.status}`
          : `${told.by.me ? 'You' : told.by.displayName} ${did} this report`
      }
    >
      Skaters no longer see it, and its link tells them it isn’t available. It can be restored from
      its author’s page in the console.
      <span className="mt-(--space-3) block">
        <Button
          variant="link"
          size="sm"
          nativeButton={false}
          render={<Link to="/admin/people/$id" params={{ id: told.authorId }} />}
        >
          Open its author’s page
        </Button>
      </span>
    </PanelUnavailable>
  );
}
