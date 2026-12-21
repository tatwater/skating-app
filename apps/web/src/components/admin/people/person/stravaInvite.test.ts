import { STRAVA_GATE_WORDS as W } from '@skating/core';
import { describe, expect, it } from 'vitest';

import type { LeverButton } from './levers';
import { type StravaGateRead, stravaInviteRow } from './stravaInvite';

const read = (over: Partial<NonNullable<StravaGateRead>> = {}): NonNullable<StravaGateRead> => ({
  invited: false,
  invitedAt: null,
  connected: false,
  used: 3,
  cap: 10,
  full: false,
  leaving: false,
  ...over,
});

const only = (buttons: readonly LeverButton[]) => {
  expect(buttons).toHaveLength(1);
  return buttons[0] as LeverButton;
};

describe('the Strava row on a person’s Can do', () => {
  it('draws nothing for a moderator (the read answers null) or while loading', () => {
    expect(stravaInviteRow(null)).toBeNull();
    expect(stravaInviteRow(undefined)).toBeNull();
  });

  it('offers Invite, at once, while a place is free', () => {
    const row = stravaInviteRow(read());
    expect(row).toMatchObject({
      key: 'strava',
      label: 'Strava',
      status: 'Not invited',
      tone: 'quiet',
      second: '3 of 10 places used',
    });
    expect(only(row?.buttons ?? [])).toEqual({
      id: 'strava-invite',
      label: 'Invite',
      opens: { kind: 'now', action: { kind: 'strava', invite: true } },
    });
  });

  it('draws Invite refused, with why, once every place is taken', () => {
    const button = only(stravaInviteRow(read({ used: 10, full: true }))?.buttons ?? []);
    expect(button).toEqual({
      id: 'strava-invite',
      label: 'Invite',
      refused: { title: 'All 10 places are taken', body: W.fullBody },
    });
  });

  it('offers Withdraw, asking why, and says a connection made stays', () => {
    const row = stravaInviteRow(read({ invited: true, invitedAt: 1 }));
    expect(row).toMatchObject({ status: 'Invited · Not connected yet', tone: 'ok' });
    const button = only(row?.buttons ?? []);
    if (!('opens' in button) || button.opens.kind !== 'reason') throw new Error('not a reason ask');
    expect(button.opens.ask).toMatchObject({
      title: 'Withdraw their Strava invitation?',
      description: W.withdrawBody,
      confirm: 'Withdraw',
    });
    expect(button.opens.ask.action('swap')).toEqual({
      kind: 'strava',
      invite: false,
      reason: 'swap',
    });

    const connected = only(
      stravaInviteRow(read({ invited: true, connected: true }))?.buttons ?? [],
    );
    if (!('opens' in connected) || connected.opens.kind !== 'reason') throw new Error('no ask');
    expect(connected.opens.ask.description).toBe(W.withdrawBodyConnected);
    expect(stravaInviteRow(read({ invited: true, connected: true }))?.status).toBe(
      'Invited · Connected',
    );
  });

  it('reads a connection made before the gate, and lets it be invited at the cap', () => {
    const row = stravaInviteRow(read({ connected: true, used: 10, full: false }));
    expect(row).toMatchObject({ status: 'Connected · Not invited', tone: 'ok' });
    expect(only(row?.buttons ?? [])).toMatchObject({ opens: { kind: 'now' } });
  });

  it('says a count it couldn’t make as such, never as places taken', () => {
    const button = only(stravaInviteRow(read({ used: null, full: true }))?.buttons ?? []);
    expect(button).toMatchObject({
      refused: { title: 'Couldn’t count the places', body: 'Try again in a moment.' },
    });
  });

  it('offers nothing to an account on its way out, and no count it couldn’t make', () => {
    const row = stravaInviteRow(read({ leaving: true, used: null, full: true }));
    expect(row?.buttons).toEqual([]);
    expect(row).not.toHaveProperty('second');
  });
});
