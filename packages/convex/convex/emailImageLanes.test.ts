/**
 * **A second lane, defined only here** (B06-6, the lane-neutral pass): the keep pipeline is a
 * mechanism and support is its first binding, so a lane with caps, a message table, an attach target,
 * a cap rule and a read capability of its own keeps an image end to end without a line of the
 * mechanism changing. The lane (`notes`, on a `testNotes` row under a `testBoards` parent) is never
 * registered in production code: `lib/enums` is mocked to add its line (so the schema's `lane`,
 * `messageId` and `parentId` and every function's arguments take it, as a real lane's line would
 * make them), the registry to add its binding, and the schema gains its two tables.
 *
 * What it holds: the run keeps the lane's images onto its own fields; its totals, its day caps and
 * its room are its own and support's never move; its cap rule is its own (no staff email); the staff
 * route asks its read capability, not support's; staff delete, the erase and the sweep's drift check
 * work through its binding; support's binding never finds its rows. **And the two lanes never read
 * each other's**, each side asserted on its own: a day full in one lane is not full in the other (for
 * everyone and for one sender, both ways); a claim refuses a full room without a fetch and an attach
 * refuses it with the claim's check bypassed, each by its own lane's total, both ways; and the
 * nightly drift check leaves a kept image of either lane on its live message, file, row and total.
 * The real registry refuses a lane it has no binding for.
 */

import { crc32, deflateSync } from 'node:zlib';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type EmailImageBinding, emailImageLanes } from './lib/emailImageLanes';
import {
  dayCapReached,
  deleteKeptImage,
  eraseImagesOfMessage,
  findKeptImage,
  imageContentType,
  imageFactsOf,
  imageListsOf,
  queueImages,
  sweepImages,
} from './lib/emailImages';
import { countKept, imageTotals } from './lib/emailImageTotals';
import { ReadBudget } from './lib/readBudget';
import type { AttachmentFetch } from './lib/resendInbound';
import { SUPPORT_IMAGE_LANE } from './lib/supportEmailImages';
import schema from './schema';

// ── The test lane ────────────────────────────────────────────────────────────────────────────────

/**
 * Its caps: two a note, one sender's three a day, everyone's four, a room of 4,000 bytes, four
 * described, and near at half of each (its own share, not support's).
 */
const NOTES_CAPS = vi.hoisted(() => ({
  perMessage: 2,
  perSenderDay: 3,
  perDay: 4,
  bytesPerDay: 1_000_000,
  bytesMax: 4_000,
  listed: 4,
  nearShare: 0.5,
}));
/** What the lane heard of its caps (its own rule: a list, never a staff email). */
const heard = vi.hoisted(() => [] as string[]);

/** The lane's line, as a real lane adds one: its name, its message table and its parent table. */
vi.mock('./lib/enums', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/enums')>();
  const tables = [
    ...real.EMAIL_IMAGE_LANE_TABLES,
    { lane: 'notes', message: 'testNotes', parent: 'testBoards' },
  ];
  return { ...real, EMAIL_IMAGE_LANE_TABLES: tables };
});

type Note = {
  _id: string;
  boardId: string;
  photos?: { imageId: string; storageId: string; type: string; bytes: number; name: string }[];
  waiting?: number;
  skipped?: { filename: string; contentType: string; size: number; why: string }[];
};
type Db = {
  normalizeId(table: string, id: string): string | null;
  get(id: string): Promise<unknown>;
  patch(id: string, value: Record<string, unknown>): Promise<void>;
};
const db = (ctx: unknown) => (ctx as { db: Db }).db;

/** **The `notes` binding**: everything the mechanism asks of a lane, on tables of its own. */
const NOTES = vi.hoisted(() => {
  const waitingAfter = (note: Note) => {
    const left = (note.waiting ?? 1) - 1;
    return { waiting: left > 0 ? left : undefined };
  };
  const binding = {
    lane: 'notes',
    messageTable: 'testNotes',
    caps: NOTES_CAPS,
    // Admin-only: a moderator holds support's read, never this.
    readCapability: 'people.trustScore',
    deleteCapability: 'people.role',
    messageRow: 'supportMessage',
    storedFacts: [],
    async messageOf(ctx: unknown, messageId: string) {
      const id = db(ctx).normalizeId('testNotes', messageId);
      return id === null ? null : ((await db(ctx).get(id)) as Note | null);
    },
    belongsTo: (note: Note, parentId: string) => note.boardId === parentId,
    async parentExists(ctx: unknown, parentId: string) {
      const id = db(ctx).normalizeId('testBoards', parentId);
      return id !== null && (await db(ctx).get(id)) !== null;
    },
    idOf: (note: Note) => note._id,
    carriesImages: () => true,
    imagesOn: (note: Note) => note.photos ?? [],
    pendingOn: (note: Note) => note.waiting ?? 0,
    async attachKept(ctx: unknown, note: Note, image: NonNullable<Note['photos']>[number]) {
      await db(ctx).patch(note._id, {
        photos: [...(note.photos ?? []), image],
        ...waitingAfter(note),
      });
    },
    async listNotKept(ctx: unknown, note: Note, listing: NonNullable<Note['skipped']>[number]) {
      await db(ctx).patch(note._id, {
        skipped: [...(note.skipped ?? []), listing],
        ...waitingAfter(note),
      });
    },
    async markRemoved(ctx: unknown, note: Note, image: NonNullable<Note['photos']>[number]) {
      const left = (note.photos ?? []).filter((p) => p.imageId !== image.imageId);
      await db(ctx).patch(note._id, {
        photos: left.length > 0 ? left : undefined,
        skipped: [
          ...(note.skipped ?? []),
          { filename: image.name, contentType: 'image/png', size: image.bytes, why: 'removed' },
        ],
      });
    },
    async onCapReached(_ctx: unknown, cap: string) {
      heard.push(cap);
    },
    async onCapNear(_ctx: unknown, near: { cap: string }) {
      heard.push(near.cap);
    },
  };
  return binding as unknown as EmailImageBinding;
});

vi.mock('./lib/emailImageLanes', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/emailImageLanes')>();
  return {
    ...real,
    emailImageLanes: {
      of: (lane: string) => (lane === 'notes' ? NOTES : real.emailImageLanes.of(lane)),
      all: () => [...real.emailImageLanes.all(), NOTES],
    },
  };
});

/** The stubbed attachment fetch: each attachment id's bytes (an unknown id is not found), counted. */
const fetched = vi.hoisted(() => new Map<string, Uint8Array<ArrayBuffer>>());
const fetches = vi.hoisted(() => ({ n: 0 }));
vi.mock('./lib/resendInbound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/resendInbound')>()),
  fetchImageAttachment: async (
    _emailId: string,
    attachmentId: string,
  ): Promise<AttachmentFetch> => {
    fetches.n++;
    const bytes = fetched.get(attachmentId);
    return bytes ? { ok: true, bytes } : { ok: false, error: 'notFound' };
  },
}));

// ── The schema: support's (its unions take the lane's line), and the lane's two tables ──────────

const testSchema = defineSchema({
  ...schema.tables,
  testBoards: defineTable({ name: v.string() }),
  testNotes: defineTable({
    boardId: v.id('testBoards'),
    photos: v.optional(
      v.array(
        v.object({
          imageId: v.string(),
          storageId: v.string(),
          type: v.string(),
          bytes: v.number(),
          name: v.string(),
          width: v.number(),
          height: v.number(),
          orientation: v.optional(v.number()),
          ordinal: v.optional(v.number()),
        }),
      ),
    ),
    waiting: v.optional(v.number()),
    skipped: v.optional(
      v.array(
        v.object({
          filename: v.string(),
          contentType: v.string(),
          size: v.number(),
          why: v.string(),
        }),
      ),
    ),
  }),
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(testSchema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-14T15:00:00Z');
/** A job's time is a millisecond or so past the call that scheduled it. */
const EPS = 500;
const PAT = 'pat@example.test';
const WEB = 'https://app.example.test';

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type, 'latin1'), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** A real `w`×`h` grayscale PNG, carrying `planted` in a `tEXt` chunk. */
function png(w: number, h: number, planted: string): Uint8Array<ArrayBuffer> {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const rows = new Uint8Array((w + 1) * h).map((_, i) => (i % (w + 1) === 0 ? 0 : i % 251));
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from(`GPS\0${planted}`, 'latin1')),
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
const PLANTED = '43.7022N,72.2896W';

async function person(t: T, subject: string, role: 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 100 * 86_400_000,
      email: `${subject}@example.test`,
    }),
  );
}

type Job = { _id: string; name: string; scheduledTime: number; args: unknown[] };
/** The jobs each harness has run (convex-test keeps them listed). */
const ran = new WeakMap<T, Set<string>>();
/** Every image job due by now, in time order (the keep run and its watch), each run once. */
async function runImages(t: T, to = Date.now()) {
  const done = ran.get(t) ?? new Set<string>();
  ran.set(t, done);
  for (;;) {
    const jobs = (await t.run((ctx) =>
      ctx.db.system.query('_scheduled_functions').collect(),
    )) as Job[];
    const due = jobs
      .filter(
        (j) => !done.has(j._id) && j.scheduledTime <= to + EPS && j.name.startsWith('emailImages'),
      )
      .sort((a, b) => a.scheduledTime - b.scheduledTime)[0];
    if (due === undefined) return jobs;
    done.add(due._id);
    const args = due.args[0] as never;
    if (due.name === 'emailImagesKeep:keep') await t.action(internal.emailImagesKeep.keep, args);
    else if (due.name === 'emailImages:watch') await t.mutation(internal.emailImages.watch, args);
  }
}

/** A board and a note on it, with `n` images emailed to it (`a1`…), queued as its lane's filing does. */
async function noteWith(t: T, n: number, from = PAT, prefix = 'n') {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
  for (const [i, id] of ids.entries()) fetched.set(id, png(4 + i, 3, PLANTED));
  return t.run(async (ctx) => {
    const boardId = await ctx.db.insert('testBoards' as never, { name: 'board' } as never);
    const noteId = await ctx.db.insert(
      'testNotes' as never,
      { boardId, waiting: Math.min(n, NOTES_CAPS.perMessage) } as never,
    );
    await queueImages(ctx, NOTES, {
      messageId: noteId,
      parentId: boardId,
      emailId: `email_${prefix}`,
      fromEmail: from,
      candidates: ids.map((id) => ({
        attachmentId: id,
        filename: `${id}.png`,
        contentType: 'image/png',
        size: 100,
      })),
      now: Date.now(),
    });
    return { boardId: boardId as string, noteId: noteId as string };
  });
}
const noteOf = (t: T, id: string) =>
  t.run(async (ctx) => (await ctx.db.get(id as Id<'testNotes' & never>)) as unknown as Note);
const totals = (t: T, lane: 'support' | 'notes') =>
  t.run((ctx) => imageTotals(ctx, lane as 'support'));
const files = (t: T) => t.run((ctx) => ctx.db.system.query('_storage').collect());
const holds = (hay: Uint8Array, needle: string) =>
  Buffer.from(hay).includes(Buffer.from(needle, 'latin1'));

beforeEach(() => {
  // Timers faked too, so the scheduler runs nothing on its own: `runImages` drives it.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  fetched.clear();
  fetches.n = 0;
  heard.length = 0;
  vi.stubEnv('WEB_APP_URL', `${WEB}/`);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ── What the lane proves ─────────────────────────────────────────────────────────────────────────

describe('a second lane, through the same mechanism', () => {
  test('keeps its images end to end onto its own fields, cleaned, at its own per-message cap', async () => {
    const t = harness();
    // Three emailed; the lane's cap is two a note, so its filing queues two.
    const { noteId } = await noteWith(t, 3);
    const jobs = await runImages(t);
    expect(jobs.map((j) => (j.args[0] as { lane?: string }).lane)).toEqual(['notes', 'notes']);

    const note = await noteOf(t, noteId);
    expect(note.photos?.map((p) => p.name)).toEqual(['n1.png', 'n2.png']);
    expect(note.waiting).toBeUndefined();
    // A view reads the lane's own lists (`photos`, `waiting`) through its binding.
    expect(imageFactsOf(imageListsOf(NOTES, note)).images.map((i) => i.name)).toEqual([
      'n1.png',
      'n2.png',
    ]);
    expect(imageListsOf(NOTES, { ...note, waiting: 1 }).pending).toBe(1);
    expect(note.skipped).toBeUndefined();
    const rows = (await t.run((ctx) =>
      ctx.db.query('emailImages').collect(),
    )) as Doc<'emailImages'>[];
    expect(rows.map((r) => [r.lane, r.state, r.messageId])).toEqual([
      ['notes', 'kept', noteId],
      ['notes', 'kept', noteId],
    ]);
    // Cleaned: the planted location is in neither stored file.
    for (const photo of note.photos ?? []) {
      const bytes = await t.run(async (ctx) =>
        (await ctx.storage.get(photo.storageId as Id<'_storage'>))?.arrayBuffer(),
      );
      expect(holds(new Uint8Array(bytes as ArrayBuffer), PLANTED)).toBe(false);
    }
    // Its own total; support's never moved.
    const bytes = (note.photos ?? []).reduce((n, p) => n + p.bytes, 0);
    expect(await totals(t, 'notes')).toEqual({ bytes, count: 2 });
    expect(await totals(t, 'support')).toEqual({ bytes: 0, count: 0 });
  });

  test('its day caps are its own: full for it, untouched for support, and its own rule hears it', async () => {
    const t = harness();
    // Two notes of two from one sender, then one more: everyone's four a day is the lane's.
    await noteWith(t, 2, PAT, 'a');
    await noteWith(t, 2, 'sam@example.test', 'b');
    await runImages(t);
    const { noteId } = await noteWith(t, 1, 'lee@example.test', 'c');
    await runImages(t);
    const note = await noteOf(t, noteId);
    expect(note.photos).toBeUndefined();
    expect(note.skipped).toEqual([
      { filename: 'c1.png', contentType: 'image/png', size: 100, why: 'dayFull' },
    ]);
    // Near at its own half (the second image kept), then full twice: the fourth image filled
    // everyone's count, and the fifth was refused for it. The mechanism calls at each; how often
    // anyone is told is the lane's own throttle.
    expect(heard).toEqual(['dayNear', 'dayFull', 'dayFull']);
    // No staff email: that is support's rule, not the mechanism's.
    const jobs = (await t.run((ctx) =>
      ctx.db.system.query('_scheduled_functions').collect(),
    )) as Job[];
    expect(jobs.filter((j) => j.name.startsWith('operatorAlerts'))).toEqual([]);
    // Support's day is empty, for everyone and for this sender.
    const now = Date.now();
    expect(await t.run((ctx) => dayCapReached(ctx, NOTES, PAT, now, 0))).toBe('count');
    expect(await t.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, PAT, now, 0))).toBeNull();
  });

  test('its room is its own: full at its ceiling, its file let go, while support’s is empty', async () => {
    const t = harness();
    await t.run((ctx) => countKept(ctx, 'notes' as 'support', NOTES_CAPS.bytesMax));
    const before = (await files(t)).length;
    const { noteId } = await noteWith(t, 1);
    await runImages(t);
    const note = await noteOf(t, noteId);
    expect(note.skipped?.map((s) => s.why)).toEqual(['storageFull']);
    expect(heard).toEqual(['storageFull']);
    expect(fetches.n).toBe(0);
    expect((await files(t)).length).toBe(before);
    expect(await totals(t, 'notes')).toEqual({ bytes: NOTES_CAPS.bytesMax, count: 1 });
    expect(await totals(t, 'support')).toEqual({ bytes: 0, count: 0 });
  });

  test('the attach keeps the facts of the row’s own lane: this one keeps none, so a real capture time handed to it is not stored', async () => {
    const t = harness();
    const { noteId } = await noteWith(t, 1);
    const claim = await claimFirst(t, noteId);
    expect(claim).not.toBeNull();
    const { out } = await attachStored(t, claim as NonNullable<typeof claim>, png(4, 3, PLANTED), {
      takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 },
    });
    expect(out).toBe('kept');
    const note = await noteOf(t, noteId);
    expect(note.photos).toHaveLength(1);
    expect(note.photos?.[0]).not.toHaveProperty('takenAt');
    expect(NOTES.storedFacts).toEqual([]);
    // Support's lane, which keeps the time, would have: the binding asked is the row's.
    expect(SUPPORT_IMAGE_LANE.storedFacts).toEqual(['takenAt']);
  });

  test('the staff route asks the lane’s own read capability', async () => {
    const t = harness();
    await person(t, 'user_mod', 'moderator');
    await person(t, 'user_admin', 'admin');
    const { noteId } = await noteWith(t, 1);
    await runImages(t);
    const photo = (await noteOf(t, noteId)).photos?.[0];
    const get = (subject: string) =>
      t
        .withIdentity({ subject })
        .fetch(`/email-image?id=${photo?.imageId}`, { headers: { Origin: WEB } });
    // A moderator holds support's read (`inbox.support.read`), not this lane's (admin only).
    expect((await get('user_mod')).status).toBe(404);
    const res = await get('user_admin');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  test('staff delete, the erase and the drift check work through its binding; support’s never finds its rows', async () => {
    const t = harness();
    const { noteId } = await noteWith(t, 2);
    await runImages(t);
    const [first, second] = (await noteOf(t, noteId)).photos ?? [];
    const firstId = first?.imageId as Id<'emailImages'>;

    // Support's binding never reaches another lane's row.
    expect(await t.run((ctx) => findKeptImage(ctx, SUPPORT_IMAGE_LANE, firstId))).toBe('imageGone');
    // Deleted by staff: off its note, listed removed, off its total.
    await t.run(async (ctx) => {
      const found = await findKeptImage(ctx, NOTES, firstId);
      if (typeof found === 'string') throw new Error(found);
      await deleteKeptImage(ctx, NOTES, found, Date.now());
    });
    const note = await noteOf(t, noteId);
    expect(note.photos?.map((p) => p.imageId)).toEqual([second?.imageId]);
    expect(note.skipped?.map((s) => s.why)).toEqual(['removed']);
    expect(await totals(t, 'notes')).toEqual({ bytes: second?.bytes, count: 1 });

    // Erased with its note: the file and its bytes gone.
    await t.run((ctx) => eraseImagesOfMessage(ctx, NOTES, note, Date.now(), new ReadBudget()));
    expect(await files(t)).toEqual([]);
    expect(await totals(t, 'notes')).toEqual({ bytes: 0, count: 0 });

    // A note deleted without its images: the sweep's drift check lets them go by the lane's binding.
    const other = await noteWith(t, 1, PAT, 'd');
    await runImages(t);
    expect((await totals(t, 'notes')).count).toBe(1);
    await t.run((ctx) => ctx.db.delete(other.noteId as Id<'testNotes' & never>));
    let drift: string | null | false = null;
    for (let pass = 0; pass < 10; pass++) {
      const out = await t.run((ctx) => sweepImages(ctx, emailImageLanes, Date.now(), drift));
      drift = out.drift;
      if (!out.more) break;
    }
    expect(await files(t)).toEqual([]);
    expect(await totals(t, 'notes')).toEqual({ bytes: 0, count: 0 });
  });
});

// ── The two lanes never read each other's ───────────────────────────────────────────────────────

const SAM = 'sam@example.test';

/**
 * `n` images kept today on one live support message, from `from` — each with a stored file and
 * counted on support's total when `stored`.
 */
async function supportKept(t: T, n: number, from: string, stored = false) {
  return t.run(async (ctx) => {
    const ticketId = await ctx.db.insert('supportTickets', {
      category: 'other',
      body: 'live',
      status: 'open',
      createdAt: Date.now(),
    });
    const messageId = await ctx.db.insert('supportMessages', {
      ticketId,
      kind: 'inbound',
      body: 'live',
      createdAt: Date.now(),
    });
    for (let i = 0; i < n; i++) {
      const storageId = stored ? await ctx.storage.store(new Blob(['s'])) : undefined;
      await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: i,
        state: 'kept',
        createdAt: Date.now(),
        fromEmail: from,
        runs: 1,
        keptAt: Date.now() - 1,
        bytes: 1,
        ...(storageId ? { storageId } : {}),
      });
      if (stored) await countKept(ctx, 'support', 1);
    }
    return messageId;
  });
}

/** `n` notes rows kept today from `from`, on one live note (no file: only the day caps read them). */
async function notesKept(t: T, n: number, from: string) {
  const { boardId, noteId } = await noteWith(t, 0);
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('emailImages', {
        lane: 'notes' as 'support',
        messageId: noteId as Id<'supportMessages'>,
        parentId: boardId as Id<'supportTickets'>,
        ordinal: i,
        state: 'kept',
        createdAt: Date.now(),
        fromEmail: from,
        runs: 1,
        keptAt: Date.now() - 1,
        bytes: 1,
      });
    }
  });
}

/** A note's first image claimed through the real mutation (its lane's room asked there). */
const claimFirst = (t: T, noteId: string) =>
  t.mutation(internal.emailImages.claim, {
    lane: 'notes' as 'support',
    messageId: noteId as Id<'supportMessages'>,
    after: -1,
  });

/** A file stored under the claim's tag and handed to the real attach (its lane's room asked there). */
async function attachStored(
  t: T,
  claim: { imageId: Id<'emailImages'>; claimedAt: number },
  bytes: Uint8Array<ArrayBuffer>,
  facts?: { takenAt: { local: string; offsetMinutes?: number } },
) {
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([bytes], { type: imageContentType('png', claim.imageId) })),
  );
  const out = await t.mutation(internal.emailImages.attach, {
    lane: 'notes' as 'support',
    imageId: claim.imageId,
    claimedAt: claim.claimedAt,
    storageId,
    type: 'png',
    bytes: bytes.length,
    width: 4,
    height: 3,
    ...(facts !== undefined ? { facts } : {}),
  });
  return { out, storageId };
}

describe('the two lanes never read each other’s', () => {
  test('a day full in one lane is not full in the other: everyone’s and one sender’s, both ways', async () => {
    const t = harness();
    const now = Date.now();
    // Support kept more today than notes allows in a day, all from one sender: past both of notes'
    // day caps, were they read across lanes or as support's.
    await supportKept(t, NOTES_CAPS.perDay + 1, PAT);
    expect(await t.run((ctx) => dayCapReached(ctx, NOTES, PAT, now, 0))).toBeNull();
    expect(await t.run((ctx) => dayCapReached(ctx, NOTES, SAM, now, 0))).toBeNull();
    // The reverse: notes kept more than support allows, everyone's and one sender's.
    await notesKept(t, SUPPORT_IMAGE_LANE.caps.perDay + 1, SAM);
    expect(await t.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, SAM, now, 0))).toBeNull();
    expect(await t.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, PAT, now, 0))).toBeNull();
    // Each lane's own still counts.
    expect(await t.run((ctx) => dayCapReached(ctx, NOTES, SAM, now, 0))).toBe('count');
    await supportKept(t, SUPPORT_IMAGE_LANE.caps.perSenderDay, PAT);
    expect(await t.run((ctx) => dayCapReached(ctx, SUPPORT_IMAGE_LANE, PAT, now, 0))).toBe(
      'sender',
    );
  });

  test('a claim asks its own lane’s room: refused without a fetch when its own is full, never by the other’s', async () => {
    // Notes' room full, support's empty: refused at the claim, and nothing fetched.
    const full = harness();
    await full.run((ctx) => countKept(ctx, 'notes' as 'support', NOTES_CAPS.bytesMax));
    const a = await noteWith(full, 1);
    expect(await claimFirst(full, a.noteId)).toBeNull();
    expect((await noteOf(full, a.noteId)).skipped?.map((s) => s.why)).toEqual(['storageFull']);
    expect(fetches.n).toBe(0);

    // Support's room full, notes' empty: claimed.
    const other = harness();
    await other.run((ctx) => countKept(ctx, 'support', SUPPORT_IMAGE_LANE.caps.bytesMax));
    const b = await noteWith(other, 1);
    expect(await claimFirst(other, b.noteId)).toMatchObject({ ordinal: 0 });
  });

  test('an attach asks its own lane’s room, with the claim’s check behind it: refused by its own, never by the other’s', async () => {
    const bytes = png(4, 3, PLANTED);
    // Claimed with room; notes' room fills before the attach, support's stays empty.
    const full = harness();
    const a = await noteWith(full, 1);
    const claimA = await claimFirst(full, a.noteId);
    if (claimA === null) throw new Error('not claimed');
    await full.run((ctx) => countKept(ctx, 'notes' as 'support', NOTES_CAPS.bytesMax - 1));
    const refused = await attachStored(full, claimA, bytes);
    expect(refused.out).toBe('storageFull');
    expect((await files(full)).map((f) => f._id)).not.toContain(refused.storageId);
    expect(await totals(full, 'notes')).toEqual({ bytes: NOTES_CAPS.bytesMax - 1, count: 1 });

    // Support's room full, notes' empty: kept, onto notes' own total.
    const other = harness();
    await other.run((ctx) => countKept(ctx, 'support', SUPPORT_IMAGE_LANE.caps.bytesMax));
    const b = await noteWith(other, 1);
    const claimB = await claimFirst(other, b.noteId);
    if (claimB === null) throw new Error('not claimed');
    expect((await attachStored(other, claimB, bytes)).out).toBe('kept');
    expect(await totals(other, 'notes')).toEqual({ bytes: bytes.length, count: 1 });
    expect(await totals(other, 'support')).toEqual({
      bytes: SUPPORT_IMAGE_LANE.caps.bytesMax,
      count: 1,
    });
  });

  test('the nightly drift check leaves a kept image of either lane on its live message: file, row and total', async () => {
    const t = harness();
    const { noteId } = await noteWith(t, 1);
    await runImages(t);
    expect((await noteOf(t, noteId)).photos).toHaveLength(1);
    await supportKept(t, 1, PAT, true);
    // And one orphan, so the check is seen at work in the same sweep.
    const orphan = await noteWith(t, 1, SAM, 'o');
    await runImages(t);
    await t.run((ctx) => ctx.db.delete(orphan.noteId as Id<'testNotes' & never>));
    const orphanRows = (await t.run((ctx) => ctx.db.query('emailImages').collect())).filter(
      (r) => r.messageId === orphan.noteId,
    );
    const orphanFile = orphanRows[0]?.storageId;
    const rowsBefore = await t.run((ctx) => ctx.db.query('emailImages').collect());
    const filesBefore = await files(t);
    const notesBefore = await totals(t, 'notes');
    const supportBefore = await totals(t, 'support');
    expect(supportBefore).toEqual({ bytes: 1, count: 1 });

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let drift: string | null | false = null;
    let leftBehind = 0;
    for (let pass = 0; pass < 10; pass++) {
      const out = await t.run((ctx) => sweepImages(ctx, emailImageLanes, Date.now(), drift));
      leftBehind += out.leftBehind;
      drift = out.drift;
      if (!out.more) break;
    }
    expect(leftBehind).toBe(1);
    expect((await t.run((ctx) => ctx.db.query('emailImages').collect())).map((r) => r._id)).toEqual(
      rowsBefore.filter((r) => r.messageId !== orphan.noteId).map((r) => r._id),
    );
    expect((await files(t)).map((f) => f._id)).toEqual(
      filesBefore.filter((f) => f._id !== orphanFile).map((f) => f._id),
    );
    const orphanBytes = orphanRows[0]?.bytes ?? 0;
    expect(await totals(t, 'notes')).toEqual({
      bytes: notesBefore.bytes - orphanBytes,
      count: notesBefore.count - 1,
    });
    expect(await totals(t, 'support')).toEqual(supportBefore);
  });
});

test('the real registry: support’s binding, and a refusal for a lane it has none for', async () => {
  const real =
    await vi.importActual<typeof import('./lib/emailImageLanes')>('./lib/emailImageLanes');
  expect(real.emailImageLanes.of('support')).toBe(SUPPORT_IMAGE_LANE);
  expect(real.emailImageLanes.all()).toEqual([SUPPORT_IMAGE_LANE]);
  expect(() => real.emailImageLanes.of('notes')).toThrow('email images: no binding for lane notes');
});

test('support’s binding reads back only its own tables’ ids: another lane’s are no message and no parent', async () => {
  const t = harness();
  const { boardId, noteId } = await noteWith(t, 0);
  const as = <X>(id: string) => id as X;
  expect(await t.run((ctx) => SUPPORT_IMAGE_LANE.messageOf(ctx, as(noteId)))).toBeNull();
  expect(await t.run((ctx) => SUPPORT_IMAGE_LANE.parentExists(ctx, as(boardId)))).toBe(false);
  expect(await t.run((ctx) => SUPPORT_IMAGE_LANE.messageOf(ctx, as('not-an-id')))).toBeNull();
});
