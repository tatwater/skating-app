import { useCallback, useEffect, useRef, useState } from 'react';

import { sayRefusal } from '../../../said';
import type { EmailImageSource, ImageFetch } from './emailImageSource';
import {
  downloadNameOf,
  type EmailImage,
  type EmailImageFetchWords,
  isKnownImageType,
  mustTurn,
  pixelsOf,
  showRefusal,
} from './imageModel';
import { isProbedType } from './orientationProbe';

/**
 * **A message's images, each shown only when asked** — the state behind the tiles.
 *
 * - **Nothing is fetched before a press.** *Show* (or *Show all*) fetches through the source; the
 *   bytes become a Blob and an object URL, which is revoked when the image is hidden, deleted, gone
 *   from the message, or the tiles unmount. Whatever is still under way then — the fetch, a HEIC's
 *   conversion (its worker ended at once, or never started if it was waiting), a decode or a turn —
 *   is aborted or dropped, and nothing it makes after that is kept: every step checks the press is
 *   still current, and a URL is made only while it is. A loading tile's lever is *Hide*, so a slow
 *   one can be stopped.
 * - **Drawn by the browser first.** A file it can't draw is a HEIC converted in the browser (the
 *   converter loaded only then), or else said in words — download it to open it. A JPEG, PNG or WebP
 *   whose stored orientation isn't upright is redrawn upright only where this browser draws that
 *   format without it (`orientationProbe`). An image of a type this build doesn't know is never
 *   shown, only downloaded.
 * - **A route that answers 404** (deleted, or its file gone): the inbox's `imageGone` words (support's
 *   "This image isn’t available anymore.") in a toast, and the tile is back at rest. **A fetch that
 *   failed**: its `imageFailed` ("Couldn’t load this image. Try again.") the same way. Each kind is
 *   one toast, by its id ({@link IMAGE_TOAST_IDS}): a *Show all* whose five fetches fail says it once,
 *   updated in place, never five stacked.
 * - **Drawn within a budget** (`imageLimits`), by each image's stored size, never its bytes: one
 *   image past `MAX_SHOWN_PIXELS` (or with no size to count) is never fetched to be shown, and says
 *   so (`imageTooLarge`) from the first draw, since its stored size alone decides it: it is never
 *   offered a Show to refuse; and a Show that would take what the message holds shown, or being shown,
 *   past `MAX_SHOWN_PIXELS_TOGETHER` is refused before anything is fetched (`imageTooMany`), its tile
 *   keeping its Show. An image counts from the moment its Show is accepted, so two quick presses
 *   can't both slip under, and gives its pixels back when it is let go or can't be drawn — and then
 *   every refused image that would now fit is back at rest, its note gone, since "hide one" no longer
 *   holds. *Show all* is the same Show, image by image in order: it shows what fits and leaves the
 *   rest saying why, passing over a too-large one. A too-large image holds nothing and has no lever
 *   but Download: no Show (it never could) and no Hide (nothing is shown).
 * - **Download** saves the file as it was kept, under its cleaned name with the extension its stored
 *   type gives ({@link downloadNameOf}), through a temporary object
 *   URL (the shown copy's bytes when it is shown, else a fetch of its own). A download's fetch is
 *   kept by its image: aborted when that image is deleted here, leaves the message (deleted
 *   elsewhere) or the tiles unmount, and its answer, even one already in, is then never saved and
 *   says nothing (the tile going is what says so, as it is for a shown image). Hiding a shown image
 *   leaves its download be. An image is downloading while any of its downloads is out, so a second
 *   press's answer arriving first doesn't end the first's.
 */

export type TileState =
  | { kind: 'rest' }
  | { kind: 'loading' }
  | { kind: 'shown'; url: string }
  | { kind: 'cant'; words: string }
  /** Never shown, by its stored size alone: nothing is held, and nothing but Download can help. */
  | { kind: 'tooLarge'; words: string }
  /** At rest, and says why its last Show was refused: a Show may try again once one is hidden. */
  | { kind: 'refused'; words: string };

const REST: TileState = { kind: 'rest' };

/** A source that threw is a fetch that failed: the press can try again. */
const FAILED: ImageFetch = { ok: false, why: 'failed' };

/**
 * What an image holds while it is out of rest: its bytes, every URL made for it, its fetch, and the
 * pixels it counts against the message's budget (none once it ends unable to be drawn).
 */
type Held = {
  gen: number;
  blob: Blob | null;
  urls: string[];
  abort: AbortController | null;
  pixels: number;
};

/** The toast each kind of failed load updates in place (`said`'s `id`). */
export const IMAGE_TOAST_IDS = { gone: 'email-image-gone', failed: 'email-image-failed' } as const;

/** A failed load's toast: its words, under its kind's one id. */
function sayLoadFailed(why: 'gone' | 'failed', words: EmailImageFetchWords): void {
  sayRefusal({
    title: why === 'gone' ? words.imageGone : words.imageFailed,
    id: IMAGE_TOAST_IDS[why],
  });
}

/** How long a download's temporary URL lives (the browser has the file by then). */
const DOWNLOAD_URL_MS = 10_000;

export type EmailImageTiles = {
  stateOf: (imageId: string) => TileState;
  show: (image: EmailImage) => void;
  showAll: () => void;
  hide: (imageId: string) => void;
  download: (image: EmailImage) => void;
  /** Whether a download of this image is fetching. */
  downloading: (imageId: string) => boolean;
  /** The image was deleted here: let go of everything it holds, its downloads too. */
  deleted: (imageId: string) => void;
};

export function useEmailImages(
  images: readonly EmailImage[],
  source: EmailImageSource,
  words: EmailImageFetchWords,
): EmailImageTiles {
  const [states, setStates] = useState<ReadonlyMap<string, TileState>>(new Map());
  const [fetching, setFetching] = useState<ReadonlySet<string>>(new Set());
  const held = useRef(new Map<string, Held>());
  const gen = useRef(0);
  const downloads = useRef(new Set<{ url: string; timer: ReturnType<typeof setTimeout> }>());
  /**
   * Each image's download fetches still out, by its id: aborted when that image is deleted here or
   * leaves the message, or the tiles unmount.
   */
  const downloadFetches = useRef(new Map<string, Set<AbortController>>());

  /** The message's images as last drawn, for re-judging a refused Show when pixels come back. */
  const latest = useRef(images);
  latest.current = images;

  const set = useCallback((imageId: string, state: TileState) => {
    setStates((prev) => new Map(prev).set(imageId, state));
  }, []);

  /**
   * Pixels came back (an image let go, or one that can't be drawn): every refused image that would
   * now fit beside what is still held is back at rest, its stale "hide one" note gone. One still too
   * many keeps it. Judged by the budget's own rule, as its Show would judge it.
   */
  const recheckRefused = useCallback(() => {
    setStates((prev) => {
      let open = 0;
      for (const h of held.current.values()) open += h.pixels;
      let next: Map<string, TileState> | null = null;
      for (const [id, state] of prev) {
        if (state.kind !== 'refused') continue;
        const image = latest.current.find((i) => i.imageId === id);
        if (image !== undefined && showRefusal(image, open) !== null) continue;
        next ??= new Map(prev);
        next.set(id, REST);
      }
      return next ?? prev;
    });
  }, []);

  /** Lets go of everything an image holds: its fetch aborted, every URL made for it revoked. */
  const release = useCallback(
    (imageId: string) => {
      const h = held.current.get(imageId);
      if (h === undefined) return;
      h.abort?.abort();
      for (const url of h.urls) URL.revokeObjectURL(url);
      held.current.delete(imageId);
      if (h.pixels > 0) recheckRefused();
    },
    [recheckRefused],
  );

  const hide = useCallback(
    (imageId: string) => {
      release(imageId);
      set(imageId, REST);
    },
    [release, set],
  );

  /** Aborts every download of an image still fetching: its answers are then never saved. */
  const dropDownloads = useCallback((imageId: string) => {
    const out = downloadFetches.current.get(imageId);
    if (out === undefined) return;
    for (const abort of out) abort.abort();
    downloadFetches.current.delete(imageId);
    setFetching((prev) => {
      if (!prev.has(imageId)) return prev;
      const next = new Set(prev);
      next.delete(imageId);
      return next;
    });
  }, []);

  const deleted = useCallback(
    (imageId: string) => {
      dropDownloads(imageId);
      hide(imageId);
    },
    [dropDownloads, hide],
  );

  /**
   * The bytes drawn: the browser's own decode, a HEIC converted, turned upright if it must be.
   * `null` when the press stopped being current before a step that would make something (hidden,
   * deleted, unmounted): what was made before that is the release's to revoke, and nothing is made
   * after it. Its answer is set only while the press is still current (`show`).
   */
  const draw = useCallback(
    async (
      image: EmailImage,
      blob: Blob,
      h: Held,
      current: () => boolean,
      signal: AbortSignal,
    ): Promise<TileState | null> => {
      /** A URL for `bytes`, kept with the image's for its release; only while still current. */
      const keep = (bytes: Blob): string => {
        const url = URL.createObjectURL(bytes);
        h.urls.push(url);
        return url;
      };
      const url = keep(blob);
      const drawn = await source.decode(url);
      if (!current()) return null;
      if (drawn !== null) {
        if (!isProbedType(image.type)) return { kind: 'shown', url };
        const drawsIt = await source.drawsOrientation(image.type);
        if (!current()) return null;
        if (!mustTurn(image.orientation, drawsIt)) return { kind: 'shown', url };
        const turned = await source.turn(url, image.orientation ?? 1);
        if (!current()) return null;
        return turned === null ? { kind: 'shown', url } : { kind: 'shown', url: keep(turned) };
      }
      if (image.type !== 'heic') return { kind: 'cant', words: words.imageCantShow };
      const converted = await source.convertHeic(blob, signal);
      if (!current()) return null;
      if (!converted.ok) {
        return {
          kind: 'cant',
          words: converted.why === 'unsupported' ? words.heicCantShow : words.imageCantShow,
        };
      }
      const jpeg = keep(converted.blob);
      // The last step makes nothing, so no check here: the caller sets an answer only while current.
      const shown = await source.decode(jpeg);
      return shown === null
        ? { kind: 'cant', words: words.imageCantShow }
        : { kind: 'shown', url: jpeg };
    },
    [source, words],
  );

  const show = useCallback(
    (image: EmailImage) => {
      const id = image.imageId;
      if (source.available === false) return;
      if (held.current.has(id) || !isKnownImageType(image.type)) return;
      // The budget, before anything of it is fetched: what is shown or being shown, counted now.
      let open = 0;
      for (const other of held.current.values()) open += other.pixels;
      const refused = showRefusal(image, open);
      // Too large is the tile's from the first draw (`stateOf`): there is nothing to set.
      if (refused === 'tooLarge') return;
      if (refused === 'tooMany') {
        set(id, { kind: 'refused', words: words.imageTooMany });
        return;
      }
      const abort = new AbortController();
      const h: Held = {
        gen: ++gen.current,
        blob: null,
        urls: [],
        abort,
        pixels: pixelsOf(image) ?? 0,
      };
      // Counted from here: a second press this turn sees it.
      held.current.set(id, h);
      set(id, { kind: 'loading' });
      // Still this press's: not hidden, deleted or unmounted since.
      const current = () => held.current.get(id)?.gen === h.gen;
      void (async () => {
        const got = await source
          .fetchImage({ imageId: id, type: image.type }, abort.signal)
          .catch(() => FAILED);
        if (!current()) return;
        if (!got.ok) {
          release(id);
          set(id, REST);
          sayLoadFailed(got.why, words);
          return;
        }
        h.blob = got.blob;
        const state = await draw(image, got.blob, h, current, abort.signal).catch(
          (): TileState | null => (current() ? { kind: 'cant', words: words.imageCantShow } : null),
        );
        if (state === null || !current()) return;
        set(id, state);
        // Nothing drawn is held for an image that can't be drawn: its pixels go back.
        if (state.kind === 'cant' && h.pixels > 0) {
          h.pixels = 0;
          recheckRefused();
        }
      })();
    },
    [draw, recheckRefused, release, set, source, words],
  );

  const showAll = useCallback(() => {
    for (const image of images) show(image);
  }, [images, show]);

  const save = useCallback((blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.click();
    const entry = {
      url,
      timer: setTimeout(() => {
        URL.revokeObjectURL(url);
        downloads.current.delete(entry);
      }, DOWNLOAD_URL_MS),
    };
    downloads.current.add(entry);
  }, []);

  const download = useCallback(
    (image: EmailImage) => {
      const id = image.imageId;
      if (source.available === false) return;
      const kept = held.current.get(id)?.blob ?? null;
      if (kept !== null) {
        save(kept, downloadNameOf(image));
        return;
      }
      setFetching((prev) => new Set(prev).add(id));
      const abort = new AbortController();
      const out = downloadFetches.current.get(id) ?? new Set<AbortController>();
      out.add(abort);
      downloadFetches.current.set(id, out);
      void (async () => {
        const got = await source
          .fetchImage({ imageId: id, type: image.type }, abort.signal)
          .catch(() => FAILED);
        out.delete(abort);
        if (out.size === 0 && downloadFetches.current.get(id) === out) {
          downloadFetches.current.delete(id);
        }
        // The guard at the save: its image deleted or gone, or the tiles unmounted, while it was
        // out. Checked after the last wait, so an answer already in when the abort came is dropped
        // too: nothing is saved, said or set.
        if (abort.signal.aborted) return;
        // Still downloading while another press's fetch of it is out.
        if ((downloadFetches.current.get(id)?.size ?? 0) === 0) {
          setFetching((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
        if (got.ok) save(got.blob, downloadNameOf(image));
        else sayLoadFailed(got.why, words);
      })();
    },
    [save, source, words],
  );

  // An image gone from the message (deleted, by anyone): what it held is let go, its downloads too.
  const ids = images.map((i) => i.imageId).join(' ');
  useEffect(() => {
    const present = new Set(ids.split(' '));
    for (const id of [...held.current.keys()]) if (!present.has(id)) release(id);
    for (const id of [...downloadFetches.current.keys()]) if (!present.has(id)) dropDownloads(id);
  }, [ids, release, dropDownloads]);

  // Unmounted: every fetch aborted, every URL revoked.
  useEffect(
    () => () => {
      for (const id of [...held.current.keys()]) release(id);
      for (const out of downloadFetches.current.values()) for (const abort of out) abort.abort();
      downloadFetches.current.clear();
      for (const { url, timer } of downloads.current) {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
      }
      downloads.current.clear();
    },
    [release],
  );

  // Too large is decided at the draw, by the stored size alone: no press is needed to know it.
  const stateOf = useCallback(
    (imageId: string): TileState => {
      const state = states.get(imageId);
      if (state !== undefined) return state;
      const image = images.find((i) => i.imageId === imageId);
      return image !== undefined &&
        isKnownImageType(image.type) &&
        showRefusal(image, 0) === 'tooLarge'
        ? { kind: 'tooLarge', words: words.imageTooLarge }
        : REST;
    },
    [states, images, words],
  );
  const downloading = useCallback((imageId: string) => fetching.has(imageId), [fetching]);
  return { stateOf, show, showAll, hide, download, downloading, deleted };
}
