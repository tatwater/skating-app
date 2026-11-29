import { Meter as MeterPrimitive } from '@base-ui/react/meter';
import type { ComponentProps } from 'react';

import { sharePercent } from '@/components/kit/overlap-gauge';
import { cn } from '@/lib/utils';

/**
 * **Share bar** — a kit candidate (B01-7b; board 4.5's *Held most by* and *Who could hold it*): how
 * much of one shape another holds, as a thin bar read against a tick — the compact row form of the
 * kit's `OverlapGauge` (whose figure and labels a list row has no room for).
 *
 * - **The track** is the meter's 4 px line (`--stroke-now`) in the line ink, filled to the share in
 *   the list ink — the bright ink on a picked or selected row (`in-data-selected`, `lit`).
 * - **The tick** across it marks the threshold (the Make-a-bay floor, a quarter), a hairline
 *   standing proud of the track, as the board's `.g b`.
 * - **The figure is the caller's to draw** beside it (`sharePercent`, floored, so a row never claims
 *   a share it doesn't have); the bar is a `meter` whose name says the share in words.
 * - **Its width is the caller's** (`className`): the list's 5.75 rem, the candidate rows' column.
 *
 * Tokens only; the words are props (the handler's), so it is promoted unchanged.
 */

type ShareBarProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** The share held, 0–1 (clamped to it). */
  share: number;
  /** The tick, 0–1; none draws no tick. */
  threshold?: number;
  /** The bar's name for a reader ("Newfound Lake holds 43 %"). */
  label: string;
  /** Drawn in the bright ink (a picked candidate). */
  lit?: boolean;
};

/**
 * Where a tick (or the words over it) sits across a bar, as a CSS `left`: the one rule the bar's tick
 * and the holder rows' head share, so the words always stand over the tick.
 */
export const tickLeft = (v: number) => `${Math.min(100, Math.max(0, v * 100))}%`;

function ShareBar({ share, threshold, label, lit = false, className, ...props }: ShareBarProps) {
  return (
    <div
      data-slot="share-bar"
      data-lit={lit ? '' : undefined}
      className={cn('relative h-(--space-3) w-[5.75rem] shrink-0', className)}
      {...props}
    >
      <MeterPrimitive.Root
        value={sharePercent(share)}
        min={0}
        max={100}
        aria-label={label}
        className="absolute inset-x-0 top-1/2 -translate-y-1/2"
      >
        <MeterPrimitive.Track className="block h-(--stroke-now) w-full bg-line">
          <MeterPrimitive.Indicator
            data-slot="share-bar-fill"
            className="block h-full bg-fg2 in-data-lit:bg-fg in-data-selected:bg-fg"
          />
        </MeterPrimitive.Track>
      </MeterPrimitive.Root>
      {threshold !== undefined && (
        <span
          data-slot="share-bar-tick"
          aria-hidden="true"
          className="absolute inset-y-0 w-(--stroke-hair) bg-fg2"
          style={{ left: tickLeft(threshold) }}
        />
      )}
    </div>
  );
}

export { ShareBar, type ShareBarProps };
