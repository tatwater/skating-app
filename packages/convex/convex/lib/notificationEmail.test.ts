import {
  NOTIFICATION_PREF_KEY_FOR,
  NOTIFICATION_PREF_LABELS,
  type NotificationView,
  REQUEST_KINDS,
  type ThinIce,
  thinIceOf,
} from '@skating/core';
import { ON_THE_MAP_CAUTION } from '@skating/email';
import { describe, expect, test } from 'vitest';
import type { HudContent } from './hudMail';
import {
  decisionCopy,
  digestTime,
  notificationEmailContent,
  notificationSettingsUrl,
  reportWhen,
  webPathForTarget,
} from './notificationEmail';
import type { NotificationEmailDetail } from './notificationEmailDetail';

const ZONE = 'America/New_York';
// Thu, Dec 17 2026, 3:22 pm in New York.
const NOW = Date.UTC(2026, 11, 17, 20, 22);
const base = { id: 'n1', createdAt: NOW };
const WEB = 'https://app.example.test';
const opts = {
  webAppUrl: WEB,
  settingsUrl: notificationSettingsUrl(WEB),
  unsubscribeUrl: 'https://x.convex.site/unsubscribe?u=1&t=2',
  timeZone: ZONE,
  units: 'us' as const,
  now: NOW,
};
const unknown: NotificationView = { ...base, type: 'unknown' };
const lake = { id: 'w1', name: 'Lake Fairlee' };
const plain: NotificationEmailDetail = { type: 'plain' };

/** Every string an email carries, for the D3 sweep. */
function words(c: HudContent): string {
  return JSON.stringify(c);
}

/** The cautions an email draws. */
const cautions = (c: HudContent) => c.blocks.flatMap((b) => (b.kind === 'caution' ? [b.text] : []));
const buttons = (c: HudContent) =>
  c.blocks.flatMap((b) => (b.kind === 'button' ? [{ label: b.label, href: b.href }] : []));

/** Each email's footer quotes its own setting and links to settings and the unsubscribe. */
function expectFooter(c: HudContent, type: keyof typeof NOTIFICATION_PREF_KEY_FOR) {
  const label = NOTIFICATION_PREF_LABELS[NOTIFICATION_PREF_KEY_FOR[type]];
  expect(c.footer?.text).toContain(`“${label}” is on in your settings.`);
  expect(c.footer?.links?.map((l) => l.href)).toEqual([opts.settingsUrl, opts.unsubscribeUrl]);
  // The REF is the send step's: never in what a sender writes.
  expect('ref' in c).toBe(false);
  expect('dev' in c).toBe(false);
}

/** No copy says or implies the ice is safe (D3). */
function expectNoVerdict(c: HudContent) {
  expect(words(c)).not.toMatch(/\bsafe\b|skateable|good to go/i);
}

const must = (c: HudContent | null): HudContent => {
  if (c === null) throw new Error('expected an email');
  return c;
};

describe('webPathForTarget', () => {
  test('maps every target kind to its web route, and the ones with no web surface to null', () => {
    expect(webPathForTarget({ kind: 'report', id: 'r' }, unknown)).toBe('/report/r');
    expect(webPathForTarget({ kind: 'hazard', id: 'h' }, unknown)).toBe('/hazard/h');
    expect(webPathForTarget({ kind: 'bounty', id: 'b' }, unknown)).toBe('/bounty/b');
    expect(webPathForTarget({ kind: 'water', id: 'w' }, unknown)).toBe('/water/w');
    expect(webPathForTarget({ kind: 'flags' }, unknown)).toBeNull();
    expect(webPathForTarget(null, unknown)).toBeNull();
    // An unreported skate has no web list — it falls back to the lake when there is one.
    const skate: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a',
      body: { id: 'w', name: 'Lake Morey' },
      startTime: 0,
    };
    expect(webPathForTarget({ kind: 'unreported_skates' }, skate)).toBe('/water/w');
    expect(webPathForTarget({ kind: 'unreported_skates' }, { ...skate, body: null })).toBeNull();
  });
});

describe('the times an email prints', () => {
  test('a digest row is its clock on the digest’s day, and its weekday before that', () => {
    expect(digestTime(Date.UTC(2026, 11, 17, 16, 40), NOW, ZONE)).toBe('11:40 AM');
    expect(digestTime(Date.UTC(2026, 11, 16, 14, 15), NOW, ZONE)).toBe('WED 9:15 AM');
  });
  test('a report preview reads day, date and clock in caps', () => {
    expect(reportWhen(Date.UTC(2026, 11, 17, 15, 5), ZONE)).toBe('THU 17 DEC · 10:05 AM');
  });
  test('the settings link is the web app’s notification settings', () => {
    expect(notificationSettingsUrl(WEB)).toBe(`${WEB}/settings/notifications`);
  });
});

describe('notificationEmailContent', () => {
  test('a thin-ice report’s line in the digest is marked, with the figure', () => {
    const at = Date.UTC(2026, 11, 17, 15, 5);
    const thinIce = { underTwo: true, throughout: true, found: '1.5″' };
    const c = must(
      notificationEmailContent(
        {
          ...base,
          type: 'nearby_report_digest',
          bodies: [{ body: lake, target: { id: 'r1', available: true }, count: 3, thinIce }],
          totalCount: 3,
        },
        {
          type: 'nearby_report_digest',
          lakes: [
            {
              id: 'w1',
              name: 'Lake Fairlee',
              reports: [
                { who: 'Joy Okafor', where: 'Treasure Island', at, quality: 'great', thinIce },
                { who: 'Dev Mehta', at, thinIce: { ...thinIce, throughout: false, found: '1″' } },
                { who: 'Ana Ruiz', where: 'North End', at },
              ],
              count: 3,
            },
          ],
          reportCount: 3,
          lakeCount: 1,
        },
        opts,
      ),
    );
    const lakes = c.blocks.find((b) => b.kind === 'lakes');
    expect(lakes?.kind === 'lakes' && lakes.lakes[0]?.reports).toEqual([
      {
        who: 'Joy Okafor',
        where: 'Treasure Island',
        time: '10:05 AM',
        rating: 'GREAT',
        mark: 'Thin ice: 1.5″',
      },
      { who: 'Dev Mehta', time: '10:05 AM', mark: 'Thin ice: 1″' },
      { who: 'Ana Ruiz', where: 'North End', time: '10:05 AM' },
    ]);
    expectNoVerdict(c);
  });

  test('a reader on metric gets the figure in centimeters, in the digest and a bounty’s answer', () => {
    const at = Date.UTC(2026, 11, 17, 15, 5);
    const thinIce = thinIceOf({ readings: [{ method: 'measured', valueCm: 3.81 }] }) as ThinIce;
    const metric = { ...opts, units: 'metric' as const };
    const report = { who: 'Joy Okafor', at, thinIce };
    const digest = must(
      notificationEmailContent(
        { ...base, type: 'nearby_report_digest', bodies: [], totalCount: 1 },
        {
          type: 'nearby_report_digest',
          lakes: [{ id: 'w1', name: 'Lake Fairlee', reports: [report], count: 1 }],
          reportCount: 1,
          lakeCount: 1,
        },
        metric,
      ),
    );
    const answered = must(
      notificationEmailContent(
        {
          ...base,
          type: 'bounty_answered',
          target: { id: 'b1', available: true },
          body: lake,
          count: 1,
        },
        { type: 'bounty_answered', report },
        metric,
      ),
    );
    for (const c of [digest, answered]) {
      expect(words(c)).toContain('Thin ice: 4 cm');
      expect(words(c)).not.toContain('1.5″');
      expectNoVerdict(c);
    }
  });

  test('a report of someone going through the ice says so first on its line, then its thin ice', () => {
    const at = Date.UTC(2026, 11, 17, 15, 5);
    const thinIce = { underTwo: true, throughout: true, found: '1.5″' };
    const marks = [
      { wentThrough: true as const, thinIce },
      { wentThrough: true as const },
      // One marked on the map alone has no figure, and is given none.
      { thinIceMarked: true as const },
      { hazardsUnread: true as const },
    ];
    const c = must(
      notificationEmailContent(
        { ...base, type: 'nearby_report_digest', bodies: [], totalCount: 2 },
        {
          type: 'nearby_report_digest',
          lakes: [
            {
              id: 'w1',
              name: 'Example Pond',
              reports: marks.map((m) => ({ who: 'Pat', at, ...m })),
              count: 2,
            },
          ],
          reportCount: 2,
          lakeCount: 1,
        },
        opts,
      ),
    );
    const lakes = c.blocks.find((b) => b.kind === 'lakes');
    expect(lakes?.kind === 'lakes' && lakes.lakes[0]?.reports.map((r) => r.mark)).toEqual([
      'Went through the ice · Thin ice: 1.5″',
      'Went through the ice',
      'Thin ice marked',
      'May have hazards',
    ]);
    expectNoVerdict(c);
  });

  test('the digest lists each lake’s reports, counts the whole digest and goes to Latest', () => {
    const view: NotificationView = {
      ...base,
      type: 'nearby_report_digest',
      bodies: [{ body: lake, target: { id: 'r1', available: true }, count: 3 }],
      totalCount: 3,
    };
    const detail: NotificationEmailDetail = {
      type: 'nearby_report_digest',
      lakes: [
        {
          id: 'w1',
          name: 'Lake Fairlee',
          reports: [
            {
              who: 'Joy Okafor',
              where: 'Treasure Island',
              at: Date.UTC(2026, 11, 17, 15, 5),
              quality: 'great',
            },
            { who: 'Dev Mehta', at: Date.UTC(2026, 11, 17, 13, 50) },
          ],
          count: 4,
        },
      ],
      reportCount: 9,
      lakeCount: 7,
    };
    const c = must(notificationEmailContent(view, detail, opts));
    expect(c.subject).toBe('9 new reports near you across 7 lakes');
    expectFooter(c, 'nearby_report_digest');
    const lakes = c.blocks.find((b) => b.kind === 'lakes');
    expect(lakes?.kind === 'lakes' && lakes.lakes).toEqual([
      {
        name: 'Lake Fairlee',
        href: `${WEB}/water/w1`,
        count: 4,
        reports: [
          { who: 'Joy Okafor', where: 'Treasure Island', time: '10:05 AM', rating: 'GREAT' },
          { who: 'Dev Mehta', time: '8:50 AM' },
        ],
      },
    ]);
    expect(buttons(c)).toEqual([{ label: 'See the latest', href: `${WEB}/latest` }]);
    expect(cautions(c)[0]).toMatch(/check it yourself/);
    expectNoVerdict(c);
    // Nothing left to show, nothing to send.
    expect(notificationEmailContent(view, { ...detail, lakes: [] }, opts)).toBeNull();
    expect(notificationEmailContent(view, null, opts)).toBeNull();
  });

  test('an unreported skate says where, when and from what, and links to its lake', () => {
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a1',
      body: lake,
      startTime: Date.UTC(2026, 11, 16, 14, 40),
    };
    const c = must(
      notificationEmailContent(
        view,
        { type: 'activity_detected', where: 'Lake Fairlee', source: 'Strava' },
        opts,
      ),
    );
    expect(c.subject).toBe('You skated on Lake Fairlee. Add a report?');
    expect(c.meta).toEqual(['17 DEC 2026 · 15:22 EST', 'VIA STRAVA']);
    expectFooter(c, 'activity_detected');
    const facts = c.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.value)).toEqual([
      'Lake Fairlee',
      'Wed, Dec 16, 9:40 am',
      'Your Strava activity',
    ]);
    expect(buttons(c)[0]?.href).toBe(`${WEB}/water/w1`);
    // With no lake and no source: the inbox, and no source line.
    const bare = must(
      notificationEmailContent({ ...view, body: null }, { type: 'activity_detected' }, opts),
    );
    expect(bare.subject).toBe('You recorded a skate. Add a report?');
    expect(buttons(bare)[0]?.href).toBe(`${WEB}/notifications`);
    expect(bare.meta).toEqual(['17 DEC 2026 · 15:22 EST']);
    expect(notificationEmailContent(view, plain, opts)).toBeNull();
  });

  test('a watch’s skate names its device, shows its map and opens the skate door', () => {
    const view: NotificationView = {
      ...base,
      type: 'activity_detected',
      activityId: 'a/1',
      body: lake,
      startTime: Date.UTC(2026, 11, 17, 14, 30),
      endTime: Date.UTC(2026, 11, 17, 16, 30),
      credit: 'Garmin fēnix 8',
    };
    const detail: NotificationEmailDetail = {
      type: 'activity_detected',
      where: 'Lake Fairlee',
      source: 'Garmin',
      mapUrl: 'https://x.convex.cloud/api/storage/m1',
    };
    const c = must(notificationEmailContent(view, detail, opts));
    expect(c.subject).toBe('You skated on Lake Fairlee. Add a report?');
    // The maker's own case: no VIA stamp in capitals; the From row names the device.
    expect(c.meta).toEqual(['17 DEC 2026 · 15:22 EST']);
    const facts = c.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.value)).toContain(
      'Your Garmin fēnix 8 activity',
    );
    expect(c.blocks.map((b) => b.kind)).toEqual([
      'lede',
      'caution',
      'image',
      'legend',
      'facts',
      'button',
    ]);
    expect(c.blocks[2]).toEqual({
      kind: 'image',
      src: detail.mapUrl,
      alt: 'Map of your track on Lake Fairlee, recorded on your Garmin fēnix 8',
      width: 600,
      height: 320,
    });
    expect(c.blocks[3]).toEqual({ kind: 'legend', track: 'Your track' });
    expect(buttons(c)[0]?.href).toBe(`${WEB}/latest?postSkate=a%2F1`);
    expect(webPathForTarget({ kind: 'unreported_skates', activityId: 'a/1' }, view)).toBe(
      '/latest?postSkate=a%2F1',
    );
    expectNoVerdict(c);

    // No map kept: no image, no key.
    const noMap = must(
      notificationEmailContent(view, { type: 'activity_detected', where: 'Lake Fairlee' }, opts),
    );
    expect(noMap.blocks.map((b) => b.kind)).not.toContain('image');

    // Kept near only: out at the lake, on its day, and never a map even with a file.
    const near = must(notificationEmailContent({ ...view, nearOnly: true }, detail, opts));
    expect(near.subject).toBe('You were out at Lake Fairlee today. Add a report?');
    expect(near.blocks.map((b) => b.kind)).not.toContain('image');
    const nearNoLake = must(
      notificationEmailContent({ ...view, nearOnly: true, body: null }, detail, opts),
    );
    expect(nearNoLake.subject).toBe('You were out near a lake today. Add a report?');

    // The evening's reminder says it is a second ask.
    const reminder = must(notificationEmailContent({ ...view, reminder: true }, detail, opts));
    expect(reminder.subject).toBe('Still want to add a report on Lake Fairlee?');
    expect(reminder.preview).toMatch(/^There's still time/);
    const reminderNoLake = must(
      notificationEmailContent({ ...view, reminder: true, body: null }, detail, opts),
    );
    expect(reminderNoLake.subject).toBe('Still want to add a report on your skate?');
    expect(reminderNoLake.blocks[2]).toMatchObject({
      alt: 'Map of your track, recorded on your Garmin fēnix 8',
    });
  });

  test('a new bounty says when it was posted and the reader’s own last look', () => {
    const view: NotificationView = {
      ...base,
      type: 'bounty_request',
      target: { id: 'b1', available: true },
      body: lake,
    };
    const c = must(
      notificationEmailContent(
        view,
        {
          type: 'bounty_request',
          postedAt: Date.UTC(2026, 11, 17, 12, 15),
          lastLook: { at: Date.UTC(2026, 11, 13, 17, 0), where: 'Treasure Island' },
        },
        opts,
      ),
    );
    expect(c.subject).toBe('Someone’s looking for a report on Lake Fairlee');
    expectFooter(c, 'bounty_request');
    const facts = c.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows).toEqual([
      { label: 'Posted', value: 'Thu, Dec 17, 7:15 am' },
      { label: 'Your last look', value: 'Sun, Dec 13 · Treasure Island' },
    ]);
    expect(buttons(c)[0]?.href).toBe(`${WEB}/bounty/b1`);
    expect(cautions(c)[0]).toMatch(/Nobody should head out on the ice just to answer a bounty/);
    expectNoVerdict(c);
    // A last look with no bay is just its day; none at all leaves the row out.
    const day = must(
      notificationEmailContent(
        view,
        { type: 'bounty_request', postedAt: NOW, lastLook: { at: NOW } },
        opts,
      ),
    );
    const dayFacts = day.blocks.find((b) => b.kind === 'facts');
    expect(dayFacts?.kind === 'facts' && dayFacts.rows[1]?.value).toBe('Thu, Dec 17');
    const none = must(
      notificationEmailContent(
        { ...view, body: null },
        { type: 'bounty_request', postedAt: NOW },
        opts,
      ),
    );
    const noneFacts = none.blocks.find((b) => b.kind === 'facts');
    expect(noneFacts?.kind === 'facts' && noneFacts.rows.map((r) => r.label)).toEqual(['Posted']);
    expect(none.subject).toBe('Someone’s looking for a report on a lake you know');
    expect(notificationEmailContent(view, null, opts)).toBeNull();
  });

  test('a bounty nearby says so: from home or where they’re staying, their band, the lake’s last report (D445)', () => {
    const view: NotificationView = {
      ...base,
      type: 'bounty_request',
      target: { id: 'b1', available: true },
      body: lake,
      near: { band: 30, from: 'home' },
    };
    const detail = {
      type: 'bounty_request' as const,
      postedAt: Date.UTC(2026, 11, 17, 12, 15),
      lastReport: Date.UTC(2026, 11, 13, 17, 0),
    };
    const home = must(notificationEmailContent(view, detail, opts));
    expect(home.preview).toBe('You live nearby. Can you scout it out?');
    const facts = home.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows).toEqual([
      { label: 'Posted', value: 'Thu, Dec 17, 7:15 am' },
      { label: 'Drive', value: 'Within 30 minutes of home' },
      { label: 'Last report', value: 'Sun, Dec 13' },
    ]);
    expectFooter(home, 'bounty_request');
    expectNoVerdict(home);
    const away = must(
      notificationEmailContent(
        { ...view, near: { band: 90, from: 'travel' } },
        { type: 'bounty_request', postedAt: NOW },
        opts,
      ),
    );
    expect(away.preview).toBe('You’re staying nearby. Can you scout it out?');
    const awayFacts = away.blocks.find((b) => b.kind === 'facts');
    expect(awayFacts?.kind === 'facts' && awayFacts.rows.slice(1)).toEqual([
      { label: 'Drive', value: 'Within 90 minutes of where you’re staying' },
    ]);
  });

  test('an answered bounty previews the newest report, quoted as the card shows it', () => {
    const view: NotificationView = {
      ...base,
      type: 'bounty_answered',
      target: { id: 'b1', available: true },
      body: lake,
      count: 2,
    };
    const c = must(
      notificationEmailContent(
        view,
        {
          type: 'bounty_answered',
          report: {
            who: 'Joy Okafor',
            where: 'Treasure Island',
            at: Date.UTC(2026, 11, 17, 15, 5),
            quality: 'good',
            quote: 'Two inches of snow on top.',
          },
        },
        opts,
      ),
    );
    expect(c.subject).toBe('2 reports came in on Lake Fairlee');
    expectFooter(c, 'bounty_answered');
    expect(c.footer?.text).toContain('you posted a bounty on Lake Fairlee');
    expect(c.blocks.find((b) => b.kind === 'report')).toEqual({
      kind: 'report',
      who: 'Joy Okafor',
      where: 'Treasure Island',
      when: 'THU 17 DEC · 10:05 AM',
      rating: 'GOOD',
      quote: 'Two inches of snow on top.',
    });
    expect(buttons(c)[0]).toEqual({ label: 'Read the reports', href: `${WEB}/bounty/b1` });
    expect(cautions(c)[0]).toMatch(/check it yourself/);
    expectNoVerdict(c);
    // No report left to preview: the email still says one came in, with no preview.
    const bare = must(
      notificationEmailContent({ ...view, count: 1 }, { type: 'bounty_answered' }, opts),
    );
    expect(bare.blocks.some((b) => b.kind === 'report')).toBe(false);
    const minimal = must(
      notificationEmailContent(
        { ...view, body: null },
        {
          type: 'bounty_answered',
          report: {
            who: 'Pat',
            at: NOW,
            thinIce: { underTwo: true, throughout: true, found: '1.5″' },
          },
        },
        opts,
      ),
    );
    expect(minimal.blocks.find((b) => b.kind === 'report')).toEqual({
      kind: 'report',
      who: 'Pat',
      when: 'THU 17 DEC · 3:22 PM',
      mark: 'Thin ice: 1.5″',
    });
    expect(notificationEmailContent(view, null, opts)).toBeNull();
  });

  test('a flag’s verdict says only the verdict', () => {
    const c = must(
      notificationEmailContent(
        { ...base, type: 'content_flag_resolved', resolution: 'dismissed' },
        plain,
        opts,
      ),
    );
    expect(c.subject).toBe('A moderator reviewed something you flagged and left it up');
    expectFooter(c, 'content_flag_resolved');
    expect(buttons(c)).toEqual([]);
    expect(cautions(c)).toHaveLength(1);
    const off = must(
      notificationEmailContent(
        { ...base, type: 'content_flag_resolved', resolution: 'dismissed', stillOff: true },
        plain,
        opts,
      ),
    );
    expect(off.subject).toBe('We looked at the camera you said was back, and it’s still off');
    expectFooter(off, 'content_flag_resolved');
    // A row the re-read dropped (no detail) sends nothing, verdicts included.
    const flag = { ...base, type: 'content_flag_resolved', resolution: 'dismissed' } as const;
    expect(notificationEmailContent(flag, null, opts)).toBeNull();
  });

  test('a lake added: the inbox’s sentence as the subject, the mock’s words, the note, the lake', () => {
    const view: NotificationView = {
      ...base,
      type: 'moderator_decision',
      about: 'admit',
      outcome: 'approved',
      body: { id: 'w9', name: 'Shadow Lake' },
      note: '  People skate it every winter.  ',
    };
    const c = must(notificationEmailContent(view, plain, opts));
    expect(c.subject).toBe('Gli added Shadow Lake to the map');
    expect(c.title).toBe('Shadow Lake is on the map');
    expect(c.channel).toBe('MAP / LAKE ADDED');
    expect(c.meta).toEqual(['17 DEC 2026 · 15:22 EST', 'SHADOW LAKE']);
    expectFooter(c, 'moderator_decision');
    expect(c.footer?.text).toContain('you asked Gli to add a lake');
    expect(c.blocks.find((b) => b.kind === 'quote')).toMatchObject({
      text: 'People skate it every winter.',
    });
    expect(buttons(c)).toEqual([{ label: 'See Shadow Lake', href: `${WEB}/water/w9` }]);
    expect(cautions(c)).toEqual([ON_THE_MAP_CAUTION]);
    expectNoVerdict(c);
  });

  test('a decision that took the lake off the map has no button; one with no lake has no meta lake', () => {
    const view: NotificationView = {
      ...base,
      type: 'moderator_decision',
      about: 'takedown',
      outcome: 'approved',
      body: lake,
    };
    const c = must(notificationEmailContent(view, plain, opts));
    expect(c.subject).toBe('Gli took Lake Fairlee off the map, as you asked');
    expect(buttons(c)).toEqual([]);
    const noLake = must(
      notificationEmailContent({ ...view, about: 'name_bay', body: null }, plain, opts),
    );
    expect(noLake.meta).toEqual(['17 DEC 2026 · 15:22 EST']);
    expect(buttons(noLake)).toEqual([]);
    expect(noLake.title).toBe(noLake.subject);
  });

  test('a type no email is written for, or a row the resolver could not read, sends nothing', () => {
    expect(notificationEmailContent(unknown, null, opts)).toBeNull();
    expect(
      notificationEmailContent(
        {
          ...base,
          type: 'favorite_report',
          target: { id: 'r', available: true },
          body: lake,
          count: 1,
        },
        plain,
        opts,
      ),
    ).toBeNull();
  });
});

describe('decisionCopy', () => {
  type Decision = Extract<NotificationView, { type: 'moderator_decision' }>;
  const decision = (about: Decision['about'], outcome: Decision['outcome']): Decision => ({
    ...base,
    type: 'moderator_decision',
    about,
    outcome,
    body: lake,
  });

  test('every decision a writer gives has its own words, and none is a verdict on the ice', () => {
    const pairs: Array<[Decision['about'], Decision['outcome']]> = [
      ...REQUEST_KINDS.flatMap(
        (k): Array<[Decision['about'], Decision['outcome']]> => [
          [k, 'approved'],
          [k, 'declined'],
        ],
      ),
      ['drawn', 'approved'],
      ['drawn', 'rejected'],
      ['drawn', 'merged'],
      ['accessAlert', 'retracted'],
      ...(['report', 'comment'] as const).flatMap(
        (about): Array<[Decision['about'], Decision['outcome']]> => [
          [about, 'hidden'],
          [about, 'removed'],
          [about, 'restored'],
        ],
      ),
    ];
    for (const [about, outcome] of pairs) {
      const copy = decisionCopy(decision(about, outcome));
      expect(copy.channel, `${about}/${outcome}`).not.toBe('MAP / DECISION');
      expect(copy.because, `${about}/${outcome}`).toEqual(expect.any(String));
      expect(JSON.stringify(copy)).not.toMatch(/\bsafe\b|skateable|good to go/i);
      const c = must(notificationEmailContent(decision(about, outcome), plain, opts));
      expectFooter(c, 'moderator_decision');
    }
    // Putting a lake on the map always says the map says nothing about the ice.
    for (const about of ['admit', 'activate', 'restore', 'drawn'] as const) {
      expect(decisionCopy(decision(about, 'approved')).caution).toBe(ON_THE_MAP_CAUTION);
    }
    expect(decisionCopy(decision('contest_access', 'approved')).caution).toMatch(
      /says nothing about the ice/,
    );
    expect(decisionCopy(decision('drawn', 'approved')).title).toBe('Lake Fairlee is on the map');
    expect(decisionCopy(decision('restore', 'approved')).title).toBe(
      'Lake Fairlee is back on the map',
    );
    // A drawing turned down goes nowhere; a merge goes to the lake it joined.
    expect(decisionCopy(decision('drawn', 'rejected')).lakeButton).toBeUndefined();
    expect(decisionCopy(decision('drawn', 'merged')).lakeButton).toBe(true);
  });

  test('a report or comment taken down says who can see it, and links to it unless it was removed', () => {
    const mail = (about: 'report' | 'comment', outcome: Decision['outcome']) =>
      JSON.stringify(
        must(
          notificationEmailContent({ ...decision(about, outcome), reportId: 'r1' }, plain, opts),
        ),
      );
    expect(mail('report', 'hidden')).toContain('Only you and the moderators can see it.');
    expect(mail('report', 'hidden')).toContain('/report/r1');
    expect(mail('report', 'removed')).not.toContain('/report/r1');
    expect(mail('comment', 'restored')).toContain('Other skaters can see it again.');
  });

  test('a pairing no writer gives reads as a plain decision, never a throw', () => {
    expect(decisionCopy(decision('accessAlert', 'approved')).channel).toBe('MAP / DECISION');
    const odd = must(notificationEmailContent(decision('accessAlert', 'approved'), plain, opts));
    expect(odd.footer?.text).toBe(
      'You get this because “A moderator decides something I asked for or posted” is on in your settings.',
    );
    expect(decisionCopy(decision('drawn', 'declined')).channel).toBe('MAP / DECISION');
    expect(decisionCopy(decision('report', 'approved')).channel).toBe('MAP / DECISION');
    expect(decisionCopy(decision('admit', 'merged')).channel).toBe('MAP / DECISION');
    expect(decisionCopy(decision('someday_kind' as Decision['about'], 'approved')).channel).toBe(
      'MAP / DECISION',
    );
    const nameless = decisionCopy({ ...decision('drawn', 'approved'), body: null });
    expect(nameless.title).toBeUndefined();
    expect(decisionCopy({ ...decision('admit', 'approved'), body: null }).title).toBeUndefined();
    expect(decisionCopy({ ...decision('restore', 'approved'), body: null }).title).toBeUndefined();
  });
});
