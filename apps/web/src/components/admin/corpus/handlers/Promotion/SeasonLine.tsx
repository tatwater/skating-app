import { useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { LINE_DAYS, LINE_MONTHS, type SeasonLineView } from './promotionModel';
import { PROMOTION_WORDS as W } from './promotionWords';

/**
 * **A pin's last winter, as a line** (board 4.9; a kit candidate, `SeasonLine`): November to March
 * across, the report a square, each confirmation a tick, the run solid while people kept confirming
 * it and dotted after the last until the season's end — or until the pin was archived by its votes,
 * a stop with its date (never *healed*: D3). It measures its own width (`width`), so a card and the
 * inspector draw it at theirs. The drawing is hidden from a reader; its label says it.
 */

/** The line's height, its run's height and its axis: room over the run for the archive's words. */
const H = 48;
const Y = 22;
const BASE = 32;

export function SeasonLine({
  line,
  width,
  months = true,
  className,
}: {
  line: SeasonLineView;
  width: number;
  /** The month names under the axis. */
  months?: boolean;
  className?: string;
}) {
  const x = (place: number) => 4 + place * (width - 8);
  return (
    <span
      role="img"
      aria-label={line.aria}
      data-slot="season-line"
      className={cn('block', className)}
    >
      <svg
        aria-hidden="true"
        width={width}
        height={months ? H : BASE + 6}
        className="block overflow-visible"
      >
        <line x1={x(0)} y1={BASE} x2={x(1)} y2={BASE} className="stroke-line2" />
        {LINE_MONTHS.map((day, i) => (
          <g key={day}>
            <line
              x1={x(day / LINE_DAYS)}
              y1={BASE}
              x2={x(day / LINE_DAYS)}
              y2={BASE + 4}
              className="stroke-fg3"
            />
            {months && (
              <text
                x={x(day / LINE_DAYS) + 4}
                y={BASE + 14}
                className="fill-fg3 font-(family-name:--family-mono) text-[9px] tracking-[0.06em] uppercase"
              >
                {W.months[i]}
              </text>
            )}
          </g>
        ))}
        <line x1={x(1)} y1={BASE} x2={x(1)} y2={BASE + 4} className="stroke-fg3" />
        <line
          x1={x(line.reported)}
          y1={Y}
          x2={x(line.lastConfirmed)}
          y2={Y}
          strokeWidth={2}
          className="stroke-fg"
        />
        {line.end > line.lastConfirmed && (
          <line
            x1={x(line.lastConfirmed)}
            y1={Y}
            x2={x(line.end)}
            y2={Y}
            strokeDasharray="2 3"
            className="stroke-fg3"
          />
        )}
        {line.confirmations.map((c, i) => (
          <line
            // biome-ignore lint/suspicious/noArrayIndexKey: a confirmation's tick is its place in order
            key={i}
            x1={x(c)}
            y1={Y - 8}
            x2={x(c)}
            y2={BASE}
            className="stroke-fg"
          />
        ))}
        <rect x={x(line.reported) - 3.5} y={Y - 3.5} width={7} height={7} className="fill-fg" />
        {line.archived !== null && (
          <>
            <line
              x1={x(line.archived.place)}
              y1={Y - 18}
              x2={x(line.archived.place)}
              y2={BASE}
              strokeDasharray="2 2"
              className="stroke-fg2"
            />
            <text
              x={x(line.archived.place) + (line.archived.place > 0.6 ? -6 : 6)}
              y={Y - 12}
              textAnchor={line.archived.place > 0.6 ? 'end' : 'start'}
              className="fill-fg2 font-(family-name:--family-mono) text-[9px] tracking-[0.06em] uppercase"
            >
              {line.archived.words}
            </text>
          </>
        )}
      </svg>
    </span>
  );
}

/** The line's key: the report, a confirmation, the unconfirmed run (the board's, on its tab row). */
export function SeasonLineKey({ className }: { className?: string }) {
  const item = 'inline-flex items-center gap-(--space-1_5) whitespace-nowrap';
  return (
    <span
      data-slot="season-line-key"
      className={cn(
        'flex flex-wrap items-center gap-x-(--space-3_5) gap-y-(--space-1) font-(family-name:--family-mono) text-[0.625rem] leading-none tracking-[0.04em] text-fg3 uppercase',
        className,
      )}
    >
      <span className={item}>
        <span aria-hidden="true" className="inline-block size-[0.4375rem] bg-fg" />
        {W.legendReported}
      </span>
      <span className={item}>
        <span aria-hidden="true" className="inline-block h-[0.6875rem] w-px bg-fg" />
        {W.legendConfirmed}
      </span>
      <span className={item}>
        <span
          aria-hidden="true"
          className="inline-block w-(--space-3) border-0 border-t border-dashed border-fg3"
        />
        {W.legendUnconfirmed}
      </span>
    </span>
  );
}

/** The line at its box's width, measured (and re-measured as the box changes); nothing before. */
export function FittedSeasonLine({
  line,
  months = true,
  className,
}: {
  line: SeasonLineView;
  months?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span ref={ref} data-slot="season-line-box" className={cn('block w-full min-w-0', className)}>
      {width > 0 ? (
        <SeasonLine line={line} width={width} months={months} />
      ) : (
        // Unmeasured (a test's page has no layout): its words alone, for a reader.
        <span role="img" aria-label={line.aria} data-slot="season-line" className="block" />
      )}
    </span>
  );
}
