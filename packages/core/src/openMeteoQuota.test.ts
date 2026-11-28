import { describe, expect, test } from 'vitest';
import {
  OPEN_METEO_FREE_PER_DAY,
  OPEN_METEO_FREE_PER_HOUR,
  OPEN_METEO_FREE_PER_MINUTE,
  OPEN_METEO_FREE_PER_MONTH,
  OPEN_METEO_PAID_TRIGGER_PER_DAY,
} from './openMeteoQuota';

describe("Open-Meteo's free-plan limits", () => {
  test('are the published figures (open-meteo.com/en/pricing, 2026-11-28)', () => {
    expect(OPEN_METEO_FREE_PER_MINUTE).toBe(600);
    expect(OPEN_METEO_FREE_PER_HOUR).toBe(5_000);
    expect(OPEN_METEO_FREE_PER_DAY).toBe(10_000);
    expect(OPEN_METEO_FREE_PER_MONTH).toBe(300_000);
  });

  test('the plan trigger sits under the daily limit, so the meter marks it before the limit', () => {
    expect(OPEN_METEO_PAID_TRIGGER_PER_DAY).toBe(7_000);
    expect(OPEN_METEO_PAID_TRIGGER_PER_DAY).toBeLessThan(OPEN_METEO_FREE_PER_DAY);
  });
});
