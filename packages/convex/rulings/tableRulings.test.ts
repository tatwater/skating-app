import { describe, expect, test } from 'vitest';
import { SEED_CLERK_PREFIX, SEED_VIA } from '../convex/lib/seedPeople';
import schema from '../convex/schema';
import { SUMMARY_BACKFILL_CAMPAIGN } from '../convex/waterBodies';
import {
  AUDIT_CARRY_TARGETS,
  AUDIT_TARGET_TABLES,
  MAY_DANGLE,
  REFRESH_TABLES,
  RULE_CONSTANTS,
  rulingOf,
  SEED_TABLES,
  TABLE_RULINGS,
  type TableRuling,
} from './tableRulings';
import { fieldPaths, type ValidatorJson } from './validatorPaths';

const tables = schema.tables as unknown as Record<string, { validator: { json: ValidatorJson } }>;
const rulings = TABLE_RULINGS as Record<string, TableRuling>;
const names = Object.keys(tables).sort();
const crosses = (t: string) => SEED_TABLES.has(t);
/** A schema table's leaves; every name passed is one of `names`. */
const pathsOf = (t: string) => fieldPaths(tables[t]?.validator.json ?? { type: 'missing' });
/** A schema table's ruling, which the first test proves exists. */
const ruled = (t: string): TableRuling =>
  rulingOf(t) ?? { ruling: 'leave', refresh: false, why: '' };

describe('the table ruling', () => {
  test('rules every table in the schema and nothing else', () => {
    expect(Object.keys(rulings).sort()).toEqual(names);
    expect(rulingOf('waterBodies')?.ruling).toBe('carry');
    expect(rulingOf('noSuchTable')).toBeUndefined();
    expect(rulingOf('toString')).toBeUndefined();
  });

  test('a ruling’s parts agree with it', () => {
    for (const [table, r] of Object.entries(rulings)) {
      if (r.refresh) expect(['carry', 'rebuild'], table).toContain(r.ruling);
      if (r.ruling === 'carry') expect(r.refresh, table).toBe(true);
      if (r.ruling === 'leave' || r.ruling === 'rebuild') {
        expect([r.rows, r.transform, r.profileFields, r.anyFields], table).toEqual([
          undefined,
          undefined,
          undefined,
          undefined,
        ]);
      }
      expect(r.why.length, table).toBeGreaterThan(8);
      expect(r.why.length, `${table}: one line`).toBeLessThanOrEqual(100);
    }
    expect([...REFRESH_TABLES].every((t) => rulings[t]?.refresh)).toBe(true);
    expect(
      [...SEED_TABLES].every((t) => ['carry', 'seedOnly'].includes(rulings[t]?.ruling ?? '')),
    ).toBe(true);
  });

  test('declares every profile-id field of a table that crosses, nested ones included', () => {
    for (const table of names) {
      const paths = pathsOf(table);
      const profile = paths
        .filter((p) => p.kind === 'id' && p.table === 'profiles')
        .map((p) => p.path);
      const any = paths.filter((p) => p.kind === 'any').map((p) => p.path);
      const r = ruled(table);
      if (!crosses(table)) continue;
      expect([...(r.profileFields ?? [])].sort(), `${table}.profileFields`).toEqual(
        [...new Set(profile)].sort(),
      );
      expect([...(r.anyFields ?? [])].sort(), `${table}.anyFields`).toEqual(
        [...new Set(any)].sort(),
      );
    }
  });

  test('no table that crosses names a row that won’t be there, unless it may dangle', () => {
    const edges = new Set<string>();
    const unexplained: string[] = [];
    for (const table of names) {
      if (!crosses(table)) continue;
      const source = ruled(table);
      for (const p of pathsOf(table)) {
        if (p.kind !== 'id' || p.table === 'profiles') continue;
        const key = `${table}.${p.path}`;
        edges.add(key);
        const target = rulingOf(p.table);
        // A refreshed row's target must be refreshed too; a seed-only row's must at least be seeded.
        const holds = source.refresh ? target?.refresh === true : crosses(p.table);
        if (!holds && MAY_DANGLE[key] === undefined) unexplained.push(`${key} → ${p.table}`);
      }
    }
    expect(unexplained).toEqual([]);
    // Every listed edge exists, and is one that needs the list.
    expect(Object.keys(MAY_DANGLE).filter((k) => !edges.has(k))).toEqual([]);
  });

  test('an edge excused on dev alone is one the seed can check: its target crosses at the seed', () => {
    for (const [key, { at }] of Object.entries(MAY_DANGLE)) {
      const [table = '', ...rest] = key.split('.');
      const target = pathsOf(table).find((p) => p.kind === 'id' && p.path === rest.join('.'));
      const crossesAtSeed = target?.kind === 'id' && crosses(target.table);
      expect(at === 'refresh', key).toBe(crossesAtSeed);
    }
  });

  test('a rule or transform applied on every refresh sits on a refreshed table', () => {
    for (const [table, r] of Object.entries(rulings)) {
      if (r.rows?.on === 'both' || r.transform?.on === 'both') expect(r.refresh, table).toBe(true);
    }
  });

  test('every audit target names a table that crosses, or none', () => {
    const literals = pathsOf('moderationActions').flatMap((p) =>
      p.path === 'targetType' && p.kind === 'literal' ? [p.value as string] : [],
    );
    expect(Object.keys(AUDIT_TARGET_TABLES).sort()).toEqual(
      [...AUDIT_CARRY_TARGETS, 'skatingGroup'].sort(),
    );
    for (const [target, table] of Object.entries(AUDIT_TARGET_TABLES)) {
      expect(literals, target).toContain(target);
      if (table !== null) expect(crosses(table), target).toBe(true);
    }
  });

  test('every file-storage field sits in a leave table', () => {
    const misplaced: string[] = [];
    for (const table of names) {
      for (const p of pathsOf(table)) {
        const storage = (p.kind === 'id' && p.table === '_storage') || /storage/i.test(p.path);
        if (storage && ruled(table).ruling !== 'leave') misplaced.push(`${table}.${p.path}`);
      }
    }
    expect(misplaced).toEqual([]);
  });

  test('the rules’ constants match their sources and the schema', () => {
    expect(RULE_CONSTANTS.summaryBackfillCampaign).toBe(SUMMARY_BACKFILL_CAMPAIGN);
    expect(RULE_CONSTANTS.seedVia).toBe(SEED_VIA);
    expect(RULE_CONSTANTS.seedClerkPrefix).toBe(SEED_CLERK_PREFIX);
    const literals = (table: string, field: string) =>
      pathsOf(table).flatMap((p) => (p.path === field && p.kind === 'literal' ? [p.value] : []));
    const targets = literals('moderationActions', 'targetType');
    expect(targets).toEqual(expect.arrayContaining([...AUDIT_CARRY_TARGETS, 'skatingGroup']));
    expect(literals('moderationActions', 'action')).toContain(RULE_CONSTANTS.mergeAction);
  });
});
