import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  describeNotification,
  NOTIFICATION_PREF_LABELS,
  NOTIFICATION_PREF_ORDER,
  NOTIFICATION_PREF_SUBLINES,
  type NotificationView,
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
    expect(screen).toMatch(/onPress=\{route \? \(\) => router\.navigate\(route\) : undefined\}/);
    expect(screen).toMatch(/accessibilityRole=\{route \? 'button' : undefined\}/);
  });

  it('has its toggle in the You tab’s list, with core’s label and sub-line', () => {
    expect(NOTIFICATION_PREF_ORDER).toContain('supportEmailReceived');
    expect(NOTIFICATION_PREF_LABELS.supportEmailReceived).toBe('Email to support arrived');
    expect(NOTIFICATION_PREF_SUBLINES.supportEmailReceived).toBe(
      'When an email you send to support reaches us',
    );
    const you = readFileSync(
      fileURLToPath(new URL('../../app/(tabs)/you.tsx', import.meta.url)),
      'utf8',
    );
    expect(you).toMatch(/explainer=\{NOTIFICATION_PREF_SUBLINES\[key\]\}/);
    expect(you).toMatch(/value=\{prefs\[key\]\}/);
    expect(you).toMatch(/setPrefs\(\{ prefs: \{ \[key\]: v \} \}\)/);
  });
});

/** **A skate's invitation in the bell** (B09 §5.3): opens the sheet from that skate. */
describe('the skate invitation’s row', () => {
  const view: NotificationView = {
    id: 'n2',
    createdAt: 1,
    type: 'activity_detected',
    activityId: 'k17skate',
    body: { id: 'lake1', name: 'Mascoma Lake' },
    startTime: Date.UTC(2027, 0, 16, 14, 30),
  };

  it('opens the report sheet’s skate door', () => {
    const { target } = describeNotification(view);
    expect(notificationRoute(target, view)).toEqual({
      pathname: '/report',
      params: { skate: 'k17skate', at: expect.any(String) },
    });
  });

  it('sends a skate no lake matched to the You tab, where the lake can be added', () => {
    const lakeless: NotificationView = { ...view, body: null };
    expect(notificationRoute(describeNotification(lakeless).target, lakeless)).toBe('/you');
  });

  it('routes a push’s target, which carries no view, as before', () => {
    expect(
      notificationRoute({ kind: 'unreported_skates' }, { type: 'unknown', id: '', createdAt: 0 }),
    ).toBe('/you');
  });
});
