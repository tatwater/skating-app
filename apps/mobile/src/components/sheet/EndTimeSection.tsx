import DateTimePicker from '@react-native-community/datetimepicker';
import {
  endTimeRow,
  formatSkateTime,
  lengthGiven,
  ownTrackWords,
  precisionForChoice,
  reportEndMs,
  reportsInTimeOrder,
  resolveSkateWindow,
  SKATE_WINDOW_WORDS,
  sectionSummary,
  selectedValues,
  sheetSeenOffIce,
  sheetSkateStart,
  skateWindowTrouble,
  startWithEnd,
  timelineModel,
} from '@skating/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Button, Text, XStack, YStack } from 'tamagui';
import { useSheet } from '../../lib/sheetStore';
import { trackPointsFor } from '../../lib/trackPoints';
import { useUnits } from '../../lib/unitsStore';
import { Input } from '../ThemedInputs';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';
import { Timeline } from './Timeline';
import { TrackImport } from './TrackImport';
import { useSkateWeather, useSkateWindowHours } from './useSkateWeather';
import { WeatherCards } from './WeatherCards';

/**
 * *When* (A10 / D192, re-composed A10-6): the day as a **timeline** first — sunrise and sunset,
 * the start and end, now, the Post's other lakes as spans, D192's half-hour ladder as tappable
 * ticks — then the three rows: **End** (required; the minute the sheet was opened, pinned; the
 * half-hours back; a date picker bounded by the week, D199), **Started** and **How long**
 * (optional; only the resolved start is stored). Under them, the weather the archive has for the
 * hours you were out, as cards (founder call 2026-09-23).
 *
 * Preselected only in daylight at the body; after dark the ladder starts at sunset and nothing is
 * chosen. A track door has already stamped the GPS end exactly, and the row then shows it as the
 * one chip.
 */
export function EndTimeSection({ report, body, dispatch, gaps, editing, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const post = useSheet();
  const [chosen] = selectedValues(sheet, 'endTime');
  // Read once, at mount: the ladder must not tick under the finger.
  const [now] = useState(() => Date.now());
  const row = useMemo(
    () =>
      endTimeRow({
        openedAtMs: sheet.openedAtMs,
        nowMs: now,
        timeZone,
        sun: body?.sunAt(sheet.openedAtMs) ?? null,
      }),
    [sheet.openedAtMs, timeZone, body, now],
  );
  const gps = chosen?.precision === 'gps';
  const [pickerMode, setPickerMode] = useState<'date' | 'time' | null>(null);
  const endMs = chosen?.ms;
  const startMs = sheetSkateStart(sheet);

  // Preselect the pinned minute in daylight, once, for a sheet that has nothing chosen yet. The
  // sheet's doing, not the author's: `defaulted` (so an extraction may step it down, D191) and
  // quiet (so an untouched sheet is not dirty the moment it opens).
  // Photos shared to Gli (A10-8 §8.7) suggest their own end — a ghost the author taps (D188). While
  // one stands, *now* is not preselected: it is the photos' day that is in question, not today's.
  const fromPhotos = sheet.fields.endTime.chips.find((c) => c.key === 'photos');
  // Nor with an accident in the report (D503): the time they give for that stands for this one, and
  // *now* would be an answer nobody gave.
  const accident = sheet.scalars.accident !== undefined;
  useEffect(() => {
    if (chosen !== undefined || sheet.fields.endTime.touched || fromPhotos || accident) return;
    const pre = row.preselected !== undefined ? row.chips[row.preselected] : undefined;
    if (!pre) return;
    dispatch(
      {
        type: 'select',
        field: 'endTime',
        key: 'pinned',
        value: { ms: pre.ms, precision: pre.precision },
        defaulted: true,
      },
      { quiet: true },
    );
  }, [chosen, dispatch, row, sheet.fields.endTime.touched, fromPhotos, accident]);

  /**
   * An end on another day brings its start along, so the skate isn't left days long. `from` is the skate
   * as it was before the change: Android's picker makes one change in two steps, a day and then a time.
   */
  type Window = { startMs: number | undefined; endMs: number | undefined };
  const bringStart = (toEndMs: number, from: Window = { startMs, endMs }) => {
    if (from.startMs === undefined) return;
    const ms = lengthGiven(sheet);
    if (ms !== undefined) return dispatch({ type: 'giveLength', startMs: toEndMs - ms, ms });
    const value = startWithEnd(from.startMs, from.endMs, toEndMs, timeZone);
    if (value !== startMs) dispatch({ type: 'setScalar', key: 'skateStartTime', value });
  };
  const beforePicker = useRef<Window | null>(null);
  const choose = (ms: number, from?: Window) => {
    bringStart(ms, from);
    dispatch({
      type: 'select',
      field: 'endTime',
      key: 'chosen',
      value: { ms, precision: precisionForChoice(row, ms) },
    });
  };
  const clockFormat = useMemo(
    () => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }),
    [timeZone],
  );

  const hours = useSkateWeather(body?.waterBodyId, endMs, timeZone);
  const windowHours = useSkateWindowHours(hours, endMs, startMs);
  const model = useMemo(() => {
    // The other Reports of the Post, numbered as their tabs are (time order).
    const others = (post ? reportsInTimeOrder(post) : []).flatMap((r, i) => {
      const e = r.id === report.id ? undefined : reportEndMs(r);
      if (e === undefined) return [];
      const otherStart = sheetSkateStart(r.sheet);
      return [
        {
          id: r.id,
          label: `${i + 1} · ${(r.bodyName ?? 'lake').toUpperCase()}`,
          ...(otherStart !== undefined ? { startMs: otherStart } : {}),
          endMs: e,
          offIce: sheetSeenOffIce(r.sheet),
        },
      ];
    });
    return timelineModel({
      timeZone,
      nowMs: now,
      ...(endMs !== undefined ? { endMs } : {}),
      ...(startMs !== undefined ? { startMs } : {}),
      sun: body?.sunAt(endMs ?? now) ?? null,
      others,
      ladder:
        gps || row.reason === 'expired'
          ? []
          : row.chips.map((c) => ({ ms: c.ms, pinned: c.pinned })),
    });
  }, [post, report.id, timeZone, now, endMs, startMs, body, gps, row]);
  const photosChosen = fromPhotos?.tier === 'solid' && chosen?.ms === fromPhotos.value.ms;
  const photosPostable =
    fromPhotos !== undefined &&
    fromPhotos.value.ms >= row.pickerMinMs &&
    fromPhotos.value.ms <= row.pickerMaxMs;
  const offLadder =
    chosen !== undefined && !photosChosen && !row.chips.some((c) => c.ms === chosen.ms);

  return (
    <SheetSection
      label="When"
      summary={sectionSummary(sheet, 'endTime', timeZone)}
      collapsed={sheet.collapsed.endTime}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'endTime', collapsed: !sheet.collapsed.endTime })
      }
      gap={gaps.has('endTime')}
    >
      <Timeline model={model} onChooseEnd={gps ? undefined : choose} />
      <SubLabel>End</SubLabel>
      {gps ? (
        <Text color="foreground" fontSize={14}>
          {formatSkateTime(chosen.ms)}
          <Text color="foregroundMuted" fontSize={12}>
            {'  '}from your track
          </Text>
        </Text>
      ) : row.reason === 'expired' ? (
        <SheetHint>
          This sheet was opened more than a week ago. Reports post up to a week after you got off
          the ice — start a new one.
        </SheetHint>
      ) : (
        <YStack gap="2">
          {fromPhotos && photosPostable ? (
            <XStack gap={6} flexWrap="wrap">
              <SheetChip
                compact
                label={`${formatSkateTime(fromPhotos.value.ms)} · your photos`}
                tier={photosChosen ? 'solid' : 'ghost'}
                onPress={() => {
                  bringStart(fromPhotos.value.ms);
                  dispatch({ type: 'select', field: 'endTime', key: 'photos' });
                }}
              />
            </XStack>
          ) : fromPhotos ? (
            <SheetHint>
              Your photos are from more than a week ago. Reports post up to a week after the skate.
            </SheetHint>
          ) : null}
          <XStack gap={6} flexWrap="wrap">
            {row.chips.map((chip) => (
              <SheetChip
                key={chip.ms}
                compact
                label={
                  chip.pinned ? `${clockFormat.format(chip.ms)} · now` : clockFormat.format(chip.ms)
                }
                tier={chosen?.ms === chip.ms && !photosChosen ? 'solid' : undefined}
                onPress={() => choose(chip.ms)}
              />
            ))}
            <SheetChip
              compact
              label={offLadder ? formatSkateTime(chosen.ms) : 'Another time'}
              tier={offLadder ? 'solid' : undefined}
              onPress={() => {
                beforePicker.current = { startMs, endMs };
                setPickerMode('date');
              }}
            />
          </XStack>
          {row.reason === 'after_dark' && chosen === undefined ? (
            <SheetHint>It's after dark — when did you come off?</SheetHint>
          ) : null}
          {pickerMode ? (
            <DateTimePicker
              value={new Date(chosen?.ms ?? row.pickerMaxMs)}
              mode={Platform.OS === 'ios' ? 'datetime' : pickerMode}
              minimumDate={new Date(row.pickerMinMs)}
              maximumDate={new Date(row.pickerMaxMs)}
              onChange={(event, date) => {
                if (event.type === 'dismissed' || !date) {
                  setPickerMode(null);
                  return;
                }
                if (Platform.OS === 'ios') {
                  choose(date.getTime());
                  return;
                }
                choose(date.getTime(), beforePicker.current ?? undefined);
                setPickerMode(pickerMode === 'date' ? 'time' : null);
              }}
            />
          ) : null}
        </YStack>
      )}
      {/* A look from the shore has no start or length, and a report of one posts without. */}
      {sheetSeenOffIce(sheet) ? null : <StartWindow report={report} dispatch={dispatch} />}
      {!gps && !editing && row.reason !== 'expired' ? (
        <TrackImport report={report} body={body} dispatch={dispatch} />
      ) : null}
      {chosen !== undefined && body ? (
        <WeatherCards
          hours={hours}
          windowHours={windowHours}
          endMs={endMs}
          timeZone={timeZone}
          sun={body.sunAt(endMs ?? now)}
          report={report}
          dispatch={dispatch}
        />
      ) : null}
    </SheetSection>
  );
}

/** How far the track went, for its author, and what readers are told where the launch is hidden. */
function TrackDistance({ report }: Pick<SectionProps, 'report'>) {
  const { trackDraftId, activityId } = report;
  const line = useMemo(
    () => trackPointsFor(trackDraftId, activityId).map((p) => [p.lng, p.lat]),
    [trackDraftId, activityId],
  );
  const words = ownTrackWords(line, report.sheet.scalars.showPutIn === false, useUnits());
  if (words === null) return null;
  return (
    <SheetHint>
      {words.readers === undefined ? words.yours : `${words.yours}. ${words.readers}`}
    </SheetHint>
  );
}

/** *Started* and *How long* — a start time or a duration; only the resolved start is stored. */
function StartWindow({ report, dispatch }: Pick<SectionProps, 'report' | 'dispatch'>) {
  const sheet = report.sheet;
  const [end] = selectedValues(sheet, 'endTime');
  const start = sheet.scalars.skateStartTime;
  const [mode, setMode] = useState<'none' | 'start' | 'duration'>(
    start !== undefined ? 'start' : 'none',
  );
  const [durationStr, setDurationStr] = useState('');
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gpsStart = end?.precision === 'gps' && start !== undefined;

  const resolve = (input: { start?: number; durationMinutes?: number }) => {
    if (end === undefined) return;
    const result = resolveSkateWindow({ end: end.ms, ...input });
    // A start that can't stand beside the end is kept as they gave it, and said to be so while it is.
    setError(result.ok || result.skateStartTime !== undefined ? null : result.error);
    const { skateStartTime: startMs } = result;
    dispatch(
      input.durationMinutes !== undefined && startMs !== undefined
        ? { type: 'giveLength', startMs, ms: end.ms - startMs }
        : { type: 'setScalar', key: 'skateStartTime', value: startMs },
    );
  };
  const clear = () => {
    setMode('none');
    dispatch({ type: 'setScalar', key: 'skateStartTime', value: undefined });
  };
  const trouble = skateWindowTrouble(start, end?.ms);
  const says = trouble !== null ? SKATE_WINDOW_WORDS[trouble] : error;
  const minutes = start !== undefined && end ? Math.round((end.ms - start) / 60_000) : undefined;
  // What they typed while it's the length there is; one changed since reads as the chip beside it does.
  const durationText =
    start === undefined || Math.round(Number(durationStr)) === minutes
      ? durationStr
      : minutes !== undefined && minutes > 0
        ? String(minutes)
        : '';
  const duration =
    minutes !== undefined && minutes > 0
      ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
      : undefined;

  if (gpsStart) {
    return (
      <>
        <SubLabel>Started</SubLabel>
        <Text color="foreground" fontSize={14}>
          {formatSkateTime(start)}
          <Text color="foregroundMuted" fontSize={12}>
            {'  '}from your track · {duration ?? ''} on the ice
          </Text>
        </Text>
        <TrackDistance report={report} />
        {trouble !== null ? (
          // The track's times aren't theirs to change here, so the way out is not to say this one.
          <YStack gap="2" alignItems="flex-start">
            <Text color="danger" fontSize={12}>
              {says}
            </Text>
            <SheetChip compact label="Leave out the start" onPress={clear} />
          </YStack>
        ) : null}
      </>
    );
  }
  return (
    <YStack gap="2">
      <SubLabel>Started · how long</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        <SheetChip
          compact
          label={start !== undefined ? formatSkateTime(start) : 'A start time'}
          tier={start !== undefined ? 'solid' : undefined}
          onPress={() => {
            if (mode === 'start') clear();
            else {
              setMode('start');
              setPicker('date');
            }
          }}
        />
        <SheetChip
          compact
          label={duration ?? 'How long'}
          tier={duration !== undefined ? 'solid' : undefined}
          // Only the box opens and closes: pressing here took off a start they had set another way.
          onPress={() => setMode((m) => (m === 'duration' ? 'none' : 'duration'))}
        />
      </XStack>
      {mode === 'start' ? (
        <XStack gap="2" alignItems="center">
          <Text color="foreground" flex={1} fontSize={13}>
            {start !== undefined ? formatSkateTime(start) : 'Not set'}
          </Text>
          <Button size="sm" onPress={() => setPicker('date')}>
            {start !== undefined ? 'Change' : 'Set'}
          </Button>
        </XStack>
      ) : null}
      {mode === 'start' && picker && end ? (
        <DateTimePicker
          value={new Date(start ?? end.ms)}
          mode={Platform.OS === 'ios' ? 'datetime' : picker}
          maximumDate={new Date(end.ms)}
          onChange={(event, date) => {
            if (event.type === 'dismissed' || !date) {
              setPicker(null);
              return;
            }
            resolve({ start: date.getTime() });
            if (Platform.OS === 'ios') return;
            setPicker(picker === 'date' ? 'time' : null);
          }}
        />
      ) : null}
      {mode === 'duration' ? (
        <Input
          keyboardType="number-pad"
          inputMode="numeric"
          placeholder="minutes, e.g. 90"
          value={durationText}
          onChangeText={(text) => {
            setDurationStr(text);
            if (text.trim() === '') {
              setError(null);
              dispatch({ type: 'setScalar', key: 'skateStartTime', value: undefined });
              return;
            }
            resolve({ durationMinutes: Number(text) });
          }}
        />
      ) : null}
      {says ? (
        <Text color="danger" fontSize={12}>
          {says}
        </Text>
      ) : mode !== 'none' && !end ? (
        <SheetHint>Say when you got off first — a start time is read back from it.</SheetHint>
      ) : null}
    </YStack>
  );
}
