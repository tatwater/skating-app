import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { Section } from '@/components/kit/section-slug';
import { StatTile } from '@/components/kit/stat-tile';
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
  const own = spec.statsOf?.(cron.job, cron) ?? [];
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
        {/* The scaffold's tiles, then the family's, in one row that wraps: each tile its content's
            width and a dotted rule before it, the rule of the first in each row clipped away, so a
            tile wrapped onto the next row sits flush, never indented (a phone stacks them). */}
        <div
          data-slot="detail-stats"
          className="shrink-0 overflow-hidden border-0 border-b border-solid border-line pt-(--space-3_5) pb-(--space-3)"
        >
          <div className="-ms-(--space-3) flex flex-wrap gap-y-(--space-3_5)">
            {[...stats, ...own].map((s) => (
              <div
                key={s.key}
                data-slot="stat-cell"
                // A value too wide for a narrow pane lets its unit wrap under it, never clipped.
                className="min-w-0 max-w-full border-0 border-s-(length:--stroke-hair) border-dotted border-line px-(--space-3) py-(--space-0_5) [&_[data-slot=value]]:whitespace-normal"
              >
                <StatTile
                  data-slot={`stat-${s.key}`}
                  label={s.label}
                  value={s.value}
                  {...(s.unit !== undefined && { unit: s.unit })}
                  {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
                  {...(s.sub !== undefined && { sub: s.sub })}
                />
              </div>
            ))}
          </div>
        </div>
        {sections !== null && <div data-slot="detail-sections">{sections}</div>}
        {/* The runs fit the pane at any width (their narrow layout on a phone): nothing sideways. */}
        <div data-slot="detail-runs" className="min-w-0">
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
