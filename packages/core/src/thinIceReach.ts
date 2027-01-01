/**
 * **How far somebody went on thin ice, if they weren't on it** (D703): the same rule as *How was it?*'s
 * (`howItWas.ts`). *Stepped on it* and *Skated it* each say they were out there, so from shore, or told of
 * it, neither is offered, kept or shown. *Checked from shore* and *Stayed near shore* are as true of a look,
 * and so are what they had with them and who they were with.
 */

import { THIN_ICE_REACHES, type ThinIceContext, type ThinIceReach } from './thinIce';
import type { ObservedFrom } from './types';
import { seenOffIce } from './whenSeen';

/** The answers that say they were on it. */
const ON_IT: ReadonlySet<ThinIceReach> = new Set<ThinIceReach>(['stepped_on', 'skated_it']);

const OFF_ICE_REACHES: readonly ThinIceReach[] = THIN_ICE_REACHES.filter((r) => !ON_IT.has(r));

/** The answers *How far did you go?* offers. */
export const reachChoices = (observedFrom: ObservedFrom | undefined): readonly ThinIceReach[] =>
  seenOffIce(observedFrom) ? OFF_ICE_REACHES : THIN_ICE_REACHES;

/** The thin-ice answers as a report may give them: what it's posted with, and what every reader is shown. */
export function shownThinIceContext(
  context: ThinIceContext | undefined,
  observedFrom: ObservedFrom | undefined,
): ThinIceContext | undefined {
  if (context?.reach === undefined || reachChoices(observedFrom).includes(context.reach))
    return context;
  const { reach: _, ...rest } = context;
  return Object.keys(rest).length > 0 ? rest : undefined;
}
