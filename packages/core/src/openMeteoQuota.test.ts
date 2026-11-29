import { describe, expect, test } from 'vitest';

import * as core from './index';
import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';

describe("Open-Meteo's spending guard", () => {
  test('D158’s 7,000 a day stays the server’s guard (fork 12)', () => {
    expect(OPEN_METEO_PAID_TRIGGER_PER_DAY).toBe(7_000);
  });

  test('no free-plan limit is a constant any more: every drawn limit is typed (D362)', () => {
    // The four retired names: a reader of any of them would have to bring one back.
    const exported = Object.keys(core);
    for (const name of [
      'OPEN_METEO_FREE_PER_DAY',
      'OPEN_METEO_FREE_PER_HOUR',
      'OPEN_METEO_FREE_PER_MINUTE',
      'OPEN_METEO_FREE_PER_MONTH',
    ]) {
      expect(exported).not.toContain(name);
    }
    expect(exported.filter((k) => /^OPEN_METEO_FREE/.test(k))).toEqual([]);
  });
});
