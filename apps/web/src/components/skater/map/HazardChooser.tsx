import { HAZARD_TYPE_LABELS, type HazardType } from '@skating/core';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { HazardMark, MARK_BOX } from '@/components/kit/map-marks';
import {
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
} from '@/components/kit/popover';
import { hazardSeenParts } from '../panels/panelTime';
import type { HazardMarkModel } from './mapDerive';
import { isSecondPress } from './openedPress';

/** How each kind of drawing is said, for two hazards that are otherwise the same words. */
const DRAWN: Record<string, string> = {
  point_radius: 'A spot',
  line: 'A line',
  polygon: 'An area',
};

export const hazardName = (type: string): string =>
  HAZARD_TYPE_LABELS[type as HazardType] ?? 'Hazard';

/** "3 hazards here": what one mark for several says, and the head of the list it opens. */
export const hazardsHere = (count: number): string => `${count} hazards here`;

/**
 * What tells one from another: how it was drawn and when it was seen, in its page's own words. Never how
 * sure it is, but that nobody has confirmed it (D3).
 */
export function hazardChoiceLine(hazard: HazardMarkModel, now: number): string {
  const seen = hazard.seen ? hazardSeenParts(hazard.seen, now) : null;
  return [
    hazard.geometryKind === undefined ? undefined : DRAWN[hazard.geometryKind],
    seen?.when,
    seen?.again,
    hazard.provisional ? 'not yet confirmed' : undefined,
  ]
    .filter((part) => typeof part === 'string')
    .join(' · ');
}

/**
 * **Which one?** The hazards under one press of the map, where one mark stands for several or their areas
 * lie over each other: each a row that opens it. The latest seen is first.
 */
export function HazardChooser({
  hazards,
  at,
  openId,
  now,
  onChoose,
  onClose,
}: {
  hazards: readonly HazardMarkModel[];
  /** Where in the window the press meant. */
  at: { x: number; y: number };
  /** The hazard whose page is open, if it's one of them. */
  openId: string | null;
  now: number;
  onChoose: (hazardId: string, press: ReactMouseEvent) => void;
  onClose: () => void;
}) {
  const latest = (h: HazardMarkModel) =>
    h.seen ? (h.seen.clusterLastConfirmedAt ?? h.seen.lastConfirmedAt) : 0;
  const rows = [...hazards].sort((a, b) => latest(b) - latest(a));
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
          <PopoverTitle>{hazardsHere(hazards.length)}</PopoverTitle>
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
                  {hazardChoiceLine(h, now)}
                </span>
              </span>
            </button>
          ))}
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}
