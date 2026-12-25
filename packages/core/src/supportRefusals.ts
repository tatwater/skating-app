/**
 * **What `support.create` says when it refuses a ticket** (B06), for the refusals a person can do
 * something about. Each arrives as `ConvexError({ code, message })` — the clients' coded-refusal
 * shape, as consent's. The web shows the server's own `message` as a toast (D268), falling back to
 * these words for a code it knows when the message is missing; the phone app shows its own generic
 * failure line until it is updated to read the code. One home, so the server and the web say the
 * same sentence.
 */

import {
  MAX_FEEDBACK_LENGTH,
  MAX_LEGAL_HOLD_NOTE_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
} from './textCaps';

/**
 * - `support_rate_limited` — five tickets in the last hour from this account, every door together
 *   (the Settings form, the Feedback button, the phone's form).
 * - `feedback_too_long` — a Feedback ticket past {@link MAX_FEEDBACK_LENGTH}.
 * - `support_too_long` — any other ticket past {@link MAX_SUPPORT_BODY_LENGTH} (the Settings form's
 *   field stops there; a phone or an older page might not).
 * - `context_invalid` — what the client attached is not the shape the server stores (a page that is
 *   not a bare pathname, a screen size that is not `<width>x<height>`, an app version, platform,
 *   device model or Sentry event id past its cap in `textCaps`): a client's bug, not the person's, so
 *   the words don't ask them to change anything.
 */
export const SUPPORT_REFUSAL_CODES = [
  'support_rate_limited',
  'feedback_too_long',
  'support_too_long',
  'context_invalid',
] as const;
export type SupportRefusalCode = (typeof SUPPORT_REFUSAL_CODES)[number];

export const SUPPORT_REFUSAL_MESSAGES: Readonly<Record<SupportRefusalCode, string>> = {
  support_rate_limited: 'You’ve sent a few already — give us a bit to catch up.',
  feedback_too_long: `That’s a bit long — could you trim it to ${MAX_FEEDBACK_LENGTH.toLocaleString('en-US')} characters?`,
  support_too_long: `That’s a bit long — could you trim it to ${MAX_SUPPORT_BODY_LENGTH.toLocaleString('en-US')} characters?`,
  context_invalid: 'That didn’t send because of a problem on our end. Sorry about that.',
};

/**
 * **What the console's support writes say when they refuse** (B06, answers out), in the same coded
 * shape, for the refusals email brought — staff-facing, so the console's toast shows the words:
 *
 * - `support_own_address` — the ticket was emailed from this staff member's own account address, so
 *   its Erase and its legal hold are another admin's (D289's own-filing rule, read by address, as
 *   D505 left it: every other answer is theirs). The sentence says only whose it is. Its own words,
 *   not "You filed this": nobody filed an email from the console.
 * - `support_reply_own_domain` — the reply would go to an address at our own domain, which would
 *   only loop back into the Inbox. Email in never opens a ticket from our own domain, so this is a
 *   ticket that should not exist; the reply is refused all the same.
 * - `support_image_gone` — an emailed image a staff member asked to delete is no longer kept: someone
 *   deleted it first, or its ticket was erased (B06-6).
 * - `support_message_gone` / `support_ticket_gone` — the message or the ticket that image was on is
 *   gone (B06-6).
 * - `support_erase_admin_only` — an Erase asked by a staff member who isn't an admin
 *   (`inbox.support.erase`): erasing a conversation for good is an admin's.
 * - `support_conversation_gone` — an Erase of a conversation already erased.
 * - `support_conversation_erasing` — an Erase, or any staff write, on a conversation an earlier Erase
 *   is still erasing (a stale tab): its passes finish it, and nothing more is written to it.
 * - `support_erase_address_unconfirmed` — an Erase asked to take the address's other conversations
 *   on one that can't offer them: an app ticket, or email whose sender check didn't pass. Nothing is
 *   erased; a press is never quietly narrowed to one conversation.
 * - `support_erase_changed` — an Erase whose set holds an open conversation, or an appeal the July
 *   clear would keep, without the confirm saying so: what the confirm showed changed before the
 *   press (a reopen, a suspension), or the set was too large to check. Nothing is erased.
 * - `support_hold_admin_only` — a legal hold placed or lifted by a staff member who isn't an admin
 *   (`inbox.support.hold`, D458).
 * - `support_conversation_held` — an Erase of, or an image deleted from, a conversation kept for a
 *   legal reason: an admin lifts the hold first.
 * - `support_hold_note_required` / `support_hold_note_too_long` — a hold placed without a note
 *   saying why, or with one past `LEGAL_HOLD_SETTINGS.noteMax`.
 * - `support_hold_already` / `support_hold_not_held` — a hold placed on a conversation already kept,
 *   or lifted from one that isn't (a stale tab).
 * - `support_hold_changed` — a lift whose account has gone since the dialog was drawn, so the lift
 *   would now erase the conversation without the dialog having said so. Nothing changes.
 * - `support_conversation_account_gone` — a reply on a conversation kept past its account's
 *   deletion: a closed record, so nothing is sent.
 */
export const SUPPORT_STAFF_REFUSAL_CODES = [
  'support_own_address',
  'support_reply_own_domain',
  'support_image_gone',
  'support_message_gone',
  'support_ticket_gone',
  'support_erase_admin_only',
  'support_conversation_gone',
  'support_conversation_erasing',
  'support_erase_address_unconfirmed',
  'support_erase_changed',
  'support_hold_admin_only',
  'support_conversation_held',
  'support_hold_note_required',
  'support_hold_note_too_long',
  'support_hold_already',
  'support_hold_not_held',
  'support_hold_changed',
  'support_conversation_account_gone',
] as const;
export type SupportStaffRefusalCode = (typeof SUPPORT_STAFF_REFUSAL_CODES)[number];

/**
 * **What the console says in place, before anything is written** (B06): the same refusals as the
 * Inbox item serves them in `can`, so the lever a write would refuse is never drawn. Beside the
 * write's words so the two can't drift: the write's own-domain refusal is this sentence and that
 * nothing was sent, which is true of a send that was refused and not of one never tried. Only
 * these two have a form said before a press (the own-address one for an Erase or a legal hold,
 * D505): the image codes refuse a delete of something already gone, which no lever is drawn for.
 */
export const SUPPORT_STAFF_BEFORE_SEND: Readonly<
  Record<
    Extract<SupportStaffRefusalCode, 'support_own_address' | 'support_reply_own_domain'>,
    string
  >
> = {
  support_own_address: 'This came from your own email address.',
  support_reply_own_domain:
    'This address is one of ours, so a reply would only land back in the Inbox.',
};

export const SUPPORT_STAFF_REFUSAL_MESSAGES: Readonly<Record<SupportStaffRefusalCode, string>> = {
  support_own_address: SUPPORT_STAFF_BEFORE_SEND.support_own_address,
  support_reply_own_domain: `${SUPPORT_STAFF_BEFORE_SEND.support_reply_own_domain} Nothing was sent.`,
  support_image_gone: 'This image is already gone.',
  support_message_gone: 'This message no longer exists.',
  support_ticket_gone: 'This ticket no longer exists.',
  support_erase_admin_only: 'Only admins can erase a conversation.',
  support_conversation_gone: 'This conversation is already gone.',
  support_conversation_erasing: 'This conversation is being erased.',
  support_erase_address_unconfirmed:
    'We couldn’t confirm who sent this, so only this conversation can be erased.',
  support_erase_changed: 'This changed while you were looking. Check it and try again.',
  support_hold_admin_only: 'Only admins can place or lift a legal hold.',
  support_conversation_held:
    'This conversation is kept for a legal reason. An admin has to lift the hold first.',
  support_hold_note_required: 'Add a note saying why it’s being kept.',
  support_hold_note_too_long: `That note’s a bit long. Could you trim it to ${MAX_LEGAL_HOLD_NOTE_LENGTH.toLocaleString('en-US')} characters?`,
  support_hold_already: 'This conversation is already being kept.',
  support_hold_not_held: 'This conversation isn’t being kept.',
  support_hold_changed: 'This changed while you were looking. Check it and try again.',
  support_conversation_account_gone:
    'The account this came from has been deleted, so we can’t reply here.',
};
