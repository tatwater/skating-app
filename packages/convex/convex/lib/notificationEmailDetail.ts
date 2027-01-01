/**
 * **What a notification email shows beyond the inbox sentence** (B08 §5): the facts the HUD
 * builders draw — the digest's reports per lake, a bounty's posting time and the reader's own last
 * look, the answering report, the recorded skate's where and source. Read at delivery, by
 * `notificationDelivery.loadEmailDetails`, only for the rows that are due an email.
 *
 * ## Who and what may show
 *
 * The same rules as the web feed card (`lib/feedCards.toFeedCard`): a report shows only while it is
 * `visible` and its author hasn't withdrawn it, on a lake a takedown hasn't removed; the name is
 * `publicAuthor`'s (a departed skater reads as their tombstone, exactly as on the card); the rating is
 * the skate-quality word; a quote is the card's own notes excerpt (`notesExcerpt`), never more. Two
 * rules are stricter than the card, because an email is pushed rather than looked up: a blocked
 * author (either direction) is left out instead of dimmed, and a fake person from the dev seed is
 * never news (D287, as at enqueue).
 *
 * ## Bounded
 *
 * Every read is capped (the constants below), so a detail costs at most a few dozen documents and
 * a chunk of rows stays far inside one query's limits. Times are carried as instants: the email
 * formats them in the reader's zone (`lib/notificationEmail`).
 */

import {
  formatPlaceLabel,
  type NotificationView,
  notesExcerpt,
  type SkateQuality,
  shownQuality,
  standingOf,
  type ThinIce,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { townAtPoint } from '../adminAreas';
import { publicAuthor } from './authorView';
import { DOC_MAX, ReadBudget } from './readBudget';
import { marksCache, type RowMarks, rowMarks } from './reportMarks';
import { isSeedProfile } from './seedPeople';

/** Lakes a digest email lists; the rest are counted in its subject. */
export const DIGEST_EMAIL_LAKES = 6;
/** Reports listed under each lake. */
export const DIGEST_EMAIL_REPORTS_PER_LAKE = 5;
/** Reports read per lake to find the ones listed (the window's visible ones, newest posted first). */
export const DIGEST_SCAN_PER_LAKE = 12;
/**
 * Lakes a digest email reads in the worst case: 12 full lakes, every report needing its author read.
 * The bound is on reads, not lakes ({@link DIGEST_EMAIL_READ_BUDGET}), so a lake whose reports were
 * taken down since — a cheap read that lists nothing — doesn't stop the email reaching the lakes after
 * it.
 */
export const DIGEST_EMAIL_LAKES_READ = 2 * DIGEST_EMAIL_LAKES;
/**
 * A lake's reads at most: its row, its scan's range, the digest's own report, every report the scan
 * returns, and an author for each of those and for the digest's own. What the authors marked is read for the
 * few it lists alone, and charged on top as it's read.
 */
const DIGEST_LAKE_MAX_READS = 4 + 2 * DIGEST_SCAN_PER_LAKE;
/**
 * The reads a digest email may spend finding its lakes when it shares its query with a full chunk:
 * {@link DIGEST_EMAIL_LAKES_READ} lakes at their worst. A lake is read only while its worst still
 * fits; past that, it is counted as the digest counted it, never read. A query splits one budget
 * across its digests (`notificationDelivery.loadEmailDetails`), so a digest read alone has the
 * chunk's whole budget. A digest that listed nothing before its budget ran out says where it
 * stopped (`unreadFrom`), and the delivery reads it again alone from there, until it lists a lake
 * or has read them all — every read bounded, and no readable digest skipped.
 */
export const DIGEST_EMAIL_READ_BUDGET = DIGEST_EMAIL_LAKES_READ * DIGEST_LAKE_MAX_READS;
/**
 * How far back a digest reaches: it rolls up a day's reports to the evening (`notifications.ts`), so
 * a report posted more than a day before the digest was in the last one.
 */
export const DIGEST_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The reader's own reports read, newest first, to find their last one on a bounty's lake. */
export const LAST_LOOK_SCAN = 50;
/** The answering reports read for a bounty-answered preview (newest ids last, as they were added). */
export const BOUNTY_ANSWER_SCAN = 20;

/**
 * What one query may read to name its skates' towns, across the whole chunk: each lake once, and the
 * boundaries around its point. A read is admitted at the document limit and settled at its weight
 * (kilobytes, mostly), so this holds a chunk's lakes and towns with room over; past it a skate's
 * lake is named without its town.
 */
export const EMAIL_TOWN_BYTES = 4 * DOC_MAX;

/** One report as an email shows it. */
export interface EmailReport {
  who: string;
  /** The sub-area(s), when the report named any. */
  where?: string;
  /** The skate's end, as the feed card dates it. */
  at: number;
  quality?: SkateQuality;
  /** The thin-ice warning, as the feed card has it (D502). */
  thinIce?: ThinIce;
  /** The author marked thin ice on the map (D655), which has no figure. */
  thinIceMarked?: true;
  /** Not all its hazards could be read, so there may be some no line here says. */
  hazardsUnread?: true;
  /** It says someone went through the ice (D503). */
  wentThrough?: true;
  /** The card's notes excerpt. */
  quote?: string;
}

export interface DigestLake {
  id: string;
  name: string;
  reports: EmailReport[];
  /** The lake's reports in the digest, all of them: the listed ones are capped. */
  count: number;
}

export type NotificationEmailDetail =
  | {
      type: 'nearby_report_digest';
      lakes: DigestLake[];
      /** The whole digest's size, the listed lakes and the ones past the cap together. */
      reportCount: number;
      lakeCount: number;
      /**
       * When nothing was listed and the read budget ran out first: the first lake (its place in the
       * digest's lakes) never read. The delivery reads the digest again from there.
       */
      unreadFrom?: number;
    }
  | {
      type: 'bounty_request';
      postedAt: number;
      /** The reader's own latest report on the lake (they were told because they reported). */
      lastLook?: { at: number; where?: string };
      /** When the lake's newest visible report's skate ended (they were told because it's near). */
      lastReport?: number;
    }
  | { type: 'bounty_answered'; report?: EmailReport }
  | {
      type: 'activity_detected';
      /** "Mascoma Lake, Enfield, NH"; a bay before its lake; no town when we know none. */
      where?: string;
      source?: string;
      /** A watch skate's invitation map (B09 §5.2): its file's address, while the file is there. */
      mapUrl?: string;
    }
  /** A flag's verdict and a moderator's decision: the inbox row says everything the email does. */
  | { type: 'plain' };

/** The providers a skate can come from, as a person names them; our own recorder names none. */
const PROVIDER_NAMES: Partial<Record<Doc<'gpsActivities'>['provider'], string>> = {
  strava: 'Strava',
  garmin: 'Garmin',
  coros: 'COROS',
  polar: 'Polar',
  apple_health: 'Apple Health',
  google_health_connect: 'Health Connect',
};

/** The sub-area segment the feed card leads with: a two-bay skate's list, else its one bay. */
export function subAreaLabel(r: Pick<Doc<'reports'>, 'subAreaName' | 'subAreaNames'>) {
  const names = (r.subAreaNames ?? []).map((n) => n.trim()).filter((n) => n.length > 0);
  if (names.length > 0) return names.join(' & ');
  const one = r.subAreaName?.trim();
  return one ? one : undefined;
}

/**
 * A per-query document memo, so a profile or a lake named by many reports is read once, and each
 * lake's town, under the query's one budget for finding them.
 */
export class DetailLoader {
  private readonly towns = new ReadBudget(EMAIL_TOWN_BYTES);
  private readonly townMemo = new Map<string, Promise<string | null>>();
  private readonly memo = new Map<string, Promise<unknown>>();
  private readonly marked = new Map<string, Promise<RowMarks>>();
  private readonly marksRead = marksCache();
  constructor(readonly ctx: QueryCtx) {}

  /** The marks one report's line wears, the same whoever reads it: once for every digest that lists it. */
  marks(r: Doc<'reports'>, lake: Doc<'waterBodies'>): Promise<RowMarks> {
    let pending = this.marked.get(r._id);
    if (!pending) {
      // One joined with another since keeps its hazards there: that one is looked up.
      if (lake.mergedIntoId === undefined) this.marksRead.lakes.set(r.waterBodyId, lake);
      pending = rowMarks(this.ctx, r, this.marksRead);
      this.marked.set(r._id, pending);
    }
    return pending;
  }

  /**
   * **A lake's town and state, "Enfield, NH"**, at the point a report posted there takes its place
   * from (`reportWrite`: the lake's centroid), so the invitation and the feed name the same one.
   * Only a town: a county or a bare state says less than the lake already does.
   */
  town(bodyId: string): Promise<string | null> {
    let pending = this.townMemo.get(bodyId);
    if (!pending) {
      pending = this.readTown(bodyId);
      this.townMemo.set(bodyId, pending);
    }
    return pending;
  }

  private async readTown(bodyId: string): Promise<string | null> {
    if (!this.towns.affordsRead('waterBody')) return null;
    const body = await this.towns.measured('waterBody', () => this.get('waterBodies', bodyId));
    const town = body ? await townAtPoint(this.ctx, body.centroid, this.towns) : null;
    return town ? formatPlaceLabel({ town: town.name, state: town.state }) : null;
  }

  get<
    T extends
      | 'profiles'
      | 'reports'
      | 'waterBodies'
      | 'bounties'
      | 'gpsActivities'
      | 'waterBodySubAreas',
  >(table: T, id: string): Promise<Doc<T> | null> {
    const key = `${table}:${id}`;
    let pending = this.memo.get(key);
    if (!pending) {
      const normalized = this.ctx.db.normalizeId(table, id);
      pending = normalized ? this.ctx.db.get(normalized) : Promise.resolve(null);
      this.memo.set(key, pending);
    }
    return pending as Promise<Doc<T> | null>;
  }
}

/**
 * What a reader is told about one report, or `null` when the feed's rules (and ours) keep it out. Its marks
 * are a read of their own, made for the ones an email lists (`DetailLoader.marks`).
 */
async function emailReport(
  load: DetailLoader,
  r: Doc<'reports'>,
  reader: { id: Id<'profiles'>; blocked: ReadonlySet<string> },
  now: number,
  withQuote: boolean,
): Promise<EmailReport | null> {
  if (r.moderationStatus !== 'visible' || r.authorDeletedAt !== undefined) return null;
  if (r.authorId === reader.id || reader.blocked.has(r.authorId)) return null;
  const author = await load.get('profiles', r.authorId);
  if (isSeedProfile(author)) return null;
  const where = subAreaLabel(r);
  const quality = shownQuality(r);
  const quote = withQuote ? notesExcerpt(r.notes) : undefined;
  return {
    who: publicAuthor(author, now).displayName,
    ...(where !== undefined ? { where } : {}),
    at: r.skateEndTime,
    ...(quality !== undefined ? { quality } : {}),
    ...(quote !== undefined ? { quote } : {}),
  };
}

/** A lake still on the map: present, and not removed by a takedown (as the feed drops it). */
async function listedBody(load: DetailLoader, id: string): Promise<Doc<'waterBodies'> | null> {
  const body = await load.get('waterBodies', id);
  return body && standingOf(body).standing !== 'removed' ? body : null;
}

type DigestView = Extract<NotificationView, { type: 'nearby_report_digest' }>;

async function digestDetail(
  load: DetailLoader,
  view: DigestView,
  reader: { id: Id<'profiles'>; blocked: ReadonlySet<string> },
  now: number,
  budget: number,
  /** The first lake to read (its place in the digest's lakes): the ones before it listed nothing. */
  from: number,
): Promise<NotificationEmailDetail> {
  const lakes: DigestLake[] = [];
  let reportCount = 0;
  let lakeCount = 0;
  let spent = 0;
  let unreadFrom: number | undefined;
  const since = view.createdAt - DIGEST_WINDOW_MS;
  for (let i = Math.max(0, from); i < view.bodies.length; i++) {
    const entry = view.bodies[i];
    if (!entry?.body) continue;
    if (lakes.length >= DIGEST_EMAIL_LAKES || spent + DIGEST_LAKE_MAX_READS > budget) {
      // Past the listed cap or the read budget: counted as the digest counted it, never read.
      if (lakes.length < DIGEST_EMAIL_LAKES) unreadFrom ??= i;
      reportCount += entry.count;
      lakeCount++;
      continue;
    }
    // Charged as read: its row, the scan's range and the digest's own report, then what it found.
    spent += 3;
    const body = await listedBody(load, entry.body.id);
    if (!body) continue;
    // The reports posted in the digest's window, newest posted first — by posting time, not skate:
    // a report posted today about a skate days back is in the digest, and a scan by skate time
    // could pass it behind fresher skates posted before the window.
    const scan = await load.ctx.db
      .query('reports')
      .withIndex('by_water_body_moderation_created', (q) =>
        q
          .eq('waterBodyId', body._id)
          .eq('moderationStatus', 'visible')
          .gt('createdAt', since)
          .lte('createdAt', view.createdAt),
      )
      .order('desc')
      .take(DIGEST_SCAN_PER_LAKE);
    const inDigest = [...scan];
    // The digest's own newest report is in it by definition, wherever its skate sorts.
    if (!inDigest.some((r) => r._id === entry.target.id)) {
      const newest = await load.get('reports', entry.target.id);
      if (newest && newest.waterBodyId === body._id) inDigest.push(newest);
    }
    // Every report the scan returned, and an author read for each one shown or skipped (at most).
    spent += scan.length + inDigest.length;
    const shown: { r: Doc<'reports'>; seen: EmailReport }[] = [];
    for (const r of inDigest) {
      const seen = await emailReport(load, r, reader, now, false);
      if (seen) shown.push({ r, seen });
    }
    if (shown.length === 0) continue;
    shown.sort((a, b) => b.seen.at - a.seen.at);
    const reports: EmailReport[] = [];
    for (const { r, seen } of shown.slice(0, DIGEST_EMAIL_REPORTS_PER_LAKE))
      reports.push({ ...seen, ...(await load.marks(r, body)) });
    // Its pins, its author's on the lake, and for the lake its clock's two cells.
    spent += 2 * reports.length + 2;
    // A full scan may have stopped short of the digest's reports: then the digest's own count, which
    // a hidden or blocked report can only have raised, is the floor's best word.
    const count =
      scan.length === DIGEST_SCAN_PER_LAKE ? Math.max(shown.length, entry.count) : shown.length;
    reportCount += count;
    lakeCount++;
    lakes.push({
      id: body._id,
      name: body.name,
      reports,
      count,
    });
  }
  return {
    type: 'nearby_report_digest',
    lakes,
    reportCount,
    lakeCount,
    ...(lakes.length === 0 && unreadFrom !== undefined ? { unreadFrom } : {}),
  };
}

/** The reader's own latest report on a lake, from their newest {@link LAST_LOOK_SCAN}. */
async function lastLookOn(
  load: DetailLoader,
  readerId: Id<'profiles'>,
  bodyId: string,
): Promise<{ at: number; where?: string } | undefined> {
  const own = await load.ctx.db
    .query('reports')
    .withIndex('by_author_skate_end_time', (q) => q.eq('authorId', readerId))
    .order('desc')
    .take(LAST_LOOK_SCAN);
  const last = own.find(
    (r) =>
      r.waterBodyId === bodyId &&
      r.moderationStatus === 'visible' &&
      r.authorDeletedAt === undefined,
  );
  if (!last) return undefined;
  const where = subAreaLabel(last);
  return { at: last.skateEndTime, ...(where !== undefined ? { where } : {}) };
}

/**
 * When the lake's newest visible report's skate ended: one row off the body's visible reports by skate
 * end. A date only — never whose, nor what it said — so a report by someone the reader blocked still
 * dates the lake.
 */
async function lastReportOn(load: DetailLoader, bodyId: string): Promise<number | undefined> {
  // The view's body ref, read from the row this id names (`bodyRef`): a body id by construction.
  const id = bodyId as Id<'waterBodies'>;
  const newest = await load.ctx.db
    .query('reports')
    .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
      q.eq('waterBodyId', id).eq('moderationStatus', 'visible'),
    )
    .order('desc')
    .first();
  return newest?.skateEndTime;
}

/** The ids a bounty-answered row's payload carries, newest last; `[]` for a shape it doesn't. */
function answeringIds(payload: unknown): string[] {
  const ids = (payload as { reportIds?: unknown } | null)?.reportIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * Resolve one row's email detail. `row` is the stored notification (its payload carries what the
 * view drops, a bounty's answering report ids); `view` is the resolver's reading of it. `null` for a
 * view no email is written for.
 */
export async function resolveEmailDetail(
  load: DetailLoader,
  row: Doc<'notifications'>,
  view: NotificationView,
  blocked: ReadonlySet<string>,
  now: number,
  /** The reads a digest may spend finding its lakes; a full chunk's share by default. */
  digestBudget: number = DIGEST_EMAIL_READ_BUDGET,
  /** The digest's first lake to read: `unreadFrom` from a read before. */
  digestFrom = 0,
): Promise<NotificationEmailDetail | null> {
  const reader = { id: row.userId, blocked };
  switch (view.type) {
    case 'nearby_report_digest':
      return await digestDetail(load, view, reader, now, digestBudget, digestFrom);
    case 'bounty_request': {
      const bounty = await load.get('bounties', view.target.id);
      const postedAt = bounty?.createdAt ?? view.createdAt;
      // Told because it's near (D445): when the lake was last looked at, by anyone. Told because
      // they reported there: their own last look.
      if (view.near !== undefined) {
        const lastReport = view.body ? await lastReportOn(load, view.body.id) : undefined;
        return {
          type: 'bounty_request',
          postedAt,
          ...(lastReport !== undefined ? { lastReport } : {}),
        };
      }
      const lastLook = view.body ? await lastLookOn(load, row.userId, view.body.id) : undefined;
      return {
        type: 'bounty_request',
        postedAt,
        ...(lastLook !== undefined ? { lastLook } : {}),
      };
    }
    case 'bounty_answered': {
      let newest: Doc<'reports'> | null = null;
      let report: EmailReport | undefined;
      let lake: Doc<'waterBodies'> | null = null;
      for (const id of answeringIds(row.payload).slice(-BOUNTY_ANSWER_SCAN)) {
        const r = await load.get('reports', id);
        if (!r || (newest !== null && r.createdAt <= newest.createdAt)) continue;
        // A lake taken down since takes its reports out of email, as it does the digest and feed.
        const body = await listedBody(load, r.waterBodyId);
        if (!body) continue;
        const seen = await emailReport(load, r, reader, now, true);
        if (!seen) continue;
        newest = r;
        report = seen;
        lake = body;
      }
      if (newest !== null && report !== undefined && lake !== null)
        report = { ...report, ...(await load.marks(newest, lake)) };
      return { type: 'bounty_answered', ...(report !== undefined ? { report } : {}) };
    }
    case 'activity_detected': {
      const activity = await load.get('gpsActivities', view.activityId);
      // Only the reader's own skate says where and from what — an id that isn't theirs says nothing.
      const mine = activity !== null && activity.userId === row.userId ? activity : null;
      const bay =
        mine?.subAreaId !== undefined ? await load.get('waterBodySubAreas', mine.subAreaId) : null;
      const standingBay = bay && bay.removedAt === undefined ? bay : null;
      const bayName = standingBay?.name.trim() ?? '';
      let where: string | undefined;
      if (view.body) {
        const town = await load.town(view.body.id);
        const lake = bayName ? `${bayName} · ${view.body.name}` : view.body.name;
        where = town !== null ? `${lake}, ${town}` : lake;
      }
      const source = mine ? PROVIDER_NAMES[mine.provider] : undefined;
      // Only while the skate is still the person's to post: the map is deleted at its posting.
      const mapUrl =
        mine?.inviteMapStorageId !== undefined && mine.linkedReportId === undefined
          ? await load.ctx.storage.getUrl(mine.inviteMapStorageId)
          : null;
      return {
        type: 'activity_detected',
        ...(where !== undefined ? { where } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(mapUrl !== null ? { mapUrl } : {}),
      };
    }
    case 'content_flag_resolved':
    case 'moderator_decision':
      return { type: 'plain' };
    default:
      return null;
  }
}
