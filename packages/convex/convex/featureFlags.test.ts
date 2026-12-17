/**
 * The three skater-app flags, moved from PostHog to Convex (B07-4): off by default, as the code
 * read them before, turned on by staff without a deploy, and nothing told to a signed-out caller.
 */
import { featureFlagsOff } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

describe('featureFlags', () => {
  test('with no rows, every flag reads off — the value each had in code before the move', async () => {
    const t = convexTest(schema, modules);
    const as = t.withIdentity({ subject: 'u_1' });
    expect(await as.query(api.featureFlags.current, {})).toEqual(featureFlagsOff());
  });

  test('staff turn one on, and only that one reads on', async () => {
    const t = convexTest(schema, modules);
    const as = t.withIdentity({ subject: 'u_1' });
    const res = await t.mutation(internal.featureFlags.set, { key: 'gpx-import', enabled: true });
    expect(res).toEqual({ key: 'gpx-import', enabled: true, changed: true });
    expect(await as.query(api.featureFlags.current, {})).toEqual({
      ...featureFlagsOff(),
      'gpx-import': true,
    });

    // And back off, on the same row.
    await t.mutation(internal.featureFlags.set, { key: 'gpx-import', enabled: false });
    expect(await as.query(api.featureFlags.current, {})).toEqual(featureFlagsOff());
    expect(await t.run((ctx) => ctx.db.query('featureFlags').collect())).toHaveLength(1);
  });

  test('setting a value a flag already holds writes nothing', async () => {
    const t = convexTest(schema, modules);
    // Off with no row is already off.
    expect(
      await t.mutation(internal.featureFlags.set, { key: 'latest-text-search', enabled: false }),
    ).toMatchObject({ changed: false });
    expect(await t.run((ctx) => ctx.db.query('featureFlags').collect())).toHaveLength(0);

    await t.mutation(internal.featureFlags.set, { key: 'latest-text-search', enabled: true });
    const before = await t.run((ctx) => ctx.db.query('featureFlags').first());
    expect(
      await t.mutation(internal.featureFlags.set, { key: 'latest-text-search', enabled: true }),
    ).toMatchObject({ changed: false });
    const after = await t.run((ctx) => ctx.db.query('featureFlags').first());
    expect(after?.updatedAt).toBe(before?.updatedAt);
  });

  test('signed out reads every flag off, even one staff turned on', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.featureFlags.set, { key: 'latest-skater-filter', enabled: true });
    expect(await t.query(api.featureFlags.current, {})).toEqual(featureFlagsOff());
  });

  test('a key that is not a registered flag is refused', async () => {
    const t = convexTest(schema, modules);
    await expect(
      // @ts-expect-error — the validator is the point.
      t.mutation(internal.featureFlags.set, { key: 'not-a-flag', enabled: true }),
    ).rejects.toThrow();
  });
});
