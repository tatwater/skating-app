/**
 * The undo registry (D226, B01 §11): for every audited verb, what undoes it.
 *
 * An undo runs the verb's **inverse through the same internal path the forward action uses**, so the
 * side effects run again too (a post's restore brings back the reports it hid; a sub-area redraw
 * re-stamps; a lifted ban unlocks Clerk). An inverse may restore the fields the forward write
 * changed, from before-values it recorded (`auditSnapshots`), through the forward paths' side
 * effects — never a bare patch of a row back to its snapshot that skips them (D291). A redraw's undo
 * puts its outline back through the setter; the unmerge (`unmerge.ts`) re-points each moved row as
 * the merge did (a report's bay join re-mirrored, an ask or a flag re-keyed into its Inbox item),
 * puts back on each bay and landmark only the fields the merge wrote — and only while each still
 * holds the merge's value — then re-cells, re-names and re-stamps both bodies, and recomputes every
 * derived fact through the path that keeps it.
 *
 * Each rule says:
 * - `undo`: how the action is undone —
 *   - `inverse`: a different verb that already exists (`hide` → `restore`);
 *   - `setPrev`: the same setter, given the value the row recorded as `prev`;
 *   - `remove`: soft-remove what the action created;
 *   - `later`: the inverse arrives with the workstream that draws its screen (B01 §8);
 *   - `none`: not undoable, and the dialog says why before the action runs;
 * - `takesAway(value)`: whether *setting* this value takes something away from skaters — D226's reason
 *   rule. An undo asks a reason when the value it puts back takes something away;
 * - `capability`: what the person undoing must hold (D217). Undo is never shown to someone who could
 *   not perform the inverse.
 *
 * `undoPolicy.test.ts` holds the table exhaustive over `MODERATION_ACTIONS`.
 */

import { type Capability, effectiveBountyLimitOf, ROLE_RANK, type UserRole } from '@skating/core';
import type { ModerationAction, ModerationTargetType } from './audit';

export type Workstream = '§2 Inbox' | '§3 Body console' | '§4 Corpus' | '§6 Season';

/**
 * What an operator is told a `later` undo waits on: the console mode it arrives with, in plain words.
 * The workstream token is the plan's bookkeeping; a reason shown in History or a toast never carries
 * a plan token (no `§`, no D#).
 */
export const WORKSTREAM_MODE: Record<Workstream, string> = {
  '§2 Inbox': 'the Inbox',
  '§3 Body console': 'the Body console',
  '§4 Corpus': 'Corpus',
  '§6 Season': 'the Season page',
};

export type UndoKind =
  | { kind: 'inverse'; inverse: ModerationAction | 'priorStatus' }
  | { kind: 'setPrev' }
  | { kind: 'remove' }
  | { kind: 'later'; workstream: Workstream; plan: string }
  | { kind: 'none'; why: string };

export interface UndoRule {
  undo: UndoKind;
  /** Whether putting this value in place takes something away from skaters (D226). */
  takesAway: (value?: unknown) => boolean;
  /** What the undoer must hold — per target where a verb is shared across kinds. */
  capability: Capability | ((targetType: ModerationTargetType) => Capability);
}

/**
 * The shared verbs (`hide`, `remove`, `restore`) act on content and on corpus objects alike; the
 * lever is the target's, not the verb's.
 */
const byTarget = (targetType: ModerationTargetType): Capability => {
  switch (targetType) {
    case 'waterbody':
      return 'body.remove';
    case 'waterBodySubArea':
      return 'body.shape';
    case 'bodyLandmark':
      return 'body.places';
    case 'putIn':
    case 'parkingArea':
      return 'body.access';
    default:
      return 'content.moderate';
  }
};

/** The capability an undo of `row` needs. */
export function undoCapability(rule: UndoRule, targetType: ModerationTargetType): Capability {
  return typeof rule.capability === 'function' ? rule.capability(targetType) : rule.capability;
}

const always = () => true;

/** Whether a role change `{ from, to }` moves the person down. */
function roleDown(value?: unknown): boolean {
  const { from, to } = (value ?? {}) as { from?: UserRole; to?: UserRole };
  return from !== undefined && to !== undefined && ROLE_RANK[to] < ROLE_RANK[from];
}
const never = () => false;

/** Whether a pin list moving `{ from, to }` drops any pin `from` held. */
function pinRemoved(value?: unknown): boolean {
  const { from, to } = (value ?? {}) as { from?: readonly string[]; to?: readonly string[] };
  return Array.isArray(from) && from.some((k) => !(to ?? []).includes(k));
}

const inverse = (verb: ModerationAction | 'priorStatus'): UndoKind => ({
  kind: 'inverse',
  inverse: verb,
});
const setPrev: UndoKind = { kind: 'setPrev' };
const remove: UndoKind = { kind: 'remove' };
const later = (workstream: Workstream, plan: string): UndoKind => ({
  kind: 'later',
  workstream,
  plan,
});

export const UNDO_POLICY: Record<ModerationAction, UndoRule> = {
  // ── Content (reports, posts, comments, hazards, photos; sub-areas and landmarks share the verbs) ──
  hide: { undo: inverse('restore'), takesAway: always, capability: byTarget },
  remove: { undo: inverse('restore'), takesAway: always, capability: byTarget },
  restore: { undo: inverse('priorStatus'), takesAway: never, capability: byTarget },
  author_delete: {
    undo: {
      kind: 'none',
      why: "The author deleted this, and an author's deletion is final: nothing brings it back.",
    },
    takesAway: always,
    capability: 'content.moderate',
  },
  // An overturn takes a verdict off a person's record; putting it back is a new verdict, with its
  // own reason, not an undo (D248).
  overturn_verdict: {
    undo: {
      kind: 'none',
      why: 'To put the verdict back, record it again: Hide or Remove, or Retract on an alert.',
    },
    takesAway: never,
    // The lever the overturn itself takes: an alert's is the alert lever (`moderation.overturnVerdict`).
    capability: (targetType) =>
      targetType === 'accessAlert' ? 'access.alert' : 'content.moderate',
  },
  // Erased is gone: nothing is left to put back (D248).
  erase: {
    undo: { kind: 'none', why: 'This was erased, so there is nothing left to bring back.' },
    takesAway: always,
    capability: 'content.moderate',
  },

  // An accident report's levers (D503). The cleared words named someone who asked to be left out, so
  // the clearing keeps no copy to put back; the report, and its place in the feed, never moved.
  clear_rescue_words: {
    undo: { kind: 'none', why: 'The words are cleared. Only the author can write them again.' },
    takesAway: always,
    capability: 'content.moderate',
  },
  hide_from_strip: {
    undo: { kind: 'none', why: 'It stays out of the strip. The report is still in Latest.' },
    takesAway: always,
    capability: 'content.moderate',
  },
  // Each is the other's way back, pressed on the report, where whoever presses it reads the answer the
  // author gives today. The row can't say which one was shown, so History doesn't offer it.
  show_accident_outcome: {
    undo: {
      kind: 'none',
      why: 'To take it off again, press “Stop showing how everyone is” on the report.',
    },
    takesAway: never,
    capability: 'content.moderate',
  },
  hide_accident_outcome: {
    undo: { kind: 'none', why: 'To show it again, press “Show how everyone is” on the report.' },
    takesAway: always,
    capability: 'content.moderate',
  },

  // The reporter's own "it's open" (founder ruling, 2026-11-13): theirs to say, not a moderator's to
  // take back. A moderator who thinks it still stands pins it again.
  author_resolve_access_alert: {
    undo: {
      kind: 'none',
      why: 'The person who reported it said it has cleared. Pin it again if it still stands.',
    },
    takesAway: never,
    capability: 'access.alert',
  },

  // ── People ──────────────────────────────────────────────────────────────────────────────────────
  ban: { undo: inverse('unban'), takesAway: always, capability: 'people.discipline' },
  suspend: { undo: inverse('unban'), takesAway: always, capability: 'people.discipline' },
  unban: { undo: setPrev, takesAway: never, capability: 'people.discipline' },
  set_posting_permission: {
    undo: setPrev,
    // Restricting takes a right away (flagging included, D222); restoring it gives one back. A bounty
    // limit takes away when it lowers the limit in force: `{ from, to }`, each a limit or `null` for
    // the global cap.
    takesAway: (value) => {
      if (typeof value === 'object' && value !== null && 'to' in value) {
        const { from, to } = value as { from: number | null; to: number | null };
        return effectiveBountyLimitOf(to) < effectiveBountyLimitOf(from);
      }
      return value === false;
    },
    capability: 'people.discipline',
  },
  // A demotion asks why; a promotion does not (D226; the founder, 2026-11-14). `{ from, to }`.
  grant_role: { undo: setPrev, takesAway: roleDown, capability: 'people.role' },
  revoke_role: { undo: setPrev, takesAway: roleDown, capability: 'people.role' },
  // Ledger editing (D227): only a holder gives or takes it, so only a holder undoes either. Giving it
  // asks no reason; taking it does — so undoing a grant asks why, and undoing a revoke does not.
  grant_ledger_editor: {
    undo: inverse('revoke_ledger_editor'),
    takesAway: never,
    capability: 'machinery.ledger',
  },
  revoke_ledger_editor: {
    undo: inverse('grant_ledger_editor'),
    takesAway: always,
    capability: 'machinery.ledger',
  },
  // The expensive-runs grant (D426), by the same rules: only a holder undoes either.
  grant_expensive_runs: {
    undo: inverse('revoke_expensive_runs'),
    takesAway: never,
    capability: 'machinery.expensive',
  },
  revoke_expensive_runs: {
    undo: inverse('grant_expensive_runs'),
    takesAway: always,
    capability: 'machinery.expensive',
  },
  // The Strava gate (D481): an invitation is withdrawn, a withdrawal invited again (`lib/stravaGate`).
  // When the gate goes, both become `none` ("Strava is open to everyone now") and the verbs stay.
  invite_to_strava: {
    undo: inverse('withdraw_strava_invite'),
    takesAway: never,
    capability: 'people.strava',
  },
  withdraw_strava_invite: {
    undo: inverse('invite_to_strava'),
    takesAway: always,
    capability: 'people.strava',
  },
  // A watch maker's invitation list (B09 §9), the same pair (`lib/watchGate`). When no maker is by
  // invitation, both become `none` and the verbs stay.
  invite_to_watch: {
    undo: inverse('withdraw_watch_invite'),
    takesAway: never,
    capability: 'people.watch',
  },
  withdraw_watch_invite: {
    undo: inverse('invite_to_watch'),
    takesAway: always,
    capability: 'people.watch',
  },
  // A name changed on the person's request (D476). The row keeps no name, so there is nothing to put
  // back from it; a mistake is changed again the same way.
  change_name: {
    undo: { kind: 'none', why: 'Change the name again, on the person’s word, to put it right.' },
    takesAway: never,
    capability: 'people.name',
  },

  // ── Bodies ──────────────────────────────────────────────────────────────────────────────────────
  // The unmerge (B01-5d, D291): from the change set the merge recorded, through the forward paths.
  merge_waterbody: {
    undo: inverse('unmerge_waterbody'),
    takesAway: always,
    capability: 'corpus.duplicates',
  },
  // "Merge it again" is a fresh merge, with its own change set — never an undo of the unmerge.
  unmerge_waterbody: {
    undo: {
      kind: 'none',
      why: 'To put them back together, merge them again.',
    },
    takesAway: never,
    capability: 'corpus.duplicates',
  },
  // *Not duplicates* (B01-7b): each body flagged again from the `prev` the dismissal recorded, and
  // the pair reopened by the engine (GR7). A dismissal from before 7b recorded none: refused in words.
  dismiss_duplicate: {
    undo: inverse('redup_bodies'),
    takesAway: never,
    capability: 'corpus.duplicates',
  },
  // Saying they are distinct again is a decision with its own row, made from the lane (B01-7b).
  redup_bodies: {
    undo: { kind: 'none', why: 'To say they are distinct again, decide it from the lane.' },
    takesAway: never,
    capability: 'corpus.duplicates',
  },
  // Both reviews go back to pending (B01-5): the policy's pure inverse, not the opposite review (D247).
  approve_waterbody: {
    undo: inverse('return_to_review'),
    takesAway: never,
    capability: 'inbox.drawnBody',
  },
  reject_waterbody: {
    undo: inverse('return_to_review'),
    takesAway: always,
    capability: 'inbox.drawnBody',
  },
  // A boost value never takes anything away by itself; but a boost can wake a shelved body, and
  // undoing that boost shelves it again — the handler asks a reason in that case (undoHandlersBody).
  set_curated_boost: { undo: setPrev, takesAway: never, capability: 'body.identity' },
  set_reference_links: { undo: setPrev, takesAway: never, capability: 'body.identity' },
  set_aliases: { undo: setPrev, takesAway: never, capability: 'body.identity' },
  set_class: { undo: setPrev, takesAway: never, capability: 'body.identity' },
  // Removing any pin takes a body out of a town (and maybe a state's filter); only adding gives. The
  // list alone can't tell which, so the value is the move `{ from, to }` — the one rule the forward
  // write and its undo handler both ask, as a role change is.
  set_moderator_towns: { undo: setPrev, takesAway: pinRemoved, capability: 'body.identity' },
  set_water_body_name: { undo: setPrev, takesAway: never, capability: 'body.identity' },
  set_included_by_request: {
    undo: setPrev,
    takesAway: (included) => included === false,
    capability: 'body.standing',
  },
  set_standing: {
    undo: setPrev,
    takesAway: (standing) => standing !== 'active',
    capability: 'body.standing',
  },
  // The machine's standing rows undo like a person's: the rule reads the standing put back.
  activate_body: {
    undo: setPrev,
    takesAway: (standing) => standing !== 'active',
    capability: 'body.standing',
  },
  demote_body: {
    undo: setPrev,
    takesAway: (standing) => standing !== 'active',
    capability: 'body.standing',
  },
  set_weather_sample_points: { undo: setPrev, takesAway: never, capability: 'body.water' },
  set_lake_depth: { undo: setPrev, takesAway: never, capability: 'body.water' },
  choose_depth_source: { undo: setPrev, takesAway: never, capability: 'body.water' },
  // Undoing a show takes a pass from skaters again; undoing a hide gives it back.
  set_imagery_override: {
    undo: setPrev,
    takesAway: (action) => action === 'hide',
    capability: 'machinery.imagery',
  },
  set_satellite_imagery: {
    undo: setPrev,
    // `off` withholds the link (D70/D75); `auto` and `on` give it.
    takesAway: (mode) => mode === 'off',
    capability: 'body.water',
  },

  // ── Requests and flags ──────────────────────────────────────────────────────────────────────────
  // Reopened with every sibling the decision closed (B01-5); an approval's body-side row is undone
  // first, through its own handler and capability.
  approve_request: {
    undo: inverse('reopen_request'),
    takesAway: never,
    capability: 'inbox.request',
  },

  decline_request: {
    undo: inverse('reopen_request'),
    takesAway: always,
    capability: 'inbox.request',
  },

  // Reopened with every flag the decision closed (B01-5); a verdict message still settling is dropped.
  resolve_flag: {
    undo: inverse('reopen_flag'),
    takesAway: always,
    capability: 'inbox.flag',
  },

  dismiss_flag: {
    undo: inverse('reopen_flag'),
    takesAway: never,
    capability: 'inbox.flag',
  },

  // The Inbox's own inverses (B01-5), each undone by deciding again as before: a reopened flag
  // closes with its prior resolution; a reopened decline declines the same asks again. A reopened
  // approval is approved again from the Inbox (its handler says so): undo never re-runs a body act.
  reopen_flag: {
    undo: inverse('priorStatus'),
    takesAway: (resolution) => resolution === 'actioned',
    capability: 'inbox.flag',
  },
  reopen_request: {
    undo: inverse('decline_request'),
    takesAway: never,
    capability: 'inbox.request',
  },
  // Its undo reviews the drawing again as the row it took back had it; a rejection takes it off the
  // map, so putting one back asks why. The value is the review status put in place.
  return_to_review: {
    undo: inverse('priorStatus'),
    takesAway: (reviewStatus) => reviewStatus === 'rejected',
    capability: 'inbox.drawnBody',
  },
  // Its undo retracts the alert again, through the same retraction (which records `prev` anew).
  unretract_access_alert: {
    undo: inverse('retract_access_alert'),
    takesAway: never,
    capability: 'access.alert',
  },

  // ── Hazards, features, recurrence ───────────────────────────────────────────────────────────────
  promote_body_feature: {
    undo: inverse('demote_body_feature'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  update_body_feature_shape: { undo: setPrev, takesAway: never, capability: 'corpus.preIce' },
  // B01-7d (GR46): a demote records what it cleared (`prev`, its members in a snapshot); its undo is
  // the reactivation, every link put back while still free, refused whole if re-promoted since.
  demote_body_feature: {
    undo: inverse('reactivate_body_feature'),
    takesAway: always,
    capability: 'corpus.preIce',
  },
  promote_recurrence: {
    undo: inverse('demote_body_feature'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  suppress_recurrence: {
    undo: inverse('unsuppress_recurrence'),
    takesAway: always,
    capability: 'corpus.preIce',
  },
  unsuppress_recurrence: {
    undo: inverse('suppress_recurrence'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  merge_hazards: {
    undo: inverse('unmerge_hazards'),
    takesAway: always,
    capability: 'corpus.preIce',
  },
  // B01-7d (GR47): an unmerge records each pin's `noMergeWith` before (`prev`); its undo merges the pair
  // again through `lib/hazardMerge` with the operator as actor, the entries it added taken back.
  unmerge_hazards: {
    undo: inverse('merge_hazards'),
    takesAway: never,
    capability: 'corpus.preIce',
  },

  // ── Sub-areas ───────────────────────────────────────────────────────────────────────────────────
  create_sub_area: { undo: remove, takesAway: never, capability: 'body.shape' },
  redraw_sub_area: { undo: setPrev, takesAway: never, capability: 'body.shape' },
  rename_sub_area: { undo: setPrev, takesAway: never, capability: 'body.shape' },

  // ── Access ──────────────────────────────────────────────────────────────────────────────────────
  // B01-3d: a promotion's undo puts the launch's source and name back (taking official status away,
  // so it asks a reason); the undo of that undo promotes again (giving, so it asks none). B01-6b
  // (D313): a put-in placed by hand (`placed`, or a row from before the direction was recorded) is
  // removed by its undo — taking it away, so asking a reason — and undoing that removal (`unplaced`)
  // places it again, asking none. `takesAway` is read with the row's direction: whether undoing it
  // takes something away.
  set_put_in: {
    undo: setPrev,
    takesAway: (direction) => direction !== 'demoted' && direction !== 'unplaced',
    capability: 'body.access',
  },
  // One verb, two targets (B01-6b, D313). On a lot (`parkingArea`): a lot placed by hand is deleted
  // with its lake links by its undo — taking it away, so asking a reason — refused once a put-in links
  // to it; undoing that removal places it again. An edit of an existing lot has no undo yet (Bo22's).
  // On a put-in: a link's undo restores only which lot (or none), and the walk is routed again; it
  // takes nothing away. `takesAway` is read with whether the undo removes a lot.
  set_parking_area: {
    undo: setPrev,
    takesAway: (removesLot) => removesLot === true,
    capability: 'body.access',
  },
  set_approach_kind: { undo: setPrev, takesAway: never, capability: 'body.access' },
  set_posted_access: { undo: setPrev, takesAway: never, capability: 'body.access' },
  pin_access_alert: {
    undo: inverse('unpin_access_alert'),
    takesAway: never,
    capability: 'access.alert',
  },
  unpin_access_alert: {
    undo: inverse('pin_access_alert'),
    takesAway: never,
    capability: 'access.alert',
  },
  // A moderator's retraction of someone else's alert puts it back to the `prev` it recorded (B01-5);
  // one recorded on an alert its author had already retracted is a verdict, reversed by an overturn.
  retract_access_alert: {
    undo: inverse('unretract_access_alert'),
    takesAway: always,
    capability: 'access.alert',
  },
  set_public_access: {
    undo: setPrev,
    // D226: ruling a body closed takes it off the active map and asks why; ruling it open does not.
    takesAway: (access) =>
      typeof access === 'object' &&
      access !== null &&
      (access as { verdict?: string }).verdict === 'none',
    capability: 'access.rule',
  },

  // ── Landmarks ───────────────────────────────────────────────────────────────────────────────────
  create_landmark: { undo: remove, takesAway: never, capability: 'body.places' },
  edit_landmark: { undo: setPrev, takesAway: never, capability: 'body.places' },
  promote_landmark: {
    undo: later(
      '§3 Body console',
      'Restore the landmark; the bay drawn from it stays unless removed too.',
    ),
    takesAway: never,
    capability: 'body.places',
  },

  // ── Support (B01-5f, D284) ─────────────────────────────────────────────────────────────────────
  // Notes and replies are staff's words to staff or to the person who filed; none takes anything away
  // from skaters, so no undo asks a reason. A note's removal and its return undo each other; a reply
  // cancels only while it settles (its handler refuses after: "Sent replies can't be unsent"); a
  // resolve and a reopen undo each other.
  support_note: {
    undo: inverse('remove_support_note'),
    takesAway: never,
    capability: 'inbox.support',
  },
  // Its undo puts the note back, writing `support_note` again for the same note.
  remove_support_note: {
    undo: inverse('support_note'),
    takesAway: never,
    capability: 'inbox.support',
  },
  support_reply: {
    undo: inverse('cancel_support_reply'),
    takesAway: never,
    capability: 'inbox.support',
  },
  // A canceled reply was never sent; sending it now would be a new reply, written as one.
  cancel_support_reply: {
    undo: { kind: 'none', why: 'A canceled reply isn’t sent again; write a new one.' },
    takesAway: never,
    capability: 'inbox.support',
  },
  resolve_ticket: {
    undo: inverse('reopen_ticket'),
    takesAway: never,
    capability: 'inbox.support',
  },
  reopen_ticket: {
    undo: inverse('resolve_ticket'),
    takesAway: never,
    capability: 'inbox.support',
  },
  // B06-6: a kept emailed image deleted by staff. Permanent, as the purge is: its file is deleted in
  // the same write, so there is nothing to put back. Skaters never see these images, so it takes
  // nothing away from them.
  delete_support_image: {
    undo: { kind: 'none', why: 'A deleted image can’t be brought back.' },
    takesAway: never,
    capability: 'inbox.support',
  },
  // B06: a conversation an admin erased for good — its messages, kept images and ledger rows, and,
  // asked to, every conversation from a confirmed sender's address. Nothing is left to put back.
  erase_support_conversation: {
    undo: { kind: 'none', why: 'An erased conversation can’t be brought back.' },
    takesAway: never,
    capability: 'inbox.support.erase',
  },
  // B06 (D458): a legal hold, placed and lifted. Each is undone by the other lever on the
  // conversation, which asks for its own note or its own confirmation; never by an undo.
  hold_support_conversation: {
    undo: { kind: 'none', why: 'Lift the hold from the conversation instead.' },
    takesAway: never,
    capability: 'inbox.support.hold',
  },
  lift_support_hold: {
    undo: { kind: 'none', why: 'Place the hold again from the conversation.' },
    takesAway: never,
    capability: 'inbox.support.hold',
  },
  set_ticket_camera: {
    undo: { kind: 'none', why: 'Pick the right camera on the conversation instead.' },
    takesAway: never,
    capability: 'inbox.support',
  },

  // ── Photos (B01-5e) ────────────────────────────────────────────────────────────────────────────
  // The purge is permanent (§11's *Permanent* row): the bytes are gone, and the removal's dialog says
  // so before it runs. Final, not a placeholder; S5b may refine the words.
  purge_photo: {
    undo: { kind: 'none', why: "The photo's file was deleted 30 days after its removal." },
    takesAway: always,
    capability: 'content.moderate',
  },

  // ── The Corpus tasks (B01-7a) ──────────────────────────────────────────────────────────────────
  // A *Keep* settles an intake question and changes nothing on the body; its undo asks the question
  // again (`undoHandlersCorpus.ts`). Settling changes nothing a skater sees, and neither does putting
  // the question back, so neither asks a reason. A lane's rename or reclass is the Body console's
  // own verb (`set_water_body_name`, `set_class`), undone as it always was — `lib/undo.ts` reopens
  // the task any undone row decided, so no row here names them.
  settle_review_reason: {
    undo: inverse('unsettle_review_reason'),
    takesAway: never,
    capability: 'corpus.intake',
  },
  // Settling again is a decision with its own row, made from the lane, never an undo.
  unsettle_review_reason: {
    undo: { kind: 'none', why: 'Settle it again from its lane.' },
    takesAway: never,
    capability: 'corpus.intake',
  },
  // B01-7c's verbs. A re-fit's settle (GR30) is undone from its `auditSnapshots` snapshot — the outline,
  // mouth, review, stale note and `refitSettled` put back through `rederiveSubArea`, the task reopened
  // by the engine's adoption.
  settle_refit: { undo: setPrev, takesAway: never, capability: 'body.shape' },
  // Place names (B01-7c, GR30): a dismissal and a reopen undo each other; a lake and a name's spellings
  // are set back to the `prev` each recorded. None changes anything a skater sees.
  dismiss_place_name: {
    undo: inverse('reopen_place_name'),
    takesAway: never,
    capability: 'corpus.placeNames',
  },
  reopen_place_name: {
    undo: inverse('dismiss_place_name'),
    takesAway: never,
    capability: 'corpus.placeNames',
  },
  set_place_name_lake: { undo: setPrev, takesAway: never, capability: 'corpus.placeNames' },
  // B01-7d's verbs. A pin left hidden and its reopening undo each other (S8's); nothing either does
  // reaches a skater (last winter's pin stays as the season left it), so neither asks a reason.
  leave_hidden: {
    undo: inverse('reopen_corpus_task'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  reopen_corpus_task: {
    undo: inverse('leave_hidden'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  // Known features (B01-7d, GR46): its undo demotes again, recording anew what it clears.
  reactivate_body_feature: {
    undo: inverse('demote_body_feature'),
    takesAway: never,
    capability: 'corpus.preIce',
  },
  // A recompute rereads the record: there is nothing to put back (GR45).
  recompute_recurrence: {
    undo: {
      kind: 'none',
      why: 'A recompute rereads the pins; recompute again to read them again.',
    },
    takesAway: never,
    capability: 'corpus.preIce',
  },
  set_place_name_spellings: { undo: setPrev, takesAway: never, capability: 'corpus.placeNames' },

  // ── Machinery (B01-8a, D342) ───────────────────────────────────────────────────────────────────
  // A run's mark, wait and request to stop change nothing a skater sees, so none asks a reason. Each
  // forward press is undone by its inverse (`undoHandlersMachinery.ts`), which runs the inverse's own
  // write; an inverse has no undo of its own — the forward press is on the run's page.
  mark_run_failed: {
    undo: inverse('reopen_run'),
    takesAway: never,
    capability: 'machinery.corpus',
  },
  reopen_run: {
    undo: { kind: 'none', why: 'To mark it failed again, mark it from its page.' },
    takesAway: never,
    capability: 'machinery.corpus',
  },
  wait_on_run: {
    undo: inverse('stop_waiting_on_run'),
    takesAway: never,
    capability: 'machinery.corpus',
  },
  stop_waiting_on_run: {
    undo: { kind: 'none', why: 'To wait on it again, press Wait 30 minutes on its page.' },
    takesAway: never,
    capability: 'machinery.corpus',
  },
  request_run_stop: {
    undo: inverse('withdraw_run_stop'),
    takesAway: never,
    capability: 'machinery.corpus',
  },
  withdraw_run_stop: {
    undo: { kind: 'none', why: 'To ask it to stop again, ask from its page.' },
    takesAway: never,
    capability: 'machinery.corpus',
  },

  // ── Machinery › Imagery (B01-8b, D344) ─────────────────────────────────────────────────────────
  // Start and Pause are each other's undo (`undoHandlersMachinery.ts`, S3's), each running the
  // other's own write. Neither changes anything a skater sees on its own (frames reach them through
  // the index, which keeps what it built), so neither asks a reason. The three triggers change
  // nothing a person would put back: each is audited, and its receipt says what it did.
  start_imagery: {
    undo: inverse('pause_imagery'),
    takesAway: never,
    capability: 'machinery.imagery',
  },
  pause_imagery: {
    undo: inverse('start_imagery'),
    takesAway: never,
    capability: 'machinery.imagery',
  },
  poll_imagery: {
    undo: { kind: 'none', why: 'A catalog check only looks; there is nothing to put back.' },
    takesAway: never,
    capability: 'machinery.imagery',
  },
  retry_failed_cuts: {
    undo: { kind: 'none', why: 'The cuts went back in line; they settle as they run.' },
    takesAway: never,
    capability: 'machinery.imagery',
  },
  retry_imagery_now: {
    undo: { kind: 'none', why: 'The wait was lifted; the next run goes as usual.' },
    takesAway: never,
    capability: 'machinery.imagery',
  },

  // ── Machinery › Weather (B01-8c, D350) ─────────────────────────────────────────────────────────
  // *Run now* and *Repair gaps now*: a trigger, so nothing a person would undo — the run itself says
  // who pressed it, and what it fetched it stored as any run does. Generic over the registry (Health's
  // *Run now* reuses the verb); 8c presses only the weather crons, under `machinery.weather`.
  run_cron: {
    undo: { kind: 'none', why: 'A run was started; it finishes on its own like any other.' },
    takesAway: never,
    capability: 'machinery.weather',
  },

  // ── Machinery › Notifications (B01-8g-2, N5) ───────────────────────────────────────────────────
  // *Send a test to me*: the push and the email went to the presser's own devices; nothing to put back.
  send_test_notification: {
    undo: {
      kind: 'none',
      why: 'A test went to your own phones and address; there is nothing to put back.',
    },
    takesAway: never,
    capability: 'machinery.notifications',
  },

  // ── Machinery › Notifications › Groups (B08-3a, D452) ──────────────────────────────────────────
  // A group's fields are put back by saving them again; deleted mail is gone for good (D447).
  save_skating_group: {
    undo: { kind: 'none', why: 'Change the group again to put back what it was.' },
    takesAway: never,
    capability: 'machinery.notifications',
  },
  delete_group_mail: {
    undo: { kind: 'none', why: 'Deleted messages are gone for good.' },
    takesAway: never,
    capability: 'machinery.notifications',
  },

  // ── Machinery › Rollovers (B01-8h-2, V1 (a), V4 (a)) ───────────────────────────────────────────
  // A dry run changed nothing but its own record; a resumed pass is the July path, which no person
  // would put back (its run finishes on its own, and what it files Corpus decides).
  dry_run_rollover: {
    undo: { kind: 'none', why: 'A dry run changes nothing; it finishes on its own.' },
    takesAway: never,
    capability: 'machinery.rollovers',
  },
  resume_rollover_pass: {
    undo: {
      kind: 'none',
      why: 'The pass picked up where it stopped; it finishes on its own like the July run.',
    },
    takesAway: never,
    capability: 'machinery.rollovers',
  },

  // ── Machinery › Cost ledger (B01-8f, D227, D360–D363) ──────────────────────────────────────────
  // Only a holder of ledger editing undoes (D227). Nothing here touches what a skater sees, so none
  // asks a reason. An add undoes to a delete and a delete to its restore, each through the forward
  // write; a change undoes to the fields it replaced (`setPrev`, from the row's `prev`); a rate
  // version undoes by being withdrawn, which puts the version before it back in force (and with it
  // every day's price it repriced). The inverses' own undo is the forward press again.
  add_invoice: {
    undo: inverse('delete_invoice'),
    takesAway: never,
    capability: 'machinery.ledger',
  },
  change_invoice: { undo: setPrev, takesAway: never, capability: 'machinery.ledger' },
  delete_invoice: {
    undo: inverse('restore_invoice'),
    takesAway: never,
    capability: 'machinery.ledger',
  },
  restore_invoice: {
    undo: inverse('delete_invoice'),
    takesAway: never,
    capability: 'machinery.ledger',
  },
  set_rate: {
    undo: inverse('withdraw_rate'),
    takesAway: never,
    capability: 'machinery.ledger',
  },
  withdraw_rate: {
    undo: { kind: 'none', why: 'To put that price or limit back, set it again.' },
    takesAway: never,
    capability: 'machinery.ledger',
  },
  // A version's note, changed in place: its undo puts the note it replaced back (`prev`).
  note_rate: { undo: setPrev, takesAway: never, capability: 'machinery.ledger' },

  // ── Lake cams (B10) ────────────────────────────────────────────────────────────────────────────
  // Each undo puts back the `prev` its row recorded (`undoHandlersCameras.ts`). An owner's "no" is
  // lifted by undoing the row that recorded it, and by no other undo.
  add_lake_cam: {
    undo: inverse('remove_lake_cam'),
    takesAway: never,
    capability: 'body.cameras',
  },
  edit_lake_cam: { undo: setPrev, takesAway: never, capability: 'body.cameras' },
  place_lake_cam: { undo: setPrev, takesAway: never, capability: 'body.cameras' },
  confirm_lake_cam: { undo: setPrev, takesAway: never, capability: 'body.cameras' },
  take_down_lake_cam: {
    undo: inverse('put_back_lake_cam'),
    takesAway: always,
    capability: 'body.cameras',
  },
  put_back_lake_cam: {
    undo: inverse('take_down_lake_cam'),
    takesAway: never,
    capability: 'body.cameras',
  },
  // Its undo puts the owner's "no" back, and with it takes the picture down again.
  restore_lake_cam: {
    undo: inverse('take_down_lake_cam'),
    takesAway: never,
    capability: 'body.cameras',
  },
  hide_lake_cam: {
    undo: inverse('unhide_lake_cam'),
    takesAway: always,
    capability: 'body.cameras',
  },
  unhide_lake_cam: {
    undo: inverse('hide_lake_cam'),
    takesAway: never,
    capability: 'body.cameras',
  },
  say_lake_cam_off: {
    undo: inverse('say_lake_cam_on'),
    takesAway: always,
    capability: 'body.cameras',
  },
  say_lake_cam_on: {
    undo: inverse('say_lake_cam_off'),
    takesAway: never,
    capability: 'body.cameras',
  },
  // Its picture, checks and counts went with it, so there is nothing to put back.
  remove_lake_cam: {
    undo: {
      kind: 'none',
      why: 'A removed camera is gone for good. Add it again if it belongs here.',
    },
    takesAway: always,
    capability: 'body.cameras',
  },
};

/** The verbs whose undo is still owed by a later workstream — the register the build closes. */
export function undoOwed(): { action: ModerationAction; workstream: Workstream; plan: string }[] {
  return (Object.entries(UNDO_POLICY) as [ModerationAction, UndoRule][]).flatMap(
    ([action, rule]) =>
      rule.undo.kind === 'later'
        ? [{ action, workstream: rule.undo.workstream, plan: rule.undo.plan }]
        : [],
  );
}
