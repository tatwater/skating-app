/**
 * **The name's two parts, on the profiles from before them** (D476): widen → deploy → backfill, and
 * no narrow. Every living profile with no `givenName` gets its parts from its display name, cut at
 * the last space (`lib/profileName.legacyNameParts`): "Kate Donovan" is Kate and Donovan, "Mary Ann
 * Smith" is Mary Ann and Smith, and a one-word name gets a given name and no family name. A profile
 * being deleted or gone, and one whose name is "Deleted skater" (a canceled deletion's emptied row),
 * is left: its name is no one's. The two parts stay optional in the schema for good, since a
 * tombstone holds neither and a one-word legacy name only a given name; that a new profile has both
 * comes from its one writer (`packages/guards/src/profileNameWriters.test.ts`).
 *
 * **Backfilled parts are legacy, not held to the rule.** They are what the split gives, nothing
 * checked but that there is a given part: "- Smith" stores the given name "-", which the two fields
 * would refuse for having no letter. The display name they were cut from was taken under the old
 * rule, and it is still what every reader shows.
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
 * Run once a deploy carries it: `profileNameBackfill:backfill` with `{}`, then
 * `profileNameBackfill:countUnfinished` with `{}` until it answers `unfinished: 0` (the runbook's
 * commands; its `tooLarge` and `nameless` count apart the rows no backfill can finish).
 */

import { DELETED_DISPLAY_NAME } from '@skating/core';
import { getDocumentSize, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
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

/**
 * Where a profile stands: `done` (it has a given name, or its name is no one's: gone, or "Deleted
 * skater", as a deletion request leaves it), `unfinished` (living, no given name, and parts that fit), `tooLarge` (parts
 * that would take the row past the document limit, which the backfill leaves and counts), or
 * `nameless` (living, no given name, and no name to cut one from).
 */
export function rowState(
  profile: Doc<'profiles'>,
): 'done' | 'unfinished' | 'tooLarge' | 'nameless' {
  const patch = legacyNameParts(profile);
  if (patch !== null) return patchedSize(profile, patch) > DOC_MAX ? 'tooLarge' : 'unfinished';
  // `legacyNameParts` gave none: the row has a given name, its name is no one's, or it has no name.
  const unnamed =
    profile.givenName === undefined &&
    profile.status !== 'deleted' &&
    profile.displayName !== DELETED_DISPLAY_NAME;
  return unnamed ? 'nameless' : 'done';
}

/** One page of profiles, bounded as the backfill's: how many it has still to finish, and why not. */
export const unfinishedPage = internalQuery({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, pageSize }) => {
    const page = await ctx.db.query('profiles').paginate({
      cursor: cursor ?? null,
      numItems: clampPage(pageSize),
      maximumBytesRead: PAGE_BYTES,
    });
    const counts = { unfinished: 0, tooLarge: 0, nameless: 0 };
    for (const profile of page.page) {
      const state = rowState(profile);
      if (state !== 'done') counts[state]++;
    }
    return {
      scanned: page.page.length,
      ...counts,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * **The check after the run:** every page of {@link unfinishedPage}, summed, each its own bounded
 * query, never a full-table read in one transaction. `unfinished: 0` means the backfill is finished:
 * every living profile it can give parts holds a given name. `tooLarge` and `nameless` count apart
 * the living profiles it never can, so the check can read zero.
 */
export const countUnfinished = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (
    ctx,
    { pageSize },
  ): Promise<{
    pages: number;
    scanned: number;
    unfinished: number;
    tooLarge: number;
    nameless: number;
  }> => {
    let cursor: string | null = null;
    const sum = { pages: 0, scanned: 0, unfinished: 0, tooLarge: 0, nameless: 0 };
    for (;;) {
      const page: {
        scanned: number;
        unfinished: number;
        tooLarge: number;
        nameless: number;
        continueCursor: string;
        isDone: boolean;
      } = await ctx.runQuery(internal.profileNameBackfill.unfinishedPage, {
        cursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      sum.pages++;
      sum.scanned += page.scanned;
      sum.unfinished += page.unfinished;
      sum.tooLarge += page.tooLarge;
      sum.nameless += page.nameless;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return sum;
  },
});
