/**
 * **The enrichment step table names the runs its writers record** (B01-8d-2, D351). Machinery ›
 * Enrichment tells a run's step from its kind and label (`@skating/core`'s `stepOfRun` over
 * `ENRICHMENT_STEPS`): six `lake_depth` writers, two `elevation` and two `wind_climate` share a kind
 * and differ only in their labels, and the archive fetches (`… (archive)`, `<source> archive`) must
 * never read as the load that follows them. A label reworded in a loader would silently refile its
 * runs under another step — the depth load's runs under *ALSC snapshot*, or under no step at all.
 *
 * This reads every `RunLogger` writer under `scripts/` as text (each `kind: '<kind>',` of a kind
 * Enrichment lists, and the `label:` that follows it) and holds three things:
 *
 * 1. every writer is in {@link WRITERS}, filed under the step named there — so a new writer, or a
 *    label that moves a run to another step, fails here and gets a look;
 * 2. every step with a `labelPrefix` matches at least one writer's label;
 * 3. every step that records a row has a writer, but for the kinds written outside `scripts/`
 *    TypeScript ({@link WRITTEN_ELSEWHERE}).
 *
 * Read off disk, so it lives here (D236): the writers are in other packages.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENRICHMENT_STEPS, stepOfRun } from '../../core/src/enrichmentPlan';
import { RUN_LISTING } from '../../core/src/runListings';

const REPO = resolve(__dirname, '../../..');

/**
 * Each writer (`file#kind`) and the step its runs file under. (The summer aerial's stages list on
 * their own entry from B05-3: `aerialStageLabels.test.ts` holds their labels.)
 */
const WRITERS: Readonly<Record<string, string>> = {
  'scripts/bathymetry/src/build.ts#bathymetry_build': 'Build contours',
  'scripts/bathymetry/src/coverage.ts#bathymetry_coverage': 'Coverage',
  'scripts/bathymetry/src/exportBayDepths.ts#lake_depth': 'Bay depths',
  'scripts/bathymetry/src/exportDepths.ts#lake_depth': 'State-agency depths',
  'scripts/bathymetry/src/fetch.ts#raw_archive': 'Archive fetch',
  'scripts/bathymetry/src/join.ts#bathymetry_join': 'Join',
  'scripts/bathymetry/src/snapshotMidas.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/auditArchives.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/fetch3dhp.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/fetchNhd.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/loadAccess.ts#access_parking': 'Parking',
  'scripts/etl/src/loadAccess.ts#access_put_ins': 'Put-ins',
  'scripts/etl/src/loadDepths.ts#osm_depths': 'OSM depth tags',
  'scripts/etl/src/loadReconciliation.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/measure3dhp.ts#raw_archive': 'Archive fetch',
  'scripts/etl/src/reconcileNhd.ts#raw_archive': 'Archive fetch',
  'scripts/lake-depth/src/archiveCli.ts#raw_archive': 'Archive fetch',
  'scripts/lake-depth/src/load.ts#lake_depth': 'Depth load',
  'scripts/lake-depth/src/loadElevation.ts#elevation': 'Elevation load',
  'scripts/lake-depth/src/snapshotAlsc.ts#lake_depth': 'ALSC snapshot',
  'scripts/lake-depth/src/snapshotCslap.ts#lake_depth': 'CSLAP snapshot',
  'scripts/lake-depth/src/snapshotElevation.ts#elevation': 'Elevation snapshot',
  'scripts/lake-depth/src/snapshotNhBands.ts#lake_depth': 'NH bands snapshot',
  'scripts/run-log/src/backfillArchives.ts#raw_archive': 'Archive fetch',
  'scripts/wind-climate/src/derive.ts#wind_climate': 'Wind roses',
  'scripts/wind-climate/src/snapshot.ts#wind_climate': 'Wind snapshot',
};

/**
 * Kinds whose rows are written outside `scripts/` TypeScript: on Convex (region stats, the summary
 * backfill), or by a shell script through `run-log record`'s JSON (the R2 mirror).
 */
const WRITTEN_ELSEWHERE: ReadonlySet<string> = new Set([
  'region_stats',
  'body_summary_backfill',
  'r2_mirror',
]);

const ENRICHMENT_KINDS = new Set(
  Object.entries(RUN_LISTING)
    .filter(([, page]) => page === 'enrichment')
    .map(([kind]) => kind),
);

/** What a writer's `label:` says: a whole label, or the fixed start of a template. */
interface LabelSpec {
  text: string;
  /** `text` is only the label's start (a template's text before its first `${`). */
  prefix: boolean;
}

/** The labels one `label:` expression can produce, or `null` for one this reader can't read. */
function readLabel(expression: string): LabelSpec[] | null {
  const e = expression.trim().replace(/,$/, '').trim();
  const single = /^'((?:[^'\\]|\\.)*)'$/.exec(e);
  if (single) return [{ text: single[1] as string, prefix: false }];
  // A template: its text up to the first `${` is fixed (what follows may nest more templates).
  const fixed = /^`([^`$]*)\$\{/.exec(e);
  if (fixed) return [{ text: fixed[1] as string, prefix: true }];
  const plain = /^`([^`$]*)`$/.exec(e);
  if (plain) return [{ text: plain[1] as string, prefix: false }];
  const ternary = /^[\w.]+ \? '((?:[^'\\]|\\.)*)' : '((?:[^'\\]|\\.)*)'$/.exec(e);
  if (ternary) {
    return [
      { text: ternary[1] as string, prefix: false },
      { text: ternary[2] as string, prefix: false },
    ];
  }
  return null;
}

interface Writer {
  file: string;
  kind: string;
  line: number;
  labels: LabelSpec[] | null;
}

/** Every `kind: '<enrichment kind>',` under `scripts/` and the `label:` within the next lines. */
function writers(): Writer[] {
  const files = execSync('git ls-files scripts', { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\/src\/.*\.ts$/.test(f) && !f.endsWith('.test.ts'));
  const found: Writer[] = [];
  for (const file of files) {
    const lines = readFileSync(resolve(REPO, file), 'utf8').split('\n');
    for (const [i, text] of lines.entries()) {
      const kind = /^\s*kind: '([a-z_0-9]+)',\s*$/.exec(text)?.[1];
      if (kind === undefined || !ENRICHMENT_KINDS.has(kind)) continue;
      const labelLine = lines.slice(i + 1, i + 8).find((l) => /^\s*label: /.test(l));
      found.push({
        file,
        kind,
        line: i + 1,
        labels: labelLine === undefined ? null : readLabel(labelLine.replace(/^\s*label: /, '')),
      });
    }
  }
  return found;
}

const FOUND = writers();

/** The step a label files under: a template's start is tried with a stand-in for the rest. */
const stepOf = (kind: string, spec: LabelSpec) =>
  stepOfRun({ kind, label: spec.prefix ? `${spec.text}x` : spec.text })?.step ?? null;

describe('the enrichment step table against its writers', () => {
  it('reads every writer, and a label of every writer', () => {
    // A floor, so a reader that matched nothing can't pass.
    expect(FOUND.length).toBeGreaterThanOrEqual(Object.keys(WRITERS).length);
    for (const w of FOUND) {
      expect(w.labels, `${w.file}:${w.line} has a label this guard can't read`).not.toBeNull();
    }
  });

  it('files every writer under the step it is listed with, and knows every writer', () => {
    const seen = new Set<string>();
    for (const w of FOUND) {
      const key = `${w.file}#${w.kind}`;
      seen.add(key);
      const expected = WRITERS[key];
      expect(expected, `${key} (line ${w.line}) is a writer the guard doesn't list`).toBeDefined();
      for (const spec of w.labels ?? []) {
        expect(stepOf(w.kind, spec), `${key}: "${spec.text}"`).toBe(expected);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(WRITERS).sort());
  });

  it('matches every label prefix in the table to a writer', () => {
    const labels = FOUND.flatMap((w) => (w.labels ?? []).map((l) => ({ kind: w.kind, ...l })));
    for (const step of ENRICHMENT_STEPS) {
      if (step.labelPrefix === undefined) continue;
      const prefix = step.labelPrefix;
      expect(
        labels.some((l) => l.kind === step.kind && l.text.startsWith(prefix)),
        `${step.step}: no writer's label starts "${prefix}"`,
      ).toBe(true);
    }
  });

  it('has a writer for every step that records a row', () => {
    const kinds = new Set(FOUND.map((w) => w.kind));
    for (const step of ENRICHMENT_STEPS) {
      if (step.kind === null || WRITTEN_ELSEWHERE.has(step.kind)) continue;
      expect(kinds.has(step.kind), `${step.step} (${step.kind}) has no writer`).toBe(true);
    }
    for (const kind of WRITTEN_ELSEWHERE) expect(ENRICHMENT_KINDS.has(kind)).toBe(true);
  });

  it('never files an archive fetch as the load after it', () => {
    for (const [kind, label, step] of [
      ['lake_depth', 'ALSC 1984–87 morphometry (archive)', 'ALSC snapshot'],
      ['elevation', '3DEP snapshot (archive)', 'Elevation snapshot'],
      ['elevation', '3DEP elevation (refresh)', 'Elevation load'],
      ['wind_climate', 'WTK response archive (snapshot)', 'Wind snapshot'],
      ['raw_archive', 'vt-anr archive', 'Archive fetch'],
    ] as const) {
      expect(stepOfRun({ kind, label })?.step).toBe(step);
    }
  });
});

/** A template's `${…}`, spelled as text: these are a loader's source lines, not templates here. */
const sub = (expression: string) => `$${'{'}${expression}}`;

describe('the label reader', () => {
  it('reads a quoted label, a template start, a two-way choice, and refuses the rest', () => {
    expect(readLabel("'3DEP snapshot (archive)',")).toEqual([
      { text: '3DEP snapshot (archive)', prefix: false },
    ]);
    expect(readLabel(`\`${sub('source.key')} archive\`,`)).toEqual([{ text: '', prefix: true }]);
    expect(readLabel(`\`bay max depth${sub('dry ? " (dry run)" : ""')}\`,`)).toEqual([
      { text: 'bay max depth', prefix: true },
    ]);
    expect(readLabel('`plain`,')).toEqual([{ text: 'plain', prefix: false }]);
    expect(readLabel(`\`tiles ${sub('c')}${sub(`p ? \` (pilot ${sub('p')})\` : ''`)}\`,`)).toEqual([
      { text: 'tiles ', prefix: true },
    ]);
    expect(readLabel("refresh ? 'A (refresh)' : 'A',")).toEqual([
      { text: 'A (refresh)', prefix: false },
      { text: 'A', prefix: false },
    ]);
    expect(readLabel('labelFor(source),')).toBeNull();
  });
});

/**
 * The script a step's command runs: `pnpm --filter <package> <script>` resolved through that
 * package's `package.json` to the file its `tsx` (or shell) line names.
 */
function scriptOf(command: string): { file: string; source: string } {
  const m = command.match(/^pnpm --filter (@skating\/[\w-]+) ([\w-]+)/);
  if (m === null) throw new Error(`not a package script: ${command}`);
  const [, name, script] = m as unknown as [string, string, string];
  const dirs = execSync('git ls-files "scripts/*/package.json"', { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  const pkg = dirs.find(
    (p) => (JSON.parse(readFileSync(resolve(REPO, p), 'utf8')) as { name: string }).name === name,
  );
  if (pkg === undefined) throw new Error(`no package ${name}`);
  const dir = pkg.slice(0, -'/package.json'.length);
  const line = (
    JSON.parse(readFileSync(resolve(REPO, pkg), 'utf8')) as {
      scripts: Record<string, string>;
    }
  ).scripts[script];
  const target = line?.split(' ').find((w) => w.endsWith('.ts') || w.endsWith('.sh'));
  if (target === undefined) throw new Error(`${name} ${script}: no script file in "${line}"`);
  const file = `${dir}/${target.replace(/^\.\//, '')}`;
  return { file, source: readFileSync(resolve(REPO, file), 'utf8') };
}

describe('a step’s --prod form is one its script reads (D474)', () => {
  // Core's `stepCommandOn` offers a step that records a row with `--prod` on production's console,
  // and one that records none bare on every console: each must be true of the script it runs.
  it('every step that records a row opens its deployment by --prod', () => {
    for (const step of ENRICHMENT_STEPS) {
      if (step.command === null || step.kind === null) continue;
      const { file, source } = scriptOf(step.command);
      expect(source, `${step.step} (${file})`).toMatch(/args\.includes\('--prod'\)/);
    }
  });

  it('every step that records none opens no deployment', () => {
    for (const step of ENRICHMENT_STEPS) {
      if (step.command === null || step.kind !== null) continue;
      const { file, source } = scriptOf(step.command);
      expect(source, `${step.step} (${file})`).not.toMatch(/openTarget|convexRun|RunLogger/);
    }
  });
});
