import type { Doc } from '@skating/convex/dataModel';
import { STRAVA_GATE_WORDS, WATCH_WORDS } from '@skating/core';

/**
 * An audit row as History reads it, from the operator's side: a past-tense sentence ("Hid a
 * report", "Set the curated boost"), never the verb's code name. Every verb the audit table can hold
 * has its words here — the map is typed over the table's own union, so a verb added on the server
 * without its words fails to compile.
 */

export type AuditAction = Doc<'moderationActions'>['action'];
export type AuditTarget = Doc<'moderationActions'>['targetType'];

/** What a row acted on, with its article: "a report", "an account". */
const TARGET: Record<AuditTarget, string> = {
  report: 'a report',
  post: 'a post',
  comment: 'a comment',
  photo: 'a photo',
  user: 'an account',
  waterbody: 'a body',
  contentFlag: 'a flag',
  hazard: 'a hazard',
  bodyFeature: 'a known feature',
  waterBodySubArea: 'a sub-area',
  hazardRecurrence: 'a recurring hazard',
  putIn: 'a put-in',
  parkingArea: 'a lot',
  accessAlert: 'an access alert',
  waterBodyRequest: 'a request',
  bodyLandmark: 'a landmark',
  corpusPlaceName: 'a place name',
  supportTicket: 'a support ticket',
  importRun: 'an import run',
  imagerySeason: 'a season’s imagery',
  cronJob: 'a cron',
  corpusTask: 'a pass task',
  ledgerInvoice: 'an invoice',
  ledgerRate: 'a rate',
  skatingGroup: 'a skating group',
  lakeCam: 'a lake cam',
};

/** `{t}` is the target's words; a verb with no `{t}` names its subject itself. */
const VERB: Record<AuditAction, string> = {
  hide: 'Hid {t}',
  remove: 'Removed {t}',
  restore: 'Restored {t}',
  author_delete: 'Author deleted {t}',
  overturn_verdict: 'Overturned the verdict on {t}',
  erase: 'Erased {t}',
  ban: 'Banned an account',
  suspend: 'Suspended an account',
  unban: 'Lifted a ban or suspension',
  merge_waterbody: 'Merged a body into another',
  unmerge_waterbody: 'Unmerged a body',
  approve_waterbody: 'Approved a drawn body',
  reject_waterbody: 'Rejected a drawn body',
  set_curated_boost: 'Set the curated boost',
  set_reference_links: 'Set the reference links',
  set_aliases: 'Set the aliases',
  set_class: 'Set the class',
  set_moderator_towns: 'Pinned a body’s towns',
  set_included_by_request: 'Changed whether a body is kept by request',
  set_standing: 'Set a body’s standing',
  activate_body: 'Activated a body',
  demote_body: 'Set a body dormant',
  approve_request: 'Approved a request',
  decline_request: 'Declined a request',
  set_put_in: 'Placed a put-in',
  resolve_flag: 'Actioned a flag',
  dismiss_flag: 'Dismissed a flag',
  grant_role: 'Granted a role',
  revoke_role: 'Revoked a role',
  grant_ledger_editor: 'Gave ledger editing',
  revoke_ledger_editor: 'Took ledger editing',
  grant_expensive_runs: 'Gave expensive runs',
  revoke_expensive_runs: 'Took expensive runs',
  invite_to_strava: STRAVA_GATE_WORDS.labelInvited,
  withdraw_strava_invite: STRAVA_GATE_WORDS.labelWithdrawn,
  invite_to_watch: WATCH_WORDS.labelInvited,
  withdraw_watch_invite: WATCH_WORDS.labelWithdrawn,
  change_name: 'Changed a name',
  set_posting_permission: 'Changed posting rights',
  promote_body_feature: 'Promoted a hazard to a known feature',
  demote_body_feature: 'Demoted a known feature',
  merge_hazards: 'Merged hazards',
  unmerge_hazards: 'Unmerged hazards',
  dismiss_duplicate: 'Said two bodies are distinct',
  redup_bodies: 'Marked bodies duplicates again',
  suppress_recurrence: 'Suppressed a recurring hazard',
  unsuppress_recurrence: 'Brought back a recurring hazard',
  promote_recurrence: 'Promoted a recurring hazard to a known feature',
  set_weather_sample_points: 'Set the weather sample points',
  set_lake_depth: 'Set the depth',
  choose_depth_source: 'Chose the depth source',
  update_body_feature_shape: 'Redrew a known feature',
  set_imagery_override: 'Made a call on a satellite pass',
  create_sub_area: 'Drew a sub-area',
  redraw_sub_area: 'Redrew a sub-area',
  rename_sub_area: 'Renamed a sub-area',
  set_water_body_name: 'Renamed a body',
  set_parking_area: 'Set a lot',
  set_approach_kind: 'Set an approach',
  pin_access_alert: 'Pinned an access alert',
  unpin_access_alert: 'Unpinned an access alert',
  retract_access_alert: 'Retracted an access alert',
  // The Inbox's inverses (B01-5); wording for the copy pass.
  reopen_flag: 'Reopened a flag',
  reopen_request: 'Reopened a request',
  return_to_review: 'Put a drawn body back in review',
  unretract_access_alert: 'Put back an access alert',
  // Support (B01-5f, D284). A reply's row is written when it is sent off to settle, so it says it
  // was written, never that it reached anyone: it may yet be canceled or fail to send.
  support_note: 'Added a staff note to {t}',
  remove_support_note: 'Removed a staff note from {t}',
  support_reply: 'Wrote an email reply on {t}',
  cancel_support_reply: 'Canceled an email reply on {t} before it was sent',
  resolve_ticket: 'Resolved {t}',
  reopen_ticket: 'Reopened {t}',
  // B06-6: a kept emailed image deleted, for good. The label never names the file.
  delete_support_image: 'Deleted an emailed image on {t}',
  // B06: a conversation erased for good. The ticket is gone, so the label names none.
  erase_support_conversation: 'Erased a support conversation',
  // B06 (D458): a legal hold placed and lifted. The row never carries the note.
  hold_support_conversation: 'Kept {t} for a legal reason',
  lift_support_hold: 'Lifted the legal hold on {t}',
  set_ticket_camera: 'Said which camera {t} is about',
  // An accident report's two staff levers (D503).
  clear_rescue_words: 'Cleared who helped on {t}',
  hide_from_strip: 'Took {t} out of the strip above Latest',
  show_accident_outcome: 'Showed how everyone is on {t}',
  hide_accident_outcome: 'Stopped showing how everyone is on {t}',
  // T0 PLACEHOLDER (B01-5e): words for the copy pass; the photos slice's web builder settles it.
  purge_photo: 'Deleted the file of {t}',
  // Not their button, quoted: it reads “It’s open” or “Not any more” by what the alert is of. “Open”
  // alone would read as the alert reopened, when their word closed it and released the pin.
  author_resolve_access_alert: 'The reporter said a pinned access alert has cleared',
  set_posted_access: 'Set the posted rules',
  set_satellite_imagery: 'Set the satellite link',
  set_public_access: 'Ruled on public access',
  create_landmark: 'Added a landmark',
  edit_landmark: 'Edited a landmark',
  promote_landmark: 'Promoted a landmark',
  // The Corpus tasks (B01-7a): a review question kept as the body stands, and put back by its undo.
  // Invented, for the copy pass.
  settle_review_reason: 'Settled {t}’s review question',
  unsettle_review_reason: 'Reopened {t}’s review question',
  // B01-7c (invented, for the copy pass): a bay's re-fit settled; a place name's own verbs.
  settle_refit: 'Settled {t}’s re-fit',
  dismiss_place_name: 'Dismissed {t}',
  reopen_place_name: 'Reopened {t}',
  set_place_name_lake: 'Set {t}’s lake',
  set_place_name_spellings: 'Changed {t}’s spellings',
  // B01-7d (invented, for the copy pass): a pin left hidden from the Pre-Season Pass and its task
  // reopened; a known feature put back on the map; a lake's patterns recomputed by a person.
  leave_hidden: 'Left {t} hidden',
  reopen_corpus_task: 'Reopened {t}',
  reactivate_body_feature: 'Put {t} back on the map',
  recompute_recurrence: 'Recomputed {t}’s patterns',
  // Machinery (B01-8a): a corpus run marked failed, waited on, or asked to stop, and each undo.
  // Invented, for the copy pass.
  mark_run_failed: 'Marked {t} failed',
  reopen_run: 'Reopened {t}',
  wait_on_run: 'Waited 30 minutes on {t}',
  stop_waiting_on_run: 'Stopped waiting on {t}',
  request_run_stop: 'Asked {t} to stop',
  withdraw_run_stop: 'Withdrew the request to stop {t}',
  // Machinery › Imagery (B01-8b): a season's imagery started and paused, and the three triggers.
  // Invented, for the copy pass.
  start_imagery: 'Started the satellite imagery',
  pause_imagery: 'Paused the satellite imagery',
  poll_imagery: 'Checked the catalogs for new imagery',
  retry_failed_cuts: 'Sent the failed cuts back in line',
  retry_imagery_now: 'Told imagery to try again now',
  // Machinery › Weather (B01-8c): a cron run now by hand (*Run now*, *Repair gaps now*). Invented,
  // for the copy pass.
  run_cron: 'Ran {t} now',
  // Machinery › Notifications (B01-8g-2): a test push and email to oneself. Invented, for the copy pass.
  send_test_notification: 'Sent a test notification to themselves',
  // Machinery › Notifications › Groups (B08-3a): a group saved, and the archive's mail from one
  // address deleted. Invented, for the copy pass.
  save_skating_group: 'Saved {t}',
  delete_group_mail: 'Deleted archived group mail from one address',
  // Machinery › Rollovers (B01-8h-2): a dry run of next July's standing pass, and a stopped
  // Pre-Season Pass resumed. Invented, for the copy pass.
  dry_run_rollover: 'Ran a dry run of next July’s pass',
  resume_rollover_pass: 'Resumed this season’s Pre-Season Pass',
  // Machinery › Cost ledger (B01-8f): invoices and rates. Invented, for the copy pass.
  add_invoice: 'Added {t}',
  change_invoice: 'Changed {t}',
  delete_invoice: 'Deleted {t}',
  restore_invoice: 'Put back {t}',
  set_rate: 'Set {t}',
  withdraw_rate: 'Withdrew {t}',
  note_rate: 'Changed the note on {t}',
  // Lake cams (B10). Invented, for the copy pass.
  add_lake_cam: 'Added {t}',
  edit_lake_cam: 'Edited {t}',
  place_lake_cam: 'Placed {t}',
  confirm_lake_cam: 'Confirmed where {t} stands',
  take_down_lake_cam: 'Took down {t}',
  put_back_lake_cam: 'Put back {t}',
  restore_lake_cam: 'Brought back {t} on its owner’s yes',
  hide_lake_cam: 'Hid {t}',
  unhide_lake_cam: 'Stopped hiding {t}',
  say_lake_cam_off: 'Said {t} is off',
  say_lake_cam_on: 'Said {t} is on again',
  remove_lake_cam: 'Removed {t} for good',
};

/** The row's sentence: "Hid a report", "Approved a request". */
export function actionLabel(action: AuditAction, targetType: AuditTarget): string {
  return VERB[action].replace('{t}', TARGET[targetType]);
}

/** The reopen an emailed answer made by itself (no actor): said as what happened, never as staff's. */
export const INBOUND_REOPEN_WORDS = 'Reopened when an email came in';

/**
 * Whether an audit row is the automatic reopen an emailed answer makes: a `reopen_ticket` with no
 * actor whose metadata says `via: 'inboundEmail'` (the server's own mark on that row).
 */
export function isInboundReopen(row: {
  action: AuditAction;
  actor: unknown;
  metadata?: unknown;
}): boolean {
  if (row.action !== 'reopen_ticket' || row.actor !== null) return false;
  const meta = row.metadata;
  return (
    typeof meta === 'object' && meta !== null && (meta as { via?: unknown }).via === 'inboundEmail'
  );
}

/** A resolve of the staff member's own conversation (D505): said as theirs, never as an answer. */
export const OWN_RESOLVE_WORDS = 'Resolved their own support ticket';

/**
 * Whether an audit row is a staff member closing a conversation they sent themselves: a
 * `resolve_ticket` whose metadata says `ownConversation` (the server's own mark on that row).
 */
export function isOwnResolve(row: { action: AuditAction; metadata?: unknown }): boolean {
  if (row.action !== 'resolve_ticket') return false;
  const meta = row.metadata;
  return (
    typeof meta === 'object' &&
    meta !== null &&
    (meta as { ownConversation?: unknown }).ownConversation === true
  );
}

/** What an Erase's audit row records of what it took (the server's `supportErase.erase`). */
type EraseMeta = {
  scope?: unknown;
  conversations?: unknown;
  capped?: unknown;
  pressedOpen?: unknown;
  pressedHeldAppeal?: unknown;
  othersOpen?: unknown;
  othersHeldAppeals?: unknown;
  othersBeyondBound?: unknown;
  othersKept?: unknown;
  othersKeptCapped?: unknown;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * **An Erase's line, from what its row records**: whether the conversation pressed was still open or
 * an appeal the July clear was keeping, and, for an address, how many others went and how many of
 * those were. A row from before the record (no `pressedOpen`) reads as the plain verb — `plain`, so
 * the Overview's terser feed keeps its own. Drafts for the founder's wording pass.
 */
export function eraseWords(
  metadata: unknown,
  plain: string = VERB.erase_support_conversation,
): string {
  const m = (typeof metadata === 'object' && metadata !== null ? metadata : {}) as EraseMeta;
  const open = m.pressedOpen === true;
  const held = m.pressedHeldAppeal === true;
  const head = held
    ? open
      ? 'Erased an open appeal that was being kept'
      : 'Erased an appeal that was being kept'
    : open
      ? 'Erased an open support conversation'
      : plain;
  if (m.scope !== 'address' || typeof m.conversations !== 'number') return head;
  // The address's conversations kept for a legal reason, which it left (a draft) — said whether or
  // not any others went with the one pressed.
  const kept =
    typeof m.othersKept === 'number' && m.othersKept > 0
      ? `; ${m.othersKept}${m.othersKeptCapped === true ? '+' : ''} kept for a legal reason ${plural(m.othersKept, 'was', 'were')} left`
      : '';
  // Past the bound the count is a floor, said as the confirm said it: the address's others read
  // reached 50 (`ERASE_AHEAD`), so "50+ others", never one fewer for the conversation pressed.
  const others = m.capped === true ? m.conversations : Math.max(0, m.conversations - 1);
  if (others === 0 && m.capped !== true) return head + kept;
  const count = `${others}${m.capped === true ? '+' : ''}`;
  let line = `${head}, and ${count} ${plural(others, 'other', 'others')} from the address`;
  if (m.othersBeyondBound === true) return `${line}, more than could be checked first${kept}`;
  const parts: string[] = [];
  if (typeof m.othersOpen === 'number' && m.othersOpen > 0) parts.push(`${m.othersOpen} open`);
  if (typeof m.othersHeldAppeals === 'number' && m.othersHeldAppeals > 0) {
    parts.push(
      `${m.othersHeldAppeals} ${plural(m.othersHeldAppeals, 'appeal', 'appeals')} being kept`,
    );
  }
  if (parts.length > 0) line += ` (${parts.join(', ')})`;
  return line + kept;
}

/**
 * **A legal hold's lift, from what its row records** (a draft): a lift past the account erased the
 * conversation (`erased`), and says so after the verb's own words.
 */
export function liftWords(metadata: unknown, plain: string): string {
  const m = (typeof metadata === 'object' && metadata !== null ? metadata : {}) as {
    erased?: unknown;
  };
  return m.erased === true ? `${plain}; its account was gone, so it was erased` : plain;
}

/**
 * A row's sentence, reading the row: the automatic reopen in its own words, a resolve of the staff
 * member's own conversation as theirs, an Erase by what it took, a launch's hide as the launch's, every
 * other by its verb.
 */
export function rowLabel(row: {
  action: AuditAction;
  targetType: AuditTarget;
  actor: unknown;
  metadata?: unknown;
}): string {
  if (isInboundReopen(row)) return INBOUND_REOPEN_WORDS;
  if (isOwnResolve(row)) return OWN_RESOLVE_WORDS;
  if (row.action === 'erase_support_conversation') return eraseWords(row.metadata);
  if (row.action === 'lift_support_hold') {
    return liftWords(row.metadata, actionLabel(row.action, row.targetType));
  }
  // A launch's hide from before its row was on the launch: a lake itself is removed, never hidden.
  if (row.action === 'hide' && row.targetType === 'waterbody') return actionLabel('hide', 'putIn');
  return actionLabel(row.action, row.targetType);
}

/** Verbs a skater does to their own content: their row names them in full, not as staff. */
const AUTHOR_ACTIONS: ReadonlySet<AuditAction> = new Set([
  'author_delete',
  'author_resolve_access_alert',
]);

/**
 * Who acted, as an audit row names them — one rule for every reader of the audit (the Overview's
 * feed, a body's history): staff by first name (the boards' rule), a skater acting on their own
 * content in full, and the machine by no name (`null`).
 */
export function actorWords(
  actor: { displayName: string; username: string } | null,
  action: AuditAction,
): string | null {
  if (actor === null) return null;
  const full = actor.displayName.trim() || actor.username;
  if (AUTHOR_ACTIONS.has(action)) return full;
  return full.split(/\s+/u)[0] ?? full;
}
