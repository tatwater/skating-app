/**
 * The depth load's reporting (B01-8d-2): a beat per batch so a dead run reads late, then stalled,
 * and the ladder's moves summed into the run's counts (fork 3 (b)). What it fetches, writes and
 * exits with is held to what it was before: the recorded counts below were taken from the loader
 * before the beats and the ladder were added, and must not move.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { DEPTH_SOURCES, ladderCountName } from '@skating/core';
import { convexRun } from '@skating/run-log';
import {
  beatLines,
  callsTo as callsToOf,
  Exited,
  provenPath,
  recordedCounts as recordedCountsOf,
  type Server,
  serve as serveOf,
  useLoaderHarness,
} from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLakeDepths } from './load';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const MUTATION = 'waterBodies:matchAndImportDepths';
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

/** `count` lakes, one a line, keyed `lake/<i>`. */
function writeLakes(count: number): string {
  const path = join(harness.dir(), 'depths.ndjson');
  const lines = Array.from({ length: count }, (_, i) => JSON.stringify({ key: `lake/${i}` }));
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

/** An answer as the mutation gives it, with or without the ladder (an old deployment has none). */
const answer = (ladder?: Record<string, number>) => ({
  updated: 1,
  unmatched: 1,
  matchedByProximity: 0,
  proximityUnconfirmed: 0,
  areaRejected: 0,
  skipped: 1,
  noAreaGate: 0,
  operatorHeld: 0,
  inverted: 0,
  shorelineCompared: 1,
  shorelineDisagreed: 0,
  rejects: [{ key: 'src/x', reason: 'no body within 500 m' }],
  ...(ladder !== undefined && { ladder }),
});

const serve = (server: Partial<Server> = {}) =>
  serveOf(call, harness, { mutation: MUTATION, answer: () => answer(), ...server });
const callsTo = (fn: string) => callsToOf(call, fn);
const recordedCounts = () => recordedCountsOf(call);

/** Every count but the ladder's. */
const withoutLadder = (counts: Record<string, number>) =>
  Object.fromEntries(Object.entries(counts).filter(([n]) => !n.startsWith('ladder.')));

/** What a clean 10-lake run recorded before 8d-2 (taken from the loader at `ebaa6a746`). */
const CLEAN_TEN = {
  areaRejected: 0,
  batchesApplied: 10,
  batchesFailed: 0,
  inverted: 0,
  matchedByProximity: 0,
  noAreaGate: 0,
  operatorHeld: 0,
  proximityUnconfirmed: 0,
  shorelineCompared: 10,
  shorelineDisagreed: 0,
  skipped: 10,
  sourceLakes: 10,
  unmatched: 10,
  updated: 10,
};

describe('the depth load', () => {
  it('records the same counts and exit as before against an old deployment, and no ladder', () => {
    serve();
    loadLakeDepths([writeLakes(10), '--batch=1']);
    expect(callsTo(MUTATION)).toHaveLength(10);
    expect(recordedCounts()).toEqual(CLEAN_TEN);
    const [finish] = callsTo('importRuns:finish');
    expect(finish?.status).toBe('succeeded');
    expect(process.exitCode).toBeUndefined();
  });

  it("sums the mutation's ladder moves over its batches under core's count names", () => {
    serve({
      answer: (i) =>
        answer(i % 2 === 0 ? { cslap: 1, globathy: -1 } : { lagos_us: 2, osm_tag: -2 }),
    });
    loadLakeDepths([writeLakes(10), '--batch=1']);
    const counts = recordedCounts();
    expect(withoutLadder(counts)).toEqual(CLEAN_TEN);
    expect(counts[ladderCountName('cslap')]).toBe(5);
    expect(counts[ladderCountName('globathy')]).toBe(-5);
    expect(counts[ladderCountName('lagos_us')]).toBe(10);
    expect(counts[ladderCountName('osm_tag')]).toBe(-10);
    expect(counts[ladderCountName('operator')]).toBe(0);
    expect(Object.keys(counts).filter((n) => n.startsWith('ladder.'))).toHaveLength(
      DEPTH_SOURCES.length,
    );
  });

  it('beats once a batch, reaching Convex at most once a minute', () => {
    // Quick batches: 10 in 10 s, so no beat is due; the one report is the last batch's flush, which
    // carries the latest beat's label (the logger keeps only the newest).
    serve({ msPerBatch: 1_000 });
    loadLakeDepths([writeLakes(10), '--batch=1']);
    expect(callsTo('importRuns:progress')).toHaveLength(1);
    expect(beatLines(call).map((l) => l.text)).toEqual(['batch 9 of 10']);

    // Slow batches: each takes over a minute, so every batch's beat reaches Convex, but the last
    // (the flush the loader always sent) — and the beat says where the run is.
    call.mockReset();
    serve({ msPerBatch: 61_000 });
    loadLakeDepths([writeLakes(10), '--batch=1']);
    expect(callsTo('importRuns:progress')).toHaveLength(10);
    expect(beatLines(call).map((l) => l.text)).toEqual(
      Array.from({ length: 9 }, (_, i) => `batch ${i + 1} of 10`),
    );
    expect(recordedCounts()).toEqual(CLEAN_TEN);
  });

  it('keeps its own flush every 20 batches and beats between them', () => {
    serve({ msPerBatch: 61_000 });
    loadLakeDepths([writeLakes(40), '--batch=1']);
    // 40 batches: flushes at 20 and 40, a beat at each of the other 38.
    expect(callsTo('importRuns:progress')).toHaveLength(40);
    expect(beatLines(call)).toHaveLength(38);
    expect(beatLines(call).map((l) => l.text)).not.toContain('batch 20 of 40');
  });

  it('beats mid-run with the counts so far', () => {
    serve({ msPerBatch: 61_000 });
    loadLakeDepths([writeLakes(3), '--batch=1']);
    const [first] = callsTo('importRuns:progress');
    expect(first?.counts).toEqual(
      expect.arrayContaining([
        { name: 'updated', value: 1 },
        { name: 'batchesApplied', value: 1 },
      ]),
    );
  });

  it("never fails the load when a beat can't reach Convex", () => {
    for (const failing of ['importRuns:progress', 'runEvents:append']) {
      call.mockReset();
      serve({ msPerBatch: 61_000, failing });
      expect(() => loadLakeDepths([writeLakes(5), '--batch=1'])).not.toThrow();
      expect(callsTo(MUTATION)).toHaveLength(5);
      expect(callsTo('importRuns:finish')[0]?.status).toBe('succeeded');
      expect(process.exitCode).toBeUndefined();
    }
  });

  it('beats on a failed batch too, and still closes failed with exit 1 for a skipped batch', () => {
    serve({
      msPerBatch: 61_000,
      answer: (i) => {
        if (i === 1) throw new Error('Too many bytes read');
        return answer({ cslap: 1 });
      },
    });
    loadLakeDepths([writeLakes(3), '--batch=1']);
    expect(beatLines(call).map((l) => l.text)).toEqual(['batch 1 of 3', 'batch 2 of 3']);
    const counts = recordedCounts();
    expect(counts.batchesApplied).toBe(2);
    expect(counts.batchesFailed).toBe(1);
    expect(counts[ladderCountName('cslap')]).toBe(2);
    expect(callsTo('importRuns:finish')[0]?.status).toBe('failed');
    expect(process.exitCode).toBe(1);
  });

  it('aborts after five failed batches in a row exactly as before', () => {
    serve({
      answer: () => {
        throw new Error('down');
      },
    });
    expect(() => loadLakeDepths([writeLakes(8), '--batch=1'])).toThrow('down');
    expect(callsTo(MUTATION)).toHaveLength(5);
    expect(recordedCounts()).toEqual({
      areaRejected: 0,
      batchesApplied: 0,
      batchesFailed: 5,
      inverted: 0,
      matchedByProximity: 0,
      noAreaGate: 0,
      operatorHeld: 0,
      proximityUnconfirmed: 0,
      shorelineCompared: 0,
      shorelineDisagreed: 0,
      skipped: 0,
      unmatched: 0,
      updated: 0,
    });
    expect(callsTo('importRuns:finish')[0]?.status).toBe('failed');
  });
});

describe('the depth load, before it writes', () => {
  it('refuses a missing file and a non-dev target, writing nothing', () => {
    expect(() => loadLakeDepths([])).toThrow(new Exited(1));
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture');
    expect(() => loadLakeDepths([writeLakes(1)])).toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
  });

  it('on --prod, asks first and keeps every call on the production that answered', () => {
    serve({ tier: 'production', name: 'diligent-guanaco-965' });
    loadLakeDepths([writeLakes(16), '--prod']);
    expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: true, pinned: true });
    expect(callsTo(MUTATION)).toHaveLength(2);
  });

  it('on --prod, refuses a deployment that answers dev, writing nothing', () => {
    serve({ tier: 'dev', name: 'agile-bee-397' });
    expect(() => loadLakeDepths([writeLakes(8), '--prod'])).toThrow(new Exited(1));
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('batches by 8 unless told otherwise, and fails a batch whose answer it cannot read', () => {
    serve({ answer: (i) => (i === 0 ? { nope: 1 } : answer()) });
    loadLakeDepths([writeLakes(40), '--batch=zero']);
    expect(callsTo(MUTATION)).toHaveLength(5);
    expect(recordedCounts().batchesFailed).toBe(1);
    expect(process.exitCode).toBe(1);
  });

  it('counts a lookup too dense to read whole apart from "no body"', () => {
    serve({
      answer: () => ({
        ...answer(),
        updated: 0,
        unmatched: 0,
        skipped: 0,
        rejects: [{ key: 'src/x', reason: 'lookup partial: more listed bodies near this point' }],
      }),
    });
    loadLakeDepths([writeLakes(2), '--batch=1']);
    expect(callsTo('importRuns:finish')[0]?.coverage).toEqual(
      expect.objectContaining({
        omissions: [
          { reason: 'lookup partial: more bodies near it than one lookup reads', count: 2 },
        ],
      }),
    );
  });

  it('names every reject on the row, past the 30 it prints', () => {
    serve();
    loadLakeDepths([writeLakes(40), '--batch=1']);
    expect(callsTo('importRuns:finish')[0]?.failuresTotal).toBe(40);
  });
});
