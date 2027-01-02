import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link } from '@tanstack/react-router';
import { useQuery } from 'convex/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { HazardMark, type HazardTone, MARK_BOX, PhotoPin } from '@/components/kit/map-marks';
import { ReadBoundary } from '@/components/kit/read-boundary';
import { KeptWhole, Sentences } from '@/components/kit/sentences';
import { PROVISIONAL_DASH_ARRAY } from '@/lib/hazardMap';
import { useConnection } from '@/lib/useConnection';

import type { MapTrackKey } from '../map/mapSpec';
import { ReadingMarks } from '../map/ReadingTags';
import { TrackKey } from '../map/TrackKey';
import { useEntryKey, usePictureLinkState } from './panelNavigation';
import {
  drawPicture,
  footLine,
  LOADING_MAP,
  noneLine,
  OPEN_MAP,
  PART_OF_LAKE,
  type Picture,
  type PictureInput,
  pictureWords,
} from './pictureModel';
import { trackTitle } from './reportMap';

/**
 * **Where a report happened, over Latest**: its map as a picture (`pictureModel`), under the head and the
 * warnings. The whole of it is one link to the report's full map, where things can be pressed one by one;
 * Back comes to this report again, over the list where it was left.
 *
 * It's a picture and no map to move, so a wheel or a finger over it scrolls the page. Its room is kept from
 * the start, and it's drawn once, when everything on it is known: a lake drawn before its hazards came would
 * look clear (D3). One that can't be drawn leaves the link.
 */

/** What it draws besides the lake's hazards; `undefined` while that's being read. */
export type PictureDrawn = Omit<PictureInput, 'hazards' | 'width' | 'height' | 'water'> & {
  /** Whose track it is. The watch that drew it is in the head, just over this. */
  trackKey: Pick<MapTrackKey, 'title'> | null;
  /** The put-in was kept back, so the line stops short at both ends (D58). */
  trackClipped?: boolean;
};

export interface ReportPictureProps {
  reportId: string;
  /** The lake's name, as a sentence has it. */
  lake: string;
  /** The page it's open over, which its full map's Back then names: "Latest". */
  over: string;
  /** Its outline: `undefined` while it's read, `null` for a lake with nothing to draw. */
  water: PictureInput['water'] | null | undefined;
  drawn: PictureDrawn | undefined;
  /** Told `true` while it's the link alone: then the page has no map to number a photo or a reading by. */
  onAlone?: (alone: boolean) => void;
}

/** Still not all read by now, it's the link alone: room held for what may never come is only a gap. */
export const PICTURE_WAIT_MS = 10_000;

/** In its room with no signal. What's drawn stays drawn: this is for what hadn't come yet. */
export const NO_SIGNAL = 'No connection. The map will be here when you’re back online.';

/** With the lake's own hazards: the same read its page and its map draw from. */
export function ReportPicture({
  waterBodyId,
  ...props
}: ReportPictureProps & { waterBodyId: string }) {
  return (
    <ReadBoundary resetKey={props.reportId} fallback={() => <PictureLink {...props} />}>
      <WithHazards waterBodyId={waterBodyId} {...props} />
    </ReadBoundary>
  );
}

function WithHazards({ waterBodyId, ...props }: ReportPictureProps & { waterBodyId: string }) {
  const hazards = useQuery(api.hazards.listForBody, {
    waterBodyId: waterBodyId as Id<'waterBodies'>,
  });
  const { status } = useConnection();
  return <ReportPictureView {...props} hazards={hazards} offline={status === 'offline'} />;
}

/** Which day's hazards are on it: they're read now, whatever day the report is from. */
export const HAZARDS_NOW = 'Hazards known now';

/** Whose outline that is (D6): the full map it leads to has the whole line, and its link. */
const OUTLINE_CREDIT = '© OpenStreetMap';

/** Edge to edge of the card, in the block its page gives it. */
const BLOCK =
  'group relative block border-0 border-b border-solid border-line no-underline outline-none';
const CUE =
  'text-assist text-fg2 underline decoration-line2 underline-offset-[3px] group-hover:text-fg group-hover:decoration-fg group-focus-visible:text-fg';

function useAlone(alone: boolean, onAlone: ReportPictureProps['onAlone']) {
  useEffect(() => {
    if (!alone) return;
    onAlone?.(true);
    return () => onAlone?.(false);
  }, [alone, onAlone]);
}

function PictureLink({
  reportId,
  over,
  lake,
  onAlone,
}: Pick<ReportPictureProps, 'reportId' | 'over' | 'lake' | 'onAlone'>) {
  useAlone(true, onAlone);
  return (
    <ToFullMap reportId={reportId} over={over} label={`${OPEN_MAP} of ${lake}`}>
      <span className="flex min-h-11 items-center px-(--card-pad)">
        <span className={CUE}>{OPEN_MAP}</span>
      </span>
    </ToFullMap>
  );
}

/** The history entry a full map was last gone to from. */
let leftAt: string | null = null;

/** Back from the full map, focus is on the picture that led to it, so Tab goes on from there. */
function useBackFromMap() {
  const ref = useRef<HTMLAnchorElement>(null);
  const entry = useEntryKey();
  const cameTo = useRef(entry);
  useLayoutEffect(() => {
    const back = leftAt === cameTo.current;
    leftAt = null;
    const link = ref.current;
    const active = document.activeElement;
    // Nobody has gone on to anything else: focus is on the page, or on the card as it opened.
    if (back && link && (active === null || active.contains(link)))
      link.focus({ preventScroll: true });
  }, []);
  const onClick = () => {
    leftAt = entry;
  };
  return { ref, onClick };
}

function ToFullMap({
  reportId,
  over,
  label,
  children,
}: {
  reportId: string;
  over: string;
  label: string;
  children: ReactNode;
}) {
  const back = useBackFromMap();
  const state = usePictureLinkState(over);
  return (
    <Link
      {...back}
      to="/report/$id"
      params={{ id: reportId }}
      state={state}
      aria-label={label}
      data-attr="report-picture"
      data-slot="report-picture"
      // A drag over it is nobody's: a mouse's would pick the link up.
      draggable={false}
      className={BLOCK}
    >
      {children}
      {/* Focus, inside and over the map: outside it, the card would cut the ring off at both sides. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden border-2 border-solid border-fg group-focus-visible:block"
      />
    </Link>
  );
}

/** The width and height of what the picture is drawn in, and as it changes. */
function useBox() {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () =>
      setBox((was) => {
        const { clientWidth: width, clientHeight: height } = el;
        return was?.width === width && was.height === height ? was : { width, height };
      });
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, box };
}

/** Props only, for a story: `hazards` is the lake's, `undefined` while they're read; `offline`, with no signal. */
export function ReportPictureView({
  reportId,
  over,
  lake,
  water,
  drawn,
  hazards,
  offline = false,
  onAlone,
}: ReportPictureProps & { hazards: PictureInput['hazards'] | undefined; offline?: boolean }) {
  const { ref, box } = useBox();
  const picture = useMemo(
    () =>
      water && drawn && hazards && box && box.width > 0
        ? drawPicture({ ...drawn, water, hazards, ...box })
        : null,
    [water, drawn, hazards, box],
  );
  const reading = water === undefined || drawn === undefined || hazards === undefined;
  const [late, setLate] = useState(false);
  // No signal isn't a slow answer: it comes once there's one, so the wait starts again from there.
  const noSignal = reading && offline && water !== null && !late;
  useEffect(() => {
    if (!reading || noSignal) return;
    const timer = setTimeout(() => setLate(true), PICTURE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [reading, noSignal]);
  useAlone(noSignal, onAlone);
  if (water === null || late)
    return (
      <PictureLink reportId={reportId} over={over} lake={lake} {...(onAlone ? { onAlone } : {})} />
    );

  const waiting = picture !== null ? null : noSignal ? NO_SIGNAL : LOADING_MAP;
  const trackKey = picture?.track ? (drawn?.trackKey ?? null) : null;
  const clipped = drawn?.trackClipped === true;
  const foot = picture && footLine(picture);
  const none = picture && noneLine(picture);
  return (
    <ToFullMap
      reportId={reportId}
      over={over}
      label={
        picture === null
          ? `${OPEN_MAP} of ${lake}. ${waiting}`
          : pictureWords(lake, picture, {
              trackTitle:
                trackKey &&
                (clipped ? `${trackKey.title} with its start and end hidden` : trackKey.title),
            })
      }
    >
      {/* All of it is in the link's name: on its own, a mark in here would be heard again. */}
      <span
        ref={ref}
        aria-hidden="true"
        data-slot="report-picture-map"
        className="relative block h-[13rem] overflow-hidden bg-map-earth max-md:h-[10.5rem]"
        style={{ '--map-ground': 'var(--map-earth)' } as CSSProperties}
      >
        {waiting !== null && (
          <span
            data-slot="report-picture-waiting"
            className="absolute inset-0 flex items-center justify-center px-(--card-pad) text-center text-assist leading-snug text-balance text-fg1"
          >
            {waiting}
          </span>
        )}
        {picture && box && <Drawing picture={picture} {...box} />}
        {foot && (
          <span
            data-slot="report-picture-foot"
            className="absolute inset-x-0 bottom-0 truncate bg-map-earth/85 px-(--card-pad) py-(--space-0_5) text-assist text-fg1"
          >
            {foot}
          </span>
        )}
      </span>
      {/* Room for two lines from the start: a long name takes the second. */}
      <span
        aria-hidden="true"
        data-slot="report-picture-key"
        className="flex min-h-[2.625rem] flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1) px-(--card-pad) py-(--space-1_5) text-[0.625rem] leading-none text-fg3"
      >
        {trackKey !== null && (
          <TrackKey
            // The page says why, but far below: here the line would pass for the whole skate.
            title={trackTitle(trackKey.title, clipped)}
            className="p-0"
          />
        )}
        {/* Not the report's day's. With none known, the line below is what's said (D3). */}
        {picture !== null && picture.shown + picture.outside > 0 && (
          <span className="text-fg2">{HAZARDS_NOW}</span>
        )}
        {picture?.partOfLake && <span className="text-fg2">{PART_OF_LAKE}</span>}
        {picture !== null && <span className="ms-auto">{OUTLINE_CREDIT}</span>}
        {none && (
          <span data-slot="report-picture-none" className="basis-full text-assist text-fg1">
            <KeptWhole>
              <Sentences>{none}</Sentences>
            </KeptWhole>
          </span>
        )}
      </span>
    </ToFullMap>
  );
}

const FILL: Record<HazardTone, string> = {
  danger: 'fill-bad stroke-bad',
  healing: 'fill-warn stroke-warn',
  passage: 'fill-acc stroke-acc',
  dicey: 'fill-warn stroke-warn',
};
/** The footprint's edge, as the lake's map draws it. */
const EDGE = 1.4;

function Drawing({ picture, width, height }: { picture: Picture; width: number; height: number }) {
  return (
    <>
      <svg aria-hidden="true" width={width} height={height} className="absolute top-0 left-0 block">
        <path
          data-slot="picture-water"
          d={picture.water}
          fillRule="evenodd"
          fill="var(--depth-0)"
          stroke="var(--depth-0-index)"
          strokeWidth={1}
        />
        {picture.track !== null && (
          <path
            data-slot="picture-track"
            d={picture.track}
            fill="none"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-acc"
          />
        )}
        {/* Quiet, and under every hazard, as the lake's map has it: a fact about the place, and no warning. */}
        {picture.features.paths.map((path) => (
          <path
            key={path}
            data-slot="picture-feature"
            d={path}
            fillRule="evenodd"
            fillOpacity={0.22}
            strokeWidth={EDGE}
            strokeDasharray={`${4 * EDGE} ${2 * EDGE}`}
            className="fill-fg3 stroke-fg3"
          />
        ))}
        {picture.footprints.map(({ id, path, tone, opacity, provisional }) => (
          <path
            key={id}
            data-slot="picture-footprint"
            d={path}
            fillRule="evenodd"
            fillOpacity={opacity}
            strokeWidth={EDGE}
            {...(provisional
              ? { strokeDasharray: PROVISIONAL_DASH_ARRAY.map((d) => d * EDGE).join(' ') }
              : {})}
            className={FILL[tone]}
          />
        ))}
      </svg>
      {/* Photos and then readings, under every hazard, as on the lake's map. */}
      {picture.photos.map(({ n, x, y, under }) => (
        <Mark key={n} x={x} y={y}>
          <PhotoPin n={n} stacked={under > 0} />
        </Mark>
      ))}
      <ReadingMarks {...picture.readings} />
      {picture.hazards.map(({ id, x, y, ...mark }) => (
        <Mark key={id} x={x} y={y}>
          <HazardMark {...mark} />
        </Mark>
      ))}
    </>
  );
}

/** A mark with its middle on the spot. */
function Mark({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <span
      className="absolute top-0 left-0 block"
      style={{ transform: `translate(${x - MARK_BOX / 2}px, ${y - MARK_BOX / 2}px)` }}
    >
      {children}
    </span>
  );
}
