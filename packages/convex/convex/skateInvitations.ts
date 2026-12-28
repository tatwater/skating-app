/**
 * **The invitation to report on a watch skate, and its evening reminder** (B09 §5.1), with the
 * invitation's map (§5.2) and the skate door's stamp (§7.1).
 *
 * - **The five-minute sweep** ({@link sweepSkateInvitations}, the *invite watch skates* cron): a
 *   watch maker's skates still `pending` past the settle time (core's `DELIVERY_INVITE`) are invited
 *   through the same per-person step as our recorder's skates (`gpsActivities.promptSkater`: the
 *   dedup, then one invitation per skate, which sets its reminder's hour); the evening reminders now
 *   due go; and the 14-day expiry is handed out (`deliveries.expireHeld`, in its own transaction).
 * - **The reminder** goes once, only while its owner hasn't dismissed the invitation, opened the
 *   sheet from it or posted the skate, from this copy of it or another, and only while the skate can still be posted. Its bell row takes the
 *   invitation's place as the flush writes it, rather than sitting under it; the flush drops one
 *   past its last moment (`sendBy`) rather than send it late.
 * - **The skate door's stamp** ({@link markSkateSheetOpened}): opening the sheet from a skate means
 *   no reminder follows.
 */

import {
  type CronReport,
  changedSomething,
  cronReportOf,
  DELIVERY_INVITE,
  heldSkateState,
  inviteDueBefore,
  isMinor,
  isWatchMaker,
  type LngLat,
  NOTIFICATIONS_COUNTS,
  NOTIFICATIONS_INVITE_JOB,
  reminderSendsNow,
  type ShareMapInput,
} from '@skating/core';
import { v } from 'convex/values';
import type { LineString } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, internalQuery, mutation } from './_generated/server';
import { addToTickRun } from './cronRuns';
import { reportedCopies } from './deliveries';
import { recordPromptFailure } from './gpsActivities';
import { requireProfile } from './lib/auth';
import { ACCOUNT_BOUND_TRACK_PROVIDERS } from './lib/enums';
import { outlineOf } from './lib/groupShares';
import { addToNotificationDay } from './lib/notificationDays';
import { enqueueActorNotification } from './lib/notificationQueue';
import { traced } from './lib/readBudget';
import { affords, asItem, type ItemBudget, MiB, runIsolated } from './lib/recurringWork';

/**
 * Due skates a sweep reads per maker at most. A held skate with a full track is ~240 KB, so ten are
 * a few MB, inside the sweep's budget with a person's invitation past them; the next sweep, five
 * minutes on, takes the rest.
 */
export const INVITE_READ = 10;
/**
 * A person's skates invited a sweep at most. Each costs its row read about three times over (the
 * read, the dedup's window, the re-read before its write), so one person's ten full tracks passed
 * the person's budget and none was invited; three fit with room, and a backlog clears a few each
 * five minutes, holding the people behind it up by as many sweeps.
 */
export const PERSON_INVITE_BATCH = 3;
/**
 * Reminders one pass sends at most, and the passes one sweep's tick chains at most (200 a tick); the
 * next tick takes the rest, inside the two hours. A reminder reads its skate's row about four times
 * over (up to ~240 KB each): ten full tracks were 9.5 MB and 570 ms, so five are about half that.
 */
export const REMIND_BATCH = 5;
export const REMIND_PASSES = 40;
/** One person's invitations, isolated as the hourly sweep's are (`gpsActivities.SKATER_ITEM`). */
const PERSON_ITEM: ItemBudget = {
  limits: { bytesRead: 8 * MiB, documentsRead: 3000, databaseQueries: 300, documentsWritten: 300 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 200, databaseQueries: 100, documentsWritten: 200 },
};
/**
 * The most a reminder reads looking for a report on another copy of its skate: four of the longest
 * tracks. Past it the reminder goes.
 */
const REMIND_COPIES_BYTES = 1 * MiB;
/** One reminder: the skate, its other copies, the person, and the queue's write. */
const REMIND_ITEM: ItemBudget = {
  limits: { bytesRead: 3 * MiB, documentsRead: 400, databaseQueries: 50, documentsWritten: 150 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 100, databaseQueries: 20, documentsWritten: 20 },
};

/**
 * What one sweep did: its run's counts (core's `NOTIFICATIONS_COUNTS`; `reminded` is the reminders'
 * and `expired` the expiry's, each added to the run by its own transaction).
 */
type SweepCounts = {
  scanned: number;
  prompted: number;
  superseded: number;
  settled: number;
  failed: number;
  parked: number;
};

/**
 * Internal: **the five-minute sweep** (the *invite watch skates* cron). The invitations, each
 * person's in its own nested transaction, so one failing never holds up the rest; then the reminders
 * ({@link sendSkateReminders}) and the expiry are scheduled with the tick's clock, and each adds what
 * it did to this tick's run. A tick that invited, reminded or expired something is a run.
 */
export const sweepSkateInvitations = internalMutation({
  args: { now: v.optional(v.number()), tickAt: v.optional(v.number()) },
  handler: (ctx, args) =>
    traced('skateInvitations.sweepSkateInvitations', args, async () => {
      const now = args.now ?? Date.now();
      const tickAt = args.tickAt ?? Date.now();
      const out: SweepCounts = {
        scanned: 0,
        prompted: 0,
        superseded: 0,
        settled: 0,
        failed: 0,
        parked: 0,
      };

      // The invitations. A parked one is the daily retry's (D258), out of this range.
      const byUser = new Map<Id<'profiles'>, Doc<'gpsActivities'>[]>();
      for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
        const due = await ctx.db
          .query('gpsActivities')
          .withIndex('by_provider_prompt_parked_detected', (q) =>
            q
              .eq('provider', provider)
              .eq('promptState', 'pending')
              .eq('promptParkedAt', undefined)
              .lte('detectedAt', inviteDueBefore(now)),
          )
          .take(INVITE_READ);
        out.scanned += due.length;
        for (const row of due) {
          const rows = byUser.get(row.userId);
          if (!rows) byUser.set(row.userId, [row]);
          else if (rows.length < PERSON_INVITE_BATCH) rows.push(row);
        }
      }
      for (const [userId, rows] of byUser) {
        if (!(await affords(ctx, PERSON_ITEM))) break;
        const one = await runIsolated<{ prompted: number; superseded: number; settled: number }>(
          ctx,
          internal.gpsActivities.promptSkater,
          { userId, dueIds: rows.map((r) => r._id), now },
          PERSON_ITEM.limits,
        );
        if (one.ok) {
          out.prompted += one.value.prompted;
          out.superseded += one.value.superseded;
          out.settled += one.value.settled;
          continue;
        }
        out.failed++;
        // Each tick is its own run: a skate that keeps failing is parked at its third try, and the
        // daily retry has it from there.
        for (const row of rows) {
          if ((await recordPromptFailure(ctx, row, one.errorClass, now, {})) === 'parked') {
            out.parked++;
          }
        }
        console.error(`skateInvitations: a person's invitations failed (${one.errorClass})`);
      }

      // The evening reminders and the 14 days, each in their own transactions: a reminder reads its
      // skate's whole row a few times over, and ten are half a transaction's reads and time.
      const clock = args.now !== undefined ? { now: args.now } : {};
      await ctx.scheduler.runAfter(0, internal.skateInvitations.sendSkateReminders, {
        ...clock,
        tickAt,
      });
      await ctx.scheduler.runAfter(0, internal.deliveries.expireHeld, { ...clock, tickAt });

      const spec = NOTIFICATIONS_COUNTS[NOTIFICATIONS_INVITE_JOB];
      const counts: Record<string, number> = { ...out };
      if (changedSomething(spec, counts)) {
        await addToNotificationDay(ctx, 'invite', tickAt, counts);
      }
      // A failed invitation is a run whatever else the tick did (a failed report always is one), so
      // Machinery shows it and its counts; a quiet tick of failures never reads as a healthy one.
      const cronReport: CronReport = cronReportOf(spec, counts, {
        ...(out.failed > 0
          ? {
              outcome: 'failed' as const,
              detail: `${out.failed} ${out.failed === 1 ? "person's invitations" : "people's invitations"} failed${out.parked > 0 ? `, ${out.parked} parked` : ''}`,
            }
          : {}),
        lines: [
          {
            kind: out.failed > 0 ? 'warn' : 'line',
            text: `sweep scanned=${out.scanned} invited=${out.prompted} superseded=${out.superseded} settled=${out.settled} failed=${out.failed} parked=${out.parked}`,
            loggedAt: Date.now(),
          },
        ],
      });
      return { ...out, cronReport };
    }),
});

/**
 * Internal: **the evening reminders now due** (B09 §5.1), a pass of {@link REMIND_BATCH}, each in its
 * own nested transaction. A full pass chains the next, up to {@link REMIND_PASSES} a tick. A
 * reminder that fails is asked about once, as one that went is, so it never holds the rest up; the
 * failure marks the tick's run. What it sent is added to the sweep's run for the tick.
 */
export const sendSkateReminders = internalMutation({
  args: {
    now: v.optional(v.number()),
    tickAt: v.optional(v.number()),
    pass: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    traced('skateInvitations.sendSkateReminders', args, async () => {
      const now = args.now ?? Date.now();
      const pass = args.pass ?? 1;
      const reminders = await ctx.db
        .query('gpsActivities')
        .withIndex('by_reminder_due', (q) =>
          q.gte('reminderDueAt', now - DELIVERY_INVITE.reminderLateMs).lte('reminderDueAt', now),
        )
        .take(REMIND_BATCH);
      let reminded = 0;
      let failed = 0;
      let asked = 0;
      for (const row of reminders) {
        if (!(await affords(ctx, REMIND_ITEM))) break;
        asked++;
        const one = await runIsolated<boolean>(
          ctx,
          internal.skateInvitations.remindSkate,
          { activityId: row._id, now },
          REMIND_ITEM.limits,
        );
        if (!one.ok) {
          failed++;
          console.error(`skateInvitations: a reminder failed (${one.errorClass})`);
          // Asked about once, as a reminder that went is: a failing one never holds the line.
          await ctx.db.patch(row._id, { reminderDueAt: undefined });
        } else if (one.value) reminded++;
      }
      // More may be waiting: the read came back full, or the budget stopped it short.
      const more = reminders.length === REMIND_BATCH || asked < reminders.length;
      if (more && pass < REMIND_PASSES) {
        await ctx.scheduler.runAfter(0, internal.skateInvitations.sendSkateReminders, {
          ...args,
          pass: pass + 1,
        });
      }
      if ((reminded > 0 || failed > 0) && args.tickAt !== undefined) {
        await addToTickRun(
          ctx,
          NOTIFICATIONS_INVITE_JOB,
          args.tickAt,
          { reminded, failed },
          {
            exact: true,
            ...(failed > 0
              ? { failure: `${failed} reminder${failed === 1 ? '' : 's'} failed` }
              : {}),
          },
        );
      }
      return { reminded, failed, more };
    }),
});

/**
 * Internal: **one evening reminder** (B09 §5.1), its own nested transaction. The skate's
 * `reminderDueAt` is cleared whatever happens, so it is asked about once. The reminder goes only
 * while the invitation stands unanswered: still `prompted` (not dismissed, not posted), the sheet
 * never opened from it, never reminded, not superseded, the skate still postable, and no other copy
 * of it on a report: a file of it they posted from says nothing on this row. Answers whether it went.
 */
export const remindSkate = internalMutation({
  args: { activityId: v.id('gpsActivities'), now: v.number() },
  handler: (ctx, { activityId, now }): Promise<boolean> =>
    asItem(activityId, async () => {
      const row = await ctx.db.get(activityId);
      if (row === null || row.reminderDueAt === undefined) return false;
      const due = row.reminderDueAt;
      await ctx.db.patch(row._id, { reminderDueAt: undefined });
      if (
        !reminderSendsNow(due, now) ||
        !isWatchMaker(row.provider) ||
        row.promptState !== 'prompted' ||
        row.linkedReportId !== undefined ||
        row.sheetOpenedAt !== undefined ||
        row.remindedAt !== undefined ||
        row.supersededByActivityId !== undefined ||
        heldSkateState(row, now) !== 'postable'
      ) {
        return false;
      }
      // Only someone who could still act on it, as the invitation asks: a restriction since the
      // morning means no evening ask the sheet would then refuse.
      const person = await ctx.db.get(row.userId);
      if (person === null || isMinor(person.dateOfBirth, now) || person.canPostReports === false) {
        return false;
      }
      // Posted already from another copy of it, and taken back since or not.
      const copies = await reportedCopies(ctx, row.userId, [row], undefined, {
        maxBytes: REMIND_COPIES_BYTES,
        takenBack: true,
      });
      if (copies.has(row._id)) return false;
      // One reminder a skate, ever: stamped whether or not the person still takes the type.
      await ctx.db.patch(row._id, { remindedAt: now });
      // The invitation's bell rows go when the flush writes this one (`dropInvitationBellRows`), and
      // the flush drops it past its last moment, so a stalled queue never sends it the next morning.
      return enqueueActorNotification(ctx, {
        recipientId: row.userId,
        targetId: row._id,
        trigger: {
          kind: 'activity',
          activityId: row._id,
          reminder: true,
          sendBy: due + DELIVERY_INVITE.reminderLateMs,
        },
        now,
        flushAfter: now,
      });
    }),
});

/**
 * **The skate door's stamp** (B09 §7.1): the owner opened the report sheet from one of their watch
 * skates, so no evening reminder follows. Safe to call again; anyone else's skate, or one that isn't
 * a watch skate, is left alone.
 */
export const markSkateSheetOpened = mutation({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, { activityId }): Promise<null> => {
    const profile = await requireProfile(ctx);
    const row = await ctx.db.get(activityId);
    if (row === null || row.userId !== profile._id || !isWatchMaker(row.provider)) return null;
    if (row.sheetOpenedAt !== undefined) return null;
    await ctx.db.patch(row._id, { sheetOpenedAt: Date.now(), reminderDueAt: undefined });
    return null;
  },
});

// ── The invitation's map (B09 §5.2) ──────────────────────────────────────────────────────────────

/**
 * Internal: **what the invitation's map draws**: the owner's own track, unclipped (only they receive
 * it), its start as the put-in's mark, its lake's outline and the device's credit. `null` when the
 * skate is gone, posted, kept without a track or off any lake, or already has its map.
 */
export const inviteMapPlan = internalQuery({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, { activityId }): Promise<ShareMapInput | null> => {
    const row = await ctx.db.get(activityId);
    if (
      row === null ||
      !isWatchMaker(row.provider) ||
      row.linkedReportId !== undefined ||
      row.inviteMapStorageId !== undefined ||
      row.path?.type !== 'LineString' ||
      row.waterBodyId === undefined
    ) {
      return null;
    }
    const track = (row.path as unknown as LineString).coordinates.map(
      (p) => [p[0] as number, p[1] as number] as LngLat,
    );
    const putIn = track[0];
    if (track.length < 2 || putIn === undefined) return null;
    return {
      outline: await outlineOf(ctx, row.waterBodyId),
      track,
      putIn,
      credit: {
        maker: row.provider,
        ...(row.deviceModel !== undefined ? { model: row.deviceModel } : {}),
      },
    };
  },
});

/**
 * Internal: **the drawn map, put on its skate**: `false` when the skate is gone, posted or already
 * has one, and the caller deletes the file it stored.
 */
export const attachInviteMap = internalMutation({
  args: { activityId: v.id('gpsActivities'), storageId: v.id('_storage') },
  handler: async (ctx, { activityId, storageId }): Promise<boolean> => {
    const row = await ctx.db.get(activityId);
    if (row === null || row.linkedReportId !== undefined || row.inviteMapStorageId !== undefined) {
      return false;
    }
    await ctx.db.patch(row._id, { inviteMapStorageId: storageId });
    return true;
  },
});
