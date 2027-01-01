import type { api } from '@skating/convex/api';
import { Link } from '@tanstack/react-router';
import type { FunctionReturnType } from 'convex/server';

import { Button } from '../../kit/button';
import { PanelUnavailable } from './InsetCard';

/**
 * What staff read on the page of a report or a hazard a moderator took down (D685): who did it, and the way to
 * its author's page, where it can be restored once the receipt's Undo has gone.
 */
export function TakenDown({
  thing,
  told,
}: {
  thing: 'report' | 'hazard';
  told: NonNullable<FunctionReturnType<typeof api.moderation.reportTakedown>>;
}) {
  const did = told.status === 'hidden' ? 'hid' : 'removed';
  return (
    <PanelUnavailable
      title={
        told.by === null
          ? `This ${thing} was ${told.status}`
          : `${told.by.me ? 'You' : told.by.displayName} ${did} this ${thing}`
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
