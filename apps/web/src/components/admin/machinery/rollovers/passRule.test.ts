import { CRON_KILLED_AFTER_MS, rolloverCountdown as rolloverCountdownOf } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { passStopped } from './passRule';
import { MOMENTS } from './rolloversFixtures';
import type { PassRow } from './rolloversModel';
import {
  detailHeadOf,
  julyWordOf,
  listRowsOf,
  passRunStateOf,
  recurrenceDurationOf,
} from './rolloversPageModel';
import * as R from './rolloversWords';
import { passOf, rowOf, seasonsOf } from './season/seasonFixtures';
import { detailViewOf, resumeShown } from './season/seasonModel';

/**
 * **One stopped rule** (B01-8h-2b): the job row's *Stopped*, the head's tile, the list's chip and
 * *Resume the pass* all come from `passRule.passStopped`, so the page can never show a stopped pass
 * without the press, nor the press beside a pass it calls computing — at any instant, for any run.
 */

/** 4 Jul 2026, 12:00 UTC: inside July, this season 2026. */
const AT = Date.UTC(2026, 6, 4, 12);

const runArb = fc.option(
  fc.record({
    chainOpen: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
    progressNull: fc.boolean(),
    quietMs: fc.integer({ min: 0, max: 3 * CRON_KILLED_AFTER_MS }),
  }),
  { nil: null },
);

const passWith = (
  run: { chainOpen: number | null; progressNull: boolean; quietMs: number } | null,
): PassRow =>
  passOf({
    state: 'computing',
    computedAt: null,
    openedAt: null,
    doneAt: null,
    startedAt: AT - 3 * CRON_KILLED_AFTER_MS,
    run:
      run === null
        ? null
        : {
            runId: 'k19r' as never,
            startedAt: AT - 3 * CRON_KILLED_AFTER_MS,
            finishedAt: AT - 3 * CRON_KILLED_AFTER_MS,
            outcome: 'ok',
            trigger: 'cron',
            chainOpen: run.chainOpen,
            progressAt: run.progressNull ? null : AT - run.quietMs,
            steps: 2,
          },
  });

describe('one stopped rule for the row, the tile, the list and the press', () => {
  it('every Stopped on the page is drawn exactly when Resume the pass is (property)', () => {
    fc.assert(
      fc.property(runArb, (run) => {
        const pass = passWith(run);
        const read = seasonsOf({ seasons: [rowOf(2027), rowOf(2026, { pass })] });
        const stopped = passStopped(pass, AT);
        expect(resumeShown(read, AT)).toBe(stopped);
        expect(passRunStateOf(pass, AT) === 'stopped').toBe(stopped);
        expect(julyWordOf('recurrence', read.seasons[1] ?? null, AT) === 'stopped').toBe(stopped);
        expect(recurrenceDurationOf(read, AT, 'UTC').kick === R.STOPPED_PASS).toBe(stopped);
        const row = listRowsOf(read, AT, 'UTC').find((r) => r.id === 'season:2026');
        expect(row?.sub.some((p) => p.text === R.PASS_STOPPED)).toBe(stopped);
      }),
    );
  });

  it('as the server reads it: no run, or a run with no chain record, is stopped', () => {
    expect(passStopped(passWith(null), AT)).toBe(true);
    expect(passStopped(passWith({ chainOpen: null, progressNull: true, quietMs: 0 }), AT)).toBe(
      true,
    );
    expect(passStopped(passWith({ chainOpen: 1, progressNull: false, quietMs: 0 }), AT)).toBe(
      false,
    );
    expect(passStopped(passWith({ chainOpen: 0, progressNull: false, quietMs: 0 }), AT)).toBe(true);
    expect(passStopped({ ...passWith(null), state: 'open' }, AT)).toBe(false);
    expect(passStopped(null, AT)).toBe(false);
  });
});

describe('one walk word for the row, the tile, the badge and the detail', () => {
  it.each(MOMENTS)(
    '$name: the July pass stat says what the tile and the badge say',
    ({ seasons, now }) => {
      const { current } = rolloverCountdownOf(now);
      const row = seasons.seasons.find((r) => r.season === current) ?? null;
      if (row === null || row.standing === null) return;
      const view = detailViewOf({
        selection: { kind: 'season', season: current },
        row,
        walk: null,
        seed: null,
        now,
        timeZone: 'UTC',
      });
      if (view.kind !== 'season') throw new Error('kind');
      const stat = view.stats.find((st) => st.key === 'when');
      const word = R.JULY_WORD[julyWordOf('standing', row, now)];
      expect(stat?.value).toBe(word);
      // The badge is the season's, the worse of its two jobs: it names the walk while its pass is quiet.
      if (row.pass?.state === 'computing') return;
      const badge = detailHeadOf(seasons, { kind: 'season', season: current }, now, 'UTC').badge;
      expect(badge?.text.startsWith(word)).toBe(true);
    },
  );
});
