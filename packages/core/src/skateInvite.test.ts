import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  DELIVERY_INVITE,
  inviteDueBefore,
  reminderDueAt,
  reminderSendsNow,
  runtimeTimeZone,
  SKATE_DOOR_PARAM,
  SKATE_INVITE_PUSH,
  skateDayLabel,
  skateDayWords,
  skateDoorPath,
  skateTimeRange,
} from './skateInvite';
import { zonedParts } from './zonedTime';

const HOUR = 60 * 60 * 1000;
const ZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
/** Any instant across two winters (and the clock changes between them). */
const instant = fc.integer({ min: Date.UTC(2025, 9, 1), max: Date.UTC(2027, 3, 30) });
const zone = fc.constantFrom(...ZONES);

describe('the invitation’s timing', () => {
  test('a skate is due once it has settled a quarter hour', () => {
    fc.assert(
      fc.property(instant, (now) => {
        expect(inviteDueBefore(now)).toBe(now - DELIVERY_INVITE.settleMs);
      }),
    );
    expect(DELIVERY_INVITE.settleMs).toBe(15 * 60 * 1000);
  });

  test('the reminder is 7 PM on the invitation’s own day in the zone, never another day', () => {
    fc.assert(
      fc.property(instant, zone, (invitedAt, tz) => {
        const due = reminderDueAt(invitedAt, tz);
        if (due === null) return;
        const at = zonedParts(due, tz);
        const sent = zonedParts(invitedAt, tz);
        expect([at.hour, at.minute]).toEqual([DELIVERY_INVITE.reminderHour, 0]);
        expect([at.year, at.month, at.day]).toEqual([sent.year, sent.month, sent.day]);
        // At least two hours after the invitation, and never past the day's end.
        expect(due - invitedAt).toBeGreaterThanOrEqual(DELIVERY_INVITE.reminderLeadMs);
        expect(due - invitedAt).toBeLessThan(20 * HOUR);
      }),
    );
  });

  test('an invitation after 5 PM gets none; by 5 PM, one; with no zone, none', () => {
    fc.assert(
      fc.property(instant, zone, (invitedAt, tz) => {
        const p = zonedParts(invitedAt, tz);
        const ms = ((invitedAt % 1000) + 1000) % 1000;
        const minutes = p.hour * 60 + p.minute + (p.second + ms / 1000) / 60;
        const lastCall =
          DELIVERY_INVITE.reminderHour * 60 - DELIVERY_INVITE.reminderLeadMs / 60_000;
        expect(reminderDueAt(invitedAt, tz) !== null).toBe(minutes <= lastCall);
      }),
    );
    expect(reminderDueAt(Date.UTC(2026, 0, 15, 16), null)).toBeNull();
    // 11 AM in New York goes at 7 PM there; 5:01 PM gets none.
    expect(reminderDueAt(Date.UTC(2026, 0, 15, 16), 'America/New_York')).toBe(
      Date.UTC(2026, 0, 16, 0),
    );
    expect(reminderDueAt(Date.UTC(2026, 0, 15, 22, 1), 'America/New_York')).toBeNull();
  });

  test('a reminder goes from its hour, and not past the two hours after it', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -6 * HOUR, max: 6 * HOUR }), (due, offset) => {
        const now = due + offset;
        expect(reminderSendsNow(due, now)).toBe(
          offset >= 0 && offset < DELIVERY_INVITE.reminderLateMs,
        );
      }),
    );
  });
});

describe('the words for when', () => {
  const tz = 'America/New_York';
  // Thu, Jan 15 2026, 2 PM in New York.
  const now = Date.UTC(2026, 0, 15, 19);

  test('today, yesterday, a weekday within the week, then the date', () => {
    expect(skateDayWords(Date.UTC(2026, 0, 15, 14), now, tz)).toBe('today');
    // 11 PM on the 14th in New York is the 15th in UTC: the zone's day decides.
    expect(skateDayWords(Date.UTC(2026, 0, 15, 4), now, tz)).toBe('yesterday');
    expect(skateDayWords(Date.UTC(2026, 0, 10, 15), now, tz)).toBe('on Saturday');
    expect(skateDayWords(Date.UTC(2026, 0, 2, 15), now, tz)).toBe('on Jan 2');
    expect(skateDayWords(Date.UTC(2025, 0, 15, 15), now, tz)).toBe('on Jan 15, 2025');
    // A start a little ahead of the clock still reads as today.
    expect(skateDayWords(now + HOUR, now, tz)).toBe('today');
    expect(skateDayLabel(Date.UTC(2026, 0, 15, 14), now, tz)).toBe('Today');
    expect(skateDayLabel(Date.UTC(2026, 0, 10, 15), now, tz)).toBe('Saturday');
    expect(skateDayLabel(Date.UTC(2026, 0, 2, 15), now, tz)).toBe('Jan 2');
  });

  test('a skate’s times share their half of the day when they can', () => {
    const at = (h: number, m = 0) => Date.UTC(2026, 0, 15, h + 5, m);
    expect(skateTimeRange(at(9, 30), at(11, 30), tz)).toBe('9:30–11:30 AM');
    expect(skateTimeRange(at(11, 30), at(13, 10), tz)).toBe('11:30 AM–1:10 PM');
    expect(skateTimeRange(at(9, 30), undefined, tz)).toBe('9:30 AM');
    expect(skateTimeRange(at(9, 30), at(9, 30), tz)).toBe('9:30 AM');
  });

  test('the runtime’s zone is a real one', () => {
    expect(() => new Intl.DateTimeFormat('en-US', { timeZone: runtimeTimeZone() })).not.toThrow();
  });
});

describe('the skate door and the push', () => {
  test('the door is Latest with the skate’s id, encoded', () => {
    expect(SKATE_DOOR_PARAM).toBe('postSkate');
    expect(skateDoorPath('k57dd1')).toBe('/latest?postSkate=k57dd1');
    expect(skateDoorPath('a/b&c')).toBe('/latest?postSkate=a%2Fb%26c');
  });

  test('the push’s category and its two actions, in relaxed words', () => {
    expect(SKATE_INVITE_PUSH).toEqual({
      categoryId: 'skateInvite',
      actions: {
        addReport: { id: 'addReport', title: 'Add a report' },
        notNow: { id: 'notNow', title: 'Not now' },
      },
    });
  });
});
