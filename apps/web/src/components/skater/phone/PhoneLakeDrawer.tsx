import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { useRouter } from '@tanstack/react-router';
import {
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/kit/button';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { type PhoneDrawerSnap, useChromeStore } from '@/stores/chromeStore';
import {
  DRAWER_SNAP_POINTS,
  Drawer,
  DrawerContent,
  type DrawerForward,
  DrawerTitle,
} from '../../kit/drawer';
import { blockingModalOpen } from '../chrome';
import { useCoverMapFoot } from '../map/mapCover';
import { cardJustClosed } from '../panels/panelNavigation';
import { Carried } from './Carried';

/**
 * A lake on a phone (boards 9.2–9.4): the lake's sidebar inside the kit Drawer over the one region
 * map. It opens at **half**, a drag takes it to **full** (under the top bar) and back, and a swipe
 * down past half closes the lake. At `md` and up it's a pass-through — the sidebar sits in its
 * column as it always has.
 *
 * - **The map stays live** behind it: a non-modal drawer, no scrim, scoped to the page area so it
 *   never covers the top bar or the tab bar. A press on the map is the map's, never a dismissal.
 *   What it covers at half, it tells the map (`useCoverMapFoot`), which frames the lake above it.
 * - **One Esc per screen** (Review 3): full → half → closed, one step per Esc. While something
 *   inside owns Esc (`escapes` false — an action over a tab), the drawer stands aside.
 * - **Keyboard**: the grab bar is drawn, so a focusable toggle sits over it for half ↔ full (a tap
 *   on the bar works it too); Close (the ×) closes the sheet.
 * - **Touch**: at half a finger moves the sheet, wherever it lands; at full the content scrolls, and
 *   a pull down from its top brings the sheet back to half. The content's scroller asks for that
 *   by carrying `data-sheet-scroller`; one that doesn't scrolls at either height.
 * - **One sheet from the first loading block to the lake**, and one lake either way up: the sheet
 *   stays while what it holds changes (`view` says when that's somewhere new, which opens at half),
 *   and the content stays when the phone is turned (`Carried`).
 */
export function PhoneLakeDrawer({
  label,
  escapes,
  onClose,
  view = 'lake',
  children,
}: Omit<PhoneLakeSheetProps, 'carriedRef' | 'titleId'> & { view?: string }) {
  const phone = useIsPhone();
  const sheet = useCarriedSheet(phone, view);
  return (
    <>
      <Carried {...sheet.content}>{children}</Carried>
      {phone && (
        <PhoneLakeSheet
          label={label}
          {...(escapes !== undefined ? { escapes } : {})}
          {...(onClose !== undefined ? { onClose } : {})}
          {...sheet.frame}
        />
      )}
    </>
  );
}

/**
 * The two halves of a sheet whose content is carried into it: `content` for `Carried`, `frame` for
 * `PhoneLakeSheet`, which goes after it so that it measures what has already moved in.
 */
export function useCarriedSheet(phone: boolean, view: string) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const carriedRef = useRef<DrawerForward | null>(null);
  // Somewhere new in the same sheet (the lake's imagery, and back): it opens again.
  const was = useRef(view);
  useLayoutEffect(() => {
    if (was.current === view) return;
    was.current = view;
    useChromeStore.getState().setPhoneDrawerSnap('half');
  }, [view]);

  const onHeard = useCallback((event: SyntheticEvent) => carriedRef.current?.(event), []);
  return {
    content: { to: phone ? slot : undefined, onHeard: phone ? onHeard : undefined },
    frame: { carriedRef, children: <div ref={setSlot} className="contents" /> },
  };
}

export interface PhoneLakeSheetProps {
  /** What the sheet holds (the lake's or bay's name): its accessible title. */
  label: string;
  /** False while something inside owns Esc (an action open over a tab). */
  escapes?: boolean;
  /** What a swipe down, the × and the last Esc do. Without one they go to Explore (`/`). */
  onClose?: () => void;
  /** The title inside that names the sheet, where there is one: its id. */
  titleId?: string | undefined;
  /**
   * This opening of what it holds (`useOpeningName`): come back to, the sheet is as high as it was left.
   * Without one it opens at half every time.
   */
  opening?: string;
  /** Filled with the way to hand the sheet what a finger does in content carried into it. */
  carriedRef?: RefObject<DrawerForward | null>;
  children: ReactNode;
}

/** The store's snap names, as the kit's snap points. */
export const SNAP_POINT: Record<PhoneDrawerSnap, number> = {
  half: DRAWER_SNAP_POINTS[0] as number,
  full: DRAWER_SNAP_POINTS[1] as number,
};

export function snapName(point: unknown): PhoneDrawerSnap {
  return point === SNAP_POINT.full ? 'full' : 'half';
}

/**
 * How tall "half" is, as a fraction of the page area: half of it, or what the sheet's first screen
 * needs to be seen where half is less, which is most phones once a browser's own bars have taken
 * theirs. Never past `HALF_MOST`: the map keeps the rest, or this is just full.
 */
const HALF_MOST = 0.77;
export function halfPoint(height: number, needs: number): number {
  if (!(height > 0)) return SNAP_POINT.half;
  return Math.min(Math.max(SNAP_POINT.half, needs / height), HALF_MOST);
}

/** What a sheet that names no first screen needs, rem: a head, and a row or two under it. */
const FIRST_SCREEN = 19.5;

/**
 * The parts of a sheet's first screen, top to bottom: marked by what's inside (a lake's head, its
 * notices and its tab row carry `data-sheet-first`), so an alert that arrives late makes room for
 * itself.
 */
const FIRST = '[data-sheet-first]';

/** Half of the page area for what the sheet holds: the fraction, and what it comes to in px. */
function useHalf(host: HTMLElement | null, body: RefObject<HTMLElement | null>) {
  const [half, setHalf] = useState({ point: SNAP_POINT.half, px: 0 });
  // Every render: what's inside may have gone from its loading frame to a lake.
  useLayoutEffect(() => {
    if (host === null) return;
    const measure = () => {
      const height = host.clientHeight;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const parts = [...(body.current?.querySelectorAll<HTMLElement>(FIRST) ?? [])];
      const needs =
        parts.length > 0
          ? parts.reduce((sum, el) => sum + el.offsetHeight, (body.current?.offsetTop ?? 0) + 1)
          : FIRST_SCREEN * rem;
      const point = halfPoint(height, needs);
      const px = Math.round(point * height);
      setHalf((was) => (was.point === point && was.px === px ? was : { point, px }));
    };
    measure();
    // A frame later: the answer resizes what's being watched, which a browser reports as an error
    // when it happens inside the watching.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const el of [host, ...(body.current?.querySelectorAll(FIRST) ?? [])]) observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });
  return half;
}

/** How high each opening's sheet stands, this page load. */
const heights = new Map<string, PhoneDrawerSnap>();

/** Close reasons that don't close the sheet: the map is live beside it, and Esc steps the ladder. */
const KEEP_OPEN = new Set<string>(['escape-key', 'outside-press', 'focus-out']);

/** Whether the drawer's open-change closes the sheet: a swipe down past half does; little else. */
export function closesLake(open: boolean, reason: string): boolean {
  return !open && !KEEP_OPEN.has(reason);
}

/** The sheet's own scroller, which only a sheet at full lets a finger scroll. */
const SCROLLER = '[data-sheet-scroller]';

/** The sheet itself. */
const SHEET = '[data-slot="phone-lake-drawer"]';

/** Scrolled past the head's first line: the sheet's bar draws, and says what this is. */
const SCROLLED_PAST = 12;

/**
 * The drawer itself, at any width (stories draw it on a desktop canvas too), around whatever a
 * phone reads over the map: a lake, a report's card.
 *
 * `--sheet-stick` is where a row inside sticks (`top-(--sheet-stick,0px)`): under the sheet's bar,
 * which draws once the content has scrolled so the × never lies over a control. A row inside that
 * leads back (`data-sheet-back`) is that sheet's first, and takes its own taps from edge to edge.
 */
export function PhoneLakeSheet({
  label,
  escapes = true,
  onClose,
  titleId,
  opening,
  carriedRef,
  children,
}: PhoneLakeSheetProps) {
  const router = useRouter();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const snap = useChromeStore((s) => s.phoneDrawerSnap);
  const setSnap = useChromeStore((s) => s.setPhoneDrawerSnap);
  const half = useHalf(host, body);
  useCoverMapFoot(half.px);
  const points = useMemo(() => [half.point, SNAP_POINT.full], [half.point]);

  /** The height it last stood at, from the one it opened at: before there's anything drawn in it. */
  const stood = useRef<PhoneDrawerSnap>('half');
  // Every sheet opens at half: the map keeps the top of the screen until the skater asks for more.
  // One they've come back to is as they left it, and they'd asked for this one.
  useLayoutEffect(() => {
    const left = (opening === undefined ? undefined : heights.get(opening)) ?? 'half';
    stood.current = left;
    useChromeStore.getState().setPhoneDrawerSnap(left);
    if (opening === undefined) return;
    return useChromeStore.subscribe((chrome) => {
      heights.set(opening, chrome.phoneDrawerSnap);
    });
  }, [opening]);

  // Back at half the content is back at its top: a finger can't scroll it there.
  // Only when it comes down there: one just opened may hold a place kept from before a turn.
  useEffect(() => {
    // As it opens, this can still be the height the last sheet was left at.
    if (snap !== useChromeStore.getState().phoneDrawerSnap) return;
    const came = stood.current;
    stood.current = snap;
    if (came !== 'full' || snap !== 'half') return;
    const scroller = body.current?.querySelector<HTMLElement>(SCROLLER);
    if (scroller) scroller.scrollTop = 0;
  }, [snap]);

  const close = useRef(() => {});
  close.current = onClose ?? (() => router.history.push('/'));
  const leavesToExplore = useRef(true);
  leavesToExplore.current = onClose === undefined;

  useEffect(() => {
    if (!escapes) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (blockingModalOpen()) return;
      event.preventDefault();
      if (useChromeStore.getState().phoneDrawerSnap === 'full') setSnap('half');
      // The second half of a double Esc that closed a card over this lake isn't for the lake.
      else if (!leavesToExplore.current || !cardJustClosed()) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [escapes, setSnap]);

  const full = snap === 'full';
  const onScroll = useRef((_event: Event) => {});
  onScroll.current = (event) => {
    const el = event.target as HTMLElement;
    if (!el.matches(SCROLLER)) return;
    const past = el.scrollTop > SCROLLED_PAST;
    setScrolled(past);
    // Scrolled at half without a finger's help (Back to a place further down): a finger couldn't
    // scroll it back there, so the sheet opens to where it can.
    if (past && !full && window.matchMedia('(pointer: coarse)').matches) setSnap('full');
  };
  // Heard from the page's own events: content carried in here is another part of React's tree.
  const setBody = useCallback((node: HTMLDivElement | null) => {
    body.current = node;
    if (node === null) return undefined;
    const heard = (event: Event) => onScroll.current(event);
    node.addEventListener('scroll', heard, true);
    return () => {
      body.current = null;
      node.removeEventListener('scroll', heard, true);
    };
  }, []);

  return (
    <div className="contents">
      {/*
       * The drawer's ground: the page area over the map, passing presses through to it. A layer of
       * its own, over the map's controls and under anything asked over the page: a dialog's scrim
       * covers the sheet with everything else.
       */}
      <div
        ref={setHost}
        data-slot="phone-lake-host"
        className="pointer-events-none absolute inset-0 z-(--z-icard)"
      />
      {host !== null && (
        <Drawer
          open
          ownsAddress
          modal={false}
          snapPoints={points}
          snapPoint={full ? SNAP_POINT.full : half.point}
          onSnapPointChange={(point, details) => {
            // One step at a time, as Esc goes: a flick down from full is a flick to half. The drawer
            // would throw a fast one straight off the page.
            if (point === null && full) details.cancel();
            setSnap(snapName(point));
          }}
          onOpenChange={(next, details) => {
            // The drawer stays open (it's controlled): Esc is the ladder's above, and a press on
            // the map or focus leaving for it is the map's. Only a swipe down closes the sheet.
            if (closesLake(next, details.reason)) return close.current();
            if (next) return;
            // Cancelled, not only ignored: the drawer goes back to its first snap point on any close
            // it's let make, so opening the bell over a lake read at full dropped it to half, its top.
            details.cancel();
            // Esc is let through: the kit's drawer takes the key when the focus is inside it, and
            // the ladder, listening on the window, would never hear it.
            if (details.reason === 'escape-key') details.allowPropagation();
          }}
        >
          <DrawerContent
            container={host}
            scrim={false}
            {...(titleId !== undefined ? { 'aria-labelledby': titleId } : {})}
            {...(carriedRef !== undefined ? { carriedRef } : {})}
            // The sheet itself, so a reader starts at its name and no control is ringed. Never from
            // something in it that already has the focus: a comment being typed as the phone turned.
            initialFocus={() => {
              const inside = body.current?.contains(document.activeElement) === true;
              return inside ? false : (body.current?.closest<HTMLElement>(SHEET) ?? true);
            }}
            data-slot="phone-lake-drawer"
            data-snap={snap}
            data-scrolled={scrolled ? '' : undefined}
            className={cn(
              // The page area is the drawer's whole height (it already sits under the top bar);
              // the sidebar loses its column rule; its body takes touch scrolling back.
              'h-full shadow-sheet [&_[data-slot=lake-sidebar]]:border-r-0',
              '[&_[data-slot=scroll-area-viewport]]:touch-auto [&_[data-sheet-scroller]]:touch-auto',
              // At half a finger moves the sheet: its scroller holds still, so the drag is the
              // sheet's from anywhere on it. A mouse has a wheel, and keeps scrolling.
              'pointer-coarse:data-[snap=half]:[&_[data-sheet-scroller]]:overflow-hidden!',
              '[--sheet-stick:1.625rem]',
              // Over the sheet's bar, with the ×: where to take hold never scrolls away.
              '[&>[data-slot=drawer-grab]]:relative [&>[data-slot=drawer-grab]]:z-2',
              // A sheet that starts with a way back: the bar keeps a strip of its own, and the row
              // under it is all the row's, with the × beside it until the row scrolls away.
              'has-data-sheet-back:[--sheet-strip:1.5rem] not-data-scrolled:has-data-sheet-back:[--sheet-x:1.5rem]',
              'has-data-sheet-back:[&>[data-slot=drawer-grab]]:h-(--sheet-strip)',
            )}
          >
            <DrawerTitle className="sr-only">{label}</DrawerTitle>
            <button
              type="button"
              data-attr="phone-lake-snap"
              aria-label={full ? `Show less of ${label}` : `Show more of ${label}`}
              aria-expanded={full}
              onClick={() => setSnap(full ? 'half' : 'full')}
              // Over the grab bar. A mouse's press passes through, so its drag still drags; a
              // finger's drag is a drag wherever it lands, so its tap can be this button's. At half it
              // reaches down to the lake's first control; at full, to where the tabs stick; over a
              // sheet that starts with a way back, only to that (`--sheet-strip`).
              className="pointer-events-none absolute inset-x-0 top-0 z-2 h-(--space-4_5) rounded-control border-0 bg-transparent p-0 outline-none focus-visible:shadow-focus pointer-coarse:pointer-events-auto pointer-coarse:h-(--sheet-strip,var(--sheet-stick)) pointer-coarse:in-data-[snap=half]:h-(--sheet-strip,2.375rem)"
            />
            <Button
              variant="bare"
              size="icon"
              data-attr="phone-lake-close"
              aria-label={`Close ${label}`}
              onClick={() => close.current()}
              className="absolute top-(--sheet-x,0px) right-(--space-1) z-2 text-fg2 transition-[top] duration-(--duration-fast) ease-standard"
            >
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" className="h-3.25" />
            </Button>
            {/* Under the grab bar and the ×, which stay for as long as the sheet does. */}
            {scrolled && (
              <div
                aria-hidden="true"
                data-slot="phone-sheet-bar"
                className="pointer-events-none absolute inset-x-0 top-0 z-1 flex h-11 items-end bg-bg shadow-[0_1px_0_var(--line)] ps-(--space-5) pe-12 pb-(--space-1_5)"
              >
                <span className="truncate text-row leading-tight font-semibold text-fg">
                  {label}
                </span>
              </div>
            )}
            <div ref={setBody} className="flex min-h-0 flex-1 flex-col">
              {children}
            </div>
          </DrawerContent>
        </Drawer>
      )}
    </div>
  );
}
