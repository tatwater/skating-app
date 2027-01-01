/**
 * **A thickness, from somebody who wasn't out on the ice** (D728): one rule, read by the web, the phone, the
 * server and the emails, as {@link shownQuality} is of how it was (D703).
 *
 * *Held me* says that somebody stood on it and it took them, and *Everywhere I tested* that they went about on
 * it. From shore nobody did, and secondhand it's somebody else's word, so neither is offered, kept or shown
 * there. *Didn't hold* stays wherever it was said: it can only keep somebody off, and it brings the thin-ice
 * warning with it (D3). Nobody having said how they saw it reads as on the ice, as everywhere (`seenOffIce`).
 */

import type { ThicknessReading } from './reportView';
import { type ObservedFrom, THICKNESS_SCOPES, type ThicknessScope } from './types';
import { seenOffIce } from './whenSeen';

/** The question, and its answers, of the skater and of somebody else who told them. */
export const HELD_QUESTIONS = { mine: 'Did it hold you?', theirs: 'Did it hold them?' } as const;
export const HELD_ANSWERS = {
  mine: { held: 'Held me', didnt: "Didn't hold me" },
  theirs: { held: 'Held them', didnt: "Didn't hold them" },
} as const;

export const THICKNESS_SCOPE_LABELS: Record<ThicknessScope, string> = {
  everywhere_tested: 'Everywhere I tested',
  at_spot: 'At this spot',
};

/** Is this reading of ice somebody else was on, so it's *them* that it held? */
export const heldTheirs = (
  observedFrom: ObservedFrom | undefined,
  method?: ThicknessReading['method'],
): boolean => observedFrom === 'secondhand' || method === 'told';

/**
 * The answers *Did it hold you?* offers. Off the ice nobody stood on it, so it isn't asked, except of ice
 * somebody else was on, which may not have held them. One that didn't hold is among them while it's the answer:
 * it still posts, so it has to be there to take off.
 */
export function heldChoices(
  observedFrom: ObservedFrom | undefined,
  reading: { method?: ThicknessReading['method']; supportable?: boolean | undefined } = {},
): readonly boolean[] {
  if (!seenOffIce(observedFrom)) return [true, false];
  return heldTheirs(observedFrom, reading.method) || reading.supportable === false ? [false] : [];
}

/**
 * The way in to a spot with no number, which is only whether it held: `null` from shore, where nobody was on it
 * to say. Of ice somebody else was on, it's that it didn't.
 */
export const addSpotWords = (observedFrom: ObservedFrom | undefined): string | null =>
  !seenOffIce(observedFrom)
    ? "+ A spot that held or didn't"
    : heldTheirs(observedFrom)
      ? "+ A spot that didn't hold"
      : null;

/** What the readings may be said of: off the ice, never everywhere they tested. */
export const scopeChoices = (observedFrom: ObservedFrom | undefined): readonly ThicknessScope[] =>
  seenOffIce(observedFrom)
    ? THICKNESS_SCOPES.filter((scope) => scope !== 'everywhere_tested')
    : THICKNESS_SCOPES;

type HeldOnly = Pick<ThicknessReading, 'supportable' | 'valueCm' | 'minCm' | 'maxCm' | 'pokeCount'>;

/** Is this reading only *held* or *didn't hold*, with no figure and no count? */
export const onlyHeld = (r: HeldOnly): boolean =>
  r.supportable !== undefined &&
  r.valueCm === undefined &&
  r.minCm === undefined &&
  r.maxCm === undefined &&
  r.pokeCount === undefined;

/** Does this reading say something from where its author was? A spot that only held them doesn't, off the ice. */
export const saidFrom = (observedFrom: ObservedFrom | undefined, r: HeldOnly): boolean =>
  !(seenOffIce(observedFrom) && r.supportable === true && onlyHeld(r));

/**
 * How thick it was, as a report may say it: what it's kept with when it's posted, and what every reader is
 * shown. Its figures stay as they were given; only who stood on it goes. A report kept before the rule is shown
 * by it and isn't rewritten. `undefined` with no reading left.
 */
export function shownThickness<R extends HeldOnly>(report: {
  iceThickness?: { readings: readonly R[]; scope?: ThicknessScope } | undefined;
  observedFrom?: ObservedFrom | undefined;
}): { readings: R[]; scope?: ThicknessScope } | undefined {
  const { iceThickness, observedFrom } = report;
  if (iceThickness === undefined) return undefined;
  const off = seenOffIce(observedFrom);
  const readings = iceThickness.readings
    .filter((r) => saidFrom(observedFrom, r))
    .map((r) => {
      if (!off || r.supportable !== true) return r;
      const { supportable: _stood, ...figure } = r;
      return figure as R;
    });
  if (readings.length === 0) return undefined;
  const { scope } = iceThickness;
  return {
    readings,
    ...(scope !== undefined && scopeChoices(observedFrom).includes(scope) ? { scope } : {}),
  };
}
