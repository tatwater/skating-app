import { describe, expect, test } from 'vitest';
import { auditRowCarries, bodyStaysOnDev, ROW_RULES, shortenHome, TRANSFORMS } from './rules';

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
    expect(TRANSFORMS.clearUncarriedBay({ subAreaId: 'b' }, null)).toBe('same');
  });

  test('audit rows and drawn bodies', () => {
    const ctx = { seedProfiles: new Set(['z']), carriedGroups: new Set(['g']) };
    expect(auditRowCarries({ targetType: 'putIn', actorId: 'a' }, ctx)).toBe(true);
    expect(auditRowCarries({ targetType: 'skatingGroup', targetId: 'g' }, ctx)).toBe(true);
    expect(auditRowCarries({ targetType: 'skatingGroup', targetId: 'h' }, ctx)).toBe(false);
    expect(auditRowCarries({ targetType: 'user' }, ctx)).toBe(false);
    expect(bodyStaysOnDev({ source: 'osm' }, new Set())).toBe(false);
    expect(bodyStaysOnDev({ source: 'user' }, new Set())).toBe(true);
    expect(
      ROW_RULES.carriedGroupDays({ groupId: 'g' }, { carriedGroups: new Set(['g']) } as never),
    ).toBe(true);
  });
});
