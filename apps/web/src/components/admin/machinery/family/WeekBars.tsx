import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * **A week of bars** (board 6.9's rows; a kit candidate, proposed and never added here): seven thin
 * bars under a row's right column, oldest first, each as tall as its day's count against the week's
 * largest. A day with nothing is a hairline stub at the foot, so a quiet week reads as a dashed
 * floor rather than nothing at all; a day with trouble is red or amber; a day nobody recorded is a
 * dotted stub, never drawn as a quiet day. Decoration for the eye: the row's words carry the state,
 * and a reader hears the bars as one sentence (`label`).
 *
 * The tones are the console's: `ok` the quiet gray, `amber` the warn ink, `red` the bad ink.
 */

export type WeekBarTone = 'ok' | 'amber' | 'red' | 'none';
export type WeekBar = { value: number; tone: WeekBarTone };

export type WeekBarsProps = Omit<ComponentProps<'span'>, 'children'> & {
  bars: readonly WeekBar[];
  /** What a reader hears for the whole week (*Deleted, last 7 days: 0, 0, 3, …*). */
  label: string;
};

const FILL: Record<WeekBarTone, string> = {
  ok: 'bg-fg2',
  amber: 'bg-warn',
  red: 'bg-bad',
  none: 'bg-transparent',
};

/** The least a day with a count stands. */
const MIN_SHARE = 0.12;
/** A trouble day that changed nothing, beside days that did: visible, never the tallest. */
const TROUBLE_STUB = 0.25;

function WeekBars({ bars, label, className, ...props }: WeekBarsProps) {
  const max = bars.reduce((m, b) => Math.max(m, Number.isFinite(b.value) ? b.value : 0), 0);
  return (
    <span
      role="img"
      aria-label={label}
      data-slot="week-bars"
      className={cn('inline-flex h-(--space-4) shrink-0 items-end gap-(--space-0_5)', className)}
      {...props}
    >
      {bars.map((b, i) => {
        const value = Number.isFinite(b.value) ? Math.max(0, b.value) : 0;
        // A day with trouble always stands up, however little it changed: the color is the point —
        // at its count's height, or a stub of its own when it changed nothing beside busier days
        // (never the week's tallest for a day that removed nothing). A week of nothing but trouble
        // draws its trouble days whole.
        const trouble = b.tone === 'red' || b.tone === 'amber';
        const share =
          value > 0 && max > 0
            ? Math.max(MIN_SHARE, value / max)
            : !trouble
              ? 0
              : max === 0
                ? 1
                : TROUBLE_STUB;
        return (
          <span
            // Seven fixed days, oldest first: the index is the day.
            // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its day's place
            key={i}
            data-slot="week-bar"
            data-tone={b.tone}
            data-value={value}
            className={cn(
              'block w-(--space-1) shrink-0',
              share === 0
                ? cn(
                    'h-(--stroke-hair) border-0 border-b border-line2',
                    b.tone === 'none' ? 'border-dotted' : 'border-solid',
                  )
                : FILL[b.tone],
            )}
            style={share === 0 ? undefined : { height: `${Math.round(share * 100)}%` }}
          />
        );
      })}
    </span>
  );
}

export { WeekBars };
