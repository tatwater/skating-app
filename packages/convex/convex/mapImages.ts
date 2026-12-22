'use node';

/**
 * **The server's map images** (B08 §8; B09 §5.2, §6.3): core's `shareMapSvg` rasterized by resvg
 * (WebAssembly, an external package: `convex.json`), for the group share's maps and the invitation's.
 *
 * The renderer is handed two fonts and nothing else (no system fonts): Saira at weight 600, the
 * credit's, and Noto Sans at the same weight behind it for the letters Saira lacks
 * (`packages/convex/fonts/`). They are the only text an image carries.
 *
 * Node, because the rasterizer reads its WebAssembly from disk; this file holds one action, the
 * invitation's map, and no queries or mutations (Convex's rule for `"use node"` files).
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { shareMapFrame, shareMapSvg } from '@skating/core';
import { v } from 'convex/values';
import { NOTO_FONT_BASE64, SAIRA_FONT_BASE64 } from '../fonts/renderFontData';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, internalAction } from './_generated/server';
import { mapDeleteDelayMs } from './lib/groupShares';

let ready: Promise<void> | null = null;
let fonts: Uint8Array[] | null = null;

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

/** The two fonts' bytes, decoded once per warm instance. */
function fontBuffers(): Uint8Array[] {
  fonts ??= [SAIRA_FONT_BASE64, NOTO_FONT_BASE64].map(
    (b64) => new Uint8Array(Buffer.from(b64, 'base64')),
  );
  return fonts;
}

/** One SVG as a PNG, at its own size (the SVG is drawn at `SHARE_MAP_SCALE`×). */
export async function rasterize(svg: string): Promise<Uint8Array> {
  await rasterizer();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: { fontBuffers: fontBuffers(), defaultFontFamily: 'Saira' },
  });
  return resvg.render().asPng();
}

/**
 * Internal: **the invitation's map** (B09 §5.2), scheduled when a skate is kept with its track: the
 * owner's own track, unclipped (only they receive it), on its lake, with the device's credit inside
 * it. Drawn, stored, and put on the skate in one step; a skate gone or posted meanwhile keeps
 * nothing, and the file is deleted here. Handed only the skate's id: the track is read here.
 */
export const drawInviteMap = internalAction({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, { activityId }): Promise<boolean> => {
    const plan = await ctx.runQuery(internal.skateInvitations.inviteMapPlan, { activityId });
    if (plan === null) return false;
    const frame = shareMapFrame(plan);
    if (frame === null) return false;
    const png = await rasterize(shareMapSvg(plan, frame));
    const storageId = await ctx.storage.store(
      new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }),
    );
    let kept = false;
    try {
      kept = await ctx.runMutation(internal.skateInvitations.attachInviteMap, {
        activityId,
        storageId,
      });
    } catch {
      console.warn('invite map: a map was not attached; its file is deleted');
    }
    if (!kept) await letGo(ctx, storageId);
    return kept;
  },
});

/**
 * A just-stored map no skate names, deleted; when storage refuses, the group share's retrying file
 * job holds its only pointer until it goes, so a file of someone's track is never just dropped.
 */
async function letGo(ctx: ActionCtx, storageId: Id<'_storage'>): Promise<void> {
  try {
    await ctx.storage.delete(storageId);
  } catch {
    await ctx.scheduler
      .runAfter(mapDeleteDelayMs(0), internal.groupShares.deleteMapFiles, {
        storageIds: [storageId],
        attempt: 1,
      })
      .catch(() => console.error('invite map: an unattached file could not be scheduled'));
  }
}
