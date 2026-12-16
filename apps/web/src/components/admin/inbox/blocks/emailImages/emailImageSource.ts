import { IMAGE_CONTENT_TYPES, MAX_CLEAN_GROWTH, MAX_IMAGE_BYTES } from '@skating/core';
import { createContext, useContext } from 'react';

import { isKnownImageType, uprightTransform } from './imageModel';
import { browserDrawsOrientation, type ProbedType } from './orientationProbe';

/**
 * **Where a kept image's bytes come from, and how they are drawn** — the seam the ticket's images
 * are fetched and decoded through, so a story or a test hands its own.
 *
 * The live source (`LiveImageSource`) asks the staff route `GET /email-image?id=<image id>` on the
 * deployment's HTTP origin with the staffer's own sign-in token in an `Authorization: Bearer`
 * header — never a token in a URL, never an `<img src>` at the route — and answers the bytes as a
 * Blob typed from the image's stored type, never the response's. Nothing is fetched before a press.
 */

/** A fetch's answer: the bytes, or why not — `gone` for the route's 404, `failed` for anything else. */
export type ImageFetch = { ok: true; blob: Blob } | { ok: false; why: 'gone' | 'failed' };

/**
 * A HEIC conversion's answer: a JPEG, or why not — `unsupported` when this browser can't convert at
 * all (no workers, no WebAssembly, or a worker that can't be made), `failed` for anything else (a file
 * it couldn't decode, a worker that erred or whose file didn't load, the deadline).
 */
export type HeicConversion =
  | { ok: true; blob: Blob }
  | { ok: false; why: 'unsupported' | 'failed' };

/** What a fetch is asked for: the image's id and the type it was kept as. */
export type ImageAsk = { imageId: string; type: string };

export type EmailImageSource = {
  /**
   * `false` when this source can never fetch: there is no deployment origin to ask (`lib/convexSite`
   * found none). The tiles then draw Show, Show all and Download unavailable, and nothing is said,
   * since trying again would not help. Absent, it can.
   */
  available?: boolean;
  /** The kept image's bytes. Aborted by `signal` when the tile is hidden or unmounted. */
  fetchImage: (image: ImageAsk, signal: AbortSignal) => Promise<ImageFetch>;
  /**
   * A HEIC the browser couldn't draw, converted to one it can (a JPEG). Aborted by `signal`: one
   * converting is stopped at once, one still waiting its turn never starts.
   */
  convertHeic: (blob: Blob, signal: AbortSignal) => Promise<HeicConversion>;
  /** Draws `url` off-screen: its size as the browser draws it, or `null` when it can't. */
  decode: (url: string) => Promise<{ width: number; height: number } | null>;
  /**
   * Whether this browser draws `type`'s EXIF orientation itself (`orientationProbe`): `true`,
   * `false`, or `null` when it can't tell — then nothing is turned.
   */
  drawsOrientation: (type: ProbedType) => Promise<boolean | null>;
  /** The image at `url` drawn upright for its EXIF `orientation`, as a new file; `null` on failure. */
  turn: (url: string, orientation: number) => Promise<Blob | null>;
};

/** Draws an image off-screen by its address: the browser's own decode, never sniffing the browser. */
export async function browserDecode(
  url: string,
): Promise<{ width: number; height: number } | null> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    return null;
  }
  return img.naturalWidth > 0 && img.naturalHeight > 0
    ? { width: img.naturalWidth, height: img.naturalHeight }
    : null;
}

/**
 * Redraws a stored image upright on a canvas, for a browser that drew it without its orientation:
 * the canvas is the shown size, the image drawn under the orientation's transform, saved as a PNG
 * (lossless, so nothing is lost twice).
 */
export async function browserTurn(url: string, orientation: number): Promise<Blob | null> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    return null;
  }
  const { width, height, transform } = uprightTransform(
    orientation,
    img.naturalWidth,
    img.naturalHeight,
  );
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  ctx.setTransform(...transform);
  ctx.drawImage(img, 0, 0);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/** What an image of a type this build doesn't know is saved as: bytes, never something drawn. */
const UNKNOWN_TYPE = 'application/octet-stream';

/**
 * **The most bytes an answer may carry**: the most the server stores (a 10 MB input and what the
 * cleaner may add to it) and a small margin. The route answers no more, so an answer past it is
 * wrong, and refused before it is held in full.
 */
export const SERVED_IMAGE_MAX_BYTES = MAX_IMAGE_BYTES + MAX_CLEAN_GROWTH + 64 * 1024;

/**
 * Lets go of an answer that won't be read: its body canceled, so the connection stops sending, and
 * a cancel that rejects is caught (there is nothing left to do with it). Not awaited: an answer
 * already refused waits on nothing.
 */
function release(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

/**
 * An answer's body, or `null` past {@link SERVED_IMAGE_MAX_BYTES}: by its `Content-Length` before a
 * byte is read, and by what is read, the read stopped there.
 */
async function boundedBody(response: Response): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(response.headers.get('Content-Length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > SERVED_IMAGE_MAX_BYTES) {
    release(response);
    return null;
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SERVED_IMAGE_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/**
 * The live fetch: `GET <site>/email-image?id=<image id>` with the staffer's token in the
 * `Authorization` header, no cookies, never cached, never redirected. Only the route's 404 is
 * `gone` (every refusal there is the same 404, so nothing can tell them apart); no site, no token,
 * a network error, a redirect, a 5xx, or an answer that isn't exactly the image's own type are all
 * `failed`, so a press can try again, and so is an answer larger than the route ever serves
 * ({@link SERVED_IMAGE_MAX_BYTES}). The bytes are typed from the image's stored type, never from
 * the answer; an image of a type this build doesn't know is any image the route answers, typed as
 * plain bytes, so it can only be downloaded.
 */
export function fetchFromRoute({
  site,
  token,
  fetcher = (input, init) => fetch(input, init),
}: {
  site: string | null;
  token: () => Promise<string | null>;
  fetcher?: (input: string, init: RequestInit) => Promise<Response>;
}): EmailImageSource['fetchImage'] {
  return async ({ imageId, type }, signal) => {
    if (site === null) return { ok: false, why: 'failed' };
    let bearer: string | null;
    try {
      bearer = await token();
    } catch {
      return { ok: false, why: 'failed' };
    }
    if (bearer === null || bearer === '') return { ok: false, why: 'failed' };
    let response: Response;
    try {
      response = await fetcher(`${site}/email-image?id=${encodeURIComponent(imageId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${bearer}` },
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal,
      });
    } catch {
      return { ok: false, why: 'failed' };
    }
    // Every answer refused before its body is read lets go of that body.
    if (response.status === 404) {
      release(response);
      return { ok: false, why: 'gone' };
    }
    if (!response.ok) {
      release(response);
      return { ok: false, why: 'failed' };
    }
    const known = isKnownImageType(type) ? IMAGE_CONTENT_TYPES[type] : null;
    const answered = response.headers.get('Content-Type')?.trim().toLowerCase() ?? '';
    if (known === null ? !answered.startsWith('image/') : answered !== known) {
      release(response);
      return { ok: false, why: 'failed' };
    }
    try {
      const bytes = await boundedBody(response);
      return bytes !== null && bytes.byteLength > 0
        ? { ok: true, blob: new Blob([bytes], { type: known ?? UNKNOWN_TYPE }) }
        : { ok: false, why: 'failed' };
    } catch {
      return { ok: false, why: 'failed' };
    }
  };
}

/**
 * The HEIC converter, loaded only when a HEIC fails to draw: its own chunk (and its decoder its own
 * worker file), so nothing of it is in the console's bundle until then. A chunk or a worker file that
 * won't load is `failed` (across a deploy, the old build's names are gone); only a browser with no
 * workers or no WebAssembly, or one that won't make a worker, is `unsupported`.
 */
export const lazyConvertHeic: EmailImageSource['convertHeic'] = async (blob, signal) => {
  try {
    const { convertHeic } = await import('./heic/convertHeic');
    return await convertHeic(blob, signal);
  } catch {
    return { ok: false, why: 'failed' };
  }
};

/**
 * With no source given (a view drawn outside the console, a test of something else), every fetch
 * answers `failed` — nothing is ever asked of a host that isn't the deployment's.
 */
export const NO_IMAGE_SOURCE: EmailImageSource = {
  fetchImage: async () => ({ ok: false, why: 'failed' }),
  convertHeic: async () => ({ ok: false, why: 'failed' }),
  decode: browserDecode,
  drawsOrientation: browserDrawsOrientation,
  turn: browserTurn,
};

export const EmailImageSourceContext = createContext<EmailImageSource>(NO_IMAGE_SOURCE);

/** The source the ticket's images are fetched through. */
export const useEmailImageSource = (): EmailImageSource => useContext(EmailImageSourceContext);
