import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS, type RetentionJob } from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { useRole } from '@/lib/useRole';
import { inboxHref } from '../../inbox/inboxSearch';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { FamilyPage } from '../family/FamilyPage';
import type { FamilySearch } from '../family/familySearch';
import { useMachineryReadClock, usePacedRead } from '../readClock';
import type { LegalHoldsRead } from './LegalHolds';
import type { RetentionDeletionsRead, RetentionWaitingRead } from './retentionModel';
import { retentionSpecOf } from './retentionSpec';
import * as R from './retentionWords';

/**
 * **Machinery › Retention, wired** (B01-8g-1, D375–D380) — the page `/admin/machinery/retention`
 * mounts: the family scaffold (`../family/FamilyPage`, its reads its own: the console's one Health
 * summary and the two day reads) with Retention's spec, built from the page's own two reads:
 *
 * - **`machineryRetention.waiting`** — what the exports, removed-photo and departed-skater sweeps
 *   have waiting (*100+* past its cap);
 * - **`machineryRetention.deletions`** — *Account deletions* (handles only for a viewer the read
 *   lets see people; *Leaving →* People on the same gate).
 *
 * Both take Machinery's ten-minute read clock and are **paced at ten minutes** (`usePacedRead`): an
 * answer that moved is drawn, and the read rests before it's asked again. A failed read is a toast
 * with *Try again* (D268), and what it held isn't drawn as current. Every read waits on
 * `machinery.read`. The selected cron and an open run live in the URL (`familySearch`).
 *
 * No handle and no count of people leaves the page: nothing here sends an event.
 */

/** How long a Retention read rests after an answer that moved. */
export const RETENTION_PACE_MS = MACHINERY_READ_CLOCK_MS;

const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One of the page's reads, paced, its failure said; `undefined` while not in, or failed. */
function usePacedRetentionRead<T>(asked: Loadable<T>, ask: boolean, setAsk: (on: boolean) => void) {
  const paced = usePacedRead(loaded(asked), RETENTION_PACE_MS, same);
  if (paced.ask !== ask) setAsk(paced.ask);
  return isFailed(asked) ? undefined : paced.value;
}

export function RetentionRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const search = useSearch({ strict: false }) as FamilySearch<RetentionJob>;

  const [askWaiting, setAskWaiting] = useState(true);
  const [askDeletions, setAskDeletions] = useState(true);
  // Legal holds, an admin's: live (a hold placed or lifted shows at once), never asked by anyone else.
  const canHold = can('inbox.support.hold');
  const { reads } = useConsoleReadSet({
    waiting: canRead && askWaiting ? read(api.machineryRetention.waiting, { now }) : null,
    deletions: canRead && askDeletions ? read(api.machineryRetention.deletions, { now }) : null,
    holds: canRead && canHold ? read(api.supportHold.list, {}) : null,
  });
  const holdsAsked = reads.holds as Loadable<LegalHoldsRead>;
  useFailureToast(isFailed(holdsAsked) ? holdsAsked : null, R.HOLDS_FAILED, 'retention-holds');
  const holds = isFailed(holdsAsked) ? undefined : loaded(holdsAsked);
  const waitingAsked = reads.waiting as Loadable<RetentionWaitingRead>;
  const deletionsAsked = reads.deletions as Loadable<RetentionDeletionsRead>;
  useFailureToast(
    isFailed(waitingAsked) ? waitingAsked : null,
    R.WAITING_FAILED,
    'retention-waiting',
  );
  useFailureToast(
    isFailed(deletionsAsked) ? deletionsAsked : null,
    R.DELETIONS_FAILED,
    'retention-deletions',
  );
  const waiting = usePacedRetentionRead(waitingAsked, askWaiting, setAskWaiting);
  const deletions = usePacedRetentionRead(deletionsAsked, askDeletions, setAskDeletions);

  const leaving = useMemo(
    () => (
      <Button
        variant="link"
        size="xs"
        data-slot="deletions-leaving"
        onClick={() => void navigate({ to: '/admin/people', search: { lane: 'leaving' } as never })}
      >
        {R.LEAVING_LINK}
      </Button>
    ),
    [navigate],
  );
  const holdLink = useCallback(
    (ticketId: string) => (
      <Button
        variant="link"
        size="xs"
        data-slot="legal-hold-open"
        onClick={() =>
          void navigate({
            href: inboxHref({
              lane: 'all',
              facet: 'all',
              filter: null,
              item: `ticket:${ticketId}`,
              from: null,
            }),
          })
        }
      >
        {R.HOLD_OPEN}
      </Button>
    ),
    [navigate],
  );
  const spec = useMemo(
    () => retentionSpecOf({ waiting, deletions, leaving, holds, holdLink }),
    [waiting, deletions, leaving, holds, holdLink],
  );

  const go = useCallback(
    (next: FamilySearch<RetentionJob>, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/retention',
        search: next as never,
        ...(replace && { replace: true }),
      }),
    [navigate],
  );

  return (
    <FamilyPage
      spec={spec}
      selected={search.job ?? null}
      onSelect={(job) => go({ job }, search.job !== undefined)}
      onBack={() => go({}, true)}
      {...(search.run !== undefined && { openRun: search.run })}
    />
  );
}
