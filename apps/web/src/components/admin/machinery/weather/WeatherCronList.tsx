import { MiddleList, type MiddleListItem } from '@/components/kit/middle-list';
import { cn } from '@/lib/utils';

import type { CronTone } from '../crons/cronModel';
import {
  orderCrons,
  rowSubLine,
  rowWhen,
  type WeatherCronView,
  type WeatherPageView,
} from './weatherModel';
import * as W from './weatherWords';

/**
 * **The seven crons, next run first** (board 6.5's list) on the kit's middle list: anything failed
 * or cut off first, then gone quiet or late, then running, then by when each is next due (an
 * interval's estimated for the order only, never drawn). Each row: its square in its state's tone,
 * its name, its schedule in words — an interval cron's interval and last tick, a fixed-time one's
 * cadence and next run in the viewer's clock (its time with the zone its tooltip) — then the run's step or
 * word or what it last did; the right column the age of its last run while all is well, else its
 * state's word (*Running*, *Late*, *Failed*, *Cut off*, *Not recorded yet*).
 */

const SQUARE: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

const WHEN: Record<CronTone, string> = {
  bad: 'text-bad uppercase tracking-micro text-kick font-medium',
  warn: 'text-warn uppercase tracking-micro text-kick font-medium',
  live: 'text-fg uppercase tracking-micro text-kick font-medium',
  quiet: 'text-fg3',
  hollow: 'text-fg3 uppercase tracking-micro text-kick font-medium',
};

const TAIL: Record<CronTone, string> = {
  bad: 'text-bad',
  warn: 'text-warn',
  live: 'text-fg1',
  quiet: 'text-fg3',
  hollow: 'text-fg3',
};

export type WeatherCronListProps = {
  page: WeatherPageView;
  selected: string | null;
  onOpen: (job: WeatherCronView['job']) => void;
  now: number;
  timeZone?: string;
  className?: string;
};

export function WeatherCronList({
  page,
  selected,
  onOpen,
  now,
  timeZone,
  className,
}: WeatherCronListProps) {
  const items: MiddleListItem[] = orderCrons(page.crons, now, page.failing).map(
    ({ cron, reading }) => {
      const sub = rowSubLine(cron, reading, page, timeZone, now);
      return {
        id: cron.job,
        title: W.CRON_NAMES[cron.job],
        leading: (
          <span
            aria-hidden="true"
            data-slot="cron-square"
            data-tone={reading.tone}
            className={cn('block size-(--stroke-tick) shrink-0', SQUARE[reading.tone])}
          />
        ),
        sub: (
          <span
            data-slot="cron-row-sub"
            data-state={reading.state}
            {...(sub.title !== null && { title: sub.title })}
          >
            {sub.parts.join(' · ')}
            {sub.tail !== null && (
              <>
                {' · '}
                <span data-slot="cron-row-tail" className={TAIL[sub.tailTone]}>
                  {sub.tail}
                </span>
              </>
            )}
          </span>
        ),
        meta: (
          <span
            data-slot="cron-row-when"
            data-state={reading.state}
            className={cn(
              'font-(family-name:--family-mono) text-mono-sm whitespace-nowrap',
              WHEN[reading.tone],
            )}
          >
            {rowWhen(reading, now)}
          </span>
        ),
      };
    },
  );
  return (
    <div data-slot="weather-cron-list" className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
        <span className="text-row leading-none font-medium text-fg">{W.LIST_TITLE}</span>
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {W.LIST_ORDER}
        </span>
      </div>
      <MiddleList
        label={W.LIST_LABEL}
        items={items}
        emptyLabel={W.NOTHING_RECORDED}
        selectedId={selected}
        onOpen={(id) => onOpen(id as WeatherCronView['job'])}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
