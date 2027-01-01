import { type LetGo, landmarkLetGo, type Where } from '@skating/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useConsoleMode } from './ConsoleMode';
import { QuestionBlock, SheetHint } from './SheetPanel';
import { useComesIntoView } from './useComesIntoView';
import type { SheetBody } from './useSheetBody';
import { WherePicker } from './WherePicker';

/** One selected chip's where question. */
export interface WhereCard {
  /** `field:key`, stable across renders. */
  id: string;
  label: string;
  /** The card's question when "Where is the {label}?" does not read — a sighting is a state (D210). */
  question?: string;
  where: Where | undefined;
  /** Still to answer, where that's more than having no `where` (core `whereCardsFor`). */
  unanswered?: boolean;
  /** Open water or skim ice, so what's marked is a hazard. */
  marksWater?: boolean;
  /** Is *The whole lake* one of the answers (core `whereCardsFor`)? */
  offersWholeLake?: boolean;
  onChange: (where: Where | undefined) => void;
  /** Say it of one more place — returns the new card's id (core `whereCardsFor`). */
  onAnotherPlace?: () => string;
}

/** Is this card's place still to say? */
export const toAnswer = (card: WhereCard): boolean => card.unanswered ?? card.where === undefined;

/**
 * The where cards (A10-6, founder call 2026-09-23): one card per selected ice or surface chip,
 * as a **carousel with its peers visible** — a row of card tabs above the open card, a dot on any
 * card that has no answer yet, *Skip* and *Done*. Any order (D187 is not a wizard); the row shows
 * what is still unanswered. While the block is open the console is in where-mode: the instrument
 * draws the ring and takes the click for the open card, and everything else dims.
 *
 * The stack the founder also offered (answer the top card to reach the next) is a layout change
 * on this same component; the carousel keeps "answer in any order".
 */
export function WhereCards({
  cards,
  body,
  open,
  onClose,
  activeId,
  onActivate,
}: {
  cards: readonly WhereCard[];
  body: SheetBody | null;
  open: boolean;
  onClose: () => void;
  activeId: string | null;
  onActivate: (id: string) => void;
}) {
  const { setMode, disarm, instrument } = useConsoleMode();
  const [placing, setPlacing] = useState(false);
  /** The landmark this card's spot has just been marked too far from, for as long as that's the spot. */
  const [lost, setLost] = useState<{ card: string; letGo: LetGo } | null>(null);
  const active = useMemo(
    () => cards.find((c) => c.id === activeId) ?? cards[0] ?? null,
    [cards, activeId],
  );
  const index = active ? cards.findIndex((c) => c.id === active.id) : -1;

  // The mode follows the open card: the instrument's ring lights this card's sector and a click
  // on it answers this card. Placing a point is the one click that lands inside the lake.
  //
  // The mode is armed on the card's *identity and answer*, never on its callbacks: the parent
  // rebuilds the cards — new `onChange` closures — on every render, and the console re-renders
  // on every mode change, so arming on the closure would arm again on the render the arming
  // caused, without end. The closures ride a ref the mode reads through (as `AccessPanel` does).
  const activeCardId = active?.id;
  const activeWhere = active?.where;
  const activeLabel = active?.label;
  const activeQuestion = active?.question;
  const activeMarks = active?.marksWater === true;
  const letGo = lost !== null && lost.card === active?.id ? lost.letGo : null;
  const change = (next: Where | undefined) => {
    if (active === null) return;
    const gone = landmarkLetGo(active.where, next, letGo);
    setLost(gone && { card: active.id, letGo: gone });
    active.onChange(next);
  };
  const handlers = useRef({ onChange: change, onClose });
  handlers.current = { onChange: change, onClose };
  useEffect(() => {
    // The map isn't beside the sheet (a phone): the picker's own chip opens it, one question at a time.
    if (!instrument) return;
    if (!open || activeCardId === undefined || activeLabel === undefined) {
      disarm('where');
      return;
    }
    setMode({
      kind: 'where',
      label: activeLabel,
      ...(activeQuestion !== undefined ? { question: activeQuestion } : {}),
      where: activeWhere,
      ...(activeMarks ? { marksWater: true } : {}),
      ...(letGo !== null ? { letGo } : {}),
      onChange: (next) => {
        handlers.current.onChange(next);
        setPlacing(false);
      },
      onExit: () => handlers.current.onClose(),
    });
    return () => disarm('where');
  }, [
    open,
    activeCardId,
    activeWhere,
    activeLabel,
    activeQuestion,
    activeMarks,
    letGo,
    instrument,
    setMode,
    disarm,
  ]);

  // Open below what can be seen, all that showed of it was its name. Whichever card is up, it's one box.
  const box = useRef<HTMLDivElement>(null);
  const notYet = useComesIntoView(box, open && active !== null ? 'open' : null);

  if (!open || !active) return null;
  const openMap = () =>
    setMode({
      kind: 'where',
      label: active.label,
      ...(active.question !== undefined ? { question: active.question } : {}),
      where: active.where,
      ...(activeMarks ? { marksWater: true } : {}),
      ...(letGo !== null ? { letGo } : {}),
      onChange: (next) => handlers.current.onChange(next),
    });
  const next = () => {
    const after = cards[(index + 1) % cards.length];
    if (after && cards.length > 1) onActivate(after.id);
    else onClose();
  };

  return (
    <QuestionBlock
      ref={box}
      onClickCapture={notYet}
      title={active.question ?? `Where is the ${active.label.toLowerCase()}?`}
      onDone={onClose}
      extra={
        <>
          {cards.length > 1 ? (
            <span className="font-(family-name:--family-mono) text-mono-sm text-fg2">
              {index + 1} of {cards.length}
            </span>
          ) : null}
          <button
            type="button"
            data-attr="where-skip"
            onClick={next}
            className="h-btn-xs cursor-pointer rounded-control border border-solid border-line2 bg-transparent px-(--space-2_5) text-kick font-semibold tracking-head text-fg1 uppercase outline-none hover:text-fg focus-visible:shadow-focus"
          >
            Skip
          </button>
        </>
      }
    >
      {cards.length > 1 ? (
        <div
          role="tablist"
          aria-label="The chips with a where to answer"
          className="flex gap-(--space-1) border-0 border-b border-solid border-line"
        >
          {cards.map((card) => {
            const on = card.id === active.id;
            return (
              <button
                key={card.id}
                type="button"
                role="tab"
                aria-selected={on}
                data-attr="where-card-tab"
                onClick={() => onActivate(card.id)}
                className={cn(
                  '-mb-px cursor-pointer border-0 border-b-2 border-solid bg-transparent px-(--space-2_5) pt-(--space-1) pb-(--space-1_5) text-assist outline-none focus-visible:shadow-focus',
                  on
                    ? 'border-fg font-semibold text-fg'
                    : 'border-transparent text-fg2 hover:text-fg',
                )}
              >
                {card.label}
                {toAnswer(card) ? (
                  <span className="ml-(--space-1) text-warn">
                    <span aria-hidden>·</span>
                    <span className="sr-only">no answer yet</span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      <WherePicker
        key={active.id}
        {...(active.where !== undefined ? { where: active.where } : {})}
        body={body}
        onChange={change}
        marksWater={activeMarks}
        offersWholeLake={active.offersWholeLake === true}
        letGo={letGo?.name ?? null}
        {...(instrument ? { placing, onPlacing: setPlacing } : { onOpenMap: openMap })}
      />
      {instrument && placing ? <SheetHint>Click the water where you mean.</SheetHint> : null}
      {active.onAnotherPlace && active.where !== undefined ? (
        <button
          type="button"
          onClick={() => {
            const id = active.onAnotherPlace?.();
            if (id) onActivate(id);
          }}
          data-attr="where-another-place"
          className="h-btn-xs cursor-pointer self-start rounded-control border border-dashed border-line2 bg-transparent px-(--space-2_5) text-kick font-semibold tracking-head text-fg2 uppercase outline-none hover:text-fg focus-visible:shadow-focus"
        >
          + Another place
        </button>
      ) : null}
    </QuestionBlock>
  );
}
