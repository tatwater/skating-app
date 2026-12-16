/**
 * **Machinery › Notifications › Groups** (B08-3a, B08 §8–§9; D446, D447, D452): the skating groups
 * and the group archive, for admins.
 *
 * - **`groups()`** — every group (the table holds at most core's `SKATING_GROUPS_MAX`), by name.
 * - **`days({ day })`** — the archive's day counter for the {@link DAYS_SHOWN} UTC days ending with
 *   `day` (`groupMailDays.by_day_group`, a day range, at most a row per group and one unmatched a
 *   day): what shows the member address working. Counts only.
 * - **`deletion({ id })`** — one deletion by address as it runs: how many it has deleted, how many
 *   messages from before it are still coming in (`waiting`, while it finishes), and whether it is
 *   done. Never the address.
 * - **`saveGroup(...)`** — add a group, or change one: its name, posting address, states, and the
 *   test and active flags. `machinery.notifications` (admins). Refused, thrown, one sentence each (a
 *   toast, D268): fields core's `skatingGroupFields` refuses, an address another group has, a list
 *   already at its cap, an id that's gone. One audit row (`save_skating_group`).
 * - **`deleteMailFrom({ address })`** — every archived message whose sender folds to the address
 *   (`lib/authEmail.inboxOf`: a `+tag` and Gmail's dots don't hide one), as self-continuing pages
 *   ({@link continueDelete}); the first page in the press's own transaction. Then it waits for the
 *   messages that arrived before it and are still being fetched (one may be that person's, its
 *   sender known only once fetched), looking again every five minutes, and makes its last pass once
 *   none are (`lib/groupMail.deletionStep`). Only rows whose sender is known are touched (never one
 *   still being fetched, whose sender reads as the group's), and each stays as a tombstone (its id
 *   and time), so a redelivered webhook can't bring it back. A deletion record counts them.
 *   `machinery.notifications`. One audit row (`delete_group_mail`) on the presser's own record that
 *   names no address. The day counter is not rewritten.
 * - **`seed()`** (internal) — the four groups from core's `SKATING_GROUPS`, each added only when no
 *   group has its address: idempotent, so it can be run on any deployment at any time. Held to the
 *   list's cap like every other add: a group it had no room for is skipped and reported.
 * - **`addGroup(...)`** (internal) — one group from the command line (`convex run`), a test group
 *   unless `test: false`: how a deployment's own groups (dev's test groups) go in without an admin
 *   session. Core's fields and caps, as `saveGroup`; an address already in the list is kept as it is
 *   (idempotent). No audit row: no person pressed it.
 *
 * Every read is `machinery.read` (admin). Nothing here returns a message's sender, subject or words:
 * the archive is read by no feature (D447).
 */

import {
  googleGroupAddress,
  KNOWN_STATE_CODES,
  parseEmailAddress,
  SKATING_GROUPS,
  SKATING_GROUPS_MAX,
  skatingGroupFields,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { inboxOf } from './lib/authEmail';
import { allGroups, deletionStep, groupMailDayOf } from './lib/groupMail';

/** How many UTC days the counts reach back, today included. */
export const DAYS_SHOWN = 14;
const DAY_MS = 86_400_000;

/** One group, as the console draws it. */
export const skatingGroupView = v.object({
  id: v.id('skatingGroups'),
  name: v.string(),
  address: v.string(),
  states: v.array(v.string()),
  test: v.boolean(),
  active: v.boolean(),
  updatedAt: v.number(),
});

/** One day counter row: a UTC midnight, a group (`null`: unmatched) and its counts. */
export const groupMailDayView = v.object({
  day: v.number(),
  groupId: v.union(v.id('skatingGroups'), v.null()),
  count: v.number(),
  failed: v.number(),
  capped: v.number(),
});

/** `days`' answer: the window's first and last day, and every counter row in it. */
export const groupMailDaysView = v.object({
  from: v.number(),
  to: v.number(),
  rows: v.array(groupMailDayView),
});

/** A deletion by address, as it runs. */
export const groupMailDeletionView = v.object({
  startedAt: v.number(),
  deleted: v.number(),
  /** Messages from before it still coming in, while it finishes; 0 otherwise. */
  waiting: v.number(),
  done: v.boolean(),
});

/** The press's receipt: its audit row (no undo) and the deletion record to watch. */
export const deleteMailReceipt = v.object({
  actionId: v.id('moderationActions'),
  deletionId: v.id('groupMailDeletes'),
});

/** The save's receipt: its audit row and the group's id. */
export const saveGroupReceipt = v.object({
  actionId: v.id('moderationActions'),
  groupId: v.id('skatingGroups'),
});

/** The refusals, each one sentence (a toast's words). */
export const GROUP_ADDRESS_TAKEN = 'Another group already uses that address.';
export const GROUPS_FULL = `The list holds at most ${SKATING_GROUPS_MAX} groups.`;
export const GROUP_GONE = 'That group isn’t in the list anymore. Reload and try again.';
export const NOT_AN_ADDRESS = 'That isn’t an email address. Write it as name@example.com.';

const viewOf = (g: Doc<'skatingGroups'>) => ({
  id: g._id,
  name: g.name,
  address: g.address,
  states: g.states,
  test: g.test,
  active: g.active,
  updatedAt: g.updatedAt,
});

export const groups = query({
  args: {},
  returns: v.array(skatingGroupView),
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    const rows = await allGroups(ctx);
    return rows.map(viewOf).sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const days = query({
  args: { day: v.number() },
  returns: groupMailDaysView,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'machinery.read');
    const to = groupMailDayOf(args.day);
    const from = to - (DAYS_SHOWN - 1) * DAY_MS;
    const rows = await ctx.db
      .query('groupMailDays')
      .withIndex('by_day_group', (q) => q.gte('day', from).lte('day', to))
      .take(DAYS_SHOWN * (SKATING_GROUPS_MAX + 1));
    return {
      from,
      to,
      rows: rows.map((r) => ({
        day: r.day,
        groupId: r.groupId,
        count: r.count,
        failed: r.failed ?? 0,
        capped: r.capped ?? 0,
      })),
    };
  },
});

export const deletion = query({
  args: { id: v.string() },
  returns: v.union(groupMailDeletionView, v.null()),
  handler: async (ctx, { id }) => {
    await requireCapability(ctx, 'machinery.read');
    const key = ctx.db.normalizeId('groupMailDeletes', id);
    const row = key === null ? null : await ctx.db.get(key);
    return row === null
      ? null
      : {
          startedAt: row.startedAt,
          deleted: row.deleted,
          waiting: row.done ? 0 : (row.waiting ?? 0),
          done: row.done,
        };
  },
});

/** The group at `address`, if any: one `eq` on the unique address. */
function groupAt(ctx: MutationCtx, address: string) {
  return ctx.db
    .query('skatingGroups')
    .withIndex('by_address', (q) => q.eq('address', address))
    .first();
}

/** `saveGroup`'s and `addGroup`'s fields, checked, or the refusal thrown (one sentence). */
function checkedFields(args: { name: string; address: string; states: readonly string[] }) {
  if (args.states.length > KNOWN_STATE_CODES.length * 2) {
    throw new ConvexError(`A group's states are among ${KNOWN_STATE_CODES.join(', ')}.`);
  }
  const checked = skatingGroupFields(args);
  if (!checked.ok) throw new ConvexError(checked.why);
  return checked.fields;
}

export const saveGroup = mutation({
  args: {
    /** The group to change; absent adds one. */
    id: v.optional(v.id('skatingGroups')),
    name: v.string(),
    address: v.string(),
    states: v.array(v.string()),
    test: v.boolean(),
    active: v.boolean(),
  },
  returns: saveGroupReceipt,
  handler: async (ctx, args) => {
    const me = await requireCapability(ctx, 'machinery.notifications');
    const fields = checkedFields(args);
    const now = Date.now();
    const holder = await groupAt(ctx, fields.address);
    if (holder !== null && holder._id !== args.id) throw new ConvexError(GROUP_ADDRESS_TAKEN);
    let groupId: Id<'skatingGroups'>;
    if (args.id !== undefined) {
      const existing = await ctx.db.get(args.id);
      if (existing === null) throw new ConvexError(GROUP_GONE);
      await ctx.db.patch(args.id, {
        ...fields,
        test: args.test,
        active: args.active,
        updatedAt: now,
      });
      groupId = args.id;
    } else {
      if ((await allGroups(ctx)).length >= SKATING_GROUPS_MAX) throw new ConvexError(GROUPS_FULL);
      groupId = await ctx.db.insert('skatingGroups', {
        ...fields,
        test: args.test,
        active: args.active,
        updatedAt: now,
      });
    }
    const actionId = await writeAudit(ctx, {
      actorId: me._id,
      action: 'save_skating_group',
      targetType: 'skatingGroup',
      targetId: groupId,
      reason:
        args.id === undefined
          ? composed`Added the group ${fields.name}`
          : composed`Changed the group ${fields.name}`,
      metadata: {
        added: args.id === undefined,
        states: fields.states.join(' '),
        test: args.test,
        active: args.active,
      },
      createdAt: now,
    });
    return { actionId, groupId };
  },
});

export const deleteMailFrom = mutation({
  args: { address: v.string() },
  returns: deleteMailReceipt,
  handler: async (ctx, args) => {
    const me = await requireCapability(ctx, 'machinery.notifications');
    const parsed = args.address.length > 400 ? null : parseEmailAddress(args.address.trim());
    if (parsed === null) throw new ConvexError(NOT_AN_ADDRESS);
    const senderKey = inboxOf(parsed.email);
    const now = Date.now();
    const deletionId = await ctx.db.insert('groupMailDeletes', {
      startedAt: now,
      deleted: 0,
      done: false,
    });
    const record = await ctx.db.get(deletionId);
    // The first step in the press's own transaction; the rest schedule themselves.
    if (record !== null) await deletionStep(ctx, record, senderKey);
    const actionId = await writeAudit(ctx, {
      actorId: me._id,
      action: 'delete_group_mail',
      targetType: 'user',
      targetId: me._id,
      // Never the address: the request was to forget it.
      reason: composed`Deleted the group archive’s messages from one address`,
      createdAt: now,
    });
    return { actionId, deletionId };
  },
});

/** The next step of a deletion by address (`lib/groupMail.deletionStep`): a page, or a look again. */
export const continueDelete = internalMutation({
  args: { deletionId: v.id('groupMailDeletes'), senderKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { deletionId, senderKey }) => {
    const record = await ctx.db.get(deletionId);
    // The record went with the July clear: the archive is empty of it anyway.
    if (record === null || record.done) return null;
    const step = await deletionStep(ctx, record, senderKey);
    if (step.done) console.log(`group archive: deleted ${step.deleted} by address`);
    return null;
  },
});

export const seed = internalMutation({
  args: {},
  returns: v.object({ added: v.number(), kept: v.number(), skipped: v.array(v.string()) }),
  handler: async (ctx) => {
    let added = 0;
    let kept = 0;
    const skipped: string[] = [];
    const now = Date.now();
    let size = (await allGroups(ctx)).length;
    for (const group of SKATING_GROUPS) {
      const address = googleGroupAddress(group.slug);
      if ((await groupAt(ctx, address)) !== null) {
        kept++;
        continue;
      }
      // The list's cap holds here too: a group with no room is reported, never squeezed in.
      if (size >= SKATING_GROUPS_MAX) {
        skipped.push(address);
        continue;
      }
      size++;
      await ctx.db.insert('skatingGroups', {
        name: group.name,
        address,
        states: [...group.states].sort(),
        test: false,
        active: true,
        updatedAt: now,
      });
      added++;
    }
    if (skipped.length > 0)
      console.warn(`skating groups: seed skipped ${skipped.length} (list full)`);
    return { added, kept, skipped };
  },
});

export const addGroup = internalMutation({
  args: {
    name: v.string(),
    address: v.string(),
    states: v.array(v.string()),
    /** Absent: a test group (dev's). */
    test: v.optional(v.boolean()),
  },
  returns: v.object({ groupId: v.id('skatingGroups'), added: v.boolean() }),
  handler: async (ctx, args) => {
    const fields = checkedFields(args);
    const holder = await groupAt(ctx, fields.address);
    if (holder !== null) return { groupId: holder._id, added: false };
    if ((await allGroups(ctx)).length >= SKATING_GROUPS_MAX) throw new ConvexError(GROUPS_FULL);
    const groupId = await ctx.db.insert('skatingGroups', {
      ...fields,
      test: args.test ?? true,
      active: true,
      updatedAt: Date.now(),
    });
    return { groupId, added: true };
  },
});
