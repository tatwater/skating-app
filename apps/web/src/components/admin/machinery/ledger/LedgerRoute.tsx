import { api } from '@skating/convex/api';
import { currentSeason, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { LedgerSearch } from '../ledgerSearch';
import { useLedgerTotals } from '../ledgerTotals';
import { useMachinerySidebar } from '../MachineryRoute';
import { usePacedRead } from '../readClock';
import { type LedgerPageState, LedgerView } from './LedgerView';
import { ledgerAccessOf, writesLedger } from './ledgerGates';
import { ledgerPageOf } from './ledgerModel';
import type { LedgerSeasonView } from './ledgerTypes';
import { useLedgerWake } from './ledgerWake';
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
 *   The sheets close themselves after a landed write (they never hand an id back): closing clears
 *   the pane's params and goes back to the list it was opened from (a cell's, or all), where the
 *   woken `season` read shows the write at once.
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
  // A write the operator just made (or undid) shows at once, never after the pace.
  useLedgerWake(paced.wake);
  useFailureToast(isFailed(asked) ? asked : null, L.SEASON_FAILED, 'ledger-season');
  // Today's typed limits from the frame's `totals` (no read of the page's own): *Free tiers* holds
  // the current month against them, so a limit typed or stopped today shows here as it does on
  // Weather and Health.
  const limitsToday = useLedgerTotals().totals?.limits;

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
            ...(limitsToday !== undefined && { limitsToday }),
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
  // The *Invoices* list as it stands (narrowed to a cell or not): where a closed invoice goes back to.
  const list: LedgerSearch = { ...keep, ...(search.cell !== undefined && { cell: search.cell }) };

  // **The back button.** Opening a pane from the page pushes an entry; closing it (Cancel, Esc, a
  // landed write — the sheets close the pane themselves) goes back to the entry it was opened from,
  // so Back never reopens a pane just closed. A pane the URL opened (a feed row, a pasted link) has
  // no entry of ours behind it: closing replaces it with the page.
  const router = useRouter();
  const pushedPane = useRef(false);
  const paneOpen = search.invoice !== undefined || search.rates === true;
  useEffect(() => {
    if (!paneOpen) pushedPane.current = false;
  }, [paneOpen]);
  const open = useCallback(
    (next: LedgerSearch) => {
      // A pane over a pane replaces it: closing still goes back to where the first was opened from.
      if (paneOpen) return go(next, true);
      pushedPane.current = true;
      go(next);
    },
    [go, paneOpen],
  );
  const close = useCallback(
    (to: LedgerSearch) => {
      if (pushedPane.current) {
        pushedPane.current = false;
        router.history.back();
      } else go(to, true);
    },
    [go, router],
  );

  const invoice = search.invoice;
  const shownInvoice = useRef(invoice);
  shownInvoice.current = invoice;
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
        onClose={() => {
          // A write that lands after the operator moved on (cancelled, then opened another invoice)
          // closes nothing: only the pane it was pressed in, if it is still the one shown.
          if (shownInvoice.current === invoice) close(list);
        }}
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
        onClose={() => close(keep)}
      />
    );

  return (
    <LedgerView
      sidebar={sidebar}
      page={page}
      invoiceSheet={invoiceSheet}
      ratesSheet={ratesSheet}
      onRates={() => open({ ...keep, rates: true })}
      onSeason={(season) => go(season === undefined ? {} : { season })}
      onInvoice={(to) =>
        'cell' in to
          ? go({ ...keep, cell: to.cell })
          : open(
              'invoice' in to
                ? { ...list, invoice: to.invoice }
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
