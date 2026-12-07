import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import { type ReactElement, type ReactNode, useId } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';

/**
 * **An expensive press the viewer can't use** (D425): the one control the console draws though the
 * server would refuse it (core's `capabilities.ts` header). An admin without the expensive-runs grant
 * sees the press, disabled, with why as its tooltip — on hover and on focus — and as its accessible
 * description, so a screen reader reads the reason with the name. `render` is the press's own button,
 * drawn disabled and still focusable (`focusableWhenDisabled`), so it keeps its place in the tab
 * order and in the page's look.
 */
export function LockedPress({
  label,
  render,
  reason = EXPENSIVE_RUN_REFUSAL,
}: {
  label: string;
  /** The button, disabled and focusable — the kit's `Button` or the page's own. */
  render: ReactElement;
  reason?: ReactNode;
}) {
  const reasonId = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={render} aria-describedby={reasonId} data-locked="">
          {label}
        </TooltipTrigger>
        <TooltipContent title={label}>{reason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </>
  );
}
