/**
 * **The support match's rollout on `profiles`** (B06, D430, D432): widen → deploy → backfill. Two
 * fields landed optional, and this writes both on every row that lacks them:
 *
 * - `emailKey`, the mirrored address's match key (`lib/profileEmail.profileEmailKeyOf`), set where it
 *   is missing or wrong and cleared where the row holds no plausible address. It stays optional for
 *   good (most rows have no address), so there is no narrow.
 * - `notificationPrefs.supportEmailReceived`, the new type's toggle, filled with its default (on)
 *   where absent — and off for the dev seed's fake people (`isSeedProfile`), whose every toggle is
 *   off (D287; the seed's own `prefsDrifted` reads any other value as drift). Once {@link countUnfinished} reads zero on a deployment, the key narrows back to
 *   required, as `moderatorDecision` did.
 *
 * - **Paged and bounded:** one `paginate` a transaction, at most {@link PAGE_ROWS} rows and at most
 *   {@link PAGE_BYTES} of them as they really weigh (`maximumBytesRead`: a profile may weigh up to the
 *   1 MiB document limit, `ROW_MAX.profile`, so the page is cut by weight, not by a count sized for
 *   the worst row). Each page patches only the rows it finds unfinished, then schedules the next
 *   page with its cursor and the running totals.
 * - **Paced:** the next page waits as long as this one's writes take at {@link WRITE_BYTES_PER_SECOND}
 *   — half the smallest deployment's mutation write throughput (4 MiB/s on S16, Convex's limits
 *   page) — so a run of heavy rows never trips the throughput limit (the local proof's unpaced first
 *   cut did). A page of light rows barely waits.
 * - **Idempotent and safe beside live writes:** a row already right is left alone, so a re-run
 *   writes nothing; every writer of `profiles.email` sets the key itself (`profileEmailFields`), so
 *   a row whose address changes mid-run ends right whichever lands last — and a page that read a row
 *   being changed is retried by Convex on the conflict.
 * - **Counted, never named:** the last page logs one line of totals — numbers only.
 *
 * Run: `pnpm --filter @skating/convex exec convex run supportAccountBackfill:backfill '{}'`, then
 * `pnpm --filter @skating/convex exec convex run supportAccountBackfill:countUnfinished '{}'` until it
 * answers `unfinished: 0` (its `tooLarge` counts the rows no patch fits, apart).
 */
import { getDocumentSize, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { profileEmailKeyOf } from './lib/profileEmail';
import { DOC_MAX } from './lib/readBudget';
import { isSeedProfile } from './lib/seedPeople';

/** Rows one page reads at most — and so patches at most. */
export const PAGE_ROWS = 256;
/**
 * What one page reads at most, by real weight. Convex stops a page once it is reached, so a page may
 * read one document past it: at most 3 MiB. A `patch` reads its document again, so the transaction
 * reads at most twice that, 6 MiB of the 16 MiB it may (the local proof's first cut, 8 MiB a page,
 * read past 16 MiB on a page of heavy rows and stopped), and writes at most the same 3 MiB, each row
 * grown by at most its key, of the 16 MiB it may write.
 */
export const PAGE_BYTES = 2 * DOC_MAX;
/** The write rate the chain paces itself to: half of S16's 4 MiB a second. */
export const WRITE_BYTES_PER_SECOND = 2 * DOC_MAX;

const clampPage = (n: number | undefined) =>
  Math.min(Math.max(Math.floor(n ?? PAGE_ROWS), 1), PAGE_ROWS);

/** The patch a row needs to be finished, or `null` when it is already right. */
export function backfillPatch(
  profile: Doc<'profiles'>,
): Partial<Pick<Doc<'profiles'>, 'emailKey' | 'notificationPrefs'>> | null {
  const patch: Partial<Pick<Doc<'profiles'>, 'emailKey' | 'notificationPrefs'>> = {};
  const key = profileEmailKeyOf(profile.email);
  // A key missing, stale, or present where none belongs (an empty string included).
  if (profile.emailKey !== key) patch.emailKey = key;
  if (profile.notificationPrefs.supportEmailReceived === undefined) {
    patch.notificationPrefs = {
      ...profile.notificationPrefs,
      // A fake person is never told anything (D287): off, as the seed writes every toggle.
      supportEmailReceived: isSeedProfile(profile)
        ? false
        : NOTIFICATION_PREF_DEFAULTS.supportEmailReceived,
    };
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * A row's size once patched, as the backend counts it (its system fields are not counted: the local
 * proof's row at 1,048,566 bytes measured the same both ways). Past the document limit, the row is
 * left, and counted.
 */
function patchedSize(
  profile: Doc<'profiles'>,
  patch: NonNullable<ReturnType<typeof backfillPatch>>,
): number {
  const { _id, _creationTime, ...fields } = profile;
  return getDocumentSize({ ...fields, ...patch });
}

/**
 * Where one row stands, by the one rule the backfill and its check share: `done` (nothing to write),
 * `unfinished` (a patch that fits), or `tooLarge` (a patch that would take the row past the document
 * limit, which the backfill leaves and counts, so it can never finish it).
 */
export function rowState(profile: Doc<'profiles'>): 'done' | 'unfinished' | 'tooLarge' {
  const patch = backfillPatch(profile);
  if (patch === null) return 'done';
  return patchedSize(profile, patch) > DOC_MAX ? 'tooLarge' : 'unfinished';
}

const totalsValidator = v.object({
  pages: v.number(),
  scanned: v.number(),
  keyed: v.number(),
  cleared: v.number(),
  prefsFilled: v.number(),
  oversize: v.number(),
});
type Totals = Infer<typeof totalsValidator>;
const NO_TOTALS: Totals = {
  pages: 0,
  scanned: 0,
  keyed: 0,
  cleared: 0,
  prefsFilled: 0,
  oversize: 0,
};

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
      const patch = backfillPatch(profile);
      if (patch === null) continue;
      const size = patchedSize(profile, patch);
      // `rowState`'s `tooLarge`: left, and counted (the check counts it apart from `unfinished`).
      if (size > DOC_MAX) {
        run.oversize++;
        continue;
      }
      await ctx.db.patch(profile._id, patch);
      written += size;
      if ('emailKey' in patch) {
        if (patch.emailKey === undefined) run.cleared++;
        else run.keyed++;
      }
      if (patch.notificationPrefs !== undefined) run.prefsFilled++;
    }
    if (!page.isDone) {
      const wait = Math.ceil((written / WRITE_BYTES_PER_SECOND) * 1000);
      await ctx.scheduler.runAfter(wait, internal.supportAccountBackfill.backfill, {
        cursor: page.continueCursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
        totals: run,
      });
    } else {
      // Numbers only: never an address, a name or an id.
      console.log(
        `supportAccountBackfill: done — ${run.pages} pages, ${run.scanned} profiles, ${run.keyed} keyed, ${run.cleared} keys cleared, ${run.prefsFilled} prefs filled, ${run.oversize} too large to patch`,
      );
    }
    return { scanned: page.page.length, isDone: page.isDone, written, totals: run };
  },
});

/**
 * One page of profiles: how many of them the backfill has still to finish, and how many it never can
 * (too close to the document limit to take the patch), counted apart.
 */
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
    let unfinished = 0;
    let tooLarge = 0;
    for (const p of page.page) {
      const state = rowState(p);
      if (state === 'unfinished') unfinished++;
      else if (state === 'tooLarge') tooLarge++;
    }
    return {
      scanned: page.page.length,
      unfinished,
      tooLarge,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * **The check the rollout waits for:** every page of {@link unfinishedPage}, summed — each its own
 * bounded query, never a full-table read in one transaction. `unfinished: 0` means the backfill is
 * finished: every profile it can patch holds its key and the new toggle. `tooLarge` counts apart the
 * rows it never can (the done-line's "too large to patch"), so the check can read zero; any such row
 * still lacking the toggle must be dealt with by hand before the toggle narrows to required.
 */
export const countUnfinished = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (
    ctx,
    { pageSize },
  ): Promise<{ pages: number; scanned: number; unfinished: number; tooLarge: number }> => {
    let cursor: string | null = null;
    let pages = 0;
    let scanned = 0;
    let unfinished = 0;
    let tooLarge = 0;
    for (;;) {
      const page: {
        scanned: number;
        unfinished: number;
        tooLarge: number;
        continueCursor: string;
        isDone: boolean;
      } = await ctx.runQuery(internal.supportAccountBackfill.unfinishedPage, {
        cursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      pages++;
      scanned += page.scanned;
      unfinished += page.unfinished;
      tooLarge += page.tooLarge;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return { pages, scanned, unfinished, tooLarge };
  },
});
