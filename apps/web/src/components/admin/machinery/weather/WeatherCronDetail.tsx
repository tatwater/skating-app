import type { ReactElement, ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import { clock } from '../corpus/runFormat';
import { CronCauseList, causeWords } from '../crons';
import {
  assistLine,
  badgeTone,
  chainOpen,
  detailStateWords,
  detailStats,
  FAILING_CRON,
  runOf,
  type SentinelFacts,
  WATCH,
  type WeatherCronView,
  type WeatherPageView,
  type WeatherReading,
} from './weatherModel';
import * as W from './weatherWords';

/**
 * **The selected cron** (board 6.5's detail): its name and its state (*Running · step 9*, *No word
 * since 02:40*, *Stopped after step 9*, or the card's word — never *retrying*: nothing retries,
 * ruling 18); its four stats (the design's table, per cron); the assist line, true to what the
 * pipeline does; its failures by cause; the work still failing for it; *This run* (the run's lines,
 * followed while its chain is open); and its runs in place. The floating bar sits at its foot.
 */
export type WeatherCronDetailProps = {
  cron: WeatherCronView;
  reading: WeatherReading;
  page: WeatherPageView;
  sentinels: SentinelFacts;
  now: number;
  timeZone?: string;
  /** *This run*'s log (the route's live log; a story's fixture lines). */
  log: ReactNode;
  /** The runs in place (W4's runs pane; a story's fixture table). */
  runs: ReactNode;
  /** The watch's record on Seasons: the router's link, or `null` for a viewer it isn't open to. */
  seasonsLink?: ReactElement | null;
  /** The floating bar. */
  actions?: ReactNode;
};

export function WeatherCronDetail({
  cron,
  reading,
  page,
  sentinels,
  now,
  timeZone,
  log,
  runs,
  seasonsLink = null,
  actions,
}: WeatherCronDetailProps) {
  const run = runOf(cron);
  const stats = detailStats(cron, page, causeWords, sentinels, timeZone);
  const assist = assistLine(cron, reading, page, now, timeZone);
  const failing = page.failing.filter((f) => FAILING_CRON[f.job] === cron.job);
  const causes = run?.causes ?? [];
  return (
    <div data-slot="weather-detail" data-job={cron.job} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-(--space-3) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
        <h2
          data-slot="detail-title"
          className="m-0 min-w-0 flex-1 truncate text-disp leading-none font-semibold tracking-[0.08em] text-fg uppercase"
        >
          {W.CRON_NAMES[cron.job]}
        </h2>
        <Badge
          data-slot="detail-state"
          data-state={reading.state}
          variant="solid"
          tone={badgeTone(reading)}
        >
          {detailStateWords(cron, reading, timeZone)}
        </Badge>
      </div>
      <div
        data-slot="detail-scroll"
        className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pb-(--space-20)"
      >
        <StatGrid
          data-slot="detail-stats"
          columns={stats.length}
          // The board's cells take their content's width, the last the rest.
          style={{
            gridTemplateColumns: `repeat(${Math.max(0, stats.length - 1)}, max-content) minmax(0, 1fr)`,
          }}
          className="border-0 border-b border-solid border-line pt-(--space-3_5) pb-(--space-3)"
        >
          {stats.map((s) => (
            <StatTile
              key={s.key}
              data-slot={`stat-${s.key}`}
              label={s.label}
              value={s.value}
              {...(s.unit !== undefined && { unit: s.unit })}
              {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
              {...(s.sub !== undefined && { sub: s.sub })}
            />
          ))}
        </StatGrid>
        {assist !== null && (
          <Note data-slot="detail-assist" tone={assist.tone}>
            {assist.text}
          </Note>
        )}
        {cron.job === WATCH && seasonsLink !== null && (
          <p
            data-slot="detail-record"
            className="m-0 flex items-center gap-(--space-2) text-row text-fg2"
          >
            {W.ITS_RECORD}
            <Button
              variant="link"
              size="xs"
              data-slot="seasons-link"
              nativeButton={false}
              render={seasonsLink}
            >
              {W.SEASONS_LINK}
            </Button>
          </p>
        )}
        {causes.length > 0 && (
          <Section
            data-slot="detail-causes"
            title={W.FAILURES_BY_CAUSE}
            count={causes.reduce((sum, c) => sum + c.count, 0)}
          >
            <CronCauseList causes={causes} />
          </Section>
        )}
        {failing.length > 0 && (
          <Section
            data-slot="detail-failing"
            title={W.STILL_FAILING}
            count={failing.length}
            tone="warn"
          >
            <ul className="m-0 flex list-none flex-col gap-(--space-1_5) p-0">
              {failing.map((f) => (
                <li
                  key={`${f.job}:${f.key}`}
                  data-slot="failing-row"
                  className="flex min-w-0 items-baseline gap-(--space-3) text-row"
                >
                  <span className="min-w-0 truncate font-(family-name:--family-mono) text-mono-sm text-fg1">
                    {f.key}
                  </span>
                  <span className="shrink-0 text-fg2">{f.errorClass}</span>
                  <span className="ms-auto shrink-0 text-assist text-fg3">
                    {W.failingRow(f.attempts, clock(f.firstFailedAt, timeZone))}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {run !== null && (
          <Section
            data-slot="detail-this-run"
            title={chainOpen(run) ? W.THIS_RUN : W.LAST_RUN}
            {...(chainOpen(run) && {
              end: (
                <span className={cn('text-kick font-medium tracking-micro text-fg2 uppercase')}>
                  {W.LIVE}
                </span>
              ),
            })}
          >
            {log}
          </Section>
        )}
        <Section
          data-slot="detail-runs"
          title={W.RUNS}
          end={
            <span className="text-kick font-medium tracking-micro text-fg3 uppercase">
              {W.NEWEST_FIRST}
            </span>
          }
        >
          {runs}
        </Section>
      </div>
      {actions}
    </div>
  );
}
