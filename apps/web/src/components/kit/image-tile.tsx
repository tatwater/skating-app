import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinnerThird } from '@fortawesome/sharp-regular-svg-icons';
import type { ComponentProps, ReactNode } from 'react';

import { personNameClass } from '@/components/PersonName';
import { cn } from '@/lib/utils';

/**
 * **An image shown only when asked** (first used by the Inbox's emailed images): a tile whose frame
 * holds a neutral shape in the image's own proportions until a press shows it, then the image in
 * that same box — so nothing moves when it lands — with its name, its facts and its levers under it.
 * Every word, and every lever, is the caller's.
 *
 * - **Nothing drawn before it is shown**: at rest, loading, or when it can't be shown, the frame
 *   holds only the shape (`aria-hidden`); the caller's `note` says why it can't.
 * - **The name wraps, never cut** (`[overflow-wrap:anywhere]`), so an extension — and a second one
 *   after it — stays in view; the caller isolates it (`<bdi>`). It is never set in capitals.
 * - **The name, the image and its button are out of analytics** (`ph-no-capture`).
 * - **Shown, the image is a button** that opens it larger (`onOpen`, labeled by `openLabel`).
 */
type ImageTileProps = Omit<ComponentProps<'figure'>, 'children'> & {
  /** The frame every tile is drawn in, px (the same for every tile in a list). */
  frame: { width: number; height: number };
  /** The image's box inside the frame, px: its shape, at rest and shown. */
  box: { width: number; height: number };
  state: 'rest' | 'loading' | 'shown' | 'cant';
  /** The file's name, isolated by the caller. */
  name: ReactNode;
  /** What it is, in words ("JPEG · 2.1 MB"). */
  facts: ReactNode;
  /** Shown: its address (an object URL) and its text alternative. */
  src?: string;
  alt?: string;
  /** Shown: opens it larger; and the button's name for a reader. */
  onOpen?: () => void;
  openLabel?: string;
  /** Can't be shown: why, and what to do instead. */
  note?: ReactNode;
  /** Loading: the frame's name for a reader. */
  loadingLabel?: string;
  /** The levers, in a row under the facts. */
  actions?: ReactNode;
};

function ImageTile({
  frame,
  box,
  state,
  name,
  facts,
  src,
  alt,
  onOpen,
  openLabel,
  note,
  loadingLabel,
  actions,
  className,
  style,
  ...props
}: ImageTileProps) {
  const shown = state === 'shown' && src !== undefined;
  return (
    <figure
      data-slot="image-tile"
      data-state={state}
      className={cn('m-0 flex min-w-0 flex-col gap-(--space-2)', className)}
      style={{ width: frame.width, ...style }}
      {...props}
    >
      <div
        data-slot="image-tile-frame"
        className="flex items-center justify-center"
        style={{ width: frame.width, height: frame.height }}
        aria-busy={state === 'loading' || undefined}
        {...(state === 'loading' &&
          loadingLabel !== undefined && {
            role: 'img',
            'aria-label': loadingLabel,
          })}
      >
        {shown ? (
          <button
            type="button"
            data-slot="image-tile-open"
            aria-label={openLabel}
            onClick={onOpen}
            className={cn(
              'block cursor-zoom-in border-0 bg-transparent p-0 outline-none',
              'focus-visible:shadow-focus',
              personNameClass,
            )}
            style={{ width: box.width, height: box.height }}
          >
            <img
              data-slot="image-tile-image"
              src={src}
              alt={alt}
              draggable={false}
              className={cn('block size-full object-contain', personNameClass)}
            />
          </button>
        ) : (
          <span
            data-slot="image-tile-shape"
            aria-hidden="true"
            className="flex items-center justify-center border border-solid border-line bg-lift-08 text-fg3"
            style={{ width: box.width, height: box.height }}
          >
            {state === 'loading' && (
              <FontAwesomeIcon
                icon={faSpinnerThird}
                className="h-(--type-row) animate-spin motion-reduce:animate-none"
              />
            )}
          </span>
        )}
      </div>
      <figcaption className="flex min-w-0 flex-col gap-(--space-1)">
        <span
          data-slot="image-tile-name"
          className={cn(
            'text-row leading-list font-medium [overflow-wrap:anywhere] text-fg normal-case',
            personNameClass,
          )}
        >
          {name}
        </span>
        <span data-slot="image-tile-facts" className="text-assist leading-list text-fg3">
          {facts}
        </span>
        {state === 'cant' && note !== undefined && (
          <span data-slot="image-tile-note" className="text-assist leading-list text-fg2">
            {note}
          </span>
        )}
        {actions !== undefined && (
          <span
            data-slot="image-tile-actions"
            className="mt-(--space-1) flex flex-wrap items-center gap-(--space-1_5)"
          >
            {actions}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export { ImageTile, type ImageTileProps };
