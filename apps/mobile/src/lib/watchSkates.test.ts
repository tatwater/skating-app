import { FRESHNESS_WINDOW_MS } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  connectedSince,
  legCredit,
  offersExpireAt,
  ownRecordingDoor,
  postCredit,
  type RecordedSkate,
  recordedOn,
  restampDoor,
  SKATE_DOOR_WORDS,
  type SkateToReport,
  showWatchRow,
  skateDoorHref,
  skateDoorPlan,
  skatesToReport,
  timedPoints,
  trackOwnerLabel,
  tracksLayerCredit,
  WATCH_MAKER_IDS,
  WATCH_SERVICE,
  WATCH_SETTINGS_WORDS,
  type WatchSkate,
  watchPostingOpen,
  withCredit,
  withDeadline,
} from './watchSkates';

const NOW = Date.UTC(2027, 0, 16, 17, 0);
const HOUR = 3600_000;
const DAY = 24 * HOUR;

describe('the device credit', () => {
  it('rides the author’s name, untouched', () => {
    expect(withCredit('Kate Donovan', 'Garmin fēnix 8')).toBe('Kate Donovan via Garmin fēnix 8');
    expect(withCredit('Kate Donovan', undefined)).toBe('Kate Donovan');
    expect(withCredit('Kate Donovan', null)).toBe('Kate Donovan');
    expect(withCredit('Kate Donovan', '')).toBe('Kate Donovan');
  });

  it('words the map key’s line', () => {
    expect(recordedOn('Garmin fēnix 8')).toBe('Recorded on Garmin fēnix 8');
  });

  it('names the track by its owner’s first name', () => {
    expect(trackOwnerLabel('Kate Donovan')).toBe('Kate’s track');
    expect(trackOwnerLabel('  Chris  ')).toBe('Chris’ track');
    expect(trackOwnerLabel('')).toBe('Their track');
    expect(trackOwnerLabel(undefined)).toBe('Their track');
  });

  it('puts the first report’s device on a Post’s byline, and only the first’s', () => {
    expect(postCredit([])).toBeUndefined();
    expect(postCredit([{}, { silhouette: null }, { silhouette: {} }])).toBeUndefined();
    expect(postCredit([{ silhouette: { pathCredit: '' } }])).toBeUndefined();
    expect(
      postCredit([
        { silhouette: { pathCredit: 'Garmin fēnix 8' } },
        { silhouette: { pathCredit: 'Garmin Forerunner 965' } },
      ]),
    ).toBe('Garmin fēnix 8');
    // A first report recorded on the phone leaves the byline bare; the second names its own.
    const phoneFirst = [{ silhouette: {} }, { silhouette: { pathCredit: 'Garmin fēnix 8' } }];
    const byline = postCredit(phoneFirst);
    expect(byline).toBeUndefined();
    expect(legCredit(phoneFirst[1]?.silhouette.pathCredit, byline)).toBe('Garmin fēnix 8');
  });

  it('names a report’s own device inside a Post only when the byline didn’t', () => {
    expect(legCredit(undefined, 'Garmin fēnix 8')).toBeUndefined();
    expect(legCredit('Garmin fēnix 8', 'Garmin fēnix 8')).toBeUndefined();
    expect(legCredit('Garmin Forerunner 965', 'Garmin fēnix 8')).toBe('Garmin Forerunner 965');
    expect(legCredit('Garmin fēnix 8', undefined)).toBe('Garmin fēnix 8');
  });
});

const recorded = (over: Partial<RecordedSkate> & { activityId: string }): RecordedSkate => ({
  startTime: NOW - 2 * HOUR,
  endTime: NOW - HOUR,
  promptState: 'pending',
  waterBodyId: 'lake1',
  waterBodyName: 'Mascoma Lake',
  ...over,
});
const watch = (over: Partial<WatchSkate> & { activityId: string }): WatchSkate => ({
  credit: 'Garmin fēnix 8',
  startTime: NOW - 2 * HOUR,
  endTime: NOW - HOUR,
  waterBodyId: 'lake1',
  waterBodyName: 'Mascoma Lake',
  state: 'postable',
  dismissed: false,
  ...over,
});
const ids = (list: SkateToReport[]) => list.map((e) => `${e.kind}:${e.skate.activityId}`);

describe('skatesToReport', () => {
  it('stops offering a watch skate that crossed the seven days while the list was cached', () => {
    const old = watch({
      activityId: 'w-old',
      startTime: NOW - 8 * DAY,
      endTime: NOW - 8 * DAY + HOUR,
    });
    const noEnd = watch({ activityId: 'w-noend', startTime: NOW - 8 * DAY });
    delete (noEnd as { endTime?: number }).endTime;
    expect(ids(skatesToReport([], [old, noEnd, watch({ activityId: 'w-new' })], NOW))).toEqual([
      'watch:w-new',
    ]);
  });

  it('offers recordings as before: unreported, not waved off, inside the week', () => {
    const list = skatesToReport(
      [
        recorded({ activityId: 'fresh' }),
        recorded({ activityId: 'linked', linkedReportId: 'r1' }),
        recorded({ activityId: 'nulllink', linkedReportId: null, startTime: NOW - 5 * HOUR }),
        recorded({ activityId: 'waved', promptState: 'dismissed' }),
        recorded({
          activityId: 'old',
          startTime: NOW - FRESHNESS_WINDOW_MS - 3 * HOUR,
          endTime: null,
        }),
      ],
      [],
      NOW,
    );
    expect(ids(list)).toEqual(['recorded:fresh', 'recorded:nulllink']);
  });

  it('offers a watch skate once, from the watch list, while it can be posted', () => {
    const list = skatesToReport(
      [recorded({ activityId: 'w1' }), recorded({ activityId: 'w2', linkedReportId: 'r9' })],
      [watch({ activityId: 'w1' }), watch({ activityId: 'w2', state: 'reported' })],
      NOW,
    );
    expect(ids(list)).toEqual(['watch:w1']);
  });

  it('keeps a dismissed watch skate, at the bottom', () => {
    const list = skatesToReport(
      [recorded({ activityId: 'mine', startTime: NOW - 9 * HOUR })],
      [
        watch({ activityId: 'quiet', dismissed: true, startTime: NOW - HOUR }),
        watch({ activityId: 'new', startTime: NOW - 3 * HOUR }),
      ],
      NOW,
    );
    expect(ids(list)).toEqual(['watch:new', 'recorded:mine', 'watch:quiet']);
  });

  it('orders newest first with every dismissed skate below every one that wasn’t', () => {
    const skate = fc.record({
      start: fc.integer({ min: 1, max: 6 * 24 }),
      dismissed: fc.boolean(),
      fromWatch: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(skate, { maxLength: 12 }), (skates) => {
        const rec: RecordedSkate[] = [];
        const wat: WatchSkate[] = [];
        skates.forEach((s, i) => {
          const startTime = NOW - s.start * HOUR;
          const endTime = startTime + HOUR / 2;
          if (s.fromWatch) {
            wat.push(watch({ activityId: `w${i}`, startTime, endTime, dismissed: s.dismissed }));
          } else {
            rec.push(recorded({ activityId: `r${i}`, startTime, endTime }));
          }
        });
        const list = skatesToReport(rec, wat, NOW);
        // Every one offered: recordings never dismissed here, watch skates all postable.
        expect(list).toHaveLength(skates.length);
        const quiet = list.map((e) => e.kind === 'watch' && e.skate.dismissed);
        const firstQuiet = quiet.indexOf(true);
        if (firstQuiet >= 0) expect(quiet.slice(firstQuiet).every(Boolean)).toBe(true);
        for (let i = 1; i < list.length; i++) {
          if (quiet[i] !== quiet[i - 1]) continue;
          expect((list[i - 1] as SkateToReport).skate.startTime).toBeGreaterThanOrEqual(
            (list[i] as SkateToReport).skate.startTime,
          );
        }
      }),
    );
  });
});

describe('watchPostingOpen', () => {
  it('is closed with both switches off, or with no flags read yet', () => {
    expect(watchPostingOpen(undefined, 'garmin', true)).toBe(false);
    expect(watchPostingOpen(null, 'garmin', true)).toBe(false);
    expect(watchPostingOpen({}, 'garmin', true)).toBe(false);
    expect(
      watchPostingOpen({ 'garmin-posts': false, 'garmin-posts-invited': false }, 'garmin', true),
    ).toBe(false);
  });

  it('opens to everyone, or to invitees only', () => {
    expect(watchPostingOpen({ 'garmin-posts': true }, 'garmin', false)).toBe(true);
    expect(watchPostingOpen({ 'garmin-posts-invited': true }, 'garmin', true)).toBe(true);
    expect(watchPostingOpen({ 'garmin-posts-invited': true }, 'garmin', false)).toBe(false);
  });

  it('is never open for something that isn’t a watch maker', () => {
    expect(watchPostingOpen({ 'garmin-posts': true }, 'native', true)).toBe(false);
  });
});

describe('timedPoints', () => {
  it('pairs each point with its time, one to one', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.double({ min: -180, max: 180, noNaN: true }),
            fc.double({ min: -90, max: 90, noNaN: true }),
            fc.integer({ min: 0, max: 2 ** 41 }),
          ),
          { maxLength: 40 },
        ),
        (rows) => {
          const points = timedPoints({
            path: { coordinates: rows.map(([lng, lat]) => [lng, lat, 200]) },
            times: rows.map(([, , t]) => t),
          });
          expect(points).toHaveLength(rows.length);
          points.forEach((p, i) => {
            const [lng, lat, t] = rows[i] as [number, number, number];
            expect(p).toEqual({ lat, lng, t });
          });
        },
      ),
    );
  });

  it('places nothing from a track whose times don’t line up, or from no track', () => {
    expect(timedPoints(null)).toEqual([]);
    expect(timedPoints({ path: { coordinates: [[1, 2]] }, times: [1, 2] })).toEqual([]);
    expect(
      timedPoints({
        path: {
          coordinates: [
            [1, 2],
            [Number.NaN, 2],
          ],
        },
        times: [1, 2],
      }),
    ).toEqual([]);
  });
});

describe('skateDoorPlan', () => {
  it('says why it opens nothing', () => {
    expect(skateDoorPlan({ state: 'posted', reportId: 'r1' })).toEqual({
      kind: 'closed',
      closed: SKATE_DOOR_WORDS.posted,
      reportId: 'r1',
    });
    expect(skateDoorPlan({ state: 'tooOld' })).toEqual({
      kind: 'closed',
      closed: SKATE_DOOR_WORDS.tooOld,
    });
    // Gone may mean replaced by the phone's own recording of it, which waits in the list.
    expect(skateDoorPlan({ state: 'gone' })).toEqual({
      kind: 'closed',
      closed: SKATE_DOOR_WORDS.gone,
      toList: true,
    });
    expect(SKATE_DOOR_WORDS.tooOld).toContain('seven days');
  });

  it('opens with the lake, the times and the timed track', () => {
    const plan = skateDoorPlan({
      state: 'postable',
      activityId: 'a1',
      provider: 'garmin',
      credit: 'Garmin fēnix 8',
      startTime: 100,
      endTime: 500,
      waterBodyId: 'lake1',
      track: {
        path: {
          coordinates: [
            [-72.1, 43.6],
            [-72.2, 43.7],
          ],
        },
        times: [100, 500],
      },
    });
    expect(plan).toEqual({
      kind: 'open',
      activityId: 'a1',
      waterBodyId: 'lake1',
      startMs: 100,
      endMs: 500,
      start: { lat: 43.6, lng: -72.1 },
      points: [
        { lat: 43.6, lng: -72.1, t: 100 },
        { lat: 43.7, lng: -72.2, t: 500 },
      ],
    });
  });

  it('opens with the lake and the times alone when no track was kept', () => {
    expect(
      skateDoorPlan({
        state: 'postable',
        activityId: 'a2',
        provider: 'garmin',
        credit: 'Garmin',
        startTime: 100,
        track: null,
      }),
    ).toEqual({ kind: 'open', activityId: 'a2', startMs: 100, points: [] });
  });
});

describe('the Settings row', () => {
  it('shows connected, or to someone who may connect; nothing to anyone else', () => {
    expect(showWatchRow(undefined)).toBe(false);
    expect(showWatchRow(null)).toBe(false);
    const row = { available: true, connected: false, connectedAt: null, refusal: null };
    expect(showWatchRow({ ...row, refusal: 'Not yet' })).toBe(false);
    expect(showWatchRow(row)).toBe(true);
    // No way to connect to the maker yet: the row would point at a door that doesn't open.
    expect(showWatchRow({ ...row, available: false })).toBe(false);
    expect(showWatchRow({ ...row, connected: true, connectedAt: 1, refusal: 'Leaving' })).toBe(
      true,
    );
    expect(showWatchRow({ ...row, available: false, connected: true, connectedAt: 1 })).toBe(true);
  });

  it('says since when, as a day', () => {
    expect(connectedSince(Date.UTC(2027, 0, 3, 15), 'America/New_York')).toBe(
      'Connected · Since January 3, 2027',
    );
    // Late in the evening in New York is already the next day in UTC: the viewer's zone decides.
    expect(connectedSince(Date.UTC(2027, 0, 4, 3), 'America/New_York')).toBe(
      'Connected · Since January 3, 2027',
    );
    expect(connectedSince(Date.UTC(2027, 0, 4, 3))).toMatch(
      /^Connected · Since January [34], 2027$/,
    );
  });

  it('names each maker’s service and words the row without a day count', () => {
    expect(WATCH_SERVICE.garmin.name).toBe('Garmin Connect™');
    // One paragraph, connected or not.
    expect(WATCH_SETTINGS_WORDS.body('Garmin')).toBe(
      'Skates you record on your Garmin watch come into Gli, ready to start a report. Anything that isn’t on or adjacent to a lake we list, in skating season, is thrown away as it arrives. A skate only goes public if you post a report from it.',
    );
    expect(WATCH_SETTINGS_WORDS.disconnectTitle('Garmin Connect™')).toBe(
      'Disconnect Garmin Connect™?',
    );
    for (const words of Object.values(WATCH_SETTINGS_WORDS)) {
      const text = typeof words === 'function' ? words('Garmin') : words;
      expect(text).not.toMatch(/\d+ days?/);
    }
  });
});

describe('the makers', () => {
  it('gives every maker in the registry a row', () => {
    expect(WATCH_MAKER_IDS).toEqual(['garmin']);
    for (const id of WATCH_MAKER_IDS) expect(WATCH_SERVICE[id].trademark).toContain('trademarks');
  });

  it('builds the skate door’s address with a fresh stamp', () => {
    expect(skateDoorHref('a1', 42)).toEqual({
      pathname: '/report',
      params: { skate: 'a1', at: '42' },
    });
    expect(skateDoorHref('a1').params.at).toMatch(/^\d+$/);
  });
});

describe('ownRecordingDoor', () => {
  const own = {
    activityId: 'k17own',
    startTime: NOW - 2 * HOUR,
    endTime: NOW - HOUR,
    waterBodyId: 'lake1',
    waterBodyName: 'Mascoma Lake',
  };

  it('opens one of the person’s own recordings as the activity door does', () => {
    expect(ownRecordingDoor(own, NOW)).toEqual({
      kind: 'activity',
      params: { activity: 'k17own', body: 'lake1', name: 'Mascoma Lake' },
    });
    expect(
      ownRecordingDoor({ activityId: 'k17own', startTime: NOW - HOUR, waterBodyName: null }, NOW),
    ).toEqual({ kind: 'activity', params: { activity: 'k17own' } });
  });

  it('says a posted recording was posted, with its report', () => {
    expect(ownRecordingDoor({ ...own, linkedReportId: 'r1' }, NOW)).toEqual({
      kind: 'closed',
      closed: SKATE_DOOR_WORDS.posted,
      reportId: 'r1',
    });
  });

  it('says up front that a recording is too old, rather than at Post', () => {
    const old = { ...own, startTime: NOW - 9 * 24 * HOUR, endTime: NOW - 9 * 24 * HOUR + HOUR };
    expect(ownRecordingDoor(old, NOW)).toEqual({ kind: 'closed', closed: SKATE_DOOR_WORDS.tooOld });
    const { endTime: _e, ...noEnd } = old;
    expect(ownRecordingDoor(noEnd, NOW)).toEqual({
      kind: 'closed',
      closed: SKATE_DOOR_WORDS.tooOld,
    });
  });

  it('leaves a skate the person has no recording of to the gone answer', () => {
    expect(ownRecordingDoor(undefined, NOW)).toBeNull();
  });
});

describe('restampDoor', () => {
  it('re-mints a skate door’s moment, so two taps are two openings', () => {
    const href = skateDoorHref('k17skate', 1);
    expect(restampDoor(href, 2)).toEqual({
      pathname: '/report',
      params: { skate: 'k17skate', at: '2' },
    });
    expect(href.params.at).toBe('1');
  });

  it('hands any other link back as it was', () => {
    expect(restampDoor('/you', 2)).toBe('/you');
    const report = { pathname: '/report/[id]', params: { id: 'r1' } };
    expect(restampDoor(report, 2)).toBe(report);
    const page = { pathname: '/report', params: { at: '1' } };
    expect(restampDoor(page, 2)).toBe(page);
    const bare = { pathname: '/report' };
    expect(restampDoor(bare, 2)).toBe(bare);
  });
});

describe('tracksLayerCredit', () => {
  it('credits the makers while the layer draws marks', () => {
    expect(tracksLayerCredit(3, ['garmin'])).toBe('Some tracks recorded on Garmin devices');
  });

  it('says nothing with no marks drawn, or no maker among the tracks', () => {
    expect(tracksLayerCredit(0, ['garmin'])).toBeNull();
    expect(tracksLayerCredit(3, [])).toBeNull();
    expect(tracksLayerCredit(3, undefined)).toBeNull();
    expect(tracksLayerCredit(3, ['strava', 'gpx'])).toBeNull();
  });
});

describe('withDeadline', () => {
  it('hands on what settles in time', async () => {
    await expect(withDeadline(Promise.resolve(7), 1000)).resolves.toBe(7);
    await expect(withDeadline(Promise.reject(new Error('refused')), 1000)).rejects.toThrow(
      'refused',
    );
  });

  it('rejects a read that never comes back, so the door says it couldn’t open', async () => {
    vi.useFakeTimers();
    try {
      const pending = withDeadline(new Promise<number>(() => {}), 1000);
      const settled = expect(pending).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(1000);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('offersExpireAt', () => {
  it('is the first moment an offered skate leaves the list, by the phone’s clock', () => {
    const recordedSkate = recorded({
      activityId: 'r1',
      startTime: NOW - 3 * DAY,
      endTime: NOW - 3 * DAY + HOUR,
    });
    const watchSkate = watch({
      activityId: 'w1',
      startTime: NOW - 5 * DAY,
      endTime: NOW - 5 * DAY + HOUR,
    });
    const entries = skatesToReport([recordedSkate], [watchSkate], NOW);
    const at = offersExpireAt(entries) as number;
    expect(at).toBe(NOW - 5 * DAY + HOUR + FRESHNESS_WINDOW_MS + 1);
    expect(ids(skatesToReport([recordedSkate], [watchSkate], at - 1))).toContain('watch:w1');
    expect(ids(skatesToReport([recordedSkate], [watchSkate], at))).not.toContain('watch:w1');
  });

  it('reads a skate with no end by its start, and is null for an empty list', () => {
    const noEnd = watch({ activityId: 'w2', startTime: NOW - DAY });
    delete (noEnd as { endTime?: number }).endTime;
    expect(offersExpireAt(skatesToReport([], [noEnd], NOW))).toBe(
      NOW - DAY + FRESHNESS_WINDOW_MS + 1,
    );
    expect(offersExpireAt([])).toBeNull();
  });
});
