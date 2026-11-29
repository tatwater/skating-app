/**
 * **The Pre-Season Pass's reads at their caps, under the harness's byte accounting** (B01-7d, the
 * independent pre-PR review): the sidebar's `lanes` read counts Known features to 1,001 active rows
 * (GR44), and every lane's count rides on that one query — so 1,001 features at the vertex cap must
 * stay under a query's 16 MiB with the rest of `lanes` beside them.
 */

import { HAZARD_MAX_VERTICES, NOTIFICATION_PREF_DEFAULTS, zonedInstant } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import { KNOWN_FEATURES_COUNT_CAP } from './lib/corpusViews/knownFeatures';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = zonedInstant(2026, 11, 28, 12 * 60, 'America/New_York');

/** A closed ring of `n` positions (the last the first) round `[0.5, 0.5]`. */
function ring(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = (2 * Math.PI * i) / (n - 1);
    out.push([0.5 + 0.01 * Math.cos(a) + i * 1e-9, 0.5 + 0.01 * Math.sin(a)]);
  }
  out.push(out[0] as [number, number]);
  return out;
}

describe('Known features’ count at its cap (GR44)', () => {
  test('1,001 features of the vertex cap: `lanes` still reads, the count a floor', async () => {
    const t = convexTest(schema, modules);
    const subject = 'clerk_limits_mod';
    const mod = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: 'Avery Lindqvist',
        username: 'averylimits',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'moderator',
        status: 'active',
        createdAt: NOW,
      }),
    );
    const lakes = await t.run(async (ctx) => {
      const ids = [];
      for (let i = 0; i < 10; i++) {
        ids.push(
          await ctx.db.insert('waterBodies', {
            name: `Lake ${i}`,
            searchText: `Lake ${i}`,
            type: 'lakePond',
            source: 'osm',
            polygon: {
              type: 'Polygon',
              coordinates: [
                [
                  [0, 0],
                  [0, 1],
                  [1, 1],
                  [1, 0],
                  [0, 0],
                ],
              ],
            },
            bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
            centroid: { lat: 0.5, lng: 0.5 },
            dedupStatus: 'clean',
            createdAt: NOW,
          }),
        );
      }
      return ids;
    });
    const shape = ring(HAZARD_MAX_VERTICES);
    for (let batch = 0; batch < 11; batch++) {
      await t.run(async (ctx) => {
        for (let i = 0; i < 91; i++) {
          const n = batch * 91 + i;
          await ctx.db.insert('bodyFeatures', {
            waterBodyId: lakes[n % lakes.length] as (typeof lakes)[number],
            type: 'delta',
            geometryKind: 'polygon',
            geometry: { type: 'Polygon', coordinates: [shape] },
            bbox: { minLat: 0.49, minLng: 0.49, maxLat: 0.51, maxLng: 0.51 },
            note: 'Reported here in most winters',
            addedByUserId: mod,
            active: true,
            createdAt: NOW - n,
          });
        }
      });
    }
    const got = await t.withIdentity({ subject }).query(api.corpusTasks.lanes, { now: NOW });
    expect(got.lanes.knownFeatures).toEqual({
      open: KNOWN_FEATURES_COUNT_CAP,
      facets: {},
      bodies: 10,
      capped: true,
    });
  }, 120_000);
});
