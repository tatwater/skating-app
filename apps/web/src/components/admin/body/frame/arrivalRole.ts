import { type RefusalWords, sayRefusal } from '@/components/admin/said';

/**
 * **An arrival's role check** (B01-7c): one gate for every link that arms a Body console tool — an
 * Inbox bay ask (`?task=`), a landmark to draw as a bay (`?promote=`), a chord re-fit's bay whose
 * mouth to move (`?mouth=`) and a skater's landmark ask (`?landmarkAsk=`).
 *
 * `allowed` is whether the viewer may do what the arrival arms, `undefined` while the role is read.
 * Returns `'wait'` until it is read (the arrival stays in the address), `'take'` when the viewer may,
 * and `'refused'` once a toast has said why — the caller drops the arrival and arms nothing. A tool
 * the server would refuse is never drawn (D217), so a link must not arm one either.
 */
export function arrivalRole(
  allowed: boolean | undefined,
  refusal: RefusalWords,
): 'wait' | 'take' | 'refused' {
  if (allowed === undefined) return 'wait';
  if (allowed) return 'take';
  sayRefusal(refusal);
  return 'refused';
}
