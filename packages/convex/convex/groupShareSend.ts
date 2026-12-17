'use node';

/**
 * **A share's send** (B08 §8, §17; D451, D457), scheduled at its `sendAfter`: claim it (the claim
 * re-checks everything and reads the post as it is now), draw each report's map — the claim's SVG,
 * rasterized here by resvg (WebAssembly, an external package: `convex.json`) and stored once per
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
import { internalAction } from './_generated/server';
import { clerkAddressVerified, clerkEmailLookup } from './lib/clerkEmail';
import { groupMemberAddress } from './lib/groupMail';
import type { ShareClaim } from './lib/groupShares';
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

/** Where replies go: the chosen address while Clerk still has it verified, else the sign-in one. */
async function replyAddress(
  claim: ShareClaim,
): Promise<{ kind: 'found'; address: string } | { kind: 'none' } | { kind: 'error' }> {
  if (claim.replyTo !== null && claim.replyChosen) {
    // `null` is Clerk unreachable: the address was verified when it was set, so it stands.
    const verified = await clerkAddressVerified(claim.clerkUserId, claim.replyTo);
    if (verified !== false) return { kind: 'found', address: claim.replyTo };
  } else if (claim.replyTo !== null) {
    return { kind: 'found', address: claim.replyTo };
  }
  if (claim.signIn !== null) return { kind: 'found', address: claim.signIn };
  const lookup = await clerkEmailLookup(claim.clerkUserId);
  if (lookup.kind === 'error') return { kind: 'error' };
  return lookup.kind === 'found' ? { kind: 'found', address: lookup.email } : { kind: 'none' };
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
    // The maps: drawn, stored, and on the share before any email can carry their addresses.
    const sections: GroupPostSection[] = [];
    const stored: Array<{ reportId: Id<'reports'>; storageId: Id<'_storage'> }> = [];
    for (const { reportId, svg, mapAlt, ...words } of claim.email.sections) {
      const section: GroupPostSection = { ...words };
      if (svg !== undefined) {
        try {
          const png = await rasterize(svg);
          const storageId = await ctx.storage.store(
            new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }),
          );
          stored.push({ reportId, storageId });
          const src = await ctx.storage.getUrl(storageId);
          if (src !== null) {
            section.map = {
              src,
              alt: mapAlt ?? `Map of ${words.lake}`,
              width: SHARE_MAP_WIDTH,
              height: SHARE_MAP_HEIGHT,
            };
          }
        } catch (err) {
          // A map that won't draw leaves its section without one; the words still go.
          console.warn(
            'group share: a map was not drawn',
            err instanceof Error ? err.name : 'error',
          );
        }
      }
      sections.push(section);
    }
    if (stored.length > 0) {
      const kept = await ctx.runMutation(internal.groupShares.attachMaps, {
        shareId,
        claimedAt,
        maps: stored,
      });
      if (!kept) return; // the claim no longer stands; its maps are already deleted
    }
    const content = groupPostEmail({ ...claim.email, sections });
    const from = groupSenderFrom(claim.displayName, member);
    const sentTo: Id<'skatingGroups'>[] = [];
    let unknown = false;
    let unconfigured = false;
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
    }
    if (sentTo.length > 0) {
      await ctx.runMutation(internal.groupShares.finish, {
        shareId,
        claimedAt,
        finish: { kind: 'sent', groupIds: sentTo, replyTo: reply.address },
      });
      return;
    }
    await fail(unknown ? 'outcomeUnknown' : unconfigured ? 'unconfigured' : 'sendFailed');
  },
});
