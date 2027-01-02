import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faChevronLeft,
  faChevronRight,
  faSpinnerThird,
  faXmark,
} from '@fortawesome/sharp-regular-svg-icons';
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { BackLayerScope, useBackToClose } from '@/lib/useBackToClose';
import { cn } from '@/lib/utils';

import { PersonName } from '../PersonName';
import { Button } from './button';
import { FADE } from './dialog';
import { useDoublePress } from './double-press';
import { PhotoPin } from './map-marks';
import { OverlayRoot } from './overlay-nesting';
import {
  type Box,
  dragAxis,
  fitted,
  inBounds,
  type PhotoView,
  type Point,
  swipeCloses,
  swipeStep,
  TAP_ZOOM,
  WHOLE,
  zoomAbout,
} from './photoGestures';

/**
 * **Photos** (`PhotoGrid`, `PhotoViewer`): a card's thumbnails, and the one viewer they open. Every
 * photo is the caller's: the viewer shows what the card was already given, in the card's order, and
 * asks for nothing else.
 *
 * - **On Base UI's Dialog**, so the focus trap, the inert page and Esc are its own. It draws its own
 *   ground instead of a scrim: opened from a card that is itself a dialog, Base UI draws none.
 * - **Near black in both themes**, a photo's ground: the theme's ink in light, its page in dark. The
 *   two inks (`--ink`, `--ground`) are set once here; every mark inside is one of them.
 * - **The photo is always whole.** It fits the room between the bars, on its side or upright, and
 *   its thumbnail holds that room until it arrives.
 * - **Moves** by the two buttons, ← and → (Home and End), or a swipe; it stops at the ends.
 * - **Zooms** by a pinch, a double tap, or a trackpad's pinch, and pans while zoomed. `touch-none`
 *   keeps every one of those from reaching the page.
 * - **Closes** by the ×, Esc, a press beside the photo, or a swipe down while the photo is whole.
 *   Back too, on a laptop as on a phone. A double press closes it and no more (`double-press`).
 * - **The gestures write styles straight to the elements**: a drag renders nothing, and what React
 *   knows is only which photo this is.
 * - Names and captions: never autocaptured (`ph-no-capture`, D240).
 */

export interface ViewerPhoto {
  id: string;
  /** The small copy: on the page already, so it stands in at once. */
  thumb: string;
  /** The full photo's address; absent while it's being fetched. */
  src?: string | undefined;
  caption?: string | undefined;
  /** Who took it. */
  by?: string | undefined;
  /** Where: which lake, when the photos in one viewer are of several, or what it's near. */
  place?: string | undefined;
  /** Its number on the map beside it: on its thumbnail as it is on its pin, and said in the viewer. */
  pin?: number | undefined;
  /** The caller's own control for this photo (a flag), beside the ×. It wears `PHOTO_CONTROL`. */
  action?: ReactNode;
}

/** A photo's name where it can't be seen: its caption, or its number. */
function photoName(photo: ViewerPhoto, index: number): string {
  return photo.caption ?? `Photo ${index + 1}`;
}

export function PhotoGrid({
  photos,
  onOpen,
  className,
  'data-attr': attr,
}: {
  photos: readonly ViewerPhoto[];
  /** The thumbnail pressed, and its button: the viewer hands focus back to it. */
  onOpen: (index: number, opener: HTMLElement) => void;
  className?: string;
  'data-attr'?: string;
}) {
  return (
    <ol
      data-slot="photo-grid"
      className={cn(
        // Two or more across at any card's width, each big enough to tell what it's of.
        'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-(--space-1_5) p-0',
        className,
      )}
    >
      {photos.map((photo, i) => (
        <li key={photo.id} className="aspect-4/3">
          <PhotoThumbButton
            photo={photo}
            index={i}
            count={photos.length}
            onOpen={onOpen}
            attr={attr}
          />
        </li>
      ))}
    </ol>
  );
}

/** One thumbnail, filling the box it's put in. */
export function PhotoThumbButton({
  photo,
  index,
  count,
  onOpen,
  attr,
}: {
  photo: ViewerPhoto;
  index: number;
  count: number;
  onOpen: (index: number, opener: HTMLElement) => void;
  attr?: string | undefined;
}) {
  const counted = count > 1 ? `Open photo ${index + 1} of ${count}` : 'Open photo';
  const which = photo.pin === undefined ? counted : `${counted}, number ${photo.pin} on the map`;
  return (
    <button
      type="button"
      data-slot="photo-thumb-button"
      data-attr={attr}
      aria-label={photo.caption ? `${which}: ${photo.caption}` : which}
      onClick={(event) => onOpen(index, event.currentTarget)}
      className={cn(
        // The caption is in the label: a person's words, as on the card around it.
        'ph-no-capture relative block size-full cursor-zoom-in border border-solid border-line bg-raise p-0 outline-none',
        'transition-[border-color] duration-(--duration-fast) hover:border-fg2 focus-visible:shadow-focus',
      )}
    >
      <img src={photo.thumb} alt="" draggable={false} className="block size-full object-cover" />
      {photo.pin !== undefined && (
        <PhotoPin
          n={photo.pin}
          className="pointer-events-none absolute top-0 left-0 [--map-ground:var(--bg)]"
        />
      )}
    </button>
  );
}

export interface PhotoViewerProps {
  photos: readonly ViewerPhoto[];
  /** The photo open, or `null` while the viewer is closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Where focus goes on close. Safari doesn't focus a pressed button, so Base UI can't know. */
  returnFocus: () => HTMLElement | null;
}

export function PhotoViewer({
  photos: given,
  index,
  onIndexChange,
  onClose,
  returnFocus,
}: PhotoViewerProps) {
  const open = index !== null && given.length > 0;
  // What it closed on stays put while it fades, though whoever opened it has let go of the photos.
  const last = useRef({ photos: given, index: 0 });
  if (open) last.current = { photos: given, index };
  const { photos } = last.current;
  const at = Math.min(last.current.index, photos.length - 1);
  // At every width: on a laptop too, Back is expected to put away a photo over the whole page.
  const layer = useBackToClose({ open, onClose, enabled: true });
  const root = useDoublePress({ open });
  const go = (to: number) => {
    const next = Math.min(Math.max(to, 0), photos.length - 1);
    if (next !== at) onIndexChange(next);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // React sends keys up from a dialog opened in here too, and an arrow in its words or its choices is its.
    if (!event.currentTarget.contains(event.target as Node)) return;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: photos.length - 1 }[
      event.key
    ];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    go(to);
  };
  return (
    <BackLayerScope layer={layer}>
      <OverlayRoot kind="viewer">
        <DialogPrimitive.Root {...root} onOpenChange={(next) => !next && onClose()}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Popup
              data-slot="photo-viewer"
              finalFocus={() => returnFocus() ?? true}
              // On the popup itself: it's what holds the focus when a finger opened it.
              onKeyDown={onKeyDown}
              className={cn(
                'ph-no-capture fixed inset-0 z-(--z-viewer) touch-none overscroll-none outline-none data-open:pointer-events-auto',
                '[--ground:var(--fg)] [--ink:var(--bg)] dark:[--ground:var(--bg)] dark:[--ink:var(--fg)]',
                'bg-(--ground) font-(family-name:--family-sans) text-(--ink) [color-scheme:dark]',
                FADE,
              )}
            >
              {photos.length > 0 && <Viewer photos={photos} at={at} go={go} onClose={onClose} />}
            </DialogPrimitive.Popup>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      </OverlayRoot>
    </BackLayerScope>
  );
}

/** The one look of the viewer's own buttons: the bare icon, in the viewer's ink, a finger's size. */
export const PHOTO_CONTROL =
  'size-11 text-(--ink) lit:bg-(--ink)/15 lit:text-(--ink) pressed:bg-(--ink)/25 data-disabled:text-(--ink)/35';

/**
 * A press that ends here never reaches what the viewer was opened from. React sends events up
 * through a portal to the card behind, and a phone's card is a sheet that a swipe down puts away.
 */
const hold = (event: SyntheticEvent) => event.stopPropagation();

function Viewer({
  photos,
  at,
  go,
  onClose,
}: {
  photos: readonly ViewerPhoto[];
  at: number;
  /** To that photo, or the nearest there is. */
  go: (to: number) => void;
  onClose: () => void;
}) {
  const photo = photos[at] as ViewerPhoto;
  const many = photos.length > 1;
  const stage = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const { zoomed, handlers } = useGestures({ stage, track, at, count: photos.length, go, onClose });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a press on its bare ground closes it, as the × and Esc do.
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
    <div
      data-slot="photo-viewer-face"
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
      onPointerDown={hold}
      onPointerMove={hold}
      onPointerUp={hold}
      onPointerCancel={hold}
      onTouchStart={hold}
      onTouchMove={hold}
      onTouchEnd={hold}
      onTouchCancel={hold}
      className={cn(
        'grid size-full items-center',
        // A phone upright: the photo has the whole width, and the buttons sit by the thumb.
        'grid-cols-[minmax(0,1fr)_auto_auto] grid-rows-[auto_minmax(0,1fr)_auto]',
        '[grid-template-areas:"count_close_close"_"stage_stage_stage"_"about_prev_next"]',
        // Wider: a button on each side of the photo, in columns of one width, a button's and its margins'. So
        // the photo is in the middle, however many buttons stand beside the × and with no arrows at all.
        'md:grid-cols-[3.25rem_minmax(0,1fr)_3.25rem] md:[grid-template-areas:"count_count_close"_"prev_stage_next"_"about_about_about"]',
        // A phone on its side: no bar over the photo, its height is all there is.
        '[@media(max-height:30rem)]:grid-cols-[auto_minmax(0,1fr)_auto] [@media(max-height:30rem)]:grid-rows-[auto_minmax(0,1fr)_auto]',
        '[@media(max-height:30rem)]:[grid-template-areas:"count_stage_close"_"prev_stage_next"_"about_about_about"]',
      )}
    >
      <DialogPrimitive.Title
        aria-live="polite"
        className="m-0 px-(--space-4) font-(family-name:--family-mono) text-assist leading-none font-medium whitespace-nowrap [grid-area:count]"
      >
        <span className={cn(many && 'sr-only')}>Photo</span>
        {many && ` ${at + 1} of ${photos.length}`}
      </DialogPrimitive.Title>
      {/* The × is first for the keyboard, and in the corner: whatever else there is sits beside it. */}
      <div className="m-(--space-1) flex flex-row-reverse gap-(--space-1) self-start justify-self-end [grid-area:close] [@media(max-height:30rem)]:flex-col">
        <Button
          variant="bare"
          size="icon"
          aria-label="Close photo"
          data-attr="photo-close"
          onClick={onClose}
          className={PHOTO_CONTROL}
        >
          <FontAwesomeIcon icon={faXmark} aria-hidden="true" className="h-5" />
        </Button>
        {photo.action !== undefined && <Fragment key={photo.id}>{photo.action}</Fragment>}
      </div>
      {many && (
        <Button
          variant="bare"
          size="icon"
          aria-label="Previous photo"
          data-attr="photo-previous"
          disabled={at === 0}
          focusableWhenDisabled
          onClick={() => go(at - 1)}
          className={cn(PHOTO_CONTROL, 'm-(--space-1) [grid-area:prev]')}
        >
          <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" className="h-5" />
        </Button>
      )}
      <div
        ref={stage}
        data-slot="photo-viewer-stage"
        data-zoomed={zoomed ? '' : undefined}
        {...handlers}
        className="group/stage relative size-full touch-none overflow-hidden select-none [grid-area:stage] data-zoomed:cursor-grab data-dragging:data-zoomed:cursor-grabbing"
      >
        <div
          ref={track}
          data-slot="photo-viewer-track"
          className="absolute inset-0 transition-transform duration-(--duration-base) ease-standard group-data-dragging/stage:transition-none"
        >
          {photos.map((each, i) =>
            // This one and the two beside it, which is all that's loaded ahead.
            Math.abs(i - at) > 1 ? null : (
              <Slide
                key={each.id}
                photo={each}
                name={photoName(each, i)}
                place={i}
                current={i === at}
              />
            ),
          )}
        </div>
      </div>
      {many && (
        <Button
          variant="bare"
          size="icon"
          aria-label="Next photo"
          data-attr="photo-next"
          disabled={at === photos.length - 1}
          focusableWhenDisabled
          onClick={() => go(at + 1)}
          className={cn(PHOTO_CONTROL, 'm-(--space-1) [grid-area:next]')}
        >
          <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="h-5" />
        </Button>
      )}
      <About photo={photo} captioned={photos.some((p) => p.caption !== undefined)} />
    </div>
  );
}

/**
 * What the photo is of, and whose. One height for every photo in the set, so the photo doesn't
 * change size from one to the next; a caption that needs more scrolls.
 */
function About({ photo, captioned }: { photo: ViewerPhoto; captioned: boolean }) {
  const { by, place, pin } = photo;
  const credit = by !== undefined || place !== undefined || pin !== undefined;
  return (
    <DialogPrimitive.Description
      render={<div />}
      data-slot="photo-viewer-about"
      className={cn(
        'flex touch-pan-y flex-col gap-(--space-1) overflow-y-auto overscroll-contain px-(--space-4) py-(--space-2) [grid-area:about] md:items-center md:text-center',
        captioned ? 'h-20 [@media(max-height:30rem)]:h-14' : 'h-14 [@media(max-height:30rem)]:h-10',
      )}
    >
      {/* `m-auto` centers what fits and lets what doesn't scroll from its first line. */}
      <span className="my-auto flex min-w-0 max-w-[45rem] flex-col gap-(--space-1)">
        {photo.caption !== undefined && (
          <span className="text-body leading-snug wrap-anywhere">{photo.caption}</span>
        )}
        {credit && (
          <span className="text-assist leading-snug wrap-anywhere text-(--ink)/75">
            {by !== undefined && (
              <>
                Photo by <PersonName>{by}</PersonName>
              </>
            )}
            {by !== undefined && place !== undefined && ' · '}
            {place}
            {(by !== undefined || place !== undefined) && pin !== undefined && ' · '}
            {pin !== undefined && (
              <span className="whitespace-nowrap">Number {pin} on the map</span>
            )}
          </span>
        )}
      </span>
    </DialogPrimitive.Description>
  );
}

/** One photo in its place on the track: the thumbnail until the photo is in, or words if it isn't. */
function Slide({
  photo,
  name,
  place,
  current,
}: {
  photo: ViewerPhoto;
  name: string;
  place: number;
  current: boolean;
}) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const { src } = photo;
  return (
    <div
      data-slot="photo-viewer-slide"
      data-current={current ? '' : undefined}
      data-state={state}
      inert={!current}
      className="absolute inset-y-0 w-full"
      style={{ left: `${place * 100}%` }}
    >
      <div
        role="img"
        aria-label={name}
        data-slot="photo-viewer-photo"
        className="absolute inset-0 transition-transform duration-(--duration-base) ease-standard will-change-transform group-data-dragging/stage:transition-none"
      >
        <img
          src={photo.thumb}
          alt=""
          draggable={false}
          className={cn(
            'absolute inset-0 size-full object-contain',
            state === 'loaded' && 'invisible',
          )}
        />
        {src !== undefined && state !== 'failed' && (
          <img
            key={`${src}#${attempt}`}
            src={src}
            alt=""
            draggable={false}
            decoding="async"
            fetchPriority={current ? 'high' : 'low'}
            onLoad={() => setState('loaded')}
            onError={() => setState('failed')}
            className={cn(
              'absolute inset-0 size-full object-contain',
              // Unseen until it's whole: a half-drawn photo over its thumbnail reads as a fault.
              state !== 'loaded' && 'opacity-0',
            )}
          />
        )}
      </div>
      {state === 'loading' && (
        <span
          role="status"
          className="pointer-events-none absolute right-(--space-3) bottom-(--space-3) opacity-100 transition-opacity delay-300 duration-(--duration-base) starting:opacity-0"
        >
          <span className="grid size-8 place-items-center rounded-full bg-(--ground)/75">
            <FontAwesomeIcon
              icon={faSpinnerThird}
              aria-hidden="true"
              className="h-4 motion-safe:animate-spin"
            />
          </span>
          <span className="sr-only">Loading the full photo</span>
        </span>
      )}
      {state === 'failed' && (
        <div
          role="alert"
          data-slot="photo-viewer-failed"
          className="absolute inset-x-(--space-4) bottom-(--space-4) mx-auto flex max-w-[24rem] flex-col items-center gap-(--space-3) bg-(--ground)/90 px-(--space-4) py-(--space-3) text-center"
        >
          <p className="m-0 text-body leading-snug text-pretty">
            The full photo didn’t load. Check your connection and try again.
          </p>
          <Button
            size="sm"
            data-attr="photo-retry"
            onClick={(event) => {
              // This button goes; the viewer takes the focus it had, so the keys still work.
              event.currentTarget
                .closest<HTMLElement>('[data-slot="photo-viewer"]')
                ?.focus({ preventScroll: true });
              setAttempt((n) => n + 1);
              setState('loading');
            }}
            className="text-(--ink) inset-ring-(--ink)/50 lit:bg-(--ink)/15 lit:text-(--ink) pressed:bg-(--ink)/25"
          >
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

/** What the fingers on the stage are doing. `spent`: over with, until they all lift. */
type Doing = 'idle' | 'pending' | 'across' | 'down' | 'pan' | 'pinch' | 'spent';

/** Two taps this close, in ms and px, are one double tap. */
const DOUBLE_MS = 320;
const DOUBLE_PX = 40;

/**
 * The stage's gestures, on pointer events: one finger swipes the track across, or pulls the photo
 * down to close; while zoomed it pans. Two fingers pinch. A mouse pans a zoomed photo, and
 * otherwise uses the buttons. Taps are read from `click`, which no drag of a finger ends in and which
 * lands before the viewer goes, so a press that closes it can't fall through to the page.
 */
function useGestures({
  stage,
  track,
  at,
  count,
  go,
  onClose,
}: {
  stage: RefObject<HTMLDivElement | null>;
  track: RefObject<HTMLDivElement | null>;
  at: number;
  count: number;
  go: (to: number) => void;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const g = useRef({
    doing: 'idle' as Doing,
    fingers: new Map<number, Point>(),
    /** The view shown, and the view the gesture began from. */
    view: WHOLE as PhotoView,
    from: WHOLE as PhotoView,
    start: { x: 0, y: 0 },
    startedAt: 0,
    spread: 1,
    /** The last press turned into a drag, so the click that may follow isn't a tap. */
    dragged: false,
    tap: { x: 0, y: 0, at: Number.NEGATIVE_INFINITY },
  }).current;

  const photoEl = () =>
    track.current?.querySelector<HTMLElement>('[data-current] [data-slot="photo-viewer-photo"]') ??
    null;
  const stageBox = (): Box => ({
    width: stage.current?.clientWidth ?? 0,
    height: stage.current?.clientHeight ?? 0,
  });
  const photoBox = (): Box => {
    const img = [...(photoEl()?.querySelectorAll('img') ?? [])].find((el) => el.naturalWidth > 0);
    return fitted({ width: img?.naturalWidth ?? 0, height: img?.naturalHeight ?? 0 }, stageBox());
  };
  /** Where a point on the screen is, from the stage's center. */
  const fromCenter = (point: Point): Point => {
    const box = stage.current?.getBoundingClientRect();
    if (box === undefined) return point;
    return { x: point.x - box.left - box.width / 2, y: point.y - box.top - box.height / 2 };
  };
  const slideTo = (dx: number) => {
    if (track.current) track.current.style.transform = `translateX(calc(${-at * 100}% + ${dx}px))`;
  };
  const show = (view: PhotoView) => {
    g.view = view;
    const el = photoEl();
    if (el) el.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    setZoomed(view.scale > 1);
  };
  const zoom = (view: PhotoView) => show(inBounds(view, photoBox(), stageBox()));
  const dragging = (on: boolean) => stage.current?.toggleAttribute('data-dragging', on);

  // Each photo starts whole, and the one left behind is whole again when it's come back to.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the photo changing, and nothing else.
  useLayoutEffect(() => {
    for (const el of track.current?.querySelectorAll<HTMLElement>(
      '[data-slot="photo-viewer-photo"]',
    ) ?? []) {
      el.style.transform = '';
    }
    show(WHOLE);
    slideTo(0);
  }, [at]);

  const latest = useRef({ zoom, fromCenter });
  latest.current = { zoom, fromCenter };
  useEffect(() => {
    const el = stage.current;
    if (el === null) return;
    // React listens for wheels passively, and only an active listener keeps a trackpad's pinch
    // (a wheel with ctrl held) from zooming the page.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = latest.current.fromCenter({ x: event.clientX, y: event.clientY });
      if (event.ctrlKey) {
        latest.current.zoom(zoomAbout(g.view, g.view.scale * Math.exp(-event.deltaY / 100), point));
      } else if (g.view.scale > 1) {
        latest.current.zoom({
          ...g.view,
          x: g.view.x - event.deltaX,
          y: g.view.y - event.deltaY,
        });
      }
    };
    // Safari's own pinch, on a trackpad.
    const onGesture = (event: Event) => event.preventDefault();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGesture);
    // Turned on its side, the photo fits another way: start again from whole.
    const observer = new ResizeObserver(() => latest.current.zoom(WHOLE));
    observer.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGesture);
      observer.disconnect();
    };
  }, [stage, g]);

  /** Starts, or starts again, from the fingers now down and the view now shown. */
  const begin = (now: number) => {
    const [a, b] = [...g.fingers.values()];
    g.from = g.view;
    g.startedAt = now;
    if (a !== undefined && b !== undefined) {
      g.doing = 'pinch';
      g.start = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.spread = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    } else if (a !== undefined) {
      g.doing = 'pending';
      g.start = a;
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    if (g.fingers.size === 0) g.dragged = false;
    if (g.fingers.size >= 2) return;
    // A finger is held to where it landed by the browser; a mouse has to be, or a pan ends at the edge.
    if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture?.(event.pointerId);
    g.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (g.fingers.size === 2) {
      // A second finger turns a swipe into a pinch: the photo comes back to its place first.
      g.dragged = true;
      slideTo(0);
      if (g.doing === 'down') show(g.from);
      dragging(true);
    }
    begin(event.timeStamp);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!g.fingers.has(event.pointerId)) return;
    g.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (g.doing === 'pinch') {
      const [a, b] = [...g.fingers.values()] as [Point, Point];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const spread = Math.hypot(a.x - b.x, a.y - b.y);
      zoom(
        zoomAbout(g.from, (g.from.scale * spread) / g.spread, fromCenter(g.start), fromCenter(mid)),
      );
      return;
    }
    const dx = event.clientX - g.start.x;
    const dy = event.clientY - g.start.y;
    if (g.doing === 'pending') {
      const axis = dragAxis(dx, dy);
      if (axis === null) return;
      g.dragged = true;
      // Whole, a mouse has nothing to drag: it has the buttons, and the wheel.
      if (g.view.scale > 1) g.doing = 'pan';
      else g.doing = event.pointerType === 'mouse' ? 'spent' : axis;
      dragging(g.doing !== 'spent');
    }
    if (g.doing === 'pan') zoom({ ...g.from, x: g.from.x + dx, y: g.from.y + dy });
    if (g.doing === 'across') {
      // Past the first or the last there's nothing: it gives a little, and comes back.
      const end = (dx > 0 && at === 0) || (dx < 0 && at === count - 1);
      slideTo(end ? dx / 4 : dx);
    }
    if (g.doing === 'down') show({ scale: 1, x: 0, y: dy > 0 ? dy : dy / 4 });
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!g.fingers.delete(event.pointerId)) return;
    if (g.fingers.size > 0) {
      // One finger of a pinch lifted: the other goes on panning, if there's anything to pan.
      begin(event.timeStamp);
      g.doing = g.view.scale > 1 ? 'pan' : 'spent';
      return;
    }
    const doing = g.doing;
    g.doing = 'idle';
    dragging(false);
    const kept = event.type !== 'pointercancel';
    const ms = event.timeStamp - g.startedAt;
    if (doing === 'across') {
      const step = kept
        ? swipeStep(event.clientX - g.start.x, ms, stage.current?.clientWidth ?? 0)
        : 0;
      const to = at + step;
      if (step !== 0 && to >= 0 && to < count) go(to);
      else slideTo(0);
    } else if (doing === 'down') {
      if (kept && swipeCloses(event.clientY - g.start.y, ms)) onClose();
      else show(WHOLE);
    }
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (g.dragged || (event.target as Element).closest('button')) return;
    const point = { x: event.clientX, y: event.clientY };
    const center = fromCenter(point);
    const box = photoBox();
    const { scale, x, y } = g.view;
    const onPhoto =
      Math.abs(center.x - x) <= (box.width * scale) / 2 &&
      Math.abs(center.y - y) <= (box.height * scale) / 2;
    if (!onPhoto) {
      onClose();
      return;
    }
    const again =
      event.timeStamp - g.tap.at < DOUBLE_MS &&
      Math.hypot(point.x - g.tap.x, point.y - g.tap.y) < DOUBLE_PX;
    g.tap = { ...point, at: again ? Number.NEGATIVE_INFINITY : event.timeStamp };
    if (again) zoom(scale > 1 ? WHOLE : zoomAbout(g.view, TAP_ZOOM, center));
  };

  return {
    zoomed,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onClick,
    },
  };
}
