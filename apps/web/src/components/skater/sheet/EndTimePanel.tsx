import {
  dayStartOf,
  endNotYet,
  endRoundedUp,
  endTimeRow,
  floorToMinute,
  formatSkateTime,
  freshnessRefusal,
  instantForClockAtOrBefore,
  precisionForChoice,
  resolveSkateWindow,
  SKATE_WINDOW_WORDS,
  type SkateWindowTrouble,
  STALE_REPORT_MESSAGE,
  sectionSummary,
  selectedChips,
  selectedValues,
  skateWindowTrouble,
  startTimeChips,
  startWithEnd,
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
import { useSheetContainer } from './sheetSlots';
import { startMovedWords } from './startMoved';
import { useArrivedAt } from './useArrivedAt';

/**
 * *When* (A10 / D192, re-composed A10-6, reworked 2026-11-07): three rows — **End** (required),
 * **Started** and **How long** (optional; only the resolved start is stored) — every one of which
 * the timeline in the center column also sets by a drag (founder call 2026-09-23).
 *
 * Each time row is one line of quick chips (`endChips` / `startTimeChips` — few enough to
 * never wrap) plus *Another time*, a **time-only** input: the Day row owns the end's date, and a
 * start's date is inferred from its clock against the end (last night when the reading is later
 * than the end's). A value set off the chips — a ruler drag, a typed time — collapses the row to
 * the value and *Reset*, which brings the chips back.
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

/** Said of an end time that hasn't come yet. */
export const NOT_YET_WORDS = 'It isn’t that late yet. Put in the time you got off the ice.';

/** Said of one up to a quarter of an hour ahead, which goes out as it was given. */
export const aheadWords = (time: string) =>
  `That’s a little ahead of the clock. Your report will say ${time}, so change it if you got off sooner.`;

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
  const mobile = useCoarsePointer();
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
  // Not once someone went through (D503): the time they say that happened stands for this one.
  const [chip] = selectedChips(sheet, 'endTime');
  const untouched =
    (chip === undefined || chip.defaulted === true) &&
    !sheet.fields.endTime.touched &&
    // They've said it was another day than the one the guess is of.
    sheet.endDayMs === undefined &&
    sheet.scalars.accident === undefined;
  const wanted = known ? guess : undefined;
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
      if (startMs === undefined) return;
      const value = startWithEnd(startMs, chosenMs, toEndMs, timeZone);
      if (value === startMs) return;
      dispatch({ type: 'setScalar', key: 'skateStartTime', value }, { quiet });
      setMoved((was) => {
        if (byDay) return null;
        // Moved twice, as an end is typed a digit at a time, it's still from where they put it.
        const from = was?.on === report.id && was.to === startMs ? was.from : startMs;
        return { on: report.id, from, to: value };
      });
    },
    [startMs, chosenMs, timeZone, dispatch, report.id],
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

  // The day the end time is on (5.6/5.7): today unless the author picked another in the calendar.
  const openDay = dayStartOf(Math.min(arrivedAt, now), timeZone);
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
          ...offered.filter((_, i) => i !== makesRoom),
          { ms: chosen.ms, precision: 'minute' as const, pinned: false },
        ].sort((a, b) => b.ms - a.ms)
      : offered;
  const offLadder = chosen !== undefined && !ladder.some((c) => c.ms === chosen.ms);
  const pickDay = (dayStartMs: number) => {
    if (dayStartMs === day) return;
    if (chosen !== undefined && chip?.defaulted !== true)
      return choose(endOnDay(chosen.ms, dayStartMs, timeZone), 'half_hour', true);
    // They've said which day and not when: the question stays open, on that day's times. Back on the
    // day the sheet has anyway, there's no day to remember, and a phone may guess again.
    const guessDay = guess === undefined ? openDay : dayStartOf(guess, timeZone);
    const own = dayStartMs === openDay && guessDay === openDay;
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
  const trouble = skateWindowTrouble(startMs, chosenMs);
  const limitId = useId();
  const earliest = editing ? null : earliestEndOn(day, now, timeZone);
  // Back to the default: the chips return, and on a phone the pinned minute is selected again. Not a
  // photo's, which isn't on a chip: selecting it again would leave the row as it was.
  const resetEnd = () => {
    setPicking(false);
    for (const chip of selectedChips(sheet, 'endTime')) {
      dispatch({ type: 'deselect', field: 'endTime', key: chip.key });
    }
    if (mobile && photoEnd === undefined && preMs !== undefined) {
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
      <div className="grid grid-cols-[6rem_1fr] items-start gap-x-(--space-3) gap-y-(--space-2_5)">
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
        <RowLabel tip="Drag the marks on the day's ruler, or set them here. Sunrise and sunset are the lake's.">
          End
        </RowLabel>
        {gps ? (
          <ValueLine>
            {formatSkateTime(chosen.ms, timeZone)}
            <span className="text-assist text-fg2"> · from your track</span>
          </ValueLine>
        ) : (
          <div className="flex flex-col gap-(--space-2)">
            {offLadder && !picking ? (
              <div className="flex min-h-6.5 flex-wrap items-center gap-(--space-2)">
                <span className="text-row text-fg">{clock(chosen.ms, timeZone)}</span>
                <SheetChip compact label="Reset" onClick={resetEnd} />
              </div>
            ) : null}
            {!offLadder || picking || refused ? (
              <div className="flex flex-wrap gap-(--space-1_5)">
                {ladder.map((chip) => (
                  <SheetChip
                    key={chip.ms}
                    compact
                    label={
                      chip.pinned ? `${clock(chip.ms, timeZone)} · now` : clock(chip.ms, timeZone)
                    }
                    {...(chosen?.ms === chip.ms ? { tier: 'solid' as const } : {})}
                    // The minute it's pressed, whatever the one on it was as they reached for it.
                    onClick={() =>
                      choose(chip.pinned ? floorToMinute(reread()) : chip.ms, chip.precision)
                    }
                  />
                ))}
                <SheetChip
                  compact
                  label="Another time"
                  {...(offLadder ? { tier: 'solid' as const } : {})}
                  onClick={() => setPicking((p) => !p)}
                />
              </div>
            ) : null}
            {picking ? (
              <ClockInput
                aria-label="The minute you got off the ice"
                ms={chosen?.ms}
                timeZone={timeZone}
                {...(refused ? { 'aria-invalid': true, 'aria-describedby': limitId } : {})}
                // One the week has passed, or that hasn't come yet, is kept as typed and said to be so
                // below: moved to a time that posts, it would be a time nobody gave.
                onMinute={(minute) => choose(zonedInstantOnDayOf(day, minute, timeZone))}
              />
            ) : null}
            {/* Under the times, not over them: it goes with the first press, and they mustn't move. */}
            {row.reason === 'after_dark' && chosen === undefined && sheet.endDayMs === undefined ? (
              <p className="m-0 text-assist text-warn">
                It's after dark — which day was it, and when did you come off?
              </p>
            ) : null}
            <div id={limitId} role="status" className="empty:hidden">
              {ahead && chosen !== undefined ? (
                <SheetHint>{aheadWords(clock(chosen.ms, timeZone))}</SheetHint>
              ) : refused || earliest !== null ? (
                <p
                  data-slot="end-limit"
                  className={cn('m-0 text-assist leading-body', refused ? 'text-warn' : 'text-fg3')}
                >
                  {notYet
                    ? NOT_YET_WORDS
                    : `${tooOld ? 'That’s too long ago. ' : ''}${
                        earliest !== null
                          ? `Reports can be posted up to a week after you got off the ice, so on this day it has to be ${clock(earliest, timeZone)} or later.`
                          : STALE_REPORT_MESSAGE
                      }`}
                </p>
              ) : null}
            </div>
          </div>
        )}
        <StartWindow report={report} dispatch={dispatch} timeZone={timeZone} moved={movedWords} />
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
  // h-6.5 is the chip row's and the day chip's height: the key centers on its row's first line.
  return (
    <span className="flex h-6.5 items-center whitespace-nowrap">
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

/** A read-only row value, on the same line box as its key. */
function ValueLine({ children }: { children: ReactNode }) {
  return <p className="m-0 flex min-h-6.5 items-center text-row text-fg">{children}</p>;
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
    dispatch({ type: 'setScalar', key: 'skateStartTime', value: result.skateStartTime });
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
          <div className="flex min-h-6.5 flex-wrap items-center gap-(--space-2)">
            <span className="text-row text-fg">{clock(start, timeZone)}</span>
            <SheetChip compact label="Reset" onClick={clear} />
          </div>
        ) : (
          <div className="flex flex-wrap gap-(--space-1_5)">
            {chips.map((ms) => (
              <SheetChip
                key={ms}
                compact
                label={clock(ms, timeZone)}
                {...(start === ms ? { tier: 'solid' as const } : {})}
                onClick={() => (start === ms ? clear() : resolve({ start: ms }))}
              />
            ))}
            <SheetChip
              compact
              label={chips.length > 0 ? 'Another time' : 'A start time'}
              {...(start !== undefined && !onChips ? { tier: 'solid' as const } : {})}
              onClick={() => setStartOpen((open) => !open)}
            />
          </div>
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
