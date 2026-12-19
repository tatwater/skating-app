import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AERIAL_STAGE_KINDS } from './aerialBuild';
import { type ConsoleTier, REGION_STATS_COMMAND, regionStatsCommand } from './corpusCommands';
import {
  bareCommandOf,
  bareCommandOn,
  COVER_COUNTED_KEY,
  COVER_KEYS,
  COVERAGE_COUNT_KEYS,
  depthSourceKey,
  ENRICHMENT_PIPELINES,
  ENRICHMENT_STEPS,
  LADDER_COUNT_PREFIX,
  ladderCountName,
  ladderOfCounts,
  stepCommandOn,
  stepOfRun,
  stepsOfPipeline,
} from './enrichmentPlan';
import { DEPTH_SOURCES } from './lakeDepth';
import { pageOfKind, RUN_LISTING } from './runListings';

describe('ENRICHMENT_STEPS', () => {
  it('names each step once, in pipeline order', () => {
    const names = ENRICHMENT_STEPS.map((s) => s.step);
    expect(new Set(names).size).toBe(names.length);
    const order = ENRICHMENT_STEPS.map((s) => ENRICHMENT_PIPELINES.indexOf(s.pipeline));
    expect(order.every((o) => o >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('records only kinds that list on Enrichment', () => {
    for (const s of ENRICHMENT_STEPS) {
      if (s.kind !== null) expect(pageOfKind(s.kind)).toBe('enrichment');
    }
  });

  it('gives every Enrichment kind a step, but the tiles kind nothing writes', () => {
    const recorded = new Set(ENRICHMENT_STEPS.map((s) => s.kind));
    for (const [kind, page] of Object.entries(RUN_LISTING)) {
      if (page !== 'enrichment' || kind === 'bathymetry_tiles') continue;
      expect(recorded.has(kind)).toBe(true);
    }
  });

  it('files a step only under a step that exists, of its own kind', () => {
    for (const s of ENRICHMENT_STEPS) {
      if (s.filedUnder === undefined) continue;
      const under = ENRICHMENT_STEPS.find((o) => o.step === s.filedUnder);
      expect(under?.kind).toBe(s.kind);
      expect(under?.filedUnder).toBeUndefined();
    }
  });

  it('prints no --prod and no shell metacharacters in any command', () => {
    for (const s of ENRICHMENT_STEPS) {
      if (s.command === null) continue;
      expect(s.command).not.toMatch(/--prod|[;&|`$<>#]/);
      expect(s.command.startsWith('pnpm --filter @skating/')).toBe(true);
    }
    expect(ENRICHMENT_STEPS.find((s) => s.kind === 'region_stats')?.command).toBe(
      REGION_STATS_COMMAND,
    );
  });

  it('keeps its words plain: no decision or section tokens, no claim about the ice', () => {
    for (const s of ENRICHMENT_STEPS) {
      for (const text of [s.step, s.does, ...s.stats.map((x) => x.label)]) {
        expect(text).not.toMatch(/\bD\d+|§|\bsafe\b|skateable|good to go/i);
      }
    }
  });

  it('marks a step with no row as unrecorded', () => {
    expect(ENRICHMENT_STEPS.filter((s) => s.kind === null).map((s) => s.step)).toEqual([
      'Transform',
      'Tile',
      'Access transform',
    ]);
  });
});

describe('bareCommandOf', () => {
  it('offers a step bare only when it needs no input file and no unrecorded flags', () => {
    for (const step of ENRICHMENT_STEPS) {
      const bare = bareCommandOf(step);
      if (step.takesInput || step.needsFlags === true) expect(bare, step.step).toBeNull();
      else expect(bare, step.step).toBe(step.command);
    }
    const named = (n: string) => ENRICHMENT_STEPS.find((s) => s.step === n);
    expect(bareCommandOf(named('Transform') as (typeof ENRICHMENT_STEPS)[number])).toBeNull();
    expect(bareCommandOf(named('Parking') as (typeof ENRICHMENT_STEPS)[number])).toBeNull();
  });
});

describe('stepCommandOn: a step is offered only for the deployment it reaches (D474)', () => {
  const named = (n: string) => ENRICHMENT_STEPS.find((s) => s.step === n) as EnrichmentStepT;
  type EnrichmentStepT = (typeof ENRICHMENT_STEPS)[number];

  it('a step that records a row: dev’s command on dev’s console, the --prod form on production’s, none on one that can’t tell', () => {
    const load = named('Depth load');
    expect(stepCommandOn(load, 'dev')).toBe('pnpm --filter @skating/lake-depth load');
    expect(stepCommandOn(load, 'production')).toBe('pnpm --filter @skating/lake-depth load --prod');
    expect(stepCommandOn(load, 'unknown')).toBeNull();
  });

  it('region stats is the call CLI’s, with its flag where Afterwards prints it', () => {
    const stats = named('Region stats');
    expect(stepCommandOn(stats, 'dev')).toBe(REGION_STATS_COMMAND);
    expect(stepCommandOn(stats, 'production')).toBe(regionStatsCommand('production'));
    expect(stepCommandOn(stats, 'unknown')).toBeNull();
  });

  it('a step that records no row reaches no deployment, so every console offers the same command', () => {
    for (const tier of ['production', 'dev', 'unknown'] as const) {
      expect(stepCommandOn(named('Tile'), tier)).toBe('pnpm --filter @skating/bathymetry tile');
      expect(stepCommandOn(named('Access transform'), tier)).toBe(
        'pnpm --filter @skating/etl access-transform',
      );
    }
  });

  it('for every step and console: --prod exactly once on production’s for a step that records, never otherwise', () => {
    const tiers = fc.constantFrom<ConsoleTier>('production', 'dev', 'unknown');
    fc.assert(
      fc.property(fc.constantFrom(...ENRICHMENT_STEPS), tiers, (step, tier) => {
        const out = stepCommandOn(step, tier);
        if (step.command === null) return out === null;
        if (step.kind === null) return out === step.command;
        if (tier === 'unknown') return out === null;
        const prods = (out ?? '').split(' ').filter((w) => w === '--prod').length;
        return prods === (tier === 'production' ? 1 : 0);
      }),
    );
  });

  it('bareCommandOn: a step offered bare, on the console’s tier; never one that needs a file or flags', () => {
    expect(bareCommandOn(named('Coverage'), 'production')).toBe(
      'pnpm --filter @skating/bathymetry coverage --prod',
    );
    expect(bareCommandOn(named('Coverage'), 'dev')).toBe(
      'pnpm --filter @skating/bathymetry coverage',
    );
    expect(bareCommandOn(named('Coverage'), 'unknown')).toBeNull();
    for (const tier of ['production', 'dev', 'unknown'] as const) {
      expect(bareCommandOn(named('Depth load'), tier)).toBeNull();
      expect(bareCommandOn(named('Transform'), tier)).toBeNull();
    }
  });
});

describe('stepOfRun', () => {
  const cases: [string, string, string][] = [
    ['lake_depth', 'ALSC 1984–87 morphometry (archive)', 'ALSC snapshot'],
    ['lake_depth', 'CSLAP lake mean depth (archive)', 'CSLAP snapshot'],
    ['lake_depth', 'NH bathymetry depth bands (archive)', 'NH bands snapshot'],
    ['lake_depth', 'state-agency max depth, from the bathymetry archives', 'State-agency depths'],
    ['lake_depth', 'bay max depth, clipped from the bathymetry archives (dry run)', 'Bay depths'],
    ['lake_depth', 'lake depth join (HydroLAKES / GLOBathy / LAGOS-US / ALSC)', 'Depth load'],
    ['osm_depths', 'OSM depth tags (A06a rung 7)', 'OSM depth tags'],
    ['elevation', '3DEP snapshot (archive)', 'Elevation snapshot'],
    ['elevation', '3DEP elevation', 'Elevation load'],
    ['elevation', '3DEP elevation (refresh)', 'Elevation load'],
    ['wind_climate', 'WTK response archive (snapshot)', 'Wind snapshot'],
    ['wind_climate', 'winter wind roses + sustained wind (derive @ 4 m/s)', 'Wind roses'],
    ['bathymetry_join', 'bathymetry join — archived lakes → corpus bodies', 'Join'],
    [
      'bathymetry_build',
      'bathymetry build — soundings/contours → drawable isobaths',
      'Build contours',
    ],
    ['bathymetry_coverage', 'bathymetry coverage (A06c §4.2 hasContours)', 'Coverage'],
    ['access_parking', 'OSM parking areas (A06d §2.3)', 'Parking'],
    ['access_put_ins', 'OSM put-in candidates (A06d §2.3)', 'Put-ins'],
    ['region_stats', 'regionStats deciles', 'Region stats'],
    ['raw_archive', 'vt-anr archive', 'Archive fetch'],
    ['r2_mirror', 'nhd → bucket', 'Mirror'],
    ['body_summary_backfill', 'map summary cards: full walk', 'Map summary backfill'],
  ];

  it.each(cases)('%s “%s” is %s', (kind, label, step) => {
    expect(stepOfRun({ kind, label })?.step).toBe(step);
  });

  it('knows no step for a corpus kind, the tiles kind, or a depth label it has never seen', () => {
    expect(stepOfRun({ kind: 'canonical_water', label: 'x' })).toBeNull();
    // The summer aerial's stages list on their own entry (B05-3): no Enrichment step is theirs.
    for (const kind of AERIAL_STAGE_KINDS) {
      expect(stepOfRun({ kind, label: 'verify naip-20261201' })).toBeNull();
    }
    expect(stepOfRun({ kind: 'bathymetry_tiles', label: 'x' })).toBeNull();
    expect(stepOfRun({ kind: 'lake_depth', label: 'something new' })).toBeNull();
  });

  it('answers a step of the run’s own kind, never one filed under another', () => {
    const kinds = [...new Set(ENRICHMENT_STEPS.map((s) => s.kind).filter((k) => k !== null))];
    fc.assert(
      fc.property(fc.constantFrom(...kinds), fc.string(), (kind, label) => {
        const step = stepOfRun({ kind: kind as string, label });
        if (step === null) return;
        expect(step.kind).toBe(kind);
        expect(step.filedUnder).toBeUndefined();
      }),
    );
  });

  it('lists a pipeline’s steps in order', () => {
    expect(stepsOfPipeline('elevation').map((s) => s.step)).toEqual([
      'Elevation snapshot',
      'Elevation load',
    ]);
    expect(stepsOfPipeline('contours').map((s) => s.step)).toEqual([
      'Contour sources',
      'Join',
      'Build contours',
      'Tile',
      'Coverage',
    ]);
  });
});

describe('the coverage keys', () => {
  it('are fourteen distinct keys: counted, four enrichments, nine depth sources', () => {
    expect(COVERAGE_COUNT_KEYS).toHaveLength(1 + 4 + DEPTH_SOURCES.length);
    expect(new Set(COVERAGE_COUNT_KEYS).size).toBe(COVERAGE_COUNT_KEYS.length);
    expect(COVERAGE_COUNT_KEYS[0]).toBe(COVER_COUNTED_KEY);
    expect(Object.values(COVER_KEYS)).toEqual([
      'cover:depth',
      'cover:elevation',
      'cover:wind',
      'cover:contours',
    ]);
    expect(depthSourceKey('cslap')).toBe('depth:cslap');
  });
});

describe('the ladder counts', () => {
  it('names each source’s count under the prefix', () => {
    expect(ladderCountName('osm_tag')).toBe(`${LADDER_COUNT_PREFIX}osm_tag`);
  });

  it('reads nothing recorded as null, and only the ladder counts otherwise', () => {
    expect(ladderOfCounts([])).toBeNull();
    expect(ladderOfCounts([{ name: 'updated', value: 4 }])).toBeNull();
    expect(
      ladderOfCounts([
        { name: 'updated', value: 4 },
        { name: 'ladder.cslap', value: 3 },
        { name: 'ladder.globathy', value: -3 },
        { name: 'ladder.not_a_source', value: 9 },
      ]),
    ).toEqual({ cslap: 3, globathy: -3 });
  });
});
