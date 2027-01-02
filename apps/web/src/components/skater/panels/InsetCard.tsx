import type { DialogRoot } from '@base-ui/react/dialog';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faLocationDot } from '@fortawesome/sharp-light-svg-icons';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { useChromeStore } from '@/stores/chromeStore';

import { Button } from '../../kit/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../../kit/dialog';
import { Kbd } from '../../kit/kbd';
import { OverlayRoot } from '../../kit/overlay-nesting';
import { Skeleton } from '../../kit/skeleton';
import { blockingModalOpen } from '../chrome';
import { useHoldMap } from '../map/useMapSpec';
import { Carried } from '../phone/Carried';
import { PhoneLakeSheet, useCarriedSheet } from '../phone/PhoneLakeDrawer';
import { useOpeningName } from './openingName';
import {
  escBelongsElsewhere,
  type FocusReturn,
  restoreFocus,
  useSteppedOn,
} from './panelNavigation';

/**
 * The inset card (B03 §1.8; boards 2.1–2.9): what opens from a lake's sidebar — a report, a hazard,
 * a bounty — sits on a square card over the sidebar, 12 px in, the sidebar dimmed behind it. Its head
 * is one full-width zone, "‹ Back to Mascoma Lake · Esc"; its body scrolls; its foot holds the actions.
 *
 * Built on the kit Dialog in its **scoped** mode (portaled into the sidebar column, scrim and all),
 * non-modal — the map beside it stays live, a click on another hazard opens that one — and never
 * dismissed by a press outside it. Esc and the head close it; both call `onClose`, which navigates
 * (the card is a route). Focus is moved in on open and put back by hand on close
 * (`panelNavigation.ts`), because a route unmounting is not a dialog closing.
 *
 * On a phone it's a sheet over the map instead, the same drawer a lake opens in: the
 * card used to fill the screen, and the hazard or the track it's about sat unseen behind it.
 */

/** The element the card portals into: the sidebar's column (or, in a story, a quad). */
const ColumnContext = createContext<HTMLElement | null>(null);

/**
 * Something inside the card that Esc should close first — an armed confirm. One Esc per screen, and
 * it closes the outermost thing: while one of these is registered, Esc disarms it and the card stays.
 */
const CardEscapeContext = createContext<(handler: () => void) => () => void>(() => () => {});

/** Registers `handler` as the card's Esc while `active`; the most recent registration wins. */
export function useCardEscape(active: boolean, handler: () => void): void {
  const register = useContext(CardEscapeContext);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!active) return;
    return register(() => latest.current());
  }, [active, register]);
}

/**
 * A card's own question (flag, delete, "Why it matters") is centered on the page, but it portals in
 * here beside the card — inside this column's stacking context, which the map paints over. So while
 * one is up, its fade out included, the whole column rises over the page, and the question's scrim
 * with it, which covers the window (`overlay-nesting`). So does a photo opened large.
 */
const QUESTION_OVER_PAGE = 'has-[[role$=dialog][data-nested]]:z-(--z-sheet)';

/**
 * The lake sidebar's position (`--size-sidebar`, 29.5 rem): what the card sits over. `behind` is
 * whatever the card dims — the lake's sidebar (`LakeBehind`), once the card's lake is known;
 * until then the column is bare ground. A phone has no column: the card's sheet lies over the map.
 */
export function PanelColumn({
  behind,
  children,
  className,
}: {
  behind?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const phone = useIsPhone();
  // The card waits for the column's element, and the map must not go in the meantime.
  useHoldMap();
  return (
    <div
      ref={setEl}
      data-slot="panel-column"
      className={
        phone
          ? 'contents'
          : cn(
              'relative isolate h-full w-(--size-sidebar) max-w-full shrink-0 overflow-hidden border-r border-solid border-line bg-bg',
              QUESTION_OVER_PAGE,
              // Until the browser has said it's a phone, a phone draws the bare map.
              'max-md:hidden',
              className,
            )
      }
    >
      {behind}
      <ColumnContext.Provider value={el}>{el !== null && children}</ColumnContext.Provider>
    </div>
  );
}

export interface InsetCardProps {
  /** The lake (or bay) the head goes back to: "Back to Mascoma Lake". `null` while it's unknown. */
  backTo: string | null;
  /** Esc and the head. The card is a route, so this navigates; see `useClosePanel`. */
  onClose: () => void;
  /** The `data-panel-trigger` key of the row that opens this card, where focus returns. */
  returnKey: string;
  /** The card's name while it has no title of its own (loading, unavailable): "Report". */
  label: string;
  /** The actions, ruled off at the card's foot. */
  foot?: ReactNode;
  children: ReactNode;
  /** Portal target, when not inside a `PanelColumn`. */
  container?: HTMLElement | null;
  /** Analytics hears nothing pressed in it, its way back and its foot included. */
  unheard?: boolean;
}

/**
 * What an opened card does whatever its shell — the inset card here, Latest's drawer
 * (`PanelDrawer`): focus in on open and back to its row on close (by hand, since a route unmounting
 * is not a dialog closing), and Esc that disarms an armed confirm first, else closes.
 *
 * `leaving`: closed already and still sliding out. Its focus goes back then, not once it has gone, and
 * it asks for nothing more; opened again on its way out, it takes focus as it did the first time.
 */
export function useCardMechanics(
  onClose: () => void,
  returnKey: string,
  shown = true,
  leaving = false,
) {
  const popupRef = useRef<HTMLDivElement>(null);

  // What held focus as the card opened — kept only if it sits outside the card (an opener that
  // survived the route change: a card drawn over a sidebar that stayed mounted).
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }, []);

  // Focus moves in by hand, once the card is on the page: the popup itself, so a reader starts at
  // the card's title. Once only: turned into the other frame, a card's focus is where it was.
  const entered = useRef(false);
  useEffect(() => {
    const popup = popupRef.current;
    if (!shown || leaving || entered.current || popup === null) return;
    entered.current = true;
    if (!popup.contains(document.activeElement)) popup.focus();
  }, [shown, leaving]);

  // And back out by hand, whenever the card goes — by its own close or by the browser's Back.
  const returnTo = useRef<FocusReturn>({ opener: null, key: returnKey });
  returnTo.current = { opener: opener.current, key: returnKey };
  const gaveBack = useRef(false);
  useEffect(() => {
    gaveBack.current = leaving;
    if (!leaving) return;
    entered.current = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && popupRef.current?.contains(active)) active.blur();
    restoreFocus(returnTo.current);
  }, [leaving]);
  // Left for another page, it has no row to go back to there, even where that page lists the same card.
  const steppedOn = useSteppedOn();
  const gone = useRef(false);
  useLayoutEffect(
    () => () => {
      gone.current = steppedOn();
    },
    [steppedOn],
  );
  useEffect(
    () => () => {
      if (!gaveBack.current)
        restoreFocus(gone.current ? { opener: null, key: null } : returnTo.current);
    },
    [],
  );

  const inner = useRef<Array<() => void>>([]);
  const [armed, setArmed] = useState(false);
  const registerEscape = useCallback((handler: () => void) => {
    inner.current.push(handler);
    setArmed(true);
    return () => {
      inner.current = inner.current.filter((h) => h !== handler);
      setArmed(inner.current.length > 0);
    };
  }, []);

  /** Runs the latest registration, if there is one: what Esc closes before the card. */
  const disarm = useCallback((): boolean => {
    const latest = inner.current[inner.current.length - 1];
    latest?.();
    return latest !== undefined;
  }, []);

  const onOpenChange = useCallback(
    (open: boolean, details: DialogRoot.ChangeEventDetails) => {
      if (open || leaving) return;
      if (details.reason === 'escape-key') {
        if (escBelongsElsewhere()) return;
        if (disarm()) return;
      }
      onClose();
    },
    [onClose, disarm, leaving],
  );

  return { popupRef, armed, registerEscape, onOpenChange, disarm };
}

/** Provides `useCardEscape` to what a card's body holds. */
export const CardEscapeProvider = CardEscapeContext.Provider;

/**
 * A card's foot, in either shell: the actions in a row, wrapping onto a second one before anything
 * runs off a narrow card. A named container, so an action can drop its words when the foot is narrow
 * (`FlagDialog`, `RatingsRow`).
 */
export const CARD_FOOT =
  '@container/card-foot flex shrink-0 flex-wrap items-center gap-(--space-2) border-0 border-t border-solid';

/** Inside a drawer (`PanelDrawer`) the head names the card's kind, so `CardHead` doesn't repeat it. */
const CardInDrawerContext = createContext(false);
export const CardInDrawerProvider = CardInDrawerContext.Provider;

/** Takes the id of the title inside a card, which names whichever frame the card is in. */
const CardTitleContext = createContext<(id: string | undefined) => void>(() => {});

/** The card's title, wherever it is read: it names the card. */
function CardTitle({ children }: { children: ReactNode }) {
  const id = useId();
  const name = useContext(CardTitleContext);
  useLayoutEffect(() => {
    name(id);
    return () => name(undefined);
  }, [name, id]);
  return (
    <DialogTitle
      id={id}
      className="text-disp leading-(--lead-snug) font-semibold tracking-key text-fg uppercase"
    >
      {children}
    </DialogTitle>
  );
}

/**
 * The card, in the frame this screen has room for: the column's, or on a phone the lake's own sheet
 * (row 9, `PhoneLakeSheet`), open at half with the map framed above it on what the card is about,
 * its actions at the foot at either height. There the way back scrolls with the card; the sheet's ×
 * and a swipe down close it too, and its Esc is the sheet's ladder (full, half, closed), under
 * anything armed in the card.
 *
 * What it holds belongs to neither (`Carried`): the phone turned, the same card is in the other
 * frame, with what was being typed and the photo that was open. Gone on from and come back to, it's where
 * it was read to, and on a phone as high (`useOpeningName`).
 */
export function InsetCard({
  backTo,
  onClose,
  returnKey,
  label,
  foot,
  children,
  container,
  unheard = false,
}: InsetCardProps) {
  const column = useContext(ColumnContext);
  const phone = useIsPhone() && container == null;
  const sheet = useCarriedSheet(phone, 'card');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [titleId, setTitleId] = useState<string>();
  const place = phone ? sheet.content.to : slot;
  const opening = useOpeningName('card', returnKey);
  const { popupRef, armed, registerEscape, onOpenChange, disarm } = useCardMechanics(
    onClose,
    returnKey,
    place != null,
  );

  // The sheet stands aside from Esc only while something here has asked for it.
  useEffect(() => {
    if (!phone || !armed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (escBelongsElsewhere() || blockingModalOpen()) return;
      event.preventDefault();
      disarm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone, armed, disarm]);

  return (
    <>
      <Dialog
        open
        ownsAddress
        modal={false}
        disablePointerDismissal
        onOpenChange={(open, details) => {
          if (!phone) return onOpenChange(open, details);
          // The sheet's to close, by its own ladder.
          details.cancel();
          if (details.reason === 'escape-key') details.allowPropagation();
        }}
      >
        {/* What a card asks (flag, delete) dims whatever the card is in. */}
        <OverlayRoot kind={phone ? 'drawer' : 'card'}>
          <Carried to={place} onHeard={sheet.content.onHeard}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears focus bubble up from the fields inside. */}
            <div
              ref={phone ? popupRef : undefined}
              tabIndex={phone ? -1 : undefined}
              data-slot={phone ? 'phone-card' : 'inset-card-face'}
              className={cn(
                'flex min-h-0 flex-1 flex-col outline-none',
                unheard && 'ph-no-capture',
              )}
              // Typing wants the room: at half the keyboard would leave nothing of the card.
              onFocus={(event) => {
                if (event.target.matches('textarea, input:not([type=checkbox], [type=radio])')) {
                  useChromeStore.getState().setPhoneDrawerSnap('full');
                }
              }}
            >
              <CardEscapeContext.Provider value={registerEscape}>
                <CardTitleContext.Provider value={setTitleId}>
                  <div
                    data-slot="inset-card-body"
                    data-scroll-restoration-id={opening}
                    data-sheet-scroller={phone ? '' : undefined}
                    // Report text, names and comments: never autocaptured (D240).
                    className={cn(
                      'ph-no-capture flex min-h-0 flex-1 flex-col gap-(--space-5_5) overflow-y-auto px-(--card-pad) pb-(--space-6) text-body leading-body text-fg1 [--card-pad:var(--space-4)]',
                      phone && 'overscroll-contain',
                    )}
                  >
                    {phone && (
                      <Button
                        variant="bare"
                        size="sm"
                        data-attr="inset-card-back"
                        data-sheet-back=""
                        onClick={onClose}
                        // The whole row, from the sheet's bar above to its × at the right, and one
                        // block with the head, whose top padding it reaches into.
                        className="relative mt-0 mr-(--space-8) -mb-[calc(var(--space-5_5)+var(--space-3))] min-h-11 max-w-full shrink justify-start text-fg2 [&>[data-slot=label]]:min-w-0"
                      >
                        <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" className="h-3" />
                        <span className="truncate">
                          {backTo === null ? 'Back' : `Back to ${backTo}`}
                        </span>
                      </Button>
                    )}
                    {children}
                  </div>
                </CardTitleContext.Provider>
              </CardEscapeContext.Provider>
              {foot !== undefined && (
                <div
                  data-slot="inset-card-foot"
                  className={cn(
                    CARD_FOOT,
                    'border-line2 px-(--space-4) py-(--space-2)',
                    !phone && 'min-h-[3.625rem]',
                  )}
                >
                  {foot}
                </div>
              )}
            </div>
          </Carried>
        </OverlayRoot>
        {!phone && (
          <DialogContent
            ref={popupRef}
            container={container ?? column}
            aria-label={label}
            initialFocus={popupRef}
            finalFocus={false}
            data-slot="inset-card"
            className={cn(
              unheard && 'ph-no-capture',
              // The card's place: 12 px in from every edge of what it covers.
              // Above the scrim that dims what it covers. The column is its own stacking context
              // (`isolate`), so these layers never rise over the page's menus and tips.
              'inset-(--space-3) h-auto max-h-none w-auto max-w-none translate-x-0 translate-y-0 z-(--z-sheet)',
              // The ring that lifts it off the dimmed sidebar, and the corner squares of an inset card.
              'shadow-[0_0_0_5px_var(--bg),var(--box-shadow-modal)] corner-dots [--dot-color:var(--fg3)] [--dot-opacity:1]',
            )}
          >
            <DialogClose
              data-attr="inset-card-back"
              render={
                <Button
                  className={cn(
                    // The kit's outlined action, laid out as one full-width zone: the raised ground,
                    // ruled off below, no ring and no corner dots (the card's corners carry those).
                    'h-11 w-full shrink-0 justify-start rounded-none bg-raise pr-(--space-3) pl-(--space-4) inset-ring-0',
                    'border-0 border-b border-solid border-line2 [--dot-opacity:0] lit:[--dot-opacity:0]',
                    '[&>[data-slot=label]]:flex-1 [&>[data-slot=label]]:gap-(--space-2_5)',
                  )}
                />
              }
            >
              <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" className="h-3 text-fg2" />
              {backTo === null ? 'Back' : `Back to ${backTo}`}
              <Kbd variant="dim" className="ml-auto" aria-hidden="true">
                Esc
              </Kbd>
            </DialogClose>
            <div ref={setSlot} className="contents" />
          </DialogContent>
        )}
      </Dialog>
      {phone && (
        <PhoneLakeSheet
          label={label}
          titleId={titleId}
          escapes={!armed}
          onClose={onClose}
          opening={opening}
          {...sheet.frame}
        />
      )}
    </>
  );
}

/** What the card is about: its kind (a kicker), its title, and where. Ruled off from the body. */
export function CardHead({
  kind,
  title,
  where,
  children,
}: {
  kind: string;
  title: ReactNode;
  where?: ReactNode;
  /** What else belongs over the head's rule: a report's own title. */
  children?: ReactNode;
}) {
  const inDrawer = useContext(CardInDrawerContext);
  return (
    <div
      data-slot="card-head"
      className="-mx-(--card-pad) flex shrink-0 flex-col gap-(--space-2_5) border-b border-solid border-line px-(--card-pad) pt-(--space-4_5) pb-(--space-4)"
    >
      {!inDrawer && (
        <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
          {kind}
        </span>
      )}
      <CardTitle>{title}</CardTitle>
      {where !== undefined && (
        <div className="flex items-center gap-(--space-1_5) text-assist text-fg2">{where}</div>
      )}
      {children}
    </div>
  );
}

/** The pin before a place line ("In the Narrows, by Shaker Bridge · Mascoma North"). */
export function PlaceGlyph() {
  return (
    <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" className="h-[0.6875rem] text-fg3" />
  );
}

/** A labeled block in a card's body: a small kicker over its content. */
export function CardSection({
  label,
  about,
  children,
  className,
}: {
  label: string;
  /** An (i) beside the label, for what's worth knowing of the block and not worth a line in it. */
  about?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const heading = (
    <h3 className="m-0 text-[0.625rem] leading-none font-medium tracking-head text-fg3 uppercase">
      {label}
    </h3>
  );
  return (
    <section className={cn('flex flex-col gap-(--space-2)', className)}>
      {about === undefined ? (
        heading
      ) : (
        // As tall as the label alone: the icon takes no room from what's under it.
        <div className="flex h-[0.625rem] items-center gap-(--space-1_5)">
          {heading}
          {about}
        </div>
      )}
      {children}
    </section>
  );
}

/** A soft note in the card (the staleness caveat, a season note): raised ground, square. */
export function CardNote({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 bg-raise px-(--space-3_5) py-(--space-3) text-assist leading-body text-fg1">
      {children}
    </p>
  );
}

/** The hairline between a card's content and its questions. */
export function CardRule() {
  return <hr className="m-0 h-px shrink-0 border-0 bg-line" />;
}

/** 2.8: the card loading — its head and a few blocks, the sizes of what comes. */
export function PanelLoading() {
  return (
    <div data-slot="panel-loading" aria-busy="true" className="flex flex-col gap-(--space-5_5)">
      <span className="sr-only">Loading</span>
      <div className="-mx-(--card-pad) flex flex-col gap-(--space-2_5) border-b border-solid border-line px-(--card-pad) pt-(--space-4_5) pb-(--space-4)">
        <Skeleton className="h-[0.6875rem] w-16" />
        <Skeleton className="mt-(--space-1) h-6 w-[62%]" />
        <Skeleton className="h-3.5 w-[44%]" />
      </div>
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** 2.9: the thing isn't there — said inside the card, with what's still true. */
export function PanelUnavailable({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-slot="panel-unavailable" className="flex flex-col gap-(--space-3) pt-(--space-7)">
      <span className="mb-(--space-1_5) flex size-10 items-center justify-center border border-solid border-line2 text-fg2">
        <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" className="h-[1.0625rem]" />
      </span>
      <CardTitle>{title}</CardTitle>
      <p className="m-0 text-body leading-body text-fg2">{children}</p>
    </div>
  );
}
