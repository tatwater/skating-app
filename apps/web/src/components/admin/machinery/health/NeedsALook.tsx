import { HEALTH_FAMILY_TITLE } from '@skating/core';

import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import { healthHref } from '../healthSearch';
import type { HealthRunnableJob } from '../machineryTypes';
import { HEALTH_WORD_TITLE } from '../words/machineryWords';
import type { NeedsALookRow, RunNowGate } from './healthModel';
import { GoLink, type LinkTo, RunNowButton, TONE_TEXT, ToneDot } from './healthParts';
import * as H from './healthWords';

/**
 * ***Needs a look*** (board 6.0): every red and amber cron and laptop run, red first, then oldest
 * first — its square, its title and sub-line, its word, and where to go: its family's page when
 * built (*Weather →*), else its runs in the drawer here (*Runs →*); a parked row whose work one of
 * the six retries carries *Run now* beside it, for a viewer who may press it.
 */
export function NeedsALook({
  rows,
  linkTo,
  gateOf,
  titleOf,
  onRunNow,
}: {
  rows: readonly NeedsALookRow[];
  linkTo: LinkTo;
  /** *Run now*'s gate for one of the six (`null`: not drawn — no capability). */
  gateOf: (job: HealthRunnableJob) => RunNowGate;
  titleOf: (job: string) => string;
  onRunNow: (job: HealthRunnableJob) => Promise<boolean>;
}) {
  return (
    <Section
      data-slot="health-needs-a-look"
      title={H.HEALTH_SECTIONS.needsALook}
      count={rows.length}
      end={
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {H.OLDEST_FIRST}
        </span>
      }
    >
      {rows.length === 0 ? (
        <div
          data-slot="health-nothing"
          className="flex flex-col gap-(--space-1_5) py-(--space-2_5)"
        >
          <p className="m-0 text-body leading-body font-medium text-fg1">
            {H.NOTHING_NEEDS_A_LOOK}
          </p>
          <p className="m-0 text-assist leading-list text-fg3">{H.NOTHING_NEEDS_A_LOOK_SUB}</p>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {rows.map((row) => {
            const gate = row.runNow === null ? null : gateOf(row.runNow);
            return (
              <li
                key={row.key}
                data-slot="health-look-row"
                data-key={row.key}
                data-tone={row.verdict.tone}
                className="grid grid-cols-[var(--stroke-tick)_minmax(0,1fr)_auto_auto] items-center gap-x-(--space-3_5) border-0 border-b border-dotted border-line py-(--space-2_5) last:border-b-0"
              >
                <ToneDot tone={row.verdict.tone} className="self-start mt-(--space-2)" />
                <div className="flex min-w-0 flex-col gap-(--space-1)">
                  <span className="truncate text-body leading-body font-medium text-fg">
                    {row.title}
                  </span>
                  <span
                    data-slot="health-look-sub"
                    className="truncate text-assist leading-list text-fg3"
                    title={row.detail}
                  >
                    {row.detail}
                  </span>
                </div>
                <span
                  data-slot="health-look-word"
                  className={cn(
                    'font-(family-name:--family-mono) text-assist leading-none font-medium tracking-micro uppercase',
                    TONE_TEXT[row.verdict.tone],
                  )}
                >
                  {HEALTH_WORD_TITLE[row.verdict.word]}
                </span>
                <span className="flex items-center justify-end gap-(--space-2)">
                  {gate !== null && (
                    <RunNowButton gate={gate} title={titleOf(gate.job)} onPress={onRunNow} />
                  )}
                  <GoLink
                    href={row.link.kind === 'page' ? row.link.to : healthHref(row.link.job)}
                    label={linkLabel(row)}
                    linkTo={linkTo}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Where a row's chip goes, in a word: its family's page, the laptop run's page, or its runs. */
function linkLabel(row: NeedsALookRow): string {
  if (row.link.kind === 'drawer') return H.RUNS;
  if (row.link.family === 'onYourMachine') {
    return row.key === 'enrichment'
      ? H.ENRICHMENT_RUN
      : row.key === 'aerial'
        ? H.SUMMER_AERIAL
        : H.CORPUS;
  }
  return HEALTH_FAMILY_TITLE[row.link.family];
}
