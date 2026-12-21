import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACTION_ID,
  SKATE_INVITE_ACTIONS,
  SKATE_INVITE_CATEGORY,
  skateFromUrl,
  skateInviteAnswer,
  skateOfPush,
} from './skateInvitePush';

const ID = 'k17f3x9q2m8a';

describe('skateOfPush', () => {
  it('reads the skate from the data’s own field', () => {
    expect(skateOfPush({ activityId: ID, notificationId: 'n1', target: null })).toBe(ID);
  });

  it('reads it from the website’s door when the field is absent', () => {
    expect(skateOfPush({ url: `https://skate.report/latest?postSkate=${ID}` })).toBe(ID);
    expect(skateOfPush({ url: `https://skate.report/latest?x=1&postSkate=${ID}#top` })).toBe(ID);
  });

  it('prefers the field to the address', () => {
    expect(skateOfPush({ activityId: ID, url: '/latest?postSkate=other1' })).toBe(ID);
  });

  it('names no skate for a push that has none, or one that isn’t an id', () => {
    expect(skateOfPush(undefined)).toBeNull();
    expect(skateOfPush(null)).toBeNull();
    expect(skateOfPush('text')).toBeNull();
    expect(skateOfPush({ target: { kind: 'unreported_skates' } })).toBeNull();
    expect(skateOfPush({ activityId: '../etc' })).toBeNull();
    expect(skateOfPush({ activityId: 42 })).toBeNull();
    expect(skateOfPush({ url: 'https://skate.report/latest' })).toBeNull();
  });
});

describe('skateFromUrl', () => {
  it('never throws on a malformed address', () => {
    expect(skateFromUrl('/latest?postSkate=%E0%A4%A')).toBeNull();
    expect(skateFromUrl('/latest?postSkate')).toBeNull();
    expect(skateFromUrl(7)).toBeNull();
    expect(skateFromUrl('/latest?postSkate=a%20b')).toBeNull();
  });
});

describe('skateInviteAnswer', () => {
  const data = { activityId: ID };

  it('opens the sheet for a tap and for Add a report', () => {
    expect(skateInviteAnswer(DEFAULT_ACTION_ID, data)).toEqual({ kind: 'open', activityId: ID });
    expect(skateInviteAnswer(SKATE_INVITE_ACTIONS.addReport.id, data)).toEqual({
      kind: 'open',
      activityId: ID,
    });
  });

  it('only dismisses for Not now', () => {
    expect(skateInviteAnswer(SKATE_INVITE_ACTIONS.notNow.id, data)).toEqual({
      kind: 'dismiss',
      activityId: ID,
    });
  });

  it('leaves anything else to the inbox’s routing', () => {
    expect(skateInviteAnswer('some-other-button', data)).toBeNull();
    expect(skateInviteAnswer(DEFAULT_ACTION_ID, { target: null })).toBeNull();
  });

  it('names its category and buttons as the mockup words them', () => {
    expect(SKATE_INVITE_CATEGORY).toBe('skate-invitation');
    expect(SKATE_INVITE_ACTIONS.addReport.label).toBe('Add a report');
    expect(SKATE_INVITE_ACTIONS.notNow.label).toBe('Not now');
  });
});
