import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES_EVERY_BUILD_KNOWS } from './inbox';
import {
  describeNotification,
  NOTIFICATION_EMAIL_ELIGIBLE,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_PREF_KEY_FOR,
  NOTIFICATION_PREF_LABELS,
  NOTIFICATION_PREF_ORDER,
  NOTIFICATION_PREF_SUBLINES,
  NOTIFICATION_PUSHES,
  NOTIFICATION_TYPES,
  notificationPushes,
} from './notifications';

/**
 * **The support-email notice** (B06, D432): its own type, in the in-app list only — no push, no
 * email — with its own toggle, default on, and a row that opens nothing.
 */
describe('support_email_received', () => {
  it('is a type with its own toggle, on by default, in the settings order', () => {
    expect(NOTIFICATION_TYPES).toContain('support_email_received');
    const key = NOTIFICATION_PREF_KEY_FOR.support_email_received;
    expect(key).toBe('supportEmailReceived');
    expect(NOTIFICATION_PREF_DEFAULTS[key]).toBe(true);
    expect(NOTIFICATION_PREF_LABELS[key]).toBe('Email to support arrived');
    expect(NOTIFICATION_PREF_SUBLINES[key]).toBe('When an email you send to support reaches us');
    expect(NOTIFICATION_PREF_ORDER).toContain(key);
  });

  it('never pushes and is never emailed, while every other type still pushes', () => {
    expect(NOTIFICATION_PUSHES.support_email_received).toBe(false);
    expect(notificationPushes('support_email_received')).toBe(false);
    expect(NOTIFICATION_EMAIL_ELIGIBLE.has('support_email_received')).toBe(false);
    for (const type of NOTIFICATION_TYPES) {
      if (type === 'support_email_received') continue;
      expect(notificationPushes(type), type).toBe(true);
    }
  });

  it('an in-app-only type is never email-eligible either', () => {
    for (const type of NOTIFICATION_TYPES) {
      if (!NOTIFICATION_PUSHES[type])
        expect(NOTIFICATION_EMAIL_ELIGIBLE.has(type), type).toBe(false);
    }
  });

  it('a name the registry lacks never pushes', () => {
    expect(notificationPushes('unknown')).toBe(false);
    expect(notificationPushes('toString')).toBe(false);
  });

  it('says it arrived and nothing else, and has nowhere to go', () => {
    expect(
      describeNotification({ id: 'n1', createdAt: 1, type: 'support_email_received' }),
    ).toEqual({
      title: 'We got your email',
      detail: 'It reached Gli support. We’ll answer by email.',
      target: null,
    });
  });

  it('is not in the frozen list older builds word, so they read it as the unknown row', () => {
    expect(NOTIFICATION_TYPES_EVERY_BUILD_KNOWS as readonly string[]).not.toContain(
      'support_email_received',
    );
  });
});
