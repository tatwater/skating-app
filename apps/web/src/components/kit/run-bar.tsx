import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * **The run bar** (promoted from the Rollovers' job rows): how long a job is expected to take, as
 * a thin bar, and how far a run of it has got.
 *
 * - **`full`** — at rest: the run it is measured by, the whole bar in the quiet ink.
 * - **`none`** — nothing has measured it: a dashed, empty outline, never a full bar that would
 *   claim a length nobody knows.
 * - **`live`** — a run going now, filled to `fill` (0–1) in the bright ink with its glow and a
 *   tick at its edge. `fill: null` is a run that can't say how far it is: the whole bar, dimmed,
 *   and no tick — it says it runs, never how far.
 * - **`part`** — a run that stopped part way, filled to where it got.
 * - **`warn`** turns the fill (and the tick) amber, for a run in trouble.
 *
 * Decoration (`aria-hidden`): the words beside it carry the state. A fill outside 0–1 is clamped.
 * Tokens only; the bar is `space-2` tall and fills its row.
 */

export type RunBarState =
  | { kind: 'none' }
  | { kind: 'full' }
  | { kind: 'live'; fill: number | null }
  | { kind: 'part'; fill: number };

type RunBarProps = Omit<ComponentProps<'span'>, 'children'> & {
  bar: RunBarState;
  warn?: boolean;
};

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** How much of the bar is filled, 0–1: whole at rest, and whole (dimmed) for a live run that can't say. */
export function runBarFill(bar: RunBarState): number {
  if (bar.kind === 'none') return 0;
  if (bar.kind === 'full') return 1;
  return bar.fill === null ? 1 : clamp01(bar.fill);
}

function RunBar({ bar, warn = false, className, ...props }: RunBarProps) {
  if (bar.kind === 'none') {
    return (
      <span
        data-slot="run-bar"
        data-kind="none"
        aria-hidden="true"
        className={cn('block h-(--space-2) w-full border border-dashed border-line2', className)}
        {...props}
      />
    );
  }
  const fill = runBarFill(bar);
  const live = bar.kind === 'live';
  return (
    <span
      data-slot="run-bar"
      data-kind={bar.kind}
      aria-hidden="true"
      className={cn(
        'relative block h-(--space-2) w-full bg-panel inset-ring inset-ring-line',
        className,
      )}
      {...props}
    >
      <i
        data-slot="run-bar-fill"
        style={{ width: `${fill * 100}%` }}
        className={cn(
          'absolute inset-y-0 left-0 block',
          warn ? 'bg-warn' : live ? 'bg-fg shadow-glow-w' : 'bg-fg3',
          live && bar.fill === null && 'opacity-40',
        )}
      />
      {live && bar.fill !== null && (
        <b
          data-slot="run-bar-edge"
          style={{ left: `${fill * 100}%` }}
          className={cn('absolute -inset-y-(--space-1) block w-px', warn ? 'bg-warn' : 'bg-fg')}
        />
      )}
    </span>
  );
}

export { RunBar, type RunBarProps };
