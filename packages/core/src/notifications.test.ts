import { describe, expect, it } from 'vitest';
import { REQUEST_KINDS } from './corpusRequests';
import { hazardLifecyclePhase } from './hazardLifecycle';
import {
  describeActors,
  describeNotification,
  HIDDEN_BY_MODERATOR,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_PREF_KEY_FOR,
  NOTIFICATION_PREF_KEYS,
  NOTIFICATION_PREF_LABELS,
  NOTIFICATION_PREF_ORDER,
  NOTIFICATION_TYPES,
  type NotificationView,
  notificationPrefLabel,
  notificationPrefSubline,
  REMOVED_BY_MODERATOR,
  timezoneToSync,
} from './notifications';

const base = { id: 'n1', createdAt: 1_700_000_000_000 };
const lake = { id: 'b1', name: 'Lake Morey' };
const ok = { id: 'r1', available: true };
const gone = { id: 'r1', available: false };

describe('the notification vocabulary (D16 / D168)', () => {
  it('mirrors types and pref keys 1:1, and every key has a default, a label and a place in the order', () => {
    expect(NOTIFICATION_PREF_KEYS).toHaveLength(NOTIFICATION_TYPES.length);
    for (const type of NOTIFICATION_TYPES) {
      const key = NOTIFICATION_PREF_KEY_FOR[type];
      expect(NOTIFICATION_PREF_KEYS).toContain(key);
      expect(typeof NOTIFICATION_PREF_DEFAULTS[key]).toBe('boolean');
      expect(NOTIFICATION_PREF_LABELS[key].length).toBeGreaterThan(0);
    }
    expect([...NOTIFICATION_PREF_ORDER].sort()).toEqual([...NOTIFICATION_PREF_KEYS].sort());
  });
});

describe('describeActors', () => {
  it('reads naturally at one, two, three and many', () => {
    expect(describeActors({ names: [], count: 0 })).toBe('Someone');
    expect(describeActors({ names: ['Ellie'], count: 1 })).toBe('Ellie');
    expect(describeActors({ names: ['Ellie', 'Sam'], count: 2 })).toBe('Ellie and Sam');
    expect(describeActors({ names: ['Ellie', 'Sam'], count: 3 })).toBe('Ellie, Sam and 1 other');
    expect(describeActors({ names: ['Ellie', 'Sam'], count: 6 })).toBe('Ellie, Sam and 4 others');
    // A page that resolved only one name for a larger count still counts the rest.
    expect(describeActors({ names: ['Ellie'], count: 3 })).toBe('Ellie and 2 others');
  });
});

describe('describeNotification', () => {
  it('a thumb names the actors, the lake and the target kind, and taps through', () => {
    const view: NotificationView = {
      ...base,
      type: 'report_rated',
      kind: 'thumb',
      targetType: 'hazard',
      target: { id: 'h1', available: true },
      body: lake,
      actors: { names: ['Ellie'], count: 1 },
    };
    expect(describeNotification(view)).toEqual({
      title: 'Ellie found your hazard on Lake Morey helpful',
      target: { kind: 'hazard', id: 'h1' },
    });
  });

  it('a bounty ask says why this skater was told: reported there, lives nearby, or staying nearby (D445)', () => {
    const view: NotificationView = { ...base, type: 'bounty_request', target: ok, body: lake };
    const line = (v: NotificationView) => describeNotification(v).detail;
    expect(describeNotification(view)).toMatchObject({
      title: 'Someone’s looking for a report on Lake Morey',
      target: { kind: 'bounty', id: 'r1' },
    });
    expect(line(view)).toBe('You reported there recently — want to take another look?');
    expect(line({ ...view, near: { band: 30, from: 'home' } })).toBe(
      'You live nearby — can you scout it out?',
    );
    expect(line({ ...view, near: { band: 90, from: 'travel' } })).toBe(
      'You’re staying nearby — can you scout it out?',
    );
    // The one switch covers both reasons, and says so.
    expect(NOTIFICATION_PREF_LABELS.bountyRequest).toBe(
      "Someone's looking for a report on a lake near me or one I know",
    );
  });

  it('a degraded target is described and not tappable (A08 #5)', () => {
    const view: NotificationView = {
      ...base,
      type: 'report_commented',
      reply: false,
      target: gone,
      body: null,
      actors: { names: ['Sam'], count: 1 },
      count: 1,
    };
    const d = describeNotification(view);
    expect(d.title).toBe('Sam commented on a report that’s no longer available');
    expect(d.target).toBeNull();
  });

  it('a reply reads as a reply and a burst carries its count', () => {
    const view: NotificationView = {
      ...base,
      type: 'report_commented',
      reply: true,
      target: ok,
      body: lake,
      actors: { names: ['Sam', 'Ada'], count: 3 },
      count: 4,
    };
    expect(describeNotification(view)).toEqual({
      title: 'Sam, Ada and 1 other replied to your comment on Lake Morey',
      detail: '4 new comments',
      target: { kind: 'report', id: 'r1' },
    });
  });

  it('hazard phases each have a sentence', () => {
    for (const phase of ['confirmed', 'healing_unsafe', 'disputed', 'archived'] as const) {
      const d = describeNotification({
        ...base,
        type: 'hazard_confirmation',
        target: { id: 'h1', available: true },
        body: lake,
        phase,
      });
      expect(d.title).toContain('Lake Morey');
      expect(d.target).toEqual({ kind: 'hazard', id: 'h1' });
    }
  });

  it('a flag verdict says only the verdict', () => {
    const d = describeNotification({
      ...base,
      type: 'content_flag_resolved',
      resolution: 'dismissed',
    });
    expect(d.title).toBe('A moderator reviewed something you flagged and left it up');
    expect(d.target).toBeNull();
  });

  it('a camera said to be back, that isn’t, was never “left up”', () => {
    const d = describeNotification({
      ...base,
      type: 'content_flag_resolved',
      resolution: 'dismissed',
      stillOff: true,
    });
    expect(d).toEqual({
      title: 'We looked at the camera you said was back, and it’s still off',
      target: null,
    });
  });

  it('a single report in a named bay says the bay, with the lake in parentheses (A09)', () => {
    expect(
      describeNotification({
        ...base,
        type: 'favorite_report',
        target: ok,
        body: { id: 'b1', name: 'Lake Champlain' },
        count: 1,
        subAreaName: 'Malletts Bay',
      }).title,
    ).toBe('New report in Malletts Bay (Lake Champlain)');
    expect(
      describeNotification({
        ...base,
        type: 'great_report_nearby',
        target: ok,
        body: { id: 'b1', name: 'Lake Champlain' },
        count: 1,
        subAreaName: 'Malletts Bay',
      }).title,
    ).toBe('Great ice reported in Malletts Bay (Lake Champlain)');
    // A bucket of several may span bays, so it names the lake even when a bay is supplied.
    expect(
      describeNotification({
        ...base,
        type: 'favorite_report',
        target: ok,
        body: { id: 'b1', name: 'Lake Champlain' },
        count: 2,
        subAreaName: 'Malletts Bay',
      }).title,
    ).toBe('2 new reports on Lake Champlain');
  });

  it('report buckets land on the lake, the digest summarizes across lakes', () => {
    expect(
      describeNotification({
        ...base,
        type: 'great_report_nearby',
        target: ok,
        body: lake,
        count: 2,
      }),
    ).toEqual({ title: '2 great reports on Lake Morey', target: { kind: 'water', id: 'b1' } });
    expect(
      describeNotification({
        ...base,
        type: 'nearby_report_digest',
        bodies: [
          { body: lake, target: ok, count: 2 },
          {
            body: { id: 'b2', name: 'Lake Fairlee' },
            target: { id: 'r2', available: true },
            count: 1,
          },
        ],
        totalCount: 3,
      }),
    ).toEqual({
      title: '3 new reports near you across 2 lakes',
      detail: 'Lake Morey · Lake Fairlee',
      target: { kind: 'water', id: 'b1' },
    });
  });

  describe('thin ice (D502)', () => {
    const thin = { underTwo: true, throughout: true, found: '1.5″' };
    /** 5″, with an inch at the inlet. */
    const spot = { underTwo: true, throughout: false, found: '1″' };
    const thinRow: NotificationView = {
      ...base,
      type: 'thin_ice_report',
      target: ok,
      body: lake,
      count: 1,
      thinIce: thin,
    };

    it('is off until the person says they are experienced on it', () => {
      expect(NOTIFICATION_PREF_DEFAULTS.thinIceReport).toBe(false);
      expect(NOTIFICATION_PREF_LABELS.thinIceReport).toMatch(/^I’m experienced on thin ice\./);
      expect(NOTIFICATION_PREF_ORDER.at(-1)).toBe('thinIceReport');
    });

    it('its own notice gives the place and the figure in the title', () => {
      expect(describeNotification(thinRow)).toEqual({
        title: 'Thin ice reported on Lake Morey: 1.5″',
        target: { kind: 'water', id: 'b1' },
      });
      expect(describeNotification({ ...thinRow, subAreaName: 'West Bay' }).title).toBe(
        'Thin ice reported in West Bay (Lake Morey): 1.5″',
      );
      expect(describeNotification({ ...thinRow, count: 3 })).toMatchObject({
        title: '3 thin ice reports on Lake Morey',
        detail: 'Thin ice: 1.5″',
      });
    });

    it('is in the units of whoever reads it', () => {
      const cm = {
        ...thin,
        figure: { method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '4' } },
      } as const;
      expect(describeNotification({ ...thinRow, thinIce: cm }, { units: 'metric' }).title).toBe(
        'Thin ice reported on Lake Morey: 4 cm',
      );
      expect(describeNotification({ ...thinRow, thinIce: cm }).title).toBe(
        'Thin ice reported on Lake Morey: 1.5″',
      );
      expect(
        describeNotification({ ...thinRow, count: 2, thinIce: cm }, { units: 'metric' }).detail,
      ).toBe('Thin ice: 4 cm');
      expect(notificationPrefLabel('thinIceReport', 'metric')).toBe(
        'I’m experienced on thin ice. Tell me about reports of 5 cm or less',
      );
      expect(notificationPrefLabel('thinIceReport', 'us')).toBe(
        NOTIFICATION_PREF_LABELS.thinIceReport,
      );
      expect(notificationPrefLabel('favoriteReport', 'metric')).toBe(
        NOTIFICATION_PREF_LABELS.favoriteReport,
      );
      expect(notificationPrefSubline('thinIceReport', 'metric')).toMatch(/^When nothing over 5 cm/);
      expect(notificationPrefSubline('thinIceReport')).toMatch(/^When nothing over 2″/);
      expect(notificationPrefSubline('accidentReport')).toMatch(/doesn’t mean/);
      expect(notificationPrefSubline('reportRated')).toBeUndefined();
    });

    it('a favorite’s notice is marked, and any other is as it was', () => {
      expect(describeNotification({ ...thinRow, type: 'favorite_report' })).toEqual({
        title: 'New report on Lake Morey',
        detail: 'Thin ice: 1.5″',
        target: { kind: 'water', id: 'b1' },
      });
      expect(
        describeNotification({
          ...base,
          type: 'favorite_report',
          target: ok,
          body: lake,
          count: 1,
        }).detail,
      ).toBeUndefined();
    });

    it('never calls a report great ice once it reads under 2″', () => {
      expect(describeNotification({ ...thinRow, type: 'great_report_nearby' })).toMatchObject({
        title: 'New report on Lake Morey',
        detail: 'Thin ice: 1.5″',
      });
    });

    it('a thin spot on thicker ice changes no title, and is marked', () => {
      const detail = 'Thin ice: 1″';
      expect(
        describeNotification({ ...thinRow, type: 'great_report_nearby', thinIce: spot }),
      ).toMatchObject({ title: 'Great ice reported on Lake Morey', detail });
      expect(
        describeNotification({ ...thinRow, type: 'favorite_report', thinIce: spot }),
      ).toMatchObject({ title: 'New report on Lake Morey', detail });
      // A thin row whose report has since gained a thicker reading.
      expect(describeNotification({ ...thinRow, thinIce: spot })).toMatchObject({
        title: 'New report on Lake Morey',
        detail,
      });
    });

    it('a notice whose report was corrected upward stops saying thin ice', () => {
      const corrected: NotificationView = {
        ...base,
        type: 'thin_ice_report',
        target: ok,
        body: lake,
        count: 1,
      };
      expect(describeNotification(corrected).title).toBe('New report on Lake Morey');
      expect(describeNotification({ ...corrected, count: 2 }).title).toBe(
        '2 new reports on Lake Morey',
      );
    });

    it('a digest names its thin-ice lakes first and marks each; one lake gives the figure', () => {
      const entry = (id: string, name: string, thinIce?: typeof thin) => ({
        body: { id, name },
        target: ok,
        count: 1,
        ...(thinIce ? { thinIce } : {}),
      });
      const digest = (bodies: ReturnType<typeof entry>[]) =>
        describeNotification({
          ...base,
          type: 'nearby_report_digest',
          bodies,
          totalCount: bodies.length,
        });
      expect(
        digest([
          entry('b1', 'Lake Morey'),
          entry('b2', 'Lake Fairlee'),
          entry('b3', 'Silver Lake'),
          entry('b4', 'Post Pond', thin),
        ]),
      ).toEqual({
        title: '4 new reports near you across 4 lakes',
        detail: 'Post Pond (thin ice) · Lake Morey · Lake Fairlee',
        target: { kind: 'water', id: 'b1' },
      });
      expect(digest([entry('b4', 'Post Pond', thin)]).detail).toBe('Thin ice: 1.5″');
      expect(digest([entry('b1', 'Lake Morey')]).detail).toBeUndefined();
    });
  });

  it('the unknown row is a sentence too', () => {
    const d = describeNotification({ ...base, type: 'unknown' });
    expect(d.title.length).toBeGreaterThan(0);
    expect(d.target).toBeNull();
  });

  it('a recorded skate names the lake, carries its own time in the given zone, and lands on the list (A08 §2.4)', () => {
    // 2026-01-10 19:00Z — 2pm in New York, 11am in Los Angeles. The zone decides which one the
    // detail line says; a server composing this in UTC must pass the recipient's.
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a1',
      body: lake,
      startTime: Date.UTC(2026, 0, 10, 19, 0),
    };
    const east = describeNotification(view, { timeZone: 'America/New_York' });
    expect(east.title).toBe('You skated on Lake Morey. Add a report?');
    expect(east.detail).toMatch(/2:00 PM/);
    expect(east.target).toEqual({ kind: 'unreported_skates' });
    expect(describeNotification(view, { timeZone: 'America/Los_Angeles' }).detail).toMatch(
      /11:00 AM/,
    );
    expect(describeNotification({ ...view, body: null }).title).toBe(
      'You recorded a skate. Add a report?',
    );
  });

  it("a watch skate's invitation names its device and today's times, and opens its own door", () => {
    const tz = 'America/New_York';
    // 9:30–11:30 AM in New York on 2026-01-15; the clock reads at noon the same day.
    const start = Date.UTC(2026, 0, 15, 14, 30);
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a1',
      body: lake,
      startTime: start,
      endTime: start + 2 * 3_600_000,
      credit: 'Garmin fēnix 8',
    };
    const now = Date.UTC(2026, 0, 15, 17);
    const d = describeNotification(view, { timeZone: tz, now });
    expect(d.title).toBe('You skated on Lake Morey. Add a report?');
    expect(d.detail).toBe('Today · 9:30–11:30 AM | Garmin fēnix 8');
    expect(d.target).toEqual({ kind: 'unreported_skates', activityId: 'a1' });
    // A push reads as one sentence; only the line differs.
    expect(describeNotification(view, { timeZone: tz, now, surface: 'push' })).toEqual({
      ...d,
      detail: 'Today, 9:30–11:30 AM · Garmin fēnix 8',
    });
    // Without a clock the line names the skate's time instead of "today".
    expect(describeNotification(view, { timeZone: tz }).detail).toMatch(
      /9:30 AM.*\| Garmin fēnix 8$/,
    );
    // A later day names it.
    expect(describeNotification(view, { timeZone: tz, now: now + 5 * 86_400_000 }).detail).toBe(
      'Thursday · 9:30–11:30 AM | Garmin fēnix 8',
    );
  });

  it('a skate kept without its track says the person was out at the lake, never on it', () => {
    const tz = 'America/New_York';
    const start = Date.UTC(2026, 0, 15, 14, 30);
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a1',
      body: lake,
      startTime: start,
      credit: 'Garmin',
      nearOnly: true,
    };
    const now = Date.UTC(2026, 0, 15, 17);
    const d = describeNotification(view, { timeZone: tz, now });
    expect(d.title).toBe('You were out at Lake Morey today. Add a report?');
    expect(d.title).not.toMatch(/skated on/);
    expect(describeNotification({ ...view, body: null }, { timeZone: tz, now }).title).toBe(
      'You were out near a lake today. Add a report?',
    );
    expect(describeNotification(view, { timeZone: tz }).title).toBe(
      'You were out at Lake Morey. Add a report?',
    );
  });

  it('the evening reminder asks a second time, in its own words', () => {
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a1',
      body: lake,
      startTime: Date.UTC(2026, 0, 15, 14, 30),
      credit: 'Garmin fēnix 8',
      reminder: true,
    };
    expect(describeNotification(view).title).toBe('Still want to add a report on Lake Morey?');
    expect(describeNotification({ ...view, body: null }).title).toBe(
      'Still want to add a report on your skate?',
    );
  });
});

describe('describeNotification — a moderator’s decision (D285)', () => {
  type Decision = Extract<NotificationView, { type: 'moderator_decision' }>;
  const decision = (over: Omit<Partial<Decision>, 'type'>): Decision => ({
    ...base,
    type: 'moderator_decision',
    about: 'admit',
    outcome: 'approved',
    body: lake,
    ...over,
  });
  const ABOUTS: Decision['about'][] = [...REQUEST_KINDS, 'drawn', 'accessAlert'];
  const OUTCOMES: Decision['outcome'][] = [
    'approved',
    'declined',
    'merged',
    'rejected',
    'retracted',
  ];
  /** The pairs a writer gives: an ask is approved or declined, a drawing approved, rejected or merged. */
  const written = (about: Decision['about'], outcome: Decision['outcome']) =>
    about === 'accessAlert'
      ? outcome === 'retracted'
      : about === 'drawn'
        ? outcome === 'approved' || outcome === 'rejected' || outcome === 'merged'
        : outcome === 'approved' || outcome === 'declined';
  // D3: what was decided, never a word on the ice.
  const ICE_WORDS = /\b(safe|unsafe|skateable|skatable|good to go|thick|solid|ice|clear)\b/i;

  it('words an approved ask by what it did, with the lake', () => {
    const titles = Object.fromEntries(
      REQUEST_KINDS.map((about) => [about, describeNotification(decision({ about })).title]),
    );
    expect(titles).toEqual({
      activate: 'Gli added Lake Morey to the map',
      admit: 'Gli added Lake Morey to the map',
      restore: 'Gli put Lake Morey back on the map',
      contest_access: 'Gli marked Lake Morey as having public access',
      takedown: 'Gli took Lake Morey off the map, as you asked',
      suggest_camera: 'Gli added the camera you found on Lake Morey',
      name_bay: 'Gli added the bay you named on Lake Morey',
      name_landmark: 'Gli added the place you named on Lake Morey',
    });
    expect(describeNotification(decision({ about: 'activate' })).target).toEqual({
      kind: 'water',
      id: 'b1',
    });
    // A takedown took the lake off the map: the tap goes nowhere.
    expect(describeNotification(decision({ about: 'takedown' })).target).toBeNull();
  });

  it('a decline says what was asked and carries the moderator’s note as its second line (D179)', () => {
    const d = describeNotification(
      decision({
        about: 'name_bay',
        outcome: 'declined',
        note: '  Already on the map as Long Bay  ',
      }),
    );
    expect(d).toEqual({
      title: 'Your request to name a bay on Lake Morey was declined',
      detail: 'Already on the map as Long Bay',
      target: { kind: 'water', id: 'b1' },
    });
    // An admit has no lake yet; the sentence stands without one.
    expect(
      describeNotification(
        decision({ about: 'admit', outcome: 'declined', body: null, note: 'No' }),
      ),
    ).toEqual({ title: 'Your request to add a lake was declined', detail: 'No', target: null });
    // A blank note is no second line.
    expect(
      describeNotification(decision({ about: 'restore', outcome: 'declined', note: '  ' })).detail,
    ).toBeUndefined();
    // An approval's note, when the moderator left one, is read the same way.
    expect(describeNotification(decision({ about: 'activate', note: 'Welcome back' })).detail).toBe(
      'Welcome back',
    );
  });

  it('a drawing approved, rejected or merged; a rejection carries no reason and no tap', () => {
    expect(describeNotification(decision({ about: 'drawn' }))).toEqual({
      title: 'Gli added Lake Morey, the lake you drew, to the map',
      target: { kind: 'water', id: 'b1' },
    });
    expect(
      describeNotification(decision({ about: 'drawn', outcome: 'rejected', note: 'Duplicate' })),
    ).toEqual({ title: 'Gli didn’t add Lake Morey, the lake you drew, to the map', target: null });
    expect(describeNotification(decision({ about: 'drawn', outcome: 'merged' })).title).toBe(
      'Your drawing was merged into Lake Morey — anything you reported there moved with it',
    );
  });

  it('a retraction names the alert’s spot and lake, never the moderator’s reason', () => {
    const alert = (over: Omit<Partial<Decision>, 'type'>) =>
      describeNotification(decision({ about: 'accessAlert', outcome: 'retracted', ...over }));
    expect(alert({ place: 'Route 5 lot', note: 'Spam' })).toEqual({
      title: 'A moderator took down your access alert at Route 5 lot, Lake Morey',
      target: { kind: 'water', id: 'b1' },
    });
    expect(alert({}).title).toBe('A moderator took down your access alert on Lake Morey');
    expect(alert({ body: null, place: 'Route 5 lot' })).toEqual({
      title: 'A moderator took down your access alert at Route 5 lot',
      target: null,
    });
    expect(alert({ body: null }).title).toBe('A moderator took down your access alert');
  });

  it('a report or comment of theirs taken down: who can see it now, the way to it, and no reason', () => {
    const own = (over: Omit<Partial<Decision>, 'type'>) =>
      describeNotification(decision({ about: 'report', reportId: 'r1', note: 'Spam', ...over }));
    const target = { kind: 'report', id: 'r1' };
    expect(own({ outcome: 'hidden' })).toEqual({
      title: 'A moderator hid your report on Lake Morey',
      detail: HIDDEN_BY_MODERATOR,
      target,
    });
    expect(own({ outcome: 'removed', about: 'comment', body: null })).toEqual({
      title: 'A moderator removed your comment on a report',
      detail: REMOVED_BY_MODERATOR,
      target,
    });
    expect(own({ outcome: 'restored', count: 2, body: null }).title).toBe(
      'A moderator brought back 2 of your reports',
    );
    for (const outcome of ['hidden', 'removed', 'restored'] as const) {
      for (const count of [1, 3]) {
        const d = own({ outcome, count });
        expect(`${d.title} ${d.detail}`).not.toMatch(ICE_WORDS);
      }
    }
    expect(own({ outcome: 'approved' }).title).toBe(
      'A moderator made a decision on something you sent',
    );
  });

  it('a kind this build has no words for reads as the plain sentence, never a throw', () => {
    for (const about of ['photo', 'toString', '__proto__', undefined]) {
      for (const outcome of OUTCOMES) {
        const view = decision({ outcome, about: about as never });
        expect(describeNotification(view)).toEqual({
          title: 'A moderator made a decision on something you sent',
          target: { kind: 'water', id: 'b1' },
        });
      }
    }
  });

  it('every about × outcome is a sentence, with and without its lake, and never a word on the ice', () => {
    for (const about of ABOUTS) {
      for (const outcome of OUTCOMES) {
        for (const body of [lake, null]) {
          for (const extra of [{}, { note: 'Thin and unsafe — stay off' }, { place: 'The ramp' }]) {
            const d = describeNotification(decision({ about, outcome, body, ...extra }));
            expect(d.title.length, `${about} × ${outcome}`).toBeGreaterThan(0);
            expect(d.title, `${about} × ${outcome}`).not.toMatch(ICE_WORDS);
            // A pair no writer gives reads as a plain decision, never another pair's words.
            if (!written(about, outcome)) {
              expect(d.title).toBe('A moderator made a decision on something you sent');
            }
            // Only a request's note reaches the asker; a retraction's or rejection's reason never.
            if (about === 'accessAlert' || about === 'drawn') expect(d.detail).toBeUndefined();
            if (d.target !== null) expect(d.target).toEqual({ kind: 'water', id: 'b1' });
            if (body === null) expect(d.target).toBeNull();
          }
        }
      }
    }
  });
});

describe('timezoneToSync (A08 §3)', () => {
  it('writes only when the device knows its zone and it differs from the stored one', () => {
    expect(timezoneToSync(undefined, 'America/New_York')).toBe('America/New_York');
    expect(timezoneToSync('America/New_York', 'America/Los_Angeles')).toBe('America/Los_Angeles');
    expect(timezoneToSync('America/New_York', 'America/New_York')).toBeNull();
    expect(timezoneToSync(undefined, null)).toBeNull();
    expect(timezoneToSync('America/New_York', null)).toBeNull();
  });
});

describe('hazardLifecyclePhase', () => {
  it('orders archived > disputed > healing > confirmed > provisional', () => {
    expect(
      hazardLifecyclePhase({ status: 'archived', healingState: 'disputed', confirmCount: 5 }, true),
    ).toBe('archived');
    expect(
      hazardLifecyclePhase({ status: 'active', healingState: 'disputed', confirmCount: 5 }, true),
    ).toBe('disputed');
    expect(
      hazardLifecyclePhase(
        { status: 'active', healingState: 'healing_unsafe', confirmCount: 0 },
        false,
      ),
    ).toBe('healing_unsafe');
    expect(
      hazardLifecyclePhase({ status: 'active', healingState: 'none', confirmCount: 1 }, false),
    ).toBe('confirmed');
    expect(
      hazardLifecyclePhase({ status: 'active', healingState: 'none', confirmCount: 0 }, false),
    ).toBe('provisional');
    // A passage marker needs two confirmations (D64).
    expect(
      hazardLifecyclePhase({ status: 'active', healingState: 'none', confirmCount: 1 }, true),
    ).toBe('provisional');
    expect(
      hazardLifecyclePhase({ status: 'active', healingState: 'none', confirmCount: 2 }, true),
    ).toBe('confirmed');
  });
});
