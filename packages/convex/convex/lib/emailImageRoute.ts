/**
 * **`GET /email-image?id=<image id>`** (B06-6, plan §3.5): a kept email image's bytes, for staff
 * only, routed in `http.ts`.
 *
 * - **Who**: the request's `Authorization: Bearer <token>` is the deployment's own Clerk sign-in
 *   (the same token the app's client sends), and the read is the image's lane's own (its binding's
 *   `readCapability`; support's is `inbox.support.read`). The capability is checked inside the
 *   query the route runs, with the caller's identity.
 * - **What**: an image whose `emailImages` row is `kept` and whose message, under its parent
 *   (support: its ticket), still names it. An unknown id, a malformed one, no sign-in, the wrong capability, an erased image or
 *   a missing file are all **the same 404**, so nothing can tell them apart.
 * - **How it is served**: under the type its bytes are (`image/jpeg`, `image/png`, `image/webp`,
 *   `image/heic`; never anything a browser runs), `X-Content-Type-Options: nosniff`, always
 *   `Content-Disposition: attachment` with its cleaned name, `Cache-Control: private, no-store`,
 *   `Content-Security-Policy: default-src 'none'; sandbox`, no referrer, and a resource policy that
 *   keeps other sites from embedding it. CORS answers the web app's own origin (`WEB_APP_URL`) and
 *   no other, with a preflight for the `Authorization` header.
 *
 * Logs carry outcomes only — never an id, a name or who asked.
 */

import { attachmentDisposition, IMAGE_CONTENT_TYPES } from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';

export const EMAIL_IMAGE_PATH = '/email-image';

/** The longest id the route reads: a Convex id is 32 characters today. */
const MAX_ID_LENGTH = 64;

/** The web app's origin, from `WEB_APP_URL`; `null` when it is unset or not a URL. */
function webOrigin(): string | null {
  const raw = process.env.WEB_APP_URL;
  if (!raw) return null;
  try {
    const origin = new URL(raw).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/** CORS for this request: the web app's origin echoed when it is the one asking, else nothing. */
function corsFor(request: Request): Record<string, string> {
  const origin = webOrigin();
  const asked = request.headers.get('origin');
  if (origin === null || asked !== origin) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

/** The one refusal, whatever the reason. */
function notFound(request: Request): Response {
  return new Response(null, {
    status: 404,
    headers: { ...corsFor(request), 'Cache-Control': 'private, no-store' },
  });
}

/** The preflight: the web app's origin may send `Authorization` with a `GET`. */
export function preflightEmailImage(request: Request): Response {
  return new Response(null, { status: 204, headers: corsFor(request) });
}

/** **One kept image, to staff** — see the module's head. */
export async function serveEmailImage(ctx: ActionCtx, request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (id === '' || id.length > MAX_ID_LENGTH) return notFound(request);
  const image = await ctx.runQuery(internal.emailImages.forRoute, { imageId: id });
  if (image === null) {
    console.log('email-image: not served');
    return notFound(request);
  }
  const file = await ctx.storage.get(image.storageId);
  if (file === null) {
    console.warn('email-image: a kept image’s file is missing');
    return notFound(request);
  }
  console.log(`email-image: served (${image.type})`);
  return new Response(file, {
    status: 200,
    headers: {
      ...corsFor(request),
      'Content-Type': IMAGE_CONTENT_TYPES[image.type],
      'Content-Length': String(file.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': attachmentDisposition(image.name),
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
