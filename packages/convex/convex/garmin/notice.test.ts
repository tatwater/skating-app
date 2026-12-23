/** What Gli takes from a call of Garmin's, and what it leaves out. Every activity here is made up. */

import { deliveryShapeRefusal } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { deliveredActivity, readNotice } from './notice';

const START = 1_768_485_600; // 2026-01-15T14:00:00Z, in seconds

const sample = (i: number, over: Record<string, unknown> = {}) => ({
  startTimeInSeconds: START + i,
  latitudeInDegree: 44.4 + i * 1e-5,
  longitudeInDegree: -73.2,
  elevationInMeters: 29.5,
  movingDurationInSeconds: i,
  ...over,
});

const skate = (over: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) => ({
  userId: 'person-1',
  summaryId: '77-detail',
  activityId: 77,
  summary: {
    activityType: 'SKATING_WS',
    startTimeInSeconds: START,
    durationInSeconds: 60,
    deviceName: 'Garmin fenix 8',
    ...summary,
  },
  samples: [sample(0), sample(30), sample(60)],
  ...over,
});

const taken = (body: unknown) => [...readNotice(body).activities];

describe('one activity', () => {
  test('its person, id, times, points, moving time and device', () => {
    expect(deliveredActivity(skate())).toEqual({
      provider: 'garmin',
      externalUserId: 'person-1',
      providerActivityId: '77',
      startTime: START * 1000,
      endTime: (START + 60) * 1000,
      elapsedSeconds: 60,
      deviceModel: 'Garmin fenix 8',
      points: [0, 30, 60].map((i) => ({
        lat: 44.4 + i * 1e-5,
        lng: -73.2,
        ele: 29.5,
        t: (START + i) * 1000,
      })),
    });
  });

  test('the summary’s fields are read beside the samples too, and the summary id stands in', () => {
    const { summary, activityId: _id, ...rest } = skate();
    expect(deliveredActivity({ ...rest, ...summary })).toMatchObject({
      providerActivityId: '77-detail',
      startTime: START * 1000,
    });
  });

  test('a skate with a pause in it ends at its last point, past its stated length', () => {
    const paused = skate({ samples: [sample(0), sample(30), sample(4000)] });
    const got = deliveredActivity(paused);
    expect(got?.endTime).toBe((START + 4000) * 1000);
    expect(got && deliveryShapeRefusal(got, (START + 5000) * 1000)).toBeNull();
  });

  test('samples with no position, a wrong clock or no fix are left out; the rest are in order', () => {
    const got = deliveredActivity(
      skate({
        samples: [
          sample(40),
          sample(1),
          sample(2, { latitudeInDegree: undefined }),
          sample(3, { latitudeInDegree: 0, longitudeInDegree: 0 }),
          sample(4, { latitudeInDegree: 91 }),
          sample(5, { startTimeInSeconds: 12 }),
          sample(6, { startTimeInSeconds: START + 200_000 }),
          sample(7, { elevationInMeters: null, movingDurationInSeconds: undefined }),
          null,
          'x',
        ],
      }),
    );
    expect(got?.points.map((p) => p.t / 1000 - START)).toEqual([1, 7, 40]);
    expect(got?.points[1]).not.toHaveProperty('ele');
  });

  test('an unknown or blank device is no device', () => {
    for (const deviceName of ['unknown', 'Unknown', '  ', 7, undefined]) {
      expect(deliveredActivity(skate({}, { deviceName }))).not.toHaveProperty('deviceModel');
    }
  });

  test('moving time never passes the skate’s own length, and is absent when none is given', () => {
    const long = skate({ samples: [sample(0), sample(60, { movingDurationInSeconds: 9999 })] });
    expect(deliveredActivity(long)?.elapsedSeconds).toBe(60);
    const none = skate({
      samples: [0, 60].map((i) => sample(i, { movingDurationInSeconds: undefined })),
    });
    expect(deliveredActivity(none)).not.toHaveProperty('elapsedSeconds');
  });

  test('nothing to keep: by hand, a parent, no track, no person, id or start, not an object', () => {
    for (const raw of [
      skate({}, { manual: true }),
      skate({}, { isParent: true }),
      skate({ samples: [] }),
      skate({ samples: [sample(0)] }),
      skate({ samples: undefined }),
      skate({ userId: undefined }),
      skate({ activityId: undefined, summaryId: '' }),
      skate({}, { startTimeInSeconds: 'now' }),
      null,
      [],
      'x',
    ]) {
      expect(deliveredActivity(raw)).toBeNull();
    }
  });

  test('whatever arrives, what is read is a well-formed delivery or nothing', () => {
    const loose = <A>(a: fc.Arbitrary<A>) =>
      fc.oneof({ weight: 6, arbitrary: a as fc.Arbitrary<unknown> }, fc.anything());
    const anySample = fc.record(
      {
        startTimeInSeconds: loose(fc.integer({ min: START - 500, max: START + 100_000 })),
        latitudeInDegree: loose(fc.double({ min: -95, max: 95 })),
        longitudeInDegree: loose(fc.double({ min: -190, max: 190 })),
        elevationInMeters: loose(fc.double()),
        movingDurationInSeconds: loose(fc.double()),
      },
      { requiredKeys: [] },
    );
    const anySkate = fc.record({
      userId: loose(fc.string()),
      activityId: loose(fc.nat()),
      samples: loose(fc.array(loose(anySample), { maxLength: 30 })),
      summary: loose(
        fc.record({
          startTimeInSeconds: loose(fc.constant(START)),
          durationInSeconds: loose(fc.integer({ min: 1, max: 200_000 })),
          deviceName: loose(fc.string()),
        }),
      ),
    });
    fc.assert(
      fc.property(anySkate, (raw) => {
        const got = deliveredActivity(raw);
        if (got === null) return;
        // The one refusal left to the arrival: an activity that takes no time at all.
        const refusal = deliveryShapeRefusal(got, got.endTime);
        expect([null, 'ends before it starts']).toContain(refusal);
      }),
      { numRuns: 500 },
    );
  });
});

describe('one call', () => {
  test('several people and activities, the unreadable ones left out', () => {
    const got = taken({
      activityDetails: [skate(), { nothing: true }, skate({ userId: 'person-2', activityId: 78 })],
    });
    expect(got.map((a) => [a.externalUserId, a.providerActivityId])).toEqual([
      ['person-1', '77'],
      ['person-2', '78'],
    ]);
  });

  test('kinds Gli doesn’t take, and bodies that aren’t a call, hold nothing', () => {
    for (const body of [{ activities: [skate()] }, { activityDetails: {} }, [], null, 3, {}]) {
      const notice = readNotice(body);
      expect([...notice.activities, ...notice.ended, ...notice.withdrawn]).toEqual([]);
    }
  });

  test('who has let go, and who only stopped sharing activities', () => {
    const notice = readNotice({
      deregistrations: [{ userId: 'gone' }, {}, null],
      userPermissionsChange: [
        { userId: 'off', permissions: ['HEALTH_EXPORT'] },
        { userId: 'none', permissions: [] },
        { userId: 'on', permissions: ['ACTIVITY_EXPORT'] },
        { userId: 'unclear' },
      ],
    });
    expect(notice.ended).toEqual(['gone']);
    expect(notice.withdrawn).toEqual(['off', 'none']);
  });
});
