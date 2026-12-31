import {
  type AccidentInput,
  limitRefusal,
  openPostSheet,
  type PostSheet,
  type SheetReport,
  sheetReducer,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { ConvexError } from 'convex/values';
import { describe, expect, it, vi } from 'vitest';
import {
  dropUnsentSpot,
  fileSpot,
  fileSpotWithReport,
  hasSpotToSend,
  placeSpot,
  spotOf,
  spotTime,
  withFiledSpots,
  withMovedSpot,
  withSpot,
} from './accidentSpot';

const NOW = Date.UTC(2026, 0, 10, 20);
const HERE = { lat: 43.65, lng: -72.32 };
const THERE = { lat: 43.66, lng: -72.31 };
let seq = 0;
const mint = () => `id-${++seq}`;

function post(accident: AccidentInput | undefined = { who: ['me'] }): PostSheet {
  const opened = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Example Pond' }, NOW, mint);
  return {
    ...opened,
    reports: opened.reports.map((r) => ({
      ...r,
      sheet: { ...r.sheet, scalars: { ...r.sheet.scalars, ...(accident ? { accident } : {}) } },
    })),
  };
}
const report = (accident?: AccidentInput): SheetReport => post(accident).reports[0] as SheetReport;
const answering = (answer: () => unknown) => {
  const mutation = vi.fn(async (_fn: unknown, _args: Record<string, unknown>) => answer());
  return { convex: { mutation } as unknown as Pick<ConvexReactClient, 'mutation'>, mutation };
};

describe('the spot on the sheet', () => {
  it('is picked, then moved under the same key', () => {
    const picked = placeSpot(report(), HERE, () => 'k-1');
    expect(spotOf(picked)).toEqual({ coord: HERE, key: 'k-1' });
    const moved = placeSpot(picked, THERE, () => 'k-2');
    expect(spotOf(moved)).toEqual({ coord: THERE, key: 'k-1' });
  });

  it('stays where it is once it’s on the map', () => {
    const out = withSpot(report(), { coord: HERE, key: 'k-out', hazardId: 'h1' });
    expect(placeSpot(out, THERE, mint)).toBe(out);
  });

  it('that was moved on the map says where it is now, and is the same spot', () => {
    const out = withSpot(report(), { coord: HERE, key: 'k-out', hazardId: 'h1' });
    expect(spotOf(withMovedSpot(out, THERE))).toEqual({
      coord: THERE,
      key: 'k-out',
      hazardId: 'h1',
    });
    const none = report();
    expect(withMovedSpot(none, THERE)).toBe(none);
  });

  it('goes with the section while nobody has seen it, and is remembered once they have', () => {
    const bare = report();
    expect(dropUnsentSpot(bare)).toBe(bare);
    expect(spotOf(dropUnsentSpot(placeSpot(bare, HERE, mint)))).toBeUndefined();
    const out = withSpot(bare, { coord: HERE, key: 'k-seen', hazardId: 'h1' });
    expect(dropUnsentSpot(out)).toBe(out);
  });

  it('goes out only while the section is on the report', () => {
    expect(hasSpotToSend(placeSpot(report(), HERE, mint))).toBe(true);
    expect(hasSpotToSend(report())).toBe(false);
    const { accident: _off, ...scalars } = report().sheet.scalars;
    const off = { ...report(), sheet: { ...report().sheet, scalars } };
    expect(hasSpotToSend(placeSpot(off, HERE, mint))).toBe(false);
  });

  it('is timed by when they went in, else by when they got off, else by now', () => {
    expect(spotTime(report({ who: ['me'], at: NOW - 5 }), NOW)).toBe(NOW - 5);
    const ended = report();
    const sheet = sheetReducer(ended.sheet, {
      type: 'select',
      field: 'endTime',
      key: 'chosen',
      value: { ms: NOW - 9, precision: 'minute' },
    });
    expect(spotTime({ ...ended, sheet }, NOW)).toBe(NOW - 9);
    expect(spotTime(report(), NOW)).toBe(NOW);
  });
});

describe('filing it', () => {
  it('sends one ordinary hazard that says someone went in, and never a word of how anyone is', async () => {
    const { convex, mutation } = answering(() => 'h-new');
    const picked = placeSpot(
      report({ who: ['companion'], at: NOW - 60_000, outcome: 'serious', whyNote: 'The brook.' }),
      HERE,
      () => 'k-file',
    );
    expect(await fileSpot(convex, picked, NOW)).toBe('h-new');
    const args = mutation.mock.calls[0]?.[1];
    expect(args).toEqual({
      waterBodyId: 'wb1',
      idempotencyKey: 'k-file',
      type: 'thin_ice',
      geometryKind: 'point_radius',
      geometry: expect.anything(),
      radiusMeters: expect.any(Number),
      capturedAt: NOW - 60_000,
      wentThroughAt: NOW - 60_000,
    });
    expect(JSON.stringify(args)).not.toMatch(/serious|brook/);
  });

  it('is dated when they went in, on an edit weeks later too', async () => {
    const { convex, mutation } = answering(() => 'h-old');
    const at = NOW - 30 * 24 * 3_600_000;
    await fileSpot(
      convex,
      placeSpot(report({ who: ['me'], at }), HERE, () => 'k-old'),
      NOW,
    );
    expect(mutation.mock.calls[0]?.[1]).toMatchObject({ capturedAt: at, wentThroughAt: at });
  });

  it('is never sent twice: the sheet learns the pin even if it was told nothing', async () => {
    const { convex, mutation } = answering(() => 'h-once');
    const whole = post();
    const picked: PostSheet = {
      ...whole,
      reports: whole.reports.map((r) => placeSpot(r, HERE, () => 'k-once')),
    };
    const first = picked.reports[0] as SheetReport;
    await fileSpot(convex, first, NOW);
    expect(await fileSpot(convex, first, NOW)).toBe('h-once');
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(spotOf(first)?.hazardId).toBe('h-once');
    // Written onto the sheet itself, once.
    const written = withFiledSpots(picked);
    expect(written).not.toBe(picked);
    expect(written.reports[0]).toMatchObject({ accidentSpot: { hazardId: 'h-once' } });
    expect(withFiledSpots(written)).toBe(written);
  });

  it('refuses to file a spot nobody picked', async () => {
    await expect(fileSpot(answering(() => 'x').convex, report(), NOW)).rejects.toThrow(
      'No spot to put on the map',
    );
  });

  it('beside the report: a refusal leaves the spot off, and a lost connection is tried again', async () => {
    const picked = () => placeSpot(report(), HERE, mint);
    const thrown = (error: unknown) =>
      answering(() => {
        throw error;
      }).convex;
    expect(await fileSpotWithReport(answering(() => 'h9').convex, picked(), NOW)).toBe('h9');
    expect(
      await fileSpotWithReport(
        thrown(new ConvexError({ code: 'FORBIDDEN', message: 'No' })),
        picked(),
        NOW,
      ),
    ).toBeNull();
    expect(
      await fileSpotWithReport(
        thrown(new ConvexError(limitRefusal('flag', NOW + 60_000, NOW))),
        picked(),
        NOW,
      ),
    ).toBeNull();
    await expect(
      fileSpotWithReport(thrown(new TypeError('Failed to fetch')), picked(), NOW),
    ).rejects.toThrow('Failed to fetch');
  });
});
