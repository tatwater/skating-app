import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { HEALTH_WORD_TITLE } from '../words/machineryWords';
import {
  badgeToneOf,
  type FamilyCronState,
  type FamilyPageSpec,
  familyStatsOf,
  scheduleOfState,
} from './familyModel';
import * as F from './familyWords';

/**
 * **The selected cron** (board 6.9's detail): its head (its title, its schedule — a fixed-time cron's
 * next run in the viewer's clock, the registry's UTC time its tooltip — and its verdict's badge), the
 * scaffold's stats (*Last run*, *Last clean run*, *Last 30 days*) then the family's, the family's
 * sections, its runs, and the action bar floating at its foot. The runs and the bar come in drawn
 * (the page's wired pane and press; a story's fixtures), so the detail reads nothing itself.
 */
export type FamilyCronDetailProps<Job extends string = string> = {
  spec: FamilyPageSpec<Job>;
  cron: FamilyCronState<Job>;
  /** The runs in place, titled (the wired runs pane, or {@link NothingToDoYet}). */
  runs: ReactNode;
  /** The floating bar (`FamilyActionBar`). */
  actions?: ReactNode;
  className?: string;
};

export function FamilyCronDetail<Job extends string>({
  spec,
  cron,
  runs,
  actions,
  className,
}: FamilyCronDetailProps<Job>) {
  const schedule = scheduleOfState(cron);
  const stats = familyStatsOf(spec, cron);
  const own = spec.statsOf?.(cron.job, cron) ?? null;
  const sections = spec.sectionsOf?.(cron.job, cron) ?? null;
  return (
    <div
      data-slot="family-detail"
      data-job={cron.job}
      className={className ?? 'flex min-h-0 flex-1 flex-col'}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
        <h2
          data-slot="detail-title"
          className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-disp leading-none font-semibold tracking-[0.08em] text-fg uppercase"
        >
          {cron.cron.title}
        </h2>
        <span
          data-slot="detail-schedule"
          {...(schedule.title !== null && { title: schedule.title })}
          className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
        >
          {schedule.text}
        </span>
        <Badge
          data-slot="detail-state"
          data-state={cron.verdict.word}
          variant="solid"
          tone={badgeToneOf(cron.verdict)}
        >
          {HEALTH_WORD_TITLE[cron.verdict.word]}
        </Badge>
      </div>
      <div
        data-slot="detail-scroll"
        className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pb-[calc(var(--space-20)_+_var(--space-8))]"
      >
        <div
          data-slot="detail-stats"
          className="flex flex-wrap items-start gap-x-(--space-8) gap-y-(--space-3_5) border-0 border-b border-solid border-line pt-(--space-3_5) pb-(--space-3)"
        >
          <StatGrid
            columns={stats.length}
            // The board's cells take their content's width, wrapping onto a second row on a
            // narrow pane, never sideways.
            style={{
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 8.5rem), max-content))',
            }}
            className="max-w-full"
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
          {own !== null && <div data-slot="detail-own-stats">{own}</div>}
        </div>
        {sections !== null && <div data-slot="detail-sections">{sections}</div>}
        {/* A runs table wider than a phone's pane scrolls in its own box, never the page. */}
        <div data-slot="detail-runs" className="min-w-0 overflow-x-auto">
          {runs}
        </div>
      </div>
      {actions}
    </div>
  );
}

/** The runs' place for a cron with nothing to do yet (Ma152): words that point at its schedule. */
export function NothingToDoYet() {
  return (
    <Section data-slot="family-nothing-yet" title={F.RUNS}>
      <div className="flex flex-col gap-(--space-1_5)">
        <p className="m-0 text-row leading-list font-medium text-fg1">{F.NOTHING_TO_DO_YET}</p>
        <p className="m-0 text-assist leading-list text-fg3">{F.NOTHING_TO_DO_HINT}</p>
      </div>
    </Section>
  );
}
