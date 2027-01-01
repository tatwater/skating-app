/**
 * **How it was, from somebody who wasn't on it** (D650): one rule, read by the web, the phone, the server
 * and the emails.
 *
 * *Great*, *Good* and *Fair* each say that the ice was skated and how well. From shore nobody skated it, and
 * secondhand it's somebody else's word, so none of the three is offered, kept or shown there. *Poor* stays:
 * it can only keep somebody off, and nothing that warns is held back (D3). Nobody having said how they saw
 * it reads as on the ice, as everywhere (`seenOffIce`).
 */

import { SKATE_QUALITY_LABELS } from './reportView';
import { type ObservedFrom, SKATE_QUALITIES, type SkateQuality } from './types';
import { seenOffIce } from './whenSeen';

/** The answers that say nothing good of the ice, so anybody may give them. */
const WARNS: ReadonlySet<SkateQuality> = new Set<SkateQuality>(['poor']);

const OFF_ICE_QUALITIES: readonly SkateQuality[] = SKATE_QUALITIES.filter((q) => WARNS.has(q));

/** The answers *How was it?* offers. */
export const qualityChoices = (observedFrom: ObservedFrom | undefined): readonly SkateQuality[] =>
  seenOffIce(observedFrom) ? OFF_ICE_QUALITIES : SKATE_QUALITIES;

/**
 * How it was, as a report may say it: what it's kept with when it's posted, and what every reader is shown.
 * A report kept before the rule is shown by it and isn't rewritten.
 */
export function shownQuality(report: {
  skateQuality?: SkateQuality | undefined;
  observedFrom?: ObservedFrom | undefined;
}): SkateQuality | undefined {
  const { skateQuality, observedFrom } = report;
  return skateQuality !== undefined && qualityChoices(observedFrom).includes(skateQuality)
    ? skateQuality
    : undefined;
}

/** Why the row has *Poor* alone, and which answer of theirs that took off; `null` for a report from the ice. */
export function offIceQualityReason(
  chosen: SkateQuality | undefined,
  observedFrom: ObservedFrom | undefined,
): string | null {
  if (!seenOffIce(observedFrom)) return null;
  const open = 'You can pick Poor, or leave it blank.';
  return chosen !== undefined && shownQuality({ skateQuality: chosen, observedFrom }) === undefined
    ? `We’ve taken off ${SKATE_QUALITY_LABELS[chosen]}, since you weren’t out on the ice. ${open}`
    : `How well it skated is for somebody who was out on it. ${open}`;
}
