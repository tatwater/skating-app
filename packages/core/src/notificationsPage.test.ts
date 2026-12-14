import { describe, expect, test } from 'vitest';
import { cronReportOf } from './cronFamilyPage';
import { CONVEX_ACTION_LIMIT_MS } from './cronLiveness';
import { HEALTH_FAMILY_OF } from './healthFamilies';
import { NOTIFICATION_TYPES } from './notifications';
import {
  deliveryOwedUntil,
  NOTIFICATION_DAY_KEYS,
  NOTIFICATION_DELIVERY_KEYS,
  NOTIFICATION_RECEIPT_DELAY_MS,
  NOTIFICATIONS_COUNTS,
  NOTIFICATIONS_FLUSH_CHANGED_FALLBACK,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_JOBS,
  notificationTypeCountKey,
  receiptsOwedUntil,
  STAFF_EMAIL_KINDS,
  seasonEmailLink,
} from './notificationsPage';

/** The recorder's count-key rule (`cronRuns.COUNT_KEY`) and its cap (`RUN_COUNTS_MAX`). */
const COUNT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const RUN_COUNTS_MAX = 64;

describe('the Notifications family', () => {
  test('its crons are exactly the family’s in HEALTH_FAMILY_OF', () => {
    const family = Object.entries(HEALTH_FAMILY_OF)
      .filter(([, f]) => f === 'notifications')
      .map(([job]) => job)
      .sort();
    expect([...NOTIFICATIONS_JOBS].sort()).toEqual(family);
  });

  test('every count key is one the recorder keeps, under its cap, and named once', () => {
    for (const job of NOTIFICATIONS_JOBS) {
      const spec = NOTIFICATIONS_COUNTS[job];
      expect(spec.keys.length).toBeLessThanOrEqual(RUN_COUNTS_MAX);
      expect(new Set(spec.keys).size).toBe(spec.keys.length);
      for (const key of spec.keys) expect(key).toMatch(COUNT_KEY);
      for (const key of spec.changed) expect(spec.keys).toContain(key);
    }
    for (const key of NOTIFICATIONS_FLUSH_CHANGED_FALLBACK) {
      expect(NOTIFICATIONS_COUNTS[NOTIFICATIONS_FLUSH_JOB].keys).toContain(key);
    }
  });

  test('the day counter keeps only keys a delivering run reports', () => {
    const reported = new Set([
      ...NOTIFICATIONS_COUNTS['flush notification queue'].keys,
      ...NOTIFICATIONS_COUNTS['retry parked notifications'].keys,
      ...NOTIFICATIONS_COUNTS['prompt unreported skates'].keys,
    ]);
    expect(new Set(NOTIFICATION_DAY_KEYS).size).toBe(NOTIFICATION_DAY_KEYS.length);
    for (const key of NOTIFICATION_DAY_KEYS) expect(reported.has(key)).toBe(true);
    for (const key of NOTIFICATION_DELIVERY_KEYS) expect(NOTIFICATION_DAY_KEYS).toContain(key);
  });

  test('a type is a kind: one written and one dropped key per notification type', () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(NOTIFICATION_DAY_KEYS).toContain(notificationTypeCountKey('written', type));
      expect(NOTIFICATION_DAY_KEYS).toContain(notificationTypeCountKey('dropped', type));
    }
  });

  test('worked: a tick that wrote, dropped or expired; never one that only failed or delivered', () => {
    const flush = NOTIFICATIONS_COUNTS[NOTIFICATIONS_FLUSH_JOB];
    expect(cronReportOf(flush, { written: 1 }).worked).toBe(true);
    expect(cronReportOf(flush, { dropped: 1 }).worked).toBe(true);
    expect(cronReportOf(flush, { expired: 1 }).worked).toBe(true);
    expect(cronReportOf(flush, { failed: 3, parked: 1 }).worked).toBe(false);
    expect(cronReportOf(flush, { pushOk: 5, emailed: 1, reads: 40 }).worked).toBe(false);
  });

  test('a run waits on delivery for an action’s limit, on receipts for the delay and one more', () => {
    expect(deliveryOwedUntil(0)).toBe(CONVEX_ACTION_LIMIT_MS + 60_000);
    expect(receiptsOwedUntil(0)).toBe(
      NOTIFICATION_RECEIPT_DELAY_MS + CONVEX_ACTION_LIMIT_MS + 60_000,
    );
  });

  test('a season email points where its button does: Start imagery to Imagery, the news to Seasons', () => {
    expect(seasonEmailLink('opened')).toBe('/admin/machinery/imagery');
    expect(seasonEmailLink('imagery')).toBe('/admin/machinery/imagery');
    expect(seasonEmailLink('winter')).toBe('/admin/seasons');
    expect(seasonEmailLink('closed')).toBe('/admin/seasons');
    expect(seasonEmailLink(null)).toBe('/admin/seasons');
  });

  test('staff mail kinds are distinct', () => {
    expect(new Set(STAFF_EMAIL_KINDS).size).toBe(STAFF_EMAIL_KINDS.length);
  });

  test('the Support lane has two kinds: its hourly email, and a safety ticket mailed at once', () => {
    expect(STAFF_EMAIL_KINDS).toContain('supportDigest');
    expect(STAFF_EMAIL_KINDS).toContain('supportTicket');
  });
});
