/**
 * **A fixture's write of a body, kept true for the audit** (B01-3x). A test that sets a body's state
 * directly — a dormancy, a removal, a depth, an outline — rather than through the write path that
 * makes it, patches the body bare; the convex suite's `afterEach` audit (`test.setup.ts`) then finds
 * the body's map row behind it, as it would a write path that forgot the writer. This patches and
 * then runs the one writer, as every write path does, so the fixture says what it means and the
 * audit stays on for the rest of the test.
 */

import type { Doc, Id } from '../convex/_generated/dataModel';
import type { MutationCtx } from '../convex/_generated/server';
import { syncMapRowOfBody } from '../convex/lib/mapRows';

export async function patchBody(
  ctx: MutationCtx,
  id: Id<'waterBodies'>,
  fields: Partial<Doc<'waterBodies'>>,
): Promise<void> {
  await ctx.db.patch(id, fields);
  const body = await ctx.db.get(id);
  if (body !== null) await syncMapRowOfBody(ctx, body);
}
