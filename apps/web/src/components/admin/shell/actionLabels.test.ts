import { describe, expect, it } from 'vitest';
import {
  actionLabel,
  actorWords,
  INBOUND_REOPEN_WORDS,
  isInboundReopen,
  rowLabel,
} from './actionLabels';

describe('actionLabel', () => {
  it('names the target for the shared content verbs', () => {
    expect(actionLabel('hide', 'report')).toBe('Hid a report');
    expect(actionLabel('restore', 'waterBodySubArea')).toBe('Restored a sub-area');
    expect(actionLabel('remove', 'user')).toBe('Removed an account');
  });

  it('says a verb that names its own subject as is', () => {
    expect(actionLabel('set_curated_boost', 'waterbody')).toBe('Set the curated boost');
    expect(actionLabel('decline_request', 'waterBodyRequest')).toBe('Declined a request');
  });

  it('says what became of withdrawn content, and whose word closed a pinned alert', () => {
    expect(actionLabel('erase', 'comment')).toBe('Erased a comment');
    expect(actionLabel('overturn_verdict', 'report')).toBe('Overturned the verdict on a report');
    // Quoting the skater's button: a bare "open" would read as the alert reopened.
    expect(actionLabel('author_resolve_access_alert', 'accessAlert')).toBe(
      'The reporter said “It’s open” on a pinned access alert',
    );
  });

  it('says a support reply was written, never that it reached anyone (it may not send)', () => {
    expect(actionLabel('support_reply', 'supportTicket')).toBe(
      'Wrote an email reply on a support ticket',
    );
    expect(actionLabel('cancel_support_reply', 'supportTicket')).toBe(
      'Canceled an email reply on a support ticket before it was sent',
    );
    expect(actionLabel('support_note', 'supportTicket')).toBe(
      'Added a staff note to a support ticket',
    );
    expect(actionLabel('remove_support_note', 'supportTicket')).toBe(
      'Removed a staff note from a support ticket',
    );
    expect(actionLabel('resolve_ticket', 'supportTicket')).toBe('Resolved a support ticket');
    expect(actionLabel('reopen_ticket', 'supportTicket')).toBe('Reopened a support ticket');
    expect(actionLabel('delete_support_image', 'supportTicket')).toBe(
      'Deleted an emailed image on a support ticket',
    );
    expect(actionLabel('erase_support_conversation', 'supportTicket')).toBe(
      'Erased a support conversation',
    );
    for (const a of ['support_reply', 'cancel_support_reply'] as const) {
      expect(actionLabel(a, 'supportTicket')).not.toMatch(/\b(sent to|emailed|replied)\b/i);
    }
  });

  it('never shows a code name or a placeholder', () => {
    for (const [a, t] of [
      ['ban', 'user'],
      ['merge_hazards', 'hazard'],
      ['set_public_access', 'waterbody'],
    ] as const) {
      const label = actionLabel(a, t);
      expect(label).not.toMatch(/_|\{t\}/);
      expect(label[0]).toBe(label[0]?.toUpperCase());
    }
  });

  it('says a Corpus settle and its undo as a question about the body (B01-7a)', () => {
    expect(actionLabel('settle_review_reason', 'waterbody')).toBe(
      'Settled a body’s review question',
    );
    expect(actionLabel('unsettle_review_reason', 'waterbody')).toBe(
      'Reopened a body’s review question',
    );
  });
});

describe('actorWords', () => {
  const sarah = { displayName: 'Sarah Berman', username: 'sarah' };

  it('names staff by first name, an author acting on their own in full, the machine by none', () => {
    expect(actorWords(sarah, 'hide')).toBe('Sarah');
    expect(actorWords(sarah, 'author_delete')).toBe('Sarah Berman');
    expect(actorWords(sarah, 'author_resolve_access_alert')).toBe('Sarah Berman');
    expect(actorWords(null, 'activate_body')).toBeNull();
  });

  it('falls back to the username when no display name is set', () => {
    expect(actorWords({ displayName: '  ', username: 'rtremblay' }, 'hide')).toBe('rtremblay');
  });
});

describe('the reopen an emailed answer made', () => {
  const reopen = { action: 'reopen_ticket', targetType: 'supportTicket' } as const;
  const inbound = { prev: 'resolved', reasonDefaulted: true, via: 'inboundEmail' };

  it('is the actor-less reopen_ticket the server marked via inboundEmail', () => {
    expect(isInboundReopen({ ...reopen, actor: null, metadata: inbound })).toBe(true);
    expect(rowLabel({ ...reopen, actor: null, metadata: inbound })).toBe(INBOUND_REOPEN_WORDS);
    expect(INBOUND_REOPEN_WORDS).toBe('Reopened when an email came in');
  });

  it('is never a person’s reopen, another verb, or a row without the mark', () => {
    const sarah = { displayName: 'Sarah Berman', username: 'sarah' };
    expect(isInboundReopen({ ...reopen, actor: sarah, metadata: inbound })).toBe(false);
    expect(isInboundReopen({ ...reopen, actor: null })).toBe(false);
    expect(isInboundReopen({ ...reopen, actor: null, metadata: null })).toBe(false);
    expect(isInboundReopen({ ...reopen, actor: null, metadata: { via: 'mcp' } })).toBe(false);
    expect(isInboundReopen({ action: 'resolve_ticket', actor: null, metadata: inbound })).toBe(
      false,
    );
    expect(rowLabel({ ...reopen, actor: sarah })).toBe(
      actionLabel('reopen_ticket', 'supportTicket'),
    );
  });
});
