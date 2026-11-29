/**
 * **The Cost Ledger's undos** (B01-8f, D226, D227) — the code half of their `undoPolicy.ts` rows:
 *
 * - `add_invoice` → deleted (`delete_invoice`), while the invoice is still live;
 * - `change_invoice` → the fields it replaced put back (its row's `prev`), while the invoice is live
 *   and no later change replaced this one's (the engine's later-row rule);
 * - `delete_invoice` → put back (`restore_invoice`), while it is still deleted;
 * - `restore_invoice` → deleted again;
 * - `set_rate` → the version withdrawn (`withdraw_rate`), while it is not already withdrawn — the
 *   version before it is in force again, and the days it repriced price as they did.
 *
 * Each runs the inverse's own impl in `ledger.ts`, so an undo writes the audit row a press would,
 * gated on `machinery.ledger`. **Seams only (B01-8f-1, X9):** the map is empty until the server
 * builder lands the handlers; until then the engine offers no undo for these verbs.
 */

import type { ModerationAction } from './audit';
import type { UndoHandler } from './undoTypes';

export const LEDGER_UNDO_HANDLERS: Partial<Record<ModerationAction, UndoHandler>> = {};
