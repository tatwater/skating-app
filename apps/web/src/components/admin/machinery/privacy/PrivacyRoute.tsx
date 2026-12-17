import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS, type PrivacyJob } from '@skating/core';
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
  dailyRetryOf,
  type PrivacyHeadRead,
  type PrivacyParkedRead,
  type PrivacySettlementsRead,
} from './privacyModel';
import { privacySpecOf } from './privacySpec';
import * as P from './privacyWords';

/**
 * **Machinery › Privacy, wired** (B01-8i, board 6.11) — the page `/admin/machinery/privacy` mounts:
 * the family scaffold (`../family/FamilyPage`, its reads its own: the console's one Health summary and
 * the two day reads) with Privacy's spec, built from the page's own three reads:
 *
 * - **`machineryPrivacy.head`** — per kind, what is waiting out its 30 days, what is due and what a
 *   decision or a flag holds back (or that it isn't counted yet), the next due; the consent record's
 *   due purges, its first purge, and the readings past their 30 days;
 * - **`machineryPrivacy.settlements`** — the photo settlements owed, moving and parked;
 * - **`erasure.parked`** — the parked items and settlements, as the erasure lists them.
 *
 * All three are **paced at ten minutes** (`usePacedRead`), the first two on Machinery's ten-minute
 * read clock. A failed read is a toast with *Try again* (D268) — and *Try again* where its section
 * would be — and what it held isn't drawn as current. Every read waits on `machinery.read`. The daily
 * retry's time comes from the console's one Health summary (no read of its own). The selected cron and
 * an open run live in the URL (`familySearch`).
 *
 * Counts, kinds and short ids only: no person's name or handle is read for this page or drawn on it,
 * and nothing here sends an event.
 */

/** How long a Privacy read rests after an answer that moved. */
export const PRIVACY_PACE_MS = MACHINERY_READ_CLOCK_MS;

const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One of the page's reads, paced, its failure said; `undefined` while not in, or failed. */
function usePacedPrivacyRead<T>(asked: Loadable<T>, ask: boolean, setAsk: (on: boolean) => void) {
  const paced = usePacedRead(loaded(asked), PRIVACY_PACE_MS, same);
  if (paced.ask !== ask) setAsk(paced.ask);
  return isFailed(asked) ? undefined : paced.value;
}

export function PrivacyRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const search = useSearch({ strict: false }) as FamilySearch<PrivacyJob>;
  const { summary } = useHealthSummary();

  const [askHead, setAskHead] = useState(true);
  const [askSettlements, setAskSettlements] = useState(true);
  const [askParked, setAskParked] = useState(true);
  const { reads } = useConsoleReadSet({
    head: canRead && askHead ? read(api.machineryPrivacy.head, { now }) : null,
    settlements: canRead && askSettlements ? read(api.machineryPrivacy.settlements, { now }) : null,
    parked: canRead && askParked ? read(api.erasure.parked, {}) : null,
  });
  const headAsked = reads.head as Loadable<PrivacyHeadRead>;
  const settlementsAsked = reads.settlements as Loadable<PrivacySettlementsRead>;
  const parkedAsked = reads.parked as Loadable<PrivacyParkedRead>;
  useFailureToast(isFailed(headAsked) ? headAsked : null, P.HEAD_FAILED, 'privacy-head');
  useFailureToast(
    isFailed(settlementsAsked) ? settlementsAsked : null,
    P.SETTLEMENTS_FAILED,
    'privacy-settlements',
  );
  useFailureToast(isFailed(parkedAsked) ? parkedAsked : null, P.PARKED_FAILED, 'privacy-parked');
  const head = usePacedPrivacyRead(headAsked, askHead, setAskHead);
  const settlements = usePacedPrivacyRead(settlementsAsked, askSettlements, setAskSettlements);
  const parked = usePacedPrivacyRead(parkedAsked, askParked, setAskParked);
  const headFailure = isFailed(headAsked) ? headAsked : null;
  const settlementsFailure = isFailed(settlementsAsked) ? settlementsAsked : null;
  const parkedFailure = isFailed(parkedAsked) ? parkedAsked : null;
  const dailyRetry = useMemo(() => dailyRetryOf(summary?.crons), [summary]);

  const retentionLink = useMemo(
    () => (
      <Button
        variant="link"
        size="xs"
        data-slot="retention-link"
        onClick={() => void navigate({ to: '/admin/machinery/retention', search: {} as never })}
      >
        {P.RETENTION_LINK}
      </Button>
    ),
    [navigate],
  );
  const spec = useMemo(
    () =>
      privacySpecOf({
        head,
        settlements,
        parked,
        dailyRetry,
        failures: { head: headFailure, settlements: settlementsFailure, parked: parkedFailure },
        retentionLink,
      }),
    [
      head,
      settlements,
      parked,
      dailyRetry,
      headFailure,
      settlementsFailure,
      parkedFailure,
      retentionLink,
    ],
  );

  const go = useCallback(
    (next: FamilySearch<PrivacyJob>, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/privacy',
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
