/**
 * The access load's reporting (B01-8d-2): a beat per batch, in both its kinds. What it writes and
 * exits with is held to what it was before: the recorded counts were taken from the loader before
 * the beats were added.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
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
import { loadAccess } from './loadAccess';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));

const call = vi.mocked(convexRun);
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

const STAGES = [
  { stage: 'parking', kind: 'access_parking', mutation: 'accessPoints:matchAndImportParking' },
  { stage: 'put-ins', kind: 'access_put_ins', mutation: 'accessPoints:matchAndImportPutIns' },
] as const;

/** `count` rows, one a line. */
function writeRows(count: number): string {
  const path = join(harness.dir(), 'rows.ndjson');
  const lines = Array.from({ length: count }, (_, i) =>
    JSON.stringify({ externalId: `node/${i}`, drawn: false }),
  );
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

/** A batch of 8 as the mutation answers it: counts, and an itemized note. */
const answer = () => ({
  created: 5,
  updated: 2,
  noBodyNearby: 1,
  notes: [{ key: 'node/x', reason: 'no body near' }],
});

/** What a clean 40-row run (five batches of 8) recorded before 8d-2 (the loader at `ebaa6a746`). */
const CLEAN_FIVE = { created: 25, noBodyNearby: 5, read: 40, updated: 10 };

describe.each(STAGES)('the access load: $stage', ({ stage, kind, mutation }) => {
  it('records the same counts as before, under its own kind', () => {
    serve(call, harness, { mutation, answer });
    loadAccess([stage, writeRows(40)]);
    expect(callsTo(call, 'importRuns:start')[0]?.kind).toBe(kind);
    expect(callsTo(call, mutation)).toHaveLength(5);
    expect(recordedCounts(call)).toEqual(CLEAN_FIVE);
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('succeeded');
    expect(process.exitCode).toBeUndefined();
  });

  it('beats once a batch, reaching Convex at most once a minute', () => {
    serve(call, harness, { mutation, answer, msPerBatch: 1_000 });
    loadAccess([stage, writeRows(40)]);
    expect(callsTo(call, 'importRuns:progress')).toHaveLength(0);

    call.mockReset();
    serve(call, harness, { mutation, answer, msPerBatch: 61_000 });
    loadAccess([stage, writeRows(40), '--batch=10']);
    expect(callsTo(call, 'importRuns:progress')).toHaveLength(4);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 4',
      'batch 2 of 4',
      'batch 3 of 4',
      'batch 4 of 4',
    ]);
    expect(callsTo(call, 'importRuns:progress')[0]?.counts).toEqual(
      expect.arrayContaining([{ name: 'created', value: 5 }]),
    );
  });

  it("never fails the load when a beat can't reach Convex", () => {
    for (const failing of ['importRuns:progress', 'runEvents:append']) {
      call.mockReset();
      serve(call, harness, { mutation, answer, msPerBatch: 61_000, failing });
      expect(() => loadAccess([stage, writeRows(40)])).not.toThrow();
      expect(callsTo(call, mutation)).toHaveLength(5);
      expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('succeeded');
    }
  });

  it('beats past a skipped batch, and records it as before', () => {
    serve(call, harness, {
      mutation,
      msPerBatch: 61_000,
      answer: (i) => {
        if (i === 1) throw new Error('Too many bytes read');
        return answer();
      },
    });
    loadAccess([stage, writeRows(24)]);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 3',
      'batch 2 of 3',
      'batch 3 of 3',
    ]);
    expect(recordedCounts(call)).toEqual({
      created: 10,
      noBodyNearby: 2,
      read: 24,
      skippedRows: 8,
      updated: 4,
    });
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('succeeded');
  });

  it('names a row a partial lookup held back, in coverage and on the run row', () => {
    serve(call, harness, {
      mutation,
      answer: () => ({
        created: 7,
        lookupPartial: 1,
        notes: [
          { key: 'node/x', reason: 'lookup partial: more listed bodies near this point' },
          { key: 'node/y', reason: 'an operator owns this lot' },
        ],
      }),
    });
    loadAccess([stage, writeRows(16)]);
    const finish = callsTo(call, 'importRuns:finish')[0];
    expect(finish?.coverage).toEqual(
      expect.objectContaining({
        covered: 14,
        omissions: [
          { reason: 'lookup partial: more bodies near it than one lookup reads', count: 2 },
        ],
      }),
    );
    // The held-back rows on the run row, the operator's note not among them.
    expect(finish?.failuresTotal).toBe(2);
  });

  it('prints every launch it took off, and puts the ones it left on the run row', () => {
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    serve(call, harness, {
      mutation,
      answer: () => ({
        updated: 1,
        refused: 1,
        adrift: 6,
        removed: 6,
        removalHeld: 1,
        notes: [
          ...Array.from({ length: 6 }, (_, i) => ({
            key: `way/${i}`,
            reason: 'taken off the map: it is out on "Pond", reaching no shore',
          })),
          { key: 'way/kept', reason: 'left on the map though private: a report names it' },
          { key: 'node/y', reason: 'an operator owns this lot' },
        ],
      }),
    });
    loadAccess([stage, writeRows(80)]);
    const lines = said.mock.calls.map(([line]) => String(line));
    said.mockRestore();
    expect(lines.filter((l) => l.includes('taken off the map'))).toHaveLength(60);
    const finish = callsTo(call, 'importRuns:finish')[0];
    expect(finish?.failuresTotal).toBe(10);
    expect(finish?.coverage).toEqual(
      expect.objectContaining({
        omissions: [
          {
            reason: 'no launch: private, closed, the lake itself, or on an island no road leads to',
            count: 10,
          },
          { reason: 'out on the water, reaching no shore', count: 60 },
        ],
      }),
    );
  });

  it('says each launch it took off as it goes, so a load that stops has said what went', () => {
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    serve(call, harness, {
      mutation,
      answer: (i) => {
        if (i > 0) throw new Error('unwell');
        return { removed: 1, notes: [{ key: 'way/gone', reason: 'taken off the map: private' }] };
      },
    });
    expect(() => loadAccess([stage, writeRows(80)])).toThrow(Exited);
    const lines = said.mock.calls.map(([line]) => String(line));
    said.mockRestore();
    expect(lines.filter((l) => l.includes('way/gone'))).toHaveLength(1);
  });

  it('aborts after five failed batches in a row with exit 1, as before', () => {
    serve(call, harness, {
      mutation,
      answer: (i) => {
        if (i > 0) throw new Error('down');
        return answer();
      },
    });
    expect(() => loadAccess([stage, writeRows(80)])).toThrow(new Exited(1));
    expect(callsTo(call, mutation)).toHaveLength(6);
    expect(recordedCounts(call)).toEqual({
      created: 5,
      noBodyNearby: 1,
      skipped: 40,
      updated: 2,
    });
    expect(callsTo(call, 'importRuns:finish')[0]?.status).toBe('failed');
  });
});

describe('the access load, before it writes', () => {
  it('refuses a missing stage or file, and a non-dev target, writing nothing', () => {
    expect(() => loadAccess(['lots', 'x.ndjson'])).toThrow(new Exited(1));
    expect(() => loadAccess(['parking'])).toThrow(new Exited(1));
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture');
    expect(() => loadAccess(['parking', writeRows(8)])).toThrow(new Exited(1));
    expect(call).not.toHaveBeenCalled();
  });

  it('on --prod, asks first and keeps every call on the production that answered', () => {
    serve(call, harness, {
      mutation: STAGES[0].mutation,
      answer,
      tier: 'production',
      name: 'diligent-guanaco-965',
    });
    loadAccess(['parking', writeRows(16), '--prod']);
    expect(provenPath(call)).toEqual({
      askedFirst: true,
      prod: true,
      pinned: true,
      after: call.mock.calls.length - 1,
    });
    expect(callsTo(call, STAGES[0].mutation)).toHaveLength(2);
  });

  it('on --prod, refuses a deployment that answers dev, writing nothing', () => {
    serve(call, harness, {
      mutation: STAGES[0].mutation,
      answer,
      tier: 'dev',
      name: 'agile-bee-397',
    });
    expect(() => loadAccess(['parking', writeRows(8), '--prod'])).toThrow(new Exited(1));
    expect(call.mock.calls.map(([fn]) => fn)).toEqual(['deployment:current']);
  });

  it('opens no run for an empty file', () => {
    writeFileSync(join(harness.dir(), 'empty.ndjson'), '\n');
    loadAccess(['parking', join(harness.dir(), 'empty.ndjson')]);
    expect(call).not.toHaveBeenCalled();
  });

  it('skips a batch the deployment answers with nothing, and lists every note it is given', () => {
    serve(call, harness, {
      mutation: STAGES[0].mutation,
      answer: (i) =>
        i === 0 ? null : { created: 8, notes: Array(30).fill({ key: 'k', reason: 'r' }) },
    });
    loadAccess(['parking', writeRows(24)]);
    expect(recordedCounts(call)).toEqual({ created: 16, read: 24, skippedRows: 8 });
  });
});

describe('a put-ins file from before launches carried their outlines', () => {
  it('is refused before anything is called, because it would take piers off the map', () => {
    serve(call, harness, { mutation: 'accessPoints:matchAndImportPutIns', answer });
    const path = join(harness.dir(), 'old.ndjson');
    writeFileSync(path, `${JSON.stringify({ externalId: 'way/1' })}\n`);
    expect(() => loadAccess(['put-ins', path])).toThrow(Exited);
    expect(call).not.toHaveBeenCalled();
    // A parking file has no outlines to miss.
    expect(() => loadAccess(['parking', path])).not.toThrow();
  });

  it('sends the server nothing it doesn’t take', () => {
    serve(call, harness, { mutation: 'accessPoints:matchAndImportPutIns', answer });
    loadAccess(['put-ins', writeRows(1)]);
    expect(callsTo(call, 'accessPoints:matchAndImportPutIns')[0]).toEqual({
      putIns: [{ externalId: 'node/0' }],
    });
  });
});
