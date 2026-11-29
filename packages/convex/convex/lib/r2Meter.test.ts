import { describe, expect, test } from 'vitest';
import { R2_METER_ENV, r2MeterConfig, r2StoredBytesOf } from './r2Meter';

describe('the R2 meter is inert without its token', () => {
  test('both set', () => {
    expect(
      r2MeterConfig({ [R2_METER_ENV.accountId]: ' acct ', [R2_METER_ENV.token]: 'tok' }),
    ).toEqual({ accountId: 'acct', token: 'tok' });
  });

  test.each([
    {},
    { [R2_METER_ENV.accountId]: 'acct' },
    { [R2_METER_ENV.token]: 'tok' },
    { [R2_METER_ENV.accountId]: '  ', [R2_METER_ENV.token]: 'tok' },
  ])('missing or blank reads as off: %o', (env) => {
    expect(r2MeterConfig(env)).toBeNull();
  });

  test('the seam reads nothing yet', () => {
    expect(r2StoredBytesOf({})).toBeNull();
  });
});
