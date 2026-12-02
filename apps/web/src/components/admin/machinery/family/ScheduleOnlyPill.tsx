import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * **A cron that runs on its schedule only** (board 6.9's floating *This sweep · Runs on schedule
 * only*; a kit candidate, proposed and never added here): where a press would sit at the detail's
 * foot, the plate the action bar floats on, holding its kicker, the dashed *Runs on schedule only*
 * and — in plain words beside it, never behind a tooltip a tap can't open — why. Nothing in it is a
 * control, so it takes no Tab stop: a reader meets the words in the page's order, as its group.
 *
 * Floats as the kit's action bar does (`space-2` clear of the pane's foot and sides, centered, as
 * wide as its words); its words wrap on a narrow pane, never sideways. The pane's scroller leaves
 * room at its end (the family detail's foot clears a wrapped pill).
 */

export type ScheduleOnlyPillProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** The bar's kicker (*This cron*): its group's name for a reader. */
  kicker: string;
  /** The pill's own words (*Runs on schedule only*). */
  label: string;
  /** Why it can't be pressed, in a sentence. */
  reason: string;
  /** Float at the pane's foot (the detail's); in flow otherwise (a story's row). */
  floating?: boolean;
};

function ScheduleOnlyPill({
  kicker,
  label,
  reason,
  floating = true,
  className,
  ...props
}: ScheduleOnlyPillProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of words, not a form's fieldset
    <div
      role="group"
      aria-label={kicker}
      data-slot="schedule-only"
      data-floating={floating ? '' : undefined}
      className={cn(
        'flex max-w-full min-w-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5)',
        'rounded-container border border-solid border-line bg-plate-solid shadow-actbar',
        'px-(--space-3) py-(--space-2)',
        floating
          ? 'absolute inset-x-(--space-2) bottom-(--space-2) z-(--z-actbar) mx-auto w-fit max-w-[calc(100%-2*var(--space-2))]'
          : 'w-fit',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="schedule-only-kicker"
        className="shrink-0 text-kick leading-none font-semibold tracking-kick whitespace-nowrap text-fg3 uppercase"
      >
        {kicker}
      </span>
      <span
        data-slot="schedule-only-label"
        className="shrink-0 rounded-control border border-dashed border-line2 px-(--space-2) py-(--space-1) text-kick leading-none font-semibold tracking-kick whitespace-nowrap text-fg2 uppercase"
      >
        {label}
      </span>
      <span
        data-slot="schedule-only-reason"
        className="min-w-0 basis-[16rem] grow text-assist leading-list text-fg2"
      >
        {reason}
      </span>
    </div>
  );
}

export { ScheduleOnlyPill };
