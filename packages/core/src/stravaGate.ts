/**
 * **The Strava gate's words** (D481): every line the gate puts on a screen, in a toast or in a
 * refusal, in one place, so the gate comes out whole.
 *
 * Why there is a gate: Strava lets an app connect ten athletes, and reviews a request for more only
 * once all ten are used. So the founder invites ten people of his choosing, and everyone else reads
 * Strava as coming soon, the way Garmin does. The server's half is `convex/lib/stravaGate.ts`; how to
 * take the whole gate out is in `plans/backlog/partnerships.md` (*Removing the Strava gate*).
 */

export const STRAVA_GATE_WORDS = {
  // ── The skater's Settings row, for someone not invited and not connected ─────────────────────
  /** The state line, Garmin's own. */
  soonState: 'Not available yet',
  soonBadge: 'Coming soon',
  soonBody:
    'Skates you record in the Gli mobile app will go to your own Strava account. We’re opening it up to a few skaters at a time.',
  /** Account's one-line summary of connected accounts, when neither is open to them. */
  soonSummary: 'Strava and Garmin coming soon',

  // ── Refusals a skater can meet ────────────────────────────────────────────────────────────────
  /** Connect refused for someone not invited: the server's words, and the toast after a callback. */
  notInvited: 'Strava isn’t open to everyone on Gli yet. We’re letting a few skaters in at a time.',

  // ── The admin's row on a person's page (People) ───────────────────────────────────────────────
  rowLabel: 'Strava',
  statusInvitedConnected: 'Invited · Connected',
  statusInvited: 'Invited · Not connected yet',
  statusConnectedOnly: 'Connected · Not invited',
  statusNone: 'Not invited',
  /** The row's second line: how many of the cap are taken, invited or connected. */
  used: (used: number, cap: number): string => `${used} of ${cap} places used`,
  invite: 'Invite',
  withdraw: 'Withdraw',
  /** The disabled *Invite*'s tooltip when every place is taken. */
  fullTitle: (cap: number): string => `All ${cap} places are taken`,
  fullBody: 'Withdraw an invitation first. Strava won’t take more until it reviews Gli.',
  uncountedTitle: 'Couldn’t count the places',
  uncountedBody: 'Try again in a moment.',
  withdrawTitle: 'Withdraw their Strava invitation?',
  withdrawBody: 'They won’t see Connect with Strava anymore.',
  withdrawBodyConnected:
    'They stay connected until they disconnect, but they won’t be able to connect again.',
  withdrawConfirm: 'Withdraw',
  /** The toast after an invitation or a withdrawal lands. */
  invitedReceipt: (name: string): string => `${name} can connect Strava`,
  invitedReceiptBody: 'They’ll see Connect with Strava in Settings.',
  withdrawnReceipt: (name: string): string => `${name} can’t connect Strava now`,

  // ── The server's refusals to an admin ─────────────────────────────────────────────────────────
  refuseFull: (cap: number): string =>
    `All ${cap} Strava places are taken (invited or connected). Withdraw an invitation first.`,
  refuseAlready: 'They’re already invited to connect Strava',
  refuseNotInvited: 'They aren’t invited to connect Strava',
  refuseLeaving: 'Their account is being deleted, so they can’t be invited',
  refuseUncounted: 'Couldn’t count the Strava places just now. Try again in a moment.',
  /** The audit row's reason when the admin typed none (an invitation asks none). */
  invitedReason: 'Can connect Strava',

  // ── Their History, the console's audit feed and their own data export ─────────────────────────
  historyInvited: (who: string): string => `Invited ${who} to connect Strava`,
  historyWithdrawn: (who: string): string => `Withdrew ${who}’s Strava invitation`,
  labelInvited: 'Invited to Strava',
  labelWithdrawn: 'Withdrew a Strava invitation',
  exportInvited: 'You were invited to connect Strava',
  exportWithdrawn: 'Your invitation to connect Strava was withdrawn',
} as const;
