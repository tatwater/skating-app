/**
 * The contour coverage push (D371): each row under its lake's own catalog, the refresh as a
 * difference with every add before any clear, the searches with their capture days, the dry run's
 * report and the run row's counts — against a stand-in deployment that keeps the table.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { type CoverageRef, coverageRefKey } from '@skating/core';
import { convexRun } from '@skating/run-log';
import {
  beatLines,
  callsTo as callsToOf,
  Exited,
  provenPath,
  recordedCounts as recordedCountsOf,
  useLoaderHarness,
} from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureDay, loadCoverage } from './coverage';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });
// The harness's clock starts in 1970; a capture day is checked against today, so start on the
// PR's day (the harness's own `beforeEach` runs first).
const TODAY = Date.UTC(2026, 10, 30, 12);
beforeEach(() => harness.tick(TODAY - Date.now()));
const callsTo = (fn: string) => callsToOf(call, fn);
/** What the run's reports carried, progress and close together (a beat flushes what is pending). */
const reported = () => [...callsTo('importRuns:progress'), ...callsTo('importRuns:finish')];

/** Every `.raw` manifest fetched 2026-08-01 (UTC) — the real archive's capture. */
const MANIFESTS = (key: string) =>
  key === 'me-midas-crosswalk' ? undefined : { fetchedAt: '2026-08-01T00:11:32.815Z' };

/** Built contours naming each id (two lines each, as a lake with two isobaths). */
function writeContours(ids: readonly string[], name = 'contours.geojsonl'): string {
  const path = join(harness.dir(), name);
  const lines = ids.map((bodyId) => {
    const line = JSON.stringify({ type: 'Feature', properties: { bodyId } });
    return `${line}\n${line}`;
  });
  writeFileSync(path, lines.length > 0 ? `${lines.join('\n')}\n` : '');
  return path;
}

interface Deployment {
  /** The corpus: each id's catalogs (absent: no body holds it). */
  corpus: Map<string, { source: CoverageRef['source']; mergedAway: boolean }[]>;
  /** The coverage table. */
  table: Map<string, CoverageRef>;
  /** Searches recorded. */
  searches: unknown[];
  /** The lookup's budget: ids it answers per call before handing back `rest` (0: none, a broken server). */
  perLookup?: number;
  /** Throw on the nth call (0-based) to this function. */
  failing?: { fn: string; at: number };
  /** Every write, in order, with the table's size after it. */
  log: { fn: string; size: number }[];
  /** What the deployment says it is (dev by default), and its name if it gives one. */
  tier?: 'production' | 'dev';
  name?: string;
}

function deployment(over: Partial<Deployment> = {}): Deployment {
  return { corpus: new Map(), table: new Map(), searches: [], log: [], ...over };
}

/** Answer the logger as a deployment does, and the coverage functions from `d`. */
function serve(d: Deployment): void {
  const seen = new Map<string, number>();
  call.mockImplementation(((fn: string, args: Record<string, unknown>) => {
    const n = seen.get(fn) ?? 0;
    seen.set(fn, n + 1);
    if (d.failing?.fn === fn && d.failing.at === n) throw new Error(`${fn} refused`);
    // The push asks the deployment what it is before anything else: dev unless told.
    if (fn === 'deployment:current')
      return { tier: d.tier ?? 'dev', ...(d.name !== undefined && { name: d.name }) };
    if (fn === 'importRuns:start') return 'run1';
    if (fn === 'runEvents:append')
      return { stop: false, markedFailed: false, stored: 1, dropped: 0 };
    if (fn === 'contourCoverage:catalogs') {
      const ids = args.externalIds as string[];
      expect(ids.length).toBeLessThanOrEqual(50);
      const take =
        d.perLookup === 0 ? 0 : Math.max(1, Math.min(ids.length, d.perLookup ?? ids.length));
      return {
        found: ids.slice(0, take).map((externalId) => ({
          externalId,
          catalogs: d.corpus.get(externalId) ?? [],
        })),
        rest: ids.slice(take),
      };
    }
    if (fn === 'contourCoverage:page') {
      // Two pages, so the loader follows the cursor.
      const all = [...d.table.values()];
      const half = Math.ceil(all.length / 2);
      return args.cursor === null
        ? { rows: all.slice(0, half), isDone: false, continueCursor: 'c1' }
        : { rows: all.slice(half), isDone: true, continueCursor: 'c2' };
    }
    if (fn === 'contourCoverage:recordSearches') {
      d.searches.push(...(args.searched as unknown[]));
      d.log.push({ fn, size: d.table.size });
      return { recorded: (args.searched as unknown[]).length, already: 0 };
    }
    if (fn === 'contourCoverage:add' || fn === 'contourCoverage:clear') {
      harness.tick(61_000);
      const rows = args.rows as CoverageRef[];
      expect(rows.length).toBeLessThanOrEqual(400);
      let moved = 0;
      for (const r of rows) {
        const k = coverageRefKey(r);
        if (fn === 'contourCoverage:add' && !d.table.has(k)) {
          d.table.set(k, r);
          moved++;
        }
        if (fn === 'contourCoverage:clear' && d.table.delete(k)) moved++;
      }
      d.log.push({ fn, size: d.table.size });
      return fn === 'contourCoverage:add'
        ? { inserted: moved, already: rows.length - moved }
        : { cleared: moved };
    }
    return undefined;
  }) as typeof convexRun);
}

const osm = (externalId: string): CoverageRef => ({ source: 'osm', externalId });
const one = (source: CoverageRef['source']) => [{ source, mergedAway: false }];

/**
 * The real data's shape, at 1,000 lakes: the old loader filed all of them under `osm`; 36 are NHD
 * lakes, one id is held by two catalogs, one by a body merged away, and two the corpus has no body
 * for. The tiles also drop one lake the table had.
 */
function realisticDeployment(): { d: Deployment; ids: string[] } {
  const ids = Array.from({ length: 1_000 }, (_, i) => (i < 36 ? `1034${i}` : `way/${i}`));
  const d = deployment();
  for (const id of ids) d.corpus.set(id, one(id.startsWith('way/') ? 'osm' : 'nhd'));
  d.corpus.set('way/500', [
    { source: 'osm', mergedAway: false },
    { source: '3dhp', mergedAway: false },
  ]);
  d.corpus.set('way/501', [{ source: 'osm', mergedAway: true }]);
  d.corpus.delete('way/998');
  d.corpus.delete('way/999');
  for (const id of [...ids, 'way/dropped']) d.table.set(coverageRefKey(osm(id)), osm(id));
  return { d, ids };
}

describe('the contour coverage push', () => {
  it('files each row under its lake’s catalog, adds before it clears, and records the run’s counts', async () => {
    const { d, ids } = realisticDeployment();
    serve(d);
    await loadCoverage(
      ['--searched=NH GRANIT lake contours:NH', '--searched=Champlain:VT,NY@2026-07-31'],
      writeContours(ids),
      MANIFESTS,
    );
    // 1,000 ids in lookups of 50.
    expect(callsTo('contourCoverage:catalogs').map((c) => c.externalIds.length)).toEqual(
      Array(20).fill(50),
    );
    // The searches first, with the manifest's day or the flag's; then every add; then every clear.
    expect(d.searches).toEqual([
      { label: 'NH GRANIT lake contours', states: ['NH'], day: '2026-08-01' },
      { label: 'Champlain', states: ['VT', 'NY'], day: '2026-07-31' },
    ]);
    expect(d.log.map((l) => l.fn)).toEqual([
      'contourCoverage:recordSearches',
      'contourCoverage:add',
      'contourCoverage:clear',
    ]);
    // The 36 NHD lakes and the 3DHP twin added; their stale `osm` rows, the two unmatched and the
    // dropped lake cleared. The table never shrank below what it held until the clears.
    expect(callsTo('contourCoverage:add')[0]?.rows).toHaveLength(37);
    expect(callsTo('contourCoverage:clear')[0]?.rows).toHaveLength(39);
    expect(d.log[1]?.size).toBe(1_001 + 37);
    const want = new Set([
      ...ids.slice(0, 36).map((id) => `nhd\u0001${id}`),
      ...ids.slice(36, 998).map((id) => `osm\u0001${id}`),
      '3dhp\u0001way/500',
    ]);
    expect(new Set(d.table.keys())).toEqual(want);
    expect(recordedCountsOf(call)).toEqual({
      cleared: 39,
      contouredBodies: 1_000,
      inTwoCatalogs: 1,
      inserted: 37,
      matched3dhp: 1,
      matchedNhd: 36,
      matchedOsm: 962,
      mergedAway: 1,
      searchesRecorded: 2,
      toAdd: 37,
      toClear: 39,
      unchanged: 962,
      unmatched: 2,
    });
    const [finish] = callsTo('importRuns:finish');
    expect(finish?.status).toBe('succeeded');
    // The unmatched ids are named in the run's log, never written under a guessed catalog.
    expect(reported().flatMap((r) => r.failures.map((f: { key: string }) => f.key))).toEqual([
      'way/998',
      'way/999',
    ]);
    expect(reported().find((r) => r.coverage)?.coverage).toMatchObject({
      eligible: 1_000,
      covered: 998,
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('sends back what a lookup could not reach, and a re-run of a finished refresh writes nothing', async () => {
    const { d, ids } = realisticDeployment();
    d.perLookup = 7;
    serve(d);
    await loadCoverage([], writeContours(ids), MANIFESTS);
    const lookups = callsTo('contourCoverage:catalogs');
    expect(lookups[0]?.externalIds).toHaveLength(50);
    expect(lookups[1]?.externalIds).toHaveLength(43);
    expect(new Set(lookups.flatMap((c) => c.externalIds.slice(0, 7)))).toEqual(new Set(ids));
    const after = [...d.table.keys()];

    call.mockReset();
    d.log = [];
    serve(d);
    await loadCoverage([], writeContours(ids), MANIFESTS);
    expect(d.log).toEqual([]);
    expect([...d.table.keys()]).toEqual(after);
    expect(recordedCountsOf(call)).toMatchObject({ toAdd: 0, toClear: 0, unchanged: 999 });
  });

  it('a dry run reads and reports, writes no row of coverage or search, and closes as a dry run', async () => {
    const { d, ids } = realisticDeployment();
    serve(d);
    const before = [...d.table.keys()];
    await loadCoverage(
      ['--dry-run', '--searched=NH GRANIT lake contours:NH'],
      writeContours(ids),
      MANIFESTS,
    );
    expect(d.log).toEqual([]);
    expect([...d.table.keys()]).toEqual(before);
    expect(callsTo('contourCoverage:page')).toHaveLength(2);
    const [finish] = callsTo('importRuns:finish');
    expect(finish).toMatchObject({ status: 'succeeded', applied: false });
    expect(finish?.notes.at(-1)).toMatch(/dry run/);
    expect(recordedCountsOf(call)).toMatchObject({ toAdd: 37, toClear: 39, unmatched: 2 });
    // Its coverage is the forecast: what a real run would cover.
    expect(reported().find((r) => r.coverage)?.coverage).toMatchObject({
      eligible: 1_000,
      covered: 998,
    });
    const said = vi
      .mocked(process.stderr.write)
      .mock.calls.map(([line]) => String(line))
      .join('');
    expect(said).toContain('rows by catalog: osm 962, nhd 36, 3dhp 1');
    expect(said).toContain('2 ids match no water body in any catalog — no row: way/998 way/999');
    expect(said).toContain('searched: NH GRANIT lake contours — NH — captured 2026-08-01');
    expect(said).toContain('add: 3dhp:way/500 nhd:10340');
  });

  it('beats once a batch, reaching Convex at most once a minute', async () => {
    const { d, ids } = realisticDeployment();
    serve(d);
    await loadCoverage([], writeContours(ids), MANIFESTS);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 2 (adds)',
      'batch 2 of 2 (clears)',
    ]);
  });

  it('a run that dies while adding leaves the old coverage whole and clears nothing', async () => {
    const { d, ids } = realisticDeployment();
    d.failing = { fn: 'contourCoverage:add', at: 0 };
    serve(d);
    const before = new Set(d.table.keys());
    await expect(loadCoverage([], writeContours(ids), MANIFESTS)).rejects.toThrow('refused');
    expect(callsTo('contourCoverage:clear')).toHaveLength(0);
    for (const k of before) expect(d.table.has(k)).toBe(true);
    const [finish] = callsTo('importRuns:finish');
    expect(finish?.status).toBe('failed');
    expect(finish?.notes[0]).toMatch(/^STOPPED WHILE ADDING — the old coverage is intact; 0 of 37/);
    // A run that stopped claims no coverage it never wrote.
    expect(reported().some((r) => r.coverage)).toBe(false);
  });

  it('a run that dies while clearing has added everything, and a re-run finishes it', async () => {
    const { d, ids } = realisticDeployment();
    d.failing = { fn: 'contourCoverage:clear', at: 0 };
    serve(d);
    await expect(loadCoverage([], writeContours(ids), MANIFESTS)).rejects.toThrow('refused');
    expect(callsTo('importRuns:finish')[0]?.notes[0]).toMatch(
      /^STOPPED WHILE CLEARING — every row is added; 0 of 39/,
    );
    expect(recordedCountsOf(call)).toMatchObject({ inserted: 37, cleared: 0 });

    call.mockReset();
    d.failing = undefined;
    serve(d);
    await loadCoverage([], writeContours(ids), MANIFESTS);
    expect(recordedCountsOf(call)).toMatchObject({ inserted: 0, cleared: 39 });
    expect(d.table.size).toBe(999);
  });

  it('a failed read writes nothing and says so', async () => {
    const { d, ids } = realisticDeployment();
    d.failing = { fn: 'contourCoverage:page', at: 0 };
    serve(d);
    await expect(loadCoverage([], writeContours(ids), MANIFESTS)).rejects.toThrow('refused');
    expect(d.log).toEqual([]);
    expect(callsTo('importRuns:finish')[0]?.notes[0]).toBe(
      'Nothing written: the coverage is as it was.',
    );

    call.mockReset();
    d.failing = { fn: 'contourCoverage:recordSearches', at: 0 };
    serve(d);
    await expect(loadCoverage(['--searched=X:NH'], writeContours(ids), MANIFESTS)).rejects.toThrow(
      'refused',
    );
    expect(callsTo('importRuns:finish')[0]?.notes[0]).toBe(
      'No coverage row written: the coverage is as it was.',
    );
  });

  it('refuses to loop on a lookup that answers no id, and writes nothing', async () => {
    const { d, ids } = realisticDeployment();
    d.perLookup = 0;
    serve(d);
    await expect(loadCoverage([], writeContours(ids), MANIFESTS)).rejects.toThrow(
      'contourCoverage:catalogs answered no id — refusing to loop',
    );
    expect(d.log).toEqual([]);
    expect(callsTo('contourCoverage:catalogs')).toHaveLength(1);
  });

  it('never fails the push when a beat can’t reach Convex', async () => {
    for (const failing of ['importRuns:progress', 'runEvents:append']) {
      call.mockReset();
      const { d, ids } = realisticDeployment();
      d.failing = { fn: failing, at: 0 };
      serve(d);
      await expect(loadCoverage([], writeContours(ids), MANIFESTS)).resolves.toBeUndefined();
      expect(callsTo('importRuns:finish')[0]?.status).toBe('succeeded');
    }
  });
});

describe('the contour coverage push, before it writes', () => {
  it('refuses a malformed or too-long --searched, missing contours, and a non-dev target', async () => {
    const contours = writeContours(['way/1']);
    const searched = Array.from({ length: 21 }, (_, i) => `--searched=S${i}:VT`);
    await expect(loadCoverage(searched, contours, MANIFESTS)).rejects.toThrow(new Exited(1));
    for (const bad of [
      '--searched=VT',
      '--searched=:VT',
      '--searched=X:Vermont',
      '--searched=X:VT@',
    ]) {
      await expect(loadCoverage([bad], contours, MANIFESTS)).rejects.toThrow(new Exited(1));
    }
    await expect(loadCoverage([], join(harness.dir(), 'none.geojsonl'), MANIFESTS)).rejects.toThrow(
      new Exited(1),
    );
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture');
    await expect(loadCoverage([], contours, MANIFESTS)).rejects.toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
  });

  it('on --prod, asks first and keeps every call on the production that answered', async () => {
    const d = deployment({ tier: 'production', name: 'diligent-guanaco-965' });
    d.corpus.set('way/1', one('osm'));
    serve(d);
    await loadCoverage(['--prod'], writeContours(['way/1']), MANIFESTS);
    expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: true, pinned: true });
    expect(callsTo('contourCoverage:add')).toHaveLength(1);
  });

  it('on --prod, refuses a deployment that answers dev, writing nothing', async () => {
    serve(deployment({ tier: 'dev', name: 'agile-bee-397' }));
    await expect(loadCoverage(['--prod'], writeContours(['way/1']), MANIFESTS)).rejects.toThrow(
      new Exited(1),
    );
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('refuses a search with no capture day rather than stamping today', async () => {
    const contours = writeContours(['way/1']);
    for (const args of [
      ['--searched=NH GRANIT:NH'], // no manifest on this machine
      ['--searched=Somewhere:CT'], // no source covers CT
      ['--searched=NH GRANIT:NH@2026-12-01'], // after today
      ['--searched=NH GRANIT:NH@2026-02-30'], // not a date
    ]) {
      await expect(loadCoverage(args, contours, () => undefined)).rejects.toThrow(new Exited(1));
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses an empty build, or one the corpus holds none of, unless told — and then clears', async () => {
    await expect(loadCoverage([], writeContours([], 'empty.geojsonl'), MANIFESTS)).rejects.toThrow(
      new Exited(1),
    );
    expect(call).not.toHaveBeenCalled();

    const d = deployment();
    d.table.set(coverageRefKey(osm('way/1')), osm('way/1'));
    serve(d);
    await expect(loadCoverage([], writeContours(['way/404']), MANIFESTS)).rejects.toThrow(
      'no contoured body matched the corpus',
    );
    expect(d.table.size).toBe(1);

    call.mockReset();
    serve(d);
    await loadCoverage(['--allow-empty'], writeContours([], 'empty.geojsonl'), MANIFESTS);
    expect(callsTo('contourCoverage:clear')).toEqual([{ rows: [osm('way/1')] }]);
    expect(d.table.size).toBe(0);
  });
});

describe('captureDay', () => {
  const day = (fetchedAt: string) => () => ({ fetchedAt });

  it('is the manifests’ one UTC day, whatever the machine’s zone', () => {
    // `TZ=Etc/GMT-14` and `TZ=Etc/GMT+11` run this suite too (the PR's gates): 00:11 UTC on
    // 1 August is still 31 July in the one and already 2 August's afternoon in the other.
    expect(
      captureDay({ label: 'NH', states: ['NH'], day: undefined }, day('2026-08-01T00:11:32.815Z')),
    ).toEqual({
      day: '2026-08-01',
    });
    // VT has two sources; NY none — it adds nothing, and a state that does covers the dataset.
    expect(
      captureDay(
        { label: 'Champlain', states: ['VT', 'NY'], day: undefined },
        day('2026-08-01T23:59:00Z'),
      ),
    ).toEqual({
      day: '2026-08-01',
    });
  });

  it('takes the flag over the manifests, and says so when they differ', () => {
    expect(
      captureDay({ label: 'NH', states: ['NH'], day: '2026-07-30' }, day('2026-08-01T00:11:32Z')),
    ).toEqual({
      day: '2026-07-30',
      note: "NH: the flag's 2026-07-30 wins over the manifests' 2026-08-01",
    });
    expect(captureDay({ label: 'CT', states: ['CT'], day: '2026-07-30' }, () => undefined)).toEqual(
      {
        day: '2026-07-30',
      },
    );
  });

  it('refuses sources captured on different days, a missing manifest, and states no source covers', () => {
    const split = (key: string) => ({
      fetchedAt:
        key === 'vt-anr-biobase-soundings' ? '2026-08-01T00:21:53Z' : '2026-08-02T00:00:00Z',
    });
    expect(captureDay({ label: 'VT', states: ['VT'], day: undefined }, split)).toEqual({
      problem: expect.stringMatching(/captured on different days \(2026-08-01, 2026-08-02\)/),
    });
    expect(captureDay({ label: 'NH', states: ['NH'], day: undefined }, () => undefined)).toEqual({
      problem: expect.stringMatching(/no \.raw manifest for nh-granit-contours.*@YYYY-MM-DD/),
    });
    expect(captureDay({ label: 'CT', states: ['CT'], day: undefined }, MANIFESTS)).toEqual({
      problem: expect.stringMatching(/no source in sources\.ts covers CT/),
    });
    // A manifest whose `fetchedAt` isn't a time is refused by name, never thrown on — and the
    // flag's day still stands over it.
    expect(captureDay({ label: 'NH', states: ['NH'], day: undefined }, day('not a time'))).toEqual({
      problem: expect.stringMatching(
        /nh-granit-contours can.t be read or has no readable fetchedAt.*@YYYY-MM-DD/,
      ),
    });
    expect(
      captureDay({ label: 'NH', states: ['NH'], day: '2026-07-30' }, day('not a time')),
    ).toEqual({ day: '2026-07-30' });
    // A manifest that can't be read at all (truncated JSON: `readManifest` throws) is the same:
    // refused by name without a day, and the flag's day stands with one.
    const broken = () => {
      throw new SyntaxError('Unexpected end of JSON input');
    };
    expect(captureDay({ label: 'NH', states: ['NH'], day: undefined }, broken)).toEqual({
      problem: expect.stringMatching(/nh-granit-contours can't be read.*@YYYY-MM-DD/),
    });
    expect(captureDay({ label: 'NH', states: ['NH'], day: '2026-07-30' }, broken)).toEqual({
      day: '2026-07-30',
    });
  });

  it('lets a flag day carry the whole run past a broken manifest', async () => {
    const { d, ids } = realisticDeployment();
    serve(d);
    await loadCoverage(['--searched=NH GRANIT:NH@2026-07-30'], writeContours(ids), () => {
      throw new SyntaxError('Unexpected end of JSON input');
    });
    expect(d.searches).toEqual([{ label: 'NH GRANIT', states: ['NH'], day: '2026-07-30' }]);
    expect(callsTo('importRuns:finish')[0]?.status).toBe('succeeded');
  });
});
