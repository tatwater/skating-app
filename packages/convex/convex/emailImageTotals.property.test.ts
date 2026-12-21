/**
 * **The room for kept images, held by random histories.** The total (`emailImageTotals`) is the
 * one number the ceiling is checked against, so it has to be exact on every path: random sequences
 * of emails filed, images kept (each a file of a random size), runs that die holding a claim, emails
 * erased, a message deleted by a deleter that forgot its images, a kept image deleted by staff,
 * deletes the storage refuses, the watch and the daily sweep — through the real functions — and
 * after **every** step:
 *
 * - the total's bytes are the sum of the sizes of the files it counts, and its count how many: a
 *   file is counted while it is stored and a `kept` row, or a `doomed` tombstone carrying `bytes`,
 *   names it (a file a dead run stored and the window search lets go was never counted);
 * - the bytes recorded on a counted row are its file's own size;
 * - the total never passes the ceiling, and is never held at zero (that would mean a file taken off
 *   twice);
 * - staff are told about the room at most once a New York day, and on the day of every step that
 *   kept a file landing on the ceiling or refused one for it;
 * - staff are told the room is near at most once a New York day, only by a step that kept a file
 *   taking the total from below three-quarters of the ceiling to at or past it, never by the step
 *   that told them it was full nor on a day they were already told so, and on the day of every step
 *   that crossed it without filling it, unless the room's full email went earlier that day.
 *
 * The ceiling is shrunk to a few kilobytes here so a history reaches it; nothing else is mocked but
 * the storage's delete, refused when a step says so.
 */

import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Doc, Id } from './_generated/dataModel';
import { emailImageLanes } from './lib/emailImageLanes';
import {
  ACTION_LIFETIME_MS,
  attachImage,
  claimImage,
  deleteKeptImage,
  IMAGE_WATCH_MS,
  imageContentType,
  SWEEP_DEAD_AFTER_MS,
  sweepImages,
  watchImages,
} from './lib/emailImages';
import { imageTotals } from './lib/emailImageTotals';
import { ReadBudget } from './lib/readBudget';
import { newYorkDate } from './lib/seasonWatchEmails';
import { eraseImagesOf, keptImageOf, SUPPORT_IMAGE_LANE } from './lib/supportEmailImages';
import schema from './schema';

const CEILING = vi.hoisted(() => 3_000);
vi.mock('@skating/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@skating/core')>();
  return {
    ...real,
    SUPPORT_IMAGE_BYTES_MAX: CEILING,
    SUPPORT_IMAGE_CAPS: { ...real.SUPPORT_IMAGE_CAPS, bytesMax: CEILING },
  };
});
const blobs = vi.hoisted(() => ({ refuse: false }));
vi.mock('./lib/storageBlobs', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/storageBlobs')>();
  return {
    ...real,
    deleteStoredBlob: (...args: Parameters<typeof real.deleteStoredBlob>) =>
      blobs.refuse ? Promise.resolve('storage refused') : real.deleteStoredBlob(...args),
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const START = Date.parse('2026-12-14T15:00:00Z');
const SENDERS = ['a@example.test', 'b@example.test', 'c@example.test', 'd@example.test'];
const HELD = 'support images: the kept total would go below zero; held at zero';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(START);
  blobs.refuse = false;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Step =
  | { kind: 'email'; images: number; sender: number }
  | { kind: 'keep'; message: number; size: number; exact: boolean; refuse: boolean }
  | { kind: 'die'; message: number; size: number }
  | { kind: 'erase'; message: number; refuse: boolean }
  | { kind: 'forget'; message: number }
  | { kind: 'staffDelete'; message: number; image: number; refuse: boolean }
  | { kind: 'watch'; message: number; refuse: boolean }
  | { kind: 'sweep'; refuse: boolean };

/** Keeping weighted up, so a history of thirty steps reaches the ceiling often. */
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('email' as const),
      images: fc.integer({ min: 1, max: 5 }),
      sender: fc.integer({ min: 0, max: SENDERS.length - 1 }),
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('keep' as const),
      message: fc.nat(),
      size: fc.integer({ min: 1, max: 2_500 }),
      // A file sized to the room left, so histories land on the ceiling exactly.
      exact: fc.boolean(),
      refuse: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('die' as const),
      message: fc.nat(),
      size: fc.integer({ min: 1, max: 2_500 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('erase' as const),
      message: fc.nat(),
      refuse: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('forget' as const), message: fc.nat() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('staffDelete' as const),
      message: fc.nat(),
      image: fc.nat(),
      refuse: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('watch' as const),
      message: fc.nat(),
      refuse: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('sweep' as const), refuse: fc.boolean() }),
  },
);

/** A run's claim, and its file stored under the row's tag (what `keep` does before it attaches). */
async function claimAndStore(t: T, messageId: Id<'supportMessages'>, size: number) {
  const now = Date.now();
  const claim = await t.run((ctx) => claimImage(ctx, SUPPORT_IMAGE_LANE, messageId, -1, now));
  if (claim === null) return null;
  const storageId = await t.run((ctx) =>
    ctx.storage.store(
      new Blob([new Uint8Array(size)], { type: imageContentType('png', claim.imageId) }),
    ),
  );
  return { claim, storageId, now };
}

async function apply(
  t: T,
  ticketId: Id<'supportTickets'>,
  messages: Id<'supportMessages'>[],
  s: Step,
) {
  const pick = (n: number): Id<'supportMessages'> | null =>
    messages.length === 0 ? null : (messages[n % messages.length] ?? null);
  vi.setSystemTime(Date.now() + 1_000);
  switch (s.kind) {
    case 'email': {
      const id = await t.run(async (ctx) => {
        const now = Date.now();
        const messageId = await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'inbound',
          body: 'photos',
          createdAt: now,
          imagesPending: s.images,
        });
        for (let i = 0; i < s.images; i++) {
          await ctx.db.insert('emailImages', {
            lane: 'support',
            messageId,
            parentId: ticketId,
            ordinal: i,
            state: 'pending',
            createdAt: now,
            emailId: `e${messageId}`,
            attachmentId: `a${i}`,
            fromEmail: SENDERS[s.sender],
            filename: `p${i}.png`,
            contentType: 'image/png',
            size: 1_000,
            runs: 0,
          });
        }
        return messageId;
      });
      messages.push(id);
      return;
    }
    case 'keep': {
      const messageId = pick(s.message);
      if (messageId === null) return;
      const left = CEILING - (await t.run((ctx) => imageTotals(ctx, 'support'))).bytes;
      const size = s.exact && left > 0 ? left : s.size;
      const held = await claimAndStore(t, messageId, size);
      if (held === null) return;
      blobs.refuse = s.refuse;
      await t.run((ctx) =>
        attachImage(
          ctx,
          emailImageLanes,
          {
            ...held.claim,
            lane: 'support',
            storageId: held.storageId,
            type: 'png',
            bytes: size,
            width: 1,
            height: 1,
          },
          Date.now(),
        ),
      );
      return;
    }
    case 'die': {
      const messageId = pick(s.message);
      if (messageId !== null) await claimAndStore(t, messageId, s.size);
      return;
    }
    case 'erase':
    case 'forget': {
      const messageId = pick(s.message);
      if (messageId === null) return;
      messages.splice(messages.indexOf(messageId), 1);
      blobs.refuse = s.kind === 'erase' && s.refuse;
      await t.run(async (ctx) => {
        const message = (await ctx.db.get(messageId)) as Doc<'supportMessages'>;
        if (s.kind === 'erase') await eraseImagesOf(ctx, message, Date.now(), new ReadBudget());
        await ctx.db.delete(messageId);
      });
      return;
    }
    case 'staffDelete': {
      // `support.deleteImage`'s own part: the image found as it finds it, then deleted.
      const messageId = pick(s.message);
      if (messageId === null) return;
      blobs.refuse = s.refuse;
      await t.run(async (ctx) => {
        const images = (await ctx.db.get(messageId))?.images ?? [];
        const image = images[s.image % Math.max(1, images.length)];
        if (image === undefined) return;
        const kept = await keptImageOf(ctx, image.imageId);
        if (typeof kept !== 'string')
          await deleteKeptImage(ctx, SUPPORT_IMAGE_LANE, kept, Date.now());
      });
      return;
    }
    case 'watch': {
      const messageId = pick(s.message);
      if (messageId === null) return;
      vi.setSystemTime(Date.now() + ACTION_LIFETIME_MS + IMAGE_WATCH_MS);
      blobs.refuse = s.refuse;
      await t.run((ctx) => watchImages(ctx, SUPPORT_IMAGE_LANE, messageId, 2, Date.now()));
      return;
    }
    case 'sweep': {
      vi.setSystemTime(Date.now() + SWEEP_DEAD_AFTER_MS + 2 * 3_600_000);
      blobs.refuse = s.refuse;
      let drift: string | null | false = null;
      for (let pass = 0; pass < 30; pass++) {
        const out = await t.run((ctx) => sweepImages(ctx, emailImageLanes, Date.now(), drift));
        drift = out.drift;
        if (!out.more) break;
      }
      return;
    }
  }
}

/** The invariant, read whole (the histories are small); whether an image was refused for room. */
async function holds(t: T): Promise<boolean> {
  const { files, rows, totals } = await t.run(async (ctx) => ({
    files: await ctx.db.system.query('_storage').collect(),
    rows: await ctx.db.query('emailImages').collect(),
    totals: await imageTotals(ctx, 'support'),
  }));
  const size = new Map(files.map((f) => [f._id as string, f.size]));
  const counted = new Map<string, number>();
  for (const r of rows) {
    if (r.storageId === undefined || !size.has(r.storageId)) continue;
    if (r.state === 'kept' || (r.state === 'doomed' && r.bytes !== undefined)) {
      expect(counted.has(r.storageId)).toBe(false);
      expect(r.bytes).toBe(size.get(r.storageId));
      counted.set(r.storageId, r.bytes as number);
    }
  }
  const sum = [...counted.values()].reduce((n, b) => n + b, 0);
  expect(totals).toEqual({ bytes: sum, count: counted.size });
  expect(totals.bytes).toBeLessThanOrEqual(CEILING);
  expect(warn).not.toHaveBeenCalledWith(HELD);
  return rows.some((r) => r.why === 'storageFull');
}

/** The room's near mark: three-quarters of the shrunk ceiling, as core's `nearMarksOf` gives it. */
const NEAR = Math.ceil(CEILING * 0.75);

/** The staff emails of a kind scheduled so far: each one's New York day. */
const alertDays = (
  jobs: { name: string; args: unknown[]; scheduledTime: number }[],
  kind: string,
) =>
  jobs
    .filter(
      (j) =>
        j.name === 'operatorAlerts:broadcastToStaff' &&
        (j.args[0] as { kind: string }).kind === kind,
    )
    .map((j) => newYorkDate(j.scheduledTime));

/**
 * What the room's alerts are checked against: the rows refused for room, the total, and how many
 * of each alert there were, before a step.
 */
type Before = {
  refused: Set<string>;
  count: number;
  bytes: number;
  full: number;
  fullDays: string[];
  near: number;
};
async function before(t: T): Promise<Before> {
  const { rows, totals, jobs } = await t.run(async (ctx) => ({
    rows: await ctx.db.query('emailImages').collect(),
    totals: await imageTotals(ctx, 'support'),
    jobs: await ctx.db.system.query('_scheduled_functions').collect(),
  }));
  const refused = rows.filter((r) => r.why === 'storageFull').map((r) => r._id as string);
  return {
    refused: new Set(refused),
    count: totals.count,
    bytes: totals.bytes,
    full: alertDays(jobs, 'supportImagesFull').length,
    fullDays: alertDays(jobs, 'supportImagesFull'),
    near: alertDays(jobs, 'supportImagesNearFull').length,
  };
}

/**
 * The room's alerts after a step: the full one at most once a New York day, and on this step's day if
 * it kept a file landing on the ceiling or refused one for room; the near one at most once a day,
 * new only on a step that kept a file crossing the mark and told no fill, and on this step's day if
 * it did. Whether the step filled the room exactly, and whether it crossed the mark.
 */
async function roomAlertHolds(t: T, was: Before): Promise<{ filled: boolean; crossed: boolean }> {
  const { rows, totals, jobs } = await t.run(async (ctx) => ({
    rows: await ctx.db.query('emailImages').collect(),
    totals: await imageTotals(ctx, 'support'),
    jobs: await ctx.db.system.query('_scheduled_functions').collect(),
  }));
  const today = newYorkDate(Date.now());
  const days = alertDays(jobs, 'supportImagesFull');
  expect(new Set(days).size).toBe(days.length);
  const refused = rows.some((r) => r.why === 'storageFull' && !was.refused.has(r._id));
  const kept = totals.count > was.count;
  const filled = kept && totals.bytes === CEILING;
  if (refused || filled) expect(days).toContain(today);

  const near = alertDays(jobs, 'supportImagesNearFull');
  expect(new Set(near).size).toBe(near.length);
  const crossed = kept && was.bytes < NEAR && totals.bytes >= NEAR && !filled;
  const toldFullToday = was.fullDays.includes(today);
  if (near.length > was.near) {
    expect(crossed).toBe(true);
    expect(days.length).toBe(was.full);
    expect(toldFullToday).toBe(false);
  }
  if (crossed && !toldFullToday) expect(near).toContain(today);
  return { filled, crossed };
}

/**
 * A pinned seed and a random one (the policy of the web sheet's property tests,
 * `sheetStore.propertyRuns.ts`). The pinned run is the same histories on every build, so what it
 * says about them is reproducible: they reach the ceiling, land on it exactly and cross the near
 * mark, which is what makes the property say something at its edge. A random seed can't promise
 * that: now and then none of its sixty histories crosses the mark without filling the room, and a
 * build went red on exactly that (2026-12-20). So the random run checks the property alone and
 * keeps the search widening. A failure prints its seed.
 */
const PINNED_SEED = 20261214;

test.each([
  { seed: PINNED_SEED, named: String(PINNED_SEED) },
  { seed: undefined, named: 'random' },
])(
  'the total is exactly what is stored and counted, and never past the ceiling (seed $named)',
  async ({ seed }) => {
    let reached = 0;
    let filled = 0;
    let crossed = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 10, maxLength: 30 }), async (steps) => {
        vi.setSystemTime(START);
        warn.mockClear();
        const t = harness();
        const ticketId = await t.run((ctx) =>
          ctx.db.insert('supportTickets', {
            category: 'other',
            body: 'photos',
            status: 'open',
            createdAt: START,
          }),
        );
        const messages: Id<'supportMessages'>[] = [];
        let full = false;
        for (const s of steps) {
          const was = await before(t);
          await apply(t, ticketId, messages, s);
          // Counted at any step: a later erase deletes the refused rows with their message.
          if (await holds(t)) full = true;
          const room = await roomAlertHolds(t, was);
          if (room.filled) filled++;
          if (room.crossed) crossed++;
        }
        if (full) reached++;
      }),
      { numRuns: 60, endOnFailure: true, ...(seed === undefined ? {} : { seed }) },
    );
    if (seed === undefined) return;
    // The pinned histories reach the ceiling, land on it exactly and cross the near mark.
    expect(reached).toBeGreaterThan(0);
    expect(filled).toBeGreaterThan(0);
    expect(crossed).toBeGreaterThan(0);
  },
);
