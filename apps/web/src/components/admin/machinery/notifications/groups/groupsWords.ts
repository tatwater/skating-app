/**
 * **Every word the *Groups* tab draws** (B08-3a): the skating groups Gli's member address belongs to,
 * the archive's daily counts, and deleting one sender's archived mail. Relaxed and plain, US spelling;
 * no decision numbers, no phase tokens. Counts only: nothing here names a message's sender, subject or
 * words (the archive is read by no feature). Nothing here is about the ice (D3).
 */

import { GROUP_MAIL_PER_DAY } from '@skating/core';
import { plural } from '@/lib/ages';

const n = (x: number) => x.toLocaleString('en-US');

// ── The tab ─────────────────────────────────────────────────────────────────────────────────────

export const TAB = 'Groups';

// ── The groups list ─────────────────────────────────────────────────────────────────────────────

export const LIST_TITLE = 'Skating groups';
export const COL_NAME = 'Group';
export const COL_ADDRESS = 'Posting address';
export const COL_STATES = 'States';
export const TAG_TEST = 'Test';
export const TAG_OFF = 'Off';
export const ADD = 'Add a group';
export const EDIT = 'Edit';
export const editLabel = (name: string) => `Edit ${name}`;
export const NO_GROUPS = 'No groups yet.';

// ── The editor ──────────────────────────────────────────────────────────────────────────────────

export const ADD_TITLE = 'Add a group';
export const editTitle = (name: string) => `Edit ${name}`;
export const EDITOR_DESCRIPTION =
  'Mail Gli’s member address gets is counted under this group when it was sent to this address or carries this group’s list ID.';
export const NAME = 'Name';
export const NAME_PLACEHOLDER = 'VTNordicskating';
export const ADDRESS = 'Posting address';
export const ADDRESS_PLACEHOLDER = 'name@googlegroups.com';
export const STATES = 'States';
export const TEST = 'Test group';
export const TEST_WHAT = 'One of ours for trying things out, not a real skating group.';
export const ACTIVE = 'Active';
export const ACTIVE_WHAT = 'Turned off, it stays in the list and its mail is still counted.';
export const SAVE = 'Save';
export const CANCEL = 'Cancel';

// ── The writes' toasts ──────────────────────────────────────────────────────────────────────────

export const NOT_SAVED = 'Group not saved';
export const added = (name: string) => `Added ${name}`;
export const saved = (name: string) => `Saved ${name}`;
export const NOT_DELETED = 'Nothing deleted';
export const DELETING_TOAST = 'Deleting that address’s messages';
export const DELETING_TOAST_LINE = 'The count below fills in as it goes. This can’t be undone.';

// ── The day counts ──────────────────────────────────────────────────────────────────────────────

export const DAYS_TITLE = 'Mail received · last 14 days, UTC';
export const UNMATCHED = 'Unmatched';
export const UNMATCHED_WHAT = 'Mail no group’s address or list matched';
export const COL_TOTAL = 'Total';
export const COL_FAILED = 'Not fetched';
/** Each group has its own daily cap, and the unmatched mail its own. */
export const COL_CAPPED = `Past ${n(GROUP_MAIL_PER_DAY)} a day`;
export const CAPPED_WHAT = `Each group keeps at most ${n(GROUP_MAIL_PER_DAY)} messages a day, and unmatched mail its own ${n(GROUP_MAIL_PER_DAY)}. The rest are counted here and not kept.`;
/** A cell's words for a screen reader: the group, the UTC day, the count. */
export const cellLabel = (group: string, day: string, count: number) =>
  `${group}, ${day} UTC: ${plural(count, 'message', 'messages')}`;
export const NONE_YET = 'Nothing received in the last 14 days.';

// ── Delete by address ───────────────────────────────────────────────────────────────────────────

export const DELETE_TITLE = 'Delete by address';
export const DELETE_WHAT =
  'Deletes every archived message from one sender, for good. The daily counts stay as they are.';
export const DELETE_ADDRESS = 'Sender’s address';
export const DELETE_PLACEHOLDER = 'name@example.com';
export const DELETE = 'Delete their messages';
export const CONFIRM_TITLE = 'Delete this sender’s messages?';
export const CONFIRM_BODY =
  'Every archived message from this address goes for good, including copies sent with a +tag or, for Gmail, with dots. This can’t be undone.';
export const CONFIRM = 'Delete';
export const deletingSoFar = (x: number) => `Deleting · ${n(x)} so far`;
/** Finishing: messages that arrived before the deletion are still being fetched, and may be theirs. */
export const waitingFor = (deleted: number, waiting: number) =>
  `Deleted ${n(deleted)} so far · waiting for ${plural(waiting, 'message', 'messages')} still coming in`;
export const deletedAll = (x: number) =>
  x === 0
    ? 'Done · there were no messages from that address'
    : `Done · deleted ${plural(x, 'message', 'messages')}`;

// ── The reads' toasts ───────────────────────────────────────────────────────────────────────────

export const GROUPS_FAILED = 'Couldn’t load the groups';
export const DAYS_FAILED = 'Couldn’t load the daily counts';
export const DELETION_FAILED = 'Couldn’t load the deletion’s progress';
