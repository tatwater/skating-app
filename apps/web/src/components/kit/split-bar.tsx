import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * **The split bar and its key** (promoted from the Rollovers' standing split): one whole divided
 * into its parts, as a bar of segments over a key of each part's label and count.
 *
 * - **Each segment's width is its share** of the parts' sum (flex-grow by value, from a zero
 *   basis), with a hairline gap between them and a 3 px floor, so one body among thousands still
 *   shows. A part of 0 (or less, or not a number) draws no segment, but keeps its place in the key
 *   with its *0*: the key always says every part.
 * - **Inks in order**: the parts take the gray ramp by position (`fg1`, `fg2`, `fg3`, `line2`;
 *   any further part `line2`). A part can step out of the ramp: `tone: 'warn'` (amber, its key's
 *   label amber too) or `tone: 'hatched'` (diagonal hatching in `line2`, for a part that is the
 *   remainder or the outcome rather than a cause).
 * - **`trailing`** sends a part's key to the far end from `sm` up (right-aligned), so the
 *   remainder reads apart from the causes.
 * - **A reader hears the bar once** (`label`, a `role="img"` name); the key beneath is a `dl`,
 *   each label a term and its count (and an optional `sub` line) the details.
 *
 * Counts are drawn with `format` (`en-US` grouping by default). Tokens only.
 */

export type SplitPart = {
  /** Unique among the parts; also the segment's and key's `data-key`. */
  key: string;
  label: ReactNode;
  value: number;
  tone?: 'warn' | 'hatched';
  /** A quiet line under the count. */
  sub?: ReactNode;
  /** The key at the far end from `sm` up. */
  trailing?: boolean;
};

type SplitBarProps = Omit<ComponentProps<'div'>, 'children'> & {
  parts: readonly SplitPart[];
  /** What the bar is, for a reader ("What kept each active body, and what goes dormant"). */
  label: string;
  /** How a count is written; `en-US` grouping unless said. */
  format?: (value: number) => ReactNode;
};

/** The gray ramp, by a part's position. */
const RAMP = ['bg-fg1', 'bg-fg2', 'bg-fg3', 'bg-line2'] as const;
const HATCH =
  'bg-[repeating-linear-gradient(135deg,var(--line2)_0_2px,transparent_2px_6px)] shadow-[inset_0_0_0_1px_var(--line2)]';

/** A part's fill: its tone's, else its place on the ramp. */
export function splitFill(part: Pick<SplitPart, 'tone'>, index: number): string {
  if (part.tone === 'hatched') return HATCH;
  if (part.tone === 'warn') return 'bg-warn';
  return RAMP[index] ?? 'bg-line2';
}

/** Whether a part draws a segment: a positive, finite count. */
export const drawsSegment = (value: number): boolean => Number.isFinite(value) && value > 0;

const defaultFormat = (value: number) => value.toLocaleString('en-US');

function SplitBar({ parts, label, format = defaultFormat, className, ...props }: SplitBarProps) {
  return (
    <div
      data-slot="split-bar"
      className={cn('flex flex-col gap-(--space-2_5)', className)}
      {...props}
    >
      <div role="img" aria-label={label} className="flex h-(--space-5) gap-[2px]">
        {parts.map((p, i) =>
          drawsSegment(p.value) ? (
            <i
              key={p.key}
              data-slot="split-part"
              data-key={p.key}
              className={cn('block min-w-[3px]', splitFill(p, i))}
              style={{ flexGrow: p.value, flexBasis: 0 }}
            />
          ) : null,
        )}
      </div>
      <dl className="m-0 flex flex-wrap gap-x-(--space-5) gap-y-(--space-3)">
        {parts.map((p, i) => (
          <div
            key={p.key}
            data-slot="split-key"
            data-key={p.key}
            className={cn(
              'flex flex-col gap-(--space-1_5)',
              p.trailing === true && 'sm:ms-auto sm:items-end',
            )}
          >
            <dt
              className={cn(
                'flex items-center gap-(--space-1_5) text-kick leading-none font-semibold tracking-kick uppercase',
                p.tone === 'warn' ? 'text-warn' : 'text-fg3',
              )}
            >
              <i aria-hidden="true" className={cn('inline-block size-[9px]', splitFill(p, i))} />
              {p.label}
            </dt>
            <dd className="m-0 font-(family-name:--family-mono) text-row leading-none text-fg">
              {format(p.value)}
            </dd>
            {p.sub !== undefined && (
              <dd className="m-0 text-trim text-assist leading-list text-fg3">{p.sub}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

export { SplitBar, type SplitBarProps };
