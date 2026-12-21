import {
  accountBoundPushRefusal,
  createQueuedTrack,
  describeStravaPush,
  flushTrack,
  isTrackFlushable,
  type QueuedTrack,
  STRAVA_AUTHORIZATION_LOST,
} from '@skating/core';
import { describe, expect, it, vi } from 'vitest';
import { STRAVA_LOST_TOAST_KEY } from './stravaLost';
import { STRAVA_KEPT_BACK_TOAST_KEY, settleStravaPush } from './stravaPushAnswer';

const GARMIN_WORDS = accountBoundPushRefusal('garmin') as string;

describe('settleStravaPush', () => {
  it('settles an upload, and a duplicate, as uploaded', () => {
    expect(settleStravaPush({ ok: true })).toEqual({ outcome: 'uploaded' });
    expect(settleStravaPush({ ok: false, reason: 'duplicate' })).toEqual({ outcome: 'uploaded' });
  });

  it('holds a push our own limit refused, without a toast', () => {
    expect(settleStravaPush({ ok: false, reason: 'rate_limited' })).toEqual({ outcome: 'held' });
  });

  it('settles a skate kept from Strava for good, and tells the person why (D485)', () => {
    expect(settleStravaPush({ ok: false, reason: 'account_bound', error: GARMIN_WORDS })).toEqual({
      outcome: 'refused',
      toast: { text: GARMIN_WORDS, key: STRAVA_KEPT_BACK_TOAST_KEY },
    });
    // Words missing from the answer: still final, just nothing to say.
    expect(settleStravaPush({ ok: false, reason: 'account_bound' })).toEqual({
      outcome: 'refused',
    });
  });

  it('skips what was never sent, and says so once when Strava let go of Gli', () => {
    expect(settleStravaPush({ ok: false, reason: 'not_connected' })).toEqual({
      outcome: 'skipped',
    });
    expect(
      settleStravaPush({ ok: false, reason: 'not_connected', error: STRAVA_AUTHORIZATION_LOST }),
    ).toEqual({
      outcome: 'skipped',
      toast: { text: STRAVA_AUTHORIZATION_LOST, key: STRAVA_LOST_TOAST_KEY },
    });
    expect(settleStravaPush({ ok: false, reason: 'too_short' }).outcome).toBe('skipped');
    expect(settleStravaPush({ ok: false, reason: 'not_configured' }).outcome).toBe('skipped');
  });

  it('fails what a retry cannot fix, and retries everything else', () => {
    for (const reason of ['not_found', 'not_owner', 'no_path']) {
      expect(settleStravaPush({ ok: false, reason })).toEqual({ outcome: 'failed' });
    }
    expect(settleStravaPush({ ok: false, reason: 'upload_failed' })).toEqual({ outcome: 'retry' });
    expect(settleStravaPush({ ok: false })).toEqual({ outcome: 'retry' });
  });
});

describe('the track queue on a skate kept from Strava (D485)', () => {
  const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
  const track: QueuedTrack = {
    ...createQueuedTrack({
      id: 'local-1',
      idempotencyKey: 'key-1',
      now: T0,
      uploadToStrava: true,
      points: Array.from({ length: 30 }, (_, i) => ({
        lat: 43.9,
        lng: -72.15 + i * 0.00025,
        t: T0 + i * 3000,
        accuracy: 5,
      })),
    }),
    finished: true,
  };

  it('asks once, settles it, and never sends it again on a later drain', async () => {
    const pushToStrava = vi.fn(
      async () =>
        settleStravaPush({ ok: false, reason: 'account_bound', error: GARMIN_WORDS }).outcome,
    );
    let saved = track;
    const result = await flushTrack(
      track,
      {
        resolveBody: async () => 'body-1',
        ingestTrack: async () => 'activity-1',
        pushToStrava,
        persist: async (next) => {
          saved = next;
        },
      },
      T0 + 60_000,
    );

    expect(result.ok).toBe(true);
    expect(pushToStrava).toHaveBeenCalledTimes(1);
    expect(saved.stravaPushState).toBe('refused');
    // Settled: the drain passes it by, so the queue never asks Strava for it again, and the history
    // list offers nothing that could only be refused again.
    expect(isTrackFlushable(saved)).toBe(false);
    expect(describeStravaPush(saved)).toEqual({
      label: 'Not sent to Strava from Gli',
      action: null,
    });
  });
});
