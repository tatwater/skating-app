import { createFileRoute } from '@tanstack/react-router';
import { LedgerRoute } from '../components/admin/machinery/ledger/LedgerRoute';
import { validateLedgerSearch } from '../components/admin/machinery/ledgerSearch';

/**
 * Machinery › Cost ledger (B01-8f, D360–D363): what the app and the founder's tooling cost this
 * season, the invoices he types beside the meters' estimates, and the prices and free-tier limits he
 * keeps. Admins only: dollars never reach a moderator. Its search (the season, the invoice pane, the
 * Rates sheet and the rate being changed) is validated, never trusted. This file is only the route
 * binding; the page lives in `components/admin/machinery/ledger/LedgerRoute`.
 */
export const Route = createFileRoute('/admin/machinery/ledger')({
  validateSearch: validateLedgerSearch,
  component: () => <LedgerRoute />,
});
