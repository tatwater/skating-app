import { Button } from '@/components/kit/button';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import { healthHref } from '../healthSearch';
import { HEALTH_WORD_TAIL } from '../words/machineryWords';
import { type EveryJobFamily, lastRunWords, splitColumns } from './healthModel';
import { GoLink, type LinkTo, TONE_TEXT, ToneDot } from './healthParts';
import * as H from './healthWords';

/**
 * ***Every job*** (board 6.0; D357): every cron in its family — *On your machine* first, then the
 * eleven families in core's order — in two columns of *Job · Schedule · State · Last run*. A built
 * family's head links its page (*Weather →*); a family whose page is still to come has no link, and
 * its rows open their runs in the drawer here. Kit-shaped (`FamilyTable`): a promotion candidate.
 */
export function EveryJob({
  families,
  linkTo,
  now,
  timeZone,
  narrow = false,
}: {
  families: readonly EveryJobFamily[];
  linkTo: LinkTo;
  now: number;
  timeZone?: string;
  narrow?: boolean;
}) {
  const columns = narrow ? [families.slice()] : splitColumns(families);
  return (
    <Section
      data-slot="health-every-job"
      title={H.HEALTH_SECTIONS.everyJob}
      count={families.reduce((n, f) => n + f.rows.length, 0)}
      end={
        <span className="flex items-center gap-(--space-3_5) font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {(['red', 'amber', 'live', 'ok', 'quiet'] as const).map((tone) => (
            <span key={tone} className="inline-flex items-center gap-(--space-1_5)">
              <ToneDot tone={tone} />
              {H.LEGEND[tone]}
            </span>
          ))}
        </span>
      }
    >
      <div
        className={cn(
          'grid items-start gap-x-(--space-7) gap-y-(--space-5)',
          narrow ? 'grid-cols-1' : 'grid-cols-2',
        )}
      >
        {columns.map((column, i) => (
          <FamilyTable
            // biome-ignore lint/suspicious/noArrayIndexKey: the two columns are positional.
            key={i}
            families={column}
            linkTo={linkTo}
            now={now}
            {...(timeZone !== undefined && { timeZone })}
          />
        ))}
      </div>
    </Section>
  );
}

const HEAD_CELL =
  'border-0 border-b border-solid border-line2 p-0 pb-(--space-1) text-start align-bottom text-kick leading-none font-medium tracking-kick text-fg3 uppercase';
const CELL = 'border-0 border-b border-dotted border-line p-0 py-(--space-1) align-middle';

/** One column of the table: its header, then its families (a body each). */
export function FamilyTable({
  families,
  linkTo,
  now,
  timeZone,
}: {
  families: readonly EveryJobFamily[];
  linkTo: LinkTo;
  now: number;
  timeZone?: string;
}) {
  return (
    <table data-slot="health-job-table" className="w-full min-w-0 border-collapse border-spacing-0">
      <thead>
        <tr>
          <th scope="col" className={cn(HEAD_CELL, 'w-full max-w-0')}>
            {H.JOB}
          </th>
          <th scope="col" className={cn(HEAD_CELL, 'ps-(--space-3) whitespace-nowrap')}>
            {H.SCHEDULE}
          </th>
          <th scope="col" className={cn(HEAD_CELL, 'ps-(--space-3) text-end whitespace-nowrap')}>
            {H.STATE}
          </th>
          <th scope="col" className={cn(HEAD_CELL, 'ps-(--space-4) text-end whitespace-nowrap')}>
            {H.LAST_RUN}
          </th>
        </tr>
      </thead>
      {families.map((family) => (
        <tbody key={family.family} data-slot="health-family" data-family={family.family}>
          <tr>
            <th
              scope="rowgroup"
              colSpan={4}
              className="border-0 border-b border-solid border-line p-0 pt-(--space-4) pb-(--space-1_5) text-start font-normal"
            >
              <span className="flex items-end justify-between gap-(--space-3)">
                <span className="flex items-baseline gap-(--space-2)">
                  <span className="text-kick leading-none font-medium tracking-kick text-fg1 uppercase">
                    {family.title}
                  </span>
                  <span className="font-(family-name:--family-mono) text-kick leading-none font-medium text-fg3">
                    {family.rows.length.toLocaleString('en-US')}
                  </span>
                </span>
                {family.to !== null && (
                  <GoLink
                    href={family.to}
                    label={family.title}
                    linkTo={linkTo}
                    slot="health-family-link"
                  />
                )}
              </span>
            </th>
          </tr>
          {family.rows.map((row) => {
            const href =
              row.link === null
                ? null
                : row.link.kind === 'page'
                  ? row.link.to
                  : healthHref(row.link.job);
            const tone = row.verdict.tone;
            const loud = tone === 'red' || tone === 'amber';
            return (
              <tr key={row.key} data-slot="health-job-row" data-job={row.key} data-tone={tone}>
                <td className={cn(CELL, 'w-full max-w-0')}>
                  <span className="flex min-w-0 items-center gap-(--space-2) overflow-hidden pe-(--space-2)">
                    <ToneDot tone={tone} />
                    {href === null ? (
                      <span className="truncate text-row text-fg1">{row.title}</span>
                    ) : (
                      <Button
                        variant="bare"
                        size="row"
                        nativeButton={false}
                        render={linkTo(href)}
                        data-slot="health-job-link"
                        className={cn(
                          'min-w-0 max-w-full truncate [&>[data-slot=label]]:min-w-0 [&>[data-slot=label]]:max-w-full',
                          loud ? TONE_TEXT[tone] : 'text-fg1',
                        )}
                      >
                        <span className="truncate">{row.title}</span>
                      </Button>
                    )}
                  </span>
                </td>
                <td
                  className={cn(
                    CELL,
                    'ps-(--space-3) text-assist leading-list whitespace-nowrap text-fg3',
                  )}
                  title={row.schedule}
                >
                  {row.schedule}
                </td>
                <td
                  data-slot="health-job-word"
                  className={cn(
                    CELL,
                    'ps-(--space-3) text-end font-(family-name:--family-mono) text-assist leading-none font-medium whitespace-nowrap',
                    TONE_TEXT[tone],
                  )}
                >
                  {HEALTH_WORD_TAIL[row.verdict.word]}
                </td>
                <td
                  data-slot="health-job-when"
                  className={cn(
                    CELL,
                    'ps-(--space-4) text-end font-(family-name:--family-mono) text-assist leading-none font-medium whitespace-nowrap text-fg3 tabular-nums',
                  )}
                >
                  {lastRunWords(row.lastAt, now, timeZone)}
                </td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
