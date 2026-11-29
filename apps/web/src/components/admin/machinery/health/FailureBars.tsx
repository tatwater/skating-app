import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';

import type { HealthBar } from './healthModel';
import * as H from './healthWords';

/**
 * ***Failures · last 7 days*** (board 6.0): a stacked bar a day — red for failures that stayed
 * failed, kills, stalls and the laptop's failed or stalled runs; amber for late spells and failures
 * that recovered the same day — today live, each bar's tooltip naming the crons. A day the rollup
 * kept no record of is drawn as no record (a dashed stub and a dash), never as a quiet day (a flat
 * baseline). Kit-shaped (`StackedDayBars`): a promotion candidate.
 */

/** The bars' drawing height; a day's bar is its count over the week's busiest (at least 4). */
const AREA_PX = 78;
const FLOOR = 4;

export function FailureBars({
  bars,
  failed = false,
}: {
  bars: readonly HealthBar[] | null;
  /** The read failed (a toast said so): the place stays empty. */
  failed?: boolean;
}) {
  return (
    <Section
      data-slot="health-failures"
      title={H.HEALTH_SECTIONS.failures}
      end={
        <span className="flex items-center gap-(--space-3_5) text-assist leading-none text-fg3">
          <Key className="bg-bad" label={H.FAILED_OR_STALLED} />
          <Key className="bg-warn" label={H.LATE_OR_RETRIED} />
        </span>
      }
    >
      {bars === null && failed ? (
        <div data-slot="health-bars-failed" aria-hidden="true" className="h-[7.5rem]" />
      ) : bars === null ? (
        <SkeletonText data-slot="health-bars-loading" className="h-[7.5rem]" width="100%" />
      ) : (
        <StackedDayBars bars={bars} />
      )}
    </Section>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-(--space-1_5) normal-case">
      <span aria-hidden="true" className={cn('inline-block size-[0.5rem]', className)} />
      {label}
    </span>
  );
}

/** The day bars themselves. */
export function StackedDayBars({ bars }: { bars: readonly HealthBar[] }) {
  const scale = Math.max(FLOOR, ...bars.filter((b) => b.recorded).map((b) => b.red + b.amber));
  return (
    <ol
      data-slot="health-bars"
      className="m-0 grid list-none grid-flow-col auto-cols-fr gap-x-(--space-2_5) p-0"
    >
      {bars.map((bar) => {
        const total = bar.red + bar.amber;
        const px = (n: number) => `${(AREA_PX * n) / scale}px`;
        return (
          <li key={bar.day} className="flex min-w-0 flex-col">
            <Tooltip>
              <TooltipTrigger
                render={
                  <div
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: the bar's tooltip names its crons, for the keyboard too.
                    tabIndex={0}
                    role="img"
                    aria-label={
                      bar.recorded ? H.barLabel(bar.label, bar.red, bar.amber) : bar.tooltip
                    }
                    data-slot="health-bar"
                    data-day={bar.day}
                    data-recorded={bar.recorded ? '' : undefined}
                    data-today={bar.today ? '' : undefined}
                    data-red={bar.red}
                    data-amber={bar.amber}
                    className={cn(
                      'flex h-[5.8125rem] flex-col justify-end border-0 border-b border-line2 outline-none focus-visible:shadow-focus',
                      bar.recorded ? 'border-solid' : 'border-dashed',
                    )}
                  />
                }
              >
                {!bar.recorded ? (
                  <span
                    data-slot="health-bar-none"
                    className="mx-auto mb-(--space-1) font-(family-name:--family-mono) text-kick leading-none text-fg3"
                  >
                    —
                  </span>
                ) : (
                  total > 0 && (
                    <>
                      <span className="mx-auto mb-(--space-1) font-(family-name:--family-mono) text-kick leading-none font-medium text-fg1 tabular-nums">
                        {total.toLocaleString('en-US')}
                      </span>
                      {bar.amber > 0 && (
                        <span
                          data-slot="health-bar-amber"
                          className="block bg-warn"
                          style={{ height: px(bar.amber) }}
                        />
                      )}
                      {bar.red > 0 && (
                        <span
                          data-slot="health-bar-red"
                          className={cn('block bg-bad', bar.amber > 0 && 'mt-[2px]')}
                          style={{ height: px(bar.red) }}
                        />
                      )}
                    </>
                  )
                )}
              </TooltipTrigger>
              <TooltipContent>{bar.tooltip}</TooltipContent>
            </Tooltip>
            <span
              className={cn(
                'pt-(--space-2) text-center font-(family-name:--family-mono) text-kick leading-none tracking-micro uppercase',
                bar.today ? 'text-fg' : 'text-fg3',
              )}
            >
              {bar.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
