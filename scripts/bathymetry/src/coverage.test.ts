/**
 * The contour coverage push's reporting (B01-8d-2): a beat per batch. What it writes and exits with
 * is held to what it was before: the recorded counts were taken from the loader before the beats
 * were added, and the replacement's shape (the first batch clears, the last records the search) is
 * checked beside them.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { convexRun } from '@skating/run-log';
import {
  beatLines,
  callsTo as callsToOf,
  Exited,
  recordedCounts as recordedCountsOf,
  type Server,
  serve as serveOf,
  useLoaderHarness,
} from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCoverage } from './coverage';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const MUTATION = 'waterBodies:importContourCoverage';
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

/** Built contours naming `count` bodies (two lines each, as a lake with two isobaths). */
function writeContours(count: number, name = 'contours.geojsonl'): string {
  const path = join(harness.dir(), name);
  const lines = Array.from({ length: count }, (_, i) => {
    const line = JSON.stringify({ type: 'Feature', properties: { bodyId: `way/${i}` } });
    return `${line}\n${line}`;
  });
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

/** Each batch stamps all but one of its bodies; the first clears 7 stale rows. */
const answer = (i: number, args: unknown) => ({
  cleared: i === 0 ? 7 : 0,
  inserted: Math.max(0, (args as { externalIds: string[] }).externalIds.length - 1),
});

const serve = (server: Partial<Server> = {}) =>
  serveOf(call, harness, { mutation: MUTATION, answer, ...server });
const callsTo = (fn: string) => callsToOf(call, fn);

/** What a clean 1,000-body push (three batches of 400) recorded before 8d-2 (`ebaa6a746`). */
const CLEAN_THREE = { cleared: 7, contouredBodies: 1000, inserted: 997 };

describe('the contour coverage push', () => {
  it('records the same counts and replacement as before', async () => {
    serve();
    await loadCoverage(['--searched=VT ANR:VT'], writeContours(1000));
    const writes = callsTo(MUTATION);
    expect(writes.map((w) => w.externalIds.length)).toEqual([400, 400, 200]);
    expect(writes.map((w) => w.clearFirst === true)).toEqual([true, false, false]);
    expect(writes.map((w) => w.searched !== undefined)).toEqual([false, false, true]);
    expect(recordedCountsOf(call)).toEqual(CLEAN_THREE);
    expect(callsTo('importRuns:finish')[0]?.status).toBe('succeeded');
    expect(process.exitCode).toBeUndefined();
  });

  it('beats once a batch, reaching Convex at most once a minute', async () => {
    serve({ msPerBatch: 1_000 });
    await loadCoverage([], writeContours(1000));
    expect(callsTo('importRuns:progress')).toHaveLength(0);

    call.mockReset();
    serve({ msPerBatch: 61_000 });
    await loadCoverage([], writeContours(1000));
    expect(callsTo('importRuns:progress')).toHaveLength(3);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 3',
      'batch 2 of 3',
      'batch 3 of 3',
    ]);
    expect(callsTo('importRuns:progress')[0]?.counts).toEqual([
      { name: 'inserted', value: 399 },
      { name: 'cleared', value: 7 },
    ]);
    expect(recordedCountsOf(call)).toEqual(CLEAN_THREE);
  });

  it("never fails the push when a beat can't reach Convex", async () => {
    for (const failing of ['importRuns:progress', 'runEvents:append']) {
      call.mockReset();
      serve({ msPerBatch: 61_000, failing });
      await expect(loadCoverage([], writeContours(1000))).resolves.toBeUndefined();
      expect(callsTo(MUTATION)).toHaveLength(3);
      expect(callsTo('importRuns:finish')[0]?.status).toBe('succeeded');
    }
  });

  it('closes failed and rethrows on a refused batch, with the counts so far, as before', async () => {
    serve({
      answer: (i, args) => {
        if (i === 1) throw new Error('refused');
        return answer(i, args);
      },
    });
    await expect(loadCoverage([], writeContours(1000))).rejects.toThrow('refused');
    expect(recordedCountsOf(call)).toEqual({ cleared: 7, inserted: 399 });
    const [finish] = callsTo('importRuns:finish');
    expect(finish?.status).toBe('failed');
    expect(finish?.notes[0]).toMatch(/^PARTIAL REPLACEMENT/);
  });
});

describe('the contour coverage push, before it writes', () => {
  it('refuses a malformed or too-long --searched, missing contours, and a non-dev target', async () => {
    const contours = writeContours(3);
    const searched = Array.from({ length: 21 }, (_, i) => `--searched=S${i}:VT`);
    await expect(loadCoverage(searched, contours)).rejects.toThrow(new Exited(1));
    for (const bad of ['--searched=VT', '--searched=:VT', '--searched=X:Vermont']) {
      await expect(loadCoverage([bad], contours)).rejects.toThrow(new Exited(1));
    }
    await expect(loadCoverage([], join(harness.dir(), 'none.geojsonl'))).rejects.toThrow(
      new Exited(1),
    );
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture');
    await expect(loadCoverage([], contours)).rejects.toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses an empty build unless told, writes nothing on a dry run, and clears in one call', async () => {
    const empty = writeContours(0, 'empty.geojsonl');
    await expect(loadCoverage([], empty)).rejects.toThrow(new Exited(1));
    await loadCoverage(['--dry-run'], writeContours(3));
    expect(call).not.toHaveBeenCalled();
    serve();
    await loadCoverage(['--allow-empty'], empty);
    expect(callsTo(MUTATION)).toEqual([{ source: 'osm', externalIds: [], clearFirst: true }]);
  });
});
