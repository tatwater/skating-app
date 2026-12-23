/**
 * **Reading what Garmin sends** (B09 §10): one call's JSON, mapped onto core's `DeliveredActivity`
 * and the people who have let go. Pure: nothing here is stored, scheduled or logged.
 *
 * A call can hold several people and several activities. Whatever this can't read is left out rather
 * than failing the rest; anything that isn't one of the three kinds Gli takes is ignored.
 */

import type { DeliveredActivity, DeliveredPoint } from '@skating/core';
import type { WatchNotice } from '../lib/watchAdapters';
import { ACTIVITY_PERMISSION } from './api';

type Fields = Record<string, unknown>;

const fields = (v: unknown): Fields | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const number = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
/** An id, written as text or as a whole number. */
const id = (v: unknown): string | null =>
  typeof v === 'string' && v !== '' ? v : Number.isSafeInteger(v) ? String(v) : null;

/** How far a sample may sit before the activity's start: core's own slack for a delivery. */
const START_SLACK_MS = 60_000;
/** Past this after its start, a sample's clock is wrong rather than the skate long. */
const LONGEST_MS = 24 * 60 * 60 * 1000;

/** One sample as a timed point, or `null` for one with no position (indoors, before a fix). */
function point(raw: unknown): DeliveredPoint | null {
  const s = fields(raw);
  if (s === null) return null;
  const lat = number(s.latitudeInDegree);
  const lng = number(s.longitudeInDegree);
  const t = number(s.startTimeInSeconds);
  if (lat === null || lng === null || t === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const ele = number(s.elevationInMeters);
  return { lat, lng, t: t * 1000, ...(ele !== null ? { ele } : {}) };
}

/**
 * **One activity**, or `null` for one there is nothing to keep from: no person, id or start, entered
 * by hand, or without two timed positions. The parent of a multi-part activity is left out too,
 * since its parts come on their own.
 *
 * The end is the later of the stated duration and the last sample, so a skate with a long pause in
 * it keeps the points after the pause.
 */
export function deliveredActivity(raw: unknown): DeliveredActivity | null {
  const entry = fields(raw);
  if (entry === null) return null;
  const summary = { ...entry, ...fields(entry.summary) };
  const externalUserId = id(entry.userId);
  const providerActivityId = id(summary.activityId) ?? id(summary.summaryId);
  const startSeconds = number(summary.startTimeInSeconds);
  if (externalUserId === null || providerActivityId === null || startSeconds === null) return null;
  if (summary.manual === true || summary.isParent === true) return null;

  const startTime = startSeconds * 1000;
  const points: DeliveredPoint[] = [];
  let moving: number | null = null;
  for (const sample of list(entry.samples)) {
    const p = point(sample);
    if (p === null || p.t < startTime - START_SLACK_MS || p.t > startTime + LONGEST_MS) continue;
    points.push(p);
    const m = number((sample as Fields).movingDurationInSeconds);
    if (m !== null && m >= 0) moving = Math.max(moving ?? 0, m);
  }
  if (points.length < 2) return null;
  points.sort((a, b) => a.t - b.t);

  const duration = Math.max(0, number(summary.durationInSeconds) ?? 0);
  const last = (points[points.length - 1] as DeliveredPoint).t;
  const endTime = Math.max(startTime + Math.min(duration * 1000, LONGEST_MS), last);
  const device = typeof summary.deviceName === 'string' ? summary.deviceName.trim() : '';
  return {
    provider: 'garmin',
    externalUserId,
    providerActivityId,
    startTime,
    endTime,
    points,
    ...(moving !== null
      ? { elapsedSeconds: Math.min(moving, Math.round((endTime - startTime) / 1000)) }
      : {}),
    // "unknown" is no device: the credit is then the brand alone.
    ...(device !== '' && device.toLowerCase() !== 'unknown' ? { deviceModel: device } : {}),
  };
}

function* mapped(entries: unknown[]): Generator<DeliveredActivity> {
  for (const entry of entries) {
    const activity = deliveredActivity(entry);
    if (activity !== null) yield activity;
  }
}

/** One call's body, already parsed. */
export function readNotice(body: unknown): WatchNotice {
  const call = fields(body) ?? {};
  const people = (key: string) =>
    list(call[key]).flatMap((raw) => {
      const entry = fields(raw);
      const userId = id(entry?.userId);
      return entry !== null && userId !== null ? [{ userId, entry }] : [];
    });
  return {
    seen: Object.values(call).reduce<number>((n, entries) => n + list(entries).length, 0),
    // Mapped one at a time as they are taken, so a call's tracks aren't all held twice.
    activities: mapped(list(call.activityDetails)),
    ended: people('deregistrations').map((p) => p.userId),
    // Only a list that says so: one Gli can't read withdraws nothing.
    withdrawn: people('userPermissionsChange')
      .filter(
        ({ entry }) =>
          Array.isArray(entry.permissions) && !entry.permissions.includes(ACTIVITY_PERMISSION),
      )
      .map((p) => p.userId),
  };
}
