/**
 * **A summer aerial build, recorded** (B05-3's integration, the first of three hops): the four
 * stages' real code — select, tiles, assemble (refused, then run again) and verify (its checks
 * failing, then run again), and a pilot's select — each writing its row through the real `RunLogger`
 * (its throttle, its lines, its close), against the stage tests' stand-ins for Fly, R2 and the
 * Planetary Computer (`stageHarness`' `FakeWorld`; the walk and the scoring stood in; the assembler
 * Machine's progress, record and refusal; verify's checks through its real row hooks and close notes).
 * Every Convex call the logger makes is kept with the instant it was made (`recordingRows`) in one
 * file snapshot, `test/aerialBuildE2E/calls.json`.
 *
 * The hops after this one: `packages/convex/convex/aerialBuildE2E.test.ts` replays these calls into
 * the real Convex functions and reads the build back through Machinery's reads (its own snapshot);
 * `apps/web/.../aerial/aerialBuildE2E.test.ts` feeds those reads to the page's model. Each hop's
 * snapshot is owned by the package that writes it and read through a declared dependency, so a
 * change to what the stages write fails here until it is re-recorded (`vitest -u`), then fails the
 * next hop until that is, and so on to the page.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { NAIP_STATES, type NaipManifest, naipBuildInputsHash } from '@skating/core';
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { assemblyKeys } from './assemble/assemble';
import { archiveKey, buildManifestKey, indexKey, scratchPaths } from './keys';
import { runAssembleStage } from './stage/assembleStage';
import { runSelectStage } from './stage/selectRun';
import { runTilesStage } from './stage/tilesStage';
import { runVerifyStage } from './stage/verifyStage';
import {
  FakeWorld,
  fixtureCellsFile,
  fixtureSources,
  LOCAL,
  type Reach,
  recordingRows,
} from './stageHarness';
import { closeVerifyRow, verifyRowHooks } from './verify';

const MIN = 60_000;
const CAMPAIGN = 'naip-20261212';
const PILOT_CAMPAIGN = 'naip-pilot-20261212';
const T0 = Date.UTC(2026, 11, 12, 12, 0);

const worlds: FakeWorld[] = [];
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => {
  for (const w of worlds.splice(0)) w.dispose();
});

function must<V>(value: V | undefined | null, what = 'a value'): V {
  if (value === undefined || value === null) throw new Error(`expected ${what}`);
  return value;
}

// ── 1. The stages, for real, on one clock ────────────────────────────────────────────────────────

/** One stage run's recorded calls, and when it began and ended. */
type Recorded = { name: string; reaches: Reach[]; from: number; to: number };

/** The whole build's record: the stages in the order they ran, each with its calls. */
type Build = { runs: Recorded[]; world: FakeWorld; manifest: NaipManifest };

const clock = { t: T0 };
const at = () => clock.t;

/** A row factory on the shared clock, recording every Convex call. */
function recorder() {
  return recordingRows(at);
}

function finished(name: string, rec: ReturnType<typeof recorder>, from: number): Recorded {
  return { name, reaches: [...rec.reaches], from, to: clock.t };
}

/** Select: a walk of a few pages a state and a scoring that takes its time; the real stage. */
async function runSelect(w: FakeWorld, argv: string[]): Promise<Recorded> {
  const from = clock.t;
  const rec = recorder();
  await runSelectStage(argv, { ...w.world(), row: rec.row, now: () => new Date(clock.t) }, () =>
    fixtureSources({
      walk: async (onState, onPage) => {
        const perState: Record<string, number> = {};
        for (const item of fixtureItemsOf()) perState[item.state] = (perState[item.state] ?? 0) + 1;
        for (const [state, n] of Object.entries(perState)) {
          for (let page = 1; page <= 3; page++) {
            clock.t += 40_000;
            onPage?.(state as never, page, page * 100);
          }
          onState(state as never, n);
        }
        return {
          walkedOn: '2026-11-25',
          perState: perState as never,
          pages: {},
          items: fixtureItemsOf(),
          walked: true,
        };
      },
      score: async (targets, onScored) => {
        for (const [i] of targets.entries()) {
          clock.t += 20_000;
          onScored?.(i + 1, targets.length);
        }
        return new Map(targets.map((t) => [t.itemId, { white: 0.001, valid: 1 }]));
      },
    }),
  );
  return finished(`select ${argv.join(' ')}`, rec, from);
}

/** The fixture catalog, as select's walk returns it (read once, before the clock runs). */
let ITEMS: Awaited<ReturnType<ReturnType<typeof fixtureSources>['walk']>>['items'] | null = null;
const fixtureItemsOf = () => must(ITEMS, 'the fixture items');

/** Tiles: round 1 lands all but one over an hour and a half, round 2 the last; Fly lists Machines. */
async function runTiles(w: FakeWorld, manifest: NaipManifest): Promise<Recorded> {
  const from = clock.t;
  vi.useFakeTimers({ now: clock.t });
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const rec = recordingRows(() => Date.now());
  const base = w.world();
  const keys = manifest.workTiles.map((t) => t.key);
  const land = (key: string) => {
    const wt = must(manifest.workTiles.find((t) => t.key === key));
    w.put(`naip/build/${CAMPAIGN}/shards/${key}.done.json`, {
      version: 1,
      campaign: CAMPAIGN,
      workTile: key,
      inputHash: wt.inputHash,
      image: base.env('AERIAL_IMAGE'),
      tiles: 1,
      bytes: 1,
      packSha256: '0'.repeat(64),
      timings: {},
      cellCounts: {},
      finishedAt: '2026-12-12T00:00:00Z',
    });
  };
  const up = (live: string[]) => {
    w.machines = { assembler: false, workTiles: live };
  };
  const done = runTilesStage([CAMPAIGN], {
    ...base,
    row: rec.row,
    clock: () => Date.now(),
    now: () => new Date(Date.now()),
    launch: {
      ...base.launch,
      tiles: async (_c, _u, list) => {
        const todo = readFileSync(list, 'utf8').trim().split('\n');
        const round = Number(/round-(\d)\.txt$/.exec(list)?.[1]);
        up(todo);
        if (round === 1) {
          const lands = todo.slice(0, -1);
          for (const key of lands) {
            await sleep((90 * MIN) / lands.length);
            land(key);
            up(todo.filter((k) => !w.objects.has(`naip/build/${CAMPAIGN}/shards/${k}.done.json`)));
          }
        } else {
          await sleep(15 * MIN);
          for (const key of todo) land(key);
        }
        up([]);
        return 0;
      },
    },
  });
  await vi.advanceTimersByTimeAsync(4 * 60 * MIN);
  expect(await done).toBe(0);
  expect(keys.length).toBeGreaterThan(1);
  clock.t = Date.now();
  vi.useRealTimers();
  return finished('tiles', rec, from);
}

/** The assembler Machine's record, as it lands: realistic figures for the page's *Afterwards*. */
function assemblyRecord(manifest: NaipManifest) {
  return {
    version: 3,
    campaign: CAMPAIGN,
    pilot: null,
    startedAt: new Date(clock.t).toISOString(),
    finishedAt: new Date(clock.t + 95 * MIN).toISOString(),
    inputs: naipBuildInputsHash(manifest),
    archive: { key: archiveKey(CAMPAIGN), bytes: 262_000_000_000, sha256: 'a'.repeat(64) },
    cellIndex: { key: indexKey(CAMPAIGN), bytes: 1_200_000, gzipBytes: 300_000, sha256: 'b' },
    manifest: { key: 'm', bytes: 4096, sha256: 'c' },
    copiedFrom: null,
    copied: null,
    header: {
      addressed: 8_712_450,
      entries: 8_100_000,
      contents: 8_000_000,
      minZoom: 6,
      maxZoom: 17,
      rootBytes: 16_000,
      leafBytes: 30_000_000,
      leaves: 2100,
      dataBytes: 261_900_000_000,
    },
    perZoom: { '17': 6_500_000, '16': 1_600_000 },
    workTiles: {
      total: manifest.workTiles.length,
      cut: manifest.workTiles.length,
      copied: 0,
      empty: 0,
    },
    copiedTiles: 0,
    overviews: [],
    cells: { dated: 9168, flights: 412 },
    timings: { assembleMs: 95 * 60_000 },
    memory: { peakRssBytes: 3.1 * 2 ** 30, peakHeapBytes: 1.2 * 2 ** 30 },
  };
}

/**
 * Assemble: the laptop's real stage following a stood-in Machine that writes its progress (boot,
 * indexes, overviews, layout, then zoom beats every five minutes at 46 MB/s) and lands its record —
 * or, refusing, writes its error object and exits 1.
 */
async function runAssemble(
  w: FakeWorld,
  manifest: NaipManifest,
  how: 'assembles' | 'refuses',
): Promise<Recorded> {
  const from = clock.t;
  const rec = recorder();
  const keys = assemblyKeys(CAMPAIGN);
  const errorKey = keys.progress.replace(/progress\.json$/, 'error.json');
  let spawnedAt = 0;
  const events: { at: number; event: unknown }[] = [
    {
      at: 4,
      event: { step: 'indexes', done: manifest.workTiles.length, total: manifest.workTiles.length },
    },
    { at: 5, event: { step: 'overviews', tiles: 5000 } },
    { at: 6, event: { step: 'layout', tiles: 8_712_450, bytes: 262e9 } },
  ];
  let bytes = 0;
  for (let k = 1; k <= 19; k++) {
    bytes += 46e6 * 300;
    events.push({
      at: 6 + k * 5,
      event: { step: 'zoom', zoom: k < 4 ? 12 + k : 17, dataBytes: bytes, totalBytes: 262e9 },
    });
  }
  const end = 6 + 20 * 5;
  const base = w.world();
  const refuse = how === 'refuses';
  const tick = () => {
    const minutes = (clock.t - spawnedAt) / MIN;
    if (refuse) {
      if (minutes >= 2) {
        w.put(errorKey, {
          at: new Date(spawnedAt + 2 * MIN).toISOString(),
          message:
            'the work tiles landed under another selection than this build manifest: re-run the tiles stage, then assemble again; nothing was read or written',
          refused: true,
        });
      }
      return;
    }
    const last = events.filter((e) => e.at <= minutes).at(-1);
    if (last !== undefined) {
      w.put(keys.progress, {
        at: new Date(spawnedAt + last.at * MIN).toISOString(),
        event: last.event,
      });
    }
    if (minutes >= end) w.put(keys.record, assemblyRecord(manifest));
  };
  const run = runAssembleStage([CAMPAIGN], {
    ...base,
    row: rec.row,
    clock: () => clock.t,
    now: () => new Date(clock.t),
    sleep: async (ms) => {
      clock.t += ms;
      tick();
    },
    launch: {
      ...base.launch,
      assemble: () => {
        spawnedAt = clock.t;
        return {
          exit: () => {
            const minutes = (clock.t - spawnedAt) / MIN;
            if (refuse) return minutes >= 2 ? 1 : undefined;
            return minutes >= end + 0.5 ? 0 : undefined;
          },
          stop: () => {},
        };
      },
    },
  });
  if (refuse) await expect(run).rejects.toThrow(/another selection/);
  else await run;
  return finished(`assemble (${how})`, rec, from);
}

/**
 * Verify: the real stage frame and the real row hooks and close notes over stood-in checks (verify's
 * reads of the public archive are what's stood in), the counts check reading its work tiles slowly.
 */
async function runVerify(w: FakeWorld, how: 'passes' | 'fails'): Promise<Recorded> {
  const from = clock.t;
  const rec = recorder();
  const report = `scripts/aerial/.scratch/${CAMPAIGN}/report`;
  const code = await runVerifyStage(
    [CAMPAIGN],
    { ...w.world(), row: rec.row },
    async (_a, _p, row) => {
      const hooks = verifyRowHooks(row, () => {});
      const check = async (name: string, problems: string[], counts: Record<string, number>) => {
        clock.t += 2 * MIN;
        await hooks.onCheck({ name, problems, counts, notes: [] });
      };
      await check('archive', [], { bytes: 262e9, leaves: 2100 });
      const of = 1764;
      for (let read = 0; read <= of; read++) {
        if (read > 0) clock.t += 600;
        await hooks.onCounts({ read, of });
      }
      await check('counts', [], { addressed: 8_712_450, expected: 8_712_450, missing: 0 });
      await check('copies', [], { copiedWorkTilesRead: 0 });
      for (let read = 0; read <= 300; read++) {
        if (read > 0) clock.t += 500;
        await hooks.onSpotReads({ read, of: 300 });
      }
      await check('spot reads', [], { compared: 300 });
      await check(
        'dates',
        how === 'fails' ? ['3 tiles draw where no cell they touch is dated'] : [],
        { cells: 9168, flights: 412, undatedTiles: how === 'fails' ? 3 : 0 },
      );
      row?.count('seamsSampled', 40);
      row?.count('cellsUnder99', 2);
      clock.t += 3 * MIN;
      // The CLI's own close (`closeVerifyRow`): passed with its notes, failed with its report.
      const passes = how === 'passes';
      closeVerifyRow(
        row,
        {
          ok: passes,
          checks: passes
            ? []
            : [
                {
                  name: 'dates',
                  problems: ['3 tiles draw where no cell they touch is dated'],
                  counts: {},
                  notes: [],
                },
              ],
          context: {
            index: {
              flights: [
                { date: '2021-08-14', gsd: 0.6, state: 'VT' },
                { date: '2018-06-02', gsd: 0.6, state: 'NY' },
                { date: '2025-08-14', gsd: 0.3, state: 'ME' },
              ],
            },
          } as never,
        },
        report,
      );
      return passes ? 0 : 1;
    },
  );
  expect(code).toBe(how === 'passes' ? 0 : 1);
  return finished(`verify (${how})`, rec, from);
}

/** The whole build, recorded once: select, tiles, a refused assemble and its re-run, a verify whose checks fail, its re-run. */
async function recordBuild(): Promise<Build> {
  const w = new FakeWorld();
  worlds.push(w);
  // The fixture catalog, as select's walk will return it.
  ITEMS = (await fixtureSources().walk(() => {}, undefined as never)).items;
  clock.t = T0;
  const runs: Recorded[] = [];
  runs.push(await runSelect(w, [CAMPAIGN]));
  const manifest = must(readScratchManifest(w), 'the manifest select wrote');
  // The catalog's snapshot the walk would have written beside it (the tiles stage archives it).
  const inventory = scratchPaths(CAMPAIGN, w.scratch).inventory;
  mkdirSync(inventory, { recursive: true });
  for (const st of NAIP_STATES) writeFileSync(`${inventory}/${st.toLowerCase()}.jsonl.gz`, '');
  clock.t += 2 * MIN;
  runs.push(await runTiles(w, manifest));
  const built = must(w.json<NaipManifest>(buildManifestKey(CAMPAIGN)), 'the build manifest');
  clock.t += 3 * MIN;
  runs.push(await runAssemble(w, built, 'refuses'));
  clock.t += 20 * MIN;
  runs.push(await runAssemble(w, built, 'assembles'));
  clock.t += 4 * MIN;
  runs.push(await runVerify(w, 'fails'));
  clock.t += 30 * MIN;
  runs.push(await runVerify(w, 'passes'));
  return { runs, world: w, manifest: built };
}

function readScratchManifest(w: FakeWorld): NaipManifest | null {
  const path = scratchPaths(CAMPAIGN, w.scratch).manifest;
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as NaipManifest) : null;
}

describe('a summer aerial build, recorded through the real stages and run logger', () => {
  test('the build and a pilot: every call each stage makes, at its instant', async () => {
    const build = await recordBuild();
    expect(build.runs.map((r) => r.name)).toEqual([
      `select ${CAMPAIGN}`,
      'tiles',
      'assemble (refuses)',
      'assemble (assembles)',
      'verify (fails)',
      'verify (passes)',
    ]);
    // Each stage opened one row and closed it.
    for (const r of build.runs) {
      expect(
        r.reaches.filter((c) => c.fn === 'importRuns:start'),
        r.name,
      ).toHaveLength(1);
      expect(
        r.reaches.filter((c) => c.fn === 'importRuns:finish'),
        r.name,
      ).toHaveLength(1);
    }
    const w = new FakeWorld();
    worlds.push(w);
    w.deployment = LOCAL;
    clock.t = T0;
    const pilot = await runSelect(w, [
      PILOT_CAMPAIGN,
      '--pilot',
      'north',
      '--cells',
      fixtureCellsFile('NY'),
    ]);
    const calls = {
      campaign: CAMPAIGN,
      pilotCampaign: PILOT_CAMPAIGN,
      workTiles: build.manifest.workTiles.length,
      build: build.runs,
      pilot: [pilot],
    };
    // One call a line: a change to what a stage writes reads as the lines it changes.
    const runs = (rs: readonly Recorded[]) =>
      rs
        .map(
          (r) =>
            `{"name":${JSON.stringify(r.name)},"from":${r.from},"to":${r.to},"reaches":[\n${r.reaches
              .map((c) => JSON.stringify(c))
              .join(',\n')}\n]}`,
        )
        .join(',\n');
    const text = `{"campaign":${JSON.stringify(calls.campaign)},"pilotCampaign":${JSON.stringify(
      calls.pilotCampaign,
    )},"workTiles":${calls.workTiles},\n"build":[\n${runs(calls.build)}\n],\n"pilot":[\n${runs(
      calls.pilot,
    )}\n]}\n`;
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(calls)));
    await expect(text).toMatchFileSnapshot('../test/aerialBuildE2E/calls.json');
  }, 120_000);
});
