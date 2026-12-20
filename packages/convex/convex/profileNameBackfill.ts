/**
 * **The name's two parts, on the profiles from before them** (D476): widen → deploy → backfill →
 * narrow. Every living profile with no `givenName` gets its parts from its display name, cut at the
 * last space (`lib/profileName.legacyNameParts`): "Kate Donovan" is Kate and Donovan, "Mary Ann
 * Smith" is Mary Ann and Smith, and a one-word name gets a given name and no family name. A profile
 * being deleted or gone, and one whose name is "Deleted skater" (a canceled deletion's emptied row),
 * is left: its name is no one's. The narrow (both parts required) is a later change, once a
 * deployment holds no profile without them.
 *
 * - **Shaped as `supportAccountBackfill`:** one `paginate` a transaction, at most {@link PAGE_ROWS}
 *   rows and at most {@link PAGE_BYTES} of them as they really weigh; each page patches only the
 *   rows it finds unfinished, then schedules the next with its cursor and the running totals, paced
 *   to {@link WRITE_BYTES_PER_SECOND}. A row the two parts would push past the document limit is
 *   left, and counted.
 * - **Writes only the two parts.** Never `displayName`, `clerkUserId`, `clerkUpdatedAt` or anything
 *   else, so nothing that reads the name changes and no People row needs a refresh: the rows and the
 *   search index read `displayName`, which stays as it was.
 * - **Idempotent and safe beside live writes:** a row with a given name is left, so a re-run writes
 *   nothing; the acceptance writes the parts itself, and a page that read a row being changed is
 *   retried by Convex on the conflict.
 * - **Counted, never named:** the last page logs one line of totals, numbers only.
 *
 * Run once a deploy carries it: `profileNameBackfill:backfill` with `{}` (the runbook's command).
 */
import { getDocumentSize, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { legacyNameParts } from './lib/profileName';
import { DOC_MAX } from './lib/readBudget';

/** Rows one page reads at most, and so patches at most. */
export const PAGE_ROWS = 256;
/** What one page reads at most, by real weight (as `supportAccountBackfill`, which says why). */
export const PAGE_BYTES = 2 * DOC_MAX;
/** The write rate the chain paces itself to: half of S16's 4 MiB a second. */
export const WRITE_BYTES_PER_SECOND = 2 * DOC_MAX;

const clampPage = (n: number | undefined) =>
  Math.min(Math.max(Math.floor(n ?? PAGE_ROWS), 1), PAGE_ROWS);

const totalsValidator = v.object({
  pages: v.number(),
  scanned: v.number(),
  split: v.number(),
  oneWord: v.number(),
  oversize: v.number(),
});
type Totals = Infer<typeof totalsValidator>;
const NO_TOTALS: Totals = { pages: 0, scanned: 0, split: 0, oneWord: 0, oversize: 0 };

/** A row's size once patched, as the backend counts it (system fields not counted). */
function patchedSize(
  profile: Doc<'profiles'>,
  patch: NonNullable<ReturnType<typeof legacyNameParts>>,
): number {
  const { _id, _creationTime, ...fields } = profile;
  return getDocumentSize({ ...fields, ...patch });
}

/**
 * Finish one page of profiles and schedule the next. `totals` are the run's so far, carried page to
 * page; the last page logs them. `pageSize` is a test seam (clamped to {@link PAGE_ROWS}).
 */
export const backfill = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
    totals: v.optional(totalsValidator),
  },
  handler: async (ctx, { cursor, pageSize, totals }) => {
    const page = await ctx.db.query('profiles').paginate({
      cursor: cursor ?? null,
      numItems: clampPage(pageSize),
      maximumBytesRead: PAGE_BYTES,
    });
    const run: Totals = { ...(totals ?? NO_TOTALS) };
    run.pages++;
    run.scanned += page.page.length;
    let written = 0;
    for (const profile of page.page) {
      const patch = legacyNameParts(profile);
      if (patch === null) continue;
      const size = patchedSize(profile, patch);
      if (size > DOC_MAX) {
        run.oversize++;
        continue;
      }
      await ctx.db.patch(profile._id, patch);
      written += size;
      if (patch.familyName === undefined) run.oneWord++;
      else run.split++;
    }
    if (!page.isDone) {
      const wait = Math.ceil((written / WRITE_BYTES_PER_SECOND) * 1000);
      await ctx.scheduler.runAfter(wait, internal.profileNameBackfill.backfill, {
        cursor: page.continueCursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
        totals: run,
      });
    } else {
      // Numbers only: never a name or an id.
      console.log(
        `profileNameBackfill: done — ${run.pages} pages, ${run.scanned} profiles, ${run.split} split, ${run.oneWord} one-word, ${run.oversize} too large to patch`,
      );
    }
    return { scanned: page.page.length, isDone: page.isDone, written, totals: run };
  },
});
