import type { ReactNode } from 'react';

import { Meter } from '@/components/kit/meter';
import { Note } from '@/components/kit/note';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';
import { ZoneNote } from '../../shell/ZoneNote';

import { count } from '../runs/runFormat';
import { type HeadModel, percentOf } from './enrichmentModel';
import * as W from './enrichmentWords';

/**
 * **Enrichment's head** (board 6.3) — spanning the list and the detail: the page word and its
 * kicker, the link to Corpus, then the five stats from the Bodies library's stored counts:
 *
 * - **Elevation** and **Depth** as a share of listed bodies (*N of M listed*; depth *from N
 *   sources*), **Wind rose** and **Contours** as bodies, each with its meter (the kit's, 4 px).
 * - **Waiting**: the active bodies still awaiting elevation, wind or depth, with a link to the Bodies
 *   library with *Awaiting enrichment* applied.
 *
 * **While the counts fill** (within one of the drift repair's laps, where it runs) the four coverage figures are held
 * back, never drawn from a partial count, and a note says *Counting · N of M bodies so far*. Every
 * figure is a body with a record *on file*, never a word about the water (D3).
 */
export type EnrichmentHeadProps = {
  head: HeadModel;
  /** The router's link to Corpus (the board's *Corpus →*); none in a story that has no router. */
  corpusLink?: ReactNode;
  /** The router's link to the Bodies library with *Awaiting enrichment* applied. */
  waitingLink?: ReactNode;
  /** The console's narrow rule: the stats two to a row. */
  narrow?: boolean;
  /** The page's one zone note (*Times in EST*). */
  zone?: string;
  className?: string;
};

export function EnrichmentHead({
  head,
  corpusLink,
  waitingLink,
  narrow = false,
  zone,
  className,
}: EnrichmentHeadProps) {
  return (
    <header
      data-slot="enrichment-head"
      data-state={head.state}
      className={cn('flex min-w-0 flex-col border-0 border-b border-solid border-line', className)}
    >
      <div className="flex min-w-0 items-end gap-(--space-3_5) px-gutter pt-(--space-4)">
        <h1
          data-slot="page-word"
          className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
        >
          Enrichment
        </h1>
        <span
          data-slot="enrichment-kicker"
          className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          {W.HEAD_KICKER}
        </span>
        {zone !== undefined && (
          <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">{zone}</ZoneNote>
        )}
        {corpusLink !== undefined && <span className="ms-auto shrink-0">{corpusLink}</span>}
      </div>
      <StatGrid
        data-slot="enrichment-stats"
        columns={narrow ? 2 : 5}
        // The board's cells take their content's width, the last the rest.
        style={
          narrow ? undefined : { gridTemplateColumns: 'repeat(4, max-content) minmax(0, 1fr)' }
        }
        className="px-gutter pt-(--space-3_5) pb-(--space-3)"
      >
        {coverageStats(head)}
        <StatTile
          key="waiting"
          data-slot="stat-waiting"
          label={W.WAITING}
          value={
            head.state === 'unread' || head.waiting === null
              ? W.COUNTING_VALUE
              : count(head.waiting)
          }
          {...(head.state === 'unread' || head.waiting === null
            ? { tone: 'dim' as const }
            : { unit: W.ACTIVE_BODIES })}
          sub={
            <span className="flex flex-col gap-(--space-0_5)">
              <span>{W.WAITING_SUB}</span>
              {waitingLink !== undefined &&
                head.state !== 'unread' &&
                head.waiting !== null &&
                head.waiting > 0 && <span data-slot="waiting-link">{waitingLink}</span>}
            </span>
          }
        />
      </StatGrid>
      {head.state === 'counting' && (
        <Note data-slot="enrichment-counting" className="mx-gutter mb-(--space-3)">
          {W.countingNote(head.counted, head.listed, head.driftRunsHere)}
        </Note>
      )}
      {head.state === 'notCounted' && (
        <Note data-slot="enrichment-not-counted" className="mx-gutter mb-(--space-3)">
          {W.notCountedNote(head.driftRunsHere)}
        </Note>
      )}
    </header>
  );
}

/** A coverage figure's meter: the board's 120 px track at 4 px. */
function Share({ label, part, whole }: { label: string; part: number; whole: number }) {
  return (
    <span className="block w-[7.5rem] pt-(--space-1) pb-(--space-1)">
      <Meter
        data-slot="enrichment-meter"
        aria-label={label}
        className="[&_[data-slot=meter-track]]:h-(--space-1)"
        value={whole <= 0 ? 0 : Math.min(100, (part / whole) * 100)}
        tone="default"
      />
    </span>
  );
}

/** The four coverage stats: their figures once the counts are whole, else held back. */
function coverageStats(head: HeadModel): ReactNode[] {
  const specs = [
    { key: 'elevation', label: W.ELEVATION, as: 'share' },
    { key: 'wind', label: W.WIND, as: 'bodies' },
    { key: 'depth', label: W.DEPTH, as: 'share' },
    { key: 'contours', label: W.CONTOURS, as: 'bodies' },
  ] as const;
  return specs.map((s) => {
    if (head.state !== 'whole') {
      return (
        <StatTile
          key={s.key}
          data-slot={`stat-${s.key}`}
          label={s.label}
          value={W.COUNTING_VALUE}
          tone="dim"
          sub={
            head.state === 'counting'
              ? W.COUNTING_SUB
              : head.state === 'notCounted'
                ? W.NOT_COUNTED_SUB
                : ''
          }
        />
      );
    }
    const part = head[s.key];
    return (
      <StatTile
        key={s.key}
        data-slot={`stat-${s.key}`}
        label={s.label}
        value={s.as === 'share' ? percentOf(part, head.listed) : count(part)}
        unit={s.as === 'share' ? W.PERCENT : W.BODIES}
        sub={
          <span className="flex flex-col">
            <Share label={s.label} part={part} whole={head.listed} />
            <span>
              {s.key === 'depth' ? W.depthSub(part, head.sources) : W.ofListed(part, head.listed)}
            </span>
          </span>
        }
      />
    );
  });
}
