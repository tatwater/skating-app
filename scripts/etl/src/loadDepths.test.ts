/**
 * The OSM depth-tag load's reporting (B01-8d-2): a beat per batch, and the ladder's moves summed into
 * the run's counts (fork 3 (b)). What it writes and exits with is held to what it was before: the
 * recorded counts were taken from the loader before the beats and the ladder were added.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { DEPTH_SOURCES, ladderCountName } from '@skating/core';
import { convexRun } from '@skating/run-log';
import {
  beatLines,
  callsTo,
  Exited,
  provenPath,
  recordedCounts,
  serve,
  useLoaderHarness,
} from '@skating/run-log/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOsmDepths } from './loadDepths';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const MUTATION = 'waterBodies:importDepths';
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

/** `count` tags, one a line (the loader sends 200 a batch). */
function writeTags(count: number): string {
  const path = join(harness.dir(), 'depths.ndjson');
  const lines = Array.from({ length: count }, (_, i) =>
    JSON.stringify({ source: 'osm', externalId: `way/${i}`, maxDepthM: 3 }),
  );
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

const answer = (ladder?: Record<string, number>) => ({
  updated: 150,
  unmatched: 30,
  skipped: 15,
  operatorHeld: 4,
  inverted: 1,
  ...(ladder !== undefined && { ladder }),
});

/** What a clean 1,000-tag run (five batches) recorded before 8d-2 (the loader at `ebaa6a746`). */
const CLEAN_FIVE = {
  inverted: 5,
  operatorHeld: 20,
  skipped: 75,
  tagsRead: 1000,
  unmatched: 150,
  updated: 750,
};

const withoutLadder = (counts: Record<string, number>) =>
  Object.fromEntries(Object.entries(counts).filter(([n]) => !n.startsWith('ladder.')));

describe('the OSM depth-tag load', () => {
  it('records the same counts as before against an old deployment, and no ladder', () => {
    serve(call, harness, { mutation: MUTATION, answer: () => answer() });
    loadOsmDepths([writeTags(1000)]);
    expect(callsTo(call, MUTATION)).toHaveLength(5);
    expect(recordedCounts(call)).toEqual(CLEAN_FIVE);
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('succeeded');
    expect(process.exitCode).toBeUndefined();
  });

  it("sums the mutation's ladder moves over its batches under core's count names", () => {
    serve(call, harness, {
      mutation: MUTATION,
      answer: (i) => answer(i === 0 ? { osm_tag: 150 } : { osm_tag: 140, globathy: -3 }),
    });
    loadOsmDepths([writeTags(1000)]);
    const counts = recordedCounts(call);
    expect(withoutLadder(counts)).toEqual(CLEAN_FIVE);
    expect(counts[ladderCountName('osm_tag')]).toBe(150 + 4 * 140);
    expect(counts[ladderCountName('globathy')]).toBe(-12);
    expect(counts[ladderCountName('cslap')]).toBe(0);
    expect(Object.keys(counts).filter((n) => n.startsWith('ladder.'))).toHaveLength(
      DEPTH_SOURCES.length,
    );
  });

  it('beats once a batch, reaching Convex at most once a minute', () => {
    serve(call, harness, { mutation: MUTATION, answer: () => answer(), msPerBatch: 1_000 });
    loadOsmDepths([writeTags(1000)]);
    // Five quick batches: no beat due, so nothing reaches Convex between the start and the close.
    expect(callsTo(call, 'importRuns:progress')).toHaveLength(0);

    call.mockReset();
    serve(call, harness, { mutation: MUTATION, answer: () => answer(), msPerBatch: 61_000 });
    loadOsmDepths([writeTags(1000)]);
    expect(callsTo(call, 'importRuns:progress')).toHaveLength(5);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 5',
      'batch 2 of 5',
      'batch 3 of 5',
      'batch 4 of 5',
      'batch 5 of 5',
    ]);
    expect(callsTo(call, 'importRuns:progress')[0]?.counts).toEqual(
      expect.arrayContaining([{ name: 'updated', value: 150 }]),
    );
    expect(recordedCounts(call)).toEqual(CLEAN_FIVE);
  });

  it("never fails the load when a beat can't reach Convex", () => {
    for (const failing of ['importRuns:progress', 'runEvents:append']) {
      call.mockReset();
      serve(call, harness, {
        mutation: MUTATION,
        answer: () => answer(),
        msPerBatch: 61_000,
        failing,
      });
      expect(() => loadOsmDepths([writeTags(1000)])).not.toThrow();
      expect(callsTo(call, MUTATION)).toHaveLength(5);
      expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('succeeded');
    }
  });

  it('closes failed and rethrows on a refused batch, with the counts so far, as before', () => {
    serve(call, harness, {
      mutation: MUTATION,
      answer: (i) => {
        if (i === 2) throw new Error('refused');
        return answer();
      },
    });
    expect(() => loadOsmDepths([writeTags(1000)])).toThrow('refused');
    expect(callsTo(call, MUTATION)).toHaveLength(3);
    expect(recordedCounts(call)).toEqual({
      inverted: 2,
      operatorHeld: 8,
      skipped: 30,
      unmatched: 60,
      updated: 300,
    });
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('failed');
  });
});

describe('the OSM depth-tag load, before it writes', () => {
  it('refuses a missing file and a non-dev target, writing nothing', () => {
    expect(() => loadOsmDepths([])).toThrow(new Exited(1));
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture');
    expect(() => loadOsmDepths([writeTags(1)])).toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
  });

  it('on --prod, asks first and keeps every call on the production that answered', () => {
    serve(call, harness, {
      mutation: MUTATION,
      answer: () => answer(),
      tier: 'production',
      name: 'diligent-guanaco-965',
    });
    loadOsmDepths([writeTags(1), '--prod']);
    expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: true, pinned: true });
    expect(callsTo(call, MUTATION)).toHaveLength(1);
  });

  it('on --prod, refuses a deployment that answers dev, writing nothing', () => {
    serve(call, harness, { mutation: MUTATION, answer: () => ({}), tier: 'dev' });
    expect(() => loadOsmDepths([writeTags(1), '--prod'])).toThrow(new Exited(1));
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('opens no run for an empty export', () => {
    loadOsmDepths([writeTags(0)]);
    expect(call).not.toHaveBeenCalled();
  });

  it('closes failed on an answer it cannot read', () => {
    serve(call, harness, { mutation: MUTATION, answer: () => ({ nope: 1 }) });
    expect(() => loadOsmDepths([writeTags(10), '--campaign=c1'])).toThrow(/unexpected response/);
    expect(callsTo(call, 'importRuns:start')[0]?.campaignId).toBe('c1');
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('failed');
  });
});
