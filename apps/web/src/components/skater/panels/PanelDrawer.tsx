import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { cn } from '@/lib/utils';

import { Sheet, SheetContent, SheetHeader } from '../../kit/sheet';
import { usePageArea } from '../pageArea';
import {
  CARD_FOOT,
  CardEscapeProvider,
  CardInDrawerProvider,
  type InsetCardProps,
  useCardMechanics,
} from './InsetCard';
import { useEntryKey } from './panelNavigation';

/**
 * Latest's open report (boards 4.5–4.7): the card a page hosts away from its lake, as a drawer from
 * the right over a scrim on the whole page — the kit Sheet at `md`, portaled over the page's scroller
 * under the top bar (`PanelDrawerHost`), so the bar stays lit and the page beneath stays mounted, where
 * it was.
 *
 * Same contract and mechanics as the inset card (`useCardMechanics`): focus moves in on open and
 * back to the row on close, Esc disarms an armed confirm before it closes, and every close calls
 * `onClose`, which navigates (the card is a URL). A press on the scrim closes it too, since nothing
 * under the scrim is live. The head names the card (its kind, said once — `CardHead` drops its own
 * kicker in here) and goes back to the host with its Esc key.
 *
 * **It slides in and out on the kit sheet's own motion** (D641), though the address opens and closes
 * it: the host keeps the card it last had until it has slid away. Nothing waits for that. The address,
 * the page under it and focus are back the moment it's closed, and the card on its way out takes no
 * press and changes no word. A page opened at a report's address shows it in place, as does one report
 * opened from another.
 */

/** What a page's drawer needs of its host. */
interface Stage {
  /** Where it portals: over the page, under its top bar. */
  target: HTMLElement;
  /** Closed, and sliding out. */
  leaving: boolean;
  /** The next card to draw is shown where it stands, not slid in. */
  inPlace: RefObject<boolean>;
  /** How many drawers are drawn: with none, there's nothing to wait for on close. */
  drawn: RefObject<number>;
  onGone: () => void;
}

const StageContext = createContext<Stage | null>(null);

/**
 * The page a drawer covers. In the skater frame the drawer lies over the frame's scroller, beside the
 * page and never in it, or it would be as tall as the page and scroll away; a page on its own is its
 * own box. `drawer` is the drawer itself, drawn once there's a box to draw it in.
 */
export function PanelDrawerHost({
  className,
  drawer,
  children,
}: {
  className?: string;
  drawer?: ReactNode;
  children: ReactNode;
}) {
  const area = usePageArea();
  const [own, setOwn] = useState<HTMLElement | null>(null);
  const target = area === null ? own : area.box;
  const open = drawer !== undefined && drawer !== null;
  const [up, setUp] = useState(open);
  if (open && !up) setUp(true);
  const last = useRef(drawer);
  if (open) last.current = drawer;
  const inPlace = useRef(open);
  const drawn = useRef(0);
  useLayoutEffect(() => {
    if (open) return;
    inPlace.current = false;
    // With a question open over it (the browser's Back, which asks nobody), all of it goes at once: a
    // question can't be left up, and answered, over a report that's closed.
    const asking = target?.querySelector('[data-slot="panel-drawer"][data-nested-dialog-open]');
    if (drawn.current === 0 || asking) setUp(false);
  }, [open, target]);
  const stage = useMemo<Stage | null>(
    () =>
      target === null
        ? null
        : { target, leaving: !open, inPlace, drawn, onGone: () => setUp(false) },
    [target, open],
  );
  return (
    <div ref={setOwn} data-slot="panel-drawer-host" className={cn('relative', className)}>
      {children}
      {stage !== null && up && (
        <StageContext.Provider value={stage}>{open ? drawer : last.current}</StageContext.Provider>
      )}
    </div>
  );
}

/** What the drawer's scroller was called on each history entry it was open at, this page load. */
const openings = new Map<string, { returnKey: string; name: string }>();

/**
 * What the router knows the drawer's scroller by: **this opening of this card**, its own on every entry
 * it stays open at, so Back from its map finds it where it was read to.
 *
 * Unnamed, the scroller is known by its spot in the DOM, which is every card's. Latest opens a card
 * without moving the page (`resetScroll: false`), so the place the last card was read to was carried to
 * the next one's entry unseen, and put there on Back: part-way down a report nobody had scrolled. The
 * card's own name wouldn't do either, as the same report opened again is at its top.
 */
function useOpeningName(returnKey: string, leaving: boolean): string {
  const entry = useEntryKey();
  const [opening, setOpening] = useState(() => openingAt(entry, returnKey));
  const mine = leaving || opening.returnKey === returnKey ? opening : openingAt(entry, returnKey);
  if (mine !== opening) setOpening(mine);
  useLayoutEffect(() => {
    if (!leaving) openings.set(entry, mine);
  }, [entry, mine, leaving]);
  return mine.name;
}

function openingAt(entry: string, returnKey: string) {
  const known = openings.get(entry);
  return known?.returnKey === returnKey
    ? known
    : { returnKey, name: `panel:${returnKey}:${entry}` };
}

export function PanelDrawer({
  backTo,
  onClose,
  returnKey,
  label,
  foot,
  children,
  container,
}: InsetCardProps) {
  const stage = useContext(StageContext);
  const leaving = stage?.leaving === true;
  // Base UI plays nothing for a sheet that mounts open, so one that slides in opens a beat later.
  const [begun, setBegun] = useState(() => stage === null || stage.inPlace.current);
  const inPlace = stage?.inPlace;
  const drawn = stage?.drawn;
  useLayoutEffect(() => {
    setBegun(true);
    if (!inPlace || !drawn) return;
    inPlace.current = true;
    drawn.current += 1;
    return () => {
      drawn.current -= 1;
    };
  }, [inPlace, drawn]);
  const { popupRef, registerEscape, onOpenChange } = useCardMechanics(
    onClose,
    returnKey,
    begun,
    leaving,
  );
  // What it says as it leaves is what it said when it was closed: a report just deleted reads as gone.
  const said = useRef({ backTo, label, foot, children });
  if (!leaving) said.current = { backTo, label, foot, children };
  const card = said.current;
  const scroller = useOpeningName(returnKey, leaving);
  return (
    <Sheet
      open={begun && !leaving}
      ownsAddress
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(open) => {
        if (!open) stage?.onGone();
      }}
    >
      <SheetContent
        ref={popupRef}
        container={container ?? stage?.target}
        size="md"
        aria-label={card.label}
        initialFocus={popupRef}
        finalFocus={false}
        inert={leaving || undefined}
        data-slot="panel-drawer"
      >
        <SheetHeader
          closeLabel={card.backTo === null ? 'Back' : `Back to ${card.backTo}`}
          className="pr-(--space-3)"
        >
          <span className="text-kick leading-none font-semibold tracking-kick whitespace-nowrap text-fg uppercase">
            {card.label}
          </span>
        </SheetHeader>
        <CardInDrawerProvider value={true}>
          <CardEscapeProvider value={registerEscape}>
            <div
              data-slot="panel-drawer-body"
              data-scroll-restoration-id={scroller}
              // Report text, names and comments: never autocaptured (D240).
              className="ph-no-capture flex min-h-0 flex-1 flex-col gap-(--space-5_5) overflow-y-auto overscroll-contain px-(--card-pad) pb-(--space-14) text-body leading-body text-fg1 [--card-pad:var(--gap-gutter)]"
            >
              {card.children}
            </div>
          </CardEscapeProvider>
        </CardInDrawerProvider>
        {card.foot !== undefined && (
          <div
            data-slot="panel-drawer-foot"
            className={cn(CARD_FOOT, 'border-line px-gutter py-(--space-3)')}
          >
            {card.foot}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
