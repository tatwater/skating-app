import { Radio as RadioPrimitive } from '@base-ui/react/radio';
import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { RadioGroup } from '@/components/kit/radio';
import { cn } from '@/lib/utils';

import { ShareBar } from './ShareBar';

/**
 * **Holder rows** — a kit candidate (B01-7b; board 4.5's *Who could hold it*): the bodies that could
 * take a piece of water, one row each, with how much of it each holds against the share a holder
 * needs, and what taking it would keep.
 *
 * - **A row is a radio** (Review 11 rule 3): the circle, the body's name, *Suggested* on the one the
 *   queue suggests, a sub-line under it (its acres, whether it touches); then the share as a
 *   `ShareBar` against the threshold's tick (the column's head says what the tick is: *25 %*, the
 *   Make-a-bay floor, its title *25 % overlap*), the
 *   share as a figure, and what it keeps (*48 of 112 ac*).
 * - **The pick is a 1 px bright edge** round the row over a lifted ground (Review 9 rule 7); picking
 *   moves the pick, the bar's button (named for it) applies it.
 * - **A row that isn't a choice** (`disabled`: smaller than the water, itself a bay, refused) is
 *   drawn under the choices' names, quiet, its `note` spanning the figures — never a radio to press.
 * - **Read only** (a decided task, or nothing to apply a pick with): the rows and figures, no pick.
 * - **Table rules**: a dotted hairline between rows, none under the last (Review 10 rule 2).
 *
 * Promoting it: as `ChoiceRows`, its circle is `kit/radio`'s `Dot`, redrawn here; its bar is the
 * `ShareBar` candidate beside it.
 */

export type HolderRow<V extends string = string> = {
  value: V;
  /** The body's name, set as the row's word; its name for a reader too. */
  name: string;
  /** Under the name: its acres, whether it touches ("4,468 ac · touching"). */
  sub?: ReactNode;
  suggested?: boolean;
  /** Not a choice: drawn quiet, its note across the figures. */
  disabled?: boolean;
  /** Why it isn't a choice, across the figures (a disabled row's). */
  note?: ReactNode;
  /** The share it holds, 0–1. */
  share: number;
  /** The share as the row writes it ("43 %"). */
  figure: string;
  /** What taking it would keep ("48 of 112 ac"); none draws none. */
  kept?: ReactNode;
};

export type HolderRowsProps<V extends string = string> = {
  rows: readonly HolderRow<V>[];
  value: V | null;
  onValueChange?: (value: V) => void;
  readOnly?: boolean;
  /** The share a holder needs: the tick on every bar. */
  threshold: number;
  /**
   * The column heads: the body, the bar (*25 %*: the tick's words; `barTitle`, what the tick is, its
   * tooltip and each bar's description), the share, what it keeps.
   */
  heads: { body: string; bar: string; barTitle?: string; share: string; kept: string };
  suggestedLabel?: string;
  'aria-label': string;
  className?: string;
};

const GRID =
  'grid grid-cols-[minmax(0,15.75rem)_minmax(0,1fr)_3.375rem_7.375rem] items-center gap-x-(--space-4_5) @max-[36rem]:grid-cols-[minmax(0,1fr)_3.375rem]';
const HEAD =
  'text-kick leading-none font-semibold tracking-kick text-fg3 uppercase whitespace-nowrap';

export function HolderRows<V extends string = string>({
  rows,
  value,
  onValueChange,
  readOnly = false,
  threshold,
  heads,
  suggestedLabel = 'Suggested',
  className,
  ...props
}: HolderRowsProps<V>) {
  const picked = rows.findIndex((r) => r.value === value);
  return (
    <div data-slot="holder-rows" className={cn('@container flex min-w-0 flex-col', className)}>
      <div
        aria-hidden="true"
        data-slot="holder-head"
        className={cn(
          GRID,
          'border-0 border-b-(length:--stroke-hair) border-solid border-line2 px-(--space-3) pb-(--space-2)',
        )}
      >
        <span className={HEAD}>{heads.body}</span>
        <span className={cn(HEAD, 'relative h-[1em] @max-[36rem]:hidden')}>
          {/* The tick's words, over the tick. */}
          <span
            data-slot="holder-tick-words"
            title={heads.barTitle}
            className="absolute -translate-x-1/2"
            style={{ left: `${Math.min(100, Math.max(0, threshold * 100))}%` }}
          >
            {heads.bar}
          </span>
        </span>
        <span className={cn(HEAD, 'text-end')}>{heads.share}</span>
        <span className={cn(HEAD, 'text-end @max-[36rem]:hidden')}>{heads.kept}</span>
      </div>
      <RadioGroup
        aria-label={props['aria-label']}
        value={value}
        readOnly={readOnly}
        onValueChange={(v) => onValueChange?.(v as V)}
        className="flex-col"
      >
        {rows.map((r, i) => (
          <RadioPrimitive.Root
            key={r.value}
            value={r.value}
            disabled={r.disabled === true}
            aria-label={r.name}
            data-slot="holder-row"
            data-suggested={r.suggested ? '' : undefined}
            data-before-pick={i === picked - 1 ? '' : undefined}
            data-last={i === rows.length - 1 ? '' : undefined}
            className={cn(
              GRID,
              'group/holder min-h-[3.125rem] px-(--space-3) py-(--space-2) text-start',
              'border-0 border-b-(length:--stroke-hair) border-dotted border-line data-last:border-b-transparent data-before-pick:border-b-transparent',
              'cursor-pointer rounded-container outline-none',
              'transition-[background-color,box-shadow] duration-(--duration-fast) ease-standard',
              '[--rim:var(--fg3)] lit:not-data-checked:[--rim:var(--fg2)] data-checked:[--rim:var(--fg)]',
              'lit:not-data-checked:bg-lift-03 data-checked:border-b-transparent data-checked:bg-lift-05 data-checked:inset-ring data-checked:inset-ring-fg',
              'focus-visible:shadow-focus',
              'data-disabled:cursor-default data-disabled:lit:bg-transparent',
              'data-readonly:cursor-default data-readonly:lit:bg-transparent',
            )}
          >
            <span className="flex min-w-0 flex-col gap-(--space-1)">
              <span className="flex min-w-0 items-center gap-(--space-2_5)">
                {r.disabled !== true && (
                  <span
                    data-slot="holder-dot"
                    className="relative inline-flex size-(--type-kick) shrink-0 rounded-full border border-solid border-(--rim) transition-[border-color] duration-(--duration-instant) ease-standard"
                  >
                    <RadioPrimitive.Indicator className="absolute inset-[2px] rounded-full bg-(--rim)" />
                  </span>
                )}
                <span
                  data-slot="holder-name"
                  className={cn(
                    'min-w-0 truncate text-body leading-tight font-medium',
                    r.disabled === true
                      ? // Under the choices' names: past the circle and its gap.
                        'ps-[calc(var(--type-kick)+var(--space-2_5))] text-fg2'
                      : 'text-fg1 group-data-checked/holder:text-fg',
                  )}
                >
                  {r.name}
                </span>
                {r.suggested && (
                  <Badge variant="outline" data-slot="holder-suggested">
                    {suggestedLabel}
                  </Badge>
                )}
              </span>
              {r.sub != null && (
                <span
                  data-slot="holder-sub"
                  // Under the name, past the circle and its gap.
                  className="min-w-0 truncate ps-[calc(var(--type-kick)+var(--space-2_5))] text-assist leading-none text-fg3"
                >
                  {r.sub}
                </span>
              )}
            </span>
            {r.disabled === true && r.note != null ? (
              <span
                data-slot="holder-note"
                className="col-span-3 min-w-0 text-assist leading-snug text-fg3 @max-[36rem]:col-span-1"
              >
                {r.note}
              </span>
            ) : (
              <>
                <span className="flex min-w-0 items-center @max-[36rem]:hidden">
                  <ShareBar
                    share={r.share}
                    threshold={threshold}
                    label={
                      heads.barTitle === undefined
                        ? `${r.name} · ${r.figure}`
                        : `${r.name} · ${r.figure} · the tick at ${heads.barTitle}`
                    }
                    lit={r.value === value}
                    className="w-full"
                  />
                </span>
                <span
                  data-slot="holder-figure"
                  className={cn(
                    'text-end font-(family-name:--family-mono) text-mono-sm tabular-nums whitespace-nowrap',
                    r.disabled === true ? 'text-fg3' : 'text-fg',
                  )}
                >
                  {r.figure}
                </span>
                <span
                  data-slot="holder-kept"
                  className={cn(
                    'min-w-0 truncate text-end text-assist whitespace-nowrap @max-[36rem]:hidden',
                    r.disabled === true ? 'text-fg3' : 'text-fg1',
                  )}
                >
                  {r.kept}
                </span>
              </>
            )}
          </RadioPrimitive.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
