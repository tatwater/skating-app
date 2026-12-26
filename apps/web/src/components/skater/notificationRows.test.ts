import { describeNotification, type NotificationView, skateDoorPath } from '@skating/core';
import { describe, expect, it } from 'vitest';

import {
  notificationGroups,
  notificationMark,
  notificationRowHref,
  notificationRows,
  notificationWhen,
} from './notificationRows';

const NOW = new Date('2027-01-16T17:00:00Z').getTime();
const ZONE = 'America/New_York';
const MIN = 60_000;
const body = { id: 'w1', name: 'Mascoma Lake' };
const target = { id: 'r1', available: true };

const v = (view: object, extra: object = {}): NotificationView =>
  ({ id: 'n1', createdAt: NOW - 12 * MIN, ...view, ...extra }) as NotificationView;

describe('notificationWhen', () => {
  it('writes minutes, hours, the weekday, then the date', () => {
    expect(notificationWhen(NOW - 10_000, NOW, ZONE)).toBe('now');
    expect(notificationWhen(NOW + 10_000, NOW, ZONE)).toBe('now');
    expect(notificationWhen(NOW - 12 * MIN, NOW, ZONE)).toBe('12 m');
    expect(notificationWhen(NOW - 60 * MIN, NOW, ZONE)).toBe('1 h');
    expect(notificationWhen(new Date('2027-01-15T17:00:00Z').getTime() - MIN, NOW, ZONE)).toBe(
      'Fri',
    );
    expect(notificationWhen(new Date('2027-01-09T17:00:00Z').getTime(), NOW, ZONE)).toBe('9 Jan');
    expect(notificationWhen(new Date('2026-01-09T17:00:00Z').getTime(), NOW, ZONE)).toBe(
      '9 Jan 2026',
    );
    expect(notificationWhen(NOW - 30 * 24 * 60 * MIN, NOW)).toMatch(/^\d{1,2} [A-Z][a-z]{2}$/);
    expect(notificationWhen(NOW - 3 * 24 * 60 * MIN, NOW)).toMatch(/^[A-Z][a-z]{2}$/);
  });
});

describe('the support-email notice', () => {
  it('wears the bell and has nowhere to go', () => {
    const view = v({ type: 'support_email_received' });
    expect(notificationMark(view)).toEqual({ kind: 'icon', icon: 'bell' });
    expect(notificationRowHref(view)).toBeNull();
    const [row] = notificationRows([view], new Set(), NOW, ZONE);
    expect(row).toMatchObject({
      title: 'We got your email',
      detail: 'It reached Gli support. We’ll answer by email.',
      href: null,
      kind: 'support_email_received',
    });
  });
});

describe('someone went through, in the bell (D503)', () => {
  const view = v({
    type: 'accident_report',
    target,
    body: { id: 'w1', name: 'Example Pond' },
    when: { at: NOW - 60 * MIN, skateEndTime: NOW - 30 * MIN },
    timeZone: ZONE,
  });

  it('wears the hazard’s mark and opens the report', () => {
    expect(notificationMark(view)).toEqual({ kind: 'icon', icon: 'hazard', tone: 'bad' });
    expect(notificationRowHref(view)).toBe('/report/r1');
    const [row] = notificationRows([view], new Set(), NOW, ZONE);
    expect(row).toMatchObject({ href: '/report/r1', kind: 'accident_report' });
    expect(row?.title).toMatch(/Example Pond/);
  });

  it('goes nowhere once the report is gone', () => {
    expect(
      notificationRowHref({ ...view, target: { ...target, available: false } } as never),
    ).toBeNull();
  });
});

describe('thin ice in the bell', () => {
  const thinIce = { underTwo: true, throughout: true, found: '1.5″' };

  it.each(['favorite_report', 'great_report_nearby', 'thin_ice_report'])(
    'a %s with thin ice wears the hazard’s mark; without, the report’s',
    (type) => {
      expect(notificationMark(v({ type, target, body, count: 1, thinIce }))).toEqual({
        kind: 'icon',
        icon: 'hazard',
        tone: 'bad',
      });
      expect(notificationMark(v({ type, target, body, count: 1 }))).toEqual({
        kind: 'icon',
        icon: 'report',
      });
    },
  );

  it('says so in words too, and opens the lake', () => {
    const rows = notificationRows(
      [
        v({ type: 'thin_ice_report', target, body, count: 1, thinIce }),
        v({ id: 'n2', type: 'favorite_report', target, body, count: 1, thinIce }),
      ],
      new Set(),
      NOW,
      ZONE,
    );
    expect(rows[0]).toMatchObject({ title: 'Thin ice reported on Mascoma Lake: 1.5″' });
    expect(rows[1]).toMatchObject({
      title: 'New report on Mascoma Lake',
      detail: 'Thin ice: 1.5″',
    });
    expect(rows[0]?.href).toBe(rows[1]?.href);
    expect(rows[0]?.href).toContain('w1');
  });
});

describe('notificationMark', () => {
  it('shows the person for what someone did, a glyph for what happened', () => {
    const actors = { names: ['Sarah Berman'], count: 1 };
    expect(
      notificationMark(
        v({ type: 'report_commented', reply: false, target, body, actors, count: 1 }),
      ),
    ).toEqual({ kind: 'person', name: 'Sarah Berman' });
    expect(
      notificationMark(
        v({
          type: 'report_commented',
          reply: false,
          target,
          body,
          actors: { names: [], count: 0 },
          count: 1,
        }),
      ),
    ).toEqual({ kind: 'person', name: 'Someone' });
    expect(
      notificationMark(
        v({ type: 'report_rated', kind: 'thumb', targetType: 'report', target, body, actors }),
      ),
    ).toEqual({ kind: 'person', name: 'Sarah Berman' });
    expect(
      notificationMark(
        v({
          type: 'report_rated',
          kind: 'thumb',
          targetType: 'report',
          target,
          body,
          actors: { names: [], count: 0 },
        }),
      ),
    ).toEqual({ kind: 'person', name: 'Someone' });
    expect(
      notificationMark(v({ type: 'report_rated', kind: 'corroboration', target, body, count: 2 })),
    ).toEqual({ kind: 'icon', icon: 'report' });
    expect(
      notificationMark(v({ type: 'hazard_confirmation', target, body, phase: 'confirmed' })),
    ).toEqual({ kind: 'icon', icon: 'hazard', tone: 'bad' });
    expect(
      notificationMark(v({ type: 'activity_detected', activityId: 'a', body, startTime: NOW })),
    ).toEqual({ kind: 'icon', icon: 'clock' });
    expect(notificationMark(v({ type: 'bounty_request', target, body }))).toEqual({
      kind: 'icon',
      icon: 'bounty',
    });
    expect(notificationMark(v({ type: 'bounty_answered', target, body, count: 1 }))).toEqual({
      kind: 'icon',
      icon: 'bounty',
    });
    expect(notificationMark(v({ type: 'content_flag_resolved', resolution: 'dismissed' }))).toEqual(
      { kind: 'icon', icon: 'flag' },
    );
    // A moderator's decision: on an ask or a drawing, the filed page; on an alert, the flag.
    for (const about of ['admit', 'name_landmark', 'name_bay', 'drawn'] as const) {
      expect(
        notificationMark(v({ type: 'moderator_decision', about, outcome: 'approved', body })),
      ).toEqual({ kind: 'icon', icon: 'report' });
    }
    expect(
      notificationMark(
        v({ type: 'moderator_decision', about: 'accessAlert', outcome: 'retracted', body }),
      ),
    ).toEqual({ kind: 'icon', icon: 'flag' });
    expect(notificationMark(v({ type: 'favorite_report', target, body, count: 1 }))).toEqual({
      kind: 'icon',
      icon: 'report',
    });
    expect(notificationMark(v({ type: 'great_report_nearby', target, body, count: 1 }))).toEqual({
      kind: 'icon',
      icon: 'report',
    });
    expect(
      notificationMark(v({ type: 'nearby_report_digest', bodies: [], totalCount: 0 })),
    ).toEqual({ kind: 'icon', icon: 'report' });
    expect(notificationMark(v({ type: 'unknown' }))).toEqual({ kind: 'icon', icon: 'bell' });
  });
});

describe('notificationRowHref', () => {
  it('routes a target, sends a recorded skate to a new report on its lake, and leaves the rest untappable', () => {
    expect(
      notificationRowHref(
        v({
          type: 'hazard_confirmation',
          target: { id: 'h 1', available: true },
          body,
          phase: 'confirmed',
        }),
      ),
    ).toBe('/hazard/h%201');
    expect(
      notificationRowHref(v({ type: 'activity_detected', activityId: 'a', body, startTime: NOW })),
    ).toBe('/water/w1?post=new&postBody=w1');
    expect(
      notificationRowHref(
        v({ type: 'activity_detected', activityId: 'a', body: null, startTime: NOW }),
      ),
    ).toBeNull();
    expect(
      notificationRowHref(v({ type: 'content_flag_resolved', resolution: 'actioned' })),
    ).toBeNull();
  });
});

describe("a watch's skate", () => {
  it("opens the skate's own door, and reads its day against the list's clock", () => {
    const skate = v({
      type: 'activity_detected',
      activityId: 'a 1',
      body,
      startTime: NOW - 3_600_000,
      endTime: NOW - 600_000,
      credit: 'Garmin fēnix 8',
    });
    expect(notificationRowHref(skate)).toBe(skateDoorPath('a 1'));
    expect(skateDoorPath('a 1')).toBe('/latest?postSkate=a%201');
    const [row] = notificationRows([skate], new Set(), NOW, 'America/New_York');
    expect(row?.detail).toMatch(/^Today · .* \| Garmin fēnix 8$/);
  });
});

describe('a moderator’s decision', () => {
  it('is worded by core, kept as its own kind, and goes to its body when there is one', () => {
    const views = [
      v({ type: 'moderator_decision', about: 'admit', outcome: 'approved', body }, { id: 'm1' }),
      v(
        {
          type: 'moderator_decision',
          about: 'name_landmark',
          outcome: 'declined',
          body,
          note: 'Already on the map as The Narrows',
        },
        { id: 'm2' },
      ),
      v(
        { type: 'moderator_decision', about: 'drawn', outcome: 'rejected', body: null },
        { id: 'm3' },
      ),
    ];
    const rows = notificationRows(views, new Set(), NOW, ZONE);
    rows.forEach((row, i) => {
      const words = describeNotification(views[i] as NotificationView, { timeZone: ZONE });
      // The sentence is core's, word for word — this module adds none.
      expect(row.title).toBe(words.title);
      expect(row.detail).toBe(words.detail);
      expect(row.kind).toBe('moderator_decision');
    });
    expect(rows[0]?.href).toBe(notificationRowHref(views[0] as NotificationView));
    expect(rows[2]?.href).toBe(notificationRowHref(views[2] as NotificationView));
  });
});

describe('notificationRows and groups', () => {
  const views = [
    v({ type: 'hazard_confirmation', target, body, phase: 'confirmed' }, { id: 'a' }),
    v({ type: 'favorite_report', target, body, count: 1 }, { id: 'b', readAt: NOW - MIN }),
    v({ type: 'unknown' }, { id: 'c', readAt: NOW - MIN }),
  ];

  it('keeps a row this opening stamped read drawn as new', () => {
    const rows = notificationRows(views, new Set(['b']), NOW, ZONE);
    expect(rows.map((r) => r.unread)).toEqual([true, true, false]);
    expect(rows[0]).toMatchObject({
      title: expect.stringContaining('still there'),
      when: '12 m',
      kind: 'hazard_confirmation',
      href: '/hazard/r1',
    });
    expect(rows[2]?.kind).toBeNull();
    expect(notificationRows(views, new Set(), NOW)[1]?.unread).toBe(false);
  });

  it('puts New before Earlier and drops an empty group', () => {
    const rows = notificationRows(views, new Set(), NOW, ZONE);
    expect(notificationGroups(rows).map((g) => [g.label, g.rows.length])).toEqual([
      ['New', 1],
      ['Earlier', 2],
    ]);
    expect(notificationGroups(rows.filter((r) => !r.unread)).map((g) => g.id)).toEqual(['earlier']);
    const detail = notificationRows(
      [
        v({
          type: 'report_commented',
          reply: false,
          target,
          body,
          actors: { names: ['A'], count: 1 },
          count: 2,
        }),
      ],
      new Set(),
      NOW,
    );
    expect(detail[0]?.detail).toBe('2 new comments');
  });
});
