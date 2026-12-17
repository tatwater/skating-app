/**
 * **The held-back rows say what the clocks say** (Ma284): for a test that drives the erasure's writers
 * and then checks, with every scheduled job run, that `erasureHolds` holds exactly one row for each
 * item a hold stops — its clock stopped, withdrawn, not parked, and a decision or an open flag on it
 * now (`lib/eraseClock.clockStateOf`'s `heldBack`) — and none for anything else. A writer that moved a
 * clock without its row, or a row without its clock, fails here.
 */
import type { TestConvex } from 'convex-test';
import { clockStateOf, ERASABLE, type ErasableDoc, HOLDABLE } from '../convex/lib/eraseClock';
import { ReadBudget } from '../convex/lib/readBudget';
import type schema from '../convex/schema';

/** Each holdable item whose row and clock disagree, as `kind id: why` — empty when they all agree. */
export async function heldRowDrift(t: TestConvex<typeof schema>): Promise<string[]> {
  return await t.run(async (ctx) => {
    const out: string[] = [];
    const rows = await ctx.db.query('erasureHolds').collect();
    const listed = new Set(rows.map((r) => `${r.targetType} ${r.targetId}`));
    if (listed.size !== rows.length) out.push('a held-back row stands twice');
    for (const kind of HOLDABLE) {
      const docs = (await ctx.db.query(ERASABLE[kind] as 'reports').collect()) as ErasableDoc[];
      for (const doc of docs) {
        const { heldBack } = await clockStateOf(ctx, new ReadBudget(), kind, doc, Date.now());
        const want = doc.eraseAt === undefined && heldBack;
        const key = `${kind} ${doc._id}`;
        if (want !== listed.has(key))
          out.push(`${key}: ${want ? 'held, no row' : 'a row, not held'}`);
        listed.delete(key);
      }
    }
    for (const key of listed) out.push(`${key}: a row for an item that is gone`);
    return out;
  });
}
