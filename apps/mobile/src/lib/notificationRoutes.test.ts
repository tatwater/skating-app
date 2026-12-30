import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  describeNotification,
  NOTIFICATION_PREF_LABELS,
  NOTIFICATION_PREF_ORDER,
  type NotificationTarget,
  type NotificationView,
  notificationPrefSubline,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_LIST_ARGS } from './notificationList';
import { notificationRoute } from './notificationRoutes';

/**
 * **The support-email notice on the phone** (B06, D432): a row with nowhere to go — the inbox screen
 * draws a row with no route as not pressable, with no button role — and its toggle in the You tab's
 * list, with core's sub-line.
 */
describe('the support-email notice', () => {
  const view: NotificationView = { id: 'n1', createdAt: 1, type: 'support_email_received' };

  it('is asked for by this build, worded, and routes nowhere', () => {
    expect(NOTIFICATION_LIST_ARGS.knows).toContain('support_email_received');
    const { title, detail, target } = describeNotification(view);
    expect(title).toBe('We got your email');
    expect(detail).toBe('It reached Gli support. We’ll answer by email.');
    expect(notificationRoute(target, view)).toBeNull();
  });

  it('a row with no route is drawn as no button (read off the screen, which no suite renders yet)', () => {
    const screen = readFileSync(
      fileURLToPath(new URL('../../app/notifications.tsx', import.meta.url)),
      'utf8',
    );
    expect(screen).toMatch(
      /onPress=\{route \? \(\) => router\.navigate\(restampDoor\(route\)\) : undefined\}/,
    );
    expect(screen).toMatch(/accessibilityRole=\{route \? 'button' : undefined\}/);
  });

  it('has its toggle in the You tab’s list, with core’s label and sub-line', () => {
    expect(NOTIFICATION_PREF_ORDER).toContain('supportEmailReceived');
    expect(NOTIFICATION_PREF_LABELS.supportEmailReceived).toBe('Email to support arrived');
    expect(notificationPrefSubline('supportEmailReceived')).toBe(
      'When an email you send to support reaches us',
    );
    const you = readFileSync(
      fileURLToPath(new URL('../../app/(tabs)/you.tsx', import.meta.url)),
      'utf8',
    );
    expect(you).toMatch(/explainer=\{notificationPrefSubline\(key, units\)\}/);
    expect(you).toMatch(/value=\{prefs\[key\]\}/);
    expect(you).toMatch(/setPrefs\(\{ prefs: \{ \[key\]: v \} \}\)/);
  });
});

/** **A watch skate's invitation** (B09 §5.3), in the bell or a push: opens the sheet from it. */
describe('the skate invitation’s row', () => {
  const view: NotificationView = { type: 'unknown', id: 'n2', createdAt: 1 };
  const invite: NotificationTarget = { kind: 'unreported_skates', activityId: 'k17skate' };

  it('opens the report sheet’s skate door for a target that names a held skate', () => {
    expect(notificationRoute(invite, view)).toEqual({
      pathname: '/report',
      params: { skate: 'k17skate', at: expect.any(String) },
    });
  });

  it('sends a target that names none to the You tab, as before', () => {
    expect(notificationRoute({ kind: 'unreported_skates' }, view)).toBe('/you');
  });

  it('opens a watch skate’s bell row, as described, at its skate door', () => {
    const watch: NotificationView = {
      id: 'n4',
      createdAt: 1,
      type: 'activity_detected',
      activityId: 'k17watch',
      body: { id: 'lake1', name: 'Mascoma Lake' },
      startTime: Date.UTC(2027, 0, 16, 14, 30),
      credit: 'Garmin fēnix 8',
    };
    expect(notificationRoute(describeNotification(watch).target, watch)).toEqual({
      pathname: '/report',
      params: { skate: 'k17watch', at: expect.any(String) },
    });
  });

  it('keeps a phone recording’s row on the You tab, where its lake can be added', () => {
    const recorded: NotificationView = {
      id: 'n3',
      createdAt: 1,
      type: 'activity_detected',
      activityId: 'k17own',
      body: { id: 'lake1', name: 'Mascoma Lake' },
      startTime: Date.UTC(2027, 0, 16, 14, 30),
    };
    expect(notificationRoute(describeNotification(recorded).target, recorded)).toBe('/you');
  });
});
