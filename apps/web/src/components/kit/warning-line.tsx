import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTriangleExclamation } from '@fortawesome/sharp-solid-svg-icons';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The kit's one-line warning: a danger named in a few words above what it is about, and one button
 * for the rest.
 *
 * - **Amber, on its wash**, a 2 px rule down the left and a triangle in front: louder than a `Note`,
 *   which has no fill and waits on a person. Square, like every container.
 * - **The lead is bold and first**, then the line, then the action, all one run of text, so it is one
 *   line where there is room and wraps as words where there isn't.
 * - **It is part of the page** (`role="note"`), read where it stands. Never `role="alert"`: a reader
 *   opening ten reports would be interrupted ten times.
 * - **Nothing dismisses it.** A warning that can be closed is a `Note` with a button.
 *
 * `WarningLineAction` is its button: underlined words in the run of text, with a pointer area taller
 * than they are. Give it to a `DialogTrigger`'s `render`.
 */
type WarningLineProps = Omit<ComponentProps<'div'>, 'role' | 'children'> & {
  /** What is warned of, bold: "Thin ice reported: 1.5″." */
  lead: ReactNode;
  /** What it means, in a sentence. */
  children: ReactNode;
  /** The way to the rest, at the end of the line. */
  action?: ReactNode;
};

function WarningLine({ lead, action, children, className, ...props }: WarningLineProps) {
  return (
    <div
      role="note"
      data-slot="warning-line"
      className={cn(
        'min-w-0 border-s-(length:--stroke-note) border-solid border-warn bg-warn-wash',
        'py-(--space-1_5) ps-(--space-2_5) pe-(--space-2)',
        className,
      )}
      {...props}
    >
      <p className="m-0 text-assist leading-[1.45] text-fg1">
        <FontAwesomeIcon
          icon={faTriangleExclamation}
          aria-hidden="true"
          className="me-(--space-1_5) h-[0.9em] text-warn"
        />
        <strong className="font-semibold text-fg">{lead}</strong> {children}
        {action != null && <> {action}</>}
      </p>
    </div>
  );
}

function WarningLineAction({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      data-slot="warning-line-action"
      className={cn(
        'relative cursor-pointer rounded-control border-0 bg-transparent p-0 font-(family-name:--family-sans) font-medium whitespace-nowrap text-fg',
        'text-[length:inherit] leading-[inherit] underline decoration-fg3 underline-offset-[3px] outline-none',
        'hover:decoration-fg focus-visible:shadow-focus',
        // The pointer area, taller than one line of small text.
        "before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']",
        className,
      )}
      {...props}
    />
  );
}

export { WarningLine, WarningLineAction, type WarningLineProps };
