import {
  AGGREGATE_OPT_OUT_HEADING,
  DELIVERY_KEEP,
  FRESHNESS_WINDOW_MS,
  WATCH_MAKERS,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { callbackToast, SKATE_DOOR_WORDS, WATCH_CARD_WORDS, WATCH_SCREEN_COPY } from './watchWords';

const copy = WATCH_SCREEN_COPY.garmin;

describe('the watch screens’ words', () => {
  it('has a copy for every maker', () => {
    expect(Object.keys(WATCH_SCREEN_COPY).sort()).toEqual(Object.keys(WATCH_MAKERS).sort());
  });

  it('says the row’s line and what is thrown away exactly as settled', () => {
    expect(copy.body).toBe(
      'Skates you record on your Garmin watch come into Gli, ready to start a report. Anything that isn’t on or adjacent to a lake we list, in skating season, is thrown away as it arrives. A skate only goes public if you post a report from it.',
    );
    expect(copy.explainer.throwAway).toBe(
      'Anything that isn’t on or adjacent to a lake we list, during skating season, is deleted the moment it arrives. You have 7 days to write a report from a device recording, and unreported activities are deleted within 14 days.',
    );
  });

  it('says the days the server really keeps, and the settings’ own name for the maps', () => {
    const day = 24 * 60 * 60 * 1000;
    expect(copy.explainer.throwAway).toContain(
      `You have ${FRESHNESS_WINDOW_MS / day} days to write a report`,
    );
    expect(copy.explainer.throwAway).toContain(`within ${DELIVERY_KEEP.keepMs / day} days`);
    expect(copy.explainer.othersSee).toContain(
      `Settings › Reports and tracks › ${AGGREGATE_OPT_OUT_HEADING}.`,
    );
  });

  it('never says ice is safe, skateable or good to go (D3)', () => {
    const all = JSON.stringify({ copy, SKATE_DOOR_WORDS, WATCH_CARD_WORDS });
    expect(all).not.toMatch(/\bsafe\b|skateable|good to go/i);
  });

  it('spells the maker’s names its own way, in every string', () => {
    expect(copy.appName).toBe('Garmin Connect™');
    expect(JSON.stringify(copy)).not.toMatch(/GARMIN|garmin connect/);
  });
});

describe('callbackToast', () => {
  it('says a connection landed, and what happens next', () => {
    expect(callbackToast(copy, { ok: true })).toEqual({
      title: 'Garmin Connect is connected',
      description:
        'Skates your watch records on a lake we list will be waiting when you start a report.',
      tone: 'lit',
    });
  });

  it('says each way a connect can end without one', () => {
    expect(callbackToast(copy, { ok: false, reason: 'signedOut' }).title).toBe(
      'Sign in to Gli in this browser, then connect Garmin Connect again.',
    );
    expect(callbackToast(copy, { ok: false, reason: 'declined' }).title).toBe(
      'You didn’t give Gli access in Garmin Connect, so nothing was connected.',
    );
    expect(callbackToast(copy, { ok: false, reason: 'failed' }).title).toBe(
      'Couldn’t connect Garmin Connect. Try again in a moment.',
    );
    for (const reason of ['signedOut', 'declined', 'failed', 'session', 'refused'] as const) {
      expect(callbackToast(copy, { ok: false, reason }).tone).toBe('bad');
    }
  });

  it('carries the server’s own words for a lost session or a refusal, with a fallback', () => {
    expect(callbackToast(copy, { ok: false, reason: 'session', words: 'Lost it.' }).title).toBe(
      'Lost it.',
    );
    expect(callbackToast(copy, { ok: false, reason: 'session' }).title).toBe(
      'That sign-in didn’t finish. Try connecting again.',
    );
    expect(callbackToast(copy, { ok: false, reason: 'refused', words: 'Not yet.' }).title).toBe(
      'Not yet.',
    );
    expect(callbackToast(copy, { ok: false, reason: 'refused' }).title).toBe(
      'Couldn’t connect Garmin Connect. Try again from Settings.',
    );
  });
});
