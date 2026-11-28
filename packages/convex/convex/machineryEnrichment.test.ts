/**
 * Machinery's *Afterwards on Convex* (B01-8d-1). The seams: the gate and the contract's shape on the
 * stub; S7 replaces the shape test with one per state.
 */

import {
  CATALOG_COVERAGE_COMMAND,
  type CorpusPassState,
  type CorpusResumePass,
  REGION_STATS_COMMAND,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, expectTypeOf, test } from 'vitest';
import { api } from './_generated/api';
import type { PassRowView } from './machineryRuns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
};

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

describe('afterwards', () => {
  test('is an admin read', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    await expect(mod.query(api.machineryEnrichment.afterwards, {})).rejects.toThrow(
      'Requires admin role',
    );
    await expect(t.query(api.machineryEnrichment.afterwards, {})).rejects.toThrow(
      'Not authenticated',
    );
  });

  test('answers the contract, with the two commands to copy', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const view = await admin.query(api.machineryEnrichment.afterwards, { now: Date.now() });
    expect(view.regionStats.command).toBe(REGION_STATS_COMMAND);
    expect(view.catalog.command).toBe(CATALOG_COVERAGE_COMMAND);
    expect(Object.keys(view).sort()).toEqual(['catalog', 'cells', 'regionStats']);
  });

  test('neither command reaches prod', () => {
    expect(REGION_STATS_COMMAND).not.toContain('--prod');
    expect(CATALOG_COVERAGE_COMMAND).not.toContain('--prod');
  });
});

describe('the seams', () => {
  test("the campaign page's pass states are core's, so its passes feed the resume commands", () => {
    expectTypeOf<PassRowView['state']>().toEqualTypeOf<CorpusPassState>();
    expectTypeOf<PassRowView>().toMatchTypeOf<CorpusResumePass>();
  });
});
