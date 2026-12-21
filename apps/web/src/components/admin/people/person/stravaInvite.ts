import type { api } from '@skating/convex/api';
import { STRAVA_GATE_WORDS as W } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import type { LeverButton, LeverRow } from './levers';

/** What the admin's read answers: their invitation, connection and the places used. */
export type StravaGateRead = FunctionReturnType<typeof api.stravaGate.forPerson>;

/**
 * **The Strava gate's row** on a person's *Can do* (D481), from `stravaGate.forPerson` — pure.
 * Admins only: the read answers `null` to anyone else, and so does this (no row). Unlike the other
 * levers it is drawn on the admin's own page too, so the founder can invite himself.
 *
 * - *Invite* while they aren't invited and a place is free; drawn disabled, with why, once every
 *   place is taken (invited or connected) — the server would refuse it. Not drawn for an account on
 *   its way out.
 * - *Withdraw* while they are; it asks why, and says a connection already made stays.
 *
 * Goes with the gate (`plans/backlog/partnerships.md`, *Removing the Strava gate*).
 */
export function stravaInviteRow(read: StravaGateRead | undefined): LeverRow | null {
  if (read == null) return null;
  const buttons: LeverButton[] = [];
  if (read.invited) {
    buttons.push({
      id: 'strava-withdraw',
      label: W.withdraw,
      opens: {
        kind: 'reason',
        ask: {
          title: W.withdrawTitle,
          description: read.connected ? W.withdrawBodyConnected : W.withdrawBody,
          confirm: W.withdrawConfirm,
          action: (reason) => ({ kind: 'strava', invite: false, reason }),
        },
      },
    });
  } else if (!read.leaving) {
    buttons.push(
      read.full
        ? {
            id: 'strava-invite',
            label: W.invite,
            // A count that couldn't be made is said as such, never as places taken.
            refused:
              read.used === null
                ? { title: W.uncountedTitle, body: W.uncountedBody }
                : { title: W.fullTitle(read.cap), body: W.fullBody },
          }
        : {
            id: 'strava-invite',
            label: W.invite,
            opens: { kind: 'now', action: { kind: 'strava', invite: true } },
          },
    );
  }
  return {
    key: 'strava',
    label: W.rowLabel,
    status: read.invited
      ? read.connected
        ? W.statusInvitedConnected
        : W.statusInvited
      : read.connected
        ? W.statusConnectedOnly
        : W.statusNone,
    tone: read.invited || read.connected ? 'ok' : 'quiet',
    // `null` used is a count that couldn't be made: no line rather than a wrong one.
    ...(read.used !== null && { second: W.used(read.used, read.cap) }),
    buttons,
  };
}
