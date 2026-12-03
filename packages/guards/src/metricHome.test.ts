/**
 * **Every metric's home is held to the code that draws it** (B01-8h-1, provisional D410).
 *
 * Core's `METRIC_HOME` says, for each metric, where else it is drawn: the Overview's Metrics tab,
 * the old Tuning and Dashboard pages, Enrichment. *What we track* shows that column, so it must be
 * true. Both directions, by the metric keys each surface's files spell as string literals (comments
 * stripped):
 *
 * - a metric `METRIC_HOME` says is drawn on a surface is named in that surface's files;
 * - a metric named in a surface's files is said to be drawn there.
 *
 * The writers are held elsewhere (the Convex suite runs each rollup link and compares). Read off disk
 * across packages, so it lives here (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { METRIC_HOME, METRIC_KEYS, type MetricKey, type MetricSurface } from '@skating/core';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');

const FILES = execSync('git ls-files apps packages', {
  cwd: REPO,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter((f) => f !== '');

/** Code, not its tests, stories or fixtures. */
const isSource = (f: string) =>
  /\.(ts|tsx)$/.test(f) && !/\.(test|stories)\.tsx?$/.test(f) && !/Fixtures\.ts$/.test(f);

/**
 * **Each surface's readers.** The Overview: its server reads and the models that draw them. The old
 * pages: the Tuning and Dashboard routes, which name their charts' metrics, and the catalog chart the
 * Dashboard draws. Enrichment: its read, which dates the catalog's last measure.
 */
const SURFACE_FILES: Readonly<Record<MetricSurface, readonly string[]>> = {
  overview: [
    'packages/convex/convex/metrics.ts',
    'packages/convex/convex/lib/metricReads.ts',
    ...FILES.filter((f) => f.startsWith('apps/web/src/components/admin/metrics/') && isSource(f)),
  ],
  oldPages: [
    'apps/web/src/routes/admin.tuning.tsx',
    'apps/web/src/routes/admin.dashboard.tsx',
    'apps/web/src/components/admin/CatalogCoverage.tsx',
  ],
  enrichment: ['packages/convex/convex/machineryEnrichment.ts'],
};

/** A file's text with its comments gone (a key a comment mentions is not a key it reads). */
function withoutComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** The metric keys `src` spells as a quoted string literal. */
function keysNamedIn(src: string): MetricKey[] {
  const code = withoutComments(src);
  return METRIC_KEYS.filter((k) => new RegExp(`(['"\`])${k}\\1`).test(code));
}

const read = (f: string) => readFileSync(resolve(REPO, f), 'utf8');

function namedOn(surface: MetricSurface): Set<MetricKey> {
  const out = new Set<MetricKey>();
  for (const f of SURFACE_FILES[surface]) for (const k of keysNamedIn(read(f))) out.add(k);
  return out;
}

const said = (surface: MetricSurface) =>
  new Set(METRIC_KEYS.filter((k) => METRIC_HOME[k].drawnOn.includes(surface)));

describe('the scanner', () => {
  it('reads quoted keys in code, never in comments', () => {
    expect(
      keysNamedIn(
        `// 'signups'\n/* "reports_created" */\nconst k = 'hazards_created'; // \`signups\``,
      ),
    ).toEqual(['hazards_created']);
    expect(keysNamedIn('const a = "signupsX"; const b = `signups`;')).toEqual(['signups']);
  });
});

describe('every surface’s files exist and name a metric', () => {
  for (const [surface, files] of Object.entries(SURFACE_FILES)) {
    it(surface, () => {
      for (const f of files) expect(FILES, f).toContain(f);
      expect(namedOn(surface as MetricSurface).size).toBeGreaterThan(0);
    });
  }
  it('the catalog chart is the old Dashboard’s', () => {
    expect(read('apps/web/src/routes/admin.dashboard.tsx')).toContain('<CatalogCoverage');
  });
});

describe('METRIC_HOME’s drawnOn is what the readers name', () => {
  for (const surface of Object.keys(SURFACE_FILES) as MetricSurface[]) {
    it(surface, () => {
      const named = [...namedOn(surface)].sort();
      expect(named).toEqual([...said(surface)].sort());
    });
  }
});
