/**
 * **Staff mail, recorded** (B01-8g-2, N6 (b), D390): `operatorAlerts.send` and
 * `broadcastToStaff` each write one `staffEmails` row once Resend has answered — the right counts,
 * the kind and the reference, never a body, an address or a Clerk subject — and a record that fails
 * leaves the email sent. The call sites pass their kind and a reference that names no person.
 *
 * No test reaches a provider: `fetch` is stubbed (Resend and Clerk fakes; anything else throws).
 */

import { EMAIL_REF_PATTERN, type StaffEmailKind } from '@skating/core';
import { STAFF_FOOTER, type StaffContent } from '@skating/email';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import { retryOrPage } from './clerkAdmin';
import { DEV_HOST } from './lib/deployment';
import { reclaimExportBlob } from './lib/exportBundles';
import {
  BROADCAST_TO_OPERATOR_LOG,
  STAFF_MAIL_UNRECORDED_LOG,
  staffContentOf,
  unaddressedLog,
} from './operatorAlerts';
import schema from './schema';

/** Flipped by a test to make the one writer throw, as a failed record would. */
const recordFails = vi.hoisted(() => ({ on: false }));
vi.mock('./lib/staffEmails', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/staffEmails')>();
  return {
    ...real,
    recordStaffEmail: (...args: Parameters<typeof real.recordStaffEmail>) => {
      if (recordFails.on) throw new Error('the record failed');
      return real.recordStaffEmail(...args);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-10T15:00:00Z');
const DAY = 86_400_000;

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

async function seedPerson(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  status: 'active' | 'suspended' = 'active',
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status,
      createdAt: NOW - 100 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

// ── The fake providers ──────────────────────────────────────────────────────────────────────────

type Mailed = {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  tags?: Array<{ name: string; value: string }>;
};
const mailed: Mailed[] = [];
/** Resend's answer to every send. */
let resendStatus = 200;
/** Clerk's address per subject; absent ⇒ 404. */
let clerkAddresses: Record<string, string> = {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mailed.length = 0;
  resendStatus = 200;
  clerkAddresses = {};
  recordFails.on = false;
  vi.stubEnv('RESEND_API_KEY', 're_test_fake');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubEnv('OPERATOR_ALERT_EMAIL', 'founder@example.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.resend.com/')) {
        mailed.push(JSON.parse(String(init?.body)) as Mailed);
        return new Response('{}', { status: resendStatus });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        const address = clerkAddresses[url.slice('https://api.clerk.com/v1/users/'.length)];
        if (address === undefined) return new Response('{}', { status: 404 });
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: address }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const records = (t: T) => t.run((ctx) => ctx.db.query('staffEmails').collect());

/** A record holds counts, a kind, a time and a reference: no address and no subject, anywhere. */
function expectNoPerson(row: Doc<'staffEmails'> | undefined, ...people: string[]) {
  const text = JSON.stringify(row);
  expect(text).not.toContain('@');
  for (const p of people) expect(text).not.toContain(p);
}

const alert = {
  subject: 'Something to look at',
  heading: 'Something to look at',
  lines: ['A line.'],
  deepLinkPath: '/admin/inbox',
};

describe('operatorAlerts.send', () => {
  test('records once: one recipient, accepted, its kind and reference', async () => {
    const t = harness();
    await t.action(internal.operatorAlerts.send, {
      ...alert,
      kind: 'supportTicket',
      ref: 'ticket:abc',
    });
    expect(mailed.map((m) => m.to)).toEqual(['founder@example.test']);
    const rows = await records(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'supportTicket',
      sentAt: NOW,
      recipients: 1,
      accepted: 1,
      ref: 'ticket:abc',
      sentTo: 'operator',
      keepUntil: NOW + 35 * DAY,
    });
    expectNoPerson(rows[0], 'founder');
  });

  test('Resend refusing: one recipient, none accepted', async () => {
    const t = harness();
    resendStatus = 422;
    await t.action(internal.operatorAlerts.send, { ...alert, kind: 'safetyFlag' });
    expect(await records(t)).toMatchObject([{ kind: 'safetyFlag', recipients: 1, accepted: 0 }]);
  });

  test('no OPERATOR_ALERT_EMAIL: nothing sent, and recorded as such (0 and 0)', async () => {
    const t = harness();
    vi.stubEnv('OPERATOR_ALERT_EMAIL', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.operatorAlerts.send, { ...alert, kind: 'clerkLocks' });
    expect(mailed).toEqual([]);
    // The skip names its tag, never the alert's subject.
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.startsWith('Operator alert skipped (operator alert)'))).toBe(true);
    for (const l of logged) expect(l).not.toContain('Something to look at');
    const rows = await records(t);
    expect(rows).toMatchObject([
      { kind: 'clerkLocks', recipients: 0, accepted: 0, sentTo: 'operator' },
    ]);
    expect(rows[0]?.ref).toBeUndefined();
  });

  test('a send with no kind (scheduled before the deploy) is sent, not recorded, and says so', async () => {
    const t = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.operatorAlerts.send, alert);
    expect(mailed).toHaveLength(1);
    expect(await records(t)).toEqual([]);
    expect(warn.mock.calls.filter((c) => c[0] === STAFF_MAIL_UNRECORDED_LOG)).toHaveLength(1);
  });

  test('a record that fails leaves the alert sent, once, and the action whole', async () => {
    const t = harness();
    recordFails.on = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.operatorAlerts.send, { ...alert, kind: 'supportTicket' });
    expect(mailed).toHaveLength(1);
    expect(await records(t)).toEqual([]);
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.startsWith('Staff mail record failed (supportTicket)'))).toBe(true);
    for (const l of logged) expect(l).not.toContain('founder@');
  });
});

describe('operatorAlerts.broadcastToStaff', () => {
  test('records once: the active staff targeted, the emails accepted', async () => {
    const t = harness();
    await seedPerson(t, 'user_admin1', 'admin');
    await seedPerson(t, 'user_admin2', 'admin');
    await seedPerson(t, 'user_nomail', 'admin');
    await seedPerson(t, 'user_mod', 'moderator');
    await seedPerson(t, 'user_away', 'admin', 'suspended');
    clerkAddresses = {
      user_admin1: 'a1@example.test',
      user_admin2: 'a2@example.test',
      user_mod: 'mod@example.test',
      user_away: 'away@example.test',
    };
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      roles: ['admin'],
      kind: 'imagery',
      ref: 'imagery-cap',
    });
    expect(res).toEqual({ recipients: 3, sent: 2 });
    const rows = await records(t);
    expect(rows).toMatchObject([
      { kind: 'imagery', recipients: 3, accepted: 2, ref: 'imagery-cap', sentTo: 'admins' },
    ]);
    expectNoPerson(rows[0], 'user_', 'a1', 'a2');
  });

  test('every staff role by default; a refused send is not accepted', async () => {
    const t = harness();
    await seedPerson(t, 'user_admin1', 'admin');
    await seedPerson(t, 'user_mod', 'moderator');
    clerkAddresses = { user_admin1: 'a1@example.test', user_mod: 'mod@example.test' };
    resendStatus = 500;
    await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'seasonWatch',
      ref: 'winter',
    });
    expect(mailed).toHaveLength(2);
    expect(await records(t)).toMatchObject([
      { kind: 'seasonWatch', recipients: 2, accepted: 0, ref: 'winter', sentTo: 'staff' },
    ]);
  });

  test('nobody on staff: one email to the operator address instead, recorded as one', async () => {
    const t = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'supportTicket',
      ref: 'ticket:abc',
    });
    expect(res).toEqual({ recipients: 1, sent: 1, operator: true });
    expect(mailed.map((m) => [m.to, m.subject])).toEqual([
      ['founder@example.test', 'Something to look at'],
    ]);
    expect(await records(t)).toMatchObject([
      { kind: 'supportTicket', recipients: 1, accepted: 1, ref: 'ticket:abc', sentTo: 'operator' },
    ]);
    const logged = warn.mock.calls.map((c) => String(c[0]));
    // The mail's kind, never its subject: a log line carries classes, not words.
    expect(logged).toContain(`${BROADCAST_TO_OPERATOR_LOG} (supportTicket)`);
    for (const l of logged) expect(l).not.toContain('Something to look at');
  });

  test('staff, but nobody with an address: the operator address; the log counts them by role, no name', async () => {
    const t = harness();
    await seedPerson(t, 'user_admin1', 'admin');
    await seedPerson(t, 'user_mod', 'moderator');
    await seedPerson(t, 'user_mod2', 'moderator');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'supportDigest',
    });
    expect(res).toEqual({ recipients: 1, sent: 1, operator: true });
    expect(mailed.map((m) => m.to)).toEqual(['founder@example.test']);
    // One address, as a fan-out to a single staff member would count it: the row says which.
    expect(await records(t)).toMatchObject([
      { kind: 'supportDigest', recipients: 1, accepted: 1, sentTo: 'operator' },
    ]);
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged).toContain('Operator broadcast: no address for 3 staff (1 admin, 2 moderator)');
    for (const l of logged) expect(l).not.toContain('user_');
  });

  test('nobody on staff and no operator address: nothing sent, recorded as 0 and 0', async () => {
    const t = harness();
    vi.stubEnv('OPERATOR_ALERT_EMAIL', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'seasonWatch',
    });
    expect(res).toEqual({ recipients: 0, sent: 0, operator: true });
    expect(mailed).toEqual([]);
    expect(await records(t)).toMatchObject([
      { kind: 'seasonWatch', recipients: 0, accepted: 0, sentTo: 'operator' },
    ]);
  });

  test('one staff member reachable: no operator copy', async () => {
    const t = harness();
    await seedPerson(t, 'user_mod', 'moderator');
    await seedPerson(t, 'user_nomail', 'admin');
    clerkAddresses = { user_mod: 'mod@example.test' };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'supportTicket',
    });
    expect(res).toEqual({ recipients: 2, sent: 1 });
    expect(mailed.map((m) => m.to)).toEqual(['mod@example.test']);
    expect(await records(t)).toMatchObject([{ kind: 'supportTicket', sentTo: 'staff' }]);
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged).toContain('Operator broadcast: no address for 1 staff (1 admin)');
    expect(logged.some((l) => l.startsWith(BROADCAST_TO_OPERATOR_LOG))).toBe(false);
  });

  test('the unaddressed log: roles by name order, a count each, a total', () => {
    expect(
      unaddressedLog(
        new Map([
          ['moderator', 2],
          ['admin', 1],
        ]),
      ),
    ).toBe('Operator broadcast: no address for 3 staff (1 admin, 2 moderator)');
  });

  test('a record that fails leaves every email sent', async () => {
    const t = harness();
    await seedPerson(t, 'user_admin1', 'admin');
    clerkAddresses = { user_admin1: 'a1@example.test' };
    recordFails.on = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await t.action(internal.operatorAlerts.broadcastToStaff, {
      ...alert,
      kind: 'imagery',
    });
    expect(res).toEqual({ recipients: 1, sent: 1 });
    expect(mailed).toHaveLength(1);
    expect(await records(t)).toEqual([]);
  });
});

// ── The HUD frame and its REF (B08) ─────────────────────────────────────────────────────────────

const hud: StaffContent = {
  subject: 'A thing to look at',
  channel: 'TEST CHANNEL',
  meta: ['LANE: PRIORITY'],
  title: 'A thing to look at',
  blocks: [{ kind: 'lede', text: 'Its first words.' }],
  button: { label: 'Open the inbox', path: '/admin/inbox' },
};

/** The `ref` tag Resend was sent with this email. */
const refTag = (m: Mailed | undefined) => m?.tags?.find((tag) => tag.name === 'ref')?.value;

describe('the HUD frame and its REF (B08)', () => {
  test('send: the staff frame, one REF on the email, its Resend tags and the record', async () => {
    vi.stubEnv('WEB_APP_URL', 'https://app.example.test/');
    const t = harness();
    await t.action(internal.operatorAlerts.send, { hud, kind: 'safetyFlag', ref: 'flag:abc' });
    expect(mailed).toHaveLength(1);
    const [m] = mailed;
    expect(m?.subject).toBe('A thing to look at');
    const ref = refTag(m);
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(m?.tags).toEqual([
      { name: 'ref', value: ref },
      { name: 'kind', value: 'safetyFlag' },
    ]);
    // The channel under STAFF, the REF then the New York time then the content's meta, its words,
    // its button under the web app, and the staff footer.
    expect(m?.text).toContain('GLI · STAFF / TEST CHANNEL');
    expect(m?.text).toMatch(new RegExp(`REF ${ref} · 10 DEC 2026 · 10:00 EST · LANE: PRIORITY`));
    expect(m?.text).toContain('Its first words.');
    expect(m?.text).toContain('Open the inbox: https://app.example.test/admin/inbox');
    expect(m?.text).toContain(STAFF_FOOTER);
    expect(m?.html).toContain('href="https://app.example.test/admin/inbox"');
    expect(m?.subject).not.toContain('[DEV]');
    expect(await records(t)).toMatchObject([{ kind: 'safetyFlag', ref: 'flag:abc', refCode: ref }]);
  });

  test('broadcastToStaff: one email for the whole fan-out, so one REF on every copy and the record', async () => {
    const t = harness();
    await seedPerson(t, 'user_admin1', 'admin');
    await seedPerson(t, 'user_mod', 'moderator');
    clerkAddresses = { user_admin1: 'a1@example.test', user_mod: 'mod@example.test' };
    await t.action(internal.operatorAlerts.broadcastToStaff, { hud, kind: 'supportDigest' });
    expect(mailed).toHaveLength(2);
    const refs = new Set(mailed.map(refTag));
    expect(refs.size).toBe(1);
    const [ref] = [...refs];
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(mailed[0]?.html).toBe(mailed[1]?.html);
    expect(await records(t)).toMatchObject([
      { kind: 'supportDigest', recipients: 2, accepted: 2, refCode: ref },
    ]);
  });

  test('the operator fallback of a broadcast carries the same frame and its REF', async () => {
    const t = harness();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.operatorAlerts.broadcastToStaff, { hud, kind: 'inboundCapped' });
    expect(mailed.map((m) => m.to)).toEqual(['founder@example.test']);
    const ref = refTag(mailed[0]);
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(await records(t)).toMatchObject([{ sentTo: 'operator', refCode: ref }]);
  });

  test('on dev: [DEV] on the subject and the dev banner; off dev neither', async () => {
    vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_HOST}`);
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    vi.stubEnv('WEB_APP_URL', 'https://dev-app.example.test');
    const t = harness();
    await t.action(internal.operatorAlerts.send, { hud, kind: 'safetyFlag' });
    expect(mailed[0]?.subject).toBe('[DEV] A thing to look at');
    expect(mailed[0]?.text).toContain('▲ DEV ENVIRONMENT · dev-app.example.test');
    expect(mailed[0]?.text).toContain('GLI · DEV · DEV-APP.EXAMPLE.TEST · END OF MESSAGE');
    // An explicit production (here on a look-alike of dev's host) is not dev.
    mailed.length = 0;
    vi.stubEnv('CONVEX_CLOUD_URL', 'https://agile-bee-3970.convex.cloud');
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    await t.action(internal.operatorAlerts.send, { hud, kind: 'safetyFlag' });
    expect(mailed[0]?.subject).toBe('A thing to look at');
    expect(mailed[0]?.text).not.toContain('DEV ENVIRONMENT');
    // No tier, or one the host contradicts, is marked dev's (B07 §2.3): never unmarked.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [tier, url] of [
      ['', 'https://agile-bee-3970.convex.cloud'],
      ['prod', 'https://agile-bee-3970.convex.cloud'],
      ['production', `https://${DEV_HOST}`],
    ] as const) {
      mailed.length = 0;
      vi.stubEnv('DEPLOYMENT_TIER', tier);
      vi.stubEnv('CONVEX_CLOUD_URL', url);
      await t.action(internal.operatorAlerts.send, { hud, kind: 'safetyFlag' });
      expect(mailed[0]?.subject).toBe('[DEV] A thing to look at');
    }
  });

  test('a send with no kind is tagged unrecorded, and still goes', async () => {
    const t = harness();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.operatorAlerts.send, { hud });
    expect(mailed[0]?.tags?.find((tag) => tag.name === 'kind')?.value).toBe('unrecorded');
  });

  test('the legacy arguments still send, in the new frame: lines verbatim, blocks unmarked, the old link', async () => {
    const t = harness();
    vi.stubEnv('WEB_APP_URL', 'https://app.example.test');
    await t.action(internal.operatorAlerts.broadcastToStaff, {
      subject: 'Old subject',
      heading: 'Old heading',
      lines: ['A **stranger’s** words, as typed.'],
      blocks: [{ kind: 'paragraph', text: 'Press **Start**' }],
      deepLinkPath: '/admin/seasons',
      kind: 'seasonWatch',
    });
    const [m] = mailed;
    expect(m?.subject).toBe('Old subject');
    expect(m?.text).toContain('OLD HEADING');
    expect(m?.text).toContain('A **stranger’s** words, as typed.');
    expect(m?.text).toContain('Press Start');
    expect(m?.text).toContain('Open in the console: https://app.example.test/admin/seasons');
    expect(refTag(m)).toMatch(EMAIL_REF_PATTERN);
  });

  test('staffContentOf: the hud when there is one, else the old arguments read into the frame', () => {
    expect(staffContentOf({ hud, subject: 'ignored' })).toBe(hud);
    expect(
      staffContentOf({
        subject: 'S',
        heading: 'H',
        lines: ['l1'],
        blocks: [{ kind: 'list', items: ['`a`'] }],
        deepLinkPath: '/admin/people',
      }),
    ).toEqual({
      subject: 'S',
      channel: 'ALERT',
      title: 'H',
      blocks: [
        { kind: 'paragraph', text: 'l1' },
        { kind: 'list', items: ['a'] },
      ],
      button: { label: 'Open in the console', path: '/admin/people' },
    });
    // Nothing but a subject: it titles the email; nothing at all still makes one.
    expect(staffContentOf({ subject: 'Only' })).toMatchObject({ title: 'Only', subject: 'Only' });
    expect(staffContentOf({})).toEqual({
      subject: 'An alert from the console',
      channel: 'ALERT',
      title: 'An alert from the console',
      blocks: [],
      button: { label: 'Open in the console', path: '/admin' },
    });
  });

  test('the record keeps a REF only when it is one', async () => {
    const t = harness();
    const base = { kind: 'safetyFlag' as const, sentAt: NOW, recipients: 1, accepted: 1 };
    const good = await t.mutation(internal.staffEmails.record, { ...base, refCode: 'ABCD-0123' });
    const lower = await t.mutation(internal.staffEmails.record, { ...base, refCode: 'abcd-0123' });
    const none = await t.mutation(internal.staffEmails.record, base);
    const row = (id: Id<'staffEmails'>) => t.run((ctx) => ctx.db.get(id));
    expect((await row(good))?.refCode).toBe('ABCD-0123');
    expect((await row(lower))?.refCode).toBeUndefined();
    expect((await row(none))?.refCode).toBeUndefined();
  });
});

// ── The call sites ──────────────────────────────────────────────────────────────────────────────

type ScheduledSend = {
  kind?: StaffEmailKind;
  ref?: string;
  hud?: StaffContent;
};
const scheduledSends = async (t: T): Promise<ScheduledSend[]> =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
    .filter((j) => /^operatorAlerts:(send|broadcastToStaff)$/.test(j.name))
    .map((j) => j.args[0] as ScheduledSend);

describe('the call sites', () => {
  test('a safety ticket: supportTicket, its Inbox item key', async () => {
    const t = harness();
    const skater = await seedPerson(t, 'user_skater', 'member');
    const ticketId = await skater.as.mutation(api.support.create, {
      category: 'safety',
      body: 'The warning sign at the launch is down.',
    });
    expect(await scheduledSends(t)).toMatchObject([
      { kind: 'supportTicket', ref: `ticket:${ticketId}` },
    ]);
  });

  test('any other ticket: supportDigest, and no reference to a ticket', async () => {
    const t = harness();
    const skater = await seedPerson(t, 'user_skater', 'member');
    await skater.as.mutation(api.support.create, { category: 'bug', body: 'The map is blank.' });
    const sends = await scheduledSends(t);
    expect(sends).toMatchObject([{ kind: 'supportDigest' }]);
    expect(sends[0]?.ref).toBeUndefined();
  });

  test('a safety flag: safetyFlag, the flag’s Inbox item key', async () => {
    const t = harness();
    const flagger = await seedPerson(t, 'user_flagger', 'member');
    const flagged = await seedPerson(t, 'user_flagged', 'member');
    const flagId = await flagger.as.mutation(api.contentFlags.flag, {
      targetType: 'user',
      targetId: flagged.id,
      reason: 'unsafe_false_report',
    });
    const sends = await scheduledSends(t);
    expect(sends).toMatchObject([{ kind: 'safetyFlag', ref: `flag:${flagId}` }]);
    // Anything but a report is named by its kind, and a person by their name too.
    const facts = sends[0]?.hud?.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => [r.label, r.value])).toEqual([
      ['Flagged', 'A user · user_flagged'],
      ['Flagged as', 'Dangerously false'],
      ['Flagged by', expect.stringMatching(/^user_flagger · \d{1,2}:\d{2} [ap]m$/)],
    ]);
  });

  test('the live imagery alert: imagery, its throttle key', async () => {
    const t = harness();
    await t.mutation(internal.imageryLive.alertAdmins, {
      key: 'imagery-poll-failed',
      season: '2026-27',
      problem: 'A check failed',
      detail: 'It failed.',
    });
    expect(await scheduledSends(t)).toMatchObject([
      { kind: 'imagery', ref: 'imagery-poll-failed' },
    ]);
  });

  test('a stuck export: exportStuck, the row — never the storage id', async () => {
    const t = harness();
    const owner = await seedPerson(t, 'user_owner', 'member');
    const storageId = 'kg2bogusstorageid' as Id<'_storage'>;
    const rowId = await t.run((ctx) =>
      ctx.db.insert('dataExports', {
        userId: owner.id,
        status: 'ready' as const,
        requestedAt: NOW - DAY,
        expiresAt: NOW,
        storageId,
        cleanupAttempts: 4,
      }),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kept = await t.run(async (ctx) => {
      const row = (await ctx.db.get(rowId)) as Doc<'dataExports'>;
      return await reclaimExportBlob(ctx, row);
    });
    expect(kept).toBe(false);
    const [send] = await scheduledSends(t);
    expect(send).toMatchObject({ kind: 'exportStuck', ref: `dataExports:${rowId}` });
    expect(send?.ref).not.toContain(storageId);
  });

  test('a Clerk sync that gave up: clerkFailed, and no reference — its subject is a person', async () => {
    const t = harness();
    const subject = 'user_2abcClerkSubject';
    const runAfter = vi.fn();
    // The alert names the person Gli has for the Clerk user (B08), read by its own query.
    const runQuery = vi.fn(async () => 'Sam Rivera');
    const ctx = { scheduler: { runAfter }, runQuery } as unknown as ActionCtx;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const did = await retryOrPage(ctx, {
      what: 'ban',
      subject,
      attempt: 3,
      failure: 'HTTP 500',
      retryable: false,
      retry: async () => null,
      fix: 'Ban them by hand in Clerk.',
    });
    expect(did).toBe('paged');
    const args = runAfter.mock.calls[0]?.[2] as ScheduledSend;
    expect(runQuery).toHaveBeenCalledWith(internal.clerkAdmin.nameForClerkUser, {
      clerkUserId: subject,
    });
    expect(args.kind).toBe('clerkFailed');
    expect(args.ref).toBeUndefined();
    expect(JSON.stringify(args.hud)).toContain('Sam Rivera');
    // The record the send writes holds nothing of the subject.
    await t.action(internal.operatorAlerts.send, args);
    const rows = await records(t);
    expect(rows).toMatchObject([{ kind: 'clerkFailed', recipients: 1, accepted: 1 }]);
    expectNoPerson(rows[0], subject);
  });
});
