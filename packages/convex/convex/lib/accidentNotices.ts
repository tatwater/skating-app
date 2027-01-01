/**
 * **Which accidents may lead Latest, and until when** (D503, `accidentNotices`). A report of someone
 * going through gets one row when its section is first added, if that is soon enough to be news
 * (`accidentStripUntil`). The strip, a lake's line and *Recommended* read the few rows still running
 * instead of days of reports, and each goes back to its report: a row says where to look, never what is so.
 */

import { ACCIDENT_NEWS_MS, accidentStripUntil, isSameAccident } from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { lakeClock } from './lakeTimeZone';
import { hasOpenFlag } from './openFlags';

/** Rows still running read at a time, those with longest to run first. Far past what one week has held. */
export const ACCIDENT_NOTICES_READ = 100;
/** A row is kept this long after it runs out: until its report is too old for a new one to be started. */
const KEPT_AFTER_MS = 2 * ACCIDENT_NEWS_MS;
/** Rows past that, cleared as a new one is written. */
const CLEARED_AT_ONCE = 20;

const noticeOf = (ctx: QueryCtx, reportId: Id<'reports'>) =>
  ctx.db
    .query('accidentNotices')
    .withIndex('by_report', (q) => q.eq('reportId', reportId))
    .first();

/**
 * Keep a report's row in step after it is written. It starts when the section is first added, and its
 * end follows an edited skate time. Taking the section out leaves the row where it is, so putting it back
 * carries on where it was: no second day at the top, and still out if staff took it out.
 */
export async function syncAccidentNotice(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'accident' | 'skateEndTime'>,
  /** The section is new on this write: an edit that changes one starts nothing. */
  added: boolean,
  now: number,
): Promise<void> {
  if (report.accident === undefined) return;
  const row = await noticeOf(ctx, report._id);
  if (row) {
    const expiresAt = accidentStripUntil(report.skateEndTime, row.createdAt) ?? row.createdAt;
    if (expiresAt === row.expiresAt) return;
    await ctx.db.patch(row._id, { expiresAt });
    await endAt(ctx, row._id, expiresAt, now);
    return;
  }
  const expiresAt = added ? accidentStripUntil(report.skateEndTime, now) : null;
  if (expiresAt === null) return;
  const old = await ctx.db
    .query('accidentNotices')
    .withIndex('by_expires', (q) => q.lt('expiresAt', now - KEPT_AFTER_MS))
    .take(CLEARED_AT_ONCE);
  for (const gone of old) await ctx.db.delete(gone._id);
  const id = await ctx.db.insert('accidentNotices', {
    reportId: report._id,
    expiresAt,
    createdAt: now,
  });
  await endAt(ctx, id, expiresAt, now);
}

/**
 * Time passing changes no row, so a page left open would keep showing an accident past its end. A write
 * as it runs out has the strip, the lake's line and *Recommended* read again.
 */
async function endAt(
  ctx: MutationCtx,
  id: Id<'accidentNotices'>,
  expiresAt: number,
  now: number,
): Promise<void> {
  // One already out was dropped from every read by the write that moved its end.
  if (expiresAt > now) await ctx.scheduler.runAt(expiresAt, internal.accidents.endNotice, { id });
}

/** A row's end has come. One whose end has moved since has its own write coming. */
export async function endAccidentNotice(
  ctx: MutationCtx,
  id: Id<'accidentNotices'>,
  now: number,
): Promise<void> {
  const row = await ctx.db.get(id);
  if (row === null || row.expiresAt > now) return;
  await ctx.db.patch(id, { endedAt: now });
}

/** Could the strip still show it: its row is running, and staff haven't taken it out. */
export async function inAccidentStrip(
  ctx: QueryCtx,
  reportId: Id<'reports'>,
  now: number,
): Promise<boolean> {
  const row = await noticeOf(ctx, reportId);
  return row !== null && row.hiddenAt === undefined && row.expiresAt > now;
}

/** Take a report out of the strip for good. Answers whether it was in it to take out. */
export async function hideAccidentNotice(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
  now: number,
): Promise<boolean> {
  const row = await noticeOf(ctx, reportId);
  if (row === null || !(await inAccidentStrip(ctx, reportId, now))) return false;
  await ctx.db.patch(row._id, { hiddenAt: now });
  return true;
}

/**
 * The reports that may lead Latest now, before anyone's own lakes or blocks: still running, not taken
 * out by staff, visible with the section on it, and no open flag on it or its post. `keep` narrows them
 * before the flags are read.
 */
export async function promotedAccidents(
  ctx: QueryCtx,
  now: number,
  keep: (report: Doc<'reports'>) => boolean = () => true,
): Promise<Doc<'reports'>[]> {
  const rows = await ctx.db
    .query('accidentNotices')
    .withIndex('by_expires', (q) => q.gt('expiresAt', now))
    .order('desc')
    .take(ACCIDENT_NOTICES_READ);
  const out: Doc<'reports'>[] = [];
  for (const row of rows) {
    if (row.hiddenAt !== undefined) continue;
    const report = await ctx.db.get(row.reportId);
    if (report?.moderationStatus !== 'visible' || report.accident === undefined) continue;
    if (!keep(report)) continue;
    if (await hasOpenFlag(ctx, 'report', report._id)) continue;
    if (report.postId !== undefined && (await hasOpenFlag(ctx, 'post', report.postId))) continue;
    out.push(report);
  }
  return out;
}

/** When it happened, as near as the author said: the time they gave, or when they came off the ice. */
export const accidentHappenedAt = (
  report: Pick<Doc<'reports'>, 'accident' | 'skateEndTime'>,
): number => report.accident?.at ?? report.skateEndTime;

/** What a lake's page says of a recent one: when it was, and the report to read. */
export interface BodyAccident {
  reportId: Id<'reports'>;
  /** When it happened, as `accidentWhen` reads it; `at` is absent when the author wasn't sure. */
  at?: number;
  skateEndTime: number;
  timeZone: string;
}

/**
 * The newest accident on a lake while the strip would still show it. On a report's own page (`from`), one
 * that report isn't about: neither itself, nor somebody else's account of what it tells already.
 */
export async function accidentOnLake(
  ctx: QueryCtx,
  lake: Doc<'waterBodies'>,
  now: number,
  from?: Pick<Doc<'reports'>, '_id' | 'accident' | 'skateEndTime' | 'subAreaId'>,
): Promise<BodyAccident | null> {
  const here = await promotedAccidents(
    ctx,
    now,
    (r) => r.waterBodyId === lake._id && r._id !== from?._id,
  );
  if (here.length === 0) return null;
  const timeZone = await lakeClock(ctx, lake);
  const moment = (r: NonNullable<typeof from>) => ({
    ...(r.accident?.at !== undefined ? { at: r.accident.at } : {}),
    skateEndTime: r.skateEndTime,
    ...(r.subAreaId !== undefined ? { subAreaId: r.subAreaId } : {}),
  });
  const [newest] = here
    .filter(
      (r) => from?.accident === undefined || !isSameAccident(moment(from), moment(r), timeZone),
    )
    .sort((a, b) => accidentHappenedAt(b) - accidentHappenedAt(a));
  if (newest?.accident === undefined) return null;
  return {
    reportId: newest._id,
    ...(newest.accident.at !== undefined ? { at: newest.accident.at } : {}),
    skateEndTime: newest.skateEndTime,
    timeZone,
  };
}
