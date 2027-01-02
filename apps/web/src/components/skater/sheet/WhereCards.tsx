import {
  type LetGo,
  type LocatedFieldKey,
  landmarkLetGo,
  nextAfterSkip,
  nextToAnswer,
  placeBefore,
  samePlaceAs,
  type Where,
} from '@skating/core';
import { useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { type ConsoleMode, useConsoleMode, useMapQuestion } from './ConsoleMode';
import { QuestionBlock, useFolded } from './SheetPanel';
import { useComesIntoView } from './useComesIntoView';
import type { SheetBody } from './useSheetBody';
import { WherePicker } from './WherePicker';

/** One selected chip's where question. */
export interface WhereCard {
  /** `field:key`, stable across renders. */
  id: string;
  label: string;
  /** What it asks (core `whereQuestion`). */
  question: string;
  where: Where | undefined;
  /** Still to answer, where that's more than having no `where` (core `whereCardsFor`). */
  unanswered?: boolean;
  /** Here only because *+ Another place* was pressed: not counted, and gone with *Done* (core `whereCardsFor`). */
  spare?: boolean;
  /** Open water or skim ice, so what's marked is a hazard. */
  marksWater?: boolean;
  /** Is *The whole lake* one of the answers (core `whereCardsFor`)? */
  offersWholeLake?: boolean;
  /** Where a thickness was measured: one place, and no amount of the lake. */
  measures?: boolean;
  /** Which of the sheet's chips it's about, and what was seen: its cards share the two. */
  field?: LocatedFieldKey;
  type?: string;
  onChange: (where: Where | undefined) => void;
  /** *Skip*, on the card as it stood when its question opened (core `whereCardsFor`). */
  putBack?: () => void;
  /** Say it of one more place, or of the one the last press took too: the new card's id (core `whereCardsFor`). */
  onAnotherPlace?: (took?: Where) => string;
}

/** The answers in the sheet's other questions, one of whose places may be this card's (core `answersElsewhere`). */
export type AnswersElsewhere = Parameters<typeof samePlaceAs>[3];

/** Is this card's place still to say? */
export const toAnswer = (card: WhereCard): boolean => card.unanswered ?? card.where === undefined;

/**
 * The where cards (A10-6, founder call 2026-09-23): one card per selected ice or surface chip,
 * as a **carousel with its peers visible** — a row of card tabs above the open card, a dot on any
 * card that has no answer yet, *Skip* and *Done*. Any order (D187 is not a wizard); the row shows
 * what is still unanswered. *Skip* leaves the card as its question found it, and the tabs and *Done* keep what
 * was pressed (D721). *Done* and *Skip* go on to the next one still to answer, and close when there's none
 * (`nextToAnswer`, D766); one more place left empty goes with it (D724). While the block is open the console is in
 * where-mode: the instrument draws the ring and takes the click for the open card, and everything else dims.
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
  elsewhere,
}: {
  cards: readonly WhereCard[];
  body: SheetBody | null;
  elsewhere?: AnswersElsewhere;
  open: boolean;
  onClose: () => void;
  activeId: string | null;
  onActivate: (id: string) => void;
}) {
  const { setMode, instrument } = useConsoleMode();
  const [placing, setPlacing] = useState(false);
  /** The landmark this card's spot has just been marked too far from, for as long as that's the spot. */
  const [lost, setLost] = useState<{ card: string; letGo: LetGo } | null>(null);
  const active = useMemo(
    () => cards.find((c) => c.id === activeId) ?? cards[0] ?? null,
    [cards, activeId],
  );
  /** The card as it stood when its question opened, for *Skip* to go back to, and the others with it. */
  const [opened, setOpened] = useState<WhereCard | null>(null);
  const [openedWith, setOpenedWith] = useState(cards);
  /** The place this card had before the last press, for as long as the one that took it stands. */
  const [took, setTook] = useState<Where | null>(null);
  const asked = open ? active : null;
  if (opened?.id !== asked?.id) {
    setOpened(asked);
    setOpenedWith(cards);
    setTook(null);
    setPlacing(false);
  }
  /** The next one still to answer, or none. */
  const goTo = (after: WhereCard | null) => {
    if (after === null) onClose();
    else onActivate(after.id);
  };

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
    setTook(placeBefore(active.where, next, took));
    active.onChange(next);
  };
  const dropSpare = () => {
    if (active?.spare) active.putBack?.();
  };
  const done = () => {
    dropSpare();
    goTo(active === null ? null : nextToAnswer(cards, active.id));
  };
  /** Left from the map, which closes the question with it (`ConsoleMode`). */
  const leave = () => {
    dropSpare();
    onClose();
  };
  const handlers = useRef({ onChange: change, leave });
  handlers.current = { onChange: change, leave };
  // The map isn't beside the sheet (a phone): the picker's own chip opens it, one question at a time.
  // Nor for a question in a folded section, which nobody could see being answered.
  const folded = useFolded();
  const asksMap = instrument && open && !folded && activeCardId !== undefined;
  const mapQuestion = useMemo<ConsoleMode | null>(
    () =>
      asksMap && activeLabel && activeQuestion
        ? {
            kind: 'where',
            label: activeLabel,
            question: activeQuestion,
            where: activeWhere,
            ...(activeMarks ? { marksWater: true } : {}),
            ...(letGo !== null ? { letGo } : {}),
            onChange: (next) => {
              handlers.current.onChange(next);
              setPlacing(false);
            },
            onExit: () => handlers.current.leave(),
          }
        : null,
    [asksMap, activeWhere, activeLabel, activeQuestion, activeMarks, letGo],
  );
  const { elsewhere: mapElsewhere, take } = useMapQuestion(mapQuestion);
  // A click on the lake would answer the other one now, so this one stops asking for it.
  if (placing && mapElsewhere) setPlacing(false);

  // Open below what can be seen, all that showed of it was its name. The next card starts at its start: it took
  // the place of one they had gone down to the end of.
  const box = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLSpanElement>(null);
  const notYet = useComesIntoView(box, asked?.id ?? null, { stays: true, top });

  if (!open || !active) return null;
  const openMap = () =>
    setMode({
      kind: 'where',
      label: active.label,
      question: active.question,
      where: active.where,
      ...(activeMarks ? { marksWater: true } : {}),
      ...(letGo !== null ? { letGo } : {}),
      onChange: (next) => handlers.current.onChange(next),
    });
  const skip = () => {
    if (opened?.putBack) opened.putBack();
    else if (opened !== null && opened.where !== active.where) active.onChange(opened.where);
    goTo(nextAfterSkip(cards, active.id, openedWith));
  };
  const { onAnotherPlace } = active;
  const another = (kept?: Where) => {
    const id = onAnotherPlace?.(kept);
    if (id) onActivate(id);
  };
  // One more place isn't one of them until it has one.
  const counted = cards.filter((c) => c.spare !== true);
  const nth = counted.findIndex((c) => c.id === active.id);

  return (
    <QuestionBlock
      ref={box}
      onClickCapture={(e) => {
        take();
        notYet(e);
      }}
      top={top}
      title={active.question}
      onDone={done}
      extra={
        <button
          type="button"
          data-attr="where-skip"
          onClick={skip}
          className="h-btn-xs cursor-pointer rounded-control border border-solid border-line2 bg-transparent px-(--space-2_5) text-kick font-semibold tracking-head text-fg1 uppercase outline-none hover:text-fg focus-visible:shadow-focus"
        >
          Skip
        </button>
      }
    >
      {cards.length > 1 ? (
        <div className="flex items-end gap-(--space-2) border-0 border-b border-solid border-line">
          <div
            role="tablist"
            aria-label="The chips with a where to answer"
            className="flex min-w-0 flex-1 flex-wrap gap-(--space-1)"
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
          {counted.length > 1 && nth >= 0 ? (
            <span className="shrink-0 pb-(--space-1_5) font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2">
              {nth + 1} of {counted.length}
            </span>
          ) : null}
        </div>
      ) : null}
      <WherePicker
        key={active.id}
        {...(active.where !== undefined ? { where: active.where } : {})}
        body={body}
        onChange={change}
        marksWater={activeMarks}
        offersWholeLake={active.offersWholeLake === true}
        measures={active.measures === true}
        letGo={letGo?.name ?? null}
        same={samePlaceAs(cards, active.id, body, elsewhere)}
        {...(onAnotherPlace ? { onAnotherPlace: () => another() } : {})}
        took={
          took && {
            where: took,
            // Of a measurement, which was taken in one place, there's no both.
            ...(onAnotherPlace ? { onKeepBoth: () => another(took) } : {}),
          }
        }
        {...(instrument ? { placing, onPlacing: setPlacing } : { onOpenMap: openMap })}
      />
    </QuestionBlock>
  );
}
