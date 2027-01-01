/**
 * What a skater has said about hazards on the map, read back: the answers a report gave, for its page, its
 * sheet and the question that deletes it, and the caller's own on the hazards a sheet asks about. The
 * answers are `hazardConfirmations`' rows and stay its to write.
 */

import { type MarkedBy, saysStillPresent } from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import {
  hazardReporterNames,
  isUserVisibleHazard,
  type ListedHazard,
  listedHazard,
} from './hazards';
import { getCurrentProfile, hasCapability } from './lib/auth';
import { resolveHazardSurvivor } from './lib/hazardMerge';
import { answerKeys, REPORT_ANSWERS_READ } from './lib/hazardVotes';
import { liveLandmarksForBody } from './lib/landmarkRows';
import { blockedEitherWay, getViewableReport } from './lib/reportVisibility';
import { signedOut } from './lib/signedIn';

type Verdict = Doc<'hazardConfirmations'>['verdict'];

/** A hazard a report answered about, and what it said. */
export interface AnsweredHazard extends ListedHazard {
  verdict: Verdict;
  /**
   * When they answered about it again, somewhere else, which is the answer that stands: `verdict` is what
   * this report said, and isn't to be told as if it did. Absent on one that stands.
   */
  againAt?: number;
  /**
   * Whose sighting its day is, when that isn't the report's author: on their report it would read as
   * theirs (D655). Nobody is named whom this reader has a block with, or whose account is gone.
   */
  seenBy?: MarkedBy;
}

/** The answers a report holds now: one its author has since given again elsewhere is no longer this report's. */
async function answersIn(
  ctx: QueryCtx,
  report: Doc<'reports'>,
): Promise<Doc<'hazardConfirmations'>[]> {
  const rows: Doc<'hazardConfirmations'>[] = [];
  for (const key of answerKeys(report)) {
    rows.push(
      ...(await ctx.db
        .query('hazardConfirmations')
        // The key is the sender's word, so only the author's own answers are their report's.
        .withIndex('by_from_report_and_user', (q) =>
          q.eq('fromReport', key).eq('userId', report.authorId),
        )
        .take(REPORT_ANSWERS_READ)),
    );
  }
  return rows;
}

/** What this skater says of a hazard now, and when they'd looked: the latest, of a hazard joined with others too. */
async function latestAnswer(
  ctx: QueryCtx,
  userId: Id<'profiles'>,
  hazardIds: ReadonlySet<Id<'hazards'>>,
): Promise<Doc<'hazardConfirmations'> | undefined> {
  const rows: Doc<'hazardConfirmations'>[] = [];
  for (const hazardId of hazardIds)
    rows.push(
      ...(await ctx.db
        .query('hazardConfirmations')
        .withIndex('by_hazard_and_user', (q) => q.eq('hazardId', hazardId).eq('userId', userId))
        .collect()),
    );
  return rows.sort((a, b) => b.createdAt - a.createdAt)[0];
}

/**
 * The hazards on the map a report answered about, each with its answer. **Anyone else is given only the
 * ones it said are there**: a hazard's page keeps one person's "it's gone" to that person, and a report's
 * page saying it would read as an all-clear (D3).
 *
 * **One they've answered about again since is here too, dated by that later answer** (`againAt`, D614), so the
 * report never looks as if it had said nothing. Anyone else is told of it only when both answers say it's
 * there: the later one may be an "it's gone" that is only its author's to see.
 *
 * **And none of a private profile's.** An answer says a person stood at a point, where a report says they
 * were on a lake, so they are named with one only where a hazard's own page names them (`listForHazard`, D65).
 * So none across a block either, whoever did the blocking (D719), except to staff.
 */
export const inReport = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<AnsweredHazard[]> => {
    if (await signedOut(ctx)) return [];
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    const report = reportId === null ? null : await getViewableReport(ctx, reportId);
    if (report === null) return [];
    const viewer = await getCurrentProfile(ctx);
    const viewerId = viewer?._id;
    const own = viewerId === report.authorId;
    if (!own && (await ctx.db.get(report.authorId))?.profileVisibility !== 'public') return [];
    if (
      viewer !== null &&
      !own &&
      !hasCapability(viewer, 'content.read') &&
      (await blockedEitherWay(ctx, viewer._id, report.authorId))
    ) {
      return [];
    }
    const now = Date.now();
    const landmarks = new Map<
      Id<'waterBodies'>,
      Awaited<ReturnType<typeof liveLandmarksForBody>>
    >();
    const answered = new Map<Id<'hazards'>, AnsweredHazard>();
    let nameOf: Awaited<ReturnType<typeof hazardReporterNames>> | undefined;
    const seenBy = async (reporter: Id<'profiles'>): Promise<MarkedBy | undefined> => {
      if (reporter === report.authorId) return undefined;
      if (reporter === viewerId) return { own: true };
      // Most reports answered nothing, and need nobody's blocks.
      nameOf ??= await hazardReporterNames(ctx, viewerId);
      return { name: await nameOf(reporter) };
    };
    const add = async (
      { hazardId, verdict }: Pick<Doc<'hazardConfirmations'>, 'hazardId' | 'verdict'>,
      /** The row that holds this answer, when it still does. */
      row?: Id<'hazardConfirmations'>,
    ) => {
      if (!own && !saysStillPresent(verdict)) return;
      const hazard = await resolveHazardSurvivor(ctx, hazardId);
      if (!isUserVisibleHazard(hazard) || answered.has(hazard._id)) return;
      // One that stands is the only one they have, unless it's on a pin that was folded into another since:
      // they can have answered on that one too.
      const latest =
        row === undefined || hazard._id !== hazardId
          ? await latestAnswer(ctx, report.authorId, new Set([hazardId, hazard._id]))
          : undefined;
      if (row === undefined && latest === undefined) return;
      const since = latest?._id === row ? undefined : latest;
      if (since !== undefined && !own && !saysStillPresent(since.verdict)) return;
      let near = landmarks.get(hazard.waterBodyId);
      if (near === undefined) {
        near = await liveLandmarksForBody(ctx, hazard.waterBodyId);
        landmarks.set(hazard.waterBodyId, near);
      }
      const by = await seenBy(hazard.createdByUserId);
      answered.set(hazard._id, {
        ...(await listedHazard(ctx, hazard, near, now)),
        verdict,
        ...(by !== undefined ? { seenBy: by } : {}),
        ...(since !== undefined ? { againAt: since.createdAt } : {}),
      });
    };
    for (const vote of await answersIn(ctx, report)) await add(vote, vote._id);
    for (const answer of report.answeredAgain ?? []) await add(answer);
    return [...answered.values()].sort((a, b) => a.firstReportedAt - b.firstReportedAt);
  },
});

/** How many hazards one call asks about: a sheet offers a handful, and the ones answered already. */
const MINE_READ = 60;

/** What the caller has said about these hazards, and when they'd looked. Their own answers only. */
export const mine = query({
  args: { hazardIds: v.array(v.string()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ hazardId: Id<'hazards'>; verdict: Verdict; at: number }[]> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return [];
    const said: { hazardId: Id<'hazards'>; verdict: Verdict; at: number }[] = [];
    for (const sent of new Set(args.hazardIds.slice(0, MINE_READ))) {
      const hazardId = ctx.db.normalizeId('hazards', sent);
      if (hazardId === null) continue;
      const rows = await ctx.db
        .query('hazardConfirmations')
        .withIndex('by_hazard_and_user', (q) =>
          q.eq('hazardId', hazardId).eq('userId', profile._id),
        )
        .collect();
      // One row each (`confirm`); the latest, should there ever be another.
      const last = rows.sort((a, b) => b.createdAt - a.createdAt)[0];
      if (last !== undefined) said.push({ hazardId, verdict: last.verdict, at: last.createdAt });
    }
    return said;
  },
});
