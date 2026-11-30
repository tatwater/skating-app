/**
 * **A healthy select never goes longer than `AERIAL_SELECT_QUIET_MS` without a beat** (B05-3, G-12):
 * `beats.test.ts`' invariant for the select stage, on a test's clock through the real `RunLogger`.
 *
 * Select's long steps are synchronous — the rule over the whole catalog, its invariant check, the
 * manifest, the contact sheet — so no timer can stand in for them. Each is stood in here by its own
 * module function, which moves the clock by the step's time as it runs: so the time passes whether or
 * not a beat brackets it, and removing a load-bearing beat fails this test (the walk's per page, the
 * scoring's per thumbnail, the one before the check, the one before the writes).
 */

import { readFileSync } from 'node:fs';
import {
  AERIAL_COUNTS,
  AERIAL_SELECT_QUIET_MS,
  aerialOffSeasonOf,
  NAIP_STATES,
  type NaipManifest,
  type NaipState,
} from '@skating/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PAGE_TIMEOUT_MS } from './catalog';
import { scratchPaths } from './keys';
import { THUMBNAIL_TIMEOUT_MS } from './score';
import { runSelectStage, selectScope } from './stage/selectRun';
import { FakeWorld, FIXTURE_ITEMS, fixtureSources, maxGap, recordingRows } from './stageHarness';

/**
 * The test's clock, whether the stood-in steps move it (off while the fixture is built), and the
 * stand-in: the step, after the clock has moved by its time.
 */
const sim = vi.hoisted(() => {
  const state = { t: 0, on: false, step: 160_000 };
  const moved =
    <A extends unknown[], R>(f: (...a: A) => R) =>
    (...a: A): R => {
      if (state.on) state.t += state.step;
      return f(...a);
    };
  return Object.assign(state, { moved });
});

vi.mock('@skating/core', async (original) => {
  const core = await original<typeof import('@skating/core')>();
  return { ...core, selectNaipPicks: sim.moved(core.selectNaipPicks) };
});
vi.mock('./selectManifest', async (original) => {
  const m = await original<typeof import('./selectManifest')>();
  return { ...m, buildManifest: sim.moved(m.buildManifest) };
});
vi.mock('./selectChecks', async (original) => {
  const m = await original<typeof import('./selectChecks')>();
  return { ...m, checkSelection: sim.moved(m.checkSelection) };
});
vi.mock('./scoreSheet', async (original) => {
  const m = await original<typeof import('./scoreSheet')>();
  return { ...m, writeContactSheet: sim.moved(m.writeContactSheet) };
});

const CAMPAIGN = 'naip-20261212';
const MIN = 60_000;

const worlds: FakeWorld[] = [];
afterEach(() => {
  sim.on = false;
  for (const w of worlds.splice(0)) w.dispose();
});

describe('the select stage beats within AERIAL_SELECT_QUIET_MS, in every phase', () => {
  test('a region-scale select: a slow walk, the long single steps, the scoring', async () => {
    const w = new FakeWorld();
    worlds.push(w);
    sim.t = Date.parse('2026-12-12T12:00:00Z');
    // Each long step takes 2 min 40 s: two of them unbeaten between would pass the gap.
    sim.step = 160_000;
    sim.on = true;
    const rec = recordingRows(() => sim.t);
    const perState = Object.fromEntries(
      NAIP_STATES.map((s) => [s, FIXTURE_ITEMS.filter((i) => i.state === s).length]),
    ) as Record<NaipState, number>;
    const scored: number[] = [];
    await runSelectStage([CAMPAIGN], { ...w.world(), row: rec.row }, () =>
      fixtureSources({
        walk: async (onState, onPage) => {
          // 31 pages a state at 5 s each; New York's twelfth answers after three timeouts.
          for (const state of NAIP_STATES) {
            for (let page = 1; page <= 31; page++) {
              sim.t += 5_000;
              if (state === 'NY' && page === 12) sim.t += 3 * PAGE_TIMEOUT_MS + 7_000;
              onPage?.(state, page, page * 1000);
            }
            onState(state, perState[state]);
          }
          return {
            walkedOn: '2026-11-25',
            perState,
            pages: {},
            items: FIXTURE_ITEMS,
            walked: true,
          };
        },
        // Thirty seconds a thumbnail (the region's ~9,800 at sixteen at a time, scaled to the
        // fixture's dozen), and one that hangs to its timeout.
        score: async (targets, onScored) => {
          scored.push(targets.length);
          for (const [i] of targets.entries()) {
            sim.t += i === 3 ? THUMBNAIL_TIMEOUT_MS : 30_000;
            onScored?.(i + 1, targets.length);
          }
          return new Map(targets.map((t) => [t.itemId, { white: 0.001, valid: 1 }]));
        },
      }),
    );
    const stamps = rec.stamps();
    // Long enough that silence anywhere would show: the walk, the steps and the scoring.
    expect((stamps.at(-1) as number) - (stamps[0] as number)).toBeGreaterThan(25 * MIN);
    expect(maxGap(stamps)).toBeLessThanOrEqual(AERIAL_SELECT_QUIET_MS);
    expect(rec.afterClose()).toEqual([]);

    const lines = rec.lines();
    expect(lines.some((l) => /^Walking the catalog · [A-Z]{2} page \d+$/.test(l))).toBe(true);
    expect(lines.some((l) => /^Scoring thumbnails · \d+ of \d+$/.test(l))).toBe(true);
    // A step's label rides the flush its beat makes (the logger's at most once a minute).
    expect(lines).toContain('Checking the rule over the whole catalog');
    expect(lines).toContain('Writing the manifest and the cloud contact sheet');
    const counts = new Map<string, number>();
    for (const r of rec.reaches) {
      for (const c of (r.args.counts as { name: string; value: number }[] | undefined) ?? []) {
        counts.set(c.name, c.value);
      }
    }
    const total = scored.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(10);
    expect(counts.get(AERIAL_COUNTS.thumbnailsToScore)).toBe(total);
    expect(counts.get(AERIAL_COUNTS.thumbnailsScored)).toBe(total);
    // The off-season cells reach the row's close by why, as core reads them back.
    const finish = rec.reaches.find((r) => r.fn === 'importRuns:finish')?.args as {
      status: string;
      notes?: string[];
    };
    expect(finish.status).toBe('succeeded');
    const manifest = JSON.parse(
      readFileSync(scratchPaths(CAMPAIGN, w.scratch).manifest, 'utf8'),
    ) as NaipManifest;
    const want = (['noLeafOn', 'allTurned'] as const)
      .map((why) => ({
        why,
        keys: manifest.offSeasonCells.filter((c) => c.why === why).map((c) => c.key),
      }))
      .filter((o) => o.keys.length > 0);
    expect(want.length).toBeGreaterThan(0);
    expect(aerialOffSeasonOf(finish.notes)).toEqual(want);
  });
});

describe('select’s scope: the build’s narrowing, as the console reads it', () => {
  // The console prints no line that runs select again for a build whose scope isn't complete:
  // without its flags, select would pick the whole region from nothing and tiles would cut it all.
  test('complete only for the whole region from nothing', () => {
    const base = { states: null, cells: null, fromCurrent: false };
    expect(selectScope(base)).toEqual({
      pass: 'archive',
      states: ['NY', 'VT', 'NH', 'ME', 'MA', 'CT', 'RI'],
      complete: true,
    });
    expect(selectScope({ ...base, states: ['NH', 'VT'] })).toEqual({
      pass: 'archive',
      states: ['NH', 'VT'],
      complete: false,
    });
    expect(selectScope({ ...base, cells: 'cells.txt' }).complete).toBe(false);
    // Built on the current archive: its unchanged work tiles are copied, not cut.
    expect(selectScope({ ...base, fromCurrent: true }).complete).toBe(false);
  });
});
