import { api } from '@skating/convex/api';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/kit/button';
import { LabelRows } from '@/components/kit/label-rows';
import { Meter } from '@/components/kit/meter';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { CronTickStrip } from '../crons/CronTickStrip';
import { dayClock } from '../crons/cronFormat';
import type { CronStripView } from '../crons/cronViews';
import type { FamilyStatView } from '../family/familyModel';
import { ParkedTable, ReadFailedSection } from '../family/ParkedTable';
import { useMachineryReadClock, usePacedRead } from '../readClock';
import type { DrainProgress, ParkedBodyView } from './listsModel';
import { parkedNoteOf, SIX_HOURS_MS } from './listsModel';
import * as L from './listsWords';

/**
 * **Machinery › Lists's own sections** (B01-8i, board 6.12): the head's five numbers (the spec's
 * band), *The last 6 hours* (the runs drawer's tick strip, mounted for the drain alone), *What queues
 * a body*, the busy drain's progress, *Parked* (the shared table, *Open in Body →* each), *What was
 * out of step* (the Corpus tasks drift's newest finds, *Corpus →*), and the season turn's note.
 * Nothing here can be pressed but a way to another page (the founder's ruling: every Lists cron runs
 * on schedule only).
 */

/** The head's numbers on the kit's ruled row, as Rollovers' head draws its tiles. */
export function ListsHead({ stats }: { stats: readonly FamilyStatView[] }) {
  return (
    <StatRow data-slot="lists-head" className="px-gutter pt-(--space-3_5) pb-(--space-3_5)">
      {stats.map((s) => (
        <StatTile
          key={s.key}
          data-slot={`head-${s.key}`}
          label={s.label}
          value={s.value}
          {...(s.unit !== undefined && { unit: s.unit })}
          {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
          {...(s.sub !== undefined && { sub: s.sub })}
        />
      ))}
    </StatRow>
  );
}

/** *What queues a body*: the three ways a body joins the queue, and the one way it doesn't. */
export function QueuesSection() {
  return (
    <Section data-slot="lists-queues" title={L.QUEUES}>
      <LabelRows
        labelColumn="wide"
        rows={L.QUEUES_ROWS.map((r) => ({ label: r.title, value: r.body }))}
      />
    </Section>
  );
}

/** The busy drain's progress: a bare meter under the stats, its words at its right. */
export function DrainProgressBar({ progress }: { progress: DrainProgress }) {
  return (
    <div data-slot="lists-progress" className="flex items-center gap-(--space-3)">
      {/* Past the queue's cap there's no true total to fill against: the words stand alone. */}
      {progress.percent !== null && (
        <Meter aria-label={progress.words} value={progress.percent} className="min-w-0 flex-1" />
      )}
      <span className="shrink-0 text-kick leading-none font-medium tracking-kick whitespace-nowrap text-fg3 uppercase">
        {progress.words}
      </span>
    </div>
  );
}

const sameStrip = (a: CronStripView, b: CronStripView) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** The strip's pace: Machinery's read clock. */
const STRIP_PACE_MS = 10 * 60_000;

/** *The last 6 hours*, drawn: the runs drawer's strip over the range, as given (stories, the route). */
export function LastSixHoursView({
  strip,
  to,
  sparse,
  now,
  timeZone,
}: {
  /** The ticks, `undefined` while they load (or the read failed: its toast said). */
  strip: CronStripView | undefined;
  to: number;
  sparse: boolean;
  now: number;
  timeZone?: string;
}) {
  // The strip's legend is a 32rem line in its section's end: narrower than the legend and the title
  // together (a phone), the legend steps aside and the marks keep their plates and their names.
  return (
    <div className="@container/strip min-w-0 @max-[40rem]/strip:[&_[data-slot=cron-tick-legend]]:hidden">
      <CronTickStrip
        data-slot="lists-strip"
        ticks={strip?.ticks}
        from={to - SIX_HOURS_MS}
        to={to}
        truncated={strip?.truncated ?? false}
        sparse={sparse}
        label={L.LAST_6_HOURS}
        now={now}
        {...(timeZone !== undefined && { timeZone })}
      />
    </div>
  );
}

/**
 * **The last 6 hours** of one cron's ticks (`machineryCrons.strip`), wired: ending at Machinery's
 * ten-minute read clock and **paced at ten minutes** (`usePacedRead`), so a drain that ticks every
 * minute doesn't re-run it every minute. A sparse cron's strip says its quiet ticks are kept hourly.
 * A failed read is a toast, and nothing stale is drawn.
 */
export function LastSixHours({
  job,
  sparse,
  now,
  timeZone,
}: {
  job: string;
  sparse: boolean;
  now: number;
  timeZone?: string;
}) {
  const { can } = useRole();
  const to = useMachineryReadClock();
  const [ask, setAsk] = useState(true);
  const { reads } = useConsoleReadSet({
    strip:
      can('machinery.read') && ask
        ? read(api.machineryCrons.strip, { job, from: to - SIX_HOURS_MS, to })
        : null,
  });
  const asked = reads.strip as Loadable<CronStripView>;
  useFailureToast(isFailed(asked) ? asked : null, L.STRIP_FAILED, `lists-strip:${job}`);
  const paced = usePacedRead(loaded(asked), STRIP_PACE_MS, sameStrip, to);
  if (paced.ask !== ask) setAsk(paced.ask);
  return (
    <LastSixHoursView
      strip={isFailed(asked) ? undefined : paced.value}
      to={to}
      sparse={sparse}
      now={now}
      {...(timeZone !== undefined && { timeZone })}
    />
  );
}

/**
 * *Parked*: the shared table with each body's *Open in Body →*, the note under it; while the read
 * isn't in, nothing; when it failed, its title and *Try again* (the toast already said).
 */
export function ParkedSection({
  rows,
  count,
  failure,
  openBody,
}: {
  rows: readonly ParkedBodyView[] | undefined;
  count: { count: number; capped: boolean } | undefined;
  failure: { retry: () => void } | null;
  openBody: (id: string) => void;
}) {
  if (failure !== null) return <ReadFailedSection title={L.STAT_PARKED} onRetry={failure.retry} />;
  if (rows === undefined || count === undefined || rows.length === 0) return null;
  // Six columns don't fit a phone: the section scrolls sideways on its own, never the page.
  return (
    <div data-slot="lists-parked-scroll" className="min-w-0 overflow-x-auto overscroll-x-contain">
      <ParkedTable
        itemHead={L.ITEM_HEAD}
        count={count}
        note={parkedNoteOf(rows.length, count)}
        rows={rows.map((r) => ({
          key: r.key,
          item: r.item,
          itemSub: r.itemSub,
          tries: r.tries,
          error: r.error,
          parkedAt: r.parkedAt,
          retry: r.retry,
          action: (
            <Button
              variant="link"
              size="xs"
              data-slot="open-in-body"
              onClick={() => openBody(r.id)}
            >
              {L.OPEN_IN_BODY}
            </Button>
          ),
        }))}
      />
    </div>
  );
}

/** *What was out of step*: the Corpus tasks drift's newest finds by kind, and *Corpus →*. */
export function OutOfStepSection({
  found,
  corpusLink,
  now,
  timeZone,
}: {
  found: { at: number; rows: readonly { key: string; label: string; n: number }[] };
  corpusLink: ReactNode;
  now: number;
  timeZone?: string;
}) {
  return (
    <Section
      data-slot="lists-out-of-step"
      title={L.OUT_OF_STEP}
      end={
        <span className="flex items-center gap-(--space-3_5)">
          <span className="text-kick leading-none font-medium tracking-kick whitespace-nowrap text-fg3 uppercase">
            {dayClock(found.at, now, timeZone)}
          </span>
          {corpusLink}
        </span>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{L.WHAT_IT_FOUND}</TableHead>
            <TableHead align="end">{L.FIXED}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {found.rows.map((r) => (
            <TableRow key={r.key} data-slot="drift-row" data-kind={r.key}>
              <TableCell lead={r.n > 0} className="whitespace-normal">
                {r.label}
              </TableCell>
              <TableCell align="end" mono>
                {r.n.toLocaleString('en-US')}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3">{L.OUT_OF_STEP_NOTE}</p>
    </Section>
  );
}

/** The season turn's note: what it re-counts, and that any other hour it reads nothing. */
export function SeasonNote() {
  return <Note data-slot="lists-season-note">{L.SEASON_NOTE}</Note>;
}
