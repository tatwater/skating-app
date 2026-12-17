import { FactList } from '@/components/kit/fact-list';
import { RunError } from '@/components/kit/log';
import { Section } from '@/components/kit/section-slug';
import { StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import type { FamilyStatView } from '../family/familyModel';
import * as F from '../family/familyWords';
import { type ParkedRowView, ParkedTable, ReadFailedSection } from '../family/ParkedTable';
import type { DriftReasonRow, ParkedLockupView } from './geometryModel';
import * as G from './geometryWords';

/** A lockup's sentence as `RunError`'s prop: the model's words, never an error object's. */
const messageOf = ({ message }: { message: string }) => ({ message });

/**
 * **Machinery › Geometry's own sections** (B01-8i, board 6.14): the head's counts (the band), what a
 * body's facts hold, *Why they were behind*, what the weekly walk is for, and the parked bodies with
 * the lockup of the one parked last. Each draws words its model gave; none reads anything.
 */

/** The head's counts, in the scaffold's stat row (the band under the page's head). */
export function GeometryHeadStats({ stats }: { stats: readonly FamilyStatView[] }) {
  return (
    <div data-slot="geometry-head-stats" className="overflow-hidden px-gutter py-(--space-3)">
      <div className="-ms-(--space-3) flex flex-wrap gap-y-(--space-3_5)">
        {stats.map((s) => (
          <div
            key={s.key}
            data-slot="stat-cell"
            className="min-w-0 max-w-full border-0 border-s-(length:--stroke-hair) border-dotted border-line px-(--space-3) py-(--space-0_5) [&_[data-slot=value]]:whitespace-normal"
          >
            <StatTile
              data-slot={`head-${s.key}`}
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
  );
}

/** *What a body's facts hold*: the three short facts the computation keeps. */
export function FactsHold() {
  return (
    <Section data-slot="geometry-facts-hold" title={G.FACTS_HOLD}>
      <FactList rows={G.FACTS_ROWS} className="grid-cols-[8rem_minmax(0,1fr)]" />
    </Section>
  );
}

/** *Why they were behind*: each reason's count in the last tick and the last 7 UTC days. */
export function WhyBehind({ rows }: { rows: readonly DriftReasonRow[] }) {
  return (
    <Section data-slot="geometry-why-behind" title={G.WHY_BEHIND}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{G.REASON}</TableHead>
            <TableHead align="end">{G.LAST_RUN}</TableHead>
            <TableHead align="end">{G.LAST_7_DAYS}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} data-slot="why-behind-row" data-reason={r.key}>
              <TableCell lead>{r.reason}</TableCell>
              <TableCell align="end" mono>
                {r.last}
              </TableCell>
              <TableCell align="end" mono>
                {r.week}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3">{G.BEHIND_ASSIST}</p>
    </Section>
  );
}

/** *What it's for*: the weekly walk's net, in a sentence. */
export function WhatItsFor({ pageSize }: { pageSize: number }) {
  return (
    <Section data-slot="geometry-what-its-for" title={G.WHAT_ITS_FOR}>
      <p className="m-0 text-row leading-list text-fg1">{G.WALK_NOTE(pageSize)}</p>
    </Section>
  );
}

/**
 * *Parked*: the lockup of the body parked last, then the parked table (*Open in Body →* each), its
 * count the overview's (*20+* past its cap); a line under it when more are parked than listed. A
 * failed read draws *Try again* in its place (its toast the route's); nothing while it loads.
 */
export function ParkedSection({
  state,
  count,
  lockup,
  rows,
  more,
  onRetry,
}: {
  state: 'loading' | 'failed' | 'view';
  count: { count: number; capped: boolean };
  lockup: ParkedLockupView | null;
  rows: readonly ParkedRowView[];
  more: boolean;
  onRetry: () => void;
}) {
  if (state === 'failed') return <ReadFailedSection title={F.PARKED} onRetry={onRetry} />;
  if (state === 'loading') return null;
  return (
    <div data-slot="geometry-parked" className="flex flex-col gap-(--space-6)">
      {lockup !== null && (
        <RunError
          data-slot="geometry-parked-lockup"
          title={lockup.title}
          aside={lockup.aside}
          {...messageOf(lockup)}
          trace={lockup.trace}
          note={lockup.note}
        />
      )}
      <ParkedTable
        rows={rows}
        count={count}
        itemHead={G.BODY}
        {...(more && { note: G.parkedMore(rows.length) })}
      />
    </div>
  );
}
