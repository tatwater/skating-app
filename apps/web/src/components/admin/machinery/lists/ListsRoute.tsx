import { api } from '@skating/convex/api';
import { type ListsJob, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { FamilyPage } from '../family/FamilyPage';
import type { FamilySearch } from '../family/familySearch';
import { useHealthSummary } from '../healthSummary';
import { useMachineryReadClock, usePacedRead } from '../readClock';
import { LastSixHours } from './ListsSections';
import { dailyRetryOf, type ListsHeadRead, type ListsParkedRead } from './listsModel';
import { listsSpecOf } from './listsSpec';
import * as L from './listsWords';

/**
 * **Machinery › Lists, wired** (B01-8i, board 6.12) — the page `/admin/machinery/lists` mounts: the
 * family scaffold (`../family/FamilyPage`, its reads its own: the console's one Health summary and the
 * two day reads) with Lists' spec, built from the page's own two reads:
 *
 * - **`machineryLists.head`** — the queue's waiting and parked (*500+* past the cap), the laps, the
 *   drain's busy spell, the Corpus tasks drift found;
 * - **`machineryLists.parked`** — the parked library bodies, named from their rows (*Not listed yet*
 *   for a body with none: its document is never read here).
 *
 * Both take Machinery's ten-minute read clock and are **paced at ten minutes** (`usePacedRead`): the
 * crons tick every one to three minutes, and the page never reads at their pace. A failed read is a
 * toast with *Try again* (D268) — and for the parked bodies, *Try again* where the table would be —
 * and what it held isn't drawn as current. Every read waits on `machinery.read`. The daily retry's
 * time comes from the console's one Health summary (no read of its own). The selected cron and an
 * open run live in the URL (`familySearch`).
 */

/** How long a Lists read rests after an answer that moved. */
export const LISTS_PACE_MS = MACHINERY_READ_CLOCK_MS;

const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One of the page's reads, paced, its failure said; `undefined` while not in, or failed. */
function usePacedListsRead<T>(asked: Loadable<T>, ask: boolean, setAsk: (on: boolean) => void) {
  const paced = usePacedRead(loaded(asked), LISTS_PACE_MS, same);
  if (paced.ask !== ask) setAsk(paced.ask);
  return isFailed(asked) ? undefined : paced.value;
}

export function ListsRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const search = useSearch({ strict: false }) as FamilySearch<ListsJob>;
  const { summary } = useHealthSummary();

  const [askHead, setAskHead] = useState(true);
  const [askParked, setAskParked] = useState(true);
  const { reads } = useConsoleReadSet({
    head: canRead && askHead ? read(api.machineryLists.head, { now }) : null,
    parked: canRead && askParked ? read(api.machineryLists.parked, { now }) : null,
  });
  const headAsked = reads.head as Loadable<ListsHeadRead>;
  const parkedAsked = reads.parked as Loadable<ListsParkedRead>;
  useFailureToast(isFailed(headAsked) ? headAsked : null, L.HEAD_FAILED, 'lists-head');
  useFailureToast(isFailed(parkedAsked) ? parkedAsked : null, L.PARKED_FAILED, 'lists-parked');
  const head = usePacedListsRead(headAsked, askHead, setAskHead);
  const parked = usePacedListsRead(parkedAsked, askParked, setAskParked);
  const parkedFailure = isFailed(parkedAsked) ? parkedAsked : null;
  const dailyRetry = useMemo(() => dailyRetryOf(summary?.crons), [summary]);

  const openBody = useCallback(
    (id: string) => void navigate({ to: '/admin/body/$id', params: { id }, search: {} as never }),
    [navigate],
  );
  const corpusLink = useMemo(
    () => (
      <Button
        variant="link"
        size="xs"
        data-slot="corpus-link"
        onClick={() => void navigate({ to: '/admin/corpus', search: {} as never })}
      >
        {L.CORPUS_LINK}
      </Button>
    ),
    [navigate],
  );
  const spec = useMemo(
    () =>
      listsSpecOf({
        head,
        parked,
        dailyRetry,
        parkedFailure,
        openBody,
        corpusLink,
        strip: (job, at) => (
          <LastSixHours
            job={job}
            sparse={at.cron.record === 'sparse'}
            now={at.now}
            {...(at.timeZone !== undefined && { timeZone: at.timeZone })}
          />
        ),
      }),
    [head, parked, dailyRetry, parkedFailure, openBody, corpusLink],
  );

  const go = useCallback(
    (next: FamilySearch<ListsJob>, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/lists',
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
