import {
  conditionsFromWindowHour,
  conditionsWords,
  hourAt,
  ownConditions,
  type SunTimes,
  seenMoment,
  selectedValues,
  sheetSeenOffIce,
  TEMPERATURE_UNIT,
  WIND_UNIT,
  type WindowHour,
  weatherCells,
  weatherRunSummary,
} from '@skating/core';
import { useRef, useState } from 'react';
import { ConditionIcon } from '@/components/weatherGlyphs';
import { useSheet } from '@/lib/sheetStore';
import { useUnits } from '@/lib/units';
import { cn } from '@/lib/utils';
import { Eyebrow } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { useRulerWidth } from './Timeline';
import { WeatherCorrection } from './WeatherCorrection';

/** What a card's widest words take up, "10 PM" or "NW 14": an hour narrower than it has no card under it. */
const CARD_MIN_PX = 36;
/** One of a row that has left the hours behind (`w-14`). */
const ROW_CARD_PX = 56;

/**
 * The weather band under the timeline (A10-6, founder call 2026-09-23): one card per archived hour
 * the skate touched, in the drawer's own hourly lockup — symbol, temperature, amount, wind — placed
 * under the ruler at the hour it belongs to, and a line for what the weather did over the skate. Where
 * the ruler's hours are narrower than a card can be read in (a long day, or one that starts at midnight),
 * the cards are a row instead, since each under its hour they'd be over one another: together as near
 * those hours as they fit, or a row to scroll where there are more of them than that.
 * *Correct it* opens the same correction the phone has; a correction stores as the author's own
 * reading (`source: 'user'`).
 *
 * Nothing here is a safety claim (D3 / D150): what the weather did, never what the ice is.
 */
export function WeatherBand({
  hours,
  windowHours,
  endMs,
  timeZone,
  sun,
  fractionOf,
  report,
  dispatch,
  dim = false,
}: {
  hours: WindowHour[] | null;
  windowHours: readonly WindowHour[];
  endMs: number | undefined;
  timeZone: string;
  sun: SunTimes | null;
  /** The timeline's x for an instant, 0…1 — the cards sit under their hours. */
  fractionOf: (ms: number) => number;
  dim?: boolean;
} & Pick<SectionProps, 'report' | 'dispatch'>) {
  const units = useUnits();
  const cells = weatherCells(windowHours, timeZone, sun, units);
  const summary = weatherRunSummary(cells, units);
  const at = hours && endMs !== undefined ? hourAt(hours, endMs) : null;
  const noArchive = useNoArchive();
  const out = (
    <WeatherOut
      summary={summary}
      at={at}
      report={report}
      dispatch={dispatch}
      className="border-border border-t"
      inset="px-4"
    />
  );

  // Theirs is on the report whatever the archive has, so it's never out of sight.
  if (summary === null && ownConditions(report.sheet) !== undefined) {
    return <div className={cn(dim && 'sheet-dim')}>{out}</div>;
  }
  if (endMs === undefined) {
    return (
      <div className={cn('flex h-10 items-center px-4', dim && 'sheet-dim')}>
        <Eyebrow>Weather</Eyebrow>
        <span className="ml-3 text-foreground-muted text-xs">
          {sheetSeenOffIce(report.sheet)
            ? `Set when ${seenMoment(selectedValues(report.sheet, 'observedFrom')[0])} and the weather then fills in here.`
            : 'Set when you got off and the hours you were out fill in here.'}
        </span>
      </div>
    );
  }
  if (hours === null || summary === null) {
    return (
      <div className={cn('flex h-10 items-center px-4', dim && 'sheet-dim')}>
        <Eyebrow>Weather</Eyebrow>
        <span className="ml-3 text-foreground-muted text-xs">
          {hours === null ? READING_ARCHIVE : noArchive}
        </span>
      </div>
    );
  }
  return (
    <div className={cn('flex flex-col', dim && 'sheet-dim')}>
      <WeatherCards cells={cells} fractionOf={fractionOf} />
      {out}
    </div>
  );
}

const HOUR = 3600_000;

/**
 * The cards themselves, once there are hours to draw: on the page only then, so it's here that how wide
 * they have it is measured.
 */
function WeatherCards({
  cells,
  fractionOf,
}: {
  cells: ReturnType<typeof weatherCells>;
  fractionOf: (ms: number) => number;
}) {
  const units = useUnits();
  const cards = useRef<HTMLUListElement>(null);
  const width = useRulerWidth(cards);
  const first = cells[0];
  const last = cells.at(-1);
  const underTheRuler =
    first === undefined ||
    (fractionOf(first.startMs + HOUR) - fractionOf(first.startMs)) * width >= CARD_MIN_PX;
  const room = width - cells.length * ROW_CARD_PX;
  /** Where the row starts, with its middle under the middle of its hours; `null` where it has to scroll. */
  const start =
    underTheRuler || last === undefined || room < 0
      ? null
      : Math.min(
          room,
          Math.max(
            0,
            ((fractionOf(first.startMs) + fractionOf(last.startMs + HOUR)) / 2) * width -
              (cells.length * ROW_CARD_PX) / 2,
          ),
        );
  // A tablet's ruler is too short to stand the cards under their hours: there they're a row.
  return (
    <ul
      ref={cards}
      data-slot="weather-cards"
      style={start !== null ? { paddingLeft: start } : undefined}
      className={cn(
        'relative mx-9 h-[92px] list-none p-0',
        underTheRuler ? 'max-lg:mx-4 max-lg:flex max-lg:overflow-x-auto' : 'flex overflow-x-auto',
      )}
    >
      {cells.map((cell) => {
        const left = fractionOf(cell.startMs) * 100;
        const right = fractionOf(cell.startMs + HOUR) * 100;
        return (
          <li
            key={cell.startMs}
            className={cn(
              'flex h-[84px] flex-col items-center justify-center gap-0.5 whitespace-nowrap border-border border-y border-l last:border-r',
              underTheRuler
                ? 'absolute top-1 max-lg:static max-lg:mt-1 max-lg:min-w-14 max-lg:flex-1 max-lg:px-1'
                : cn('mt-1 px-1', start === null ? 'min-w-14 flex-1' : 'w-14 shrink-0'),
            )}
            style={underTheRuler ? { left: `${left}%`, width: `${right - left}%` } : undefined}
            aria-label={`${cell.label}, ${cell.conditionLabel}, ${cell.temperature}${TEMPERATURE_UNIT[units]}${
              cell.wind !== undefined
                ? `, wind ${cell.windFrom ?? ''} ${cell.wind} ${WIND_UNIT[units]}`
                : ''
            }${cell.amount ? `, ${cell.amount}` : ''}`}
          >
            <span className="font-mono text-[10px] text-foreground-muted">{cell.label}</span>
            <ConditionIcon glyph={cell.glyph} label={cell.conditionLabel} size="text-sm" />
            <span className="text-foreground text-sm tabular-nums">{cell.temperature}°</span>
            <span className="h-3 font-mono text-[10px] text-foreground-muted leading-3 tabular-nums">
              {cell.amount ?? ''}
            </span>
            <span className="font-mono text-[10px] text-foreground-muted tabular-nums">
              {cell.wind !== undefined ? `${cell.windFrom ?? ''} ${cell.wind}` : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * What the weather did over the skate, in one line, and *Correct it* with the form under it: the
 * band's foot beside the sheet, and all of the band there is on a phone. It wraps where the pane is
 * narrower than the line, so the way to correct it is never off the edge.
 *
 * Once the author has given their own, the line is that, and says so: it stays on the report when the
 * day changes, where the looked-up weather follows the day, and one press goes back to that.
 */
function WeatherOut({
  summary,
  at,
  report,
  dispatch,
  className,
  inset,
}: {
  /** The archive's, or `null` when it has nothing for these hours. */
  summary: ReturnType<typeof weatherRunSummary>;
  /** The hour they came off, which a correction starts from. */
  at: WindowHour | null;
  className?: string;
  /** The side room of the line and of the form, where the pane gives none. */
  inset?: string;
} & Pick<SectionProps, 'report' | 'dispatch'>) {
  const units = useUnits();
  const [correcting, setCorrecting] = useState(false);
  const own = ownConditions(report.sheet);
  const line = 'text-foreground text-[11px] in-data-phone:text-mono-sm';
  const action =
    'text-foreground-muted hover:text-foreground hover:underline in-data-phone:min-h-9 in-data-phone:underline';
  return (
    <div data-slot="weather-out" className={className}>
      <div
        className={cn(
          'flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 py-1 font-mono text-[10.5px] in-data-phone:text-mono-sm',
          inset,
        )}
      >
        <span className="text-foreground-muted uppercase tracking-[0.1em]">
          {own !== undefined
            ? 'What you gave'
            : sheetSeenOffIce(report.sheet)
              ? 'The weather then'
              : 'While you were out'}
        </span>
        {own !== undefined ? (
          conditionsWords({ ...own, source: 'user' }, units).map((words) => (
            <span key={words} className={line}>
              {words}
            </span>
          ))
        ) : summary !== null ? (
          <>
            <span className={line}>{summary.temperature}</span>
            {summary.wind ? <span className={line}>{summary.wind}</span> : null}
            <span className={line}>{summary.sky}</span>
          </>
        ) : null}
        <span className="flex-1 in-data-phone:hidden" />
        {own !== undefined ? (
          <button
            type="button"
            data-attr="weather-look-up"
            className={action}
            onClick={() => {
              setCorrecting(false);
              dispatch({ type: 'setScalar', key: 'conditions', value: undefined });
            }}
          >
            Use the looked-up weather
          </button>
        ) : null}
        <button
          type="button"
          data-attr="weather-correct"
          className={action}
          onClick={() => setCorrecting((c) => !c)}
        >
          {correcting ? 'Close' : own === undefined ? 'Not what you saw? Correct it' : 'Change it'}
        </button>
      </div>
      {correcting ? (
        <div className={cn('border-border border-t py-3', inset)}>
          <WeatherCorrection
            key={units}
            initial={
              // Never a looked-up block an edit opened with: the report may be another day's by now.
              own ?? (at ? { ...conditionsFromWindowHour(at), source: 'user' } : { source: 'user' })
            }
            onChange={(next) => dispatch({ type: 'setScalar', key: 'conditions', value: next })}
            onDone={() => setCorrecting(false)}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The band on a phone: the line alone. Its hour cards sit under the day's ruler by their hours, and
 * there is no ruler there; the line says the same skate's weather, and corrects it the same way.
 */
export function PhoneWeather({
  hours,
  windowHours,
  endMs,
  timeZone,
  sun,
  report,
  dispatch,
}: {
  hours: WindowHour[] | null;
  windowHours: readonly WindowHour[];
  endMs: number | undefined;
  timeZone: string;
  sun: SunTimes | null;
} & Pick<SectionProps, 'report' | 'dispatch'>) {
  const units = useUnits();
  const summary = weatherRunSummary(weatherCells(windowHours, timeZone, sun, units), units);
  const noArchive = useNoArchive();
  // Until a time is set the line beside the lake already says so, and there is no hour to read.
  const own = ownConditions(report.sheet) !== undefined;
  if (endMs === undefined && !own) return null;
  if ((hours === null || summary === null) && !own) {
    return (
      <p data-slot="weather-out" className="m-0 text-assist text-fg3">
        {hours === null ? READING_ARCHIVE : noArchive}
      </p>
    );
  }
  return (
    <WeatherOut
      summary={summary}
      at={hours !== null && endMs !== undefined ? hourAt(hours, endMs) : null}
      report={report}
      dispatch={dispatch}
    />
  );
}

const READING_ARCHIVE = 'Reading the archive…';
const NO_ARCHIVE = 'No weather for these hours yet.';
/** A new report's is asked for again as it posts, and is often in by then. */
const useNoArchive = () =>
  useSheet()?.mode.kind === 'edit' ? NO_ARCHIVE : `${NO_ARCHIVE} We’ll look again when you post.`;
