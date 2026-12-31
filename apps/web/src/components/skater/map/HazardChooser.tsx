import {
  HAZARD_TYPE_LABELS,
  type HazardTold,
  type HazardToTell,
  type HazardType,
  type PlaceNamesNear,
  tellHazardsApart,
  type Units,
} from '@skating/core';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { HazardMark, MARK_BOX } from '@/components/kit/map-marks';
import {
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
} from '@/components/kit/popover';
import { useUnits } from '@/lib/units';
import { hazardSentence } from '../panels/panelTime';
import type { HazardMarkModel } from './mapDerive';
import { isSecondPress } from './openedPress';

export const hazardName = (type: string): string =>
  HAZARD_TYPE_LABELS[type as HazardType] ?? 'Hazard';

/** "3 hazards here": what one mark for several says, and the head of the list it opens. One may come off while it's up. */
export const hazardsHere = (count: number): string =>
  `${count} ${count === 1 ? 'hazard' : 'hazards'} here`;

/**
 * What a mark says of several that aren't together: how many are around, and never that they're here. The map
 * is only too far out to show where each one is.
 */
export function hazardsAround(hazards: readonly Pick<HazardMarkModel, 'bodyId'>[]): string {
  const lakes = new Set(hazards.map((h) => h.bodyId)).size;
  return `${hazards.length} hazards ${lakes > 1 ? `on ${lakes} lakes` : 'in this part of the lake'}`;
}
/** What pressing it does, under a mouse and to whoever hears it. */
export const LOOK_CLOSER = 'Press to look closer';

/** A hazard's name, and what was last said of a crossing with it: "Ridge crossing (reported dicey)". */
export const hazardCalled = (hazard: HazardMarkModel): string =>
  hazardName(hazard.hazardType) +
  (hazard.answered === undefined ? '' : ` (${hazard.answered.toLowerCase()})`);

/**
 * What tells one from another: where it is, when it was seen, in its page's own sentence, and how it was
 * drawn. What was said of a crossing comes first, or a warning about it would read as one more sighting (D3).
 */
export function hazardChoiceLine(
  hazard: HazardMarkModel,
  now: number,
  told: HazardTold | undefined = tellMarksApart([hazard]).get(hazard.id),
): string {
  return [
    hazard.answered,
    told?.where,
    hazard.seen && hazardSentence(hazard.seen, now),
    told?.drawn,
  ]
    .filter((part) => typeof part === 'string')
    .join(' · ');
}

const tellMarksApart = (
  hazards: readonly HazardMarkModel[],
  place?: PlaceNamesNear,
  units?: Units,
): Map<string, HazardTold> =>
  tellHazardsApart(
    hazards.map(({ id, hazardType, geometryKind, tell }) => ({
      id,
      type: hazardType as HazardType,
      geometryKind: geometryKind as HazardToTell['geometryKind'],
      ...tell,
    })),
    place,
    units,
  );

/**
 * **Which one?** The hazards under one press of the map, where one mark stands for several or their areas
 * lie over each other: each a row that opens it. The latest seen is first.
 */
export function HazardChooser({
  hazards,
  spread = false,
  at,
  openId,
  now,
  place,
  onChoose,
  onClose,
}: {
  hazards: readonly HazardMarkModel[];
  /** They aren't together, and the map can't get close enough to say so itself. */
  spread?: boolean;
  /** Where in the window the press meant. */
  at: { x: number; y: number };
  /** The hazard whose page is open, if it's one of them. */
  openId: string | null;
  now: number;
  /** The named places of the lake they're all on, when that's the one that's open. */
  place?: PlaceNamesNear | undefined;
  onChoose: (hazardId: string, press: ReactMouseEvent) => void;
  onClose: () => void;
}) {
  const latest = (h: HazardMarkModel) =>
    h.seen ? (h.seen.clusterLastConfirmedAt ?? h.seen.lastConfirmedAt) : 0;
  const rows = [...hazards].sort((a, b) => latest(b) - latest(a));
  const told = tellMarksApart(hazards, place, useUnits());
  const anchor = {
    getBoundingClientRect: () =>
      new DOMRect(at.x - MARK_BOX / 2, at.y - MARK_BOX / 2, MARK_BOX, MARK_BOX),
  };
  return (
    <Popover
      open
      onOpenChange={(open, { event }) => {
        // The second press of a double tap is nobody's: it neither chooses nor puts the list away.
        if (!open && !(event instanceof MouseEvent && isSecondPress(event))) onClose();
      }}
    >
      <PopoverContent
        anchor={anchor}
        align="center"
        data-slot="hazard-chooser"
        className="w-[min(19rem,calc(100vw-2rem))]"
      >
        <PopoverHeader>
          <PopoverTitle>
            {spread && hazards.length > 1 ? hazardsAround(hazards) : hazardsHere(hazards.length)}
          </PopoverTitle>
        </PopoverHeader>
        <PopoverBody className="gap-0 p-0">
          {rows.map((h) => (
            <button
              key={h.id}
              type="button"
              data-attr="map-hazard-choice"
              data-choice={h.id}
              aria-current={h.id === openId || h.memberIds?.includes(openId ?? '') || undefined}
              onClick={(event) => onChoose(h.id, event)}
              className="flex w-full shrink-0 cursor-pointer items-start gap-(--space-2_5) border-0 border-b border-solid border-line bg-transparent px-(--space-3_5) py-(--space-3) text-left text-fg outline-none last:border-b-0 hover:bg-lift-08 focus-visible:shadow-focus aria-[current=true]:bg-lift-08"
            >
              <HazardMark tone={h.tone} glyph className="mt-0.5" />
              <span className="flex min-w-0 flex-col gap-(--space-0_5)">
                <span className="text-row leading-snug font-semibold">
                  {hazardName(h.hazardType)}
                </span>
                <span className="text-assist leading-snug text-fg2">
                  {hazardChoiceLine(h, now, told.get(h.id))}
                </span>
              </span>
            </button>
          ))}
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}
