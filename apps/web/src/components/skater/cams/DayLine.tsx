import { faChevronLeft, faChevronRight } from '@fortawesome/sharp-light-svg-icons';
import { DAY_KEEP_MS } from '@skating/core';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from 'react';
import { SLIDER_THUMB, SliderGrip } from '@/components/kit/slider';
import { cn } from '@/lib/utils';
import { HeadButton } from './CamViewer';
import { backWhen, goingWords, stopWords } from './camWords';
import type { DayBack, DayMove } from './useDayBack';

/** In `ch` of the labels' type: half of *Daylight*, and what the ends' words keep clear. */
const DAYLIGHT_ROOM = ['14ch', '8.5ch'] as const;

/**
 * **The day, as a line**: now at its right end, the same time yesterday at its left, a tick where we hold a
 * picture and the lake's daylight behind them. A stop is a picture, wherever in the day it falls, so the
 * slider itself is a plain range over the stops and the line only draws them.
 */
export function DayLine({
  back,
  newestAt,
  now,
  className,
}: {
  back: DayBack;
  newestAt: number;
  now: number;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const finger = useRef<number | null>(null);
  const stops = [...back.earlier, { _id: null, changedAt: newestAt }];
  const at = stops.findIndex(({ _id }) => _id === back.at);
  const stop = stops[at] as (typeof stops)[number];
  const shownId = back.shown?._id ?? null;
  // The button that brought somebody here or back goes as it's pressed: the slider has the focus then.
  const was = useRef(shownId);
  useEffect(() => {
    if (was.current === shownId) return;
    was.current = shownId;
    if (document.activeElement === document.body) range.current?.focus({ preventScroll: true });
  }, [shownId]);

  // A phone turned mid-drag takes the line from under the finger, and nothing would ever let go.
  const letGo = useRef(() => {});
  letGo.current = () => {
    if (finger.current !== null) back.move(shownId, 'now');
  };
  useEffect(() => () => letGo.current(), []);

  const along = (ms: number) =>
    Math.min(Math.max((ms - (now - DAY_KEEP_MS)) / DAY_KEEP_MS, 0), 1) * 100;
  const goTo = (index: number, how: DayMove) => {
    const to = stops[Math.min(Math.max(index, 0), stops.length - 1)];
    if (to !== undefined) back.move(to._id, how);
  };
  const nearest = ({ clientX }: PointerEvent) => {
    const box = (track.current as HTMLDivElement).getBoundingClientRect();
    const there = ((clientX - box.left) / box.width) * 100;
    const far = (index: number) => Math.abs(along(stops[index]?.changedAt ?? 0) - there);
    return stops.reduce((best, _, index) => (far(index) < far(best) ? index : best), 0);
  };
  const lets = (event: PointerEvent, move: () => void) => {
    if (finger.current !== event.pointerId) return;
    finger.current = null;
    move();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by === undefined && !event.key.startsWith('Arrow')) return;
    // These keys are the day's here. Full screen's own would step to another camera.
    event.stopPropagation();
    if (by !== undefined && event.target !== range.current) goTo(at + by, 'soon');
  };

  const bands = back.daylight.map(({ sunriseMs, sunsetMs }) => {
    const from = along(sunriseMs);
    return { from, wide: along(sunsetMs) - from };
  });
  const widest = bands.reduce((a, b) => (b.wide > a.wide ? b : a), { from: 0, wide: 0 });
  const going = back.at !== shownId;
  const label = 'absolute top-0 -translate-x-1/2';

  return (
    <fieldset
      aria-label="The last day of pictures"
      data-slot="cam-day"
      // The phone's sheet moves with a drag, and this is one.
      data-base-ui-swipe-ignore=""
      onKeyDown={onKeyDown}
      className={cn(
        'm-0 flex min-w-0 shrink-0 items-start gap-(--space-3) border-0 px-(--space-4) pt-(--space-2_5) pb-0 max-md:gap-(--space-1) max-md:px-(--space-2)',
        className,
      )}
    >
      <HeadButton
        label="Earlier picture"
        icon={faChevronLeft}
        attr="cams-day-earlier"
        disabled={at === 0}
        onClick={() => goTo(at - 1, 'soon')}
      />
      <div className="min-w-0 flex-1">
        <div
          data-slot="cam-day-track"
          className="relative flex h-btn-sm cursor-pointer touch-none items-center select-none max-md:h-btn"
          onPointerDown={(event) => {
            if (event.button !== 0 || finger.current !== null) return;
            event.preventDefault();
            finger.current = event.pointerId;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            range.current?.focus({ preventScroll: true });
            goTo(nearest(event), 'held');
          }}
          onPointerMove={(event) => {
            if (finger.current === event.pointerId) goTo(nearest(event), 'held');
          }}
          onPointerUp={(event) => lets(event, () => goTo(nearest(event), 'now'))}
          onPointerCancel={(event) => lets(event, () => back.move(shownId, 'now'))}
        >
          <div ref={track} className="relative h-5 w-full">
            {bands.map(({ from, wide }) => (
              <span
                key={from}
                data-slot="cam-day-light"
                style={{ left: `${from}%`, width: `${wide}%` }}
                className="absolute inset-y-0 bg-lift-12"
              />
            ))}
            <span className="absolute inset-x-0 top-1/2 h-px bg-fg3" />
            {stops.map(({ _id, changedAt }) => (
              <span
                key={_id ?? 'newest'}
                data-slot="cam-day-tick"
                style={{ left: `${along(changedAt)}%` }}
                className="absolute inset-y-1.5 w-px -translate-x-1/2 bg-fg2"
              />
            ))}
            <span
              data-slot="cam-day-thumb"
              style={{ left: `${along(stop.changedAt)}%` }}
              className={cn(SLIDER_THUMB, 'absolute top-1/2 -translate-1/2')}
            >
              <SliderGrip />
              <SliderGrip />
              <SliderGrip />
              <input
                ref={range}
                type="range"
                aria-label="Look back"
                aria-valuetext={stopWords(stop.changedAt, now, stop._id === null)}
                min={0}
                max={stops.length - 1}
                step={1}
                value={at}
                onChange={(event) => goTo(Number(event.currentTarget.value), 'soon')}
                className="pointer-events-none absolute inset-0 m-0 size-full opacity-0"
              />
            </span>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="relative flex h-4 justify-between font-(family-name:--family-mono) text-mono-sm leading-none text-fg2"
        >
          {going ? (
            <span
              data-slot="cam-day-going"
              style={{ left: `clamp(13ch, ${along(stop.changedAt)}%, 100% - 13ch)` }}
              className={cn(label, 'whitespace-nowrap text-fg')}
            >
              {goingWords(stop.changedAt, now, back.getting)}
            </span>
          ) : (
            <>
              <span>Yesterday</span>
              {widest.wide > 0 && (
                <span
                  style={{
                    left: `clamp(${DAYLIGHT_ROOM[0]}, ${widest.from + widest.wide / 2}%, 100% - ${DAYLIGHT_ROOM[1]})`,
                  }}
                  className={label}
                >
                  Daylight
                </span>
              )}
              <span>Now</span>
            </>
          )}
        </div>
      </div>
      <HeadButton
        label="Later picture"
        icon={faChevronRight}
        attr="cams-day-later"
        disabled={at === stops.length - 1}
        onClick={() => goTo(at + 1, 'soon')}
      />
      <span role="status" className="sr-only">
        {back.shown !== null && `You’re looking back. ${backWhen(back.shown.changedAt, now)}.`}
      </span>
    </fieldset>
  );
}
