import { describe, expect, it } from 'vitest';

import { BOARD_NOON } from '@/test/boardNow';

import {
  ageLabel,
  agoInSentence,
  clockLabel,
  dayLabel,
  daysBetween,
  expiresLabel,
  hazardWhen,
  hazardWhenBy,
  lastSeenDay,
  sinceLabel,
  skateWhen,
  whenLabel,
} from './panelTime';

// Saturday 16 January 2027, noon local — the boards' "today".
const now = BOARD_NOON;
const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime();

describe('panelTime', () => {
  it('counts calendar days, not 24-hour spans', () => {
    expect(daysBetween(at(16, 0, 5), now)).toBe(0);
    expect(daysBetween(at(15, 23, 50), now)).toBe(1);
    expect(daysBetween(at(9, 12), now)).toBe(7);
  });

  it('says the clock', () => {
    expect(clockLabel(at(16, 11, 40))).toBe('11:40 AM');
  });

  it('names the day: today, yesterday, a weekday inside the week, then a date', () => {
    expect(dayLabel(at(16, 9), now)).toBe('Today');
    expect(dayLabel(now + 60_000, now)).toBe('Today');
    expect(dayLabel(at(15, 9), now)).toBe('Yesterday');
    expect(dayLabel(at(14, 15), now)).toBe('Thursday');
    expect(dayLabel(at(4, 9), now)).toBe('Jan 4');
  });

  it('names the day where the lake is, when it’s told where', () => {
    const noon = Date.UTC(2027, 0, 16, 17);
    const label = (ms: number, timeZone: string) => dayLabel(ms, noon, timeZone);
    const early = Date.UTC(2027, 0, 16, 6);
    expect(label(early, 'America/New_York')).toBe('Today');
    expect(label(early, 'America/Los_Angeles')).toBe('Yesterday');
    expect(label(Date.UTC(2027, 0, 14, 3), 'America/New_York')).toBe('Wednesday');
    expect(label(Date.UTC(2027, 0, 5, 3), 'America/New_York')).toBe('Jan 4');
  });

  it('says when a hazard was seen, and when it was posted if that was a later day', () => {
    const seen = (firstReportedAt: number, createdAt: number) =>
      hazardWhen({ firstReportedAt, createdAt }, now);
    expect(seen(at(14, 15), at(16, 9))).toBe('Seen Thursday, posted today');
    expect(seen(at(4, 9), at(15, 9))).toBe('Seen Jan 4, posted yesterday');
    // The same day, however far apart: one day is enough.
    expect(seen(at(14, 9), at(14, 20))).toBe('Reported Thursday');
    expect(seen(at(16, 9), at(16, 9))).toBe('Reported today');
  });

  it('says whose sighting it was, and that it was somebody’s where they can’t be named', () => {
    const later = { firstReportedAt: at(14, 15), createdAt: at(16, 9) };
    expect(hazardWhenBy(later, now)).toBe('Seen Thursday, posted today');
    expect(hazardWhenBy(later, now, { name: 'Noreen' })).toBe(
      'Seen Thursday, posted today by Noreen',
    );
    expect(hazardWhenBy(later, now, { own: true })).toBe('Seen Thursday, posted today by you');
    expect(hazardWhenBy(later, now, { name: null })).toBe('First seen Thursday by another skater');
    const today = { firstReportedAt: at(16, 9), createdAt: at(16, 9) };
    expect(hazardWhenBy(today, now, { name: 'Noreen' })).toBe('Reported today by Noreen');
  });

  it('says the day a hazard was last seen only when that’s a later one', () => {
    const seen = (firstReportedAt: number, lastSeenAt: number) =>
      lastSeenDay({ firstReportedAt, lastSeenAt }, now);
    expect(seen(at(9, 9), at(16, 9))).toBe('today');
    expect(seen(at(9, 9), at(14, 9))).toBe('Thursday');
    expect(seen(at(16, 8), at(16, 9))).toBeNull();
  });

  it('gives a row’s corner its short age', () => {
    expect(ageLabel(now - 20_000, now)).toBe('just now');
    expect(ageLabel(now - 25 * 60_000, now)).toBe('25 min');
    expect(ageLabel(at(16, 9), now)).toBe('3 h');
    expect(ageLabel(at(14, 15), now)).toBe('Thu');
    expect(ageLabel(at(4, 9), now)).toBe('Jan 4');
  });

  it('says how long ago something was done, then the day it was', () => {
    const minute = 60_000;
    expect(agoInSentence(now + minute, now)).toBe('just now');
    expect(agoInSentence(now - 59_000, now)).toBe('just now');
    expect(agoInSentence(now - minute, now)).toBe('1 minute ago');
    expect(agoInSentence(now - 59 * minute, now)).toBe('59 minutes ago');
    expect(agoInSentence(now - 119 * minute, now)).toBe('1 hour ago');
    expect(agoInSentence(at(15, 13), now)).toBe('23 hours ago');
    expect(agoInSentence(at(15, 9), now)).toBe('yesterday');
    expect(agoInSentence(at(14, 15), now)).toBe('Thursday');
    expect(agoInSentence(at(4, 9), now)).toBe('Jan 4');
  });

  /**
   * The corner counts hours across midnight. Read just after midnight, a report that ended at
   * 11 PM is ninety minutes old; it used to read "Fri", because the hour branch also demanded the
   * same calendar day. The day words stay calendar-true — that is `dayLabel`'s job, not the
   * corner's. Pinned deliberately so the behavior is not merely sampled at whatever hour CI runs.
   */
  it('counts hours across midnight, and still names the day as yesterday', () => {
    const justAfterMidnight = new Date(2027, 0, 16, 0, 30).getTime();
    const lateLastNight = new Date(2027, 0, 15, 23, 0).getTime();

    expect(ageLabel(lateLastNight, justAfterMidnight)).toBe('1 h');
    expect(ageLabel(new Date(2027, 0, 15, 23, 50).getTime(), justAfterMidnight)).toBe('40 min');
    expect(dayLabel(lateLastNight, justAfterMidnight)).toBe('Yesterday');
    expect(whenLabel(lateLastNight, justAfterMidnight)).toBe('Fri · 11:00 PM');

    // A full day back is still the weekday — only the under-24-hour window changed.
    expect(ageLabel(new Date(2027, 0, 14, 23, 0).getTime(), justAfterMidnight)).toBe('Thu');
  });

  /**
   * An instant *ahead* of `now` reads as the present rather than as a negative age — deliberate,
   * for a device whose clock runs fast. It is pinned here because of how it fails: it is also what
   * makes an unpinned test look pinned. `ProfilePage`'s fixtures sat in 2027 while the component
   * read the real clock, and the "Today" assertion passed through this branch for two months
   * before anyone would have noticed, with the first red appearing on 17 January 2027
   * (Greptile, #103). If a calendar assertion is green only because its fixture is in the future,
   * it is not testing the label.
   */
  it('reads an instant ahead of now as the present — clock skew, not a date', () => {
    const ahead = now + 2 * 60 * 60_000;
    expect(dayLabel(ahead, now)).toBe('Today');
    expect(ageLabel(ahead, now)).toBe('just now');
    expect(whenLabel(ahead, now)).toBe('Today · 2:00 PM');
    // A fixture a whole day ahead still reads as today, which is the trap.
    expect(dayLabel(now + 24 * 60 * 60_000, now)).toBe('Today');
  });

  it('says since when with its day, unless that is today', () => {
    expect(sinceLabel(at(16, 11, 40), now)).toBe('11:40 AM');
    expect(sinceLabel(at(15, 9, 6), now)).toBe('yesterday, 9:06 AM');
    expect(sinceLabel(at(11, 9, 6), now)).toBe('Monday, 9:06 AM');
    expect(sinceLabel(at(4, 9, 5), now)).toBe('Jan 4, 9:05 AM');
  });

  it('says how long an ask stays open, in what is left of it', () => {
    const MIN = 60_000;
    const HOUR = 60 * MIN;
    const DAY = 24 * HOUR;
    expect(expiresLabel(now - 1, now)).toBe('Expiring');
    expect(expiresLabel(now + 10 * MIN, now)).toBe('Expires within the hour');
    expect(expiresLabel(now + HOUR, now)).toBe('Expires in 1 hour');
    expect(expiresLabel(now + 5 * HOUR + 50 * MIN, now)).toBe('Expires in 5 hours');
    expect(expiresLabel(now + DAY, now)).toBe('Expires in 1 day');
    // Never more than there is: 25 and a half days left is 25.
    expect(expiresLabel(now + 25.6 * DAY, now)).toBe('Expires in 25 days');
  });

  it('gives a report’s corner its day and clock', () => {
    expect(whenLabel(at(16, 11, 40), now)).toBe('Today · 11:40 AM');
    expect(whenLabel(at(14, 15, 15), now)).toBe('Thu · 3:15 PM');
    expect(whenLabel(at(4, 9, 5), now)).toBe('Jan 4 · 9:05 AM');
  });

  it('says the year of a day that could be last winter’s or this one’s, in every form', () => {
    const last = new Date(2026, 0, 15, 11, 40).getTime();
    expect(dayLabel(last, now)).toBe('Jan 15, 2026');
    expect(ageLabel(last, now)).toBe('Jan 15, 2026');
    expect(whenLabel(last, now)).toBe('Jan 15, 2026 · 11:40 AM');
    expect(sinceLabel(last, now)).toBe('Jan 15, 2026, 11:40 AM');
    expect(skateWhen({ end: last }, now).day).toBe('Jan 15, 2026');
    // This season's stay as they are, the other side of New Year too.
    expect(dayLabel(new Date(2026, 10, 28, 9).getTime(), now)).toBe('Nov 28');
  });

  it('gives a skate its day and hours, AM or PM always said', () => {
    const skate = (start: number | undefined, end: number) => skateWhen({ start, end }, now);
    expect(skate(at(16, 9, 40), at(16, 11, 40))).toEqual({ day: 'Today', hours: '9:40–11:40 AM' });
    expect(skate(at(14, 11), at(14, 13, 15))).toEqual({ day: 'Thu', hours: '11:00 AM–1:15 PM' });
    // No start, or one that isn't before the end: when it ended.
    expect(skate(undefined, at(4, 8, 5))).toEqual({ day: 'Jan 4', hours: '8:05 AM' });
    expect(skate(at(4, 9), at(4, 8, 5))).toEqual({ day: 'Jan 4', hours: '8:05 AM' });
    // Past midnight: both its days, or 11 PM would read as the second one's.
    expect(skate(at(14, 23), at(15, 1, 15))).toEqual({
      day: 'Thu–Fri',
      hours: '11:00 PM–1:15 AM',
    });
  });
});
