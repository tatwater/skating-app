/**
 * The inbox resolver (A08 §1.2): stored rows → `NotificationView`s a client can render.
 *
 * A notification row is ids in a `v.any()` payload. Rendering "Ellie found your report on Lake Morey
 * helpful" means resolving those ids, and the resolution has to survive the content having changed
 * since the row was written:
 *
 * - **The target may be hidden or removed** (D32). The row renders degraded — `available: false`,
 *   described as "a report that's no longer available" — and is never a dead tap. It must not vanish
 *   either: a disappearing inbox row reads like a bug (founder call, A08 #5).
 * - **The actor may have departed.** Under D62 they're anonymized, not erased, so names come through
 *   `publicAuthor` — the same tombstone shape every other surface uses — rather than a new fallback.
 * - **The actor may be blocked.** Block == mute (Phase 03): a block doesn't hide content, but it must
 *   not ring your phone. Actor-keyed rows are filtered through the viewer's block set at **read**
 *   time, so a block applies to old rows too; a row with no unblocked actors left is dropped.
 * - **The payload may be a shape this code has never seen** — a row from before the payloads were
 *   typed, or a type retired after the row was written. `parsePayload` returns `null` and the row
 *   renders as the `unknown` variant instead of throwing the page away.
 *
 * Every referenced document is loaded once per page through a memo, so a page of thirty rows about
 * the same lake costs one body read, not thirty — the N+1 shape A01 dug out of the read path stays out.
 */

import {
  type BountyNear,
  type FeedAuthor,
  HAZARD_LIFECYCLE_PHASES,
  type HazardLifecyclePhase,
  isPassageMarker,
  type NotificationActors,
  type NotificationBodyRef,
  type NotificationView,
  REQUEST_KINDS,
  type RequestKind,
  type ThinIce,
  thinIceOf,
} from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { publicAuthor } from './authorView';
import { lakeClock } from './lakeTimeZone';
import { DOC_MAX } from './readBudget';

// ── Payload parsing ──────────────────────────────────────────────────────────────────────────────

const isString = (x: unknown): x is string => typeof x === 'string';
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStringArray = (x: unknown): x is string[] => Array.isArray(x) && x.every(isString);
const asRecord = (x: unknown): Record<string, unknown> | null =>
  typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : null;

/** The typed reading of a stored payload — the other half of `ActorPayload` in `notificationQueue`. */
type ParsedPayload =
  | {
      kind: 'thumb';
      targetType: 'report' | 'hazard';
      targetId: string;
      actorIds: string[];
      count: number;
    }
  | { kind: 'corroboration'; reportId: string; count: number }
  | { kind: 'comment'; reply: boolean; reportId: string; actorIds: string[]; count: number }
  | { kind: 'hazard_lifecycle'; hazardId: string; phase: HazardLifecyclePhase }
  | { kind: 'flag_resolved'; resolution: 'actioned' | 'dismissed'; stillOff?: true }
  | { kind: 'bounty_request'; bountyId: string; waterBodyId: string; near?: BountyNear }
  | { kind: 'bounty_answered'; bountyId: string; waterBodyId: string; count: number }
  | {
      kind: 'report_bucket';
      waterBodyId: string;
      reportId: string;
      count: number;
      /** Its other reports with the thin-ice warning, newest first (D502). */
      thinReportIds?: string[];
    }
  | { kind: 'accident'; waterBodyId: string; reportId: string }
  | {
      kind: 'digest';
      bodies: {
        waterBodyId: string;
        reportId: string;
        count: number;
        thinReportIds?: string[];
        accidentReportIds?: string[];
      }[];
      totalCount: number;
    }
  | {
      kind: 'activity';
      activityId: string;
      waterBodyId?: string;
      startTime: number;
      credit?: string;
      endTime?: number;
      nearOnly?: true;
      reminder?: true;
    }
  | {
      kind: 'request_decided';
      about: RequestKind | 'drawn';
      outcome: 'approved' | 'declined' | 'rejected' | 'merged';
      waterBodyId?: string;
      note?: string;
    }
  | { kind: 'alert_retracted'; accessAlertId: string; waterBodyId: string }
  | {
      kind: 'content_moderated';
      about: 'report' | 'comment';
      outcome: 'hidden' | 'removed' | 'restored';
      reportId: string;
      waterBodyId: string;
      count: number;
    }
  /** An email to support arrived (D432): the payload holds nothing else, by design. */
  | { kind: 'email_arrived' };

const HAZARD_PHASES: ReadonlySet<string> = new Set(HAZARD_LIFECYCLE_PHASES);
const ASK_KINDS: ReadonlySet<string> = new Set(REQUEST_KINDS);

/**
 * A moderator's decision as `settleTrigger` writes it (D285), or `null`: an ask approved or declined,
 * a drawing approved, rejected or merged into a known body — the pairs a writer gives, and no other.
 */
function parseDecision(p: Record<string, unknown>): ParsedPayload | null {
  if (p.kind === 'alert_retracted') {
    if (!isString(p.accessAlertId) || !isString(p.waterBodyId)) return null;
    return { kind: 'alert_retracted', accessAlertId: p.accessAlertId, waterBodyId: p.waterBodyId };
  }
  if (p.kind === 'content_moderated') {
    const { about, outcome, reportId, waterBodyId } = p;
    if (about !== 'report' && about !== 'comment') return null;
    if (outcome !== 'hidden' && outcome !== 'removed' && outcome !== 'restored') return null;
    if (!isString(reportId) || !isString(waterBodyId)) return null;
    const count = isNumber(p.count) ? p.count : 1;
    return { kind: 'content_moderated', about, outcome, reportId, waterBodyId, count };
  }
  if (p.kind !== 'request_decided' || !isString(p.about)) return null;
  const drawn = p.about === 'drawn';
  if (!drawn && !ASK_KINDS.has(p.about)) return null;
  // A drawing is approved, rejected or merged into a known body (B01-5d); an ask approved or declined.
  const outcomes = drawn ? ['approved', 'rejected', 'merged'] : ['approved', 'declined'];
  if (!isString(p.outcome) || !outcomes.includes(p.outcome)) return null;
  return {
    kind: 'request_decided',
    about: p.about as RequestKind | 'drawn',
    outcome: p.outcome as 'approved' | 'declined' | 'rejected' | 'merged',
    ...(isString(p.waterBodyId) ? { waterBodyId: p.waterBodyId } : {}),
    // An ask's note only: a drawing's reason never reaches the person who drew it.
    ...(!drawn && isString(p.note) && p.note.length > 0 ? { note: p.note } : {}),
  };
}

/** A bounty ask's nearby reason as stored (D445), or nothing for a shape this code doesn't write. */
function bountyNearOf(raw: unknown): { near?: BountyNear } {
  const n = asRecord(raw);
  if (!n) return {};
  const { band, from } = n;
  if ((band !== 30 && band !== 60 && band !== 90) || (from !== 'home' && from !== 'travel'))
    return {};
  return { near: { band, from } };
}

/** Narrow a stored payload by its row's type, or `null` when the shape isn't one this code writes. */
export function parsePayload(
  type: Doc<'notifications'>['type'],
  raw: unknown,
): ParsedPayload | null {
  const p = asRecord(raw);
  if (!p) return null;
  const count = isNumber(p.count) ? p.count : 1;
  switch (type) {
    case 'report_rated':
      if (p.kind === 'thumb') {
        if ((p.targetType !== 'report' && p.targetType !== 'hazard') || !isString(p.targetId))
          return null;
        return {
          kind: 'thumb',
          targetType: p.targetType,
          targetId: p.targetId,
          actorIds: isStringArray(p.actorIds) ? p.actorIds : [],
          count,
        };
      }
      if (p.kind === 'corroboration' && isString(p.reportId)) {
        return { kind: 'corroboration', reportId: p.reportId, count };
      }
      return null;
    case 'report_commented':
      if (!isString(p.reportId)) return null;
      return {
        kind: 'comment',
        reply: p.reply === true,
        reportId: p.reportId,
        actorIds: isStringArray(p.actorIds) ? p.actorIds : [],
        count,
      };
    case 'hazard_confirmation':
      if (!isString(p.hazardId) || !isString(p.phase) || !HAZARD_PHASES.has(p.phase)) return null;
      return {
        kind: 'hazard_lifecycle',
        hazardId: p.hazardId,
        phase: p.phase as HazardLifecyclePhase,
      };
    case 'content_flag_resolved':
      if (p.resolution !== 'actioned' && p.resolution !== 'dismissed') return null;
      return {
        kind: 'flag_resolved',
        resolution: p.resolution,
        ...(p.stillOff === true && { stillOff: true }),
      };
    case 'bounty_request':
      if (!isString(p.bountyId) || !isString(p.waterBodyId)) return null;
      return {
        kind: 'bounty_request',
        bountyId: p.bountyId,
        waterBodyId: p.waterBodyId,
        ...bountyNearOf(p.near),
      };
    case 'bounty_answered':
      if (!isString(p.bountyId) || !isString(p.waterBodyId)) return null;
      return { kind: 'bounty_answered', bountyId: p.bountyId, waterBodyId: p.waterBodyId, count };
    case 'favorite_report':
    case 'great_report_nearby':
    case 'thin_ice_report':
      if (!isString(p.waterBodyId) || !isString(p.reportId)) return null;
      return {
        kind: 'report_bucket',
        waterBodyId: p.waterBodyId,
        reportId: p.reportId,
        count,
        ...(Array.isArray(p.thinReportIds)
          ? { thinReportIds: p.thinReportIds.filter(isString) }
          : {}),
      };
    case 'accident_report':
      if (!isString(p.waterBodyId) || !isString(p.reportId)) return null;
      return { kind: 'accident', waterBodyId: p.waterBodyId, reportId: p.reportId };
    case 'nearby_report_digest': {
      if (!Array.isArray(p.bodies)) return null;
      const bodies: Extract<ParsedPayload, { kind: 'digest' }>['bodies'] = [];
      for (const entry of p.bodies) {
        const b = asRecord(entry);
        if (!b || !isString(b.waterBodyId) || !isString(b.reportId)) continue;
        bodies.push({
          waterBodyId: b.waterBodyId,
          reportId: b.reportId,
          count: isNumber(b.count) ? b.count : 1,
          ...(Array.isArray(b.thinReportIds)
            ? { thinReportIds: b.thinReportIds.filter(isString) }
            : {}),
          ...(Array.isArray(b.accidentReportIds)
            ? { accidentReportIds: b.accidentReportIds.filter(isString) }
            : {}),
        });
      }
      if (bodies.length === 0) return null;
      return {
        kind: 'digest',
        bodies,
        totalCount: isNumber(p.totalCount) ? p.totalCount : bodies.reduce((n, b) => n + b.count, 0),
      };
    }
    case 'moderator_decision':
      return parseDecision(p);
    case 'activity_detected':
      if (!isString(p.activityId) || !isNumber(p.startTime)) return null;
      return {
        kind: 'activity',
        activityId: p.activityId,
        ...(isString(p.waterBodyId) ? { waterBodyId: p.waterBodyId } : {}),
        startTime: p.startTime,
        ...(isString(p.credit) ? { credit: p.credit } : {}),
        ...(isNumber(p.endTime) ? { endTime: p.endTime } : {}),
        ...(p.nearOnly === true ? { nearOnly: true as const } : {}),
        ...(p.reminder === true ? { reminder: true as const } : {}),
      };
    case 'support_email_received':
      return p.kind === 'email_arrived' ? { kind: 'email_arrived' } : null;
  }
}

// ── Resolution ───────────────────────────────────────────────────────────────────────────────────

/** Reports a page reads for its marks alone. */
export const OTHER_REPORTS_READ = 40;
/** And none once this little of the read is left: the lines themselves, and whatever runs beside them, come first. */
const LEFT_FOR_THE_LINES = 8 * DOC_MAX;

/** A per-page document memo: each id is read once no matter how many rows reference it. */
class Loader {
  private readonly memo = new Map<string, Promise<unknown>>();
  private readonly clocks = new Map<string, Promise<string>>();
  private otherReports = 0;
  private reading: Promise<unknown> = Promise.resolve();
  constructor(private readonly ctx: QueryCtx) {}

  get<
    T extends
      | 'profiles'
      | 'reports'
      | 'hazards'
      | 'bounties'
      | 'waterBodies'
      | 'gpsActivities'
      | 'accessAlerts'
      | 'putIns'
      | 'parkingAreas',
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

  /** The clock on one lake (`lakeClock`), read once however many rows are about it. */
  clockOf(waterBodyId: string): Promise<string> {
    let pending = this.clocks.get(waterBodyId);
    if (!pending) {
      pending = this.get('waterBodies', waterBodyId).then((body) => lakeClock(this.ctx, body));
      this.clocks.set(waterBodyId, pending);
    }
    return pending;
  }

  /**
   * A row's report past the one it links, read only for the row's mark: at most {@link OTHER_REPORTS_READ}
   * a page and never past half of what a read may take, since a digest names several for each of many
   * lakes. Past that a mark may be missing from a line; the bell always opens, and the lake and the report
   * still say it. One at a time, though rows resolve together, so each sees what the last one took.
   */
  otherReport(id: string): Promise<Doc<'reports'> | null> {
    const next = this.reading.then(async () => {
      if (this.memo.has(`reports:${id}`)) return this.get('reports', id);
      const { bytesRead } = await this.ctx.meta.getTransactionMetrics();
      if (this.otherReports >= OTHER_REPORTS_READ || bytesRead.remaining < LEFT_FOR_THE_LINES)
        return null;
      this.otherReports++;
      return this.get('reports', id);
    });
    this.reading = next;
    return next;
  }
}

/**
 * Resolve one page of a viewer's rows. Rows whose every actor is blocked are omitted (the read-time
 * half of block == mute); everything else comes back, degraded where it has to.
 */
export async function resolveNotifications(
  ctx: QueryCtx,
  rows: readonly Doc<'notifications'>[],
  blocked: ReadonlySet<string>,
  now: number,
): Promise<NotificationView[]> {
  const load = new Loader(ctx);
  // Rows resolve concurrently rather than one `await` chain at a time: a page is thirty rows of a
  // few reads each, and serializing them is thirty times the round trips for no ordering benefit —
  // `Promise.all` keeps the page order, and the memo dedups across rows regardless of which one
  // asked first because it stores the *promise*, set synchronously before any read resolves.
  const views = await Promise.all(rows.map((row) => resolveOne(load, row, blocked, now)));
  return views.filter((view): view is NotificationView => view !== null);
}

async function bodyRef(load: Loader, id: string | undefined): Promise<NotificationBodyRef | null> {
  if (id === undefined) return null;
  const body = await load.get('waterBodies', id);
  return body ? { id: body._id, name: body.name } : null;
}

/**
 * `{ thinIce }` when the row's newest report, or a thin one it names, is thin as it reads now (D502):
 * an edit is followed, a hidden report's readings are never shown, and a row from before the warning
 * has it too. The mark goes wherever a card has it, a single thin spot included; the narrower line the alerts
 * turn on is in `thinIce.throughout`, for the sentence.
 */
async function thinIceFor(
  load: Loader,
  ids: { reportId: string; thinReportIds?: readonly string[] },
): Promise<{ thinIce?: ThinIce }> {
  for (const id of [ids.reportId, ...(ids.thinReportIds ?? [])]) {
    const report = id === ids.reportId ? await load.get('reports', id) : await load.otherReport(id);
    if (report?.moderationStatus !== 'visible') continue;
    const thinIce = thinIceOf(report.iceThickness);
    if (thinIce) return { thinIce };
  }
  return {};
}

/** `{ wentThrough }` when a digest lake's newest report, or one it names, is still of an accident (D503). */
async function wentThroughFor(
  load: Loader,
  ids: { reportId: string; accidentReportIds?: readonly string[] },
): Promise<{ wentThrough?: true }> {
  for (const id of [ids.reportId, ...(ids.accidentReportIds ?? [])]) {
    const report = id === ids.reportId ? await load.get('reports', id) : await load.otherReport(id);
    if (report?.moderationStatus === 'visible' && report.accident !== undefined) {
      return { wentThrough: true };
    }
  }
  return {};
}

/**
 * Names for the sentence and the first one's photo, blocked actors removed. `null` when nobody is
 * left to attribute it to.
 */
async function actorsFor(
  load: Loader,
  actorIds: readonly string[],
  blocked: ReadonlySet<string>,
  now: number,
): Promise<NotificationActors | null> {
  const kept = actorIds.filter((id) => !blocked.has(id));
  // An old row with no actor list at all (pre-A08 shape) still describes something that happened;
  // "Someone" is the honest attribution rather than dropping it.
  if (actorIds.length > 0 && kept.length === 0) return null;
  const people: FeedAuthor[] = [];
  for (const id of kept.slice(0, 2)) {
    people.push(publicAuthor(await load.get('profiles', id), now));
  }
  const imageUrl = people[0]?.profileImageUrl;
  return {
    names: people.map((p) => p.displayName),
    ...(imageUrl !== undefined ? { imageUrl } : {}),
    count: kept.length,
  };
}

async function resolveOne(
  load: Loader,
  row: Doc<'notifications'>,
  blocked: ReadonlySet<string>,
  now: number,
): Promise<NotificationView | null> {
  const base = {
    id: row._id,
    createdAt: row.createdAt,
    ...(row.readAt !== undefined ? { readAt: row.readAt } : {}),
  };
  const payload = parsePayload(row.type, row.payload);
  if (!payload) return { ...base, type: 'unknown' };

  switch (payload.kind) {
    case 'thumb': {
      const actors = await actorsFor(load, payload.actorIds, blocked, now);
      if (!actors) return null;
      const target =
        payload.targetType === 'report'
          ? await load.get('reports', payload.targetId)
          : await load.get('hazards', payload.targetId);
      const available = target?.moderationStatus === 'visible';
      return {
        ...base,
        type: 'report_rated',
        kind: 'thumb',
        targetType: payload.targetType,
        target: { id: payload.targetId, available },
        body: await bodyRef(load, target?.waterBodyId),
        actors,
      };
    }
    case 'corroboration': {
      const report = await load.get('reports', payload.reportId);
      return {
        ...base,
        type: 'report_rated',
        kind: 'corroboration',
        target: { id: payload.reportId, available: report?.moderationStatus === 'visible' },
        body: await bodyRef(load, report?.waterBodyId),
        count: payload.count,
      };
    }
    case 'comment': {
      const actors = await actorsFor(load, payload.actorIds, blocked, now);
      if (!actors) return null;
      const report = await load.get('reports', payload.reportId);
      return {
        ...base,
        type: 'report_commented',
        reply: payload.reply,
        target: { id: payload.reportId, available: report?.moderationStatus === 'visible' },
        body: await bodyRef(load, report?.waterBodyId),
        actors,
        count: payload.count,
      };
    }
    case 'hazard_lifecycle': {
      const hazard = await load.get('hazards', payload.hazardId);
      return {
        ...base,
        type: 'hazard_confirmation',
        target: { id: payload.hazardId, available: hazard?.moderationStatus === 'visible' },
        body: await bodyRef(load, hazard?.waterBodyId),
        phase: payload.phase,
        ...(hazard && isPassageMarker(hazard.type) ? { crossing: true } : {}),
      };
    }
    case 'flag_resolved':
      return {
        ...base,
        type: 'content_flag_resolved',
        resolution: payload.resolution,
        ...(payload.stillOff && { stillOff: true }),
      };
    case 'bounty_request': {
      const bounty = await load.get('bounties', payload.bountyId);
      return {
        ...base,
        type: 'bounty_request',
        target: { id: payload.bountyId, available: bounty?.status === 'open' },
        body: await bodyRef(load, payload.waterBodyId),
        ...(payload.near !== undefined ? { near: payload.near } : {}),
      };
    }
    case 'bounty_answered': {
      const bounty = await load.get('bounties', payload.bountyId);
      // "Available" here means there's still something to do — a bounty already ruled on isn't a
      // dead end exactly, but the ask ("mark it helpful") no longer applies, and the bounty page
      // still opens from the lake.
      return {
        ...base,
        type: 'bounty_answered',
        target: { id: payload.bountyId, available: bounty !== null },
        body: await bodyRef(load, payload.waterBodyId),
        count: payload.count,
      };
    }
    case 'report_bucket': {
      const report = await load.get('reports', payload.reportId);
      return {
        ...base,
        type:
          row.type === 'great_report_nearby' || row.type === 'thin_ice_report'
            ? row.type
            : 'favorite_report',
        target: { id: payload.reportId, available: report?.moderationStatus === 'visible' },
        body: await bodyRef(load, payload.waterBodyId),
        count: payload.count,
        // The bay, off the report's own stamp (A09) — a bucket of one is about one place. Read from
        // the report already in hand rather than the bay row, so a rename that has not been
        // re-stamped yet reads the way the feed card does.
        ...(payload.count === 1 && report?.subAreaName !== undefined
          ? { subAreaName: report.subAreaName }
          : {}),
        ...(await thinIceFor(load, payload)),
      };
    }
    case 'accident': {
      const report = await load.get('reports', payload.reportId);
      const accident = report?.accident;
      return {
        ...base,
        type: 'accident_report',
        // Taken down, or the section taken out: the row stays, and opens nothing.
        target: {
          id: payload.reportId,
          available: report?.moderationStatus === 'visible' && accident !== undefined,
        },
        body: await bodyRef(load, payload.waterBodyId),
        ...(report?.subAreaName !== undefined ? { subAreaName: report.subAreaName } : {}),
        when: {
          ...(accident?.at !== undefined ? { at: accident.at } : {}),
          skateEndTime: report?.skateEndTime ?? row.createdAt,
        },
        timeZone: await load.clockOf(payload.waterBodyId),
      };
    }
    case 'digest': {
      const bodies: Extract<NotificationView, { type: 'nearby_report_digest' }>['bodies'] = [];
      for (const entry of payload.bodies) {
        const report = await load.get('reports', entry.reportId);
        bodies.push({
          body: await bodyRef(load, entry.waterBodyId),
          target: { id: entry.reportId, available: report?.moderationStatus === 'visible' },
          count: entry.count,
          ...(await thinIceFor(load, entry)),
          ...(await wentThroughFor(load, entry)),
        });
      }
      return { ...base, type: 'nearby_report_digest', bodies, totalCount: payload.totalCount };
    }
    case 'activity':
      return {
        ...base,
        type: 'activity_detected',
        activityId: payload.activityId,
        body: await bodyRef(load, payload.waterBodyId),
        startTime: payload.startTime,
        ...(payload.credit !== undefined ? { credit: payload.credit } : {}),
        ...(payload.endTime !== undefined ? { endTime: payload.endTime } : {}),
        ...(payload.nearOnly ? { nearOnly: true } : {}),
        ...(payload.reminder ? { reminder: true } : {}),
      };
    case 'request_decided':
      return {
        ...base,
        type: 'moderator_decision',
        about: payload.about,
        outcome: payload.outcome,
        body: await bodyRef(load, payload.waterBodyId),
        ...(payload.note !== undefined ? { note: payload.note } : {}),
      };
    case 'alert_retracted': {
      const place = await alertPlace(load, payload.accessAlertId);
      return {
        ...base,
        type: 'moderator_decision',
        about: 'accessAlert',
        outcome: 'retracted',
        body: await bodyRef(load, payload.waterBodyId),
        ...(place !== undefined ? { place } : {}),
      };
    }
    case 'content_moderated':
      return {
        ...base,
        type: 'moderator_decision',
        about: payload.about,
        outcome: payload.outcome,
        body: await bodyRef(load, payload.waterBodyId),
        reportId: payload.reportId,
        count: payload.count,
      };
    case 'email_arrived':
      return { ...base, type: 'support_email_received' };
  }
}

/**
 * The spot a retracted alert was about — its put-in's or lot's own name, where it has one (a derived
 * label isn't stored, and the sentence stands on the lake without it). Read now, not at the flush, so
 * a renamed spot reads by its current name, as every other name here does.
 */
async function alertPlace(load: Loader, accessAlertId: string): Promise<string | undefined> {
  const alert = await load.get('accessAlerts', accessAlertId);
  if (!alert) return undefined;
  const spot =
    alert.putInId !== undefined
      ? await load.get('putIns', alert.putInId)
      : alert.parkingAreaId !== undefined
        ? await load.get('parkingAreas', alert.parkingAreaId)
        : null;
  const name = spot?.name?.trim();
  return name ? name : undefined;
}
