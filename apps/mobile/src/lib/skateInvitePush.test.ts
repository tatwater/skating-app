import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACTION_ID,
  SKATE_INVITE_PUSH,
  skateInviteAnswer,
  skateOfPush,
  skateOfTarget,
} from './skateInvitePush';

const ID = 'k17f3x9q2m8a';
const invite = { kind: 'unreported_skates', activityId: ID };

describe('skateOfTarget', () => {
  it('reads the skate from an unreported_skates target that carries one', () => {
    expect(skateOfTarget(invite)).toBe(ID);
  });

  it('names none for a target without one, so it routes as before', () => {
    expect(skateOfTarget({ kind: 'unreported_skates' })).toBeNull();
    expect(skateOfTarget(null)).toBeNull();
    expect(skateOfTarget(undefined)).toBeNull();
    expect(skateOfTarget('unreported_skates')).toBeNull();
  });

  it('ignores an activityId on any other kind of target', () => {
    expect(skateOfTarget({ kind: 'report', id: 'r1', activityId: ID })).toBeNull();
  });

  it('hands nothing on that isn’t an id', () => {
    expect(skateOfTarget({ kind: 'unreported_skates', activityId: '../etc' })).toBeNull();
    expect(skateOfTarget({ kind: 'unreported_skates', activityId: 42 })).toBeNull();
    expect(skateOfTarget({ kind: 'unreported_skates', activityId: '' })).toBeNull();
  });
});

describe('skateOfPush', () => {
  it('reads the skate from the data’s target', () => {
    expect(skateOfPush({ notificationId: 'n1', target: invite, url: '/latest' })).toBe(ID);
  });

  it('names no skate for data that has none', () => {
    expect(skateOfPush(undefined)).toBeNull();
    expect(skateOfPush(null)).toBeNull();
    expect(skateOfPush('text')).toBeNull();
    expect(skateOfPush({ target: { kind: 'unreported_skates' } })).toBeNull();
    expect(skateOfPush({ activityId: ID })).toBeNull();
  });
});

describe('skateInviteAnswer', () => {
  const data = { notificationId: 'n1', target: invite };
  const { actions } = SKATE_INVITE_PUSH;

  it('opens the sheet for a tap and for Add a report', () => {
    expect(skateInviteAnswer(DEFAULT_ACTION_ID, data)).toEqual({ kind: 'open', activityId: ID });
    expect(skateInviteAnswer(actions.addReport.id, data)).toEqual({
      kind: 'open',
      activityId: ID,
    });
  });

  it('only dismisses for Not now', () => {
    expect(skateInviteAnswer(actions.notNow.id, data)).toEqual({
      kind: 'dismiss',
      activityId: ID,
    });
  });

  it('leaves anything else to the inbox’s routing', () => {
    expect(skateInviteAnswer('some-other-button', data)).toBeNull();
    expect(skateInviteAnswer(DEFAULT_ACTION_ID, { target: null })).toBeNull();
    expect(
      skateInviteAnswer(actions.notNow.id, { target: { kind: 'unreported_skates' } }),
    ).toBeNull();
  });

  it('carries the names the server’s half sends', () => {
    expect(SKATE_INVITE_PUSH).toEqual({
      categoryId: 'skateInvite',
      actions: {
        addReport: { id: 'addReport', title: 'Add a report' },
        notNow: { id: 'notNow', title: 'Not now' },
      },
    });
  });
});
