import type { LedgerRateRef } from '../../ledgerSearch';
import type { LedgerAccess } from '../ledgerGates';
import type { LedgerWrites } from '../useLedgerWrites';

/**
 * **Rates** and **Change rate** (boards *6.1 | Rates*, *6.1 | Rates | Change Rate*) — a sheet over the
 * ledger while `?rates=1`, with *Change rate* open beside it on `?rate=<meter>.<kind>`. W12 owns this
 * file (and anything under `sheets/`) and keeps its props.
 *
 * - **Its reads, on demand** (only while open): `ledger.rates` (the versions in force and scheduled,
 *   a scheduled one drawn dashed), and in Change rate `ledger.history` (`{ kind: 'rate', meter,
 *   rateKind }`, each line naming its author) and `ledger.repricePreview` for a draft price (the
 *   *Reprices days already metered* box: days, cents before and after, months touched). Paced at
 *   Machinery's ten minutes; a failure is a toast.
 * - **Per unit**: one row per meter with a price typed — Open-Meteo, ORS, Resend, Fly, R2; **no
 *   Anthropic rows** (ruling 2: invoice-only). **Free tiers**: one row per meter with a limit typed,
 *   each in its own period (*10,000 a day*, *10 GB stored*). Both start empty and say so, inviting the
 *   first price and the first limit (ruling 9): nothing ships with a number.
 * - **Change rate**: a price per unit in dollars (to integer micro-dollars) or a limit with its period,
 *   from an effective day (backdated reprices every day since; ahead is a scheduled change), an
 *   optional note. A version that only changes the note is refused by the server — its sentence is
 *   the toast (Ma139).
 * - With `read` access: everything drawn, read-only — no *Change*, no *Save rate*, no preview.
 *
 * PLACEHOLDER (B01-8f-2 seams): draws only its frame until W12 lands.
 */
export type RatesSheetProps = {
  access: LedgerAccess;
  writes: LedgerWrites;
  /** *Change rate* open on this meter's price or limit, or `undefined`. */
  rate?: LedgerRateRef;
  now: number;
  timeZone?: string;
  /** Open *Change rate* on a meter's price or limit, or close it (`undefined`). */
  onRate: (rate: LedgerRateRef | undefined) => void;
  /** Close the sheet (Esc, *Close*). */
  onClose: () => void;
};

export function RatesSheet({ rate }: RatesSheetProps) {
  return (
    <section data-slot="ledger-rates-sheet" data-rate={rate} aria-label="Rates">
      PLACEHOLDER
    </section>
  );
}
