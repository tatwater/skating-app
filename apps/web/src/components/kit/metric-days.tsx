import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

import { SkeletonText } from './skeleton';

/**
 * **A number's recent days** (promoted from Machinery's *What we track*): a small bar a day, its
 * figure and its day, the newest last.
 *
 * - **Bars against the largest**: each day with a number stands as tall (or, lying down, as long)
 *   as its share of the days' largest, never less than a sliver (2 %), so a day of 0 still shows it
 *   was counted. A negative number stands as a sliver.
 * - **A day without a number is never a zero**: it draws a dotted rule where the bar would be, and
 *   its figure is the caller's words for why (*Not written*, *Not recorded*). A figure is in the
 *   mono unless the caller marks it `note` (words about the day, in prose ink) — the caller's
 *   call, since a day can have a record but no single number to draw.
 * - **Two layouts by the nearest container's width** (the caller's `@container`, never its own —
 *   so a page lays its days out by its pane, and must not put another container between them):
 *   under 36 rem the days lie in rows (the day's words, the bar, the figure); from 36 rem they
 *   stand in columns, one per day however many, the day's two short lines (`short`) under each
 *   bar, so two weeks fit without cutting.
 * - **On its way or failed** (`state`): a skeleton of its box, never empty days. A failure is the
 *   caller's to say elsewhere (a toast).
 *
 * The days, their words and their order are the caller's (`days`); a reader hears the list by
 * `aria-label`, and each day's title is its words and figure. Tokens only.
 */

export type MetricDay = {
  /** Unique among the days (a date); also the item's `data-date`. */
  key: string;
  /** The day in words, for the rows layout and the title ("Mon 13 Oct"). */
  day: string;
  /** The day's two short lines under a column ("Mon", "13"). */
  short: readonly [string, string];
  /** The day's number; `null` is a day with none, drawn as a dotted rule. */
  value: number | null;
  /** What the day says under its bar. */
  figure: string;
  /** The figure is words about the day, not a number: prose ink, not mono. */
  note?: boolean;
  /** The day's kind, for the caller's own hooks (`data-kind`). */
  kind?: string;
};

type MetricDaysProps = Omit<ComponentProps<'section'>, 'children'> & {
  days: readonly MetricDay[];
  /** The kicker over the days ("The last 14 UTC days"). */
  heading: string;
  /** What a reader hears the days as. */
  'aria-label': string;
  /** `ready` unless on its way or failed. */
  state?: 'ready' | 'loading' | 'failed';
};

/** The least a day with a number stands, as a share of the largest. */
export const DAY_SLIVER = 0.02;

/**
 * Each day's bar as a share of the days' largest number, 0–1 — `null` for a day without one (or
 * with one that isn't a finite number). A day with a number never stands under {@link DAY_SLIVER};
 * when no day is above 0, every bar is a sliver.
 */
export function dayHeights(values: readonly (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...values.map((v) => (v !== null && Number.isFinite(v) ? v : 0)));
  return values.map((v) => {
    if (v === null || !Number.isFinite(v)) return null;
    const share = max <= 0 ? 0 : Math.max(0, v) / max;
    return Math.max(share, DAY_SLIVER);
  });
}

function MetricDays({
  days,
  heading,
  state = 'ready',
  'aria-label': label,
  className,
  ...props
}: MetricDaysProps) {
  if (state !== 'ready') {
    return (
      <div
        data-slot="metric-days-held"
        data-state={state}
        {...(state === 'loading' && { 'aria-busy': true })}
        className={cn('flex flex-col gap-(--space-2)', className)}
        {...(props as ComponentProps<'div'>)}
      >
        <SkeletonText className="text-kick" width="10rem" />
        <SkeletonText className="text-row" width="100%" />
        <SkeletonText className="text-row" width="80%" />
      </div>
    );
  }
  const heights = dayHeights(days.map((d) => d.value));
  return (
    <section
      data-slot="metric-days"
      aria-label={label}
      className={cn('flex min-w-0 flex-col gap-(--space-3)', className)}
      {...props}
    >
      <h3 className="m-0 text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
        {heading}
      </h3>
      <ol
        // A column a day, however many days there are.
        style={{ ['--days' as string]: `repeat(${Math.max(1, days.length)}, minmax(0, 1fr))` }}
        className="m-0 grid list-none gap-(--space-1_5) p-0 @[36rem]:grid-cols-(--days) @[36rem]:gap-(--space-1)"
      >
        {days.map((d, i) => {
          const height = heights[i] ?? null;
          return (
            <li
              key={d.key}
              data-slot="metric-day"
              data-date={d.key}
              {...(d.kind !== undefined && { 'data-kind': d.kind })}
              title={`${d.day} · ${d.figure}`}
              className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-(--space-2) @[36rem]:flex @[36rem]:flex-col-reverse @[36rem]:items-stretch @[36rem]:gap-(--space-1)"
            >
              <span
                data-slot="day-words"
                className="truncate text-assist leading-none text-fg3 @[36rem]:hidden"
              >
                {d.day}
              </span>
              <span
                aria-hidden="true"
                className="hidden flex-col items-center gap-(--space-0_5) text-assist leading-none text-fg3 @[36rem]:flex"
              >
                <span>{d.short[0]}</span>
                <span className="font-(family-name:--family-mono) tabular-nums">{d.short[1]}</span>
              </span>
              <span className="relative flex h-(--stroke-tick) min-w-0 items-center @[36rem]:h-(--space-14) @[36rem]:items-end @[36rem]:justify-center">
                {height !== null ? (
                  <span
                    data-slot="day-bar"
                    style={{ ['--h' as string]: height }}
                    className="block h-full w-[calc(var(--h)*100%)] bg-fg2 @[36rem]:h-[calc(var(--h)*100%)] @[36rem]:w-full"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="block h-0 w-full border-0 border-t-(length:--stroke-hair) border-dotted border-line2"
                  />
                )}
              </span>
              <span
                data-slot="day-figure"
                className={cn(
                  'text-right leading-tight @[36rem]:text-center',
                  d.note === true
                    ? 'text-assist text-fg3'
                    : 'font-(family-name:--family-mono) text-mono-sm text-fg2 tabular-nums',
                )}
              >
                {d.figure}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export { MetricDays, type MetricDaysProps };
