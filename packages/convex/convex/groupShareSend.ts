'use node';

/**
 * **A share's send** (B08 §8, §17; D451, D462), scheduled at its `sendAfter`: claim it (the claim
 * re-checks everything and reads the post as it is now), draw each report's map — from what the
 * claim read and its lake's outline, as an SVG (core's `shareMapSvg`), rasterized here by resvg (WebAssembly, an external package: `convex.json`) and stored once per
 * share — then send the whole post to each group: from "Pat Skater via Gli" at
 * `GROUP_MEMBER_EMAIL`, replies to the skater, under an idempotency key per share and group, each
 * send logged as `groupPost` with the author's profile. Sent when any group took it; otherwise
 * failed, `outcomeUnknown` when an answer never came (never sent again).
 *
 * Node, because the rasterizer reads its WebAssembly from disk; this file holds the one action and
 * no queries or mutations (Convex's rule for `"use node"` files).
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { groupSenderFrom, mintRefCode, SHARE_MAP_HEIGHT, SHARE_MAP_WIDTH } from '@skating/core';
import { type GroupPostSection, groupPostEmail } from '@skating/email';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, internalAction } from './_generated/server';
import { clerkAddressState, clerkEmailLookup } from './lib/clerkEmail';
import { groupMemberAddress } from './lib/groupMail';
import {
  type ClaimedMap,
  claimedMapSvg,
  mapDeleteDelayMs,
  type ShareClaim,
} from './lib/groupShares';
import { sendHud } from './lib/hudMail';
import type { SendOutcome } from './lib/resend';
import { sentOutcomeOf } from './lib/sentEmails';

let ready: Promise<void> | null = null;

/** Load the rasterizer's WebAssembly once per warm instance. */
function rasterizer(): Promise<void> {
  if (ready === null) {
    const require = createRequire(import.meta.url);
    const path = require.resolve('@resvg/resvg-wasm/index_bg.wasm');
    ready = initWasm(readFileSync(path)).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** One SVG as a PNG, at its own size (the SVG is drawn at `SHARE_MAP_SCALE`×). */
export async function rasterize(svg: string): Promise<Uint8Array> {
  await rasterizer();
  const resvg = new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } });
  const png = resvg.render().asPng();
  return png;
}

/**
 * Where replies go: the chosen address while Clerk still has it verified (or can't say: it was
 * verified when it was set), else the sign-in one — when Clerk has it unverified, or no longer has it.
 */
async function replyAddress(
  claim: ShareClaim,
): Promise<{ kind: 'found'; address: string } | { kind: 'none' } | { kind: 'error' }> {
  if (claim.replyTo !== null && claim.replyChosen) {
    const state = await clerkAddressState(claim.clerkUserId, claim.replyTo);
    if (state === 'verified' || state === null) return { kind: 'found', address: claim.replyTo };
  } else if (claim.replyTo !== null) {
    return { kind: 'found', address: claim.replyTo };
  }
  if (claim.signIn !== null) return { kind: 'found', address: claim.signIn };
  const lookup = await clerkEmailLookup(claim.clerkUserId);
  if (lookup.kind === 'error') return { kind: 'error' };
  return lookup.kind === 'found' ? { kind: 'found', address: lookup.email } : { kind: 'none' };
}

/**
 * One map: drawn with its lake's outline (read now, one lake per read), rasterized, stored, and on
 * the share at once (so no file is ever stored that nothing
 * points at for longer than one step). Its address, or `null` when it won't draw, store or attach
 * (a file stored but not attached is deleted here), or `lost` when the claim no longer stands.
 */
async function storeMap(
  ctx: ActionCtx,
  shareId: Id<'groupShares'>,
  claimedAt: number,
  reportId: Id<'reports'>,
  map: ClaimedMap,
): Promise<string | null | 'lost'> {
  let storageId: Id<'_storage'>;
  try {
    const outline = await ctx.runQuery(internal.groupShares.outline, {
      waterBodyId: map.waterBodyId,
    });
    const svg = claimedMapSvg(map, outline);
    if (svg === null) return null;
    const png = await rasterize(svg);
    storageId = await ctx.storage.store(
      new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }),
    );
  } catch (err) {
    // Its words too: a bare name left the live test's missing WebAssembly file to be found by hand.
    console.warn(
      'group share: a map was not drawn',
      err instanceof Error ? `${err.name}: ${err.message.slice(0, 300)}` : 'error',
    );
    return null;
  }
  try {
    const kept = await ctx.runMutation(internal.groupShares.attachMaps, {
      shareId,
      claimedAt,
      maps: [{ reportId, storageId }],
    });
    if (!kept) return 'lost';
  } catch {
    console.warn('group share: a map was not attached; its file is deleted');
    try {
      await ctx.storage.delete(storageId);
    } catch {
      // Storage refused too: a retrying job holds the file's only pointer until it goes.
      await ctx.scheduler
        .runAfter(mapDeleteDelayMs(0), internal.groupShares.deleteMapFiles, {
          storageIds: [storageId],
          attempt: 1,
        })
        .catch(() =>
          console.error('group share: an unattached map file could not be scheduled for deletion'),
        );
    }
    return null;
  }
  return await ctx.storage.getUrl(storageId);
}

export const send = internalAction({
  args: { shareId: v.id('groupShares') },
  handler: async (ctx, { shareId }) => {
    const claim = await ctx.runMutation(internal.groupShares.claim, { shareId });
    if (claim === null) return; // canceled, gone, already claimed, or failed at the claim
    const { claimedAt } = claim;
    const fail = (why: 'unconfigured' | 'noAddress' | 'sendFailed' | 'outcomeUnknown') =>
      ctx.runMutation(internal.groupShares.finish, {
        shareId,
        claimedAt,
        finish: { kind: 'failed', why },
      });
    // Asked again at send: the deployment's variables may have changed since the claim.
    const member = groupMemberAddress();
    if (member === null) {
      await fail('unconfigured');
      return;
    }
    const reply = await replyAddress(claim);
    if (reply.kind === 'error') {
      // Nothing sent and nothing learned: the watch sends again.
      await ctx.runMutation(internal.groupShares.release, { shareId, claimedAt });
      return;
    }
    if (reply.kind === 'none') {
      await fail('noAddress');
      return;
    }
    // The maps: each drawn, stored, and on the share before any email can carry its address. A
    // map that won't draw, store or attach leaves its section without one (its hazards named in the
    // facts instead); the words still go.
    const sections: GroupPostSection[] = [];
    for (const { reportId, map, factsWithoutMap, ...words } of claim.email.sections) {
      const section: GroupPostSection = { ...words };
      if (map !== undefined) {
        const drawn = await storeMap(ctx, shareId, claimedAt, reportId, map);
        if (drawn === 'lost') return; // the claim no longer stands; its maps are already handled
        if (drawn !== null) {
          section.map = {
            src: drawn,
            alt: map.alt,
            width: SHARE_MAP_WIDTH,
            height: SHARE_MAP_HEIGHT,
          };
        } else if (factsWithoutMap !== undefined) {
          section.facts = factsWithoutMap;
        }
      }
      sections.push(section);
    }
    const content = groupPostEmail({ ...claim.email, sections });
    const from = groupSenderFrom(claim.displayName, member);
    const sentTo: Id<'skatingGroups'>[] = [];
    let unknown = false;
    let unconfigured = false;
    let rateLimited = false;
    for (const group of claim.groups) {
      const refCode = mintRefCode();
      let outcome: SendOutcome;
      try {
        outcome = await sendHud(content, {
          to: group.address,
          from,
          replyTo: reply.address,
          context: 'group share',
          idempotencyKey: `group-share/${shareId}/${group.id}`,
          refCode,
          kind: 'groupPost',
          meter: ctx,
        });
      } catch {
        outcome = { kind: 'unknown', code: 'threw' };
      }
      try {
        await ctx.runMutation(internal.sentEmails.record, {
          kind: 'groupPost',
          refCode,
          profileId: claim.authorId,
          sentAt: Date.now(),
          ...sentOutcomeOf(outcome),
        });
      } catch {
        console.warn('group share: its send-log row was not written');
      }
      if (outcome.kind === 'accepted') sentTo.push(group.id);
      else if (outcome.kind === 'unknown') unknown = true;
      else if (outcome.code === 'unconfigured') unconfigured = true;
      else if (outcome.code === 'rateLimited') rateLimited = true;
    }
    if (sentTo.length > 0) {
      await ctx.runMutation(internal.groupShares.finish, {
        shareId,
        claimedAt,
        finish: { kind: 'sent', groupIds: sentTo, replyTo: reply.address },
      });
      return;
    }
    if (!unknown && !unconfigured && rateLimited) {
      // Resend said "not now" and sent nothing: let the claim go, and the watch sends again.
      await ctx.runMutation(internal.groupShares.release, { shareId, claimedAt });
      return;
    }
    await fail(unknown ? 'outcomeUnknown' : unconfigured ? 'unconfigured' : 'sendFailed');
  },
});
