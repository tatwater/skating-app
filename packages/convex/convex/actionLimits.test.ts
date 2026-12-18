import { CONVEX_ACTION_LIMIT_MS, CONVEX_NODE_ACTION_LIMIT_MS } from '@skating/core';
import { describe, expect, test } from 'vitest';
import { ACTION_LIFETIME_MS as EMAIL_IMAGE_RUN_MS, KEEP_RUN_MS } from './lib/emailImages';
import { GROUP_SHARE_SEND_LIMIT_MS } from './lib/groupShares';
import { LEASE_MS } from './lib/imageryPump';
import { ACTION_LIFETIME_MS as PHOTO_ATTEMPT_MS } from './lib/photoFiles';
import { SEND_ACTION_LIMIT_MS } from './lib/supportThread';

/**
 * **Every window that waits out an action, from the measured limits** (Ma27, 2026-12-17: 30 minutes
 * in the default runtime, 25 in a `"use node"` file; the docs' 10 is wrong for dev). Each window
 * takes its own action's runtime: judging a live action dead releases its files, or says a sent
 * email may not have gone, while it is still running.
 */
const MINUTE = 60_000;

describe('the windows that wait out an action', () => {
  test('default runtime: a photo rotation attempt and a support reply’s send', () => {
    expect(PHOTO_ATTEMPT_MS).toBe(CONVEX_ACTION_LIMIT_MS);
    expect(SEND_ACTION_LIMIT_MS).toBe(CONVEX_ACTION_LIMIT_MS + MINUTE);
    expect(SEND_ACTION_LIMIT_MS).toBe(31 * MINUTE);
  });

  test('"use node": an emailed image’s keep run and a group share’s send', () => {
    expect(EMAIL_IMAGE_RUN_MS).toBe(CONVEX_NODE_ACTION_LIMIT_MS);
    expect(GROUP_SHARE_SEND_LIMIT_MS).toBe(CONVEX_NODE_ACTION_LIMIT_MS + MINUTE);
    expect(GROUP_SHARE_SEND_LIMIT_MS).toBe(26 * MINUTE);
    // The keep run hands on well inside even the docs' 10 minutes.
    expect(KEEP_RUN_MS).toBeLessThan(10 * MINUTE);
  });

  test('the imagery lease stays 15 minutes: its runs stop themselves inside it, not at the limit', () => {
    expect(LEASE_MS).toBe(15 * MINUTE);
    expect(LEASE_MS).toBeLessThan(CONVEX_ACTION_LIMIT_MS);
  });
});
