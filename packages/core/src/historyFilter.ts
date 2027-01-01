/**
 * **History's filters** (B01, board *5.4 Body | History | Filters*): the one control the Body
 * console's History and a person's History share — what was done (a group of audit verbs, in the
 * words an operator thinks in rather than the log's 100-odd verbs), when (a range of instants, both
 * ends included) and who (a staffer, or the machine). The server and the page read the same groups
 * from here, so a row the page counts under *Places* is a row the server returns for *Places*.
 *
 * A group is decided by the verb and, for the verbs every target shares (`hide`, `remove`,
 * `restore`), by what the row acted on: a bay removed is *Places*, a lot removed *Access*, a
 * report hidden *The record*. A verb that belongs to no group (the machinery's, the ledger's) is
 * still in *Everything*.
 */

/** The kinds of change on a body, in the order the control shows them. */
export const BODY_HISTORY_GROUPS = [
  'names',
  'data',
  'places',
  'access',
  'standing',
  'hazards',
  'record',
] as const;
export type BodyHistoryGroup = (typeof BODY_HISTORY_GROUPS)[number];

/**
 * **The kinds a body's History offers**: every kind. A body's History holds the rows
 * `auditBodyLinks` ties to it — on the body, its bays, landmarks, put-ins, features, requests, place
 * names, flags on it and the lots that serve it, and (register Bo44, the founder's yes of
 * 2026-12-16) on its hazards and patterns, its Reports, Posts, comments and photos, and its access
 * alerts — so *Hazards* is offered again, and *Access* and *The record* hold those rows too.
 */
export const BODY_HISTORY_OFFERED: readonly BodyHistoryGroup[] = BODY_HISTORY_GROUPS;

/** The kinds of change on a person, in the order the control shows them. */
export const PERSON_HISTORY_GROUPS = ['discipline', 'standing', 'role', 'record'] as const;
export type PersonHistoryGroup = (typeof PERSON_HISTORY_GROUPS)[number];

export type HistoryGroup = BodyHistoryGroup | PersonHistoryGroup;

/** Each group's chip, as the control shows it. */
export const HISTORY_GROUP_LABELS: Record<HistoryGroup, string> = {
  names: 'Names',
  data: 'Data',
  places: 'Places',
  access: 'Access',
  standing: 'Standing',
  hazards: 'Hazards',
  record: 'The record',
  discipline: 'Discipline',
  role: 'Role',
};

/** The verbs every target shares: their group is their target's. */
const SHARED_VERBS: ReadonlySet<string> = new Set(['hide', 'remove', 'restore']);

/**
 * **What happens to what a person posted, wherever it was**: an author's own takedown, an erasure and
 * an overturned verdict. On a body they are *The record*'s, but for a hazard or a pattern (*Hazards*)
 * and an access alert (*Access*), where staff look for what became of the pin or the alert.
 */
const CONTENT_VERBS: ReadonlySet<string> = new Set(['author_delete', 'erase', 'overturn_verdict']);

/** A content verb's body group, by its target, past *The record* (see {@link CONTENT_VERBS}). */
const CONTENT_GROUP_BY_TARGET: Readonly<Record<string, BodyHistoryGroup>> = {
  hazard: 'hazards',
  hazardRecurrence: 'hazards',
  accessAlert: 'access',
};

/** A body's group for a shared verb, by what it acted on. */
const BODY_GROUP_BY_TARGET: Readonly<Record<string, BodyHistoryGroup>> = {
  waterbody: 'standing',
  waterBodySubArea: 'places',
  bodyLandmark: 'places',
  bodyFeature: 'places',
  corpusPlaceName: 'places',
  putIn: 'access',
  parkingArea: 'access',
  accessAlert: 'access',
  hazard: 'hazards',
  hazardRecurrence: 'hazards',
  report: 'record',
  post: 'record',
  comment: 'record',
  photo: 'record',
  contentFlag: 'record',
  waterBodyRequest: 'standing',
};

/** A body's group for every verb whose group doesn't turn on its target. */
const BODY_GROUP_BY_VERB: Readonly<Record<string, BodyHistoryGroup>> = {
  // What the body is called: its name, aliases, class and the towns it is pinned to.
  set_water_body_name: 'names',
  set_aliases: 'names',
  set_class: 'names',
  set_moderator_towns: 'names',
  // What is known about it: depth, imagery, reference links and weather sample points (the
  // founder, 2026-12-16: *Names* keeps names only).
  set_reference_links: 'data',
  set_lake_depth: 'data',
  choose_depth_source: 'data',
  set_imagery_override: 'data',
  set_satellite_imagery: 'data',
  set_weather_sample_points: 'data',
  // Its bays, landmarks, known features and place names.
  create_sub_area: 'places',
  redraw_sub_area: 'places',
  rename_sub_area: 'places',
  create_landmark: 'places',
  edit_landmark: 'places',
  promote_landmark: 'places',
  update_body_feature_shape: 'places',
  promote_body_feature: 'places',
  demote_body_feature: 'places',
  reactivate_body_feature: 'places',
  settle_refit: 'places',
  dismiss_place_name: 'places',
  reopen_place_name: 'places',
  set_place_name_lake: 'places',
  set_place_name_spellings: 'places',
  // Its cameras.
  add_lake_cam: 'places',
  edit_lake_cam: 'places',
  place_lake_cam: 'places',
  confirm_lake_cam: 'places',
  take_down_lake_cam: 'places',
  put_back_lake_cam: 'places',
  restore_lake_cam: 'places',
  hide_lake_cam: 'places',
  unhide_lake_cam: 'places',
  say_lake_cam_off: 'places',
  say_lake_cam_on: 'places',
  remove_lake_cam: 'places',
  // How a skater gets on: put-ins, lots, walks, alerts and the access ruling.
  set_put_in: 'access',
  set_parking_area: 'access',
  set_approach_kind: 'access',
  set_posted_access: 'access',
  set_public_access: 'access',
  pin_access_alert: 'access',
  unpin_access_alert: 'access',
  retract_access_alert: 'access',
  unretract_access_alert: 'access',
  author_resolve_access_alert: 'access',
  // Whether and how it is on the map: standing, review, merges, the boost, requests.
  set_standing: 'standing',
  activate_body: 'standing',
  demote_body: 'standing',
  set_curated_boost: 'standing',
  set_included_by_request: 'standing',
  approve_waterbody: 'standing',
  reject_waterbody: 'standing',
  return_to_review: 'standing',
  merge_waterbody: 'standing',
  unmerge_waterbody: 'standing',
  dismiss_duplicate: 'standing',
  redup_bodies: 'standing',
  settle_review_reason: 'standing',
  unsettle_review_reason: 'standing',
  approve_request: 'standing',
  decline_request: 'standing',
  reopen_request: 'standing',
  // Hazards and their patterns.
  merge_hazards: 'hazards',
  unmerge_hazards: 'hazards',
  suppress_recurrence: 'hazards',
  unsuppress_recurrence: 'hazards',
  promote_recurrence: 'hazards',
  recompute_recurrence: 'hazards',
  // What skaters posted, and the flags on it (`author_delete`, `erase` and `overturn_verdict` by
  // their target: `CONTENT_VERBS`).
  purge_photo: 'record',
  clear_rescue_words: 'record',
  hide_from_strip: 'record',
  show_accident_outcome: 'record',
  hide_accident_outcome: 'record',
  leave_hidden: 'record',
  resolve_flag: 'record',
  dismiss_flag: 'record',
  reopen_flag: 'record',
};

/** A person's group for every verb that has one. */
const PERSON_GROUP_BY_VERB: Readonly<Record<string, PersonHistoryGroup>> = {
  ban: 'discipline',
  suspend: 'discipline',
  unban: 'discipline',
  set_posting_permission: 'standing',
  change_name: 'standing',
  grant_role: 'role',
  revoke_role: 'role',
  grant_ledger_editor: 'role',
  revoke_ledger_editor: 'role',
  grant_expensive_runs: 'role',
  revoke_expensive_runs: 'role',
  invite_to_strava: 'standing',
  withdraw_strava_invite: 'standing',
  invite_to_watch: 'standing',
  withdraw_watch_invite: 'standing',
  hide: 'record',
  remove: 'record',
  restore: 'record',
  author_delete: 'record',
  overturn_verdict: 'record',
  erase: 'record',
  purge_photo: 'record',
  clear_rescue_words: 'record',
  hide_from_strip: 'record',
  show_accident_outcome: 'record',
  hide_accident_outcome: 'record',
  leave_hidden: 'record',
  resolve_flag: 'record',
  dismiss_flag: 'record',
  reopen_flag: 'record',
};

/**
 * The group a row on a body's History falls in, or `null` for none (it shows under *Everything*
 * only). `targetType` decides for the shared verbs and the content verbs; `undefined` (a row whose
 * target isn't known yet) puts either in no group.
 */
export function bodyHistoryGroupOf(
  action: string,
  targetType: string | undefined,
): BodyHistoryGroup | null {
  if (SHARED_VERBS.has(action)) {
    return targetType === undefined ? null : (BODY_GROUP_BY_TARGET[targetType] ?? null);
  }
  if (CONTENT_VERBS.has(action)) {
    return targetType === undefined ? null : (CONTENT_GROUP_BY_TARGET[targetType] ?? 'record');
  }
  return BODY_GROUP_BY_VERB[action] ?? null;
}

/** The group a row on a person's History falls in, or `null` for none. */
export function personHistoryGroupOf(action: string): PersonHistoryGroup | null {
  return PERSON_GROUP_BY_VERB[action] ?? null;
}

/** Whether a verb's body group can turn on its target (so a row must be read to place it). */
export function groupNeedsTarget(action: string): boolean {
  return SHARED_VERBS.has(action) || CONTENT_VERBS.has(action);
}

export function isBodyHistoryGroup(value: unknown): value is BodyHistoryGroup {
  return typeof value === 'string' && (BODY_HISTORY_GROUPS as readonly string[]).includes(value);
}

export function isPersonHistoryGroup(value: unknown): value is PersonHistoryGroup {
  return typeof value === 'string' && (PERSON_HISTORY_GROUPS as readonly string[]).includes(value);
}

// ── The filter ──────────────────────────────────────────────────────────────────────────────────

/** Who a filter keeps: one staffer by profile id, or the machine (a row no person wrote). */
export const MACHINE_ACTOR = 'machine' as const;

/**
 * A History filter as the server reads it: a group, an instant range (both ends included) and an
 * actor. Every field is optional; none is *Everything, any time, anyone*.
 */
export interface HistoryFilterArgs<G extends string = string> {
  group?: G;
  /** The first instant kept, in ms. */
  from?: number;
  /** The last instant kept, in ms. */
  to?: number;
  /** A profile id, or {@link MACHINE_ACTOR}. */
  actor?: string;
}

/**
 * Where an *Older* page starts: rows strictly older than this row — earlier, or at the same instant
 * with a smaller id (the order every History sorts in: newest first, ids descending on a tie).
 */
export interface HistoryCursor {
  at: number;
  id: string;
}

/** Whether a row sorts after `cursor` in History's order (newest first): it belongs to the next page. */
export function isOlderThan(row: { at: number; id: string }, cursor: HistoryCursor): boolean {
  return row.at < cursor.at || (row.at === cursor.at && row.id < cursor.id);
}

/** History's order: newest first, ids descending on a tie. */
export function compareHistoryRows(
  a: { at: number; id: string },
  b: { at: number; id: string },
): number {
  return b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** The instant range a filter's `from`/`to` and a page's cursor leave: `[lo, hi]`, both included. */
export function historyWindow(
  filter: Pick<HistoryFilterArgs, 'from' | 'to'>,
  before?: HistoryCursor,
): { lo: number; hi: number } {
  const lo = filter.from !== undefined && Number.isFinite(filter.from) ? filter.from : 0;
  let hi =
    filter.to !== undefined && Number.isFinite(filter.to) ? filter.to : Number.MAX_SAFE_INTEGER;
  if (before !== undefined) hi = Math.min(hi, before.at);
  return { lo, hi };
}

/** Whether a filter narrows anything (a cursor alone doesn't). */
export function isFiltered(filter: HistoryFilterArgs): boolean {
  return (
    filter.group !== undefined ||
    filter.from !== undefined ||
    filter.to !== undefined ||
    filter.actor !== undefined
  );
}
