import {
  dayStartOf,
  endNotYet,
  endRoundedUp,
  endTimeRow,
  floorToMinute,
  formatSkateTime,
  freshnessRefusal,
  instantForClockAtOrBefore,
  latestDaylightDay,
  precisionForChoice,
  resolveSkateWindow,
  SKATE_WINDOW_WORDS,
  type SkateWindowTrouble,
  sectionSummary,
  selectedChips,
  selectedValues,
  sheetSkateStart,
  skateWindowTrouble,
  startForEnd,
  startTimeChips,
  WHEN_CHIP_COUNT,
  zonedInstantOnDayOf,
} from '@skating/core';
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { InfoTip } from '@/components/kit/info-tip';
import { Input } from '@/components/kit/input';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { cn } from '@/lib/utils';
import { ClockInput } from './ClockInput';
import { DayCalendar } from './DayCalendar';
import { withoutGuess } from './endGuess';
import { earliestEndOn, endChips, endOnDay } from './reportCalendar';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetPanel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { useSheetPhone } from './sheetLayout';
import { useSheetContainer } from './sheetSlots';
import { startMovedWords } from './startMoved';
import { useArrivedAt } from './useArrivedAt';
import { whenWords } from './whenWords';

/**
 * *When* (A10 / D192, re-composed A10-6, reworked 2026-11-07): three rows — **End** (required),
 * **Started** and **How long** (optional; only the resolved start is stored) — every one of which
 * the timeline in the center column also sets by a drag (founder call 2026-09-23).
 *
 * Each time row is one line of quick chips (`endChips` / `startTimeChips`, in a `ChipLine` that never
 * wraps) plus *Another time*, a **time-only** input: the Day row owns the end's date, and a
 * start's date is inferred from its clock against the end (last night when the reading is later
 * than the end's). An end set off the chips — a ruler drag, a typed time, another day — is said under
 * them, so the day's own times are always there to press. *Reset* takes off the one answer it's beside,
 * and says so: never the day with the end, nor the end with the start.
 *
 * A look from shore, or one somebody told them of, is asked its one time instead (`whenWords`): *Started*
 * and *How long* are gone from the page, and what was in them comes back with *On the ice*.
 *
 * The pinned "9:25 AM · now" chip (which keeps time while the sheet is open, `chipsAt`), and the
 * daylight preselect, exist only under a coarse pointer:
 * nobody brings their laptop to the lake, so on a desk "now" is not when anyone got off (founder,
 * 2026-11-07). After dark the ladder starts at sunset and nothing is preselected either way. A
 * track door has already stamped the GPS end exactly, and the row then shows it as the one chip.
 * The ladder and its rules are core's `endTimeRow`, as on the phone.
 */
/** "9:25 AM" on the lake's clock — the whole panel speaks lake time. One formatter per zone. */
const clockFormats = new Map<string, Intl.DateTimeFormat>();
function clock(ms: number, timeZone: string): string {
  let format = clockFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
    clockFormats.set(timeZone, format);
  }
  return format.format(ms);
}

/** "Tuesday, Dec 29". */
function dayName(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(ms);
}

const NOON_MS = 12 * 3600_000;

export function EndTimePanel({
  report,
  body,
  dispatch,
  setReport,
  gaps,
  editing,
  timeZone,
  photoEnd,
}: SectionProps) {
  const sheet = report.sheet;
  const [chosen] = selectedValues(sheet, 'endTime');
  // From shore, or told: one time, when the ice was seen, and nothing about a skate nobody had.
  const words = whenWords(selectedValues(sheet, 'observedFrom')[0]);
  const mobile = useCoarsePointer();
  // No ruler there, so nothing says there's one.
  const phone = useSheetPhone();
  const [arrivedAt, reread] = useArrivedAt();
  // Kept current, so a day or a time the week has passed stops being on offer while the sheet is open,
  // and *now* is. The ladder itself is cut from when they came to it, and doesn't move under the cursor.
  const now = Math.max(useMinuteNow(), arrivedAt);
  const sunAt = (ms: number) => body?.sunAt(ms) ?? null;
  const gps = chosen?.precision === 'gps';
  const [picking, setPicking] = useState(false);

  // The sheet's guess, for one that has nothing chosen yet, on a phone: when its last photo was taken,
  // else the minute the sheet opened, in daylight, plausibly when the author got off. That minute, and
  // never a later *now*: a report whose end moved up by itself would read fresher than what they saw. It
  // follows what it's guessed from (a photo added, a lake whose sun has set) until they answer. The
  // sheet's doing, not the author's: `defaulted` (so an extraction may step it down, D191) and quiet
  // (so an untouched sheet is not dirty the moment it opens).
  const opened = endTimeRow({
    openedAtMs: sheet.openedAtMs,
    nowMs: now,
    timeZone,
    sun: sunAt(sheet.openedAtMs),
  });
  const preMs = opened.preselected !== undefined ? opened.chips[opened.preselected]?.ms : undefined;
  const guess = photoEnd === undefined ? preMs : (photoEnd ?? undefined);
  // Nothing before there's a lake: photos may name it, and their day with it.
  const known = sheet.waterBodyId !== undefined || report.coord !== undefined;
  // A guess of another day than the one they've said it was is no guess at all. The day it was started with,
  // from the lake before, is no answer about this one: when its photos were taken says more.
  const startsOn = photoEnd === undefined ? undefined : report.startedWith?.endDayMs;
  const wanted =
    known &&
    guess !== undefined &&
    (sheet.endDayMs === undefined ||
      sheet.endDayMs === startsOn ||
      dayStartOf(guess, timeZone) === dayStartOf(sheet.endDayMs, timeZone))
      ? guess
      : undefined;
  // Not once someone went through (D503): the time they say that happened stands for this one.
  const [chip] = selectedChips(sheet, 'endTime');
  const untouched =
    (chip === undefined || chip.defaulted === true) &&
    !sheet.fields.endTime.touched &&
    sheet.scalars.accident === undefined;
  const chosenMs = chosen?.ms;
  const startMs = sheet.scalars.skateStartTime;
  /** A start the sheet moved, from where they had it, said under *Started* for as long as it's there. */
  const [moved, setMoved] = useState<{ on: string; from: number; to: number } | null>(null);
  /**
   * Every new end brings its start along when it lands on another day (`startWithEnd`), and says so,
   * except by the Day row, where the day is what they've just picked for both.
   */
  const bringStart = useCallback(
    (toEndMs: number, { quiet = false, byDay = false } = {}) => {
      const change = startForEnd(sheet, toEndMs, timeZone);
      if (change === null || startMs === undefined) return;
      dispatch(change, { quiet });
      setMoved((was) => {
        // A length is what they gave, and it's as it was.
        if (byDay || change.type !== 'setScalar') return null;
        // Moved twice, as an end is typed a digit at a time, it's still from where they put it.
        const from = was?.on === report.id && was.to === startMs ? was.from : startMs;
        return { on: report.id, from, to: change.value as number };
      });
    },
    [sheet, startMs, timeZone, dispatch, report.id],
  );
  const movedWords =
    moved !== null && moved.on === report.id && moved.to === startMs
      ? startMovedWords(moved.from, moved.to, now, timeZone)
      : null;
  useEffect(() => {
    if (!mobile || !untouched || wanted === chosenMs) return;
    if (wanted === undefined) {
      setReport(withoutGuess, { quiet: true });
      return;
    }
    dispatch(
      {
        type: 'select',
        field: 'endTime',
        key: 'pinned',
        value: { ms: wanted, precision: 'minute' },
        defaulted: true,
      },
      { quiet: true },
    );
    bringStart(wanted, { quiet: true });
  }, [mobile, untouched, wanted, chosenMs, dispatch, setReport, bringStart]);

  // The day the end time is on (5.6/5.7): with none picked, the last there was daylight on, as the ruler
  // has it (D785). In the small hours that's yesterday, which is shown and not chosen.
  const openDay = latestDaylightDay(now, timeZone, sunAt);
  const today = dayStartOf(now, timeZone);
  const day = dayStartOf(chosen?.ms ?? sheet.endDayMs ?? openDay, timeZone);
  const {
    row,
    chips: offered,
    overTheDay,
  } = endChips({
    arrivedAt,
    now,
    dayStartMs: day,
    timeZone,
    sunAt,
    coarsePointer: mobile,
    // The sheet's own guess is no answer: *now* stays on offer beside it.
    chosenMs: chip?.defaulted === true ? undefined : chosen?.ms,
    editing,
  });
  const choose = (ms: number, precision = precisionForChoice(row, ms), byDay = false) => {
    dispatch({ type: 'select', field: 'endTime', key: 'chosen', value: { ms, precision } });
    bringStart(ms, { byDay });
  };
  // The sheet's own guess has a chip while it stands, though *now* has moved on from it. It takes the
  // earliest one's place, or in the evening the one between: the morning's is the only one that says it.
  const makesRoom = offered.length - (overTheDay ? 2 : 1);
  const ladder =
    chosen !== undefined &&
    chip?.defaulted === true &&
    photoEnd === undefined &&
    !offered.some((c) => c.ms === chosen.ms)
      ? [
          ...offered.filter((_, i) => offered.length < WHEN_CHIP_COUNT || i !== makesRoom),
          { ms: chosen.ms, precision: 'minute' as const, pinned: false },
        ].sort((a, b) => b.ms - a.ms)
      : offered;
  const offLadder = chosen !== undefined && !ladder.some((c) => c.ms === chosen.ms);
  const pickDay = (dayStartMs: number) => {
    // The day it shows in the small hours, picked by hand, is theirs: it's today's it would be by morning.
    const shown = chosen === undefined && sheet.endDayMs === undefined;
    if (dayStartMs === day && !(shown && day !== today)) return;
    if (chosen !== undefined && chip?.defaulted !== true)
      return choose(endOnDay(chosen.ms, dayStartMs, timeZone), 'half_hour', true);
    // They've said which day and not when: the question stays open, on that day's times. Back on the
    // day the sheet has anyway, there's no day to remember, and a phone may guess again.
    const guessDay = guess === undefined ? openDay : dayStartOf(guess, timeZone);
    const own = dayStartMs === today && openDay === today && guessDay === today;
    setReport(withoutGuess);
    dispatch({ type: 'pickEndDay', ...(own ? {} : { ms: dayStartMs + NOON_MS }) });
  };
  // An edit was posted in its time, and is never held to the week again.
  const tooOld =
    !editing && !gps && chosen !== undefined && freshnessRefusal(chosen.ms, now) === 'too_old';
  // Not by `now`, which is up to a minute behind: the minute it is can be typed.
  const clockNow = Math.max(now, Date.now());
  const notYet = endNotYet(chosen, clockNow);
  // Rounded up, 4:00 at 3:52: it posts as they gave it, and they're told.
  const ahead = endRoundedUp(chosen, clockNow);
  const refused = tooOld || notYet;
  // The end was moved past the start, say, with the section folded since.
  const trouble = skateWindowTrouble(sheetSkateStart(sheet), chosenMs);
  const limitId = useId();
  const earliest = editing ? null : earliestEndOn(day, now, timeZone);
  /** What *Reset* did, for as long as it's so. */
  const [reset, setReset] = useState<{
    on: string;
    words: string;
    ms: number | undefined;
    day: number;
  } | null>(null);
  const resetWords =
    reset !== null && reset.on === report.id && reset.ms === chosenMs && reset.day === day
      ? reset.words
      : null;
  // The end alone, and never the day it's on, which has its own row. On a phone the minute they opened
  // this at is the end again, where that's the day; not a photo's, which isn't on a chip: selecting it
  // again would leave the row as it was.
  const resetEnd = () => {
    setPicking(false);
    for (const chip of selectedChips(sheet, 'endTime')) {
      dispatch({ type: 'deselect', field: 'endTime', key: chip.key });
    }
    const back =
      mobile &&
      photoEnd === undefined &&
      preMs !== undefined &&
      dayStartOf(preMs, timeZone) === day;
    const dayStays = day !== openDay || openDay !== today;
    if (!back && dayStays) dispatch({ type: 'pickEndDay', ms: day + NOON_MS });
    setReset({
      on: report.id,
      ms: back ? preMs : undefined,
      day,
      words: back
        ? `${words.reset} is ${clock(preMs, timeZone)} again.`
        : dayStays
          ? `${words.reset} is off. The day is still ${dayName(day + NOON_MS, timeZone)}.`
          : `${words.reset} is off.`,
    });
    if (back) {
      dispatch({
        type: 'select',
        field: 'endTime',
        key: 'pinned',
        value: { ms: preMs, precision: 'minute' },
        defaulted: true,
      });
      bringStart(preMs);
    }
  };

  return (
    <SheetPanel
      id="section-when"
      label="When"
      summary={sectionSummary(sheet, 'endTime', timeZone)}
      collapsed={sheet.collapsed.endTime}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'endTime', collapsed: !sheet.collapsed.endTime })
      }
      gap={gaps.has('endTime')}
      unfinished={
        !sheet.collapsed.endTime
          ? undefined
          : refused
            ? tooOld
              ? 'Too long ago'
              : 'Not yet'
            : trouble !== null
              ? 'Check the times'
              : undefined
      }
    >
      <div className="grid grid-cols-[4.75rem_minmax(0,1fr)] items-start gap-x-(--space-2) gap-y-(--space-2_5) max-lg:grid-cols-[minmax(0,1fr)] in-data-phone:grid-cols-[minmax(0,1fr)]">
        {words.question !== null ? (
          <p data-slot="when-question" className="col-span-full m-0 text-row text-fg1">
            {words.question}
          </p>
        ) : null}
        {gps ? null : (
          <>
            <RowLabel>Day</RowLabel>
            <DayCalendar
              dayStartMs={day}
              nowMs={now}
              timeZone={timeZone}
              onPick={(d) => pickDay(d.startMs)}
            />
          </>
        )}
        <RowLabel tip={phone ? words.tip.phone : words.tip.ruler}>{words.label}</RowLabel>
        {gps ? (
          <ValueLine>
            {formatSkateTime(chosen.ms, timeZone)}
            <span className="text-assist text-fg2"> · from your track</span>
          </ValueLine>
        ) : (
          <div className="flex flex-col gap-(--space-2)">
            {/* The day's own times are always up, whatever the end is: moved to another day, it's seldom one
                of them. */}
            <ChipLine
              chips={ladder.map((chip) => ({
                key: chip.ms,
                label: chip.pinned ? `${clock(chip.ms, timeZone)} · now` : clock(chip.ms, timeZone),
                chosen: chosen?.ms === chip.ms,
                // The minute it's pressed, whatever the one on it was as they reached for it.
                onClick: () =>
                  choose(chip.pinned ? floorToMinute(reread()) : chip.ms, chip.precision),
              }))}
              other={{
                label: 'Another time',
                chosen: offLadder,
                onClick: () => setPicking((p) => !p),
              }}
              // In the evening the last is the morning's, and the only one that says it.
              keepsLast={overTheDay}
            />
            {offLadder && !picking ? (
              <SetTime label={clock(chosen.ms, timeZone)} onReset={resetEnd} />
            ) : null}
            {picking ? (
              <ClockInput
                aria-label={words.minute}
                ms={chosen?.ms}
                timeZone={timeZone}
                {...(refused ? { 'aria-invalid': true, 'aria-describedby': limitId } : {})}
                // One the week has passed, or that hasn't come yet, is kept as typed and said to be so
                // below: moved to a time that posts, it would be a time nobody gave.
                onMinute={(minute) => choose(zonedInstantOnDayOf(day, minute, timeZone))}
              />
            ) : null}
            {/* Under the times, not over them: it goes with the first press, and they mustn't move. */}
            {/* Nor over *Reset*'s own line, which says the time is theirs to give again and the day isn't. */}
            {row.reason === 'after_dark' &&
            chosen === undefined &&
            sheet.endDayMs === undefined &&
            resetWords === null ? (
              <p className="m-0 text-assist text-warn">{words.afterDark}</p>
            ) : null}
            <div id={limitId} role="status" className="empty:hidden">
              {resetWords !== null ? <SheetHint>{resetWords}</SheetHint> : null}
              {ahead && chosen !== undefined ? (
                <SheetHint>{words.ahead(clock(chosen.ms, timeZone))}</SheetHint>
              ) : refused || earliest !== null ? (
                <p
                  data-slot="end-limit"
                  className={cn('m-0 text-assist leading-body', refused ? 'text-warn' : 'text-fg3')}
                >
                  {notYet
                    ? words.notYet
                    : `${tooOld ? 'That’s too long ago. ' : ''}${
                        earliest !== null ? words.earliest(clock(earliest, timeZone)) : words.tooOld
                      }`}
                </p>
              ) : null}
            </div>
          </div>
        )}
        {words.question === null ? (
          <StartWindow report={report} dispatch={dispatch} timeZone={timeZone} moved={movedWords} />
        ) : null}
      </div>
    </SheetPanel>
  );
}

function RowLabel({ children, tip }: { children: string; tip?: string }) {
  const container = useSheetContainer();
  const label = (
    <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
      {children}
    </span>
  );
  // h-6.5 is the chip row's and the day chip's height: the key centers on its row's first line. On a
  // phone or a tablet it's over the row, which needs the whole width for its times.
  return (
    <span className="flex h-6.5 items-center whitespace-nowrap max-lg:-mb-(--space-1_5) max-lg:h-auto max-lg:pt-(--space-1) in-data-phone:-mb-(--space-1_5) in-data-phone:h-auto in-data-phone:pt-(--space-1)">
      {tip === undefined ? (
        label
      ) : (
        <InfoTip variant="text" content={tip} {...(container !== null ? { container } : {})}>
          {label}
        </InfoTip>
      )}
    </span>
  );
}

interface TimeChip {
  key: number;
  label: string;
  chosen: boolean;
  onClick: () => void;
}

/**
 * A row of times and *Another time*, on one line whatever the width (founder, 2026-11-07). Where three
 * times don't fit, the last of them nobody has chosen steps out, or the one before it (`keepsLast`):
 * *Another time* has it still.
 */
function ChipLine({
  chips,
  other,
  keepsLast = false,
}: {
  chips: readonly TimeChip[];
  other: Omit<TimeChip, 'key'>;
  keepsLast?: boolean;
}) {
  const last = chips.length - 1;
  const spare =
    chips.length < WHEN_CHIP_COUNT
      ? -1
      : chips.map((c, i) => c.chosen || (keepsLast && i === last)).lastIndexOf(false);
  // "12:30 PM · now" is wider than a plain time by about its last word.
  const longer = chips.some((c) => c.label.includes('now'));
  const draw = ({ label, chosen, onClick }: Omit<TimeChip, 'key'>) => (
    <SheetChip
      compact
      label={label}
      {...(chosen ? { tier: 'solid' as const } : {})}
      onClick={onClick}
    />
  );
  return (
    <div className="@container">
      <div
        data-slot="time-chips"
        className="flex gap-(--space-1_5) [&_button]:shrink-0 [&_button]:px-(--space-1_5) [&_button]:whitespace-nowrap"
      >
        {chips.map((chip, i) => (
          <span
            key={chip.key}
            className={cn(
              'contents',
              i === spare && (longer ? '@max-[22rem]:hidden' : '@max-[20.5rem]:hidden'),
            )}
          >
            {draw(chip)}
          </span>
        ))}
        {draw(other)}
      </div>
    </div>
  );
}

/** A time that's on none of the chips, and the way back from it. */
function SetTime({ label, onReset }: { label: string; onReset: () => void }) {
  return (
    <div className="flex min-h-6.5 flex-wrap items-center gap-(--space-2)">
      <span className="text-row text-fg">{label}</span>
      <SheetChip compact label="Reset" onClick={onReset} />
    </div>
  );
}

/** A read-only row value, on the same line box as its key. */
function ValueLine({ children }: { children: ReactNode }) {
  // One item for the row to center: each a flex item of its own, the space between two was dropped.
  return (
    <p className="m-0 flex min-h-6.5 items-center text-row text-fg">
      <span>{children}</span>
    </p>
  );
}

/** *Started* and *How long* — a start time or a duration; only the resolved start is stored. */
function StartWindow({
  report,
  dispatch,
  timeZone,
  moved,
}: Pick<SectionProps, 'report' | 'dispatch' | 'timeZone'> & {
  /** What the sheet did to the start, when it moved it along with the end. */
  moved: string | null;
}) {
  const sheet = report.sheet;
  const [end] = selectedValues(sheet, 'endTime');
  const start = sheet.scalars.skateStartTime;
  // Each opens and closes by its own press alone: one closed by the other's took ninety pixels out from
  // over a finger, and the next press in the same place was on another question.
  const [startOpen, setStartOpen] = useState(false);
  const [lengthOpen, setLengthOpen] = useState(false);
  const [durationStr, setDurationStr] = useState('');
  /** Said of a length nobody could take, which comes to no start. */
  const [unread, setUnread] = useState<string | null>(null);
  const errorId = useId();
  /** What *Reset* took the start off: said until there's another, or the end it was beside changes. */
  const [reset, setReset] = useState<{ on: string; end: number | undefined } | null>(null);
  const gpsStart = end?.precision === 'gps' && start !== undefined;
  // The end row's ladder, mirrored: the half hours just before the end.
  const chips =
    end !== undefined && end.precision !== 'gps' ? startTimeChips(end.ms, timeZone) : [];
  const onChips = start !== undefined && chips.includes(start);

  const resolve = (input: { start?: number; durationMinutes?: number }) => {
    if (end === undefined) return;
    const result = resolveSkateWindow({ end: end.ms, ...input });
    // A start that can't stand beside the end is kept as they gave it, and said to be so for as long as
    // the two are what they are (`trouble`). `9` on the way to `9x` set one: no length leaves none.
    setUnread(result.ok || result.skateStartTime !== undefined ? null : result.error);
    setReset(null);
    const { skateStartTime: startMs } = result;
    // A length stays what they gave when the end moves; a start stays where they put it.
    dispatch(
      input.durationMinutes !== undefined && startMs !== undefined
        ? { type: 'giveLength', startMs, ms: end.ms - startMs }
        : { type: 'setScalar', key: 'skateStartTime', value: startMs },
    );
  };
  const clear = () => {
    setStartOpen(false);
    setLengthOpen(false);
    setDurationStr('');
    setUnread(null);
    dispatch({ type: 'setScalar', key: 'skateStartTime', value: undefined });
  };
  const trouble = skateWindowTrouble(start, end?.ms);
  const minutes = start !== undefined && end ? Math.round((end.ms - start) / 60_000) : undefined;
  const duration =
    minutes !== undefined && minutes > 0
      ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
      : undefined;
  // Only its clock reading is up, so a start on another day than the end's says which.
  const startDay =
    start !== undefined && end && dayStartOf(start, timeZone) !== dayStartOf(end.ms, timeZone)
      ? dayName(start, timeZone)
      : null;
  // A start set since, by a chip or the ruler, is the answer: there's no length left to put right.
  const noLength = start === undefined ? unread : null;
  // What they typed, while it's the length there is: one that has changed since (the end moved) is said
  // as it stands, so the box and the chip beside it never differ.
  const durationText =
    start === undefined || Math.round(Number(durationStr)) === minutes
      ? durationStr
      : duration === undefined
        ? ''
        : String(minutes);

  if (gpsStart) {
    return (
      <>
        <RowLabel>Started</RowLabel>
        <ValueLine>
          {formatSkateTime(start, timeZone)}
          <span className="text-assist text-fg2"> · from your track</span>
        </ValueLine>
        <RowLabel>How long</RowLabel>
        <div className="flex flex-col gap-(--space-2)">
          <ValueLine>{duration ?? '—'}</ValueLine>
          {trouble !== null ? (
            // The track's times aren't theirs to change here, so the way out is not to say this one.
            <>
              <WindowTrouble id={errorId} trouble={trouble} />
              <span className="flex">
                <SheetChip compact label="Leave out the start" onClick={clear} />
              </span>
            </>
          ) : null}
        </div>
      </>
    );
  }
  return (
    <>
      <RowLabel>Started</RowLabel>
      <div className="flex flex-col gap-(--space-2)">
        {start !== undefined && !onChips && !startOpen ? (
          // Set off the chips — a ruler drag, a typed time, a duration: the value and the way back.
          <SetTime
            label={clock(start, timeZone)}
            onReset={() => {
              clear();
              setReset({ on: report.id, end: end?.ms });
            }}
          />
        ) : (
          <ChipLine
            chips={chips.map((ms) => ({
              key: ms,
              label: clock(ms, timeZone),
              chosen: start === ms,
              onClick: () => (start === ms ? clear() : resolve({ start: ms })),
            }))}
            other={{
              label: chips.length > 0 ? 'Another time' : 'A start time',
              chosen: start !== undefined && !onChips,
              onClick: () => setStartOpen((open) => !open),
            }}
          />
        )}
        {startOpen && end ? (
          <ClockInput
            aria-label="The minute you got on the ice"
            ms={start}
            timeZone={timeZone}
            {...(trouble === 'backward'
              ? { 'aria-invalid': true, 'aria-describedby': errorId }
              : {})}
            // The date is the clock's own doing: the latest reading at or before the end —
            // "11:00 PM" against a morning end is last night.
            onMinute={(minute) =>
              resolve({ start: instantForClockAtOrBefore(end.ms, minute, timeZone) })
            }
          />
        ) : null}
        {startDay !== null && moved === null ? <SheetHint>That’s on {startDay}.</SheetHint> : null}
        <div role="status" className="empty:hidden">
          {moved !== null ? <SheetHint>{moved}</SheetHint> : null}
          {start === undefined && reset?.on === report.id && reset.end === end?.ms ? (
            <SheetHint>Your start time is off, and how long with it.</SheetHint>
          ) : null}
          {trouble === 'backward' ? <WindowTrouble id={errorId} trouble={trouble} /> : null}
        </div>
      </div>
      <RowLabel>How long</RowLabel>
      <div className="flex flex-col gap-(--space-2)">
        <div className="flex flex-wrap items-center gap-(--space-1_5)">
          <SheetChip
            compact
            label={duration ?? 'How long'}
            {...(duration !== undefined ? { tier: 'solid' as const } : {})}
            // Only the box opens and closes: the length is the start read another way, and pressing here
            // took off one they had typed. *Reset*, or an emptied box, takes it off.
            onClick={() => {
              setUnread(null);
              // One nobody could read isn't the length, and mustn't come back looking like it is.
              if (start === undefined) setDurationStr('');
              setLengthOpen((open) => !open);
            }}
          />
          {/* Both controls wait on the end time: a duration resolves *back* from it. */}
          {lengthOpen && end ? (
            // As tall as the chip, whatever the box is, so opening it doesn't nudge the chip down.
            <span className="flex h-6.5 items-center in-data-phone:h-9 pointer-coarse:h-9">
              <Input
                inputMode="numeric"
                className="max-w-36"
                placeholder="minutes, e.g. 90"
                aria-label="How long you were on the ice, in minutes"
                value={durationText}
                {...(noLength !== null || trouble === 'too_long'
                  ? { 'aria-invalid': true, 'aria-describedby': errorId }
                  : {})}
                onChange={(e) => {
                  const text = e.target.value;
                  setDurationStr(text);
                  if (text.trim() === '') {
                    setUnread(null);
                    dispatch({ type: 'setScalar', key: 'skateStartTime', value: undefined });
                    return;
                  }
                  resolve({ durationMinutes: Number(text) });
                }}
              />
            </span>
          ) : null}
        </div>
        {trouble === 'too_long' ? (
          <div role="status">
            <WindowTrouble id={errorId} trouble={trouble} />
          </div>
        ) : noLength !== null ? (
          <p id={errorId} className="m-0 text-assist text-warn">
            {noLength}
          </p>
        ) : (startOpen || lengthOpen) && !end ? (
          <SheetHint>Say when you got off first — a start time is read back from it.</SheetHint>
        ) : null}
      </div>
    </>
  );
}

/** What's wrong between the two times, in the words *Post* says it in. */
function WindowTrouble({ id, trouble }: { id: string; trouble: SkateWindowTrouble }) {
  return (
    <p id={id} data-slot="window-trouble" className="m-0 text-assist leading-body text-warn">
      {SKATE_WINDOW_WORDS[trouble]}
    </p>
  );
}
