import {
  asksForPlace,
  bayRingOf,
  HAZARD_OFF_WATER_WORDS,
  type HazardType,
  type LetGo,
  type LocatedFieldKey,
  landmarkLetGo,
  nextAfterSkip,
  nextToAnswer,
  partsToOffer,
  patchPart,
  placeBefore,
  pressSpot,
  type SheetReport,
  samePlaceAs,
  type Where,
} from '@skating/core';
import { useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { type TamaguiElement, Text, XStack, YStack } from 'tamagui';
import { useToast } from '../Toast';
import { LakeMap } from './LakeMap';
import { QuestionBlock, SheetHint } from './SheetSection';
import { useStartsAtItsStart } from './sheetScroll';
import type { SheetBody } from './useSheetBody';
import { useWhereMap } from './useWhereMap';
import { WherePicker } from './WherePicker';

/** One selected chip's where question. */
export interface WhereCard {
  /** `field:key`, stable across renders. */
  id: string;
  label: string;
  /** What it asks (core `whereQuestion`). */
  question: string;
  /** Which of the sheet's chips it's about, and what was seen there. */
  field: LocatedFieldKey;
  key: string;
  type: string;
  where: Where | undefined;
  /** Still to answer, where that's more than having no `where` (core `whereCardsFor`). */
  unanswered?: boolean;
  /** Here only because *+ Another place* was pressed: not counted, and gone with *Done* (core `whereCardsFor`). */
  spare?: boolean;
  /** Open water or skim ice, so what's marked is a hazard of this type. */
  hazardType?: HazardType;
  /** Is *The whole lake* one of the answers (core `whereCardsFor`)? */
  offersWholeLake?: boolean;
  onChange: (where: Where | undefined) => void;
  /** *Skip*, on the card as it stood when its question opened (core `whereCardsFor`). */
  putBack: () => void;
  /** Say it of one more place, or of the one the last press took too: the new card's id (core `whereCardsFor`). */
  onAnotherPlace?: (took?: Where) => string;
}

/** Is this card's place still to say? */
export const toAnswer = (card: WhereCard): boolean => card.unanswered ?? card.where === undefined;

/**
 * The where cards on the phone (A10-6, founder call 2026-09-23): one card per selected ice or
 * surface chip, as a carousel with its peers visible — a row of card tabs, a dot on any card with
 * no answer yet, *Skip* and *Done* (*Skip* leaves the card as its question found it, D721; both go on to the
 * next one still to answer, D766, and take one more place left empty with them, D724) — and the lake with its compass ring **inside the block**, since
 * a phone has no second column for the ring to live in. A tap on an arc lights the sector; a tap
 * on the water, when *a point* is armed, places one. A lake too long for its ends and sides to be a place
 * has no ring, and its points are put on the real map (`whereDraw`). Any order; D187 is not a wizard.
 */
export function WhereCards({
  report,
  cards,
  body,
  open,
  onClose,
  activeId,
  onActivate,
  elsewhere,
}: {
  report: SheetReport;
  cards: readonly WhereCard[];
  body: SheetBody | null;
  open: boolean;
  onClose: () => void;
  activeId: string | null;
  onActivate: (id: string) => void;
  /** The answers in the sheet's other questions, one of whose places may be this card's (core `answersElsewhere`). */
  elsewhere?: Parameters<typeof samePlaceAs>[3];
}) {
  const toast = useToast();
  const toMap = useWhereMap(report, body);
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
  const box = useRef<TamaguiElement>(null);
  useStartsAtItsStart(box, asked?.id ?? null);
  if (!open || !active) return null;
  const done = () => {
    if (active.spare) active.putBack();
    goTo(nextToAnswer(cards, active.id));
  };
  // One more place isn't one of them until it has one.
  const counted = cards.filter((c) => c.spare !== true);
  const nth = counted.findIndex((c) => c.id === active.id);
  const where = active.where;
  const marksWater = active.hazardType !== undefined;
  const long = asksForPlace(body);
  const { question } = active;
  const letGo = lost?.card === active.id ? lost.letGo : null;
  const change = (to: Where | undefined) => {
    const gone = landmarkLetGo(where, to, letGo);
    setLost(gone && { card: active.id, letGo: gone });
    setTook(placeBefore(where, to, took));
    active.onChange(to);
  };
  const skip = () => {
    opened?.putBack();
    goTo(nextAfterSkip(cards, active.id, openedWith));
  };
  const { onAnotherPlace } = active;
  const another = (kept?: Where) => {
    const id = onAnotherPlace?.(kept);
    if (id) onActivate(id);
  };
  const bay = bayRingOf(body, where);
  const openMap = () =>
    toMap({
      field: active.field,
      key: active.key,
      letGo,
      question,
      where,
      ...(active.hazardType !== undefined ? { type: active.hazardType } : {}),
      keep: change,
    });

  return (
    <QuestionBlock
      ref={box}
      foot
      title={question}
      onDone={done}
      extra={
        <Text
          color="foregroundMuted"
          fontSize={11}
          fontWeight="700"
          letterSpacing={0.8}
          textTransform="uppercase"
          paddingHorizontal={6}
          onPress={skip}
          accessibilityRole="button"
        >
          Skip
        </Text>
      }
    >
      {cards.length > 1 ? (
        <XStack alignItems="center" gap="2">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <XStack gap={4} borderBottomWidth={1} borderBottomColor="border">
              {cards.map((card) => {
                const on = card.id === active.id;
                return (
                  <XStack
                    key={card.id}
                    paddingHorizontal={10}
                    paddingTop={4}
                    paddingBottom={6}
                    marginBottom={-1}
                    borderBottomWidth={2}
                    borderBottomColor={`${on ? 'primary' : 'transparent'}`}
                    onPress={() => onActivate(card.id)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${card.label}${toAnswer(card) ? ', no answer yet' : ''}`}
                  >
                    <Text
                      color={on ? 'foreground' : 'foregroundMuted'}
                      fontSize={12.5}
                      fontWeight={on ? '600' : '400'}
                    >
                      {card.label}
                      {toAnswer(card) ? (
                        <Text color="warning" accessibilityElementsHidden>
                          {' '}
                          ·
                        </Text>
                      ) : null}
                    </Text>
                  </XStack>
                );
              })}
            </XStack>
          </ScrollView>
          {counted.length > 1 && nth >= 0 ? (
            <Text color="foregroundMuted" fontFamily="mono" fontSize={10}>
              {nth + 1} OF {counted.length}
            </Text>
          ) : null}
        </XStack>
      ) : null}
      {body?.silhouette ? (
        <LakeMap
          data={{ ...body.silhouette, ...(bay ? { bayRing: bay } : {}) }}
          sector={where?.sector}
          point={
            where?.point
              ? { ...where.point.coord, radiusMeters: where.point.radiusMeters }
              : undefined
          }
          height={190}
          {...(long
            ? { label: 'The lake. Tap it to mark the spot on the big map.', onTap: openMap }
            : {
                label: 'The lake, with its ends and sides around it.',
                ring: true,
                offered: partsToOffer(body, where),
                onTapSector: (sector) => change(patchPart(where, sector)),
                ...(placing
                  ? {
                      onTap: (coord) => {
                        // Near a known landmark, the tap takes its name (D202).
                        const marked = pressSpot(where, coord, body, { marksWater, letGo });
                        if (marked === null) return toast(HAZARD_OFF_WATER_WORDS);
                        change(marked);
                        setPlacing(false);
                      },
                    }
                  : {}),
              })}
        />
      ) : null}
      <YStack key={active.id}>
        <WherePicker
          where={where}
          body={body}
          onChange={change}
          onOpenMap={openMap}
          marksWater={marksWater}
          offersWholeLake={active.offersWholeLake === true}
          letGo={letGo?.name ?? null}
          same={samePlaceAs(cards, active.id, body, elsewhere)}
          {...(onAnotherPlace ? { onAnotherPlace: () => another() } : {})}
          took={
            took && {
              where: took,
              ...(onAnotherPlace ? { onKeepBoth: () => another(took) } : {}),
            }
          }
          instrument
          placing={placing}
          onPlacing={setPlacing}
        />
      </YStack>
      <SheetHint>
        {long
          ? 'Find it by name, or tap the lake to mark the spot on the big map.'
          : 'Tap a part on the ring, a bay, or a point on the water.'}
      </SheetHint>
    </QuestionBlock>
  );
}
