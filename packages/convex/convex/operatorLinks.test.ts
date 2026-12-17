/**
 * **The operator mail opens the flag's own Inbox item** (B01-5e: `/admin/flags` retired). A safety
 * flag filed by a person, and the contradiction pattern's automatic flag, each mail a link to
 * `/admin/inbox?item=flag:<its id>`.
 */
import { hudClock, hudWhen, STAFF_TIME_ZONE } from '@skating/email';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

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
  supportEmailReceived: false,
};

describe('the operator mail’s link', () => {
  test('a safety flag mails its own Inbox item', async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const { author, reportId } = await t.run(async (ctx) => {
      const author = await ctx.db.insert('profiles', {
        clerkUserId: 'author',
        displayName: 'author Test-Person',
        username: 'author',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: NOTIF_PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: now,
      });
      await ctx.db.insert('profiles', {
        clerkUserId: 'flagger',
        displayName: 'flagger Real',
        username: 'flagger',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: NOTIF_PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: now,
      });
      const waterBodyId = await ctx.db.insert('waterBodies', {
        name: 'Lake Morey',
        searchText: 'Lake Morey',
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [0, 0],
            ],
          ],
        },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        dedupStatus: 'clean' as const,
        createdAt: now,
      });
      const reportId = await ctx.db.insert('reports', {
        authorId: author,
        waterBodyId,
        point: { lat: 0.5, lng: 0.5 },
        skateStartTime: now - 3_600_000,
        skateEndTime: now,
        subAreaName: 'South bay',
        skateQuality: 'good' as const,
        suitability: 'not_for_beginners' as const,
        reportTime: now,
        source: 'native' as const,
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        createdAt: now,
        updatedAt: now,
      });
      return { author, reportId };
    });
    void author;
    const flagId = await t.withIdentity({ subject: 'flagger' }).mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: reportId,
      reason: 'unsafe_false_report',
      note: '  The bay was open water.  ',
    });
    const mails = await t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter((f) =>
        f.name.includes('operatorAlerts'),
      ),
    );
    type Alert = {
      hud: {
        title: string;
        button: { path: string };
        blocks: Array<{ kind: string; rows?: Array<{ label: string; value: string }> }>;
      };
      kind: string;
      ref: string;
    };
    const alerts = mails.map((m) => m.args[0] as Alert);
    expect(alerts.map((a) => a.hud.button.path)).toEqual([`/admin/inbox?item=flag:${flagId}`]);
    expect(alerts[0]).toMatchObject({ kind: 'safetyFlag', ref: `flag:${flagId}` });
    // What was flagged, by whom, and their note — read off the report, its lake and the two people.
    const flaggedAt = (await t.run((ctx) => ctx.db.get(flagId)))?.createdAt ?? now;
    const rows = alerts[0]?.hud.blocks.find((b) => b.kind === 'facts')?.rows;
    expect(rows?.map((r) => [r.label, r.value])).toEqual([
      ['Report', `Lake Morey · South bay · ${hudWhen(now - 3_600_000, STAFF_TIME_ZONE)}`],
      ['It says', 'Good · Not for beginners'],
      ['Flagged as', 'Dangerously false'],
      ['Posted by', 'author Test-Person'],
      ['Flagged by', `flagger Real · ${hudClock(flaggedAt, STAFF_TIME_ZONE)}`],
      ['Their note', '“The bay was open water.”'],
    ]);
    expect(alerts[0]?.hud.title).toBe('Someone flagged a report as dangerously false');
  });
});
