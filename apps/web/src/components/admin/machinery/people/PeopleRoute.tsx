import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS, type PeopleJob } from '@skating/core';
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
import {
  type PeopleFactsRead,
  type PeopleParkedRead,
  type PeopleResetsRead,
  RESET_JOB,
  RETRY_JOB,
  summaryCronOf,
} from './peopleModel';
import { peopleSpecOf } from './peopleSpec';
import * as P from './peopleWords';

/**
 * **Machinery › People, wired** (B01-8i, board 6.13) — the page `/admin/machinery/people` mounts: the
 * family scaffold (`../family/FamilyPage`, its reads its own: the console's one Health summary and the
 * two day reads) with People's spec, built from the page's own three reads:
 *
 * - **`machineryPeople.facts`** — who is suspended now and whose ends next, the rows drift's backlog
 *   and failing refreshes, the Clerk check's unfinished row and its last run (counts only);
 * - **`machineryPeople.resets`** — *Reset this week*, each person named for a viewer who may see them;
 * - **`machineryPeople.parked`** — the parked resets, from their small mirrors.
 *
 * Each takes Machinery's ten-minute read clock and is **paced at ten minutes** (`usePacedRead`): the
 * sweep ticks every 15 minutes and the drift repair every 10, and the page never reads at their pace.
 * A failed read is a toast with *Try again* (D268) — and for the parked resets, *Try again* where the
 * table would be — and what it held isn't drawn as current. Every read waits on `machinery.read`. The
 * daily retry's time and the sweep's parked count come from the console's one Health summary (no read
 * of their own). The selected cron and an open run live in the URL (`familySearch`).
 */

/** How long a People read rests after an answer that moved. */
export const PEOPLE_PACE_MS = MACHINERY_READ_CLOCK_MS;

const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One of the page's reads, paced, its failure said; `undefined` while not in, or failed. */
function usePacedPeopleRead<T>(asked: Loadable<T>, ask: boolean, setAsk: (on: boolean) => void) {
  const paced = usePacedRead(loaded(asked), PEOPLE_PACE_MS, same);
  if (paced.ask !== ask) setAsk(paced.ask);
  return isFailed(asked) ? undefined : paced.value;
}

export function PeopleRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  // The People section is its own gate: a viewer without it is never pointed there.
  const canPeople = can('people.read');
  const now = useMachineryReadClock();
  const search = useSearch({ strict: false }) as FamilySearch<PeopleJob>;
  const { summary } = useHealthSummary();

  const [askFacts, setAskFacts] = useState(true);
  const [askResets, setAskResets] = useState(true);
  const [askParked, setAskParked] = useState(true);
  const { reads } = useConsoleReadSet({
    facts: canRead && askFacts ? read(api.machineryPeople.facts, { now }) : null,
    resets: canRead && askResets ? read(api.machineryPeople.resets, { now }) : null,
    parked: canRead && askParked ? read(api.machineryPeople.parked, { now }) : null,
  });
  const factsAsked = reads.facts as Loadable<PeopleFactsRead>;
  const resetsAsked = reads.resets as Loadable<PeopleResetsRead>;
  const parkedAsked = reads.parked as Loadable<PeopleParkedRead>;
  useFailureToast(isFailed(factsAsked) ? factsAsked : null, P.FACTS_FAILED, 'people-facts');
  useFailureToast(isFailed(resetsAsked) ? resetsAsked : null, P.RESETS_FAILED, 'people-resets');
  useFailureToast(isFailed(parkedAsked) ? parkedAsked : null, P.PARKED_FAILED, 'people-parked');
  const facts = usePacedPeopleRead(factsAsked, askFacts, setAskFacts);
  const resets = usePacedPeopleRead(resetsAsked, askResets, setAskResets);
  const parked = usePacedPeopleRead(parkedAsked, askParked, setAskParked);
  const parkedFailure = isFailed(parkedAsked) ? parkedAsked : null;
  const retry = useMemo(() => summaryCronOf(summary?.crons, RETRY_JOB), [summary]);
  const sweep = useMemo(() => summaryCronOf(summary?.crons, RESET_JOB), [summary]);

  const openPerson = useCallback(
    (id: string) => (
      <Button
        variant="link"
        size="xs"
        data-slot="open-in-people"
        onClick={() =>
          void navigate({ to: '/admin/people/$id', params: { id }, search: {} as never })
        }
      >
        {P.OPEN_IN_PEOPLE}
      </Button>
    ),
    [navigate],
  );
  const peopleLink = useMemo(
    () =>
      canPeople ? (
        <Button
          variant="link"
          size="xs"
          data-slot="people-link"
          onClick={() => void navigate({ to: '/admin/people', search: {} as never })}
        >
          {P.PEOPLE_LINK}
        </Button>
      ) : null,
    [navigate, canPeople],
  );
  const spec = useMemo(
    () =>
      peopleSpecOf({
        facts,
        resets,
        parked,
        retry,
        sweep,
        parkedFailure,
        openPerson,
        peopleLink,
      }),
    [facts, resets, parked, retry, sweep, parkedFailure, openPerson, peopleLink],
  );

  const go = useCallback(
    (next: FamilySearch<PeopleJob>, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/people',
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
