/**
 * The email mention counts' loader (B01-7c, GR29, L5a), driven for real over fixture lines in a temp
 * directory against a fake `@skating/run-log`: dry by default, counts only on the wire (every call's
 * arguments are held to the row's fields), a derived run that is never a campaign pass, and the prune
 * only with `--apply`. Invented names and text only — never the real inventory.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { MAX_MENTION_LOAD_ROWS, MENTION_ROW_FIELDS } from '@skating/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { fn: string; args: Record<string, unknown> };

const world = vi.hoisted(() => ({
  calls: [] as Call[],
  loggers: [] as Record<string, unknown>[],
  counts: new Map<string, number>(),
  closed: '' as string,
  isDev: true,
  refuse: false,
}));

vi.mock('@skating/run-log', async (importActual) => {
  const actual = await importActual<typeof import('@skating/run-log')>();
  class RecordingLogger {
    constructor(options: Record<string, unknown>) {
      world.loggers.push(options);
    }
    start() {}
    count(name: string, value: number) {
      world.counts.set(name, value);
    }
    beat() {}
    succeed() {
      world.closed = 'succeeded';
    }
    failed() {
      world.closed = 'failed';
    }
  }
  return {
    ...actual,
    RunLogger: RecordingLogger,
    resolveDeployment: () => ({ label: 'dev:fake', isDev: world.isDev, isProd: false }),
    convexRun: (fn: string, args: Record<string, unknown>) => {
      // The deployment says what it is before the first call: dev, or (a test's say) production.
      if (fn === 'deployment:current') return { tier: world.isDev ? 'dev' : 'production' };
      world.calls.push({ fn, args });
      if (world.refuse) throw new Error('Row 1: A row’s count isn’t a positive whole number.');
      if (fn === 'mentionCounts:importBatch') {
        return { written: (args.rows as unknown[]).length, unchanged: 0 };
      }
      if (fn === 'mentionCounts:publishLoad') return { published: true };
      if (fn === 'mentionCounts:pruneLoad') {
        return args.cursor === undefined
          ? { deleted: 2, isDone: false, cursor: 'above:' }
          : { deleted: 1, isDone: true };
      }
      throw new Error(`unexpected ${fn}`);
    },
  };
});

const PRIVATE = [
  '<fixture-id-7@example.invalid>',
  'Fixture subject line',
  'fixture evidence that must stay home',
  'Fixture Town',
];

let dir: string;
let argv: string[];
let stderr: ReturnType<typeof vi.spyOn>;
let stdout: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'load-mentions-'));
  argv = process.argv;
  world.calls = [];
  world.loggers = [];
  world.counts = new Map();
  world.closed = '';
  world.isDev = true;
  world.refuse = false;
  vi.resetModules();
  stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = undefined;
  stderr.mockRestore();
  stdout.mockRestore();
  rmSync(dir, { recursive: true, force: true });
});

function inventory(n: number): string {
  const path = join(dir, 'mentions.jsonl');
  const lines = Array.from({ length: n }, (_, i) =>
    JSON.stringify({
      message_id: PRIVATE[0],
      date: i % 2 === 0 ? '2024-01-10T12:00:00Z' : '2026-02-10T12:00:00Z',
      subject: PRIVATE[1],
      mentions: [
        { name: `Place ${i}`, state: 'VT', evidence: PRIVATE[2], town: PRIVATE[3], role: 'skated' },
      ],
    }),
  );
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

async function run(...args: string[]) {
  process.argv = ['node', 'loadMentions.ts', ...args];
  const { main } = await import('./loadMentions');
  main();
}

describe('load-mentions', () => {
  it('is dry by default: sends dry batches of counts only, and a dry prune', async () => {
    await run(inventory(1_001));
    const imports = world.calls.filter((c) => c.fn === 'mentionCounts:importBatch');
    expect(imports.map((c) => (c.args.rows as unknown[]).length)).toEqual([500, 500, 1]);
    for (const c of world.calls) {
      expect(c.args.dryRun).toBe(true);
      // Every call's arguments: the load id, the rows (each exactly the count fields), a cursor.
      expect(Object.keys(c.args).sort()).toEqual(
        c.fn === 'mentionCounts:importBatch'
          ? ['dryRun', 'loadId', 'rows']
          : ['dryRun', 'loadId', ...(c.args.cursor !== undefined ? ['cursor'] : [])].sort(),
      );
      // A dry run publishes nothing.
      expect(c.fn).not.toBe('mentionCounts:publishLoad');
      for (const row of (c.args.rows as Record<string, unknown>[] | undefined) ?? []) {
        expect(Object.keys(row).sort()).toEqual([...MENTION_ROW_FIELDS].sort());
      }
    }
    const wire = JSON.stringify(world.calls);
    for (const secret of PRIVATE) expect(wire).not.toContain(secret);
    expect(wire).not.toMatch(/2024-01-10|2026-02-10/);
    expect(world.counts.get('heldByOtherLoads')).toBe(3);
    expect(world.counts.has('pruned')).toBe(false);
    expect(world.closed).toBe('succeeded');
    // What the run row and the report say is counts only.
    const said = JSON.stringify([...world.counts, stdout.mock.calls, world.loggers]);
    for (const secret of PRIVATE) expect(said).not.toContain(secret);
    expect(stderr.mock.calls.flat().join('')).toContain('DRY RUN');
  });

  it('is a derived run by hand, never a campaign pass, and records its span', async () => {
    // The logger reads `run-corpus.sh`'s pass environment from `env`: handed none, it is never a pass.
    await run(inventory(3));
    expect(world.loggers[0]).toMatchObject({
      kind: 'mention_counts',
      scope: { pass: 'derived', complete: true },
      dryRun: true,
      env: {},
    });
    expect(world.counts.get('firstWinter')).toBe(2023);
    expect(world.counts.get('lastWinter')).toBe(2025);
    expect(world.counts.get('rows')).toBe(3);
  });

  it('with --apply, writes, publishes the whole load, then prunes every page', async () => {
    await run(inventory(4), '--apply');
    expect(world.calls.every((c) => c.args.dryRun === false)).toBe(true);
    const order = world.calls.map((c) => c.fn);
    const published = order.indexOf('mentionCounts:publishLoad');
    expect(published).toBeGreaterThan(order.lastIndexOf('mentionCounts:importBatch'));
    expect(published).toBeLessThan(order.indexOf('mentionCounts:pruneLoad'));
    expect(world.calls[published]?.args).toEqual({
      loadId: expect.any(String),
      rows: 4,
      firstWinter: 2023,
      lastWinter: 2025,
      dryRun: false,
    });
    expect(world.counts.get('published')).toBe(1);
    const prunes = world.calls.filter((c) => c.fn === 'mentionCounts:pruneLoad');
    expect(prunes.map((c) => c.args.cursor)).toEqual([undefined, 'above:']);
    expect(world.counts.get('pruned')).toBe(3);
    expect(world.counts.get('written')).toBe(4);
  });

  it('refuses a missing path and a non-dev target without --prod, sending nothing', async () => {
    await run();
    expect(process.exitCode).toBe(1);
    world.isDev = false;
    process.exitCode = undefined;
    await run(inventory(1));
    expect(process.exitCode).toBe(1);
    expect(world.calls).toEqual([]);
  });

  it.each([[], ['--apply']])(
    'refuses, before sending anything, a load too large to publish or with no dated mention (%s)',
    async (...flags) => {
      await run(inventory(MAX_MENTION_LOAD_ROWS + 1), ...flags);
      expect(process.exitCode).toBe(1);
      expect(world.calls).toEqual([]);
      expect(world.loggers).toEqual([]);
      expect(stderr.mock.calls.flat().join('')).toContain(`more than the ${MAX_MENTION_LOAD_ROWS}`);
      process.exitCode = undefined;
      const undated = join(dir, 'undated.jsonl');
      writeFileSync(undated, `${JSON.stringify({ mentions: [{ name: 'Place', state: 'VT' }] })}\n`);
      await run(undated, ...flags);
      expect(process.exitCode).toBe(1);
      expect(world.calls).toEqual([]);
    },
  );

  it('closes its row as failed when a batch is refused; an unreadable file sends nothing', async () => {
    const path = inventory(2);
    world.refuse = true;
    process.argv = ['node', 'loadMentions.ts', path];
    const { main } = await import('./loadMentions');
    expect(() => main()).toThrow('positive whole number');
    expect(world.closed).toBe('failed');
    world.calls = [];
    process.argv = ['node', 'loadMentions.ts', join(dir, 'nope.jsonl')];
    expect(() => main()).toThrow();
    expect(world.calls).toEqual([]);
  });

  it('does not run on import', async () => {
    process.argv = ['node', 'loadMentions.ts'];
    await import('./loadMentions');
    expect(world.calls).toEqual([]);
  });
});
