import { api } from '@skating/convex/api';
import { currentSeason, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { LedgerSearch } from '../ledgerSearch';
import { useMachinerySidebar } from '../MachineryRoute';
import { usePacedRead } from '../readClock';
import { type LedgerPageState, LedgerView } from './LedgerView';
import { ledgerAccessOf, writesLedger } from './ledgerGates';
import { ledgerPageOf } from './ledgerModel';
import type { LedgerSeasonView } from './ledgerTypes';
import * as L from './ledgerWords';
import { InvoiceSheet } from './sheets/InvoiceSheet';
import { RatesSheet } from './sheets/RatesSheet';
import { type LedgerWrites, useLiveLedgerWrites } from './useLedgerWrites';

/**
 * **Machinery › Cost ledger, wired** — the page `/admin/machinery/ledger` mounts, beside the sidebar
 * the frame hands it (its *Cost ledger* lane selected).
 *
 * - **The gate** (`ledgerAccessOf`, the one place): without `machinery.read` nothing is read and
 *   nothing is toasted — the page draws its withheld state. With it, `read` draws everything
 *   read-only; `write` (`machinery.ledger`) draws the writes. A read-only admin's `invoice=new` opens
 *   nothing.
 * - **Its one read**: `ledger.season` for the season in the URL (absent: the current one). It takes
 *   no clock, so it re-runs only when an invoice or rate is written or the rollup changes a month
 *   (≤ 4 a day), and it is **paced to ten minutes** (`usePacedRead`, keyed by the season: choosing
 *   another drops the old answer at once). No second summary read: the lane's tail comes from the
 *   frame's `ledger.totals`, never a `totals` of the page's own. The sheets read `rates`, `history`
 *   and `repricePreview` only while open. A failure is a toast with *Try again*, never inline.
 * - **The URL** (`ledgerSearch`): the season, the invoice pane, the Rates sheet and *Change rate*.
 *
 * W11 owns this file (the sheets' mounts keep their props). `writes` overrides the live writes (a
 * test's own).
 */
export function LedgerRoute({ writes: writesOverride }: { writes?: LedgerWrites } = {}) {
  const navigate = useNavigate();
  const { can } = useRole();
  const access = ledgerAccessOf(can);
  const canRead = access !== 'withheld';
  const now = useTickingNow(TICK_MS);
  const sidebar = useMachinerySidebar('ledger');
  const search = useSearch({ strict: false }) as LedgerSearch;
  const liveWrites = useLiveLedgerWrites();
  const writes = writesOverride ?? liveWrites;

  const [ask, setAsk] = useState(true);
  const { reads } = useConsoleReadSet({
    season:
      canRead && ask
        ? read(api.ledger.season, search.season === undefined ? {} : { season: search.season })
        : null,
  });
  const asked = reads.season as Loadable<LedgerSeasonView>;
  const paced = usePacedRead(loaded(asked), LEDGER_SEASON_PACE_MS, sameJson, search.season);
  if (paced.ask !== ask) setAsk(paced.ask);
  useFailureToast(isFailed(asked) ? asked : null, L.SEASON_FAILED, 'ledger-season');

  const page: LedgerPageState = !canRead
    ? { kind: 'withheld' }
    : paced.value === undefined
      ? isFailed(asked)
        ? { kind: 'failed' }
        : { kind: 'loading' }
      : {
          kind: 'view',
          view: ledgerPageOf({
            season: paced.value,
            access,
            now,
            ...(search.cell !== undefined && { cell: search.cell }),
          }),
        };

  const go = useCallback(
    (next: LedgerSearch, replace = false) =>
      void navigate({
        to: '/admin/machinery/ledger',
        search: next as never,
        ...(replace && { replace: true }),
      }),
    [navigate],
  );
  const keep = search.season === undefined ? {} : { season: search.season };

  const invoice = search.invoice;
  const invoiceSheet =
    !canRead ||
    invoice === undefined ||
    (invoice === 'new' && !writesLedger(access)) ? undefined : (
      <InvoiceSheet
        mode={
          invoice === 'new'
            ? {
                kind: 'add',
                ...(search.provider !== undefined && { provider: search.provider }),
                ...(search.month !== undefined && { month: search.month }),
              }
            : {
                kind: 'edit',
                invoiceId: invoice,
                invoice: paced.value?.invoices.find((i) => i.id === invoice) ?? null,
              }
        }
        access={access}
        writes={writes}
        season={paced.value?.season ?? search.season ?? currentSeason(now)}
        now={now}
        onClose={() => go(keep)}
        onSaved={(id) => go({ ...keep, invoice: id }, true)}
      />
    );
  const ratesSheet =
    !canRead || search.rates !== true ? undefined : (
      <RatesSheet
        access={access}
        writes={writes}
        {...(search.rate !== undefined && { rate: search.rate })}
        now={now}
        // A read-only admin may open a rate's history too; the sheet draws no write control.
        onRate={(rate) => go({ ...keep, rates: true, ...(rate !== undefined && { rate }) }, true)}
        onClose={() => go(keep)}
      />
    );

  return (
    <LedgerView
      sidebar={sidebar}
      page={page}
      invoiceSheet={invoiceSheet}
      ratesSheet={ratesSheet}
      onRates={() => go({ ...keep, rates: true })}
      onSeason={(season) => go(season === undefined ? {} : { season })}
      onInvoice={(to) =>
        go(
          'invoice' in to
            ? { ...keep, invoice: to.invoice }
            : 'cell' in to
              ? { ...keep, cell: to.cell }
              : ({ ...keep, invoice: 'new', ...to.add } as LedgerSearch),
        )
      }
      onShowAll={() => go(keep, true)}
      {...(search.season !== undefined && { season: search.season })}
      now={now}
    />
  );
}

/** How long the season read rests after an answer that moved: Machinery's ten minutes. */
export const LEDGER_SEASON_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** The page's clock (the *so far* month, *Last changed*): a minute is plenty. */
const TICK_MS = 60_000;

const sameJson = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);
