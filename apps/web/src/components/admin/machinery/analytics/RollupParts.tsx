import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { fullestPercent, type RollupPartRow } from './analyticsModel';
import * as A from './analyticsWords';

/**
 * **A rollup run's parts** (board 6.8 | Rollup's *The last run's transactions*, now the record's
 * links): one row a part — its square, what it counts, the UTC day it covers or *Right now*, the
 * metrics it wrote, its fullest scan against its cap, and its outcome. A part's trouble is amber,
 * never red: our own failure says its class, a part at its cap how many metrics it wrote short, and
 * an outside service's refusal reads as the service's (*Reading not recorded: refused (HTTP 403)*),
 * never the rollup's. On a phone the scan and the outcome wrap under the part.
 *
 * - `rows` `undefined`: the links aren't in, or their read failed (its toast said so) — a skeleton,
 *   never an empty table.
 * - `rows` `null`: no rollup has been recorded yet.
 */
export type RollupPartsProps = {
  /** The section's title: *The last run's parts*, or the older run's own. */
  title: string;
  rows: readonly RollupPartRow[] | null | undefined;
  /** The run had more parts than the read takes: the table says so. */
  more?: boolean;
  narrow?: boolean;
  className?: string;
};

const SQUARE = { quiet: 'bg-fg2', warn: 'bg-warn' } as const;

export function RollupParts({
  title,
  rows,
  more = false,
  narrow = false,
  className,
}: RollupPartsProps) {
  return (
    <Section
      data-slot="rollup-parts"
      title={title}
      {...(Array.isArray(rows) && { count: rows.length })}
      // A phone's rule keeps its title whole: the count ends it, without the note.
      {...(!narrow && {
        end: (
          <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
            {A.PARTS_END}
          </span>
        ),
      })}
      {...(className !== undefined && { className })}
    >
      {rows === undefined ? (
        <div
          aria-busy="true"
          data-slot="rollup-parts-loading"
          className="flex flex-col gap-(--space-2)"
        >
          <SkeletonText className="text-row" width="70%" />
          <SkeletonText className="text-row" width="55%" />
          <SkeletonText className="text-row" width="62%" />
        </div>
      ) : rows === null ? (
        <p data-slot="rollup-parts-none" className="m-0 text-trim text-row leading-list text-fg2">
          {A.NO_ROLLUP_YET}
        </p>
      ) : rows.length === 0 ? (
        <p data-slot="rollup-parts-none" className="m-0 text-trim text-row leading-list text-fg2">
          {A.NO_PART_YET}
        </p>
      ) : (
        <div className="min-w-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{A.COL_PART}</TableHead>
                {!narrow && <TableHead>{A.COL_COVERS}</TableHead>}
                <TableHead align="end">{A.COL_METRICS}</TableHead>
                {!narrow && <TableHead>{A.COL_FULLEST}</TableHead>}
                {!narrow && <TableHead>{A.COL_OUTCOME}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow
                  key={r.key}
                  data-slot="rollup-part"
                  data-link={r.link}
                  data-state={r.state}
                  data-tone={r.tone}
                >
                  <TableCell lead>
                    <span
                      aria-hidden="true"
                      data-slot="part-square"
                      className={cn(
                        'me-(--space-2_5) inline-block size-(--stroke-tick) align-middle',
                        SQUARE[r.tone],
                      )}
                    />
                    <span data-slot="part-name">{r.part}</span>
                    {narrow && (
                      <span className="block text-assist leading-list text-fg3">
                        <span data-slot="part-covers">{r.covers}</span>
                        {r.fullest !== null && ` · ${fullestWords(r)}`}
                        {' · '}
                        <span data-slot="part-outcome" className={OUTCOME[r.tone]}>
                          {r.outcome}
                        </span>
                      </span>
                    )}
                  </TableCell>
                  {!narrow && (
                    <TableCell className="whitespace-nowrap">
                      <span data-slot="part-covers">{r.covers}</span>
                    </TableCell>
                  )}
                  <TableCell align="end" mono>
                    {r.metrics.toLocaleString('en-US')}
                  </TableCell>
                  {!narrow && (
                    <TableCell>
                      <Fullest row={r} />
                    </TableCell>
                  )}
                  {!narrow && (
                    <TableCell>
                      <span data-slot="part-outcome" className={OUTCOME[r.tone]}>
                        {r.outcome}
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {more && (
            <p
              data-slot="rollup-parts-more"
              className="m-0 pt-(--space-3) text-trim text-assist leading-list text-warn"
            >
              {A.moreParts(rows.length)}
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

const OUTCOME = { quiet: 'text-fg3', warn: 'text-warn' } as const;

const fullestWords = (r: RollupPartRow) =>
  r.fullest === null
    ? A.NO_SCAN
    : `${r.fullest.scan} ${r.fullest.rows.toLocaleString('en-US')} / ${r.fullest.cap.toLocaleString('en-US')}`;

/** A part's fullest scan: its kind and rows of its cap, over a hairline meter of how full it got. */
function Fullest({ row }: { row: RollupPartRow }) {
  const f = row.fullest;
  if (f === null) return <span className="text-fg3">{A.NO_SCAN}</span>;
  const pct = fullestPercent(f.fraction);
  return (
    <span
      data-slot="part-fullest"
      className="flex min-w-[9rem] flex-col gap-(--space-1)"
      title={`${pct} %`}
    >
      <span className="flex items-baseline justify-between gap-(--space-3)">
        <span className="min-w-0 truncate" title={f.scan}>
          {f.scan}
        </span>
        <span className="shrink-0 font-(family-name:--family-mono) text-mono-sm leading-none whitespace-nowrap text-fg3 tabular-nums">
          {f.rows.toLocaleString('en-US')} / {f.cap.toLocaleString('en-US')}
        </span>
      </span>
      <span aria-hidden="true" className="block h-(--stroke-hair) w-full bg-line2">
        <span
          data-slot="part-meter"
          className={cn('block h-full', f.fraction >= 1 ? 'bg-warn' : 'bg-fg2')}
          style={{ width: `${Math.max(1, Math.round(f.fraction * 100))}%` }}
        />
      </span>
    </span>
  );
}
