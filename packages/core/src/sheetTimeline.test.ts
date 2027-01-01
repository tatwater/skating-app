import { describe, expect, it } from 'vitest';
import {
  clockLabel,
  floorToLocalHour,
  MIN_SPAN_MS,
  timelineCaretBounds,
  timelineFraction,
  timelineModel,
  timelineMsAt,
} from './sheetTimeline';

const TZ = 'America/New_York';
// 2026-01-10, EST (UTC-5).
const local = (h: number, m = 0) => Date.UTC(2026, 0, 10, h + 5, m);
const HOUR = 3600_000;
const sun = { sunriseMs: local(7, 12), sunsetMs: local(16, 31) };

describe('timelineModel', () => {
  it('spans the daylight plus an hour each side, on whole local hours', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(18),
      endMs: local(16, 12),
      startMs: local(14, 5),
      sun,
    });
    expect(m.fromMs).toBe(local(6));
    // Now at 6 PM + half an hour, floored to the hour and one on: 7 PM.
    expect(m.toMs).toBe(local(19));
    expect(m.ticks[0]?.label).toBe('6 AM');
    expect(m.ticks.map((t) => t.label)).toContain('NOON');
    expect(m.ticks.find((t) => t.ms === local(13))?.label).toBe('1 PM');
    expect(m.ticks.find((t) => t.ms === local(14))?.label).toBe('2');
  });

  it('marks sunrise, sunset, start, end and now with their clock labels', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(18, 40),
      endMs: local(16, 12),
      startMs: local(14, 5),
      sun,
    });
    const kinds = m.marks.map((k) => k.kind);
    expect(kinds).toEqual(['sunrise', 'sunset', 'start', 'end', 'now']);
    expect(m.marks.find((k) => k.kind === 'end')?.label).toBe('END 4:12');
    expect(m.marks.find((k) => k.kind === 'sunset')?.label).toBe('SUNSET 4:31');
    expect(m.marks.find((k) => k.kind === 'now')?.label).toBe('NOW 6:40');
    const end = m.marks.find((k) => k.kind === 'end') as { fraction: number };
    const start = m.marks.find((k) => k.kind === 'start') as { fraction: number };
    expect(end.fraction).toBeGreaterThan(start.fraction);
    expect(m.spans[0]).toMatchObject({ id: 'mine', mine: true });
  });

  it('leaves now off the ruler when the sheet is resumed another day', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(10) + 24 * HOUR,
      endMs: local(16, 12),
      sun,
    });
    expect(m.marks.map((k) => k.kind)).not.toContain('now');
    expect(m.toMs).toBe(local(18));
  });

  it('is the day they picked, with its own times to tap, before they say when', () => {
    const day = 24 * HOUR;
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(10) + 2 * day,
      dayMs: local(12),
      sun: null,
      ladder: [
        { ms: local(20), pinned: false },
        { ms: local(19) + 2 * day, pinned: false },
      ],
    });
    expect(m.marks).toEqual([]);
    expect(m.ladder.map((l) => l.ms)).toEqual([local(20)]);
    expect(m.fromMs).toBeLessThan(local(20));
    expect(m.toMs).toBeGreaterThan(local(20));
  });

  it('is never shorter than the minimum span, even with no sun and no start', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(16, 12),
      endMs: local(16, 12),
      sun: null,
    });
    expect(m.toMs - m.fromMs).toBeGreaterThanOrEqual(MIN_SPAN_MS);
    expect(m.fromMs % HOUR).toBe(0);
  });

  it('draws the other Reports of the day as spans and their photos dim, and drops another day', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(18),
      endMs: local(16, 12),
      startMs: local(14, 5),
      sun,
      others: [
        { id: 'mascoma', label: '1 · Mascoma', startMs: local(12, 40), endMs: local(13, 30) },
        { id: 'yesterday', label: 'x', endMs: local(13) - 24 * HOUR },
      ],
      photos: [
        { id: 'p1', takenAtMs: local(15), mine: true, placed: true },
        { id: 'p2', takenAtMs: local(13), mine: false, placed: false },
        { id: 'p3', takenAtMs: local(13) - 24 * HOUR, mine: false, placed: false },
      ],
    });
    expect(m.spans.map((s) => s.id)).toEqual(['mine', 'mascoma']);
    expect(m.photos.map((p) => p.id)).toEqual(['p1', 'p2']);
    const p1 = m.photos[0] as { fraction: number };
    const p2 = m.photos[1] as { fraction: number };
    expect(p1.fraction).toBeGreaterThan(p2.fraction);
  });

  it('draws another lake looked at from shore as the moment it was, and a skate with no start as half an hour', () => {
    const at = (offIce: boolean, startMs?: number) =>
      timelineModel({
        timeZone: TZ,
        nowMs: local(18),
        endMs: local(16, 12),
        sun,
        others: [
          {
            id: 'mascoma',
            label: '1 · Mascoma',
            endMs: local(10, 30),
            offIce,
            ...(startMs !== undefined ? { startMs } : {}),
          },
        ],
      });
    const from = (m: ReturnType<typeof at>) => m.spans[0]?.from;
    const look = at(true);
    expect(from(look)).toBe(timelineFraction(look, local(10, 30)));
    expect(look.spans[0]?.to).toBe(from(look));
    // A start left from before they said so is nobody's to read.
    expect(at(true, local(7, 5))).toEqual(look);
    expect(from(at(false))).toBe(timelineFraction(look, local(10)));
  });

  it('reaches back to now in the small hours, before there is a time', () => {
    const m = timelineModel({ timeZone: TZ, nowMs: local(0, 5), sun });
    expect(m.fromMs).toBe(local(0));
    expect(m.ticks[0]?.label).toBe('12 AM');
    const now = m.marks.find((k) => k.kind === 'now');
    expect(now?.label).toBe('NOW 12:05');
    expect(now?.fraction).toBeCloseTo(5 / 60 / ((m.toMs - m.fromMs) / HOUR));
    // Later in the day it's where it was: an hour before the sun.
    expect(timelineModel({ timeZone: TZ, nowMs: local(9), sun }).fromMs).toBe(local(6));
    // With nothing else to go by it has the hours behind now, and few of those to come.
    expect(timelineModel({ timeZone: TZ, nowMs: local(15), sun: null }).fromMs).toBeLessThan(
      local(13),
    );
  });

  it('places the ladder ticks, labeled in the zone, and stretches to the earliest of them', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(16, 12),
      sun: null,
      ladder: [
        { ms: local(16, 12), pinned: true },
        { ms: local(13), pinned: false },
      ],
    });
    expect(m.fromMs).toBeLessThanOrEqual(local(12, 30));
    expect(m.ladder).toHaveLength(2);
    expect(m.ladder[0]?.fraction).toBeGreaterThan(m.ladder[1]?.fraction as number);
    expect(m.ladder.map((l) => l.label)).toEqual(['4:12', '1:00']);
  });

  it('drops a ladder from another day — a draft resumed tomorrow keeps yesterday as its ruler', () => {
    const tomorrow = 24 * HOUR;
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(18, 40) + tomorrow,
      endMs: local(14),
      sun,
      ladder: [
        { ms: local(18, 40) + tomorrow, pinned: true },
        { ms: local(18, 30) + tomorrow, pinned: false },
      ],
    });
    expect(m.ladder).toEqual([]);
    expect(m.toMs).toBe(local(18));
  });

  it('caps the ruler at a day', () => {
    const m = timelineModel({
      timeZone: TZ,
      nowMs: local(23),
      endMs: local(22),
      sun,
      photos: [{ id: 'p', takenAtMs: local(-30), mine: true, placed: false }],
    });
    expect(m.toMs - m.fromMs).toBeLessThanOrEqual(24 * HOUR);
  });

  it('is longer than a day where the skate began the day before, and has its start where it was', () => {
    const at = (startMs: number, endMs = local(16)) =>
      timelineModel({ timeZone: TZ, nowMs: local(19, 38), endMs, startMs, sun });
    for (const startMs of [local(-9), local(-7, 30), local(-3)]) {
      const m = at(startMs);
      expect(m.fromMs).toBeLessThan(startMs);
      const start = m.marks.find((k) => k.kind === 'start');
      expect(m.fromMs + (start?.fraction ?? 0) * (m.toMs - m.fromMs)).toBeCloseTo(startMs, -3);
    }
    // Typed as weeks, on the way to something else: the day it ended is still the ruler.
    const m = at(local(16) - 500 * HOUR);
    expect(m.toMs - m.fromMs).toBe(24 * HOUR);
    expect(m.marks.find((k) => k.kind === 'start')?.fraction).toBe(0);
  });
});

describe('timelineCaretBounds', () => {
  it('keeps the carets a minute apart and the end at or before now', () => {
    const model = timelineModel({
      timeZone: TZ,
      nowMs: local(18, 40),
      endMs: local(16, 12),
      startMs: local(14, 5),
      sun,
    });
    expect(timelineCaretBounds(model, 'start')).toEqual({
      min: model.fromMs,
      max: local(16, 11),
    });
    expect(timelineCaretBounds(model, 'end')).toEqual({ min: local(14, 6), max: local(18, 40) });
    // A start that goes along with the end is no bound of it.
    expect(timelineCaretBounds(model, 'end', true)).toEqual({
      min: model.fromMs,
      max: local(18, 40),
    });
  });

  it('falls back to the ruler’s ends where there is no start, and no now on the ruler', () => {
    // A draft resumed two days on: the ruler is the skate's day, so now is not on it.
    const model = timelineModel({
      timeZone: TZ,
      nowMs: local(18) + 48 * HOUR,
      endMs: local(16, 12),
      sun,
    });
    expect(model.marks.some((m) => m.kind === 'now')).toBe(false);
    expect(timelineCaretBounds(model, 'start')).toEqual({
      min: model.fromMs,
      max: local(16, 11),
    });
    expect(timelineCaretBounds(model, 'end')).toEqual({ min: model.fromMs, max: model.toMs });
    // And no end yet: the start may go anywhere on the ruler.
    const open = timelineModel({ timeZone: TZ, nowMs: local(18), sun });
    expect(timelineCaretBounds(open, 'start')).toEqual({ min: open.fromMs, max: open.toMs });
  });
});

describe("the ruler's arithmetic", () => {
  const model = { fromMs: local(6), toMs: local(18) };
  it('maps instants to fractions and back, to the minute, clamped', () => {
    expect(timelineFraction(model, local(12))).toBeCloseTo(0.5);
    expect(timelineFraction(model, local(3))).toBe(0);
    expect(timelineFraction(model, local(22))).toBe(1);
    expect(timelineMsAt(model, 0.5)).toBe(local(12));
    expect(timelineMsAt(model, -1)).toBe(local(6));
    expect(timelineMsAt(model, 2)).toBe(local(18));
    // A fraction between minutes rounds to one.
    expect(timelineMsAt(model, 0.5 + 0.4 / (12 * 60)) % 60_000).toBe(0);
  });
  it('floors to the local hour and labels the clock without the period', () => {
    expect(floorToLocalHour(local(14, 37), TZ)).toBe(local(14));
    expect(clockLabel(local(16, 12), TZ)).toBe('4:12');
    expect(clockLabel(local(0, 5), TZ)).toBe('12:05');
  });
});
