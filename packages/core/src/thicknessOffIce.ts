/**
 * **A thickness, from somebody who wasn't out on the ice** (D728): one rule, read by the web, the phone, the
 * server and the emails, as {@link shownQuality} is of how it was (D703).
 *
 * *Held me* says that somebody stood on it and it took them, and *Everywhere I tested* that they went about on
 * it. From shore nobody did, and secondhand it's somebody else's word, so neither is offered, kept or shown
 * there. *Didn't hold* stays wherever it was said: it can only keep somebody off, and it brings the thin-ice
 * warning with it (D3). Nobody having said how they saw it reads as on the ice, as everywhere (`seenOffIce`).
 */

import type { ThicknessReadingInput } from './report';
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

/**
 * What pressing that has already said: secondhand there's one answer, it's on the button, and it's what brings
 * the thin-ice warning, so the spot opens with it chosen (D748). On the ice it's theirs to say which of the two.
 */
export const spotSaysFirst = (
  observedFrom: ObservedFrom | undefined,
): { method: 'told'; supportable: boolean } | null => {
  const [only, ...others] = heldChoices(observedFrom);
  return only === undefined || others.length > 0 ? null : { method: 'told', supportable: only };
};

/**
 * Does a spot say only what its button did, with no place either? Then it's as good as blank: the same button
 * again adds no second one, and the other button makes it a measurement instead (D748).
 */
export const onlySaysFirst = (
  observedFrom: ObservedFrom | undefined,
  reading: ThicknessReadingInput,
): boolean => {
  const first = spotSaysFirst(observedFrom);
  return (
    first !== null &&
    reading.method === first.method &&
    reading.supportable === first.supportable &&
    onlyHeld(reading) &&
    reading.where === undefined &&
    reading.coord === undefined &&
    reading.note === undefined
  );
};

/**
 * Is the one chosen kept until the other is, on a spot with no number (D502)? It's all such a spot says. With
 * only the one answer there's no other to go to, so pressing it takes it off (D748), unless it isn't one they
 * could give again from here: a slip would lose a spot that didn't hold.
 */
export const heldStays = (
  observedFrom: ObservedFrom | undefined,
  { method }: Omit<NonNullable<Parameters<typeof heldChoices>[1]>, 'supportable'> = {},
): boolean => heldChoices(observedFrom, { ...(method ? { method } : {}) }).length !== 1;

/** On a spot whose place they've given and not whether it held: with only *Didn't hold them* to say, that it's that. */
export const spotUnsaidWords = (
  observedFrom: ObservedFrom | undefined,
  method?: ThicknessReading['method'],
): string => {
  const choices = heldChoices(observedFrom, { ...(method ? { method } : {}) });
  if (choices.length === 0)
    return 'This spot isn’t on your report yet. Give it a number, or remove it.';
  if (choices.length === 1)
    return 'If it didn’t hold them, say so. Otherwise give it a number, or remove it. This spot isn’t on your report yet.';
  return heldTheirs(observedFrom, method)
    ? 'Now say if it held them. This spot isn’t on your report until you do.'
    : 'Now say if it held you. This spot isn’t on your report until you do.';
};

/** On a measurement whose place they've given and no number. */
export const MEASUREMENT_UNSAID_WORDS =
  'This measurement isn’t on your report yet. Give it a number, or remove it.';

/** What *Post* says while a reading has its place and nothing else (core `placedUnsaid`). */
export const PLACED_UNSAID_POST =
  'One of your spots has a place, but doesn’t say how the ice was there. Finish it or remove it, then try again.';

type HeldOnly = Pick<
  ThicknessReading,
  'supportable' | 'valueCm' | 'minCm' | 'maxCm' | 'pokeCount'
> & {
  method?: string;
};

/** Is this reading only *held* or *didn't hold*, with no figure and no count? */
export const onlyHeld = (r: HeldOnly): boolean =>
  r.supportable !== undefined &&
  r.valueCm === undefined &&
  r.minCm === undefined &&
  r.maxCm === undefined &&
  r.pokeCount === undefined;

/**
 * What the readings may be said of: off the ice, never everywhere they tested. Nor with nothing among them that
 * they tested themselves for how thick it was: a figure they were told, and a spot that held or didn't (D765).
 */
export const scopeChoices = (
  observedFrom: ObservedFrom | undefined,
  readings: readonly HeldOnly[] = [],
): readonly ThicknessScope[] =>
  seenOffIce(observedFrom) ||
  (readings.length > 0 && readings.every((r) => r.method === 'told' || onlyHeld(r)))
    ? THICKNESS_SCOPES.filter((scope) => scope !== 'everywhere_tested')
    : THICKNESS_SCOPES;

/** Does this reading say something from where its author was? A spot that only held them doesn't, off the ice. */
export const saidFrom = (observedFrom: ObservedFrom | undefined, r: HeldOnly): boolean =>
  !(seenOffIce(observedFrom) && r.supportable === true && onlyHeld(r));

/**
 * How thick it was, as a report may say it: what it's kept with when it's posted, and what every reader is
 * shown. Its figures stay as they were given; only who stood on it goes. A report kept before the rule is shown
 * by it and isn't rewritten. `undefined` with no reading left. *Everywhere I tested* goes too where
 * these readings couldn't have been given it (`scopeChoices`).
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
    ...(scope !== undefined && scopeChoices(observedFrom, readings).includes(scope)
      ? { scope }
      : {}),
  };
}
