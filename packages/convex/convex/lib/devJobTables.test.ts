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
    const shared = { ...DEV, DEV_WRITES_SHARED_DATA: 'until-cutover' };
    // `both`: everywhere.
    expect(devJobsWrite('weatherCache', DEV)).toBe(true);
    expect(devJobsWrite('bodyLibraryQueue', DEV)).toBe(true);
    // Only `production` crons: on dev only while it writes the shared data.
    expect(devJobsWrite('weatherDays', shared)).toBe(true);
    expect(devJobsWrite('weatherDays', DEV)).toBe(false);
    expect(devJobsWrite('imageryGranules', DEV)).toBe(false);
    // Not listed: never, whatever runs.
    for (const table of ['putIns', 'waterBodies', 'constructor', 'toString']) {
      expect(devJobsWrite(table, shared), table).toBe(false);
    }
  });
});
