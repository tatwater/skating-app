/**
 * **Emailed images** (`emailImages`, `lib/emailImages`, `GET /email-image`): an email's image
 * candidates filed with it, kept one at a time under the type their bytes are, every refusal listed
 * with its reason, the day caps and their one staff email, a run that dies (its file found by its tag
 * and nothing else), a stale or erased run's file let go, the sweep, the erase with a message and with
 * a departing person, and the staff route's checks and headers.
 *
 * No test reaches a provider: the receiving API is `fetch`, stubbed; an attachment's bytes come from
 * a stubbed `fetchImageAttachment` (its own fence is `lib/resendInbound.test.ts`). The cleaning is
 * core's, for real, on small PNGs built here. The scheduler is driven by hand ({@link runDue}).
 */

import { crc32, deflateSync } from 'node:zlib';
import {
  cleanImage,
  IMAGE_BYTES_PER_DAY,
  IMAGE_CLEAN_DETAILS,
  IMAGE_CLEAN_REFUSALS,
  IMAGE_DAY_MS,
  IMAGE_NOT_KEPT_REASONS,
  IMAGES_PER_DAY,
  IMAGES_PER_SENDER_DAY,
  type ImageCleanRefusal,
  type ImageNotKeptReason,
  INBOUND_ATTACHMENTS_ONLY_BODY,
  INBOUND_LEDGER_KEEP_DAYS,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_INBOUND_BODY_LENGTH,
  MAX_KEPT_IMAGES,
  orientationTiff,
  replyAddressFor,
  SUPPORT_DAY_CAP_PROMPT,
  SUPPORT_IMAGE_BYTES_MAX,
  SUPPORT_NOT_KEPT_WORDS,
  SUPPORT_ROOM_PROMPT,
} from '@skating/core';
import { ConvexError, getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { emailImageLanes } from './lib/emailImageLanes';
import {
  ACTION_LIFETIME_MS,
  attachImage,
  attachReadMaxOf,
  claimImage,
  claimReadMaxOf,
  cleanDetailOf,
  DRIFT_PAGE,
  dayCapReached,
  doomedRetryAt,
  FETCH_RETRY_WAIT_MS,
  factsOfCleaned,
  factsToStore,
  IMAGE_FETCH_WORST_MS,
  IMAGE_RUNS,
  IMAGE_START_GRACE_MS,
  IMAGE_WATCH_MS,
  imageContentType,
  imageDeleteCostOf,
  imageEraseCostOf,
  imageFactsOf,
  imageListsOf,
  imageToServe,
  inEmailOrder,
  isImageFileOf,
  KEEP_IMAGE_WORST_BYTES,
  KEEP_RUN_MEMORY,
  KEEP_RUN_MS,
  notKeptOfRefusal,
  orientationOf,
  reconcileDead,
  refusalLogOf,
  SCAN_PAGE,
  SWEEP_DEAD_AFTER_MS,
  SWEEP_PAGE,
  settleNotKept,
  shownSize,
  sweepCostsOf,
  watchImages,
  whyOfClean,
  whyOfFetch,
} from './lib/emailImages';
import { countKept, imageTotals, uncountDeleted } from './lib/emailImageTotals';
import { BLOB_TAKEN } from './lib/photoAccess';
import { ReadBudget, ROW_MAX, TX_BUDGET, TX_CALLS, TX_DOCS } from './lib/readBudget';
import type { AttachmentFetch, AttachmentFetchError } from './lib/resendInbound';
import { newYorkDate } from './lib/seasonWatchEmails';
import {
  ATTACH_READ_MAX,
  CLAIM_READ_MAX,
  DAY_CAP_READ,
  DAY_FULL_ALERT,
  DAY_FULL_ALERT_KEY,
  DAY_NEAR_ALERT_KEY,
  dayNearAlertOf,
  eraseImagesOf,
  IMAGE_DELETE_COST,
  IMAGE_ERASE_CALLS,
  IMAGE_ERASE_COST,
  IMAGE_ERASE_DOCS,
  IMAGE_WATCH_ROUNDS,
  KEEP_HOPS,
  keptImageOf,
  STORAGE_FULL_ALERT,
  STORAGE_FULL_ALERT_KEY,
  STORAGE_NEAR_ALERT_KEY,
  SUPPORT_IMAGE_LANE,
  storageNearAlertOf,
} from './lib/supportEmailImages';
import { eraseTicketsOf, SUPPORT_ERASE_BUDGET, SUPPORT_REASONS } from './lib/supportThread';
import { createPhotoAs } from './limits.testing';
import { BLOB_ATTACHED } from './photos';
import schema from './schema';

/** The stubbed attachment fetch: each attachment id's answers, in turn (the last one repeats). */
const imageState = vi.hoisted(() => ({
  answers: new Map<string, (() => AttachmentFetch | Promise<AttachmentFetch>)[]>(),
  calls: [] as string[],
}));
const blobState = vi.hoisted(() => ({ failDeletes: false, failFor: new Set<string>() }));
vi.mock('./lib/resendInbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/resendInbound')>();
  return {
    ...real,
    fetchReceivedEmail: (emailId: string) =>
      real.fetchReceivedEmail(emailId, 're_test_inbound_placeholder', { sleep: async () => {} }),
    fetchImageAttachment: async (_emailId: string, attachmentId: string) => {
      imageState.calls.push(attachmentId);
      const queue = imageState.answers.get(attachmentId);
      const next = queue && queue.length > 1 ? queue.shift() : queue?.[0];
      return next ? next() : { ok: false, error: 'notFound' };
    },
  };
});
/** A run's wait between two tries of a fetch: recorded, not slept (the clock here is faked). */
const waits = vi.hoisted(() => [] as number[]);
/** How many times the route's query read an image (`imageToServe`, its one read of the row). */
const served = vi.hoisted(() => ({ reads: 0 }));
vi.mock('./lib/emailImages', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/emailImages')>();
  return {
    ...real,
    waitBetweenTries: async (ms: number) => {
      waits.push(ms);
    },
    imageToServe: (...args: Parameters<typeof real.imageToServe>) => {
      served.reads++;
      return real.imageToServe(...args);
    },
  };
});
/** The cleaner as the run calls it: core's own, unless a test hands it a refusal no cleaner makes. */
const cleanState = vi.hoisted(() => ({
  refuse: undefined as undefined | { why: string; detail?: string },
}));
vi.mock('@skating/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@skating/core')>();
  return {
    ...real,
    cleanImage: (...args: Parameters<typeof real.cleanImage>) =>
      cleanState.refuse === undefined
        ? real.cleanImage(...args)
        : ({ ok: false, ...cleanState.refuse } as unknown as ReturnType<typeof real.cleanImage>),
  };
});
vi.mock('./lib/storageBlobs', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/storageBlobs')>();
  return {
    ...real,
    deleteStoredBlob: (...args: Parameters<typeof real.deleteStoredBlob>) =>
      blobState.failDeletes || blobState.failFor.has(args[1])
        ? Promise.resolve('storage refused')
        : real.deleteStoredBlob(...args),
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
const EPS = 500;
const SUPPORT = 'support+dev@skate.report';
const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-mail!!')}`;
const RECEIVING = 'https://api.resend.com/emails/receiving/';
const WEB = 'https://gli.example.test';
const SAM = 'sam@example.test';
/** The label over the prompt that ends every cap email. */
const RAISE_LABEL = 'To raise the limit, paste this into a coding assistant';

// ── Images ───────────────────────────────────────────────────────────────────────────────────────

const ascii = (s: string) => new TextEncoder().encode(s);
function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array([...ascii(type), ...data]);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}
/**
 * A real `w`×`h` grayscale PNG, with a `tEXt` chunk carrying `planted` when given, and an `eXIf`
 * holding `orientation` when given (a phone's photo stored on its side is 6).
 */
function png(
  w: number,
  h: number,
  planted?: string,
  orientation?: number,
): Uint8Array<ArrayBuffer> {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const rows = new Uint8Array((w + 1) * h).map((_, i) => (i % (w + 1) === 0 ? 0 : i % 251));
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', ihdr),
    ...(orientation !== undefined ? [chunk('eXIf', orientationTiff(orientation))] : []),
    ...(planted ? [chunk('tEXt', ascii(`GPS\0${planted}`))] : []),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
/** One TIFF entry: its tag, type (2 ASCII, 4 LONG, 5 RATIONAL) and value bytes, little-endian. */
type TiffEntry = { tag: number; type: number; count: number; value: Uint8Array };
const tiffAscii = (tag: number, text: string): TiffEntry => ({
  tag,
  type: 2,
  count: text.length + 1,
  value: ascii(`${text}\0`),
});
function tiffRationals(tag: number, values: readonly [number, number][]): TiffEntry {
  const value = new Uint8Array(8 * values.length);
  const v = new DataView(value.buffer);
  values.forEach(([n, d], i) => {
    v.setUint32(8 * i, n, true);
    v.setUint32(8 * i + 4, d, true);
  });
  return { tag, type: 5, count: values.length, value };
}
/**
 * A little-endian TIFF whose IFD0 points at an Exif IFD (`exif`) and, when given, a GPS IFD (`gps`):
 * what a camera writes for when and where a photo was taken.
 */
function tiffWithFacts(exif: TiffEntry[], gps?: TiffEntry[]): Uint8Array<ArrayBuffer> {
  const ifdSize = (n: number) => 2 + 12 * n + 4;
  const ifd0Entries = 1 + (gps ? 1 : 0);
  const exifAt = 8 + ifdSize(ifd0Entries);
  const gpsAt = exifAt + ifdSize(exif.length);
  let dataAt = gpsAt + (gps ? ifdSize(gps.length) : 0);
  const out = new Uint8Array(4096);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 0x2a, 0x00]);
  v.setUint32(4, 8, true);
  const long = (tag: number, value: number): TiffEntry => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, value, true);
    return { tag, type: 4, count: 1, value: b };
  };
  const write = (at: number, entries: TiffEntry[]) => {
    v.setUint16(at, entries.length, true);
    entries.forEach((e, i) => {
      const p = at + 2 + 12 * i;
      v.setUint16(p, e.tag, true);
      v.setUint16(p + 2, e.type, true);
      v.setUint32(p + 4, e.count, true);
      if (e.value.length <= 4) out.set(e.value, p + 8);
      else {
        v.setUint32(p + 8, dataAt, true);
        out.set(e.value, dataAt);
        dataAt += e.value.length + (e.value.length % 2);
      }
    });
    v.setUint32(at + 2 + 12 * entries.length, 0, true);
  };
  write(8, [long(0x8769, exifAt), ...(gps ? [long(0x8825, gpsAt)] : [])]);
  write(exifAt, exif);
  if (gps) write(gpsAt, gps);
  return out.slice(0, dataAt);
}
/**
 * A real 4×4 PNG whose `eXIf` says it was taken at `when` (EXIF's `YYYY:MM:DD HH:MM:SS`), with the
 * offset it states when given, and a GPS fix when `where` is.
 */
function pngTaken(when: string, offset?: string, where = false): Uint8Array<ArrayBuffer> {
  const exif = [
    tiffAscii(0x9003, when),
    ...(offset !== undefined ? [tiffAscii(0x9011, offset)] : []),
  ];
  const gps = where
    ? [
        tiffAscii(0x0001, 'N'),
        tiffRationals(0x0002, [
          [44, 1],
          [58, 1],
          [3000, 100],
        ]),
        tiffAscii(0x0003, 'W'),
        tiffRationals(0x0004, [
          [93, 1],
          [15, 1],
          [3600, 100],
        ]),
      ]
    : undefined;
  const base = png(4, 4);
  const exifChunk = chunk('eXIf', tiffWithFacts(exif, gps));
  // After the signature and IHDR (8 + 25 bytes), before the image data.
  const out = new Uint8Array(base.length + exifChunk.length);
  out.set(base.subarray(0, 33));
  out.set(exifChunk, 33);
  out.set(base.subarray(33), 33 + exifChunk.length);
  return out;
}
/** A PNG whose header claims `w`×`h` grayscale over a few bytes of data: too large to check. */
function pngClaiming(w: number, h: number): Uint8Array<ArrayBuffer> {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(new Uint8Array(w + 1))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const holds = (hay: Uint8Array, needle: string) =>
  Buffer.from(hay).includes(Buffer.from(needle, 'latin1'));
const PLANTED = '43.7022N,72.2896W';
const ok = (bytes: Uint8Array<ArrayBuffer>) => () => ({ ok: true as const, bytes });
const fail = (error: 'network' | 'rateLimited' | 'badUrl' | 'tooLarge' | 'unconfigured') => () =>
  (error === 'rateLimited'
    ? { ok: false, error, retryAfterMs: null }
    : { ok: false, error }) as AttachmentFetch;

/** An attachment as the provider lists it. */
const att = (id: string, filename: string, contentType = 'image/png', size = 1000) => ({
  id,
  filename,
  content_type: contentType,
  content_disposition: 'attachment',
  size,
});

// ── The world ────────────────────────────────────────────────────────────────────────────────────

const answers = new Map<string, () => Response>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  imageState.answers.clear();
  imageState.calls.length = 0;
  waits.length = 0;
  blobState.failDeletes = false;
  blobState.failFor.clear();
  died.length = 0;
  answers.clear();
  vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('RESEND_API_KEY', 're_test_sending_only');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('WEB_APP_URL', `${WEB}/`);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(RECEIVING)) {
        const id = decodeURIComponent(url.slice(RECEIVING.length).split('?')[0] as string);
        return answers.get(id)?.() ?? new Response('{}', { status: 404 });
      }
      // Staff email (the day cap's alert): accepted, never sent anywhere.
      if (url.startsWith('https://api.resend.com/')) return new Response('{}', { status: 200 });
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

const PREFS = {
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
async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 100 * 86_400_000,
      email: `${subject}@example.test`,
    }),
  );
}
async function world() {
  const t = harness();
  await person(t, 'user_admin', 'admin');
  return t;
}

/** One email delivered and brought in: the webhook, then its fetch and filing. */
async function emailIn(
  t: T,
  emailId: string,
  attachments: Record<string, unknown>[],
  opts: { from?: string; text?: string; to?: string; headers?: Record<string, string> } = {},
) {
  const to = opts.to ?? SUPPORT;
  const json = {
    object: 'email',
    id: emailId,
    to: [to],
    from: opts.from ?? `Sam Skater <${SAM}>`,
    subject: 'Photos of the inlet',
    text: opts.text ?? 'Here is what I saw.',
    html: null,
    headers: opts.headers ?? {},
    message_id: `<${emailId}@mail.example.test>`,
    authentication: { dmarc: 'pass' },
    attachments,
  };
  answers.set(emailId, () => Response.json(json));
  const payload = {
    type: 'email.received',
    created_at: new Date().toISOString(),
    data: {
      email_id: emailId,
      created_at: new Date().toISOString(),
      from: json.from,
      to: [to],
      cc: [],
      bcc: [],
      received_for: [],
      message_id: json.message_id,
      subject: json.subject,
      attachments: [],
    },
  };
  const body = JSON.stringify(payload);
  const id = `msg_${emailId}`;
  const at = new Date();
  const res = await t.fetch('/resend-inbound', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
      'svix-signature': new Webhook(SECRET).sign(id, at, body),
    },
    body,
  });
  expect(res.status).toBe(200);
  await fileDue(t);
}

type Job = { _id: string; name: string; scheduledTime: number; args: unknown[] };
/** What a stubbed fetch throws to make its run die mid-image, and the runs that did. */
const RUN_DIES = 'the run died';
const died: string[] = [];
const ran = new WeakMap<T, Set<string>>();
const jobs = async (t: T): Promise<Job[]> =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())) as Job[];
const pendingJobs = async (t: T, name: string) =>
  (await jobs(t)).filter((j) => j.name === name && !ran.get(t)?.has(j._id));

/** The email's fetch and filing only: every job of email in that is due, none of ours. */
const fileDue = (t: T, to = Date.now()) =>
  runDue(t, to, (name) => name.startsWith('supportInbound:'));

/** Run every job of ours due by `to`, in time order, each at its own time. */
async function runDue(t: T, to: number, only: (name: string) => boolean = () => true) {
  const done = ran.get(t) ?? new Set<string>();
  ran.set(t, done);
  for (;;) {
    const due = (await jobs(t))
      .filter((j) => !done.has(j._id) && j.scheduledTime <= to + EPS && only(j.name))
      .sort((a, b) => a.scheduledTime - b.scheduledTime)[0];
    if (due === undefined) break;
    done.add(due._id);
    vi.setSystemTime(Math.max(due.scheduledTime, Date.now()));
    const args = due.args[0] as never;
    if (due.name === 'supportInbound:ingest') await t.action(internal.supportInbound.ingest, args);
    else if (due.name === 'supportInbound:watch') {
      await t.mutation(internal.supportInbound.watch, args);
    } else if (due.name === 'emailImagesKeep:keep') {
      // A run that dies (its fetch throws `RUN_DIES`) leaves its claim as a crash would.
      await t.action(internal.emailImagesKeep.keep, args).catch((err: Error) => {
        if (err.message !== RUN_DIES) throw err;
        died.push(due._id);
      });
    } else if (due.name === 'emailImages:watch') {
      await t.mutation(internal.emailImages.watch, args);
    } else if (due.name === 'emailImages:sweep') {
      await t.mutation(internal.emailImages.sweep, args);
    }
  }
  vi.setSystemTime(Math.max(to, Date.now()));
}

const onlyMessage = async (t: T) => {
  const all = await t.run((ctx) => ctx.db.query('supportMessages').collect());
  expect(all).toHaveLength(1);
  return all[0] as Doc<'supportMessages'>;
};
const imageRows = (t: T) => t.run((ctx) => ctx.db.query('emailImages').collect());
/** The staff emails about images scheduled so far, by kind (the hourly digest is its own). */
const imageAlerts = async (t: T, kind = 'supportImagesCapped') =>
  (await jobs(t))
    .filter(
      (j) =>
        j.name === 'operatorAlerts:broadcastToStaff' &&
        (j.args[0] as { kind: string }).kind === kind,
    )
    .map((j) => j.args[0]);
const files = (t: T) => t.run((ctx) => ctx.db.system.query('_storage').collect());
/** What the last {@link staffMailOf} sent to Resend, each email whole. */
const staffMailSent: { subject: string; html: string; text?: string }[] = [];
/**
 * **The staff emails of a kind, sent**: each scheduled broadcast run as the deployment runs it (to
 * the world's one admin, at a Clerk address), then what the send log holds under that kind and the
 * frame each email went to Resend in (its channel line from the HTML; the old frame's is "ALERT").
 */
async function staffMailOf(t: T, kind: string) {
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  const base = globalThis.fetch;
  const sent: { subject: string; html: string; text?: string }[] = [];
  staffMailSent.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: 'admin@example.test' }],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://api.resend.com/emails') {
        sent.push(JSON.parse(String(init?.body)) as { subject: string; html: string });
      }
      return base(input, init);
    }),
  );
  for (const args of await imageAlerts(t, kind)) {
    await t.action(internal.operatorAlerts.broadcastToStaff, args as never);
  }
  vi.stubGlobal('fetch', base);
  const logged = (await t.run((ctx) => ctx.db.query('staffEmails').collect())).filter(
    (r) => r.kind === kind,
  ).length;
  staffMailSent.push(...sent);
  const frames = sent.map((m) => ({
    subject: m.subject,
    channel: /STAFF \/ ([A-Z ·]+[A-Z])/.exec(m.html)?.[1] ?? null,
  }));
  return { logged, frames };
}
const totals = (t: T) => t.run((ctx) => imageTotals(ctx, 'support'));
const fileBytes = async (t: T, id: Id<'_storage'>) =>
  new Uint8Array(await t.run(async (ctx) => ((await ctx.storage.get(id)) as Blob).arrayBuffer()));

// ── Keeping ──────────────────────────────────────────────────────────────────────────────────────

describe('an email’s images are kept one at a time, cleaned, under the type their bytes are', () => {
  test('two images kept and attached in order; a PDF and an inline logo as before', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(40, 30, PLANTED))]);
    imageState.answers.set('a2', [ok(png(8, 8))]);
    await emailIn(t, 'e1', [
      att('a1', 'IMG_0001.HEIC', 'image/heic', 900),
      { ...att('logo', 'logo.png'), content_disposition: 'inline' },
      att('pdf', 'notes.pdf', 'application/pdf', 2_100_000),
      att('a2', 'scan.png'),
    ]);
    // Filed, with both queued and nothing fetched yet.
    let message = await onlyMessage(t);
    expect(message.imagesPending).toBe(2);
    expect((await imageRows(t)).map((r) => r.state)).toEqual(['pending', 'pending']);
    expect(imageState.calls).toEqual([]);
    await runDue(t, NOW);
    message = await onlyMessage(t);
    expect(imageState.calls).toEqual(['a1', 'a2']);
    expect(message.imagesPending).toBeUndefined();
    expect(message.attachmentsDropped).toEqual([
      { filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100_000 },
    ]);
    expect(
      message.images?.map(({ name, type, width, height }) => ({ name, type, width, height })),
    ).toEqual([
      // A file named HEIC whose bytes are a PNG is kept as the PNG it is.
      { name: 'IMG_0001.png', type: 'png', width: 40, height: 30 },
      { name: 'scan.png', type: 'png', width: 8, height: 8 },
    ]);
    const [first, second] = message.images ?? [];
    const stored = await files(t);
    expect(stored).toHaveLength(2);
    for (const image of [first, second]) {
      const file = stored.find((f) => f._id === image?.storageId);
      expect(file?.contentType).toBe(
        imageContentType('png', image?.imageId as Id<'emailImages'>).toLowerCase(),
      );
      expect(isImageFileOf(file?.contentType, image?.imageId as string)).toBe(true);
    }
    const bytes = await fileBytes(t, first?.storageId as Id<'_storage'>);
    expect(holds(png(40, 30, PLANTED), PLANTED)).toBe(true);
    expect(holds(bytes, PLANTED)).toBe(false);
    expect(first?.bytes).toBe(bytes.length);
    const rows = await imageRows(t);
    expect(rows.map((r) => [r.ordinal, r.state, r.runs])).toEqual([
      [0, 'kept', 1],
      [1, 'kept', 1],
    ]);
    // What a view may carry: ids and facts, never a storage id.
    const facts = imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message));
    expect(facts.pending).toBe(0);
    expect(JSON.stringify(facts)).not.toContain(first?.storageId as string);
    expect(facts.images[0]).toEqual({
      imageId: first?.imageId,
      type: 'png',
      bytes: first?.bytes,
      name: 'IMG_0001.png',
      width: 40,
      height: 30,
      orientation: 1,
    });
    // The watch, later, finds nothing left to do.
    await runDue(t, NOW + IMAGE_WATCH_MS);
    expect(await pendingJobs(t, 'emailImages:watch')).toHaveLength(0);
  });

  test('a photo stored on its side keeps its orientation, and a view serves the size it is shown at', async () => {
    const t = await world();
    // 40 wide and 30 high as stored, turned a quarter (6) when drawn: shown 30 wide and 40 high.
    imageState.answers.set('a1', [ok(png(40, 30, undefined, 6))]);
    imageState.answers.set('a2', [ok(png(20, 10, undefined, 3))]);
    await emailIn(t, 'e1', [att('a1', 'side.png'), att('a2', 'upside-down.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    // Stored as the file is, with the turn it asks for.
    expect(
      message.images?.map(({ width, height, orientation }) => ({ width, height, orientation })),
    ).toEqual([
      { width: 40, height: 30, orientation: 6 },
      { width: 20, height: 10, orientation: 3 },
    ]);
    expect(
      imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message)).images.map(
        ({ width, height, orientation }) => ({
          width,
          height,
          orientation,
        }),
      ),
    ).toEqual([
      { width: 30, height: 40, orientation: 6 },
      // A half turn doesn't change the shape.
      { width: 20, height: 10, orientation: 3 },
    ]);
  });

  test('an image kept before orientation was stored reads as upright, as stored', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(40, 30))]);
    await emailIn(t, 'e1', [att('a1', 'old.png')]);
    await runDue(t, NOW);
    const kept = await onlyMessage(t);
    // As an earlier deploy wrote it: no orientation on the image.
    await t.run((ctx) =>
      ctx.db.patch(kept._id, {
        images: (kept.images ?? []).map(({ orientation: _o, ...image }) => image),
      }),
    );
    const message = await onlyMessage(t);
    expect(message.images?.[0]).not.toHaveProperty('orientation');
    expect(imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message)).images[0]).toMatchObject({
      width: 40,
      height: 30,
      orientation: 1,
    });
  });

  test('a run that started before orientation was stored still attaches, as upright', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const claimed = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    if (claimed === null) throw new Error('nothing claimed');
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([png(8, 6)], { type: imageContentType('png', claimed.imageId) })),
    );
    // The args an older run sends: no orientation.
    const out = await t.mutation(internal.emailImages.attach, {
      lane: 'support',
      imageId: claimed.imageId,
      claimedAt: claimed.claimedAt,
      storageId,
      type: 'png',
      bytes: 1,
      width: 8,
      height: 6,
    });
    expect(out).toBe('kept');
    const after = await onlyMessage(t);
    expect(after.images?.[0]).toMatchObject({ width: 8, height: 6, orientation: 1 });
  });

  test('an email of images alone is filed with its words, and counts its candidates as pending', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.jpg', 'image/jpeg')], { text: '' });
    const message = await onlyMessage(t);
    expect(message.body).toBe(INBOUND_ATTACHMENTS_ONLY_BODY);
    expect(message.imagesPending).toBe(2);
    expect(imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message))).toEqual({
      images: [],
      pending: 2,
    });
    expect(await pendingJobs(t, 'emailImagesKeep:keep')).toHaveLength(1);
  });

  test('every refusal listed with its reason, in words staff can act on', async () => {
    const t = await world();
    const pdf = ascii('%PDF-1.7\n1 0 obj << >> endobj\n');
    const svg = ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    // A real PNG whose IDAT checksum is wrong: one of the four, but nothing can be proven of it.
    const broken = png(16, 16);
    broken[broken.length - 20] = (broken[broken.length - 20] as number) ^ 0xff;
    imageState.answers.set('pdf', [ok(new Uint8Array(pdf))]);
    imageState.answers.set('svg', [ok(new Uint8Array(svg))]);
    imageState.answers.set('bad', [ok(broken)]);
    imageState.answers.set('big', [fail('tooLarge')]);
    imageState.answers.set('url', [fail('badUrl')]);
    for (const n of [1, 2, 3, 4, 5]) imageState.answers.set(`ok${n}`, [ok(png(4, 4))]);
    await emailIn(t, 'e1', [
      att('pdf', 'scan.jpg', 'image/jpeg'),
      att('svg', 'map.png', 'image/png'),
      att('bad', 'shore.png'),
      att('big', 'huge.webp', 'image/webp', 9_000_000),
      att('over', 'over.jpg', 'image/jpeg', MAX_IMAGE_BYTES + 1),
      att('url', 'odd.png'),
    ]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    expect(message.images ?? []).toEqual([]);
    expect(message.attachmentsDropped?.map((a) => [a.filename, a.why])).toEqual([
      // Listed at filing: its listed size alone puts it past the cap, so it is never fetched.
      ['over.jpg', 'tooLarge'],
      ['scan.jpg', 'notImage'],
      ['map.png', 'notImage'],
      ['shore.png', 'notCleaned'],
      ['huge.webp', 'tooLarge'],
      // The download URL wasn't the provider's CDN: never fetched, never retried.
      ['odd.png', 'notFetched'],
    ]);
    expect(imageState.calls).toEqual(['pdf', 'svg', 'bad', 'big', 'url']);
    expect(await files(t)).toEqual([]);
    expect(SUPPORT_NOT_KEPT_WORDS.notCleaned).toBe('Couldn’t be cleaned of its hidden details');
  });

  test('a picture too large in pixels to check is listed too large, not as one that couldn’t be cleaned', async () => {
    const t = await world();
    // 20,000 × 20,000 grayscale inflates past core's PNG cap; the file itself is a few hundred bytes.
    const claimed = pngClaiming(20_000, 20_000);
    expect(cleanImage(claimed)).toEqual({
      ok: false,
      why: 'tooLarge',
      detail: 'png.imageDataPastTheInflateCap',
    });
    imageState.answers.set('wide', [ok(claimed)]);
    await emailIn(t, 'e1', [att('wide', 'pano.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    expect(message.images ?? []).toEqual([]);
    expect(message.attachmentsDropped?.map((a) => [a.filename, a.why])).toEqual([
      ['pano.png', 'tooLarge'],
    ]);
    expect(SUPPORT_NOT_KEPT_WORDS.tooLarge).toBe('Too large to keep');
    expect(await files(t)).toEqual([]);
    // The rule that refused it is on the row, to be counted, and nowhere on the message.
    const [row] = await imageRows(t);
    expect([row?.state, row?.why, row?.detail]).toEqual([
      'notKept',
      'tooLarge',
      'png.imageDataPastTheInflateCap',
    ]);
    expect(JSON.stringify(message)).not.toContain('png.imageDataPastTheInflateCap');
  });

  test('the sixth image is listed as one past the five, and only five are fetched', async () => {
    const t = await world();
    for (const n of [1, 2, 3, 4, 5, 6]) imageState.answers.set(`a${n}`, [ok(png(4, 4))]);
    await emailIn(
      t,
      'e1',
      [1, 2, 3, 4, 5, 6].map((n) => att(`a${n}`, `p${n}.png`)),
    );
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    expect(message.images).toHaveLength(MAX_KEPT_IMAGES);
    expect(message.attachmentsDropped?.map((a) => [a.filename, a.why])).toEqual([
      ['p6.png', 'tooMany'],
    ]);
    expect(imageState.calls).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
  });
});

// ── When a fetch fails ──────────────────────────────────────────────────────────────────────────

describe('a fetch that fails is tried again, boundedly, then listed as not fetched', () => {
  test('a reset: tried again once in the run, once more by the watch’s run, then not fetched', async () => {
    const t = await world();
    imageState.answers.set('a1', [fail('network')]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    // The first run's two tries, the second a couple of seconds after the first.
    await runDue(t, NOW);
    expect(imageState.calls).toEqual(['a1', 'a1']);
    expect(waits).toEqual([FETCH_RETRY_WAIT_MS]);
    let row = (await imageRows(t))[0] as Doc<'emailImages'>;
    expect([row.state, row.runs]).toEqual(['pending', 1]);
    // The watch gives it its one later run, whose two tries fail too: its last run, so listed.
    await runDue(t, NOW + IMAGE_WATCH_MS);
    expect(imageState.calls).toHaveLength(4);
    row = (await imageRows(t))[0] as Doc<'emailImages'>;
    expect([row.state, row.runs, row.why]).toEqual(['notKept', 2, 'notFetched']);
    // The last watch finds nothing left.
    await runDue(t, NOW + 2 * IMAGE_WATCH_MS + MIN);
    const message = await onlyMessage(t);
    expect(message.attachmentsDropped?.map((a) => a.why)).toEqual(['notFetched']);
    expect(message.imagesPending).toBeUndefined();
    expect(await pendingJobs(t, 'emailImages:watch')).toHaveLength(0);
  });

  test('a rate limit leaves it for the watch’s run without a second try now; then it is kept', async () => {
    const t = await world();
    imageState.answers.set('a1', [fail('rateLimited'), ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);

    await runDue(t, NOW);
    expect(imageState.calls).toEqual(['a1']);
    await runDue(t, NOW + IMAGE_WATCH_MS);
    expect((await onlyMessage(t)).images).toHaveLength(1);
  });

  test('a first image kept last, after a retry, still lists first: the message keeps the email’s order', async () => {
    const t = await world();
    imageState.answers.set('a1', [fail('rateLimited'), ok(png(4, 4))]);
    imageState.answers.set('a2', [ok(png(5, 4))]);
    imageState.answers.set('a3', [ok(png(6, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png'), att('a3', 'c.png')]);
    await runDue(t, NOW);
    expect((await onlyMessage(t)).images?.map((i) => i.name)).toEqual(['b.png', 'c.png']);
    // The watch's run keeps the first: it goes before the two kept ahead of it.
    await runDue(t, NOW + IMAGE_WATCH_MS);
    const message = await onlyMessage(t);
    expect(message.images?.map((i) => [i.name, i.ordinal])).toEqual([
      ['a.png', 0],
      ['b.png', 1],
      ['c.png', 2],
    ]);
    // The view serves that order, and never the ordinal.
    const view = imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message));
    expect(view.images.map((i) => i.name)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(view.images[0]).not.toHaveProperty('ordinal');
  });

  test('the email’s order, by ordinal: placed before the first past it; an entry without one keeps its place', () => {
    const e = (name: string, ordinal?: number) =>
      ({ name, ...(ordinal !== undefined ? { ordinal } : {}) }) as unknown as Parameters<
        typeof inEmailOrder
      >[1];
    const names = (list: ReturnType<typeof inEmailOrder>) => list.map((i) => i.name);
    expect(names(inEmailOrder([e('b', 1), e('c', 2)], e('a', 0)))).toEqual(['a', 'b', 'c']);
    expect(names(inEmailOrder([e('a', 0), e('c', 2)], e('b', 1)))).toEqual(['a', 'b', 'c']);
    expect(names(inEmailOrder([e('a', 0)], e('b', 1)))).toEqual(['a', 'b']);
    expect(names(inEmailOrder([], e('a', 3)))).toEqual(['a']);
    // Older entries without an ordinal stay where they are; one added without one goes last.
    expect(names(inEmailOrder([e('old'), e('c', 2)], e('a', 0)))).toEqual(['old', 'a', 'c']);
    expect(names(inEmailOrder([e('old'), e('c', 2)], e('b', 1)))).toEqual(['old', 'b', 'c']);
    expect(names(inEmailOrder([e('b', 1)], e('new')))).toEqual(['b', 'new']);
  });

  test('no inbound key on the deployment: not fetched at once', async () => {
    const t = await world();
    imageState.answers.set('a1', [fail('unconfigured')]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    expect((await imageRows(t))[0]?.why).toBe('notFetched');
    expect(imageState.calls).toEqual(['a1']);
  });

  test('a first run the scheduler hasn’t started is waited for, never doubled', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    // The watch runs before the run ever did: it looks again later instead of starting a second.
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('waiting');
    expect(await pendingJobs(t, 'emailImagesKeep:keep')).toHaveLength(1);
    // Past the grace, a run that never started is given up on and the later run goes.
    vi.setSystemTime(NOW + IMAGE_START_GRACE_MS + MIN);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('retried');
  });
});

// ── The day's caps ──────────────────────────────────────────────────────────────────────────────

/** Rows already kept in the last day before `at`: `n` of them, `bytes` each, from `from`. */
async function keptBefore(t: T, n: number, from: string, bytes = 1000, at = NOW) {
  return t.run(async (ctx) => {
    const ticketId = await ctx.db.insert('supportTickets', {
      category: 'other',
      body: 'earlier',
      status: 'open',
      createdAt: NOW - MIN,
    });
    const messageId = await ctx.db.insert('supportMessages', {
      ticketId,
      kind: 'inbound',
      body: 'earlier',
      createdAt: NOW - MIN,
    });
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: i % MAX_KEPT_IMAGES,
        state: 'kept',
        createdAt: NOW - MIN,
        fromEmail: from,
        runs: 1,
        keptAt: at - IMAGE_DAY_MS + MIN + i,
        bytes,
      });
    }
    return messageId;
  });
}

describe('the day’s caps: one sender’s, everyone’s count and everyone’s bytes', () => {
  test('a sender past their day’s images: listed as too many today, and no one told', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_SENDER_DAY, SAM);
    imageState.answers.set('a1', [ok(png(4, 4))]);
    imageState.answers.set('a2', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    await runDue(t, NOW);
    const message = (await t.run((ctx) => ctx.db.query('supportMessages').collect())).find(
      (m) => m.fromEmail === SAM,
    ) as Doc<'supportMessages'>;
    expect(message.attachmentsDropped?.map((a) => a.why)).toEqual(['dayFull', 'dayFull']);
    expect(imageState.calls).toEqual([]);
    // One address's cap is that address's alone: nothing tells staff images aren't being kept.
    expect(await imageAlerts(t)).toEqual([]);
    // Another sender's images still come in, and the day's room comes back as it rolls.
    await emailIn(t, 'e2', [att('a1', 'a.png')], { from: 'Kit <kit@example.test>' });
    await runDue(t, NOW);
    expect((await imageRows(t)).filter((r) => r.fromEmail === 'kit@example.test')[0]?.state).toBe(
      'kept',
    );
    vi.setSystemTime(NOW + IMAGE_DAY_MS);
    await emailIn(t, 'e3', [att('a2', 'b.png')]);
    await runDue(t, NOW + IMAGE_DAY_MS);
    const rows = await imageRows(t);
    expect(rows.filter((r) => r.emailId === 'e3').map((r) => r.state)).toEqual(['kept']);
  });

  test('everyone’s count, and everyone’s bytes, each stop the day', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY, 'others@example.test');
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    expect((await imageRows(t)).find((r) => r.emailId === 'e1')?.why).toBe('dayFull');

    const u = await world();
    // Room by count, but the bytes leave less than this image: refused at attach, its file let go.
    await keptBefore(u, 2, 'others@example.test', IMAGE_BYTES_PER_DAY / 2 - 10);
    imageState.answers.set('a1', [ok(png(40, 40))]);
    await emailIn(u, 'e1', [att('a1', 'a.png')]);
    await runDue(u, NOW);
    expect((await imageRows(u)).find((r) => r.emailId === 'e1')?.why).toBe('dayFull');
    expect(await files(u)).toEqual([]);
  });
});

// ── A run that dies, a stale run, an erased message ────────────────────────────────────────────

describe('no stored file is left that nothing can name', () => {
  test('a run that died after storing: the watch deletes its file by its tag, and nothing else', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    // The run claims, stores, and dies before attaching.
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    expect(claim).not.toBeNull();
    const imageId = claim?.imageId as Id<'emailImages'>;
    const orphan = await t.run((ctx) =>
      ctx.storage.store(new Blob([png(4, 4)], { type: imageContentType('png', imageId) })),
    );
    // Stored in the same minutes: a photo, and a file another row's run tagged. Neither is touched.
    const photo = await t.run((ctx) =>
      ctx.storage.store(new Blob(['photo'], { type: 'image/jpeg' })),
    );
    const other = await t.run((ctx) =>
      ctx.storage.store(
        new Blob(['x'], {
          type: imageContentType('png', 'k17someotherrow' as Id<'emailImages'>),
        }),
      ),
    );
    // Still within its lifetime: the watch waits.
    vi.setSystemTime(NOW + ACTION_LIFETIME_MS - MIN);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('waiting');
    expect((await files(t)).map((f) => f._id)).toContain(orphan);
    // Past it: reconciled, the orphan gone, the row tried again by the later run.
    vi.setSystemTime(NOW + ACTION_LIFETIME_MS + MIN);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('retried');
    const left = (await files(t)).map((f) => f._id);
    expect(left).not.toContain(orphan);
    expect(left).toEqual(expect.arrayContaining([photo, other]));
    const row = (await imageRows(t))[0] as Doc<'emailImages'>;
    expect([row.state, row.runs]).toEqual(['pending', 1]);
    await t.action(internal.emailImagesKeep.keep, { lane: 'support', messageId: message._id });
    expect((await onlyMessage(t)).images).toHaveLength(1);
    // An id is a key: a file this row's run didn't store is never attached, nor let go.
    const attach = (storageId: Id<'_storage'>) =>
      t.mutation(internal.emailImages.attach, {
        lane: 'support',
        imageId,
        claimedAt: claim?.claimedAt as number,
        storageId,
        type: 'png',
        bytes: 5,
        width: 4,
        height: 4,
      });
    expect(await attach(photo)).toBe('notOurs');
    expect(await attach(other)).toBe('notOurs');
    expect((await files(t)).map((f) => f._id)).toEqual(expect.arrayContaining([photo, other]));
    // The run that died can't attach its own file now either: its claim is no longer its own.
    const late = await t.run((ctx) =>
      ctx.storage.store(new Blob([png(4, 4)], { type: imageContentType('png', imageId) })),
    );
    expect(await attach(late)).toBe('stale');
    expect((await files(t)).map((f) => f._id)).not.toContain(late);
  });

  test('a window with more files than a page is searched to its end, a page a pass', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    const imageId = claim?.imageId as Id<'emailImages'>;
    await t.run(async (ctx) => {
      for (let i = 0; i < SCAN_PAGE; i++) await ctx.storage.store(new Blob([`p${i}`]));
    });
    const orphan = await t.run((ctx) =>
      ctx.storage.store(new Blob(['x'], { type: imageContentType('png', imageId) })),
    );
    vi.setSystemTime(NOW + ACTION_LIFETIME_MS + MIN);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('waiting');
    expect((await files(t)).map((f) => f._id)).toContain(orphan);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('retried');
    expect((await files(t)).map((f) => f._id)).not.toContain(orphan);
    expect(await files(t)).toHaveLength(SCAN_PAGE);
  });

  test('a message erased while its run holds an image: the run lets its file go', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    await t.run(async (ctx) => {
      await eraseImagesOf(ctx, message, Date.now());
      await ctx.db.delete(message._id);
    });
    // The held row is a tombstone with nothing of the email; the other is gone.
    const [tomb] = await imageRows(t);
    expect(await imageRows(t)).toHaveLength(1);
    expect(tomb).toMatchObject({ state: 'storing', erased: true });
    for (const field of [
      'messageId',
      'parentId',
      'emailId',
      'attachmentId',
      'fromEmail',
      'filename',
    ])
      expect(tomb).not.toHaveProperty(field);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(
        new Blob(['x'], { type: imageContentType('png', claim?.imageId as never) }),
      ),
    );
    expect(
      await t.mutation(internal.emailImages.attach, {
        lane: 'support',
        imageId: claim?.imageId as Id<'emailImages'>,
        claimedAt: claim?.claimedAt as number,
        storageId,
        type: 'png',
        bytes: 1,
        width: 1,
        height: 1,
      }),
    ).toBe('gone');
    expect(await files(t)).toEqual([]);
    expect(await imageRows(t)).toEqual([]);
    // A run that never stored gives the tombstone back the same way.
    expect(
      await t.mutation(internal.emailImages.claim, {
        lane: 'support',
        messageId: message._id,
        after: -1,
      }),
    ).toBeNull();
  });

  test('a release from an erased or lost claim', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    const imageId = claim?.imageId as Id<'emailImages'>;
    expect(
      await t.mutation(internal.emailImages.release, { imageId, claimedAt: 1, why: null }),
    ).toBe('stale');
    await t.run((ctx) => eraseImagesOf(ctx, message, Date.now()));
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId,
        claimedAt: claim?.claimedAt as number,
        why: null,
      }),
    ).toBe('erased');
    expect(await imageRows(t)).toEqual([]);
  });
});

// ── The sweep ───────────────────────────────────────────────────────────────────────────────────

describe('the daily sweep finishes what no watch did', () => {
  test('a dead claim, an image pending a day, and a doomed file — then a file that won’t delete', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    const orphan = await t.run((ctx) =>
      ctx.storage.store(
        new Blob(['x'], { type: imageContentType('png', claim?.imageId as never) }),
      ),
    );
    // A doomed file left by an earlier delete that failed.
    const doomedFile = await t.run((ctx) => ctx.storage.store(new Blob(['old'])));
    await t.run((ctx) =>
      ctx.db.insert('emailImages', {
        lane: 'support',
        ordinal: 0,
        state: 'doomed',
        createdAt: NOW,
        runs: 0,
        storageId: doomedFile,
        erased: true,
        nextTryAt: NOW + MIN,
        tries: 1,
      }),
    );
    vi.setSystemTime(NOW + IMAGE_DAY_MS + MIN);
    const out = await t.mutation(internal.emailImages.sweep, {});
    expect(out).toMatchObject({ reconciled: 1, gaveUp: 1, deleted: 1, failed: 0, more: false });
    expect(out).toHaveProperty('cronReport');
    expect(await files(t)).toEqual([]);
    const rows = await imageRows(t);
    expect(rows.map((r) => [r.ordinal, r.state, r.why])).toEqual([
      [0, 'notKept', 'notFetched'],
      [1, 'notKept', 'notFetched'],
    ]);
    expect(orphan).toBeDefined();

    // A file whose delete keeps failing stays owed, and the sweep doesn't spin on it.
    const stuck = await t.run((ctx) => ctx.storage.store(new Blob(['stuck'])));
    blobState.failDeletes = true;
    await t.run(async (ctx) => {
      for (let i = 0; i < SWEEP_PAGE; i++) {
        await ctx.db.insert('emailImages', {
          lane: 'support',
          ordinal: 0,
          state: 'doomed',
          createdAt: Date.now(),
          runs: 0,
          storageId: stuck,
          erased: true,
          nextTryAt: Date.now(),
          tries: 1,
        });
      }
    });
    // A full page of failures is put off, each to its next try; the pass after finds none due.
    const again = await t.mutation(internal.emailImages.sweep, { tickAt: Date.now() });
    expect(again).toMatchObject({ deleted: 0, failed: SWEEP_PAGE, more: true });
    const tries = (await imageRows(t)).filter((r) => r.state === 'doomed');
    for (const r of tries) {
      expect(r.tries).toBe(2);
      expect(Math.abs((r.nextTryAt as number) - (Date.now() + 10 * MIN))).toBeLessThan(EPS);
    }
    await runDue(t, Date.now());
    expect(await pendingJobs(t, 'emailImages:sweep')).toHaveLength(0);
    expect((await imageRows(t)).filter((r) => r.state === 'doomed')).toHaveLength(SWEEP_PAGE);
  });

  test('a full page that changed something continues, its counts to the tick', async () => {
    const t = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < SWEEP_PAGE + 1; i++) {
        await ctx.db.insert('emailImages', {
          lane: 'support',
          ordinal: 0,
          state: 'doomed',
          createdAt: NOW,
          runs: 0,
          erased: true,
          nextTryAt: NOW,
          tries: 1,
        });
      }
    });
    const out = await t.mutation(internal.emailImages.sweep, {});
    expect(out).toMatchObject({ deleted: SWEEP_PAGE, more: true });
    await runDue(t, NOW);
    expect(await imageRows(t)).toEqual([]);
  });
});

describe('the sweep’s run record keeps every pass', () => {
  const sweepRuns = async (t: T) =>
    (await t.run((ctx) => ctx.db.query('cronRuns').collect())).filter(
      (r) => r.job === 'sweep email images',
    );

  test('a quiet tick and a quiet pass ride the chain until a pass changes something, which opens the run with all of them', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Two pages of a live message's rows, then one row whose message is gone: the drift check finds
    // it on the third pass.
    await rowsUnder(
      t,
      Array.from({ length: 2 * DRIFT_PAGE }, () => 'notKept' as const),
    );
    await rowsUnder(t, ['notKept'], { gone: true });
    const tick = await t.mutation(internal.emailImages.sweep, {});
    expect(tick).toMatchObject({ leftBehind: 0, more: true, cronReport: { worked: false } });
    expect(await sweepRuns(t)).toHaveLength(0);
    await runDue(t, Date.now(), (name) => name === 'emailImages:sweep');
    const runs = await sweepRuns(t);
    expect(runs).toHaveLength(1);
    // Both passes after the tick are in it, the quiet one included.
    expect(runs[0]?.counts).toMatchObject({ leftBehind: 1, passes: 2 });
  });

  test('a failed delete is no change: a night of only those records no run, as in the photo sweeps, and its count rides the chain to a run that opens', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const doomed = async () => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['stuck'])));
      await t.run((ctx) =>
        ctx.db.insert('emailImages', {
          lane: 'support',
          ordinal: 0,
          state: 'doomed',
          createdAt: Date.now(),
          runs: 0,
          storageId,
          erased: true,
          nextTryAt: Date.now(),
          tries: 1,
        }),
      );
    };
    blobState.failDeletes = true;
    await doomed();
    // A night of only a failed delete: counted, but nothing changed, so no run is written.
    const tick = await t.mutation(internal.emailImages.sweep, {});
    expect(tick).toMatchObject({
      failed: 1,
      more: false,
      cronReport: { worked: false, counts: { failed: 1 } },
    });
    expect(await sweepRuns(t)).toHaveLength(0);
    // A pass of only a failed delete, carrying a quiet tick: still no run.
    await doomed();
    const at = Date.now();
    const quiet = { reconciled: 0, gaveUp: 0, deleted: 0, failed: 0, leftBehind: 0 };
    await t.mutation(internal.emailImages.sweep, { tickAt: at, carried: quiet });
    expect(await sweepRuns(t)).toHaveLength(0);
    // A night that changes something later: the failure rides the chain and is in the run it opens.
    await doomed();
    await rowsUnder(
      t,
      Array.from({ length: 2 * DRIFT_PAGE }, () => 'notKept' as const),
    );
    await rowsUnder(t, ['notKept'], { gone: true });
    const night = await t.mutation(internal.emailImages.sweep, {});
    expect(night).toMatchObject({ failed: 1, more: true, cronReport: { worked: false } });
    await runDue(t, Date.now(), (name) => name === 'emailImages:sweep');
    const runs = await sweepRuns(t);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.counts).toMatchObject({ failed: 1, leftBehind: 1, passes: 2 });
  });
});

// ── Erasure ─────────────────────────────────────────────────────────────────────────────────────

describe('kept images are erased with their message', () => {
  test('a departing person’s emailed tickets: every image file and row goes, and nothing is left', async () => {
    const t = await world();
    for (const n of [1, 2, 3]) imageState.answers.set(`a${n}`, [ok(png(4 + n, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png'), att('a3', 'c.png')]);
    await runDue(t, NOW);
    expect(await files(t)).toHaveLength(3);
    // A note on the ticket too, which has no images to erase.
    const message = await onlyMessage(t);
    const out = await t.run((ctx) => eraseTicketsOf(ctx, 'user_sam', 50, [SAM]));
    expect(out.more).toBe(false);
    expect(await files(t)).toEqual([]);
    expect(await imageRows(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(message._id))).toBeNull();
  });

  test('a file whose delete fails leaves a doomed tombstone, and the sweep deletes it later', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    blobState.failDeletes = true;
    await t.run((ctx) => eraseTicketsOf(ctx, 'user_sam', 50, [SAM]));
    const rows = await imageRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'doomed', erased: true, tries: 1 });
    expect(rows[0]).not.toHaveProperty('filename');
    // Its file is still counted, on the tombstone, until it really goes.
    const bytes = rows[0]?.bytes as number;
    expect(bytes).toBeGreaterThan(0);
    expect(await totals(t)).toEqual({ bytes, count: 1 });
    blobState.failDeletes = false;
    // Not due yet: the sweep leaves it for its next try, a minute on.
    await t.mutation(internal.emailImages.sweep, {});
    expect(await imageRows(t)).toHaveLength(1);
    vi.setSystemTime(Date.now() + MIN + EPS);
    await t.mutation(internal.emailImages.sweep, {});
    expect(await files(t)).toEqual([]);
    expect(await imageRows(t)).toEqual([]);
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
  });

  test('the erase plans each message with its images inside its budget', () => {
    // A pass reads and deletes at least one message with all five images' rows and files.
    expect(IMAGE_ERASE_COST).toBe(52_470);
    expect([IMAGE_ERASE_CALLS, IMAGE_ERASE_DOCS]).toEqual([21, 15]);
    expect(SUPPORT_ERASE_BUDGET).toBeGreaterThan(20 * IMAGE_ERASE_COST);
  });
});

// ── The staff route ─────────────────────────────────────────────────────────────────────────────

describe('GET /email-image: staff only, the same 404 for anything else', () => {
  async function keptOne() {
    const t = await world();
    await person(t, 'user_mod', 'moderator');
    await person(t, 'user_member', 'member');
    imageState.answers.set('a1', [ok(png(12, 9, PLANTED))]);
    await emailIn(t, 'e1', [att('a1', '“shore” 1.HEIC', 'image/heic')]);
    await runDue(t, NOW);
    const image = (await onlyMessage(t)).images?.[0];
    return { t, image: image as NonNullable<typeof image> };
  }
  const get = (t: T, id: string, subject?: string, origin = WEB) =>
    (subject ? t.withIdentity({ subject }) : t).fetch(`/email-image?id=${id}`, {
      headers: { Origin: origin },
    });

  test('a moderator gets the cleaned bytes, as an image a browser saves and never runs', async () => {
    const { t, image } = await keptOne();
    const res = await get(t, image.imageId, 'user_mod');
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes).toEqual(await fileBytes(t, image.storageId as Id<'_storage'>));
    expect(holds(bytes, PLANTED)).toBe(false);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="_shore_ 1.png"; filename*=UTF-8''%E2%80%9Cshore%E2%80%9D%201.png`,
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'referrer-policy': 'no-referrer',
      'access-control-allow-origin': WEB,
      vary: 'Origin',
    });
    // An admin too.
    expect((await get(t, image.imageId, 'user_admin')).status).toBe(200);
  });

  test('no sign-in reads nothing: the identity is asked before the row, and the answer is the same 404', async () => {
    const { t, image } = await keptOne();
    served.reads = 0;
    expect(await t.query(internal.emailImages.forRoute, { imageId: image.imageId })).toBeNull();
    expect((await get(t, image.imageId)).status).toBe(404);
    expect(served.reads).toBe(0);
    // Signed in, the row is read (then the lane's capability asked): one read a request.
    expect((await get(t, image.imageId, 'user_member')).status).toBe(404);
    expect((await get(t, image.imageId, 'user_mod')).status).toBe(200);
    expect(served.reads).toBe(2);
  });

  test('no sign-in, a skater, an unknown or malformed id, another origin’s CORS, an erased image', async () => {
    const { t, image } = await keptOne();
    for (const res of [
      await get(t, image.imageId),
      await get(t, image.imageId, 'user_member'),
      await get(t, image.imageId, 'user_nobody'),
      await get(t, 'not-an-id', 'user_mod'),
      await get(t, '', 'user_mod'),
      await get(t, 'x'.repeat(200), 'user_mod'),
    ]) {
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(await res.text()).toBe('');
    }
    // Another site's page gets no CORS grant, so its script can't read the bytes.
    const elsewhere = await get(t, image.imageId, 'user_mod', 'https://evil.example.test');
    expect(elsewhere.headers.get('access-control-allow-origin')).toBeNull();
    // An image whose row no longer names it, or whose file is gone, is the same 404.
    await t.run((ctx) => ctx.db.patch(image.imageId, { state: 'notKept' }));
    expect((await get(t, image.imageId, 'user_mod')).status).toBe(404);
    await t.run((ctx) => ctx.db.patch(image.imageId, { state: 'kept' }));
    await t.run((ctx) => ctx.storage.delete(image.storageId));
    expect((await get(t, image.imageId, 'user_mod')).status).toBe(404);
    const message = await onlyMessage(t);
    await t.run((ctx) => eraseTicketsOf(ctx, 'user_sam', 50, [SAM]));
    expect((await get(t, image.imageId, 'user_mod')).status).toBe(404);
    expect(message).toBeDefined();
  });

  test('the preflight grants the web app’s origin and nothing else; an unset origin grants none', async () => {
    const t = await world();
    const pre = (origin: string) =>
      t.fetch('/email-image', { method: 'OPTIONS', headers: { Origin: origin } });
    const ours = await pre(WEB);
    expect(ours.status).toBe(204);
    expect(Object.fromEntries(ours.headers)).toMatchObject({
      'access-control-allow-origin': WEB,
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'Authorization',
    });
    expect(
      (await pre('https://evil.example.test')).headers.get('access-control-allow-origin'),
    ).toBeNull();
    vi.stubEnv('WEB_APP_URL', 'not a url');
    expect((await pre(WEB)).headers.get('access-control-allow-origin')).toBeNull();
    vi.stubEnv('WEB_APP_URL', '');
    expect((await pre(WEB)).headers.get('access-control-allow-origin')).toBeNull();
  });
});

// ── A staff member's delete ─────────────────────────────────────────────────────────────────────

/** A refused write's coded answer: what the console's toast shows. */
async function refusal(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConvexError);
  return (err as ConvexError<{ code: string; message: string }>).data;
}

describe('staff delete a kept image: for good, in its place a listing, and audited', () => {
  async function keptTwo() {
    const t = await world();
    await person(t, 'user_mod', 'moderator');
    await person(t, 'user_member', 'member');
    imageState.answers.set('a1', [ok(png(12, 9, PLANTED))]);
    imageState.answers.set('a2', [ok(png(6, 6))]);
    await emailIn(t, 'e1', [
      att('a1', 'shore.png'),
      att('pdf', 'notes.pdf', 'application/pdf', 2_100),
      att('a2', 'inlet.png'),
    ]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    const [first, second] = message.images ?? [];
    return {
      t,
      message,
      first: first as NonNullable<typeof first>,
      second: second as NonNullable<typeof second>,
      mod: t.withIdentity({ subject: 'user_mod' }),
    };
  }
  const del = (as: { mutation: T['mutation'] }, imageId: Id<'emailImages'>) =>
    as.mutation(api.support.deleteImage, { imageId });
  const audits = (t: T) => t.run((ctx) => ctx.db.query('moderationActions').collect());

  test('a moderator deletes one: its file, row and bytes gone, listed “Deleted by staff”, 404 after', async () => {
    const { t, message, first, second, mod } = await keptTwo();
    const before = await totals(t);
    const out = await del(mod, first.imageId);
    expect(out).toMatchObject({
      ticketId: message.ticketId,
      messageId: message._id,
      imageId: first.imageId,
      undoable: false,
    });
    // The file and its row are gone, its bytes off the total; the other image is untouched.
    expect((await files(t)).map((f) => f._id)).toEqual([second.storageId]);
    expect((await imageRows(t)).map((r) => r._id)).toEqual([second.imageId]);
    expect(await totals(t)).toEqual({ bytes: before.bytes - first.bytes, count: 1 });
    // On the message: the image's entry gone, a listing in its place, after the rest.
    const after = await onlyMessage(t);
    expect(after.images?.map((i) => i.imageId)).toEqual([second.imageId]);
    expect(after.attachmentsDropped).toEqual([
      { filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100 },
      { filename: 'shore.png', contentType: 'image/png', size: first.bytes, why: 'removed' },
    ]);
    expect(SUPPORT_NOT_KEPT_WORDS.removed).toBe('Deleted by staff');
    // The route answers its empty 404, as for any image it doesn't serve.
    const res = await t
      .withIdentity({ subject: 'user_mod' })
      .fetch(`/email-image?id=${first.imageId}`, { headers: { Origin: WEB } });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
    expect(await t.run((ctx) => keptImageOf(ctx, first.imageId))).toBe('imageGone');
    // Audited on the ticket: who, and the message — never the file's name.
    const rows = await audits(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'delete_support_image',
      targetType: 'supportTicket',
      targetId: message.ticketId,
      reason: SUPPORT_REASONS.delete_support_image,
      metadata: { messageId: message._id, kind: 'image', reasonDefaulted: true },
    });
    expect(rows[0]?.actorId).toBe(
      (
        await t.run((ctx) =>
          ctx.db
            .query('profiles')
            .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'user_mod'))
            .first(),
        )
      )?._id,
    );
    expect(SUPPORT_REASONS.delete_support_image).toBe('Deleted an emailed image');
    expect(JSON.stringify(rows[0])).not.toMatch(/shore|\.png/);
  });

  test('it is permanent: its undo refuses in words, and a second delete says the image is gone', async () => {
    const { t, first, mod } = await keptTwo();
    const out = await del(mod, first.imageId);
    await expect(mod.mutation(api.undo.run, { actionId: out.actionId })).rejects.toThrow(
      'A deleted image can’t be brought back.',
    );
    expect(await refusal(del(mod, first.imageId))).toEqual({
      code: 'support_image_gone',
      message: 'This image is already gone.',
    });
    // An admin is refused the same; nothing more was written.
    expect(await refusal(del(t.withIdentity({ subject: 'user_admin' }), first.imageId))).toEqual({
      code: 'support_image_gone',
      message: 'This image is already gone.',
    });
    expect(await audits(t)).toHaveLength(1);
  });

  test('both images deleted: the message keeps no images and lists both', async () => {
    const { t, first, second, mod } = await keptTwo();
    await del(mod, second.imageId);
    await del(t.withIdentity({ subject: 'user_admin' }), first.imageId);
    const after = await onlyMessage(t);
    expect(after.images).toBeUndefined();
    expect(after.attachmentsDropped?.map((a) => [a.filename, a.why])).toEqual([
      ['notes.pdf', undefined],
      ['inlet.png', 'removed'],
      ['shore.png', 'removed'],
    ]);
    expect(await files(t)).toEqual([]);
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
    expect(imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, after))).toEqual({
      images: [],
      pending: 0,
    });
  });

  test('on a resolved ticket too: an image is no decision', async () => {
    const { t, message, first, mod } = await keptTwo();
    await t.withIdentity({ subject: 'user_admin' }).mutation(api.support.resolve, {
      ticketId: message.ticketId,
    });
    expect((await t.run((ctx) => ctx.db.get(message.ticketId)))?.status).toBe('resolved');
    await del(mod, first.imageId);
    expect((await onlyMessage(t)).images).toHaveLength(1);
    // And the ticket stays as it was.
    expect((await t.run((ctx) => ctx.db.get(message.ticketId)))?.status).toBe('resolved');
  });

  test('a file the storage won’t delete: a doomed tombstone still counts it until the sweep does', async () => {
    const { t, first, mod } = await keptTwo();
    const before = await totals(t);
    blobState.failDeletes = true;
    await del(mod, first.imageId);
    // The image is off the message and its row gone; its file is owed, and still counted.
    expect((await onlyMessage(t)).images).toHaveLength(1);
    const doomed = (await imageRows(t)).filter((r) => r.state === 'doomed');
    expect(doomed).toHaveLength(1);
    expect(doomed[0]).toMatchObject({ storageId: first.storageId, bytes: first.bytes, tries: 1 });
    expect(doomed[0]).not.toHaveProperty('filename');
    expect(await totals(t)).toEqual(before);
    blobState.failDeletes = false;
    vi.setSystemTime(Date.now() + MIN + EPS);
    await t.mutation(internal.emailImages.sweep, {});
    expect(await totals(t)).toEqual({ bytes: before.bytes - first.bytes, count: 1 });
    expect((await files(t)).some((f) => f._id === first.storageId)).toBe(false);
  });

  test('refused, coded, when its message or its ticket is gone, or it came from the staffer’s own address', async () => {
    const { t, message, first, second, mod } = await keptTwo();
    // Emailed from Sam's address: Sam on staff hands it to someone else.
    await person(t, 'sam', 'moderator');
    expect(await refusal(del(t.withIdentity({ subject: 'sam' }), first.imageId))).toEqual({
      code: 'support_own_address',
      message: 'This came from your own email address, so another staff member handles it.',
    });
    // The ticket gone (with its message left, as no real path leaves it).
    const ticket = await t.run((ctx) => ctx.db.get(message.ticketId));
    await t.run((ctx) => ctx.db.delete(message.ticketId));
    expect(await refusal(del(mod, first.imageId))).toEqual({
      code: 'support_ticket_gone',
      message: 'This ticket no longer exists.',
    });
    expect(ticket).not.toBeNull();
    // The message gone, its rows left behind (what the sweep's drift check is for).
    await t.run((ctx) => ctx.db.delete(message._id));
    expect(await refusal(del(mod, second.imageId))).toEqual({
      code: 'support_message_gone',
      message: 'This message no longer exists.',
    });
    // Nothing was deleted or written by any of them.
    expect(await files(t)).toHaveLength(2);
    expect(await audits(t)).toEqual([]);
  });

  test('an image never kept, still pending, or named by no message is “already gone”', async () => {
    const { t, message, first, mod } = await keptTwo();
    for (const patch of [
      { state: 'notKept' as const },
      { state: 'pending' as const },
      { state: 'kept' as const, storageId: undefined },
      { state: 'kept' as const, messageId: undefined },
      { state: 'kept' as const, parentId: undefined },
    ]) {
      await t.run((ctx) =>
        ctx.db.patch(first.imageId, {
          state: 'kept',
          storageId: first.storageId,
          messageId: message._id,
          parentId: message.ticketId,
        }),
      );
      await t.run((ctx) => ctx.db.patch(first.imageId, patch));
      expect((await refusal(del(mod, first.imageId))).code).toBe('support_image_gone');
    }
    // Kept, but its message no longer names it, or names another file for it.
    const whole = {
      state: 'kept' as const,
      storageId: first.storageId,
      messageId: message._id,
      parentId: message.ticketId,
    };
    await t.run((ctx) => ctx.db.patch(first.imageId, whole));
    expect(await t.run((ctx) => keptImageOf(ctx, first.imageId))).toMatchObject({
      ticketId: message.ticketId,
    });
    const images = message.images ?? [];
    await t.run((ctx) => ctx.db.patch(message._id, { images: images.slice(1) }));
    expect((await refusal(del(mod, first.imageId))).code).toBe('support_image_gone');
    await t.run((ctx) => ctx.db.patch(message._id, { images: undefined }));
    expect((await refusal(del(mod, first.imageId))).code).toBe('support_image_gone');
    await t.run((ctx) =>
      ctx.db.patch(message._id, {
        images: images.map((i, n) =>
          n === 0 ? { ...i, storageId: images[1]?.storageId } : i,
        ) as never,
      }),
    );
    expect((await refusal(del(mod, first.imageId))).code).toBe('support_image_gone');
    // On another ticket than its row says.
    await t.run((ctx) => ctx.db.patch(message._id, { images }));
    const otherTicket = await t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'x',
        status: 'open',
        createdAt: NOW,
      }),
    );
    await t.run((ctx) => ctx.db.patch(first.imageId, { parentId: otherTicket }));
    expect((await refusal(del(mod, first.imageId))).code).toBe('support_image_gone');
    expect(await audits(t)).toEqual([]);
    expect(await files(t)).toHaveLength(2);
  });

  test('a skater, or nobody signed in, is refused before anything is read', async () => {
    const { t, first } = await keptTwo();
    await expect(del(t.withIdentity({ subject: 'user_member' }), first.imageId)).rejects.toThrow(
      'Requires moderator role',
    );
    await expect(del(t, first.imageId)).rejects.toThrow();
    expect(await files(t)).toHaveLength(2);
  });

  test('ten slots still: five kept and five listed, one deleted — four kept, six listed', async () => {
    const t = await world();
    await person(t, 'user_mod', 'moderator');
    for (const n of [1, 2, 3, 4, 5]) imageState.answers.set(`a${n}`, [ok(png(3 + n, 3))]);
    await emailIn(t, 'e1', [
      ...[1, 2, 3, 4, 5].map((n) => att(`a${n}`, `p${n}.png`)),
      ...[1, 2, 3, 4, 5].map((n) => att(`d${n}`, `d${n}.pdf`, 'application/pdf')),
    ]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    expect(message.images).toHaveLength(5);
    expect(message.attachmentsDropped).toHaveLength(5);
    await del(t.withIdentity({ subject: 'user_mod' }), message.images?.[2]?.imageId as never);
    const after = await onlyMessage(t);
    expect(after.images?.map((i) => i.name)).toEqual(['p1.png', 'p2.png', 'p4.png', 'p5.png']);
    expect(after.attachmentsDropped).toHaveLength(6);
    expect((after.images?.length ?? 0) + (after.attachmentsDropped?.length ?? 0)).toBe(
      MAX_DROPPED_ATTACHMENTS,
    );
    expect(after.attachmentsDropped?.at(-1)).toMatchObject({ filename: 'p3.png', why: 'removed' });
  });

  test('its own part costs what it says, and runs on a message at its worst under the real limits', async () => {
    expect(IMAGE_DELETE_COST).toBe(164_949);
    expect(IMAGE_DELETE_COST).toBeLessThan(TX_BUDGET / 50);
    const { t, message, first, mod } = await keptTwo();
    // The message at its heaviest: its body at the cap, and the rest of its ten slots listed at theirs.
    const heavy = (n: number) => '€'.repeat(n);
    await t.run((ctx) =>
      ctx.db.patch(message._id, {
        body: heavy(MAX_INBOUND_BODY_LENGTH),
        attachmentsDropped: Array.from({ length: MAX_DROPPED_ATTACHMENTS - 2 }, () => ({
          filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
          contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
          size: Number.MAX_SAFE_INTEGER,
          why: 'storageFull' as const,
        })),
      }),
    );
    await del(mod, first.imageId);
    const after = await onlyMessage(t);
    expect(after.attachmentsDropped).toHaveLength(MAX_DROPPED_ATTACHMENTS - 1);
    expect(getDocumentSize(after)).toBeLessThanOrEqual(ROW_MAX.supportMessage);
  });
});

// ── The rules' edges ────────────────────────────────────────────────────────────────────────────

describe('each rule at its edges', () => {
  test('a row’s message and parent are typed ids: another table’s is refused by the schema and by each step’s arguments', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const [row] = await imageRows(t);
    const profileId = await t.run((ctx) => ctx.db.query('profiles').first());
    const other = profileId?._id as unknown as Id<'supportMessages'>;
    await expect(
      t.run((ctx) => ctx.db.patch(row?._id as Id<'emailImages'>, { messageId: other })),
    ).rejects.toThrow();
    await expect(
      t.run((ctx) =>
        ctx.db.patch(row?._id as Id<'emailImages'>, {
          parentId: message._id as unknown as Id<'supportTickets'>,
        }),
      ),
    ).rejects.toThrow();
    for (const call of [
      () =>
        t.mutation(internal.emailImages.claim, { lane: 'support', messageId: other, after: -1 }),
      () => t.mutation(internal.emailImages.watch, { lane: 'support', messageId: other, round: 1 }),
      () => t.action(internal.emailImagesKeep.keep, { lane: 'support', messageId: other }),
    ]) {
      await expect(call()).rejects.toThrow(/Validator|validator|does not match/);
    }
  });

  test('which failures are listed now, and which are tried again', () => {
    // Every error the fetch can return, each to its answer: a table the type holds whole, so an
    // error the fetch adds fails to compile here until it is given one.
    const byError: Record<AttachmentFetchError['error'], ImageNotKeptReason | null> = {
      tooLarge: 'tooLarge',
      badId: 'notFetched',
      badUrl: 'notFetched',
      unconfigured: 'notFetched',
      notFound: null,
      rateLimited: null,
      http: null,
      network: null,
      malformed: null,
    };
    for (const [error, why] of Object.entries(byError)) {
      expect(whyOfFetch(error as AttachmentFetchError['error']), error).toBe(why);
    }
    // Every refusal core's cleaner can return, each to its reason: none falls into a default.
    const byRefusal: Record<ImageCleanRefusal, ImageNotKeptReason> = {
      tooLarge: 'tooLarge',
      notAnImage: 'notImage',
      unsupported: 'notImage',
      malformed: 'notCleaned',
      croppedContent: 'notCleaned',
      notProven: 'notCleaned',
    };
    expect(Object.keys(byRefusal).sort()).toEqual([...IMAGE_CLEAN_REFUSALS].sort());
    for (const why of IMAGE_CLEAN_REFUSALS) expect(whyOfClean(why)).toBe(byRefusal[why]);
  });

  test('an orientation is 1 to 8, anything else upright as stored; 5 to 8 swap the shown size', () => {
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) expect(orientationOf(o)).toBe(o);
    for (const o of [undefined, 0, 9, -1, 2.5, Number.NaN]) expect(orientationOf(o)).toBe(1);
    for (const o of [1, 2, 3, 4, undefined, 0, 9]) {
      expect(shownSize(40, 30, o)).toEqual({ width: 40, height: 30 });
    }
    for (const o of [5, 6, 7, 8]) expect(shownSize(40, 30, o)).toEqual({ width: 30, height: 40 });
  });

  test('the wait between two tries is a real timer', async () => {
    const real = await vi.importActual<typeof import('./lib/emailImages')>('./lib/emailImages');
    let done = false;
    const wait = real.waitBetweenTries(FETCH_RETRY_WAIT_MS).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(FETCH_RETRY_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(done).toBe(true);
  });

  test('the watch’s last round lists what is still pending; a row without its email is not fetched', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    const message = await onlyMessage(t);
    // The last round: nothing more is scheduled, both are listed.
    vi.setSystemTime(NOW + IMAGE_START_GRACE_MS + MIN);
    expect(
      await t.run((ctx) =>
        watchImages(ctx, SUPPORT_IMAGE_LANE, message._id, IMAGE_WATCH_ROUNDS, Date.now()),
      ),
    ).toBe('gaveUp');
    expect((await imageRows(t)).map((r) => r.why)).toEqual(['notFetched', 'notFetched']);

    await emailIn(t, 'e2', [att('a3', 'c.png')], { from: 'Kit <kit@example.test>' });
    const row = (await imageRows(t)).find((r) => r.emailId === 'e2') as Doc<'emailImages'>;
    await t.run((ctx) => ctx.db.patch(row._id, { attachmentId: undefined }));
    expect(
      await t.run((ctx) =>
        claimImage(ctx, SUPPORT_IMAGE_LANE, row.messageId as Id<'supportMessages'>, -1, Date.now()),
      ),
    ).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(row._id)))?.why).toBe('notFetched');
    // A message that's gone has nothing to claim.
    await t.run((ctx) => ctx.db.delete(row.messageId as Id<'supportMessages'>));
    expect(
      await t.run((ctx) =>
        claimImage(ctx, SUPPORT_IMAGE_LANE, row.messageId as Id<'supportMessages'>, -1, Date.now()),
      ),
    ).toBeNull();
  });

  test('a row settled after its message went, and a dead tombstone reconciled, leave nothing', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const row = (await imageRows(t))[0] as Doc<'emailImages'>;
    await t.run((ctx) => ctx.db.delete(row.messageId as Id<'supportMessages'>));
    await t.run(async (ctx) => {
      await settleNotKept(
        ctx,
        SUPPORT_IMAGE_LANE,
        (await ctx.db.get(row._id)) as Doc<'emailImages'>,
        'notFetched',
      );
    });
    expect((await t.run((ctx) => ctx.db.get(row._id)))?.state).toBe('notKept');

    const tomb = await t.run((ctx) =>
      ctx.db.insert('emailImages', {
        lane: 'support',
        ordinal: 0,
        state: 'storing',
        createdAt: NOW,
        runs: 1,
        claimedAt: NOW,
        erased: true,
      }),
    );
    const reconcile = (now: number) =>
      t.run(async (ctx) =>
        reconcileDead(ctx, SUPPORT_IMAGE_LANE, (await ctx.db.get(tomb)) as Doc<'emailImages'>, now),
      );
    // Still alive, then dead: a tombstone reconciled is deleted.
    expect(await reconcile(NOW)).toBe('waiting');
    const later = NOW + ACTION_LIFETIME_MS + MIN;
    expect(await reconcile(later)).toBe('done');
    expect(await t.run((ctx) => ctx.db.get(tomb))).toBeNull();
    // A row that isn't storing has nothing to reconcile.
    const kept = (await imageRows(t))[0] as Doc<'emailImages'>;
    expect(await t.run((ctx) => reconcileDead(ctx, SUPPORT_IMAGE_LANE, kept, later))).toBe(
      'waiting',
    );
  });

  test('only an email has images to erase', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    await t.run((ctx) => eraseImagesOf(ctx, { ...message, kind: 'note' }, NOW));
    expect(await imageRows(t)).toHaveLength(1);
  });

  test('the route serves a row only while its ticket, its message and the message’s list all name it', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    const image = message.images?.[0] as NonNullable<typeof message.images>[number];
    const serve = () => t.run((ctx) => imageToServe(ctx, emailImageLanes, image.imageId));
    expect(await serve()).toMatchObject({ storageId: image.storageId, type: 'png' });
    const row = (await t.run((ctx) => ctx.db.get(image.imageId))) as Doc<'emailImages'>;
    const restore = () => t.run((ctx) => ctx.db.replace(row._id, stripSystem(row)));
    const edits: ((ctx: Parameters<Parameters<T['run']>[0]>[0]) => Promise<unknown>)[] = [
      (ctx) => ctx.db.patch(row._id, { storageId: undefined }),
      (ctx) => ctx.db.patch(row._id, { parentId: undefined }),
      (ctx) => ctx.db.patch(message._id, { images: [] }),
      async (ctx) => {
        const elsewhere = await ctx.storage.store(new Blob(['x']));
        await ctx.db.patch(message._id, { images: [{ ...image, storageId: elsewhere }] });
      },
      async (ctx) => {
        const other = await ctx.db.insert('supportTickets', {
          category: 'other',
          body: 'x',
          status: 'open',
          createdAt: NOW,
        });
        await ctx.db.patch(row._id, { parentId: other });
      },
    ];
    for (const edit of edits) {
      await t.run(edit);
      expect(await serve()).toBeNull();
      await restore();
      await t.run((ctx) => ctx.db.patch(message._id, { images: message.images }));
    }
    expect(await serve()).not.toBeNull();
    await t.run((ctx) => ctx.db.delete(message.ticketId));
    expect(await serve()).toBeNull();
    await t.run((ctx) => ctx.db.delete(row._id));
    expect(await serve()).toBeNull();
  });
});

// ── The room for kept images ────────────────────────────────────────────────────────────────────

/** The total as if `bytes` were already kept (through its one writer). */
const fillTo = (t: T, bytes: number) => t.run((ctx) => countKept(ctx, 'support', bytes));

describe('the room for kept images: one total, counted exactly, never past the ceiling', () => {
  test('each kept file adds its own size; the erase takes it off once the file is gone', async () => {
    const t = await world();
    for (const n of [1, 2, 3]) imageState.answers.set(`a${n}`, [ok(png(4 * n, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png'), att('a3', 'c.png')]);
    await runDue(t, NOW);
    const stored = await files(t);
    const sum = stored.reduce((n, f) => n + f.size, 0);
    expect(await totals(t)).toEqual({ bytes: sum, count: 3 });
    // The bytes on the row and the message are the stored file's own.
    const message = await onlyMessage(t);
    for (const image of message.images ?? []) {
      expect(image.bytes).toBe(stored.find((f) => f._id === image.storageId)?.size);
    }
    await t.run((ctx) => eraseTicketsOf(ctx, 'user_sam', 50, [SAM]));
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
  });

  test('past the room at attach: no room left, the file let go, and staff told once a day', async () => {
    const t = await world();
    await fillTo(t, SUPPORT_IMAGE_BYTES_MAX - 10);
    imageState.answers.set('a1', [ok(png(4, 4))]);
    imageState.answers.set('a2', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    await runDue(t, NOW);
    // Room by the claim's check (under the ceiling), none for the bytes: both fetched, neither kept.
    expect(imageState.calls).toEqual(['a1', 'a2']);
    const message = await onlyMessage(t);
    expect(message.attachmentsDropped?.map((a) => a.why)).toEqual(['storageFull', 'storageFull']);
    expect(SUPPORT_NOT_KEPT_WORDS.storageFull).toBe('No room left to keep it');
    expect(await files(t)).toEqual([]);
    expect(await totals(t)).toEqual({ bytes: SUPPORT_IMAGE_BYTES_MAX - 10, count: 1 });
    // Sent as the console's staff email: its own frame, sent and logged under its kind.
    expect(await imageAlerts(t, 'supportImagesFull')).toEqual([
      { kind: 'supportImagesFull', hud: STORAGE_FULL_ALERT },
    ]);
    expect(STORAGE_FULL_ALERT).toEqual({
      subject: 'Support has no room left for emailed images',
      channel: 'SUPPORT · IMAGES',
      meta: ['ONCE A DAY'],
      title: 'Support has no room left for emailed images',
      blocks: [
        {
          kind: 'lede',
          text: 'The space set aside for images people email to support is full, so any more that come in are listed on their emails without being kept. They’re kept again once older tickets are erased or the limit is raised.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'Any not kept', value: 'With the mail provider for up to 30 days' },
            { label: 'More today', value: 'This is the only email about it today' },
          ],
        },
        { kind: 'quote', label: RAISE_LABEL, text: SUPPORT_ROOM_PROMPT },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
    });
    expect(await staffMailOf(t, 'supportImagesFull')).toEqual({
      logged: 1,
      frames: [{ subject: STORAGE_FULL_ALERT.subject, channel: 'SUPPORT · IMAGES' }],
    });
  });

  test('at the real ceiling, 5 GiB: a file that lands on it exactly is kept, one byte more is not', async () => {
    // The counter seeded straight to the edge (storing 5 GiB of files is no test); the files are real.
    const sized = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(sized, 'e1', [att('a1', 'a.png')]);
    await runDue(sized, NOW);
    const size = (await totals(sized)).bytes;
    expect(size).toBeGreaterThan(0);
    expect(SUPPORT_IMAGE_BYTES_MAX).toBe(5 * 1024 ** 3);

    const exact = await world();
    await fillTo(exact, SUPPORT_IMAGE_BYTES_MAX - size);
    imageState.calls.length = 0;
    imageState.answers.set('a2', [ok(png(4, 4))]);
    await emailIn(exact, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    await runDue(exact, NOW);
    expect(imageState.calls).toEqual(['a1']);
    // The first lands on the ceiling exactly and is kept; then it is reached, so the second is
    // listed without a fetch.
    expect(await totals(exact)).toEqual({ bytes: SUPPORT_IMAGE_BYTES_MAX, count: 2 });
    expect((await onlyMessage(exact)).images).toHaveLength(1);
    expect((await imageRows(exact)).map((r) => r.why)).toEqual([undefined, 'storageFull']);

    const over = await world();
    await fillTo(over, SUPPORT_IMAGE_BYTES_MAX - size + 1);
    await emailIn(over, 'e1', [att('a1', 'a.png')]);
    await runDue(over, NOW);
    expect((await imageRows(over))[0]?.why).toBe('storageFull');
    expect(await totals(over)).toEqual({ bytes: SUPPORT_IMAGE_BYTES_MAX - size + 1, count: 1 });
    expect(await files(over)).toEqual([]);
  });

  test('already full at the claim: listed without a fetch', async () => {
    const t = await world();
    await fillTo(t, SUPPORT_IMAGE_BYTES_MAX);
    imageState.answers.set('a1', [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    expect(imageState.calls).toEqual([]);
    expect((await imageRows(t))[0]?.why).toBe('storageFull');
    expect(await imageAlerts(t, 'supportImagesFull')).toHaveLength(1);
  });

  test('its alert has a throttle of its own: a day-cap alert earlier that day doesn’t swallow it', async () => {
    const t = await world();
    const earlier = await keptBefore(t, IMAGES_PER_DAY, 'others@example.test');
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    expect(await imageAlerts(t)).toHaveLength(1);
    // The day's pressure gone, the room used up: its own email, the same day.
    await t.run(async (ctx) => {
      for (const r of await ctx.db
        .query('emailImages')
        .withIndex('by_lane_message', (q) => q.eq('lane', 'support').eq('messageId', earlier))
        .collect())
        await ctx.db.delete(r._id);
    });
    await fillTo(t, SUPPORT_IMAGE_BYTES_MAX);
    await emailIn(t, 'e2', [att('a2', 'b.png')], { from: 'Kit <kit@example.test>' });
    await emailIn(t, 'e3', [att('a3', 'c.png')], { from: 'Lou <lou@example.test>' });
    await runDue(t, NOW);
    expect(await imageAlerts(t)).toHaveLength(1);
    expect(await imageAlerts(t, 'supportImagesFull')).toHaveLength(1);
  });

  test('the total is held at zero, and says so, rather than go below it', async () => {
    const t = await world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.run((ctx) => uncountDeleted(ctx, 'support', 0, 0));
    expect(await t.run((ctx) => ctx.db.query('emailImageTotals').collect())).toEqual([]);
    await t.run((ctx) => uncountDeleted(ctx, 'support', 5, 1));
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
    await fillTo(t, 10);
    await t.run((ctx) => uncountDeleted(ctx, 'support', 11, 1));
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
    await fillTo(t, 10);
    await t.run((ctx) => uncountDeleted(ctx, 'support', 4, 2));
    expect(await totals(t)).toEqual({ bytes: 6, count: 0 });
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      'support images: the kept total would go below zero; held at zero',
      'support images: the kept total would go below zero; held at zero',
      'support images: the kept total would go below zero; held at zero',
    ]);
    // One row, whatever happened.
    expect(await t.run((ctx) => ctx.db.query('emailImageTotals').collect())).toHaveLength(1);
  });

  test('a claim and an attach read inside a transaction’s budget at their worst', () => {
    expect(DAY_CAP_READ).toBe(198_338);
    expect(CLAIM_READ_MAX).toBe(1_522_631);
    expect(ATTACH_READ_MAX).toBe(372_503);
    expect(Math.max(CLAIM_READ_MAX, ATTACH_READ_MAX)).toBeLessThan(TX_BUDGET);
  });
});

// ── Every lane's costs, and support's claim and attach at their worst ─────────────────────────────

describe('every lane fits a transaction, and support’s claim and attach run at their worst under the real limits', () => {
  test('each binding of the real registry: its claim, attach, erase, delete and sweep rows, by support’s margins', () => {
    const bindings = emailImageLanes.all();
    expect(bindings.length).toBeGreaterThan(0);
    for (const binding of bindings) {
      const lane = binding.lane;
      // A claim and an attach inside a transaction's budget.
      expect(claimReadMaxOf(binding), lane).toBeLessThan(TX_BUDGET);
      expect(attachReadMaxOf(binding), lane).toBeLessThan(TX_BUDGET);
      // Twenty messages' erases inside half of one (support's erase budget is that half).
      const erase = imageEraseCostOf(binding);
      expect(20 * erase.bytes, lane).toBeLessThan(TX_BUDGET / 2);
      expect(20 * erase.calls, lane).toBeLessThanOrEqual(TX_CALLS / 2);
      expect(20 * erase.docs, lane).toBeLessThanOrEqual(TX_DOCS / 2);
      // A staff delete's own part, a fiftieth of one.
      expect(imageDeleteCostOf(binding), lane).toBeLessThan(TX_BUDGET / 50);
      // A full page of each of the sweep's kinds fits a fresh pass on its own, row reads included,
      // swept with this lane alone or beside every other.
      for (const lanes of [{ of: () => binding, all: () => [binding] }, emailImageLanes]) {
        const costs = sweepCostsOf(lanes);
        const pages = [
          [SWEEP_PAGE, costs.reconcile],
          [SWEEP_PAGE, costs.settle],
          [SWEEP_PAGE, costs.doomed],
          [DRIFT_PAGE, costs.drift],
        ] as const;
        for (const [n, cost] of pages) {
          expect(n * (ROW_MAX.emailImage + cost.bytes), lane).toBeLessThan(TX_BUDGET);
          expect(1 + n * cost.calls, lane).toBeLessThanOrEqual(TX_CALLS);
          expect(n * (1 + cost.docs), lane).toBeLessThanOrEqual(TX_DOCS);
        }
      }
    }
  });

  /** Text at its cap, three bytes a character. */
  const heavy = (n: number) => '€'.repeat(n);
  /** A support message at its heaviest, and a full day of the heaviest kept rows from one sender. */
  async function atWorst(t: T) {
    const from = `${'x'.repeat(MAX_EMAIL_ADDRESS_LENGTH - '@example.test'.length)}@example.test`;
    return t.run(async (ctx) => {
      const ticketId = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'worst',
        status: 'open',
        createdAt: NOW,
      });
      const messageId = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: heavy(MAX_INBOUND_BODY_LENGTH),
        createdAt: NOW,
        imagesPending: MAX_KEPT_IMAGES,
        attachmentsDropped: Array.from(
          { length: MAX_DROPPED_ATTACHMENTS - MAX_KEPT_IMAGES },
          () => ({
            filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
            contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
            size: Number.MAX_SAFE_INTEGER,
            why: 'storageFull' as const,
          }),
        ),
      });
      const row = (ordinal: number) => ({
        lane: 'support' as const,
        messageId,
        parentId: ticketId,
        ordinal,
        createdAt: Date.now(),
        runs: 0,
        emailId: 'e'.repeat(128),
        attachmentId: 'a'.repeat(128),
        fromEmail: from,
        filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
        contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
        size: Number.MAX_SAFE_INTEGER,
      });
      for (let i = 0; i < MAX_KEPT_IMAGES; i++) {
        await ctx.db.insert('emailImages', { ...row(i), state: 'pending' });
      }
      // The day full past both caps: everyone's read and this sender's each come back one past.
      const day = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'earlier',
        createdAt: NOW,
      });
      for (let i = 0; i <= IMAGES_PER_DAY; i++) {
        await ctx.db.insert('emailImages', {
          ...row(i % MAX_KEPT_IMAGES),
          messageId: day,
          state: 'kept',
          runs: 1,
          keptAt: Date.now() - 1,
          bytes: 1,
        });
      }
      return { messageId };
    });
  }

  test('a claim at its worst: a heaviest message, its five rows at their caps, the day full', async () => {
    const t = await world();
    const { messageId } = await atWorst(t);
    // All five listed `dayFull` in the one claim, each reading the day's caps whole.
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId,
      after: -1,
    });
    expect(claim).toBeNull();
    const rows = (await imageRows(t)).filter((r) => r.messageId === messageId);
    expect(rows.map((r) => r.why)).toEqual(Array(MAX_KEPT_IMAGES).fill('dayFull'));
    const message = (await t.run((ctx) => ctx.db.get(messageId))) as Doc<'supportMessages'>;
    expect(message.attachmentsDropped).toHaveLength(MAX_DROPPED_ATTACHMENTS);
    expect(message.imagesPending).toBeUndefined();
    // The message it wrote back, near the most a message can be (the rest is a sender's address,
    // its own id and the slack).
    expect(getDocumentSize(message)).toBeLessThanOrEqual(ROW_MAX.supportMessage);
    expect(getDocumentSize(message)).toBeGreaterThan(ROW_MAX.supportMessage * 0.85);
  });

  test('an attach at its worst: a heaviest message, the day full when its file arrives', async () => {
    const t = await world();
    const { messageId } = await atWorst(t);
    // Claimed while the day had room (the claim's check behind it), then the day filled.
    const imageId = (await imageRows(t)).find((r) => r.messageId === messageId)
      ?._id as Id<'emailImages'>;
    const claimedAt = Date.now();
    await t.run((ctx) =>
      ctx.db.patch(imageId, { state: 'storing', claimedAt, scanFrom: claimedAt, runs: 1 }),
    );
    const bytes = png(4, 4);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([bytes], { type: imageContentType('png', imageId) })),
    );
    const out = await t.mutation(internal.emailImages.attach, {
      lane: 'support',
      imageId,
      claimedAt,
      storageId,
      type: 'png',
      bytes: bytes.length,
      width: 4,
      height: 4,
    });
    expect(out).toBe('dayFull');
    expect((await files(t)).map((f) => f._id)).not.toContain(storageId);
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
  });
});

// ── The day cap's alert ─────────────────────────────────────────────────────────────────────────

describe('the day cap tells staff only when it is true for everyone', () => {
  test('everyone’s count: listed, and one email a New York day, in words that are true', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY, 'others@example.test');
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await emailIn(t, 'e2', [att('a2', 'b.png')], { from: 'Kit <kit@example.test>' });
    await runDue(t, NOW);
    expect((await imageRows(t)).filter((r) => r.why === 'dayFull')).toHaveLength(2);
    expect(await imageAlerts(t)).toEqual([{ kind: 'supportImagesCapped', hud: DAY_FULL_ALERT }]);
    expect(DAY_FULL_ALERT).toEqual({
      subject: 'Support isn’t keeping new emailed images today',
      channel: 'SUPPORT · IMAGES',
      meta: ['ONCE A DAY'],
      title: 'Support isn’t keeping new emailed images today',
      blocks: [
        {
          kind: 'lede',
          text: 'Support has kept all the emailed images it takes in a day, so any more that come in are listed on their emails without being kept. They’re kept again once the day’s count drops.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'Any not kept', value: 'With the mail provider for up to 30 days' },
            { label: 'More today', value: 'This is the only email about it today' },
          ],
        },
        { kind: 'quote', label: RAISE_LABEL, text: SUPPORT_DAY_CAP_PROMPT },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
    });
    expect(INBOUND_LEDGER_KEEP_DAYS).toBe(30);
    expect(await staffMailOf(t, 'supportImagesCapped')).toEqual({
      logged: 1,
      frames: [{ subject: DAY_FULL_ALERT.subject, channel: 'SUPPORT · IMAGES' }],
    });
    // The next New York day, a cap reached again is told again.
    const tomorrow = NOW + IMAGE_DAY_MS;
    vi.setSystemTime(tomorrow);
    await keptBefore(t, IMAGES_PER_DAY, 'others@example.test', 1000, tomorrow);
    await emailIn(t, 'e3', [att('a3', 'c.png')], { from: 'Lou <lou@example.test>' });
    await runDue(t, tomorrow);
    expect(await imageAlerts(t)).toHaveLength(2);
  });

  test('everyone’s bytes, at the attach: listed, and staff told', async () => {
    const t = await world();
    await keptBefore(t, 2, 'others@example.test', IMAGE_BYTES_PER_DAY / 2 - 10);
    imageState.answers.set('a1', [ok(png(40, 40))]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    expect((await imageRows(t)).find((r) => r.emailId === 'e1')?.why).toBe('dayFull');
    expect(await imageAlerts(t)).toHaveLength(1);
  });

  test('which cap binds: everyone’s before one sender’s', async () => {
    const t = await world();
    const at = (from?: string, bytes = 0) =>
      t.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, from, Date.now(), bytes));
    expect(await at(SAM)).toBeNull();
    await keptBefore(t, IMAGES_PER_SENDER_DAY, SAM);
    expect(await at(SAM)).toBe('sender');
    expect(await at('kit@example.test')).toBeNull();
    expect(await at(undefined)).toBeNull();
    await keptBefore(t, IMAGES_PER_DAY - IMAGES_PER_SENDER_DAY, 'others@example.test');
    expect(await at(SAM)).toBe('count');
    const u = await world();
    await keptBefore(u, 1, 'others@example.test', IMAGE_BYTES_PER_DAY);
    expect(await u.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, SAM, Date.now(), 0))).toBe(
      'bytes',
    );
    expect(await u.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, SAM, Date.now(), 1))).toBe(
      'bytes',
    );
  });
});

// ── A shared cap filled, or refused for ─────────────────────────────────────────────────────────

/** The stored size of a `png(w, h)` once kept (cleaned), from a world of its own. */
async function keptSize(w = 4, h = 4): Promise<number> {
  const sized = await world();
  imageState.answers.set('a1', [ok(png(w, h))]);
  await emailIn(sized, 'e1', [att('a1', 'a.png')]);
  await runDue(sized, NOW);
  imageState.calls.length = 0;
  imageState.answers.clear();
  return (await totals(sized)).bytes;
}

const SENDERS_IN_TURN = [
  'Sam <sam@example.test>',
  'Kit <kit@example.test>',
  'Lou <lou@example.test>',
  'Max <max@example.test>',
];

/**
 * Emails of one image each, run in turn (`big` a `png(40, 40)`, else a `png(4, 4)`), each from the
 * given sender or the next of four: each image's reason, and after each run the day-cap and room
 * alerts so far.
 */
async function inTurn(t: T, images: { big?: boolean; from?: string }[]) {
  const { whys, counts } = await alertsInTurn(t, images, {
    day: 'supportImagesCapped',
    room: 'supportImagesFull',
  });
  return { whys, ...counts };
}

/**
 * {@link inTurn}, counting the staff emails of the given kinds after each run; the emails' ids start
 * past `from` (so a test can run more in turn later), and each runs at `at`.
 */
async function alertsInTurn<K extends string>(
  t: T,
  images: { big?: boolean; from?: string }[],
  kinds: Record<K, string>,
  opts: { from?: number; at?: number } = {},
) {
  const base = opts.from ?? 0;
  const counts = Object.fromEntries(Object.keys(kinds).map((k) => [k, [] as number[]])) as Record<
    K,
    number[]
  >;
  for (const [i, image] of images.entries()) {
    const n = base + i + 1;
    imageState.answers.set(`a${n}`, [ok(image.big ? png(40, 40) : png(4, 4))]);
    await emailIn(t, `e${n}`, [att(`a${n}`, 'a.png')], {
      from: image.from ?? (SENDERS_IN_TURN[i % SENDERS_IN_TURN.length] as string),
    });
    await runDue(t, opts.at ?? NOW);
    for (const k of Object.keys(kinds) as K[]) {
      counts[k].push((await imageAlerts(t, kinds[k])).length);
    }
  }
  const rows = await imageRows(t);
  const whys = images.map((_, i) => rows.find((r) => r.emailId === `e${base + i + 1}`)?.why);
  return { whys, counts };
}

describe('staff hear once a day when a kept image fills a shared cap or one is refused for it, whichever is first', () => {
  test('everyone’s count: the 49th tells no one, the 50th fills it and staff are told; the next two add nothing', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 2, 'others@example.test');
    expect(await inTurn(t, [{}, {}, {}, {}])).toEqual({
      whys: [undefined, undefined, 'dayFull', 'dayFull'],
      day: [0, 1, 1, 1],
      room: [0, 0, 0, 0],
    });
  });

  test('everyone’s bytes: a file landing on the day’s bytes to the byte tells staff; one short of it does not', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, 1, 'others@example.test', IMAGE_BYTES_PER_DAY - 2 * size);
    expect(await inTurn(t, [{}, {}, {}])).toEqual({
      whys: [undefined, undefined, 'dayFull'],
      day: [0, 1, 1],
      room: [0, 0, 0],
    });
  });

  test('the room: a file landing on the ceiling to the byte tells staff; the next is listed `storageFull`, no second email', async () => {
    const size = await keptSize();
    const t = await world();
    await fillTo(t, SUPPORT_IMAGE_BYTES_MAX - 2 * size);
    expect(await inTurn(t, [{}, {}, {}])).toEqual({
      whys: [undefined, undefined, 'storageFull'],
      day: [0, 0, 0],
      room: [0, 1, 1],
    });
    expect(await totals(t)).toEqual({ bytes: SUPPORT_IMAGE_BYTES_MAX, count: 3 });
  });

  test('a refusal first: a file the day’s bytes can’t take tells staff, and the count filled later that day adds nothing', async () => {
    const small = await keptSize();
    const big = await keptSize(40, 40);
    expect(big).toBeGreaterThan(2 * small + 1);
    const t = await world();
    // 48 kept, with room for two small files and a byte: not the big one.
    await keptBefore(t, IMAGES_PER_DAY - 3, 'others@example.test');
    await keptBefore(
      t,
      1,
      'more@example.test',
      IMAGE_BYTES_PER_DAY - (IMAGES_PER_DAY - 3) * 1000 - (2 * small + 1),
    );
    expect(await inTurn(t, [{ big: true }, {}, {}, {}])).toEqual({
      whys: ['dayFull', undefined, undefined, 'dayFull'],
      day: [1, 1, 1, 1],
      room: [0, 0, 0, 0],
    });
  });

  test('one image filling the count, the day’s bytes and the room at once: one email of each kind', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 2, 'others@example.test');
    await keptBefore(
      t,
      1,
      'more@example.test',
      IMAGE_BYTES_PER_DAY - (IMAGES_PER_DAY - 2) * 1000 - size,
    );
    await fillTo(t, SUPPORT_IMAGE_BYTES_MAX - size);
    expect(await inTurn(t, [{}, {}])).toEqual({
      whys: [undefined, 'storageFull'],
      day: [1, 1],
      room: [1, 1],
    });
  });

  test('one sender’s cap, filled and then refused for: no one told', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_SENDER_DAY - 1, SAM);
    expect(await inTurn(t, [{ from: `Sam <${SAM}>` }, { from: `Sam <${SAM}>` }])).toEqual({
      whys: [undefined, 'dayFull'],
      day: [0, 0],
      room: [0, 0],
    });
  });

  test('an attach that fills a cap and then fails tells no one: the alert goes with its transaction', async () => {
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 1, 'others@example.test');
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = (await t.run((ctx) => ctx.db.query('supportMessages').collect())).find(
      (m) => m.fromEmail === SAM,
    ) as Doc<'supportMessages'>;
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    const imageId = claim?.imageId as Id<'emailImages'>;
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([png(4, 4)], { type: imageContentType('png', imageId) })),
    );
    const told: string[] = [];
    const failing: typeof emailImageLanes = {
      ...emailImageLanes,
      of: (lane) => {
        const real = emailImageLanes.of(lane);
        return {
          ...real,
          async onCapReached(ctx, cap) {
            await real.onCapReached(ctx, cap);
            told.push(cap);
            throw new Error('fails after the alert');
          },
        };
      },
    };
    const stored = {
      lane: 'support' as const,
      imageId,
      claimedAt: claim?.claimedAt as number,
      storageId,
      type: 'png' as const,
      bytes: 1,
      width: 4,
      height: 4,
    };
    await expect(t.run((ctx) => attachImage(ctx, failing, stored, NOW))).rejects.toThrow(
      'fails after the alert',
    );
    // It reached the lane, and nothing of it stands: no email, the row still held, nothing counted.
    expect(told).toEqual(['dayFull']);
    expect(await imageAlerts(t)).toEqual([]);
    expect((await imageRows(t)).find((r) => r._id === imageId)?.state).toBe('storing');
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
  });
});

// ── A shared cap near ───────────────────────────────────────────────────────────────────────────

/** The near alerts, and the full ones beside them, counted after each run. */
const NEAR_KINDS = {
  dayNear: 'supportImagesNearCap',
  day: 'supportImagesCapped',
  roomNear: 'supportImagesNearFull',
  room: 'supportImagesFull',
};
const nearInTurn = (
  t: T,
  images: { big?: boolean; from?: string }[],
  opts?: { from?: number; at?: number },
) => alertsInTurn(t, images, NEAR_KINDS, opts);

/** Three-quarters of each shared cap, rounded up, as core's `nearMarksOf` gives them. */
const DAY_COUNT_NEAR = 38;
const DAY_BYTES_NEAR = 75 * 1024 * 1024;
const ROOM_NEAR = 3_840 * 1024 * 1024;

describe('staff hear once a day when a kept image takes a shared cap across three-quarters', () => {
  test('everyone’s count: the 37th tells no one, the 38th is near, the 39th adds nothing', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, DAY_COUNT_NEAR - 2, 'others@example.test');
    const { whys, counts } = await nearInTurn(t, [{}, {}, {}]);
    expect(whys).toEqual([undefined, undefined, undefined]);
    expect(counts).toEqual({
      dayNear: [0, 1, 1],
      day: [0, 0, 0],
      roomNear: [0, 0, 0],
      room: [0, 0, 0],
    });
    // Built for this send: how full the day is, after the image that took it there.
    const bytes = (DAY_COUNT_NEAR - 2) * 1000 + 2 * size;
    expect(await imageAlerts(t, 'supportImagesNearCap')).toEqual([
      { kind: 'supportImagesNearCap', hud: dayNearAlertOf({ count: DAY_COUNT_NEAR, bytes }) },
    ]);
    expect(await staffMailOf(t, 'supportImagesNearCap')).toEqual({
      logged: 1,
      frames: [
        {
          subject: 'Support is close to the day’s limit on emailed images',
          channel: 'SUPPORT · IMAGES',
        },
      ],
    });
    // As read: how full, and the prompt in its own box under its label, every line of it quoted.
    const text = staffMailSent[0]?.text ?? '';
    expect(text).toContain('38 of 50 images, 0 of 100 MiB');
    expect(text).toContain(
      `TO RAISE THE LIMIT, PASTE THIS INTO A CODING ASSISTANT\n> ${SUPPORT_DAY_CAP_PROMPT}`,
    );
    expect(staffMailSent[0]?.html).toContain('to ___ images and ___ MiB');
  });

  test('the day-near email, word for word: still kept, what a fill does, how full, and the prompt', () => {
    expect(dayNearAlertOf({ count: 38, bytes: 79_691_776 })).toEqual({
      subject: 'Support is close to the day’s limit on emailed images',
      channel: 'SUPPORT · IMAGES',
      meta: ['ONCE A DAY'],
      title: 'Support is close to the day’s limit on emailed images',
      blocks: [
        {
          kind: 'lede',
          text: 'Emailed images are still being kept. Support is close to the most it keeps in a day. If it gets there, any more that come in are listed on their emails without being kept, until the day’s count drops.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'Kept in the last day', value: '38 of 50 images, 76 of 100 MiB' },
            { label: 'More today', value: 'Only one more, if it fills' },
          ],
        },
        { kind: 'quote', label: RAISE_LABEL, text: SUPPORT_DAY_CAP_PROMPT },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
    });
    // Rounded down, so a near cap never reads as full.
    const almost = dayNearAlertOf({ count: 49, bytes: IMAGE_BYTES_PER_DAY - 1 });
    expect(almost.blocks[1]).toMatchObject({
      rows: [{ value: '49 of 50 images, 99.9 of 100 MiB' }, {}],
    });
  });

  test('the room-near email, word for word', () => {
    expect(storageNearAlertOf(ROOM_NEAR)).toEqual({
      subject: 'Support’s room for emailed images is getting full',
      channel: 'SUPPORT · IMAGES',
      meta: ['ONCE A DAY'],
      title: 'Support’s room for emailed images is getting full',
      blocks: [
        {
          kind: 'lede',
          text: 'Emailed images are still being kept. The space set aside for images people email to support is getting full. If it fills, any more that come in are listed on their emails without being kept, until older tickets are erased or the limit is raised.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'Kept now', value: '3.7 of 5 GiB' },
            { label: 'More today', value: 'Only one more, if it fills' },
          ],
        },
        { kind: 'quote', label: RAISE_LABEL, text: SUPPORT_ROOM_PROMPT },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
    });
    expect(storageNearAlertOf(SUPPORT_IMAGE_BYTES_MAX - 1).blocks[1]).toMatchObject({
      rows: [{ value: '4.9 of 5 GiB' }, {}],
    });
  });

  test('everyone’s bytes: a file landing on the mark to the byte is near; one short of it is not, the next is', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, 1, 'others@example.test', DAY_BYTES_NEAR - size);
    expect((await nearInTurn(t, [{}, {}])).counts.dayNear).toEqual([1, 1]);
    const u = await world();
    await keptBefore(u, 1, 'others@example.test', DAY_BYTES_NEAR - size - 1);
    expect((await nearInTurn(u, [{}, {}])).counts).toEqual({
      dayNear: [0, 1],
      day: [0, 0],
      roomNear: [0, 0],
      room: [0, 0],
    });
  });

  test('the room: a file landing on the mark is near, one short is not, and past it nothing more', async () => {
    const size = await keptSize();
    const t = await world();
    await fillTo(t, ROOM_NEAR - size);
    expect((await nearInTurn(t, [{}, {}])).counts).toEqual({
      dayNear: [0, 0],
      day: [0, 0],
      roomNear: [1, 1],
      room: [0, 0],
    });
    expect(await imageAlerts(t, 'supportImagesNearFull')).toEqual([
      { kind: 'supportImagesNearFull', hud: storageNearAlertOf(ROOM_NEAR) },
    ]);
    const u = await world();
    await fillTo(u, ROOM_NEAR - size - 1);
    expect((await nearInTurn(u, [{}, {}])).counts.roomNear).toEqual([0, 1]);
  });

  test('the day’s count and bytes are one cap: near by one, the other crossing tells no one', async () => {
    const size = await keptSize();
    // Near by count (38), the bytes then crossing their mark: nothing.
    const t = await world();
    await keptBefore(t, DAY_COUNT_NEAR, 'others@example.test');
    await keptBefore(t, 1, 'more@example.test', DAY_BYTES_NEAR - size - DAY_COUNT_NEAR * 1000);
    expect((await nearInTurn(t, [{}])).counts.dayNear).toEqual([0]);
    // Near by bytes, the count then crossing 37 → 38: nothing.
    const u = await world();
    await keptBefore(u, DAY_COUNT_NEAR - 2, 'others@example.test');
    await keptBefore(u, 1, 'more@example.test', DAY_BYTES_NEAR);
    expect((await nearInTurn(u, [{}])).counts.dayNear).toEqual([0]);
    // Both below, both crossing on one image: told once.
    const v = await world();
    await keptBefore(v, DAY_COUNT_NEAR - 2, 'others@example.test');
    await keptBefore(
      v,
      1,
      'more@example.test',
      DAY_BYTES_NEAR - size - (DAY_COUNT_NEAR - 2) * 1000,
    );
    expect((await nearInTurn(v, [{}, {}])).counts.dayNear).toEqual([1, 1]);
  });

  test('a day already past the mark is never near again', async () => {
    const t = await world();
    await keptBefore(t, DAY_COUNT_NEAR, 'others@example.test', 2 * 1024 * 1024);
    await fillTo(t, ROOM_NEAR);
    expect((await nearInTurn(t, [{}, {}, {}])).counts).toEqual({
      dayNear: [0, 0, 0],
      day: [0, 0, 0],
      roomNear: [0, 0, 0],
      room: [0, 0, 0],
    });
  });

  test('a file that fills the count as it takes the day’s bytes across their mark: only the full email', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 2, 'others@example.test');
    await keptBefore(
      t,
      1,
      'more@example.test',
      DAY_BYTES_NEAR - (IMAGES_PER_DAY - 2) * 1000 - size,
    );
    expect((await nearInTurn(t, [{}])).counts).toEqual({
      dayNear: [0],
      day: [1],
      roomNear: [0],
      room: [0],
    });
  });

  test('a file that fills the day as it takes the room across its mark: each cap its own email', async () => {
    const size = await keptSize();
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 1, 'others@example.test');
    await fillTo(t, ROOM_NEAR - size);
    expect((await nearInTurn(t, [{}])).counts).toEqual({
      dayNear: [0],
      day: [1],
      roomNear: [1],
      room: [0],
    });
  });

  test('a file that crosses the mark and fills the cap at once tells the lane only of the fill', async () => {
    // A lane whose near mark is its cap (a share of one): the crossing and the fill are one file.
    const t = await world();
    await keptBefore(t, IMAGES_PER_DAY - 1, 'others@example.test');
    const heard: string[] = [];
    const lanes: typeof emailImageLanes = {
      ...emailImageLanes,
      of: (lane) => {
        const real = emailImageLanes.of(lane);
        return {
          ...real,
          caps: { ...real.caps, nearShare: 1 },
          async onCapReached(_ctx, cap) {
            heard.push(cap);
          },
          async onCapNear(_ctx, near) {
            heard.push(near.cap);
          },
        };
      },
    };
    const stored = await storedFor(t);
    expect(await t.run((ctx) => attachImage(ctx, lanes, stored, NOW))).toBe('kept');
    expect(heard).toEqual(['dayFull']);
  });

  test('near, then full, on one day: one email of each, never two of either', async () => {
    const t = await world();
    await keptBefore(t, DAY_COUNT_NEAR - 1, 'others@example.test');
    const near = await nearInTurn(t, [{}]);
    expect(near.counts.dayNear).toEqual([1]);
    // Up to one short of the cap, then the file that fills it and one refused for it.
    await keptBefore(t, IMAGES_PER_DAY - DAY_COUNT_NEAR - 1, 'later@example.test');
    const full = await nearInTurn(t, [{}, {}], { from: 1 });
    expect(full.whys).toEqual([undefined, 'dayFull']);
    expect(full.counts).toEqual({
      dayNear: [1, 1],
      day: [1, 1],
      roomNear: [0, 0],
      room: [0, 0],
    });
  });

  test('a day that drops below the mark and crosses it again is not told twice; the next day is told again', async () => {
    const t = await world();
    // Kept a day ago, a minute in: gone from the rolling day once a few minutes pass.
    await keptBefore(t, DAY_COUNT_NEAR - 1, 'others@example.test');
    expect((await nearInTurn(t, [{}])).counts.dayNear).toEqual([1]);
    // Later the same New York day: those have aged out, and 37 more take the day back to the mark.
    const later = NOW + 30 * MIN;
    expect(newYorkDate(later)).toBe(newYorkDate(NOW));
    vi.setSystemTime(later);
    await keptBefore(t, DAY_COUNT_NEAR - 2, 'others@example.test', 1000, later);
    const again = await nearInTurn(t, [{}], { from: 1, at: later });
    expect(again.whys).toEqual([undefined]);
    expect(again.counts.dayNear).toEqual([1]);
    const throttled = await t.run((ctx) =>
      ctx.db
        .query('dailyThrottle')
        .withIndex('by_key', (q) => q.eq('key', DAY_NEAR_ALERT_KEY))
        .unique(),
    );
    expect(throttled?.lastOn).toBe(newYorkDate(NOW));
    // The next New York day, once today's are out of the rolling day, a crossing is told again.
    const tomorrow = later + IMAGE_DAY_MS + 5 * MIN;
    expect(newYorkDate(tomorrow)).not.toBe(newYorkDate(NOW));
    vi.setSystemTime(tomorrow);
    await keptBefore(t, DAY_COUNT_NEAR - 1, 'others@example.test', 1000, tomorrow);
    const next = await nearInTurn(t, [{}], { from: 2, at: tomorrow });
    expect(next.counts.dayNear).toEqual([2]);
  });

  /**
   * A world whose day and room are each one kept image from their marks, with the given full
   * emails already sent on the given day; then that one image, kept. The near and full emails told.
   */
  async function crossingAfter(full: string[], on = newYorkDate(NOW)) {
    const t = await world();
    for (const key of full)
      await t.run((ctx) => ctx.db.insert('dailyThrottle', { key, lastOn: on }));
    await keptBefore(t, DAY_COUNT_NEAR - 1, 'others@example.test');
    const size = await keptSize();
    await fillTo(t, ROOM_NEAR - size);
    const { counts } = await nearInTurn(t, [{}]);
    const nearKeys = await t.run(async (ctx) =>
      (await ctx.db.query('dailyThrottle').collect())
        .map((r) => r.key)
        .filter((k) => k === DAY_NEAR_ALERT_KEY || k === STORAGE_NEAR_ALERT_KEY)
        .sort(),
    );
    return { counts, nearKeys };
  }

  test('a cap told full today is never told near after it, and its near key isn’t spent', async () => {
    expect(
      new Set([
        DAY_NEAR_ALERT_KEY,
        STORAGE_NEAR_ALERT_KEY,
        DAY_FULL_ALERT_KEY,
        STORAGE_FULL_ALERT_KEY,
      ]).size,
    ).toBe(4);
    // Both told full this morning (a refusal each), then drained: crossing again tells no one, since
    // the full emails said they were the day's only word on each.
    expect(await crossingAfter([DAY_FULL_ALERT_KEY, STORAGE_FULL_ALERT_KEY])).toEqual({
      counts: { dayNear: [0], day: [0], roomNear: [0], room: [0] },
      nearKeys: [],
    });
  });

  test('the other cap’s full email doesn’t hold a near one back, either way', async () => {
    expect(await crossingAfter([DAY_FULL_ALERT_KEY])).toEqual({
      counts: { dayNear: [0], day: [0], roomNear: [1], room: [0] },
      nearKeys: [STORAGE_NEAR_ALERT_KEY],
    });
    expect(await crossingAfter([STORAGE_FULL_ALERT_KEY])).toEqual({
      counts: { dayNear: [1], day: [0], roomNear: [0], room: [0] },
      nearKeys: [DAY_NEAR_ALERT_KEY],
    });
  });

  test('a full email on an earlier day doesn’t hold a near one back', async () => {
    const yesterday = newYorkDate(NOW - IMAGE_DAY_MS);
    expect(await crossingAfter([DAY_FULL_ALERT_KEY, STORAGE_FULL_ALERT_KEY], yesterday)).toEqual({
      counts: { dayNear: [1], day: [0], roomNear: [1], room: [0] },
      nearKeys: [DAY_NEAR_ALERT_KEY, STORAGE_NEAR_ALERT_KEY].sort(),
    });
  });

  test('one sender’s cap is never near: their 8th and 9th of ten tell no one', async () => {
    const t = await world();
    await keptBefore(t, 7, SAM);
    const { whys, counts } = await nearInTurn(t, [
      { from: `Sam <${SAM}>` },
      { from: `Sam <${SAM}>` },
    ]);
    expect(whys).toEqual([undefined, undefined]);
    expect(counts.dayNear).toEqual([0, 0]);
  });

  test('a refused image is never near: one sender’s 11th, that would have been everyone’s 38th, tells no one', async () => {
    const t = await world();
    // Claimed while the sender had room (the claim checks the caps too), refused at the attach.
    await keptBefore(t, IMAGES_PER_SENDER_DAY - 1, SAM);
    await keptBefore(t, DAY_COUNT_NEAR - 1 - IMAGES_PER_SENDER_DAY, 'others@example.test');
    const stored = await storedFor(t);
    await keptBefore(t, 1, SAM);
    expect(await t.run((ctx) => attachImage(ctx, emailImageLanes, stored, NOW))).toBe('dayFull');
    expect(await imageAlerts(t, 'supportImagesNearCap')).toEqual([]);
    expect(
      await t.run((ctx) =>
        ctx.db
          .query('dailyThrottle')
          .withIndex('by_key', (q) => q.eq('key', DAY_NEAR_ALERT_KEY))
          .unique(),
      ),
    ).toBeNull();
    // Everyone's 38th, kept, is near.
    const { counts } = await nearInTurn(t, [{ from: 'Kit <kit@example.test>' }], { from: 1 });
    expect(counts.dayNear).toEqual([1]);
  });
});

describe('an attach told again of a file it already kept', () => {
  test('is `stale` and changes nothing: the file stays, the totals hold, no one is told twice', async () => {
    const t = await world();
    // The first attach takes everyone's count across its near mark, so a second telling would show.
    await keptBefore(t, DAY_COUNT_NEAR - 1, 'others@example.test');
    const stored = await storedFor(t);
    expect(await t.run((ctx) => attachImage(ctx, emailImageLanes, stored, NOW))).toBe('kept');
    const kept = { totals: await totals(t), alerts: await imageAlerts(t, 'supportImagesNearCap') };
    expect(kept.totals.count).toBe(1);
    expect(kept.alerts).toHaveLength(1);
    expect(await t.run((ctx) => attachImage(ctx, emailImageLanes, stored, NOW + 1))).toBe('stale');
    // The file the row and its message name is still stored, and both still name it.
    expect((await files(t)).map((f) => f._id)).toContain(stored.storageId);
    const row = (await imageRows(t)).find((r) => r._id === stored.imageId);
    expect(row).toMatchObject({ state: 'kept', storageId: stored.storageId });
    const message = (await t.run((ctx) => ctx.db.query('supportMessages').collect())).find(
      (m) => m.fromEmail === SAM,
    );
    expect(message?.images?.map((i) => i.storageId)).toEqual([stored.storageId]);
    expect(await totals(t)).toEqual(kept.totals);
    expect(await imageAlerts(t, 'supportImagesNearCap')).toEqual(kept.alerts);
    expect(await t.run((ctx) => ctx.db.query('emailImages').collect())).toHaveLength(
      DAY_COUNT_NEAR,
    );
  });
});

/** A stored file for the next pending image of the only email from Sam, claimed: what an attach takes. */
async function storedFor(t: T) {
  await emailIn(t, 'e1', [att('a1', 'a.png')]);
  const message = (await t.run((ctx) => ctx.db.query('supportMessages').collect())).find(
    (m) => m.fromEmail === SAM,
  ) as Doc<'supportMessages'>;
  const claim = await t.mutation(internal.emailImages.claim, {
    lane: 'support',
    messageId: message._id,
    after: -1,
  });
  const imageId = claim?.imageId as Id<'emailImages'>;
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([png(4, 4)], { type: imageContentType('png', imageId) })),
  );
  return {
    lane: 'support' as const,
    imageId,
    claimedAt: claim?.claimedAt as number,
    storageId,
    type: 'png' as const,
    bytes: 1,
    width: 4,
    height: 4,
  };
}

// ── A storage id is a key, both ways ────────────────────────────────────────────────────────────

describe('a storage id is a key, in both directions', () => {
  test('a skater’s photo paths refuse a support image’s file, whoever wrote the tag', async () => {
    const t = await world();
    await person(t, 'user_sk', 'member');
    const as = t.withIdentity({ subject: 'user_sk' });
    const tagged = await t.run((ctx) =>
      ctx.storage.store(
        new Blob([png(4, 4)], { type: imageContentType('png', 'k17anyrow' as never) }),
      ),
    );
    const plain = () =>
      t.run((ctx) => ctx.storage.store(new Blob([png(4, 4)], { type: 'image/png' })));
    for (const [storageId, thumbStorageId] of [
      [tagged, await plain()],
      [await plain(), tagged],
    ]) {
      await expect(
        createPhotoAs(as, {
          storageId: storageId as Id<'_storage'>,
          thumbStorageId: thumbStorageId as Id<'_storage'>,
          placeOnMap: false,
        }),
      ).rejects.toThrow(BLOB_TAKEN);
    }
    await expect(as.mutation(api.photos.removeBlob, { storageId: tagged })).rejects.toThrow(
      BLOB_ATTACHED,
    );
    expect((await files(t)).map((f) => f._id)).toContain(tagged);
    // Untagged files are a skater's to use, as before.
    const photoId = await createPhotoAs(as, {
      storageId: await plain(),
      thumbStorageId: await plain(),
      placeOnMap: false,
    });
    expect(photoId).toBeTruthy();
    const fresh = await plain();
    await as.mutation(api.photos.removeBlob, { storageId: fresh });
    expect((await files(t)).map((f) => f._id)).not.toContain(fresh);
  });

  test('the window search never deletes a file a photo or the photo ledger names, whatever its type', async () => {
    const t = await world();
    const owner = await person(t, 'user_sk', 'member');
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    const imageId = claim?.imageId as Id<'emailImages'>;
    const tag = { type: imageContentType('png', imageId) };
    const [byPhoto, byThumb, byLedger, ours] = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob(['p'], tag)),
      await ctx.storage.store(new Blob(['t'], tag)),
      await ctx.storage.store(new Blob(['l'], tag)),
      await ctx.storage.store(new Blob(['o'], tag)),
    ]);
    await t.run(async (ctx) => {
      const photoId = await ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId: byPhoto as string,
        thumbStorageId: byThumb as string,
        uploaderId: owner,
        placeOnMap: false,
        createdAt: NOW,
      });
      await ctx.db.insert('photoFiles', {
        storageId: byLedger as string,
        state: 'doomed',
        photoId,
        createdAt: NOW,
        nextTryAt: NOW + IMAGE_DAY_MS,
      });
    });
    vi.setSystemTime(NOW + ACTION_LIFETIME_MS + MIN);
    expect(
      await t.mutation(internal.emailImages.watch, {
        lane: 'support',
        messageId: message._id,
        round: 1,
      }),
    ).toBe('retried');
    const left = (await files(t)).map((f) => f._id);
    expect(left).toEqual(expect.arrayContaining([byPhoto, byThumb, byLedger]));
    expect(left).not.toContain(ours);
  });
});

// ── A run never outlives its action ─────────────────────────────────────────────────────────────

/** An answer that takes `ms` of the clock before it comes. */
const slow = (bytes: Uint8Array<ArrayBuffer>, ms: number) => () => {
  vi.setSystemTime(Date.now() + ms);
  return { ok: true as const, bytes };
};
const dies = () => {
  throw new Error(RUN_DIES);
};

describe('a run that would outlive its action hands on; an untried image is never given up', () => {
  test('past about five minutes, a run stops claiming and a continuation keeps the rest', async () => {
    const t = await world();
    for (const n of [1, 2, 3, 4, 5]) imageState.answers.set(`a${n}`, [slow(png(4, 4), 2 * MIN)]);
    await emailIn(
      t,
      'e1',
      [1, 2, 3, 4, 5].map((n) => att(`a${n}`, `p${n}.png`)),
    );
    await runDue(t, NOW);
    // Three images at two minutes each: past five, the run claims no fourth.
    expect(imageState.calls).toEqual(['a1', 'a2', 'a3']);
    const [next] = await pendingJobs(t, 'emailImagesKeep:keep');
    expect(next?.args[0]).toMatchObject({ after: 2, hop: 1 });
    expect((await imageRows(t)).map((r) => r.state)).toEqual([
      'kept',
      'kept',
      'kept',
      'pending',
      'pending',
    ]);
    await runDue(t, Date.now());
    expect(imageState.calls).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect((await onlyMessage(t)).images).toHaveLength(5);
    expect(KEEP_RUN_MS + IMAGE_FETCH_WORST_MS).toBeLessThan(ACTION_LIFETIME_MS);
    expect(IMAGE_FETCH_WORST_MS).toBe(262_000);
  });

  test('one image’s worst at once, twice over, is under the Node action’s documented memory (arithmetic on the constants)', () => {
    const MIB = 1024 * 1024;
    // 20 MiB fetching, the cleaner's 40 MiB of typed arrays and 24 MiB heap, three ~10 MiB copies stored.
    expect(KEEP_IMAGE_WORST_BYTES / MIB).toBeCloseTo(114.09, 2);
    expect(2 * KEEP_IMAGE_WORST_BYTES).toBeLessThan(KEEP_RUN_MEMORY);
    // The cleaner's own floor is a 64 MiB runtime; the keep run is not in the default one.
    expect(KEEP_IMAGE_WORST_BYTES).toBeGreaterThan(64 * MIB);
  });

  test('a run out of continuations stops, and leaves the rest to its watch', async () => {
    const t = await world();
    for (const n of [1, 2]) imageState.answers.set(`a${n}`, [slow(png(4, 4), KEEP_RUN_MS)]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    const message = await onlyMessage(t);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.action(internal.emailImagesKeep.keep, {
      lane: 'support',
      messageId: message._id,
      hop: KEEP_HOPS - 1,
    });
    expect(imageState.calls).toEqual(['a1']);
    expect(await pendingJobs(t, 'emailImagesKeep:keep')).toHaveLength(1); // filing's own, never run
    expect(warn).toHaveBeenCalledWith(
      'support images: out of continuations; the watch takes the rest',
    );
    expect(KEEP_HOPS).toBe(MAX_KEPT_IMAGES);
  });

  test('a run dies on its third image, the next on its fourth: the fifth is still tried and kept', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(png(4, 4))]);
    imageState.answers.set('a2', [ok(png(4, 4))]);
    imageState.answers.set('a3', [dies, ok(png(4, 4))]);
    imageState.answers.set('a4', [dies, ok(png(4, 4))]);
    imageState.answers.set('a5', [ok(png(4, 4))]);
    await emailIn(
      t,
      'e1',
      [1, 2, 3, 4, 5].map((n) => att(`a${n}`, `p${n}.png`)),
    );
    await runDue(t, NOW);
    expect(died).toHaveLength(1);
    // A watch round inside the dead run's lifetime looks again a round later: the first round past
    // it reconciles the claim and runs again.
    const deadBy = Math.ceil(ACTION_LIFETIME_MS / IMAGE_WATCH_MS) * IMAGE_WATCH_MS;
    await runDue(t, NOW + IMAGE_WATCH_MS);
    expect(died).toHaveLength(1);
    await runDue(t, NOW + deadBy);
    expect(died).toHaveLength(2);
    const rows = await imageRows(t);
    expect(rows.map((r) => [r.state, r.runs])).toEqual([
      ['kept', 1],
      ['kept', 1],
      ['kept', 2],
      ['storing', 1],
      ['pending', 0],
    ]);
    // The watch's second round: the fourth back to pending, the fifth never tried — both run again.
    await runDue(t, NOW + 2 * deadBy);
    const after = await imageRows(t);
    expect(after.map((r) => [r.state, r.runs])).toEqual([
      ['kept', 1],
      ['kept', 1],
      ['kept', 2],
      ['kept', 2],
      ['kept', 1],
    ]);
    expect(after.some((r) => r.why === 'notFetched')).toBe(false);
    await runDue(t, NOW + 2 * deadBy + 2 * IMAGE_WATCH_MS);
    expect(await pendingJobs(t, 'emailImages:watch')).toHaveLength(0);
  });

  test('an image that has had its runs is given up; past the last round anything left is', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    const message = await onlyMessage(t);
    const [one] = await imageRows(t);
    await t.run((ctx) => ctx.db.patch(one?._id as Id<'emailImages'>, { runs: IMAGE_RUNS }));
    vi.setSystemTime(NOW + IMAGE_START_GRACE_MS + MIN);
    expect(
      await t.run((ctx) => watchImages(ctx, SUPPORT_IMAGE_LANE, message._id, 2, Date.now())),
    ).toBe('retried');
    expect((await imageRows(t)).map((r) => [r.state, r.why])).toEqual([
      ['notKept', 'notFetched'],
      ['pending', undefined],
    ]);
    await t.run((ctx) =>
      ctx.db.patch((one as Doc<'emailImages'>)._id, { state: 'pending', runs: IMAGE_RUNS }),
    );
    // Every one left has had its runs: given up, nothing scheduled.
    const [, two] = await imageRows(t);
    await t.run((ctx) => ctx.db.patch(two?._id as Id<'emailImages'>, { runs: IMAGE_RUNS }));
    expect(
      await t.run((ctx) => watchImages(ctx, SUPPORT_IMAGE_LANE, message._id, 3, Date.now())),
    ).toBe('gaveUp');
    expect(IMAGE_WATCH_ROUNDS).toBe(MAX_KEPT_IMAGES * IMAGE_RUNS);
  });
});

// ── The sweep's small truths ────────────────────────────────────────────────────────────────────

/** A claim of the first image of a fresh email, as a run that then died would leave it. */
async function deadClaim(t: T, emailId = 'e1') {
  await emailIn(t, emailId, [att('a1', 'a.png')]);
  const message = (await t.run((ctx) => ctx.db.query('supportMessages').collect())).at(
    -1,
  ) as Doc<'supportMessages'>;
  const claim = await t.mutation(internal.emailImages.claim, {
    lane: 'support',
    messageId: message._id,
    after: -1,
  });
  return { message, imageId: claim?.imageId as Id<'emailImages'>, at: Date.now() };
}

describe('the sweep: what is its to take, and what can’t starve', () => {
  test('a claim whose watch can still try it is left to the watch; past that, the sweep takes it', async () => {
    const t = await world();
    const { imageId, at } = await deadClaim(t);
    vi.setSystemTime(at + ACTION_LIFETIME_MS + MIN);
    expect(await t.mutation(internal.emailImages.sweep, {})).toMatchObject({ reconciled: 0 });
    expect((await t.run((ctx) => ctx.db.get(imageId)))?.state).toBe('storing');
    vi.setSystemTime(at + SWEEP_DEAD_AFTER_MS + MIN);
    expect(await t.mutation(internal.emailImages.sweep, {})).toMatchObject({ reconciled: 1 });
    expect(SWEEP_DEAD_AFTER_MS).toBe(ACTION_LIFETIME_MS + 2 * IMAGE_WATCH_MS);
  });

  test('a window of more than a page goes on pass after pass in one tick, not once a day', async () => {
    const t = await world();
    const { imageId, at } = await deadClaim(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 2 * SCAN_PAGE + 5; i++) await ctx.storage.store(new Blob([`p${i}`]));
    });
    const orphan = await t.run((ctx) =>
      ctx.storage.store(new Blob(['x'], { type: imageContentType('png', imageId) })),
    );
    vi.setSystemTime(at + SWEEP_DEAD_AFTER_MS + MIN);
    const first = await t.mutation(internal.emailImages.sweep, { tickAt: Date.now() });
    expect(first).toMatchObject({ reconciled: 0, more: true });
    await runDue(t, Date.now());
    expect((await files(t)).map((f) => f._id)).not.toContain(orphan);
    expect((await t.run((ctx) => ctx.db.get(imageId)))?.why).toBe('notFetched');
  });

  test('a reconcile with no room for a page waits; one cut short mid-page keeps what it reached', async () => {
    const t = await world();
    const { imageId, at } = await deadClaim(t);
    const tag = { type: imageContentType('png', imageId) };
    await t.run(async (ctx) => {
      for (let i = 0; i < SCAN_PAGE; i++) await ctx.storage.store(new Blob([`t${i}`], tag));
    });
    vi.setSystemTime(at + ACTION_LIFETIME_MS + MIN);
    const row = async () => (await t.run((ctx) => ctx.db.get(imageId))) as Doc<'emailImages'>;
    // No room even for the page: nothing read, nothing changed.
    const before = await row();
    expect(
      await t.run((ctx) =>
        reconcileDead(ctx, SUPPORT_IMAGE_LANE, before, Date.now(), true, new ReadBudget(1_000)),
      ),
    ).toBe('waiting');
    expect(await files(t)).toHaveLength(SCAN_PAGE);
    // Room for the page and one file of ours: that one goes, and the window moves past it alone.
    const first =
      2 * ROW_MAX.photo +
      ROW_MAX.small +
      2 * ROW_MAX.storageEntry +
      ROW_MAX.emailImage +
      2 * ROW_MAX.supportMessage;
    const budget = new ReadBudget(SCAN_PAGE * ROW_MAX.storageEntry + first);
    const held = await row();
    expect(
      await t.run((ctx) => reconcileDead(ctx, SUPPORT_IMAGE_LANE, held, Date.now(), true, budget)),
    ).toBe('progress');
    const left = await files(t);
    expect(left).toHaveLength(SCAN_PAGE - 1);
    const gone = (await row()).scanFrom as number;
    expect(left.every((f) => f._creationTime > gone)).toBe(true);
    expect((await row()).state).toBe('storing');
  });

  test('a sweep told its time carries it to its continuation', async () => {
    const t = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i <= SWEEP_PAGE; i++) {
        await ctx.db.insert('emailImages', {
          lane: 'support',
          ordinal: 0,
          state: 'pending',
          createdAt: NOW - 2 * IMAGE_DAY_MS,
          runs: 0,
        });
      }
    });
    const at = NOW + 7;
    expect(await t.mutation(internal.emailImages.sweep, { now: at })).toMatchObject({
      gaveUp: SWEEP_PAGE,
      more: true,
    });
    const [next] = await pendingJobs(t, 'emailImages:sweep');
    expect(next?.args[0]).toMatchObject({ now: at, driftDone: true });
  });

  test('doomed files can’t starve: a page that won’t delete is put off, and the one behind it goes', async () => {
    const t = await world();
    const stuck = await t.run((ctx) => ctx.storage.store(new Blob(['stuck'])));
    const free = await t.run((ctx) => ctx.storage.store(new Blob(['free'])));
    blobState.failFor.add(stuck);
    await t.run(async (ctx) => {
      for (let i = 0; i < SWEEP_PAGE; i++) {
        await ctx.db.insert('emailImages', {
          lane: 'support',
          ordinal: 0,
          state: 'doomed',
          createdAt: NOW,
          runs: 0,
          storageId: stuck,
          erased: true,
          nextTryAt: NOW - 2 * MIN,
          tries: 1,
        });
      }
      await ctx.db.insert('emailImages', {
        lane: 'support',
        ordinal: 0,
        state: 'doomed',
        createdAt: NOW,
        runs: 0,
        storageId: free,
        erased: true,
        nextTryAt: NOW - MIN,
        tries: 1,
        bytes: 7,
      });
      // A doomed row that would carry no time is never read as due (an optional field's index).
      await ctx.db.insert('emailImages', {
        lane: 'support',
        ordinal: 0,
        state: 'doomed',
        createdAt: NOW,
        runs: 0,
        erased: true,
      });
    });
    await fillTo(t, 7);
    const out = await t.mutation(internal.emailImages.sweep, { tickAt: Date.now() });
    expect(out).toMatchObject({ failed: SWEEP_PAGE, deleted: 0, more: true });
    await runDue(t, Date.now());
    expect((await files(t)).map((f) => f._id)).toEqual([stuck]);
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
    expect((await imageRows(t)).filter((r) => r.state === 'doomed')).toHaveLength(SWEEP_PAGE + 1);
    expect(doomedRetryAt(0, 1)).toBe(MIN);
    expect(doomedRetryAt(0, 3)).toBe(60 * MIN);
    expect(doomedRetryAt(0, 4)).toBe(IMAGE_DAY_MS);
  });

  test('the erase charges its calls and documents, not only its bytes', async () => {
    const t = await world();
    for (const n of [1, 2, 3, 4, 5]) imageState.answers.set(`a${n}`, [ok(png(4, 4))]);
    await emailIn(
      t,
      'e1',
      [1, 2, 3, 4, 5].map((n) => att(`a${n}`, `p${n}.png`)),
    );
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    const budget = new ReadBudget();
    await t.run((ctx) => eraseImagesOf(ctx, message, Date.now(), budget));
    expect(budget.bytes).toBe(TX_BUDGET - IMAGE_ERASE_COST);
    expect(budget.affordsCalls(TX_CALLS - IMAGE_ERASE_CALLS, TX_DOCS - IMAGE_ERASE_DOCS)).toBe(
      true,
    );
    expect(budget.affordsCalls(TX_CALLS - IMAGE_ERASE_CALLS + 1, 0)).toBe(false);
    expect(budget.affordsCalls(0, TX_DOCS - IMAGE_ERASE_DOCS + 1)).toBe(false);
    expect(await files(t)).toEqual([]);
  });
});

// ── The drift check ─────────────────────────────────────────────────────────────────────────────

describe('a row whose message is gone is let go by the sweep, whatever its state', () => {
  test('its file and row go, its bytes come off, and the run counts it', async () => {
    const t = await world();
    for (const n of [1, 2]) imageState.answers.set(`a${n}`, [ok(png(4, 4))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    // A deleter that forgot `eraseImagesOf`.
    await t.run((ctx) => ctx.db.delete(message._id));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = await t.mutation(internal.emailImages.sweep, {});
    expect(out).toMatchObject({ leftBehind: 2, more: false });
    expect(out).toMatchObject({ cronReport: { counts: { leftBehind: 2 } } });
    expect(await files(t)).toEqual([]);
    expect(await imageRows(t)).toEqual([]);
    expect(await totals(t)).toEqual({ bytes: 0, count: 0 });
    expect(warn).toHaveBeenCalledWith('support images: a kept image outlived its message; let go');
  });

  test('it pages through every kept image, resuming where the last pass stopped', async () => {
    const t = await world();
    await keptBefore(t, DRIFT_PAGE + 5, 'others@example.test');
    // The last kept, its message gone and its file still stored.
    const orphan = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['o']));
      const ticketId = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'gone',
        status: 'open',
        createdAt: NOW,
      });
      const messageId = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'gone',
        createdAt: NOW,
      });
      await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: 0,
        state: 'kept',
        createdAt: NOW,
        runs: 1,
        keptAt: NOW,
        storageId,
        bytes: 1,
      });
      await ctx.db.delete(messageId);
      return storageId;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = await t.mutation(internal.emailImages.sweep, { tickAt: Date.now() });
    expect(first).toMatchObject({ leftBehind: 0, more: true });
    const [next] = await pendingJobs(t, 'emailImages:sweep');
    expect(typeof (next?.args[0] as { drift?: string } | undefined)?.drift).toBe('string');
    await runDue(t, Date.now());
    expect((await files(t)).map((f) => f._id)).not.toContain(orphan);
    expect(await imageRows(t)).toHaveLength(DRIFT_PAGE + 5);
    // Once through, a pass that continues for another reason doesn't start the check over.
    const done = await t.mutation(internal.emailImages.sweep, { driftDone: true });
    expect(done).toMatchObject({ leftBehind: 0, more: false });
  });
});

/** A ticket and a message, with one image row of each state given under it (kept ones stored and counted). */
async function rowsUnder(
  t: T,
  states: readonly Doc<'emailImages'>['state'][],
  { gone = false, from = SAM } = {},
) {
  return t.run(async (ctx) => {
    const ticketId = await ctx.db.insert('supportTickets', {
      category: 'other',
      body: 'drift',
      status: 'open',
      createdAt: NOW,
    });
    const messageId = await ctx.db.insert('supportMessages', {
      ticketId,
      kind: 'inbound',
      body: 'drift',
      createdAt: NOW,
    });
    for (const [ordinal, state] of states.entries()) {
      const kept = state === 'kept';
      const storageId = kept ? await ctx.storage.store(new Blob(['k'.repeat(7)])) : undefined;
      await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal,
        state,
        createdAt: Date.now(),
        runs: 1,
        emailId: 'e',
        attachmentId: `a${ordinal}`,
        fromEmail: from,
        filename: 'private.png',
        contentType: 'image/png',
        size: 7,
        ...(state === 'storing' ? { claimedAt: Date.now(), scanFrom: Date.now() } : {}),
        ...(state === 'notKept' ? { why: 'tooLarge' as const } : {}),
        ...(kept ? { storageId, keptAt: Date.now(), bytes: 7 } : {}),
      });
      if (kept) await countKept(ctx, 'support', 7);
    }
    if (gone) await ctx.db.delete(messageId);
    return messageId;
  });
}

describe('the drift check takes a row of any state whose message is gone, and nothing else', () => {
  test('a kept, a queued and a listed row of a gone message are deleted; a claim waits for its search; a live message’s rows stay', async () => {
    const t = await world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const live = await rowsUnder(t, ['kept', 'pending', 'notKept', 'storing'], {
      from: 'pat@example.test',
    });
    const gone = await rowsUnder(t, ['kept', 'pending', 'notKept', 'storing'], { gone: true });
    expect(await totals(t)).toEqual({ bytes: 14, count: 2 });
    const liveFile = (await imageRows(t)).find(
      (r) => r.messageId === live && r.state === 'kept',
    )?.storageId;

    const out = await t.mutation(internal.emailImages.sweep, {});
    expect(out).toMatchObject({ leftBehind: 3, cronReport: { counts: { leftBehind: 3 } } });
    const rows = await imageRows(t);
    // The live message's four, untouched; of the gone one's, only the claim, for its window's search.
    expect(rows.filter((r) => r.messageId === live).map((r) => r.state)).toEqual([
      'kept',
      'pending',
      'notKept',
      'storing',
    ]);
    expect(rows.filter((r) => r.messageId === gone).map((r) => r.state)).toEqual(['storing']);
    // Nothing of the sender's left on what was deleted.
    expect(rows.filter((r) => r.fromEmail === SAM)).toHaveLength(1);
    // The kept one's file gone and its bytes off, exactly; the live one's file and bytes kept.
    expect((await files(t)).map((f) => f._id)).toEqual([liveFile]);
    expect(await totals(t)).toEqual({ bytes: 7, count: 1 });
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      'support images: a kept image outlived its message; let go',
      "support images: an image's row outlived its message; deleted",
      "support images: an image's row outlived its message; deleted",
    ]);
  });

  test('more orphans than one pass takes: the pass stops at its page, the rest go on the next, totals exact', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Kept ones first, so the first page holds every kept orphan and the next only queued ones.
    await rowsUnder(
      t,
      Array.from({ length: DRIFT_PAGE }, () => 'kept' as const),
      { gone: true },
    );
    await rowsUnder(
      t,
      Array.from({ length: 7 }, () => 'pending' as const),
      { gone: true },
    );
    const live = await rowsUnder(t, ['kept', 'notKept'], { from: 'pat@example.test' });
    expect(await totals(t)).toEqual({ bytes: 7 * (DRIFT_PAGE + 1), count: DRIFT_PAGE + 1 });

    const first = await t.mutation(internal.emailImages.sweep, { tickAt: Date.now() });
    expect(first).toMatchObject({ leftBehind: DRIFT_PAGE, more: true });
    expect(await totals(t)).toEqual({ bytes: 7, count: 1 });
    expect(await imageRows(t)).toHaveLength(7 + 2);
    const [next] = await pendingJobs(t, 'emailImages:sweep');
    expect(typeof (next?.args[0] as { drift?: string } | undefined)?.drift).toBe('string');

    await runDue(t, Date.now(), (name) => name === 'emailImages:sweep');
    expect((await imageRows(t)).map((r) => r.messageId)).toEqual([live, live]);
    expect(await totals(t)).toEqual({ bytes: 7, count: 1 });
    expect(await files(t)).toHaveLength(1);
    // The next night's check finds nothing more.
    expect(await t.mutation(internal.emailImages.sweep, {})).toMatchObject({
      leftBehind: 0,
      more: false,
    });
  });
});

// ── Automated mail keeps no images ──────────────────────────────────────────────────────────────

describe('an auto-reply’s or a bounce’s images are listed, never kept', () => {
  test('each image listed as from an automatic reply, nothing queued, nothing fetched', async () => {
    const t = await world();
    await emailIn(t, 'e1', [], { text: 'Hello there.' });
    const ticket = (await t.run((ctx) => ctx.db.query('supportTickets').collect()))[0];
    const to = replyAddressFor(SUPPORT, ticket?.threadToken as string);
    await emailIn(t, 'e2', [att('a1', 'a.png'), att('pdf', 'x.pdf', 'application/pdf')], {
      to,
      headers: { 'x-autoreply': 'yes' },
    });
    await emailIn(t, 'e3', [att('a2', 'b.png')], {
      to,
      headers: { 'content-type': 'multipart/report; report-type=delivery-status' },
    });
    await runDue(t, NOW + IMAGE_WATCH_MS);
    const messages = await t.run((ctx) => ctx.db.query('supportMessages').collect());
    expect(messages.map((m) => [m.automated, m.imagesPending, m.attachmentsDropped])).toEqual([
      [undefined, undefined, undefined],
      [
        'autoReply',
        undefined,
        [
          { filename: 'x.pdf', contentType: 'application/pdf', size: 1000 },
          { filename: 'a.png', contentType: 'image/png', size: 1000, why: 'automated' },
        ],
      ],
      [
        'bounce',
        undefined,
        [{ filename: 'b.png', contentType: 'image/png', size: 1000, why: 'automated' }],
      ],
    ]);
    expect(SUPPORT_NOT_KEPT_WORDS.automated).toBe('Not kept from an automatic reply');
    expect(await imageRows(t)).toEqual([]);
    expect(imageState.calls).toEqual([]);
    expect(await pendingJobs(t, 'emailImagesKeep:keep')).toEqual([]);
  });
});

describe('the release takes every reason core has', () => {
  test('a reason added to core is a reason the release accepts', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    const message = await onlyMessage(t);
    const claim = await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: -1,
    });
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId: claim?.imageId as Id<'emailImages'>,
        claimedAt: claim?.claimedAt as number,
        why: IMAGE_NOT_KEPT_REASONS.at(-1) as ImageNotKeptReason,
      }),
    ).toBe(IMAGE_NOT_KEPT_REASONS.at(-1));
  });
});

function stripSystem<D extends { _id: unknown; _creationTime: unknown }>(doc: D) {
  const { _id, _creationTime, ...rest } = doc;
  return rest;
}

// ── What the cleaner says beside a refusal and beside a kept picture ─────────────────────────────

describe('a refusal’s rule is stored on its row alone, and staff read only plain reasons', () => {
  test('every refusal with every rule the cleaner can name: staff read the kind’s words, none of the rule, and the row keeps the rule', () => {
    const plain = new Set<ImageNotKeptReason>(['tooLarge', 'notImage', 'notCleaned']);
    for (const why of IMAGE_CLEAN_REFUSALS) expect(plain.has(whyOfClean(why)), why).toBe(true);
    // Each pair as the run releases it: the words staff read are the kind's, whatever the rule.
    let pairs = 0;
    const wrong: string[] = [];
    for (const kind of IMAGE_CLEAN_REFUSALS) {
      const kindWords = SUPPORT_NOT_KEPT_WORDS[whyOfClean(kind)];
      for (const detail of IMAGE_CLEAN_DETAILS) {
        pairs += 1;
        const released = notKeptOfRefusal(kind, detail);
        const words = SUPPORT_NOT_KEPT_WORDS[released.why];
        // The code and its rule (after the format, which the jargon check below covers).
        const leaked = [detail, ...detail.split('.').slice(1)].filter((part) =>
          words.toLowerCase().includes(part.toLowerCase()),
        );
        if (words !== kindWords || leaked.length > 0 || released.detail !== detail) {
          wrong.push(`${kind} × ${detail}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(pairs).toBe(IMAGE_CLEAN_REFUSALS.length * IMAGE_CLEAN_DETAILS.length);
    // A rule core doesn't list reaches no row; the reason is still the kind's.
    expect(notKeptOfRefusal('malformed', 'png.notARule')).toEqual({ why: 'notCleaned' });
    // And the run's log line names only listed codes: anything else the cleaner says is `unlisted`.
    const [someRule] = IMAGE_CLEAN_DETAILS;
    expect(refusalLogOf('malformed', someRule)).toBe(`clean malformed ${someRule}`);
    expect(refusalLogOf('malformed', 'sam@example.test')).toBe('clean malformed unlisted');
    expect(refusalLogOf('Sam’s shore.png', undefined)).toBe('clean unlisted unlisted');
    // Every word staff may read of a not-kept image: no rule, no code, no format's jargon.
    const words = Object.values(SUPPORT_NOT_KEPT_WORDS).join('\n');
    for (const detail of IMAGE_CLEAN_DETAILS) expect(words).not.toContain(detail);
    for (const why of IMAGE_CLEAN_REFUSALS) expect(words).not.toContain(why);
    expect(words).not.toMatch(/JPEG|PNG|WebP|HEIC|HEVC|EXIF|XMP|ICC|zlib|IHDR|SPS/i);
  });

  test('the run’s log line for a cleaning refusal names only listed codes, anything else `unlisted`', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const refusalLines = () =>
      warn.mock.calls
        .map((call) => call.join(' '))
        .filter((line) => line.includes('not kept now'))
        .map((line) => /\(clean (\S+) (\S+);/.exec(line)?.slice(1));
    // A real refusal: core's kind and core's rule, as core named them.
    const t = await world();
    const broken = png(16, 16);
    broken[broken.length - 20] = (broken[broken.length - 20] as number) ^ 0xff;
    imageState.answers.set('bad', [ok(broken)]);
    await emailIn(t, 'e1', [att('bad', 'shore.png')]);
    await runDue(t, NOW);
    const [real] = refusalLines();
    expect(real).toHaveLength(2);
    const [kind, rule] = real as [string, string];
    expect(IMAGE_CLEAN_REFUSALS as readonly string[]).toContain(kind);
    expect(IMAGE_CLEAN_DETAILS as readonly string[]).toContain(rule);
    // A refusal whose rule no list has (core's types allow none; the line is checked anyway): the
    // line says `unlisted`, and none of the words.
    warn.mockClear();
    const other = await world();
    imageState.answers.set('odd', [ok(png(4, 4))]);
    cleanState.refuse = { why: 'malformed', detail: 'sam@example.test, shore.png' };
    try {
      await emailIn(other, 'e2', [att('odd', 'odd.png')]);
      await runDue(other, NOW);
    } finally {
      cleanState.refuse = undefined;
    }
    expect(refusalLines()).toEqual([['malformed', 'unlisted']]);
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/sam@|shore/i);
  });

  test('a rule core doesn’t list is never stored, and a release with no reason stores none', async () => {
    expect(cleanDetailOf('png.notARule')).toBeUndefined();
    expect(cleanDetailOf(42)).toBeUndefined();
    expect(cleanDetailOf(undefined)).toBeUndefined();
    const t = await world();
    await emailIn(t, 'e1', [
      att('a1', 'a.png'),
      att('a2', 'b.png'),
      att('a3', 'c.png'),
      att('a4', 'd.png'),
    ]);
    const message = await onlyMessage(t);
    const claimAll = async (after: number) =>
      (await t.mutation(internal.emailImages.claim, {
        lane: 'support',
        messageId: message._id,
        after,
      })) as NonNullable<Awaited<ReturnType<typeof claimImage>>>;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const first = await claimAll(-1);
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId: first.imageId,
        claimedAt: first.claimedAt,
        why: 'notImage',
        detail: 'png.notARule',
      }),
    ).toBe('notImage');
    expect(warn.mock.calls.flat().join(' ')).toContain('stored without it');
    warn.mockRestore();
    const second = await claimAll(first.ordinal);
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId: second.imageId,
        claimedAt: second.claimedAt,
        why: null,
        detail: 'png.animatedPng',
      }),
    ).toBe('later');
    const third = await claimAll(second.ordinal);
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId: third.imageId,
        claimedAt: third.claimedAt,
        why: 'notImage',
        detail: 'png.animatedPng',
      }),
    ).toBe('notImage');
    // A release with no reason on a row out of runs settles as not fetched, its detail dropped.
    const fourth = await claimAll(third.ordinal);
    await t.run((ctx) => ctx.db.patch(fourth.imageId, { runs: IMAGE_RUNS }));
    expect(
      await t.mutation(internal.emailImages.release, {
        imageId: fourth.imageId,
        claimedAt: fourth.claimedAt,
        why: null,
        detail: 'png.animatedPng',
      }),
    ).toBe('notFetched');
    const rows = await imageRows(t);
    expect(rows.map((r) => [r.state, r.why, r.detail])).toEqual([
      ['notKept', 'notImage', undefined],
      ['pending', undefined, undefined],
      ['notKept', 'notImage', 'png.animatedPng'],
      ['notKept', 'notFetched', undefined],
    ]);
    // The message lists each by its plain reason; no rule reaches it.
    const after = await onlyMessage(t);
    expect(JSON.stringify(after)).not.toContain('png.');
  });
});

describe('a kept photo keeps when its file says it was taken, as support’s lane chose, never where', () => {
  test('the camera’s clock and its stated offset are kept and served; the GPS fix never leaves the run', async () => {
    const bytes = pngTaken('2026:12:03 14:14:00', '-05:00', true);
    const cleaned = cleanImage(bytes);
    // The cleaner read both facts…
    expect(cleaned.ok && cleaned.facts.takenAt?.local).toBe('2026-12-03T14:14:00');
    expect(cleaned.ok && cleaned.facts.gps?.lat).toBeCloseTo(44.975, 3);
    const t = await world();
    imageState.answers.set('a1', [ok(bytes)]);
    await emailIn(t, 'e1', [att('a1', 'a.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    // …support keeps the time alone.
    expect(message.images?.[0]?.takenAt).toEqual({
      local: '2026-12-03T14:14:00',
      offsetMinutes: -300,
    });
    expect(message.images?.[0]?.position).toBeUndefined();
    expect(JSON.stringify(message)).not.toMatch(/44\.97|93\.26|"lat"|"lon"/);
    expect(JSON.stringify(await imageRows(t))).not.toMatch(/44\.97|93\.26|takenAt/);
    // The view serves it beside the image.
    const served = imageFactsOf(imageListsOf(SUPPORT_IMAGE_LANE, message));
    expect(served.images[0]?.takenAt).toEqual({
      local: '2026-12-03T14:14:00',
      offsetMinutes: -300,
    });
  });

  test('a time with no offset is the clock alone; one in the future, or before digital cameras, is not kept — and the image is', async () => {
    const t = await world();
    imageState.answers.set('a1', [ok(pngTaken('2026:12:03 14:14:00'))]);
    imageState.answers.set('a2', [ok(pngTaken('2027:06:01 09:00:00', '+00:00'))]);
    imageState.answers.set('a3', [ok(pngTaken('1979:12:31 23:59:59'))]);
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png'), att('a3', 'c.png')]);
    await runDue(t, NOW);
    const message = await onlyMessage(t);
    expect(message.images?.map((i) => i.takenAt)).toEqual([
      { local: '2026-12-03T14:14:00' },
      undefined,
      undefined,
    ]);
  });

  test('the attach checks again: a lane keeps only its own facts, and a time it is handed that isn’t one is dropped', async () => {
    const t = await world();
    await emailIn(t, 'e1', [att('a1', 'a.png'), att('a2', 'b.png'), att('a3', 'c.png')]);
    const message = await onlyMessage(t);
    const attachOne = async (after: number, facts: Record<string, unknown>) => {
      const claim = (await t.mutation(internal.emailImages.claim, {
        lane: 'support',
        messageId: message._id,
        after,
      })) as NonNullable<Awaited<ReturnType<typeof claimImage>>>;
      const bytes = png(4, 4);
      const storageId = await t.run((ctx) =>
        ctx.storage.store(new Blob([bytes], { type: imageContentType('png', claim.imageId) })),
      );
      expect(
        await t.mutation(internal.emailImages.attach, {
          lane: 'support',
          imageId: claim.imageId,
          claimedAt: claim.claimedAt,
          storageId,
          type: 'png',
          bytes: bytes.length,
          width: 4,
          height: 4,
          facts,
        }),
      ).toBe('kept');
      return claim.ordinal;
    };
    const first = await attachOne(-1, {
      takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: 60 },
    });
    const second = await attachOne(first, { takenAt: { local: '2026-12-03 14:14:00' } });
    // A position is no fact any lane keeps: the attach refuses one at its boundary, and keeps nothing.
    const third = (await t.mutation(internal.emailImages.claim, {
      lane: 'support',
      messageId: message._id,
      after: second,
    })) as NonNullable<Awaited<ReturnType<typeof claimImage>>>;
    await expect(
      t.mutation(internal.emailImages.attach, {
        lane: 'support',
        imageId: third.imageId,
        claimedAt: third.claimedAt,
        storageId: await t.run((ctx) => ctx.storage.store(new Blob([png(4, 4)]))),
        type: 'png',
        bytes: png(4, 4).length,
        width: 4,
        height: 4,
        facts: { takenAt: { local: '2026-12-03T14:14:00' }, position: { lat: 44.97, lon: -93.26 } },
      } as never),
    ).rejects.toThrow(/position/);
    const after = await onlyMessage(t);
    expect(after.images?.map((i) => [i.takenAt, i.position])).toEqual([
      [{ local: '2026-12-03T14:14:00', offsetMinutes: 60 }, undefined],
      [undefined, undefined],
    ]);
  });

  test('a lane keeps only the facts it names, each checked; position would be kept only if named, and no view serves one', () => {
    const now = NOW;
    const facts = {
      takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 },
      position: { lat: 44.97, lon: -93.26, altitudeMeters: 256 },
    };
    expect(factsToStore({ storedFacts: [] }, facts, now)).toEqual({});
    expect(factsToStore({ storedFacts: ['takenAt'] }, facts, now)).toEqual({
      takenAt: facts.takenAt,
    });
    expect(factsToStore({ storedFacts: ['takenAt', 'position'] }, facts, now)).toEqual(facts);
    expect(
      factsToStore({ storedFacts: ['position'] }, { position: { lat: 91, lon: 0 } }, now),
    ).toEqual({});
    expect(factsToStore({ storedFacts: ['takenAt', 'position'] }, undefined, now)).toEqual({});
    expect(SUPPORT_IMAGE_LANE.storedFacts).toEqual(['takenAt']);
    // A view never serves a position, whatever an entry holds.
    const served = imageFactsOf({
      images: [
        {
          imageId: 'x' as Id<'emailImages'>,
          storageId: 's',
          type: 'png',
          bytes: 1,
          name: 'a.png',
          width: 1,
          height: 1,
          ...facts,
        },
      ],
      pending: 0,
    });
    expect(served.images[0]).not.toHaveProperty('position');
    expect(served.images[0]).not.toHaveProperty('storageId');
    expect(factsOfCleaned({ gps: { lat: 1, lon: 2 } })).toEqual({ position: { lat: 1, lon: 2 } });
    expect(factsOfCleaned({})).toEqual({});
  });
});
