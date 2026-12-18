/**
 * **The feature flags, read and set** (D240; moved off PostHog in B07-4). Core's `FEATURE_FLAGS`
 * are the keys; a row in `featureFlags` is a value staff set; **no row is off**, which is what every
 * flag evaluated to before the move.
 *
 * Why they left PostHog: once PostHog waits on a person's yes (D468), a flag read there would read
 * `false` for everyone who said no — a refusal would quietly cost them a feature.
 *
 * **Turning one on, without a deploy:** in the Convex dashboard, run `featureFlags:set` with
 * `{ "key": "gpx-import", "enabled": true }`. Every open page follows within a moment (the read is a
 * reactive query). Each deployment keeps its own rows, so dev can try a flag production doesn't have.
 */

import { FEATURE_FLAGS, type FeatureFlagValues, featureFlagsOff } from '@skating/core';
import { v } from 'convex/values';
import { internalMutation, query } from './_generated/server';
import { literals } from './lib/validators';

/**
 * Every flag's value, a missing row read as off. **Signed out reads all off**: the flags guard
 * signed-in surfaces only, and an anonymous caller is told nothing about what staff are trying.
 */
export const current = query({
  args: {},
  handler: async (ctx): Promise<FeatureFlagValues> => {
    const values = featureFlagsOff();
    if ((await ctx.auth.getUserIdentity()) === null) return values;
    // At most one row a key: three point reads, never a scan.
    for (const key of FEATURE_FLAGS) {
      const row = await ctx.db
        .query('featureFlags')
        .withIndex('by_key', (q) => q.eq('key', key))
        .first();
      values[key] = row?.enabled ?? false;
    }
    return values;
  },
});

/** Set one flag (staff, from the Convex dashboard). Idempotent: setting a value it holds writes nothing. */
export const set = internalMutation({
  args: { key: literals(FEATURE_FLAGS), enabled: v.boolean() },
  handler: async (ctx, { key, enabled }) => {
    const row = await ctx.db
      .query('featureFlags')
      .withIndex('by_key', (q) => q.eq('key', key))
      .first();
    // No row reads as off, so turning off a flag that never had one writes nothing either.
    if ((row?.enabled ?? false) === enabled) return { key, enabled, changed: false };
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { enabled, updatedAt: now });
    else await ctx.db.insert('featureFlags', { key, enabled, updatedAt: now });
    console.log(`featureFlags: ${key} turned ${enabled ? 'on' : 'off'}`);
    return { key, enabled, changed: true };
  },
});
