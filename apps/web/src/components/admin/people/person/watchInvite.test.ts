import { describe, expect, it } from 'vitest';

import type { LeverButton } from './levers';
import { WATCH_INVITE_WORDS as W, type WatchGateRead, watchInviteRows } from './watchInvite';

type Entry = NonNullable<WatchGateRead>[number];
const entry = (over: Partial<Entry> = {}): Entry => ({
  provider: 'garmin',
  brand: 'Garmin',
  byInvitation: true,
  invited: false,
  invitedAt: null,
  connected: false,
  leaving: false,
  ...over,
});

const only = (buttons: readonly LeverButton[]) => {
  expect(buttons).toHaveLength(1);
  return buttons[0] as LeverButton;
};

describe('a watch maker’s row on a person’s Can do', () => {
  it('draws nothing for a moderator (the read answers null) or while loading', () => {
    expect(watchInviteRows(null)).toEqual([]);
    expect(watchInviteRows(undefined)).toEqual([]);
  });

  it('draws no row for a maker open to everyone', () => {
    expect(watchInviteRows([entry({ byInvitation: false })])).toEqual([]);
  });

  it('offers Invite, at once, to someone not invited', () => {
    const [row] = watchInviteRows([entry()]);
    expect(row).toMatchObject({
      key: 'watch-garmin',
      label: 'Garmin',
      status: W.statusNone,
      tone: 'quiet',
    });
    const button = only(row?.buttons ?? []);
    expect(button).toMatchObject({
      id: 'watch-garmin-invite',
      label: 'Invite',
      opens: { kind: 'now', action: { kind: 'watch', provider: 'garmin', invite: true } },
    });
  });

  it('offers nothing to an account on its way out', () => {
    expect(watchInviteRows([entry({ leaving: true })])[0]?.buttons).toEqual([]);
  });

  it('offers Withdraw with a reason to an invitee, saying a connection stays', () => {
    const [row] = watchInviteRows([entry({ invited: true })]);
    expect(row).toMatchObject({ status: W.statusInvited, tone: 'ok' });
    const button = only(row?.buttons ?? []);
    if (!('opens' in button) || button.opens.kind !== 'reason')
      throw new Error('expected a reason ask');
    expect(button.opens.ask.title).toBe('Withdraw their Garmin invitation?');
    expect(button.opens.ask.description).toBe('They won’t see Garmin in Settings anymore.');
    expect(button.opens.ask.action('Trial over')).toEqual({
      kind: 'watch',
      provider: 'garmin',
      invite: false,
      reason: 'Trial over',
    });
    const [connected] = watchInviteRows([entry({ invited: true, connected: true })]);
    expect(connected?.status).toBe(W.statusInvitedConnected);
    const ask = only(connected?.buttons ?? []);
    expect('opens' in ask && ask.opens.kind === 'reason' && ask.opens.ask.description).toBe(
      W.withdrawBodyConnected,
    );
  });

  it('says a connection that outlived its invitation', () => {
    const [row] = watchInviteRows([entry({ connected: true })]);
    expect(row).toMatchObject({ status: W.statusConnectedOnly, tone: 'ok' });
  });
});
