import { faRoute } from '@fortawesome/sharp-light-svg-icons';
import {
  type BBox,
  formatDurationLabel,
  type LngLat,
  lineToPath,
  ringsToPath,
  runtimeTimeZone,
  silhouettePath,
  silhouetteProjection,
  skateDayLabel,
  skateTimeRange,
} from '@skating/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { DeviceCredit } from '@/components/skater/credit/DeviceCredit';
import { cn } from '@/lib/utils';
import { WATCH_CARD_WORDS } from '@/lib/watchWords';
import { Card } from './WhichLakeCards';

/** One of the person's watch skates, as `deliveries.myWatchSkates` lists it. */
export interface WatchSkateListing {
  activityId: string;
  credit: string;
  startTime: number;
  endTime?: number;
  elapsedSeconds?: number;
  waterBodyId?: string;
  waterBodyName: string | null;
  path: { type: 'LineString'; coordinates: number[][] } | null;
  state: 'postable' | 'reported';
  dismissed: boolean;
}

/**
 * The row's when, in the viewer's zone: "Today · 9:30–11:30 AM · 2h" (the day and times as core
 * says them for a skate), and "Yesterday · 9:30 PM – Today 1:30 AM · 4h" past midnight. The length
 * is the watch's own moving time when it sent one, else the span; a skate with no end says its
 * start alone.
 */
export function skateWhen(
  skate: WatchSkateListing,
  now: number,
  timeZone: string = runtimeTimeZone(),
): string {
  const day = skateDayLabel(skate.startTime, now, timeZone);
  const { startTime, endTime } = skate;
  if (endTime === undefined || endTime <= startTime) {
    return `${day} · ${skateTimeRange(startTime, undefined, timeZone)}`;
  }
  // A skate that ran past midnight says the day it ended on, too.
  const times = sameDay(startTime, endTime, timeZone)
    ? skateTimeRange(startTime, endTime, timeZone)
    : `${skateTimeRange(startTime, undefined, timeZone)} – ${skateDayLabel(endTime, now, timeZone)} ${skateTimeRange(endTime, undefined, timeZone)}`;
  const minutes =
    skate.elapsedSeconds !== undefined ? skate.elapsedSeconds / 60 : (endTime - startTime) / 60_000;
  return `${day} · ${times} · ${formatDurationLabel(minutes)}`;
}

function sameDay(a: number, b: number, timeZone: string): boolean {
  const f = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeZone });
  return f.format(a) === f.format(b);
}

/**
 * The first row that may start a report, wasn't set aside and isn't already on another Report of
 * this Post: the one the card leads with.
 */
export function leadSkate(
  skates: readonly WatchSkateListing[],
  inThisPost: ReadonlySet<string> = new Set(),
): string | null {
  return (
    skates.find((s) => s.state === 'postable' && !s.dismissed && !inThisPost.has(s.activityId))
      ?.activityId ?? null
  );
}

/**
 * **From your watch** (the first card of *Which lake?* for someone whose watch is connected): the
 * skates their watch sent, in the server's order — the ones that can start a report, newest first,
 * any they set aside under those, then the ones already reported, marked so. *Start* puts the skate
 * on this Report; there's no delete here (a skate not posted goes by itself). The GPX import sits
 * at the foot for a skate from another device. Props only; `WatchSkates` wires it.
 */
export function WatchSkatesCard({
  skates,
  now,
  busyId,
  onStart,
  shapeOf,
  foot,
  inThisPost = new Set(),
}: {
  /** `undefined` while the list loads. */
  skates: readonly WatchSkateListing[] | undefined;
  now: number;
  /** The skate whose *Start* is under way. */
  busyId: string | null;
  onStart: (skate: WatchSkateListing) => void;
  /** The row's little map: the lake's shape with the skate drawn on it. */
  shapeOf: (skate: WatchSkateListing) => ReactNode;
  foot: ReactNode;
  /** Skates already on another Report of this Post: marked, never offered a second time. */
  inThisPost?: ReadonlySet<string>;
}) {
  const lead = skates === undefined ? null : leadSkate(skates, inThisPost);
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const moreBelow = useMoreBelow(list, skates?.map((s) => s.activityId).join(' ') ?? '');
  return (
    <Card icon={faRoute} title={WATCH_CARD_WORDS.title} sub={WATCH_CARD_WORDS.sub} foot={foot}>
      <ul
        ref={setList}
        data-slot="watch-skates"
        data-more-below={moreBelow ? '' : undefined}
        aria-busy={skates === undefined}
        className={cn(
          'm-0 flex min-h-0 flex-1 list-none flex-col overflow-y-auto p-0',
          // More skates than fit: the last visible one fades out, so it's plain the list scrolls.
          moreBelow && '[mask-image:linear-gradient(to_bottom,#000_calc(100%_-_3rem),transparent)]',
        )}
      >
        {skates?.length === 0 ? (
          <li className="py-(--space-3) text-assist leading-body text-fg2 [text-wrap:pretty]">
            {WATCH_CARD_WORDS.empty}
          </li>
        ) : null}
        {skates?.map((skate) => (
          <SkateRow
            key={skate.activityId}
            skate={skate}
            when={skateWhen(skate, now)}
            lead={skate.activityId === lead}
            inThisPost={inThisPost.has(skate.activityId)}
            busy={busyId === skate.activityId}
            disabled={busyId !== null}
            onStart={() => onStart(skate)}
            shape={shapeOf(skate)}
          />
        ))}
      </ul>
    </Card>
  );
}

function SkateRow({
  skate,
  when,
  lead,
  inThisPost,
  busy,
  disabled,
  onStart,
  shape,
}: {
  skate: WatchSkateListing;
  when: string;
  lead: boolean;
  inThisPost: boolean;
  busy: boolean;
  disabled: boolean;
  onStart: () => void;
  shape: ReactNode;
}) {
  const reported = skate.state === 'reported';
  return (
    <li
      data-slot="watch-skate"
      data-state={skate.state}
      data-lead={lead ? '' : undefined}
      data-dismissed={skate.dismissed ? '' : undefined}
      data-in-post={inThisPost ? '' : undefined}
      className={cn(
        // Shape | lake and device | action; the when line runs under the action too, so the day,
        // the times and the length sit on one line wherever the card leaves room for them.
        'grid shrink-0 grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-(--space-4) gap-y-(--space-1) border-0 border-b border-solid border-line px-(--space-3) py-(--space-3) last:border-b-0',
        lead && 'bg-lift-05',
      )}
    >
      <span className="row-span-2 flex h-9.5 w-13 items-center justify-center self-center">
        {shape}
      </span>
      {/* The lake leads; the device sits beside it, and drops beneath it when the row is narrow.
          Neither is cut short: on a phone-width row a long name wraps instead. */}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-(--space-2_5)">
        <span
          data-slot="watch-skate-lake"
          className="max-w-full text-row font-medium text-fg [overflow-wrap:anywhere]"
        >
          {skate.waterBodyName ?? WATCH_CARD_WORDS.unknownLake}
        </span>
        {/* The shared credit, bare; it wraps here rather than truncating, like the lake. */}
        <DeviceCredit
          credit={skate.credit}
          lead="none"
          className="max-w-full text-assist text-fg1 whitespace-normal! [overflow-wrap:anywhere]"
        />
      </div>
      {reported || inThisPost ? (
        <Badge variant="outline" className="justify-self-end">
          {reported ? WATCH_CARD_WORDS.reported : WATCH_CARD_WORDS.onThisPost}
        </Badge>
      ) : (
        <Button
          size="sm"
          variant={lead ? 'primary' : 'outline'}
          loading={busy}
          disabled={disabled && !busy}
          data-attr="watch-skate-start"
          className="justify-self-end"
          onClick={onStart}
        >
          {WATCH_CARD_WORDS.start}
        </Button>
      )}
      {/* A dot stays with the part before it, so a narrow row never starts a line with one. */}
      <span data-slot="watch-skate-when" className="col-span-2 col-start-2 text-assist text-fg2">
        {when.replaceAll(' · ', '\u00a0· ')}
      </span>
    </li>
  );
}

/**
 * Whether the list holds more than it shows below its fold: checked as it scrolls, as it or a
 * row changes size, and as skates come and go.
 */
export function useMoreBelow(list: HTMLElement | null, rows: string): boolean {
  const [more, setMore] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rows` (the rows' ids) re-runs it when skates arrive, leave or swap, for the new rows to watch.
  useEffect(() => {
    if (list === null) return;
    const check = () => setMore(list.scrollTop + list.clientHeight < list.scrollHeight - 1);
    check();
    list.addEventListener('scroll', check, { passive: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    sizes?.observe(list);
    for (const row of list.children) sizes?.observe(row);
    return () => {
      list.removeEventListener('scroll', check);
      sizes?.disconnect();
    };
  }, [list, rows]);
  return more;
}

/** 52 × 38: a row's little map. */
const SHAPE_W = 52;
const SHAPE_H = 38;

/**
 * The lake's shape with the skate on it, small. Fitted to the lake (the track is on or beside it);
 * with no outline yet, the track alone; with neither, an empty slot of the same size, so nothing
 * shifts when one lands. A skate kept without a track draws its lake alone.
 */
export function SkateShape({
  outline,
  path,
}: {
  outline: { rings: readonly LngLat[][]; bbox: BBox } | null;
  path: { coordinates: number[][] } | null;
}) {
  const bbox = outline?.bbox ?? (path !== null ? pathBBox(path.coordinates) : null);
  if (bbox === null) return <span aria-hidden="true" className="block h-9.5 w-13" />;
  const p = silhouetteProjection(bbox, SHAPE_W, SHAPE_H, 2);
  const track = path !== null ? lineToPath(silhouettePath(path.coordinates, bbox), p) : '';
  return (
    <svg
      viewBox={`0 0 ${SHAPE_W} ${SHAPE_H}`}
      width={SHAPE_W}
      height={SHAPE_H}
      aria-hidden="true"
      data-slot="skate-shape"
      className="shrink-0"
    >
      {outline !== null ? (
        <path
          d={ringsToPath(outline.rings as LngLat[][], p)}
          fillRule="evenodd"
          className="fill-none stroke-fg2"
          strokeWidth={0.8}
        />
      ) : null}
      {track !== '' ? (
        <path
          d={track}
          data-slot="skate-shape-track"
          className="fill-none stroke-acc"
          strokeWidth={1.2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
}

function pathBBox(coordinates: readonly number[][]): BBox | null {
  if (coordinates.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coordinates) {
    minLng = Math.min(minLng, lng as number);
    maxLng = Math.max(maxLng, lng as number);
    minLat = Math.min(minLat, lat as number);
    maxLat = Math.max(maxLat, lat as number);
  }
  return { minLng, minLat, maxLng, maxLat };
}
