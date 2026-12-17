/**
 * **A legal hold on a support conversation, server side** (B06, D458): the writes every door shares.
 *
 * - A held ticket carries `legalHold` (`held`, then `accountGone` once its account's deletion passed
 *   it by) and its hold's record, with the admin's note, lives in `supportLegalHolds`, off the
 *   app-sized ticket row. No erase door reads a held ticket at all: each reads only the rows with no
 *   hold, at the index (`lib/supportLookups.erasableFromEmail`, `erasableOfClerkUser`), since an erase
 *   that deletes as it reads, with no cursor, would stop on a skipped row and never pass it.
 * - **The account erase stamps** each `held` ticket it would have reached ({@link stampAccountGone}):
 *   the stamp moves it out of the `held` range, so the read that found it converges, and the
 *   conversation becomes a closed record that takes no reply and no mail.
 * - **The record outlives the lift** for `LEGAL_HOLD_SETTINGS.keepAfterLiftMs`, then the daily support
 *   clear deletes it a page at a time ({@link purgeLiftedHolds}).
 *
 * The guard `legalHoldWriters` holds every writer of `legalHold` and of `supportLegalHolds` to the
 * list it keeps.
 */

import { LEGAL_HOLD_SETTINGS, legalHoldRecordCutoff } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import type { ReadBudget } from './readBudget';
import { currentHoldRecord } from './supportLookups';

/**
 * A `held` ticket the account erase reached, stamped `accountGone`, and its current record given the
 * moment (`accountGoneAt`). Nothing on it is deleted: it keeps exactly what it has (L1). Charged to
 * `budget`: the record's read, and a write of each row. The caller read and charged the ticket.
 */
export async function stampAccountGone(
  ctx: MutationCtx,
  ticket: Doc<'supportTickets'>,
  now: number,
  budget: ReadBudget,
): Promise<void> {
  // Named `hold`, not `record`: a consent record's patches are what `record` names (a guard reads it).
  const hold = await budget.measured('supportLegalHold', () => currentHoldRecord(ctx, ticket._id));
  budget.touch('supportTicket');
  await ctx.db.patch(ticket._id, { legalHold: 'accountGone' });
  if (hold) {
    budget.touch('supportLegalHold');
    await ctx.db.patch(hold._id, { accountGoneAt: now });
  }
}

/**
 * **One page of lifted holds' records past their keep, deleted** (`by_lifted_at`, both bounds: the
 * index is not sparse, and a hold still standing sorts first under `undefined`), at most
 * `LEGAL_HOLD_SETTINGS.purgePage`. The audit rows stay, with who and when and no note. Returns how
 * many it deleted and whether a page's worth was due (the next run takes the rest).
 */
export async function purgeLiftedHolds(
  ctx: MutationCtx,
  now: number,
): Promise<{ cleared: number; more: boolean }> {
  const page = LEGAL_HOLD_SETTINGS.purgePage;
  const due = await ctx.db
    .query('supportLegalHolds')
    .withIndex('by_lifted_at', (q) =>
      q.gte('liftedAt', 0).lt('liftedAt', legalHoldRecordCutoff(now)),
    )
    .take(page + 1);
  for (const row of due.slice(0, page)) await ctx.db.delete(row._id);
  return { cleared: Math.min(due.length, page), more: due.length > page };
}
