import { describe, expect, test } from 'vitest';
import { REFRESH_TABLES } from '../../rulings/tableRulings';
import { CRON_JOBS } from '../cronJobs';
import { DEV_JOB_TABLES, devJobsWrite } from './devJobTables';

/**
 * **The refreshed tables dev's own jobs write** (B07 §5): every table is one a refresh counts, every
 * cron one the registry holds, and a table is dev's jobs' only while one of its crons runs here.
 */

const DEV = { DEPLOYMENT_TIER: 'dev', CONVEX_CLOUD_URL: 'https://agile-bee-397.convex.cloud' };

describe('the list', () => {
  test('names only refreshed tables, and only crons the registry holds', () => {
    const names = new Set(CRON_JOBS.map((j) => j.name));
    for (const [table, crons] of Object.entries(DEV_JOB_TABLES)) {
      expect(REFRESH_TABLES.has(table), table).toBe(true);
      expect(crons.length, table).toBeGreaterThan(0);
      for (const name of crons) expect(names.has(name), `${table}: ${name}`).toBe(true);
    }
  });

  test('a table is dev’s jobs’ only while one of its crons runs here', () => {
    // Where the `production` crons run (production alone), to show the rule's other half.
    const writer = {
      DEPLOYMENT_TIER: 'production',
      CONVEX_CLOUD_URL: 'https://diligent-guanaco-965.convex.cloud',
    };
    // `both`: everywhere.
    expect(devJobsWrite('weatherCache', DEV)).toBe(true);
    expect(devJobsWrite('bodyLibraryQueue', DEV)).toBe(true);
    // Only `production` crons: never on dev, the old switch left set or not.
    expect(devJobsWrite('weatherDays', writer)).toBe(true);
    expect(devJobsWrite('weatherDays', DEV)).toBe(false);
    expect(devJobsWrite('weatherDays', { ...DEV, DEV_WRITES_SHARED_DATA: 'until-cutover' })).toBe(
      false,
    );
    expect(devJobsWrite('imageryGranules', DEV)).toBe(false);
    // Not listed: never, whatever runs.
    for (const table of ['putIns', 'waterBodies', 'constructor', 'toString']) {
      expect(devJobsWrite(table, writer), table).toBe(false);
    }
  });
});
