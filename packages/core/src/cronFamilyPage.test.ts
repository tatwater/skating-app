import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  changedSomething,
  cronReportOf,
  FAMILY_TOTAL_DAYS,
  type FamilyDay,
  familyTotalsOf,
  HEALTH_FAMILY_PATH,
  healthFamilyPathOf,
  RECURRING_RETRY_COUNTS,
} from './cronFamilyPage';
import { HEALTH_FAMILIES, HEALTH_FAMILY_PAGE } from './healthFamilies';

const DAY = 86_400_000;
const spec = { keys: ['deleted', 'kept', 'passes'], changed: ['deleted'] } as const;

describe('where a family page is', () => {
  test('every built family has a path (built ⇒ path)', () => {
    for (const family of HEALTH_FAMILIES) {
      if (HEALTH_FAMILY_PAGE[family] === 'built') expect(healthFamilyPathOf(family)).not.toBeNull();
    }
  });
  test('every path is under Machinery and named for its family', () => {
    for (const [family, path] of Object.entries(HEALTH_FAMILY_PATH)) {
      // A family of two words has its path's in lower case, as every path of ours is.
      const name = family.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      expect(path).toBe(`/admin/machinery/${name}`);
    }
  });
});

describe('worked means changed something (D376)', () => {
  test('a tick that only looked is quiet', () => {
    expect(changedSomething(spec, { kept: 4 })).toBe(false);
    expect(cronReportOf(spec, { deleted: 0, kept: 4 }).worked).toBe(false);
  });
  test('a tick that deleted one row is a run', () => {
    expect(cronReportOf(spec, { deleted: 1 })).toEqual({ worked: true, counts: { deleted: 1 } });
  });
  test('counts outside the spec, and non-finite ones, are dropped', () => {
    const r = cronReportOf(spec, { deleted: 2, other: 9, kept: Number.NaN });
    expect(r.counts).toEqual({ deleted: 2 });
  });
  test('extra fields ride along; worked and counts are the rule’s own', () => {
    const r = cronReportOf(spec, { deleted: 0 }, { detail: 'nothing due', outcome: 'failed' });
    expect(r).toEqual({
      detail: 'nothing due',
      outcome: 'failed',
      worked: false,
      counts: { deleted: 0 },
    });
  });
  test('property: worked iff some changed count is positive', () => {
    fc.assert(
      fc.property(fc.nat(), fc.nat(), (deleted, kept) => {
        expect(cronReportOf(spec, { deleted, kept }).worked).toBe(deleted > 0);
      }),
    );
  });
});

describe('the last 30 days', () => {
  const today = 100 * DAY;
  const day = (n: number, deleted: number, capped = false): FamilyDay => ({
    day: today - n * DAY,
    work: [{ job: 'j', worked: 1, runs: 1, counts: { deleted }, capped }],
  });
  const full = Array.from({ length: FAMILY_TOTAL_DAYS - 1 }, (_, i) => day(i + 1, 1));

  test('sums the rolled days and today', () => {
    const t = familyTotalsOf('j', full, day(0, 5), today);
    expect(t).toEqual({ worked: 30, runs: 30, counts: { deleted: 34 }, floor: false });
  });
  test('a day older than the window is not counted', () => {
    const t = familyTotalsOf('j', [...full, day(30, 1000)], day(0, 0), today);
    expect(t.counts.deleted).toBe(29);
  });
  test('a missing day makes the totals a floor, never a silent zero', () => {
    expect(familyTotalsOf('j', full.slice(1), day(0, 0), today).floor).toBe(true);
  });
  test('a capped day makes the totals a floor', () => {
    expect(familyTotalsOf('j', [day(1, 1, true), ...full.slice(1)], day(0, 0), today).floor).toBe(
      true,
    );
  });
  test('a day given twice counts once (today live, then rolled up)', () => {
    const t = familyTotalsOf('j', [day(0, 5), ...full], day(0, 5), today);
    expect(t.counts.deleted).toBe(34);
  });
  test('another job’s work is not this job’s', () => {
    expect(familyTotalsOf('other', full, day(0, 5), today).counts).toEqual({});
  });
  test('a day rolled up before work was kept is missing history: a floor, never a zero', () => {
    // Across the deploy: the oldest days' rows carry no work (`recorded: false`).
    const before: FamilyDay = { day: today - 29 * DAY, work: [], recorded: false };
    const t = familyTotalsOf('j', [...full.slice(0, -1), before], day(0, 5), today);
    expect(t).toEqual({ worked: 29, runs: 29, counts: { deleted: 33 }, floor: true });
    // A recorded day with no work for this cron is a real zero.
    const quiet: FamilyDay = { day: today - 29 * DAY, work: [], recorded: true };
    expect(familyTotalsOf('j', [...full.slice(0, -1), quiet], day(0, 5), today).floor).toBe(false);
  });
});

describe('what the daily retry of recurring work reports', () => {
  test('is a run when it tried or asked for anything, even if nothing went through', () => {
    const worked = (counts: Record<string, number>) =>
      cronReportOf(RECURRING_RETRY_COUNTS, counts).worked;
    expect(worked({ tried: 1, freed: 0, failed: 1 })).toBe(true);
    expect(worked({ tried: 0, askedAgain: 1 })).toBe(true);
    expect(worked({ tried: 0, freed: 0, failed: 0, askedAgain: 0 })).toBe(false);
  });
});
