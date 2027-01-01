import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import { errorClassLine, retryHelps } from '../words/machineryWords';
import { shortWhen } from './cronFormat';
import type { CronWorkView } from './cronViews';
import { WORK_WORDS } from './cronWords';

/**
 * **What a cron has stuck, and why** — one row for each kind of work failing the same way: what it is,
 * whether it's parked or still being tried, the last error in plain words with its recorded class
 * beside it (what to search the logs for), how often and since when, and whether another try can help,
 * so *Run now* isn't a guess. Work counted with nothing here to explain it points to the cron's own
 * page. Counts only, never whose. The state is a word as well as a color.
 */
export function CronWorkList({
  work,
  now,
  timeZone,
}: {
  work: CronWorkView;
  now: number;
  timeZone?: string;
}) {
  const count = work.parked + work.failing;
  const explained = work.groups.reduce((n, g) => n + g.count, 0);
  return (
    <Section
      data-slot="cron-work"
      title={WORK_WORDS.title}
      count={{ count, capped: work.capped }}
      level={3}
    >
      {explained < count && (
        <p data-slot="cron-work-elsewhere" className="m-0 text-assist leading-snug text-fg1">
          {WORK_WORDS.elsewhere}
        </p>
      )}
      {work.groups.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-(--space-4) p-0">
          {work.groups.map((g) => {
            const last = shortWhen(g.lastAt, now, timeZone);
            const tone = g.parked ? 'text-bad' : 'text-warn';
            return (
              <li
                key={`${g.what}:${g.parked}:${g.errorClass}`}
                data-slot="cron-work-row"
                data-parked={g.parked ? '' : undefined}
                className="flex flex-col gap-(--space-1_5)"
              >
                <div className="flex items-baseline justify-between gap-(--space-3)">
                  <b className="min-w-0 text-body leading-snug font-medium text-fg">
                    {WORK_WORDS.what(g.what, g.count, g.capped)}
                  </b>
                  <span
                    className={cn(
                      'shrink-0 font-(family-name:--family-mono) text-kick leading-none font-medium tracking-micro uppercase',
                      tone,
                    )}
                  >
                    {g.parked ? WORK_WORDS.parked : WORK_WORDS.failing}
                  </span>
                </div>
                <p data-slot="cron-work-why" className={cn('m-0 text-assist leading-snug', tone)}>
                  {errorClassLine(g.errorClass)}
                  <span className="ml-(--space-2) font-(family-name:--family-mono) text-mono-sm text-fg3">
                    {g.errorClass}
                  </span>
                </p>
                <p data-slot="cron-work-helps" className="m-0 text-assist leading-snug text-fg1">
                  {WORK_WORDS.helps[retryHelps(g.errorClass)](last)}
                </p>
                <p
                  data-slot="cron-work-history"
                  className="m-0 font-(family-name:--family-mono) text-mono-sm leading-snug text-fg3"
                >
                  {WORK_WORDS.history(g.attempts, g.count, shortWhen(g.since, now, timeZone), last)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
