import { Meter } from '@/components/kit/meter';
import { cn } from '@/lib/utils';

import type { PassGroupView } from './passModel';
import { PASS_WORDS as W } from './passWords';

/**
 * **The dressed pass's foot** (D302, the bracketed card's): the kit `Meter` over its line — *3 of 10
 * decided*, *Being computed*, *Starts this week*, or red where the run didn't start or finish (*Not
 * computed — see Machinery*). The meter is not measured (an empty track, never a zero) until the pass
 * has tasks to count, and red with its line. It counts decisions, never conditions (D3).
 */
export function PassFoot({ group }: { group: Extract<PassGroupView, { kind: 'dressed' }> }) {
  return (
    <>
      <Meter
        data-slot="pass-meter"
        value={group.meter?.value ?? null}
        max={group.meter === null ? 1 : Math.max(1, group.meter.max)}
        aria-label={W.meter}
        {...(group.alarm && { tone: 'bad' as const })}
      />
      <span
        data-slot="pass-line"
        data-alarm={group.alarm ? '' : undefined}
        className={cn('leading-none', group.alarm && 'text-bad')}
      >
        {group.line}
      </span>
    </>
  );
}
