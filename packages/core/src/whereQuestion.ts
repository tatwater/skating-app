/**
 * The question each answer's *where* asks, as somebody would say it: "Where was it smooth?", and not "Where is
 * the smooth?". One list for the web and the phone, over the card, the map's banner and the map page alike.
 */

import type { LocatedFieldKey } from './reportSheet';
import { humanizeEnum, SIGHTING_WHERE_QUESTIONS } from './reportView';
import { onlyHeld } from './thicknessOffIce';
import type { ObservedFrom, Sighting, SurfaceTag } from './types';

const SURFACE_WHERE_QUESTIONS: Record<SurfaceTag, string> = {
  glass: 'Where was it like glass?',
  smooth: 'Where was it smooth?',
  rough: 'Where was it rough?',
  bumpy: 'Where was it bumpy?',
  orange_peel: 'Where was the orange peel?',
  rubble: 'Where was the rubble?',
  cracked_surface: 'Where was the surface cracked?',
  snow_covered: 'Where was it snow-covered?',
  drifted: 'Where was it drifted?',
  slushy: 'Where was it slushy?',
  wet: 'Where was it wet?',
  overflow: 'Where was the overflow?',
  frozen_chop: 'Where was the frozen chop?',
  windswept: 'Where was it windswept?',
};

/** The question for the `nth` place of one answer: after the first, where *else* it was. */
export function whereQuestion(field: LocatedFieldKey, type: string, nth = 1): string {
  const question =
    (field === 'sightings'
      ? SIGHTING_WHERE_QUESTIONS[type as Sighting]
      : field === 'surfaceTags'
        ? SURFACE_WHERE_QUESTIONS[type as SurfaceTag]
        : undefined) ?? `Where was the ${humanizeEnum(type).toLowerCase()}?`;
  return nth > 1 ? question.replace(/^Where was/, 'Where else was') : question;
}

/**
 * The question of a thickness. Somebody else's number, and a spot that only held or didn't, were never the
 * author's measuring, and on a report they were told of nothing was, whatever they have typed in it.
 */
export const thicknessWhereQuestion = (
  observedFrom: ObservedFrom | undefined,
  reading: Parameters<typeof onlyHeld>[0] & { method: string },
  /** Open as a spot with no number, before there's an answer in it. */
  spot = false,
): string =>
  spot || observedFrom === 'secondhand' || reading.method === 'told' || onlyHeld(reading)
    ? 'Where was that?'
    : 'Where did you measure?';
