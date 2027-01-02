import { describe, expect, it } from 'vitest';
import {
  actionLabel,
  actorWords,
  eraseWords,
  INBOUND_REOPEN_WORDS,
  isInboundReopen,
  isOwnResolve,
  liftWords,
  OWN_RESOLVE_WORDS,
  rowLabel,
} from './actionLabels';

describe('a launch’s hide', () => {
  it('is the launch’s, on a row from when it was on the lake too', () => {
    const row = { action: 'hide', actor: null } as const;
    expect(rowLabel({ ...row, targetType: 'putIn' })).toBe('Hid a put-in');
    expect(rowLabel({ ...row, targetType: 'waterbody' })).toBe('Hid a put-in');
    expect(rowLabel({ ...row, targetType: 'report' })).toBe('Hid a report');
  });
});

describe('actionLabel', () => {
  it('names the target for the shared content verbs', () => {
    expect(actionLabel('hide', 'report')).toBe('Hid a report');
    expect(actionLabel('restore', 'waterBodySubArea')).toBe('Restored a sub-area');
    expect(actionLabel('remove', 'user')).toBe('Removed an account');
  });

  it('says a verb that names its own subject as is', () => {
    expect(actionLabel('invite_to_strava', 'user')).toBe('Invited to Strava');
    expect(actionLabel('withdraw_strava_invite', 'user')).toBe('Withdrew a Strava invitation');
    expect(actionLabel('set_curated_boost', 'waterbody')).toBe('Set the curated boost');
    expect(actionLabel('decline_request', 'waterBodyRequest')).toBe('Declined a request');
  });

  it('says what became of withdrawn content, and whose word closed a pinned alert', () => {
    expect(actionLabel('erase', 'comment')).toBe('Erased a comment');
    expect(actionLabel('overturn_verdict', 'report')).toBe('Overturned the verdict on a report');
    // Quoting the skater's button: a bare "open" would read as the alert reopened.
    expect(actionLabel('author_resolve_access_alert', 'accessAlert')).toBe(
      'The reporter said a pinned access alert has cleared',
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

describe('a resolve of the staff member’s own conversation', () => {
  const resolve = { action: 'resolve_ticket', targetType: 'supportTicket', actor: null } as const;
  const own = { prev: { status: 'open' }, reasonDefaulted: true, ownConversation: true };

  it('is the resolve_ticket the server marked, said as theirs', () => {
    expect(isOwnResolve({ ...resolve, metadata: own })).toBe(true);
    expect(rowLabel({ ...resolve, metadata: own })).toBe(OWN_RESOLVE_WORDS);
    expect(OWN_RESOLVE_WORDS).toBe('Resolved their own support ticket');
  });

  it('is never another verb, or a resolve without the mark', () => {
    expect(isOwnResolve(resolve)).toBe(false);
    expect(isOwnResolve({ ...resolve, metadata: null })).toBe(false);
    expect(isOwnResolve({ ...resolve, metadata: { ownConversation: 'yes' } })).toBe(false);
    expect(isOwnResolve({ action: 'reopen_ticket', metadata: own })).toBe(false);
    expect(rowLabel(resolve)).toBe(actionLabel('resolve_ticket', 'supportTicket'));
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

describe('an Erase, by what its row recorded', () => {
  const one = { scope: 'one', conversations: 1 };
  it('says whether the one pressed was open, or an appeal being kept', () => {
    expect(eraseWords({ ...one, pressedOpen: false, pressedHeldAppeal: false })).toBe(
      'Erased a support conversation',
    );
    expect(eraseWords({ ...one, pressedOpen: true, pressedHeldAppeal: false })).toBe(
      'Erased an open support conversation',
    );
    expect(eraseWords({ ...one, pressedOpen: false, pressedHeldAppeal: true })).toBe(
      'Erased an appeal that was being kept',
    );
    expect(eraseWords({ ...one, pressedOpen: true, pressedHeldAppeal: true })).toBe(
      'Erased an open appeal that was being kept',
    );
  });

  it('says how many others went from the address, and how many of them were open or kept', () => {
    const address = { scope: 'address', pressedOpen: false, pressedHeldAppeal: false };
    expect(eraseWords({ ...address, conversations: 2, othersOpen: 0, othersHeldAppeals: 0 })).toBe(
      'Erased a support conversation, and 1 other from the address',
    );
    expect(eraseWords({ ...address, conversations: 4, othersOpen: 2, othersHeldAppeals: 1 })).toBe(
      'Erased a support conversation, and 3 others from the address (2 open, 1 appeal being kept)',
    );
    expect(eraseWords({ ...address, conversations: 3, othersOpen: 0, othersHeldAppeals: 2 })).toBe(
      'Erased a support conversation, and 2 others from the address (2 appeals being kept)',
    );
    expect(
      eraseWords({
        ...address,
        pressedOpen: true,
        conversations: 50,
        capped: true,
        othersBeyondBound: true,
      }),
    ).toBe(
      'Erased an open support conversation, and 50+ others from the address, more than could be checked first',
    );
    // The address offered, but nothing else was there.
    expect(eraseWords({ ...address, conversations: 1 })).toBe('Erased a support conversation');
  });

  it('says what it left kept for a legal reason, when the pressed one went alone too', () => {
    const address = { scope: 'address', pressedOpen: false, pressedHeldAppeal: false };
    // Only the one pressed went: every other from the address was kept.
    expect(eraseWords({ ...address, conversations: 1, othersKept: 1 })).toBe(
      'Erased a support conversation; 1 kept for a legal reason was left',
    );
    expect(eraseWords({ ...address, conversations: 1, othersKept: 3 })).toBe(
      'Erased a support conversation; 3 kept for a legal reason were left',
    );
    expect(
      eraseWords({ ...address, conversations: 1, othersKept: 50, othersKeptCapped: true }),
    ).toBe('Erased a support conversation; 50+ kept for a legal reason were left');
    // With others gone too, after them.
    expect(eraseWords({ ...address, conversations: 2, othersKept: 2 })).toBe(
      'Erased a support conversation, and 1 other from the address; 2 kept for a legal reason were left',
    );
    // One pressed alone, without the address: nothing of the address is said.
    expect(eraseWords({ scope: 'one', conversations: 1, othersKept: 2 })).toBe(
      'Erased a support conversation',
    );
  });

  it('reads a row from before the record, or a malformed one, as the plain verb', () => {
    expect(eraseWords(undefined)).toBe('Erased a support conversation');
    expect(eraseWords(null)).toBe('Erased a support conversation');
    expect(eraseWords({ reasonDefaulted: true })).toBe('Erased a support conversation');
    expect(eraseWords({ scope: 'address', conversations: '3' })).toBe(
      'Erased a support conversation',
    );
    expect(eraseWords({}, 'Erased support conversation')).toBe('Erased support conversation');
  });

  it('is what a history row says of it', () => {
    expect(
      rowLabel({
        action: 'erase_support_conversation',
        targetType: 'supportTicket',
        actor: null,
        metadata: { scope: 'one', conversations: 1, pressedOpen: true, pressedHeldAppeal: false },
      }),
    ).toBe('Erased an open support conversation');
  });
});

describe('a legal hold, by what its row recorded', () => {
  it('names the hold placed and lifted, and a lift that erased the conversation', () => {
    expect(
      rowLabel({ action: 'hold_support_conversation', targetType: 'supportTicket', actor: null }),
    ).toBe('Kept a support ticket for a legal reason');
    const lift = {
      action: 'lift_support_hold' as const,
      targetType: 'supportTicket' as const,
      actor: null,
    };
    expect(rowLabel({ ...lift, metadata: { reasonDefaulted: true } })).toBe(
      'Lifted the legal hold on a support ticket',
    );
    expect(rowLabel({ ...lift, metadata: { reasonDefaulted: true, erased: true } })).toBe(
      'Lifted the legal hold on a support ticket; its account was gone, so it was erased',
    );
    expect(liftWords(null, 'Lifted legal hold')).toBe('Lifted legal hold');
  });

  it('says how many conversations an address’s Erase left kept', () => {
    const address = {
      scope: 'address',
      conversations: 3,
      pressedOpen: false,
      pressedHeldAppeal: false,
      othersOpen: 0,
      othersHeldAppeals: 0,
    };
    expect(eraseWords({ ...address, othersKept: 2 })).toBe(
      'Erased a support conversation, and 2 others from the address; 2 kept for a legal reason were left',
    );
    expect(eraseWords({ ...address, othersKept: 1 })).toMatch(
      /; 1 kept for a legal reason was left$/,
    );
    expect(eraseWords({ ...address, othersKept: 50, othersKeptCapped: true })).toMatch(
      /; 50\+ kept for a legal reason were left$/,
    );
    expect(
      eraseWords({
        scope: 'address',
        conversations: 51,
        capped: true,
        pressedOpen: false,
        othersBeyondBound: true,
        othersKept: 1,
      }),
    ).toMatch(/more than could be checked first; 1 kept for a legal reason was left$/);
  });
});
