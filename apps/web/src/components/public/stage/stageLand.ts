import type { LinkHTMLAttributes } from 'react';

import landTall from '@/assets/signed-out/land-tall.webp';
import landWide from '@/assets/signed-out/land-wide.webp';
import landWide1x from '@/assets/signed-out/land-wide-1x.webp';

import { onStage } from './stageState';

/**
 * **The stage's picture, and which one a window gets.** The wide layout's query is written here for
 * the `<picture>` and the preloads, and in `stage.module.css` for the layout itself;
 * `stageMotion.test.ts` holds the two alike, since a window that got one's picture and the other's
 * layout would show an edge.
 */
export const WIDE_STAGE = '(min-width: 40rem) and (min-aspect-ratio: 1/1)';
/** Every other window. In the older comma form: a preload whose query isn't understood is wasted. */
const TALL_STAGE = '(max-width: 39.99rem), (max-aspect-ratio: 999/1000)';

/** How wide the wide picture is drawn: 2200 of the board's 1440 × 900, scaled to cover the window. */
export const WIDE_LAND_SIZES = 'max(152.7vw, 244.4vh)';

export const WIDE_LAND_SRCSET = `${landWide1x} 2200w, ${landWide} 4400w`;
export const TALL_LAND = landTall;

/** Asks for the picture as the head is parsed, one per layout, so a window fetches only its own. */
export const LAND_PRELOADS = [
  {
    rel: 'preload',
    as: 'image',
    type: 'image/webp',
    imageSrcSet: WIDE_LAND_SRCSET,
    imageSizes: WIDE_LAND_SIZES,
    media: WIDE_STAGE,
    fetchPriority: 'high',
  },
  {
    rel: 'preload',
    as: 'image',
    type: 'image/webp',
    href: TALL_LAND,
    media: TALL_STAGE,
    fetchPriority: 'high',
  },
] as const satisfies readonly LinkHTMLAttributes<HTMLLinkElement>[];

/**
 * The preloads for the page at `path`: none for a page off the stage, and none for someone who may
 * be signed in (`maybeSignedIn`) unless the page is one the stage draws for everyone, since a signed-in page
 * must never fetch the picture. A wrong guess costs the preload, not the picture: the stage asks for
 * it all the same.
 */
export function landPreloads(
  path: string,
  maybeSignedIn: boolean,
): readonly LinkHTMLAttributes<HTMLLinkElement>[] {
  return onStage(maybeSignedIn ? 'loading' : 'auth', path) ? LAND_PRELOADS : [];
}
