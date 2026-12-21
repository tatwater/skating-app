import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

import type { LeverButton, LeverRow } from './levers';

/** What the admin's read answers: per watch maker, their invitation and connection. */
export type WatchGateRead = FunctionReturnType<typeof api.watchGate.forPerson>;
type WatchGateEntry = NonNullable<WatchGateRead>[number];

/** The admin's words for a watch maker's row on a person's page, and its receipts. */
export const WATCH_INVITE_WORDS = {
  statusInvitedConnected: 'Invited · Connected',
  statusInvited: 'Invited · Not connected yet',
  statusConnectedOnly: 'Connected · Not invited',
  statusNone: 'Not invited',
  invite: 'Invite',
  withdraw: 'Withdraw',
  withdrawTitle: (brand: string): string => `Withdraw their ${brand} invitation?`,
  withdrawBody: (brand: string): string => `They won’t see ${brand} in Settings anymore.`,
  withdrawBodyConnected:
    'They stay connected until they disconnect, but they won’t be able to connect again.',
  withdrawConfirm: 'Withdraw',
  invitedReceipt: (name: string, brand: string): string => `${name} can connect ${brand}`,
  invitedReceiptBody: 'They’ll see it in Settings, under Reports and tracks.',
  withdrawnReceipt: (name: string, brand: string): string => `${name} can’t connect ${brand} now`,
} as const;

const W = WATCH_INVITE_WORDS;

/**
 * **A watch maker's invitation row** on a person's *Can do*, one per maker still by invitation, from
 * `watchGate.forPerson` — pure. Admins only: the read answers `null` to anyone else, and so does
 * this (no rows). Drawn on the admin's own page too, so the founder can invite himself first.
 *
 * - *Invite* while they aren't invited; not drawn for an account on its way out (the server would
 *   refuse it). There's no cap to count, unlike Strava's.
 * - *Withdraw* while they are; it asks why, and says a connection already made stays.
 *
 * A maker open to everyone has nothing to offer here, so it has no row. Goes with the gate.
 */
export function watchInviteRows(read: WatchGateRead | undefined): LeverRow[] {
  if (read == null) return [];
  return read.filter((entry) => entry.byInvitation).map(watchInviteRow);
}

function watchInviteRow(entry: WatchGateEntry): LeverRow {
  const { provider, brand } = entry;
  const buttons: LeverButton[] = [];
  if (entry.invited) {
    buttons.push({
      id: `watch-${provider}-withdraw`,
      label: W.withdraw,
      opens: {
        kind: 'reason',
        ask: {
          title: W.withdrawTitle(brand),
          description: entry.connected ? W.withdrawBodyConnected : W.withdrawBody(brand),
          confirm: W.withdrawConfirm,
          action: (reason) => ({ kind: 'watch', provider, invite: false, reason }),
        },
      },
    });
  } else if (!entry.leaving) {
    buttons.push({
      id: `watch-${provider}-invite`,
      label: W.invite,
      opens: { kind: 'now', action: { kind: 'watch', provider, invite: true } },
    });
  }
  return {
    key: `watch-${provider}`,
    label: brand,
    status: entry.invited
      ? entry.connected
        ? W.statusInvitedConnected
        : W.statusInvited
      : entry.connected
        ? W.statusConnectedOnly
        : W.statusNone,
    tone: entry.invited || entry.connected ? 'ok' : 'quiet',
    buttons,
  };
}
