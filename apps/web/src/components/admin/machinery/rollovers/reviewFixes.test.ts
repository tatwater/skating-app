import { STANDING_STALE_MS } from '@skating/core';
import { describe, expect, it } from 'vitest';

import {
  JULY_1_EARLY,
  JULY_3,
  JULY_FAILED_AFTER_WINDOW,
  JULY_NOT_YET,
  passRow,
  passRun,
  seasonsRead,
  utc,
  walkRow,
} from './rolloversFixtures';
import { detailHeadOf, firstSeasonOf, listRowsOf, standingDurationOf } from './rolloversPageModel';
import * as R from './rolloversWords';
import { detailViewOf } from './season/seasonModel';
import * as W from './season/seasonWords';

/**
 * **The self-review's fixes** (B01-8h-2b): each a case the page answered two ways, or answered
 * wrong, before integration.
 */

const HOUR = 3_600_000;
const season = (seasons: ReturnType<typeof seasonsRead>, s: number, now: number) =>
  detailViewOf({
    selection: { kind: 'season', season: s },
    row: seasons.seasons.find((r) => r.season === s) ?? null,
    walk: null,
    seed: null,
    now,
    timeZone: 'UTC',
  });

describe('one status for a season: trouble first, as the tile ranks it', () => {
  it('a failed July walk beside a computing pass is Failed on the chip and the badge', () => {
    const read = seasonsRead(2027, {
      2027: {
        standing: walkRow({ applied: true, status: 'failed', counts: { pages: 967 } }),
        pass: passRow({ state: 'computing', run: passRun(JULY_3, 0) }),
      },
    });
    const row = listRowsOf(read, JULY_3, 'UTC').find((r) => r.id === 'season:2027');
    expect(row?.chips[0]).toEqual({ text: R.CHIP.failed, tone: 'warn' });
    expect(detailHeadOf(read, { kind: 'season', season: 2027 }, JULY_3, 'UTC').badge).toEqual({
      text: R.BADGE.failed,
      tone: 'warn',
    });
  });
});

describe('a dry run pressed after a failed July', () => {
  it('goes live on the standing row; the failure stays on the season', () => {
    const OCT = utc(2027, 10, 14, 18);
    const failed = JULY_FAILED_AFTER_WINDOW.seasons.find((r) => r.season === 2027);
    const read = seasonsRead(2027, {
      2027: { ...failed },
      2028: {
        dryRun: walkRow({
          status: 'running',
          startedAt: OCT - 10 * 60_000,
          finishedAt: null,
          progressAt: OCT - 30_000,
          counts: { pages: 1_200, retained: 40, dormant: 2 },
        }),
      },
    });
    const row = standingDurationOf(read, OCT, 'UTC');
    expect(row.kick).toBe(R.DRY_RUN);
    expect(row.bar.kind).toBe('live');
    expect(listRowsOf(read, OCT, 'UTC').find((r) => r.id === 'season:2027')?.chips[0]?.text).toBe(
      R.CHIP.failed,
    );
  });
});

describe('inside July before the first check: not yet, never didn’t run', () => {
  it('the row, the badge and the detail say it hasn’t started', () => {
    const row = listRowsOf(JULY_NOT_YET, JULY_1_EARLY, 'UTC')[0];
    expect(row?.chips[0]).toEqual({ text: R.CHIP.notYet, tone: 'dim' });
    expect(row?.sub).toEqual([{ text: R.NOT_STARTED_YET }]);
    expect(
      detailHeadOf(JULY_NOT_YET, { kind: 'season', season: 2027 }, JULY_1_EARLY, 'UTC').badge?.text,
    ).toBe(R.BADGE.notYet);
    const v = season(JULY_NOT_YET, 2027, JULY_1_EARLY);
    if (v.kind !== 'season') throw new Error('kind');
    expect(v.standing).toEqual({ kind: 'none', line: W.NO_WALK_NOT_YET });
    expect(v.recurrence.line).toBe(W.PASS_NOT_STARTED);
  });
});

describe('a walk that is dead says so everywhere', () => {
  it('past the stale bound a running row reads stopped in the detail, never Running', () => {
    const at = utc(2027, 7, 3, 14);
    const read = seasonsRead(2027, {
      2027: {
        standing: walkRow({
          applied: true,
          status: 'running',
          startedAt: at - STANDING_STALE_MS - 2 * HOUR,
          finishedAt: null,
          progressAt: null,
          counts: { pages: 118 },
        }),
      },
    });
    const v = season(read, 2027, at);
    if (v.kind !== 'season' || v.standing.kind !== 'walk') throw new Error('kind');
    expect(v.standing.state.kind).toBe('trouble');
    expect(v.stats.find((s) => s.key === 'when')?.value).toBe(W.WALK_STATE.stopped);
    // A dead walk makes no more pages.
    expect(v.standing.list.kind).toBe('noneKept');
  });

  it('a failed walk with no count yet never promises a first page', () => {
    const read = seasonsRead(2027, {
      2027: { standing: walkRow({ applied: true, status: 'failed', counts: { pages: 3 } }) },
    });
    const v = season(read, 2027, JULY_3);
    if (v.kind !== 'season' || v.standing.kind !== 'walk') throw new Error('kind');
    expect(v.standing.list.kind).toBe('noneKept');
  });
});

describe('a stopped pass is not under way', () => {
  it('in November a pass stopped in July is Past, not This July', () => {
    const NOV = utc(2027, 11, 2, 12);
    const read = seasonsRead(2027, {
      2027: { pass: passRow({ state: 'computing', run: passRun(NOV, 100 * 24 * HOUR) }) },
    });
    expect(firstSeasonOf(read, NOV)).toBe(2028);
    expect(listRowsOf(read, NOV, 'UTC').find((r) => r.id === 'season:2027')?.section).toBe('past');
  });
});

describe('a season the read doesn’t cover', () => {
  it('says it is outside what the page reads, never that nothing ran', () => {
    const v = detailViewOf({
      selection: { kind: 'season', season: 2019 },
      row: null,
      walk: null,
      seed: null,
      now: JULY_3,
    });
    expect(v).toEqual({ kind: 'outOfRange', season: 2019 });
  });
});

describe('a season where one job ran and the other never did (Greptile)', () => {
  const done = walkRow({ applied: true, startedAt: utc(2027, 7, 1, 3, 5) });
  const read = seasonsRead(2027, { 2027: { standing: done } });

  it('after the window: Not run on the chip and the badge, never Done', () => {
    const at = utc(2027, 7, 20, 12);
    const row = listRowsOf(read, at, 'UTC').find((r) => r.id === 'season:2027');
    expect(row?.chips[0]).toEqual({ text: R.CHIP.notRun, tone: 'dim' });
    expect(detailHeadOf(read, { kind: 'season', season: 2027 }, at, 'UTC').badge?.text).toBe(
      R.BADGE.notRun,
    );
  });

  it('inside the recurrence window: Not yet', () => {
    const row = listRowsOf(read, JULY_3, 'UTC').find((r) => r.id === 'season:2027');
    expect(row?.chips[0]).toEqual({ text: R.CHIP.notYet, tone: 'dim' });
  });

  it('a pass that ran with no standing walk is not Done either', () => {
    const at = utc(2027, 7, 20, 12);
    const passOnly = seasonsRead(2027, { 2027: { pass: passRow({ state: 'done' }) } });
    expect(
      listRowsOf(passOnly, at, 'UTC').find((r) => r.id === 'season:2027')?.chips[0]?.text,
    ).toBe(R.CHIP.notRun);
  });
});
