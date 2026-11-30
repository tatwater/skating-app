/**
 * **A healthy stage never goes longer than its shared gap without a beat, in any phase** (B05-3,
 * G-12, D366). The console judges each aerial kind by core's `RUN_QUIET_MS` — late at 2×, stalled at
 * 10× — and each entry is a constant the stage's beats import (`AERIAL_SELECT_QUIET_MS`,
 * `AERIAL_TILES_BEAT_MS`, `AERIAL_ASSEMBLE_QUIET_MS`). So each stage is driven here at region scale
 * on a test's clock (fake timers, or a clock its stand-ins move — never a real wait), through the
 * real `RunLogger` (its once-a-minute throttle, its never-after-close), and the longest gap between
 * two calls that stamp the row's `progressAt` — the quiet the console reads — is held to the
 * stage's constant. Each phase is in it: select's walk (a page that times out three times), its
 * long single steps and its scoring; tiles' wait for an earlier run's Machines, a five-hour round, a
 * retry round that lands fewer than 25, a slow tail, slow and failed reads, a Fly listing that fails;
 * the assembler's silent start and its zoom beats, relayed; verify's counts check. (Select's is
 * `selectBeats.test.ts`, which stands its long synchronous steps in by module.)
 *
 * And the record around the beats: what each carries (`AERIAL_COUNTS`' names), the refused note on a
 * refusal after the row opened (and on nothing else), and that a beat is bookkeeping a refusal may
 * follow (G-15) while nothing else is written.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AERIAL_ASSEMBLE_QUIET_MS,
  AERIAL_ASSEMBLER_BEAT_MS,
  AERIAL_COUNTS,
  AERIAL_REFUSED_NOTE,
  AERIAL_TILES_BEAT_MS,
  AERIAL_VERIFY_BEAT_EVERY,
  aerialFlownOf,
  aerialReportOf,
  NAIP_STATES,
  type NaipCellIndex,
  type NaipManifest,
  naipBuildInputsHash,
} from '@skating/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type AssembleProgress, assemble, assemblyKeys } from './assemble/assemble';
import { fileStore, fileUploads, type ObjectStore } from './assemble/stores';
import { hashRenderer, writeSyntheticBuild } from './assemble/synthetic';
import { timedFetch, walkCatalog } from './catalog';
import { buildManifestKey, scratchPaths } from './keys';
import { StageRefusal } from './refusals';
import { ScoreCache, scoreFrames, THUMBNAIL_TIMEOUT_MS } from './score';
import { offSeasonNotes } from './selectStage';
import { runAssembleStage } from './stage/assembleStage';
import { runSelectStage } from './stage/selectRun';
import { runTilesStage, tilesBeatLabel } from './stage/tilesStage';
import { runVerifyStage } from './stage/verifyStage';
import {
  doneRecord,
  FakeWorld,
  FIXTURE_WALK,
  fixtureCellsFile,
  fixtureManifest,
  fixtureSources,
  maxGap,
  type Reach,
  recordingRows,
} from './stageHarness';
import { ROUND_BEAT_MS } from './tiles';
import {
  COPIES_BEAT_EVERY,
  closeVerifyRow,
  verifyBuild,
  verifyCloseNotes,
  verifyRowHooks,
} from './verify';

const CAMPAIGN = 'naip-20261212';
const MIN = 60_000;
const HOUR = 60 * MIN;

const worlds: FakeWorld[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const w of worlds.splice(0)) w.dispose();
});
function fresh(): FakeWorld {
  const w = new FakeWorld();
  worlds.push(w);
  return w;
}

/** The counts the row carried, by name, from its last progress and finish. */
function countsOf(reaches: readonly Reach[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of reaches) {
    for (const c of (r.args.counts as { name: string; value: number }[] | undefined) ?? []) {
      out.set(c.name, c.value);
    }
  }
  return out;
}

/** The finish call's arguments. */
const finishOf = (reaches: readonly Reach[]) =>
  reaches.find((r) => r.fn === 'importRuns:finish')?.args as
    | { status: string; error?: string; notes?: string[] }
    | undefined;

// ── Tiles ─────────────────────────────────────────────────────────────────────────────────────────

describe('the tiles stage beats at least every AERIAL_TILES_BEAT_MS, in every phase', () => {
  test('a region-scale build: the wait for an earlier run, a five-hour round, a retry round, a slow tail', async () => {
    vi.useFakeTimers();
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const w = fresh();
    const m = await fixtureManifest();
    const paths = scratchPaths(CAMPAIGN, w.scratch);
    mkdirSync(paths.dir, { recursive: true });
    writeFileSync(paths.manifest, `${JSON.stringify(m)}\n`);
    const keys = m.workTiles.map((t) => t.key);
    expect(keys.length).toBeGreaterThan(3);
    const rec = recordingRows(() => Date.now());
    const base = w.world();
    // An earlier run's seven Machines are still up when the stage starts.
    const earlier = Array.from({ length: 7 }, (_, i) => `11/9/${i}`);
    w.machines = { assembler: false, workTiles: earlier };
    let lists = 0;
    let reads = 0;
    let drains = 0;
    const land = (key: string) => {
      const wt = m.workTiles.find((t) => t.key === key) as NaipManifest['workTiles'][number];
      w.put(
        `naip/build/${CAMPAIGN}/shards/${key}.done.json`,
        doneRecord(CAMPAIGN, key, wt.inputHash),
      );
    };
    const up = (live: string[]) => {
      w.machines = { assembler: false, workTiles: live };
    };
    const done = runTilesStage([CAMPAIGN], {
      ...base,
      row: rec.row,
      clock: () => Date.now(),
      fly: {
        // Fly's listing takes seconds; the tenth fails (`spawn.sh status` exited 1).
        live: async (c) => {
          lists++;
          await sleep(5_000);
          if (lists === 10) throw new Error('spawn.sh status exited 1');
          return base.fly.live(c);
        },
      },
      bucket: (t) => {
        const b = base.bucket(t);
        return {
          ...b,
          // A listing-and-copy of every done record: a minute; two of two and a half, each answering
          // half a minute after its beat said it was slow (a beat of its own, which must reach the
          // row, or the next slow one's beat at its deadline is a gap too long); one that fails.
          doneRecords: async (prefix) => {
            reads++;
            await sleep(reads === 5 || reads === 6 ? 2.5 * MIN : MIN);
            if (reads === 8) throw new Error('rclone copy exited 1');
            return b.doneRecords(prefix);
          },
        };
      },
      launch: {
        ...base.launch,
        // Round 0's wait: the earlier run's Machines take 90 minutes to finish.
        drain: async () => {
          drains++;
          if (drains === 1) {
            await sleep(90 * MIN);
            up([]);
          }
          return 0;
        },
        tiles: async (_c, _u, list) => {
          const round = Number(/round-(\d)\.txt$/.exec(list)?.[1]);
          const todo = readFileSync(list, 'utf8').trim().split('\n');
          up(todo);
          if (round === 1) {
            // Five hours: all but the last two land, evenly; those two fail.
            const lands = todo.slice(0, -2);
            for (const key of lands) {
              await sleep((5 * HOUR) / lands.length);
              land(key);
              up(
                todo.filter((k) => !w.objects.has(`naip/build/${CAMPAIGN}/shards/${k}.done.json`)),
              );
            }
          } else if (round === 2) {
            // A retry round of two: one lands at 35 minutes (fewer than 25), the other fails again.
            await sleep(35 * MIN);
            land(todo[0] as string);
            await sleep(5 * MIN);
          } else {
            // The slow tail: the last one takes 65 minutes.
            await sleep(65 * MIN);
            land(todo[0] as string);
          }
          up([]);
          return 0;
        },
      },
    });
    await vi.advanceTimersByTimeAsync(10 * HOUR);
    expect(await done).toBe(0);

    const stamps = rec.stamps();
    expect(stamps.at(-1) as number).toBeGreaterThan((stamps[0] as number) + 8 * HOUR);
    expect(maxGap(stamps)).toBeLessThanOrEqual(AERIAL_TILES_BEAT_MS);
    expect(ROUND_BEAT_MS).toBe(AERIAL_TILES_BEAT_MS);
    expect(rec.afterClose()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    // What the beats carried, in the live tail and the counts.
    const lines = rec.lines();
    expect(lines).toContain('Waiting for 7 Machines from an earlier run to finish');
    expect(lines.some((l) => /^Round 1 · \d+ of \d+ landed · \d+ Machines? up$/.test(l))).toBe(
      true,
    );
    expect(lines.some((l) => /^Round 2 · \d+ of \d+ landed · \d+ Machines? up$/.test(l))).toBe(
      true,
    );
    expect(lines.some((l) => /^Round 1 · couldn't read the bucket this time/.test(l))).toBe(true);
    expect(lines.some((l) => /^Round 3 · /.test(l))).toBe(true);
    const counts = countsOf(rec.reaches);
    expect(counts.get(AERIAL_COUNTS.round)).toBe(3);
    expect(counts.get(AERIAL_COUNTS.rounds)).toBe(3);
    expect(counts.get(AERIAL_COUNTS.landed)).toBe(keys.length);
    expect(counts.get(AERIAL_COUNTS.outstanding)).toBe(0);
    expect(counts.has(AERIAL_COUNTS.machinesUp)).toBe(true);
    // `machinesUpAt` rides only with a count Fly's listing gave, at the laptop's clock then — so
    // after the tenth listing failed the heartbeat moved on while the count's time stayed put.
    let upAt: number | null = null;
    let stale = false;
    for (const r of rec.reaches) {
      const sent = (r.args.counts as { name: string; value: number }[] | undefined) ?? [];
      const at = sent.find((c) => c.name === AERIAL_COUNTS.machinesUpAt);
      if (at !== undefined) {
        expect(sent.some((c) => c.name === AERIAL_COUNTS.machinesUp)).toBe(true);
        expect(at.value).toBeLessThanOrEqual(r.at);
        upAt = at.value;
      }
      if (r.fn === 'importRuns:progress' && upAt !== null && r.at - upAt >= AERIAL_TILES_BEAT_MS) {
        stale = true;
      }
    }
    expect(upAt).not.toBeNull();
    expect(stale).toBe(true);
    expect(finishOf(rec.reaches)?.status).toBe('succeeded');
  });

  test("a tick's words", () => {
    // The label never reads the count's time.
    const at = (b: object) =>
      tilesBeatLabel({ machinesUpAt: null, ...b } as Parameters<typeof tilesBeatLabel>[0], 1764);
    expect(at({ phase: 'round', round: 1, landed: 1204, outstanding: 560, machinesUp: 23 })).toBe(
      'Round 1 · 1,204 of 1,764 landed · 23 Machines up',
    );
    expect(at({ phase: 'round', round: 2, landed: 1750, outstanding: 14, machinesUp: null })).toBe(
      'Round 2 · 1,750 of 1,764 landed',
    );
    expect(at({ phase: 'unread', round: 1, why: 'failed', machinesUp: 1 })).toBe(
      "Round 1 · couldn't read the bucket this time · 1 Machine up",
    );
    expect(at({ phase: 'unread', round: 1, why: 'slow', machinesUp: null })).toBe(
      'Round 1 · still reading the bucket',
    );
    expect(at({ phase: 'waiting', round: 0, machinesUp: 1 })).toBe(
      'Waiting for 1 Machine from an earlier run to finish',
    );
    expect(at({ phase: 'waiting', round: 0, machinesUp: null })).toBe(
      "Waiting for an earlier run's Machines to finish",
    );
    // After a round, the Machines waited on are that round's own (its drain gave up).
    expect(at({ phase: 'waiting', round: 2, machinesUp: 4 })).toBe(
      'Round 2 · waiting for 4 Machines still up to finish',
    );
    expect(at({ phase: 'waiting', round: 2, machinesUp: null })).toBe(
      'Round 2 · waiting for its Machines to finish',
    );
  });
});

// ── Select ────────────────────────────────────────────────────────────────────────────────────────

describe('the select stage’s record', () => {
  test("a pilot's label names its pilot, so its build page can print its commands", async () => {
    const w = fresh();
    w.deployment = { label: 'local:local-skating', isDev: false, isProd: false } as never;
    const labels: string[] = [];
    await runSelectStage(
      ['naip-pilot-20261212', '--pilot', 'champlain', '--cells', fixtureCellsFile('NY')],
      {
        ...w.world(),
        row: (o) => {
          labels.push(o.label);
          return w.world().row(o);
        },
      },
      () => fixtureSources(),
    );
    expect(labels).toEqual([
      'Summer aerial: the frame rule over the NAIP catalog (pilot champlain)',
    ]);
  });

  test('the off-season notes, one per why, none for a why with no cell', () => {
    expect(offSeasonNotes({ offSeasonCells: [] })).toEqual([]);
    expect(
      offSeasonNotes({
        offSeasonCells: [
          { key: '4407004ne', why: 'noLeafOn' },
          { key: '4407020se', why: 'noLeafOn' },
        ],
      }),
    ).toEqual(['off-season noLeafOn: 4407004ne, 4407020se']);
  });
});

describe('the walk and the thumbnails answer within their timeouts', () => {
  test('a catalog request that hangs, or whose body stops, is a failed attempt; one that answers passes', async () => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => {});
    const hung = timedFetch(() => never, 1_000);
    const a = hung('u').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await a).toMatch(/didn't answer within 1 s/);
    const stalled = timedFetch(
      async () => ({ ok: true, status: 200, statusText: 'OK', json: () => never }),
      1_000,
    );
    const b = stalled('u').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await b).toMatch(/didn't answer/);
    const ok = await timedFetch(
      async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ a: 1 }) }),
      1_000,
    )('u');
    expect(await ok.json()).toEqual({ a: 1 });
    const bad = await timedFetch(
      async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => {
          throw new Error('not JSON');
        },
      }),
      1_000,
    )('u');
    await expect(bad.json()).rejects.toThrow('not JSON');
    const refused = await timedFetch(
      async () => ({ ok: false, status: 503, statusText: 'busy', json: async () => 'later' }),
      1_000,
    )('u');
    expect([refused.ok, refused.status, await refused.json()]).toEqual([false, 503, 'later']);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('the walk hands each page to onPage, state by state, and retries a request that timed out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aerial-walk-'));
    try {
      const pages: string[] = [];
      let calls = 0;
      const snapshot = await walkCatalog({
        inventoryDir: dir,
        pageTimeoutMs: 20,
        walk: { sleep: async () => {} },
        // Each state's first request hangs once; the retry answers with one page.
        fetchFn: async () => {
          calls++;
          if (calls % 2 === 1) return new Promise<never>(() => {});
          return {
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ features: [], links: [] }),
          };
        },
        onPage: (state, page) => pages.push(`${state} ${page}`),
      });
      expect(pages).toEqual(NAIP_STATES.map((s) => `${s} 1`));
      expect(calls).toBe(2 * NAIP_STATES.length);
      expect(snapshot.walked).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('a thumbnail read that hangs is unreadable this time, never cached', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aerial-thumbs-'));
    try {
      const unreadable = new Set<string>();
      const cache = new ScoreCache(join(dir, 'scores.json'));
      const scores = await scoreFrames([{ itemId: 'hung', thumbnail: 'https://x/hung.jpg' }], {
        fetchBlob: () => new Promise<never>(() => {}),
        decode: async () => {},
        thumbsDir: join(dir, 'thumbs'),
        cache,
        unreadable,
        timeoutMs: 20,
      });
      expect(scores.get('hung')).toBeNull();
      expect([...unreadable]).toEqual(['hung']);
      expect(cache.size).toBe(0);
      expect(THUMBNAIL_TIMEOUT_MS).toBe(MIN);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ── Refusals after the row opened, and the beats before them ──────────────────────────────────────

describe('a refusal after the row opened closes it marked refused; a beat before it is bookkeeping', () => {
  test("select's refusal after the walk: beats, then the failed close with the refused note, nothing else", async () => {
    const w = fresh();
    const before = w.snapshot();
    // The committed foliage list, on a walk it wasn't made from: refused after the walk.
    const e = await runSelectStage([CAMPAIGN], w.world(), () =>
      fixtureSources({ foliageWalk: { ...FIXTURE_WALK, items: 1 } }),
    ).catch((x: unknown) => x);
    expect((e as StageRefusal).id).toBe('select.foliageWalk');
    expect(w.beats().some((b) => b.startsWith('Walking the catalog'))).toBe(true);
    expect(w.rowCalls()).toEqual(['row.start', 'row.failed']);
    expect(w.writesBeyondRefusal()).toEqual([]);
    expect(w.failedNotes).toEqual([[AERIAL_REFUSED_NOTE]]);
    expect(w.snapshot()).toBe(before);
  });

  test("verify's: a check that throws a refusal is marked; a dry run, which has no row, writes nothing", async () => {
    const w = fresh();
    const refusal = new StageRefusal('published.otherInputs', 'other inputs');
    await expect(
      runVerifyStage([CAMPAIGN], w.world(), async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(w.rowCalls()).toEqual(['row.start', 'row.failed']);
    expect(w.failedNotes).toEqual([[AERIAL_REFUSED_NOTE]]);
    const dry = fresh();
    await expect(
      runVerifyStage([CAMPAIGN, '--dry-run'], dry.world(), async () => {
        throw new Error('rclone serve http never answered');
      }),
    ).rejects.toThrow('never answered');
    expect(dry.writes).toEqual([]);
  });

  test("the assembler's relayed refusal is marked; a failure, or the Machine's own failure, is not", async () => {
    const landed = async (w: FakeWorld) => {
      const m = await fixtureManifest();
      w.put(buildManifestKey(CAMPAIGN), m);
      for (const wt of m.workTiles) {
        w.put(
          `naip/build/${CAMPAIGN}/shards/${wt.key}.done.json`,
          doneRecord(CAMPAIGN, wt.key, wt.inputHash),
        );
      }
    };
    const errorKey = assemblyKeys(CAMPAIGN).progress.replace(/progress\.json$/, 'error.json');
    const refused = fresh();
    await landed(refused);
    refused.onAssemble = () => {
      refused.put(errorKey, { at: 'now', refused: true, message: 'an incomplete set' });
      return 0;
    };
    const e = await runAssembleStage([CAMPAIGN], refused.world()).catch((x: unknown) => x);
    expect((e as StageRefusal).id).toBe('assemble.machine');
    expect(refused.failedNotes).toEqual([[AERIAL_REFUSED_NOTE]]);

    const failed = fresh();
    await landed(failed);
    failed.onAssemble = () => {
      failed.put(errorKey, { at: 'now', refused: false, message: 'no progress for 20 minutes' });
      return 0;
    };
    await expect(runAssembleStage([CAMPAIGN], failed.world())).rejects.toThrow(/20 minutes/);
    expect(failed.failedNotes).toEqual([undefined]);

    const exited = fresh();
    await landed(exited);
    exited.onAssemble = () => 3;
    await expect(runAssembleStage([CAMPAIGN], exited.world())).rejects.toThrow(/stopped waiting/);
    expect(exited.failedNotes).toEqual([undefined]);
  });
});

// ── Assemble ──────────────────────────────────────────────────────────────────────────────────────

describe("the assemble stage relays the Machine's beat within AERIAL_ASSEMBLE_QUIET_MS", () => {
  /** The Machine's events at the times it writes them (minutes after the spawn), and its record. */
  function machine(m: NaipManifest, mbps = 46) {
    const events: { at: number; event: AssembleProgress }[] = [];
    // Boot, the index reads and the checks: silent until it has decided (six minutes).
    events.push({ at: 6, event: { step: 'indexes', done: 1764, total: 1764 } });
    events.push({ at: 7, event: { step: 'overviews', tiles: 5000 } });
    events.push({ at: 8, event: { step: 'layout', tiles: 8_700_000, bytes: 262e9 } });
    // Then the zooms: the shallow ones in a minute, the deepest beating every five minutes.
    let bytes = 0;
    for (let z = 7; z <= 16; z++) {
      bytes += 1e9;
      events.push({
        at: 8 + (z - 6) * 0.1,
        event: { step: 'zoom', zoom: z, dataBytes: bytes, totalBytes: 262e9 },
      });
    }
    for (let k = 1; k <= 18; k++) {
      bytes += (mbps * 1e6 * AERIAL_ASSEMBLER_BEAT_MS) / 1000;
      events.push({
        at: 9 + (k * AERIAL_ASSEMBLER_BEAT_MS) / MIN,
        event: { step: 'zoom', zoom: 17, dataBytes: bytes, totalBytes: 262e9 },
      });
    }
    const end = 9 + (19 * AERIAL_ASSEMBLER_BEAT_MS) / MIN;
    events.push({ at: end, event: { step: 'published', archiveBytes: 262e9 } });
    const record = {
      version: 3,
      campaign: CAMPAIGN,
      inputs: naipBuildInputsHash(m),
      finishedAt: 'x',
      archive: { key: 'a', bytes: 262e9 },
      cellIndex: { key: 'i', bytes: 1, gzipBytes: 1 },
      manifest: { bytes: 1 },
      header: {},
      workTiles: {},
      overviews: [],
      cells: {},
      timings: {},
      memory: { peakRssBytes: 0 },
      perZoom: {},
    };
    return { events, end: end + 0.5, record };
  }

  test('a region-scale assembly: the silent start, the zooms, the deepest zoom at its five-minute beat', async () => {
    const w = fresh();
    const m = await fixtureManifest();
    w.put(buildManifestKey(CAMPAIGN), m);
    for (const wt of m.workTiles) {
      w.put(
        `naip/build/${CAMPAIGN}/shards/${wt.key}.done.json`,
        doneRecord(CAMPAIGN, wt.key, wt.inputHash),
      );
    }
    const clock = { t: Date.parse('2026-12-12T12:00:00Z') };
    const rec = recordingRows(() => clock.t);
    const keys = assemblyKeys(CAMPAIGN);
    let spawnedAt = 0;
    const plan = machine(m);
    const run = (now: number) => {
      const minutes = (now - spawnedAt) / MIN;
      const due = plan.events.filter((e) => e.at <= minutes);
      const last = due.at(-1);
      if (last !== undefined) {
        // The Machine's clock: the event's own time.
        w.put(keys.progress, {
          at: new Date(spawnedAt + last.at * MIN).toISOString(),
          event: last.event,
        });
      }
      if (minutes >= plan.end) w.put(keys.record, plan.record);
    };
    const base = w.world();
    await runAssembleStage([CAMPAIGN], {
      ...base,
      row: rec.row,
      clock: () => clock.t,
      now: () => new Date(clock.t),
      sleep: async (ms) => {
        clock.t += ms;
        run(clock.t);
      },
      launch: {
        ...base.launch,
        assemble: () => {
          spawnedAt = clock.t;
          return {
            exit: () => ((clock.t - spawnedAt) / MIN >= plan.end ? 0 : undefined),
            stop: () => {},
          };
        },
      },
    });
    const stamps = rec.stamps();
    expect((stamps.at(-1) as number) - (stamps[0] as number)).toBeGreaterThan(90 * MIN);
    expect(maxGap(stamps)).toBeLessThanOrEqual(AERIAL_ASSEMBLE_QUIET_MS);
    expect(2 * AERIAL_ASSEMBLER_BEAT_MS).toBeLessThanOrEqual(AERIAL_ASSEMBLE_QUIET_MS);
    expect(rec.afterClose()).toEqual([]);
    // The rate, once two zoom beats five or more minutes apart are in: the Machine's 46 MB/s.
    const rates = rec.reaches
      .flatMap((r) => (r.args.counts as { name: string; value: number }[] | undefined) ?? [])
      .filter((c) => c.name === AERIAL_COUNTS.writeMBps)
      .map((c) => c.value);
    expect(rates.length).toBeGreaterThan(5);
    expect(rates.at(-1)).toBeCloseTo(46, 0);
    expect(finishOf(rec.reaches)?.status).toBe('succeeded');
  });
});

describe('the write rate the assemble stage writes', () => {
  /** Follow a list of zoom beats (minutes on the Machine's clock, bytes) and return the rates sent. */
  async function ratesOf(beats: [number, number][]): Promise<number[]> {
    const { followAssembly } = await import('./assemble/orchestrate');
    const sent: number[] = [];
    let i = 0;
    let t = 0;
    await followAssembly({
      readRecord: async () => (i > beats.length ? ({ version: 3 } as never) : null),
      readProgress: async () => {
        const b = beats[i++];
        if (b === undefined) return null;
        return {
          at: new Date(Date.UTC(2026, 11, 12) + b[0] * MIN).toISOString(),
          event: { step: 'zoom', zoom: 17, dataBytes: b[1], totalBytes: 1e12 },
        };
      },
      machineDone: async () => false,
      logger: {
        count: (name, value) => {
          if (name === 'writeMBps') sent.push(value);
        },
        flush: () => {},
      },
      sleep: async (ms) => {
        t += ms;
      },
      now: () => t,
    });
    return sent;
  }

  test('from the newest three since a restart, at least two spanning five minutes; none before', async () => {
    // Two beats four minutes apart: no rate; a third makes the span: 50 MB/s.
    expect(
      await ratesOf([
        [0, 0],
        [4, 12e9],
        [6, 18e9],
      ]),
    ).toEqual([50]);
    // A restart (bytes going back): nothing from across it, until two beats after it span five.
    expect(
      await ratesOf([
        [0, 0],
        [5, 15e9],
        [6, 1e9],
        [8, 7e9],
        [11, 16e9],
      ]),
    ).toEqual([50, 50]);
  });
});

// ── Verify ────────────────────────────────────────────────────────────────────────────────────────

describe('verify beats within AERIAL_ASSEMBLE_QUIET_MS through its counts check', () => {
  const PILOT_CAMPAIGN = 'naip-pilot-20261212';
  const PILOT = 'champlain';
  // Sixty work tiles: twelve by five.
  const WORK = Array.from({ length: 60 }, (_, i) => ({
    z: 11,
    x: 600 + (i % 12),
    y: 730 + Math.floor(i / 12),
  }));

  test('sixty work tiles, each read slowly: a beat every 25 and at the last, the gap held; the close’s notes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aerial-verify-beats-'));
    try {
      const build = await writeSyntheticBuild(root, {
        campaign: PILOT_CAMPAIGN,
        pilot: PILOT,
        workTiles: WORK,
        tiles: { meanBytes: 48, dupEvery: 17, density: (z: number) => (z <= 12 ? 1 : 0.002) },
      });
      const upload = fileUploads(root);
      await assemble(build.manifest, {
        store: fileStore(root),
        upload: (k) => upload(k),
        renderer: hashRenderer,
      });
      const clock = { t: Date.parse('2026-12-12T12:00:00Z') };
      const rec = recordingRows(() => clock.t);
      const row = rec.row({
        kind: 'aerial_assemble',
        label: `verify ${PILOT_CAMPAIGN} (pilot ${PILOT})`,
        campaignId: PILOT_CAMPAIGN,
        target: { label: 'local:x', isDev: false, isProd: false } as never,
      });
      // The private bucket from a laptop: ten seconds a read, so the counts check alone takes
      // 60 × 2 reads × 10 s = 20 minutes — the region's 15–25.
      const slow = (store: ObjectStore): ObjectStore => ({
        ...store,
        get: async (key) => {
          clock.t += 10_000;
          return store.get(key);
        },
      });
      const said: string[] = [];
      const counts: number[] = [];
      const spots: number[] = [];
      row.start();
      const hooks = verifyRowHooks(row, (line) => said.push(line));
      const outcome = await verifyBuild(PILOT_CAMPAIGN, PILOT, {
        published: fileStore(root),
        build: slow(fileStore(root)),
        cellsIn: () => [],
        parseIndex: (json: unknown) => json as NaipCellIndex,
        spotReads: 10,
        ...hooks,
        onCounts: (p) => {
          counts.push(p.read);
          return hooks.onCounts(p);
        },
        onSpotReads: (p) => {
          spots.push(p.read);
          return hooks.onSpotReads(p);
        },
      });
      const index = outcome.context?.index ?? null;
      row.succeed(verifyCloseNotes('/scratch/report', index));
      const stamps = rec.stamps();
      expect((stamps.at(-1) as number) - (stamps[0] as number)).toBeGreaterThan(19 * MIN);
      expect(maxGap(stamps)).toBeLessThanOrEqual(AERIAL_ASSEMBLE_QUIET_MS);
      expect(counts).toEqual(Array.from({ length: 61 }, (_, i) => i));
      // Every sampled tile is counted, from 0 before the first to the sample's size after the last.
      expect(spots[0]).toBe(0);
      expect(spots).toEqual(Array.from({ length: spots.length }, (_, i) => i));
      expect(said.filter((l) => /^\[verify\] counts: \d+ of/.test(l))).toEqual([
        '[verify] counts: 25 of 60 work tiles read',
        '[verify] counts: 50 of 60 work tiles read',
        '[verify] counts: 60 of 60 work tiles read',
      ]);
      expect(COPIES_BEAT_EVERY).toBe(AERIAL_VERIFY_BEAT_EVERY);
      const sent = countsOf(rec.reaches);
      expect(sent.get(AERIAL_COUNTS.countsWorkTiles)).toBe(60);
      expect(sent.get(AERIAL_COUNTS.countsWorkTilesRead)).toBe(60);
      const notes = finishOf(rec.reaches)?.notes;
      expect(aerialReportOf(notes)).toBe('/scratch/report');
      if (index !== null) {
        const days = index.flights.map((f) => f.date).sort();
        expect(aerialFlownOf(notes)).toEqual({ first: days[0], last: days.at(-1) });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("the hooks' words and counts, without a row; the close's notes from an index", () => {
    const said: string[] = [];
    const hooks = verifyRowHooks(null, (l) => said.push(l));
    hooks.onCheck({ name: 'spot reads', problems: ['x'], counts: { compared: 3 }, notes: [] });
    hooks.onCopies({ read: 24, of: 30, bytes: 2 ** 30 });
    hooks.onCopies({ read: 25, of: 30, bytes: 2 ** 30 });
    hooks.onCounts({ read: 0, of: 30 });
    hooks.onCounts({ read: 30, of: 30 });
    expect(said).toEqual([
      '[verify] spot reads: 1 problems',
      '[verify] copies: 25 of 30 copied work tiles read back, 1.0 GiB',
      '[verify] counts: 30 of 30 work tiles read',
    ]);
    const index = {
      version: 1,
      archive: 'a',
      cells: {},
      flights: [
        { date: '2021-08-14', gsd: 0.6, state: 'VT' },
        { date: '2018-06-02', gsd: 0.6, state: 'NY' },
        { date: '2025-07-01', gsd: 0.3, state: 'ME' },
      ],
    } as unknown as NaipCellIndex;
    expect(verifyCloseNotes('/r', index)).toEqual(['report /r', 'flown 2018-06-02 to 2025-07-01']);
    expect(verifyCloseNotes('/r', null)).toEqual(['report /r']);
  });

  test('a failed verify closes with its report, a passed one with its notes, a dry run with nothing', () => {
    const closes: unknown[] = [];
    const row = {
      succeed: (notes?: string[]) => closes.push({ succeed: notes }),
      failed: (e: unknown, notes?: string[]) =>
        closes.push({ failed: (e as Error).message, notes }),
    };
    const problems = (name: string, ...p: string[]) => ({
      name,
      problems: p,
      counts: {},
      notes: [],
    });
    closeVerifyRow(
      row,
      {
        ok: false,
        checks: [
          problems('archive'),
          problems('dates', 'a', 'b'),
          problems('pmtiles show', 'c', 'd'),
        ],
        context: null,
      },
      '/r',
    );
    closeVerifyRow(row, { ok: true, checks: [], context: null }, '/r');
    closeVerifyRow(null, { ok: false, checks: [], context: null }, '/r');
    expect(closes).toEqual([
      { failed: 'a; b; c', notes: ['report /r'] },
      { succeed: ['report /r'] },
    ]);
  });

  test('the spot reads beat every 25 tiles and at the last, never before the first', () => {
    const calls: string[] = [];
    const hooks = verifyRowHooks(
      { count: (n, v) => calls.push(`${n}=${v}`), flush: () => calls.push('flush') },
      () => {},
    );
    for (let read = 0; read <= 60; read++) hooks.onSpotReads({ read, of: 60 });
    expect(calls).toEqual([
      'spotReadsRead=25',
      'flush',
      'spotReadsRead=50',
      'flush',
      'spotReadsRead=60',
      'flush',
    ]);
  });
});
