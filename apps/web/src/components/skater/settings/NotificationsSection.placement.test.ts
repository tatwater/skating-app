import { NOTIFICATION_PREF_LABELS, NOTIFICATION_PREF_ORDER } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { NOTIFICATION_GROUPS } from './NotificationsSection';

/**
 * Where a moderator's decision sits on the settings page (B01-5c): in *Moderation and recording*,
 * right after the flag ruling it is a sibling of — the order core gives every client, so the phone
 * and the web list the toggles alike.
 */
describe('the moderator’s-decision toggle', () => {
  it('reads the groups in core’s order, every key once', () => {
    // Core's list, which the phone shows ungrouped, opens on the accident switch (D503). Here it sits
    // with the others that reach out from home, first among them.
    const rest = (keys: readonly string[]) => keys.filter((k) => k !== 'accidentReport');
    const shown = NOTIFICATION_GROUPS.flatMap((g) => g.keys);
    expect(rest(shown)).toEqual(rest(NOTIFICATION_PREF_ORDER));
    expect(shown.filter((k) => k === 'accidentReport')).toHaveLength(1);
    expect(NOTIFICATION_PREF_ORDER[0]).toBe('accidentReport');
    expect(NOTIFICATION_GROUPS.find((g) => g.title === 'Nearby')?.keys[0]).toBe('accidentReport');
  });

  it('sits in Moderation and recording, after the flag ruling', () => {
    const group = NOTIFICATION_GROUPS.find((g) => g.keys.includes('moderatorDecision'));
    expect(group?.title).toBe('Moderation and recording');
    const keys = group?.keys ?? [];
    expect(keys.indexOf('moderatorDecision')).toBe(keys.indexOf('contentFlagResolved') + 1);
    // Its words are core's (the label the copy pass owns), never this page's.
    expect(NOTIFICATION_PREF_LABELS.moderatorDecision).toBeTruthy();
  });
});
