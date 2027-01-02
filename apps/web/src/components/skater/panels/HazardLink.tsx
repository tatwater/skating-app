import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { useCameBack } from './cameBack';
import { panelTriggerProps, reportRowState } from './panelNavigation';

/**
 * A report's way to one of its hazards. The hazard's Back is to this report, over its lake or over Latest,
 * where it was read to and with the focus on this link.
 */
export function HazardLink({
  hazardId,
  attr,
  className,
  children,
}: {
  hazardId: string;
  /** Which of a report's links it is, for the press count (`data-attr`). */
  attr: string;
  className?: string;
  children: ReactNode;
}) {
  const back = useCameBack(`${attr}:${hazardId}`);
  return (
    <Link
      {...back}
      to="/hazard/$id"
      params={{ id: hazardId }}
      state={reportRowState()}
      data-attr={attr}
      {...panelTriggerProps('hazard', hazardId)}
      className={className}
    >
      {children}
    </Link>
  );
}
