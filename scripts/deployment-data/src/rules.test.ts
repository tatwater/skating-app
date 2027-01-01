import { TABLE_RULINGS } from '@skating/convex/tableRulings';
import { describe, expect, test } from 'vitest';
import {
  auditRowCarries,
  FOUNDER_CLEARED,
  isPersonsDrawing,
  ROW_RULES,
  refreshContext,
  shortenHome,
  TRANSFORMS,
} from './rules';

describe('rules at their edges', () => {
  test('a home directory is shortened wherever it starts a path, and nowhere else', () => {
    expect(shortenHome('/Users/ann/x')).toBe('~/x');
    expect(shortenHome('cmd --in=/home/bob/y "/Users/c d"')).toBe('cmd --in=~/y "~ d"');
    expect(shortenHome('a/Users/ann/x')).toBe('a/Users/ann/x');
  });

  test('transforms leave a row alone when nothing applies', () => {
    expect(TRANSFORMS.scrubFounderProfile({ clerkUserId: 'u' }, null)).toBe('same');
    expect(TRANSFORMS.scrubFounderProfile({ travelBase: { until: 1 } }, null)).toBe('same');
    expect(TRANSFORMS.dropSummaryBackfillRun({ stages: 'not a list' })).toBe('same');
    expect(TRANSFORMS.dropSummaryBackfillRun({ stages: [null, { command: 'x' }] })).toBe('same');
    expect(TRANSFORMS.resetOpenJobCursor({ done: false, cursor: null })).toBe('same');
    expect(TRANSFORMS.clearUncarriedRefs({ subAreaId: 'b' }, null)).toBe('same');
  });

  test('audit rows and drawn bodies', () => {
    const ctx = { seedProfiles: new Set(['z']), carriedGroups: new Set(['g']) };
    expect(auditRowCarries({ targetType: 'putIn', actorId: 'a' }, ctx)).toBe(true);
    expect(auditRowCarries({ targetType: 'skatingGroup', targetId: 'g' }, ctx)).toBe(true);
    expect(auditRowCarries({ targetType: 'skatingGroup', targetId: 'h' }, ctx)).toBe(false);
    expect(auditRowCarries({ targetType: 'user' }, ctx)).toBe(false);
    expect(isPersonsDrawing({ source: 'osm' }, new Set())).toBe(false);
    expect(isPersonsDrawing({ source: 'user', createdByUserId: 'a' }, new Set())).toBe(true);
    expect(isPersonsDrawing({ source: 'user', createdByUserId: 'a' }, new Set(['a']))).toBe(false);
    expect(
      ROW_RULES.carriedGroupDays({ groupId: 'g' }, { carriedGroups: new Set(['g']) } as never),
    ).toBe(true);
  });

  test('a camera doesn’t cross as on: what it shows stays behind', () => {
    const camera = { name: 'The resort', onSince: 5 };
    expect(TRANSFORMS.clearCameraOn(camera)).toBe('changed');
    expect(camera).toEqual({ name: 'The resort' });
    expect(TRANSFORMS.clearCameraOn(camera)).toBe('same');
  });

  test('a put-in never carries the report it came from, and loses only a dropped bay', () => {
    const ctx = { droppedBays: new Set(['bay']) } as never;
    const hidden = { source: 'derived', status: 'hidden', originReportId: 'r', subAreaId: 'keep' };
    expect(TRANSFORMS.clearUncarriedRefs(hidden, ctx)).toBe('changed');
    expect(hidden).toEqual({ source: 'derived', status: 'hidden', subAreaId: 'keep' });
    const inBay = { subAreaId: 'bay' };
    expect(TRANSFORMS.clearUncarriedRefs(inBay, null)).toBe('same');
    expect(TRANSFORMS.clearUncarriedRefs(inBay, ctx)).toBe('changed');
    expect(inBay).toEqual({});
  });

  test("an import run's home paths are shortened in every text it kept", () => {
    const run = {
      stages: [{ command: 'etl /Users/ann/a', input: '/Users/ann/in', output: '/home/ann/out' }],
      notes: 'wrote /Users/ann/x',
      failures: ['/Users/ann/f'],
      error: 'at /home/ann/e',
      count: 3,
    };
    expect(TRANSFORMS.dropSummaryBackfillRun(run)).toBe('changed');
    expect(JSON.stringify(run)).not.toMatch(/\/(Users|home)\//);
    expect(run.count).toBe(3);
  });

  test("the founder's row loses the group reply, lapse and reconcile state, and his analytics answer", () => {
    const row: Record<string, unknown> = { _id: 'f' };
    for (const field of FOUNDER_CLEARED) row[field] = 1;
    expect(TRANSFORMS.scrubFounderProfile(row, null)).toBe('changed');
    expect(row).toEqual({ _id: 'f' });
    for (const field of [
      'groupReplyPendingEmail',
      'groupReplyPendingAt',
      'lapseAttempts',
      'lapseErrorClass',
      'lapseParkedAt',
      'lapseRetriedAt',
      'photoReconcileStartedAt',
      'analyticsConsent',
    ])
      expect(FOUNDER_CLEARED).toContain(field);
  });

  test('a refresh rule may read only what a refresh knows', () => {
    const ctx = refreshContext(['s']);
    expect(() => ctx.founder).toThrow('a refresh rule read founder, which only the seed knows');
    expect(() => ctx.keptActions).toThrow('keptActions');
    // Every rule and transform ruled `both` runs against it.
    const sample = { source: 'user', createdByUserId: 's', kind: 'reason', subAreaId: 'b' };
    for (const ruling of Object.values(TABLE_RULINGS)) {
      const { rows, transform } = ruling as {
        rows?: { name: keyof typeof ROW_RULES; on: string };
        transform?: { name: keyof typeof TRANSFORMS; on: string };
      };
      if (rows?.on === 'both') {
        const rule = ROW_RULES[rows.name];
        expect(() => rule({ ...sample }, ctx)).not.toThrow();
      }
      if (transform?.on === 'both') {
        const change = TRANSFORMS[transform.name];
        expect(() => change({ ...sample }, ctx)).not.toThrow();
      }
    }
  });
});
