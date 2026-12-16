import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/kit/dialog';
import { ImageTile } from '@/components/kit/image-tile';
import { Kbd } from '@/components/kit/kbd';
import { PersonName } from '@/components/PersonName';
import { useEmailImageSource } from './emailImageSource';
import {
  type EmailImage,
  type EmailImageWords,
  imageFactsWords,
  isKnownImageType,
  pendingWords,
  TILE,
  takenWords,
  tileBox,
} from './imageModel';
import { type TileState, useEmailImages } from './useEmailImages';

/**
 * **What an email brought, kept: its images, each shown only when asked** — under the message's
 * words (after their quoted fold, never inside it) and above what wasn't kept.
 *
 * - Each image is a tile in its own shape, at rest until *Show* (or *Show all*, for more than one):
 *   nothing of it is fetched before that. Shown, a press opens it larger in the viewer, its name the
 *   title; Esc closes it, and focus goes back to the image.
 * - **Download** on every image saves it as kept, under its cleaned name.
 * - A source that can never fetch (`available: false`: no deployment origin) draws Show, Show all and
 *   Download unavailable, and says nothing: no press could help.
 * - **Delete** only where the inbox says this viewer may (`canDelete`: support's is the server's
 *   `can.deleteImage`), behind the confirm: permanent, no undo and no receipt. The delete itself is
 *   the inbox's (`onDelete`), and so is a refusal's toast, in the server's words. When the confirm
 *   closes, focus goes back to that Delete only if its image is still there and wasn't deleted.
 *   Otherwise (the delete landed, or the image left the message under the open confirm: another
 *   staffer deleted it, or the refusal was that it was already gone) it goes to the first control
 *   of the image that was next when the confirm opened, else of the one before, else to
 *   `fallbackFocus`, the inbox's pane, so the pane's keys still act.
 * - **Every word is the inbox's** (`words`): the block has none of its own.
 * - Images still being brought in are counted under the tiles.
 * - When its file says the photo was taken, that is a second line of its facts, on the camera's own
 *   clock as the file wrote it — the file's claim, never turned into the viewer's zone.
 * - An image of a type this build doesn't know (a newer server's) says its size alone and offers
 *   Download, never Show. Nor does one too large to draw: its note says so from the first draw.
 * - A note a press brings (it can't be drawn, or not beside what is open) is also said in the
 *   block's polite live region, image's place and note joined by a colon, so a reader hears why a
 *   Show did nothing. The region holds only what the last change brought, so a reader hears the new
 *   note alone, and a Show refused again is said again. A too-large tile's note comes with the
 *   tile, before any press, so the region leaves it to the tile.
 * - *Show all* is offered while more than one image could be shown and one of them is at rest: not
 *   for images only refused (they would be refused again; a refusal clears by itself once one is
 *   hidden), nor too large. When it goes while it has focus (its press always takes it away), focus
 *   moves to the first Show or Hide in the list: the lever of the first image it acted on, next in
 *   the reading order and still there, else the list's first control, else `fallbackFocus`.
 * - The block's own hooks are `data-email-image-control` (each lever, and the image, the viewer and the
 *   confirm by name); the kit's `data-slot`s stay the kit's.
 * - Nothing here vouches for an image. The whole list, each tile (its id rides on it), the image and
 *   the viewer are out of analytics; a file's name is only ever text, never an attribute (`alt`,
 *   a label or a title name the image by its place), since a click's element trail reaches error
 *   reports.
 */
export function EmailImages({
  images,
  pending,
  words: W,
  canDelete,
  onDelete,
  deleting,
  fallbackFocus,
}: {
  images: readonly EmailImage[];
  pending: number;
  /** The inbox's words for its images (support's: the Ticket handler's). */
  words: EmailImageWords;
  /** Whether this viewer may delete a kept image (support: the server's `can.deleteImage` is `null`). */
  canDelete: boolean;
  /** The inbox's delete (support's `support.deleteImage`), resolving whether it landed (a refusal was toasted). */
  onDelete?: (imageId: string) => Promise<boolean>;
  /** The image a delete is out for. */
  deleting?: string | null;
  /** Where focus goes after a delete when no image is left to take it (support: the inspector pane). */
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const source = useEmailImageSource();
  const tiles = useEmailImages(images, source, W);
  // No deployment origin to fetch from: the fetches are drawn unavailable, and nothing is said.
  const unavailable = source.available === false;
  const [viewing, setViewing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Show all went while it had focus: focus is moved once the draw has settled. */
  const showAllLeftFocused = useRef(false);
  const showAllRef = useCallback((button: HTMLButtonElement | null) => {
    if (button === null) return;
    // Called as it leaves, before it is taken out: whether it still has focus can still be read.
    return () => {
      if (button.ownerDocument.activeElement === button) showAllLeftFocused.current = true;
    };
  }, []);
  useLayoutEffect(() => {
    if (!showAllLeftFocused.current) return;
    showAllLeftFocused.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const to =
      list.current?.querySelector<HTMLElement>(
        '[data-email-image-control="show"]:not([disabled]), [data-email-image-control="hide"]',
      ) ??
      list.current?.querySelector<HTMLElement>('button:not([disabled]):not([data-disabled])') ??
      fallbackFocus?.current;
    to?.focus({ preventScroll: true });
  });
  /**
   * What the live region says: the notes the last change brought, each with the state it was said
   * for. A note is new when its tile's state is a new one (a Show refused again sets a new one), so
   * a repeat is said again; the region is keyed afresh each time, so it always changes.
   */
  const [said, setSaid] = useState<{
    key: number;
    lines: readonly { imageId: string; state: TileState; line: string }[];
  }>({ key: 0, lines: [] });
  const heard = useRef(new Map<string, TileState>());
  useEffect(() => {
    const now = new Map<string, TileState>();
    const fresh: { imageId: string; state: TileState; line: string }[] = [];
    images.forEach((image, i) => {
      const state = tiles.stateOf(image.imageId);
      if (state.kind !== 'cant' && state.kind !== 'refused') return;
      now.set(image.imageId, state);
      if (heard.current.get(image.imageId) === state) return;
      const line = `${W.imageAlt(i + 1, images.length)}: ${state.words}`;
      fresh.push({ imageId: image.imageId, state, line });
    });
    heard.current = now;
    if (fresh.length > 0) setSaid((was) => ({ key: was.key + 1, lines: fresh }));
  });
  /**
   * The image an open confirm is for, and the images either side of it as they were when it opened
   * (by id, so an image that leaves meanwhile never shifts which is "next"). Recorded afresh by each
   * Delete's press, so a confirm reopened while the last one fades never reads an old record.
   * `deleting` is set before the write goes, since the message can redraw without the image before
   * the write's answer reaches this block, and cleared if it is refused.
   */
  const target = useRef<{
    imageId: string;
    next: string | null;
    previous: string | null;
    deleting: boolean;
  } | null>(null);
  const tileOf = (imageId: string): HTMLElement | null =>
    [...(list.current?.querySelectorAll<HTMLElement>('[data-image]') ?? [])].find(
      (tile) => tile.dataset.image === imageId,
    ) ?? null;
  /**
   * Where focus goes as the confirm closes (its `finalFocus`, asked also when the confirm goes with
   * the block, as it does with the last image). Its image still there and not deleted (canceled, or
   * refused): that image's Delete. Gone, or deleted whether or not the message has redrawn without
   * it yet: the first control of the recorded next image still present, else the previous one's.
   * With neither, the fallback itself is focused here and the dialog told to move nothing, since it
   * would hand focus to the fallback's first link instead.
   */
  const afterConfirm = (): HTMLElement | boolean => {
    const was = target.current;
    if (was === null) return true;
    const own = tileOf(was.imageId);
    if (own !== null && !was.deleting) {
      return own.querySelector<HTMLElement>('[data-email-image-control="delete"]') ?? true;
    }
    for (const id of [was.next, was.previous]) {
      const control =
        id === null
          ? null
          : tileOf(id)?.querySelector<HTMLElement>('button:not([disabled]):not([data-disabled])');
      if (control != null) return control;
    }
    const fallback = fallbackFocus?.current;
    if (fallback == null) return true;
    fallback.focus({ preventScroll: true });
    return false;
  };
  const confirmDelete = (image: EmailImage) => {
    const at = images.indexOf(image);
    target.current = {
      imageId: image.imageId,
      next: images[at + 1]?.imageId ?? null,
      previous: images[at - 1]?.imageId ?? null,
      deleting: false,
    };
    setConfirming(image.imageId);
  };
  const pendingLine = pendingWords(pending, W);
  if (images.length === 0 && pendingLine === null) return null;
  const viewed = images.find((i) => i.imageId === viewing);
  const viewedState = viewed === undefined ? null : tiles.stateOf(viewed.imageId);
  const confirmed = images.find((i) => i.imageId === confirming);
  const showable = images.filter(
    (i) => isKnownImageType(i.type) && tiles.stateOf(i.imageId).kind !== 'tooLarge',
  );
  // Only a tile truly at rest: one refused stays refused until pixels come back, which clears it.
  const anyAtRest = showable.some((i) => tiles.stateOf(i.imageId).kind === 'rest');
  // What the region last said that is still so: a note gone (room made, hidden) is no longer said.
  const live = said.lines.filter((l) => tiles.stateOf(l.imageId) === l.state);
  const remove = async (image: EmailImage) => {
    if (onDelete === undefined) return;
    const was = target.current?.imageId === image.imageId ? target.current : null;
    if (was !== null) was.deleting = true;
    const landed = await onDelete(image.imageId);
    if (!landed) {
      if (was !== null) was.deleting = false;
    } else {
      // Deleted: its shown copy and any download still out are let go.
      tiles.deleted(image.imageId);
      if (viewing === image.imageId) setViewing(null);
    }
    setConfirming(null);
  };
  return (
    <div data-slot="email-images" className="ph-no-capture flex min-w-0 flex-col gap-(--space-2_5)">
      {showable.length > 1 && anyAtRest && (
        <Button
          ref={showAllRef}
          size="xs"
          data-email-image-control="show-all"
          className="self-start"
          disabled={unavailable}
          onClick={tiles.showAll}
        >
          {W.showAllImages}
        </Button>
      )}
      {images.length > 0 && (
        <ul
          ref={list}
          aria-label={W.images}
          className="m-0 grid list-none grid-cols-[repeat(auto-fill,var(--tile-w))] gap-(--space-3) p-0"
          style={{ '--tile-w': `${TILE.width}px` } as CSSProperties}
        >
          {images.map((image, i) => {
            const state = tiles.stateOf(image.imageId);
            // Refused a Show: drawn as a tile that can't show, with its note, but its lever is Show.
            const atRest = state.kind === 'rest' || state.kind === 'refused';
            // Too large, from the first draw: drawn the same, with no Show (it never could) and no
            // Hide (nothing shown).
            const tooLarge = state.kind === 'tooLarge';
            const box = tileBox(image.width, image.height);
            const place = [i + 1, images.length] as const;
            const taken = takenWords(image, W);
            return (
              <li key={image.imageId} data-image={image.imageId} className="ph-no-capture min-w-0">
                <ImageTile
                  data-email-image-control="image"
                  frame={TILE}
                  box={box}
                  state={
                    atRest
                      ? state.kind === 'refused'
                        ? 'cant'
                        : 'rest'
                      : tooLarge
                        ? 'cant'
                        : state.kind
                  }
                  name={
                    <PersonName>
                      <bdi data-slot="email-image-name">{image.name}</bdi>
                    </PersonName>
                  }
                  facts={
                    <>
                      {imageFactsWords(image, W)}
                      {taken !== null && (
                        <span
                          data-slot="email-image-taken"
                          className="block [overflow-wrap:anywhere]"
                        >
                          {taken}
                        </span>
                      )}
                    </>
                  }
                  loadingLabel={W.imageLoading}
                  {...(state.kind === 'shown' && {
                    src: state.url,
                    alt: W.imageAlt(...place),
                    openLabel: W.openImage(...place),
                    onOpen: () => setViewing(image.imageId),
                  })}
                  {...((state.kind === 'cant' || state.kind === 'refused' || tooLarge) && {
                    note: state.words,
                  })}
                  actions={
                    <>
                      {atRest ? (
                        isKnownImageType(image.type) && (
                          <Button
                            size="xs"
                            data-email-image-control="show"
                            disabled={unavailable}
                            onClick={() => tiles.show(image)}
                          >
                            {W.showImage}
                          </Button>
                        )
                      ) : tooLarge ? null : (
                        // Loading too: Hide stops a slow fetch or conversion.
                        <Button
                          size="xs"
                          data-email-image-control="hide"
                          onClick={() => tiles.hide(image.imageId)}
                        >
                          {W.hideImage}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        data-email-image-control="download"
                        loading={tiles.downloading(image.imageId)}
                        disabled={unavailable}
                        onClick={() => tiles.download(image)}
                      >
                        {W.downloadImage}
                      </Button>
                      {canDelete && onDelete !== undefined && (
                        <Button
                          size="xs"
                          data-email-image-control="delete"
                          loading={deleting === image.imageId}
                          disabled={deleting != null}
                          onClick={() => confirmDelete(image)}
                        >
                          {W.deleteImage}
                        </Button>
                      )}
                    </>
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      <div role="status" aria-live="polite" data-email-image-control="notes" className="sr-only">
        <div key={said.key}>
          {live.map((l) => (
            <p key={l.imageId} className="m-0">
              {l.line}
            </p>
          ))}
        </div>
      </div>
      {pendingLine !== null && (
        <p data-slot="email-images-pending" className="m-0 text-assist leading-list text-fg3">
          {pendingLine}
        </p>
      )}
      <Dialog
        open={viewed !== undefined && viewedState?.kind === 'shown'}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      >
        {viewed !== undefined && viewedState?.kind === 'shown' && (
          <DialogContent size="viewer" data-email-image-control="viewer" className="ph-no-capture">
            <DialogHeader className="flex-row items-start gap-(--space-3)">
              <DialogTitle className="min-w-0 flex-1 text-row leading-list font-medium tracking-normal [overflow-wrap:anywhere] normal-case">
                <PersonName>
                  <bdi data-slot="email-image-viewer-name">{viewed.name}</bdi>
                </PersonName>
              </DialogTitle>
              <DialogClose
                render={<Button size="xs" className="shrink-0" data-email-image-control="close" />}
              >
                {W.closeImage}
                <Kbd>Esc</Kbd>
              </DialogClose>
            </DialogHeader>
            <DialogBody className="items-center justify-center">
              <img
                data-slot="email-image-viewer-image"
                src={viewedState.url}
                alt={W.imageAlt(images.indexOf(viewed) + 1, images.length)}
                draggable={false}
                className="ph-no-capture block max-h-full max-w-full min-h-0 object-contain"
              />
            </DialogBody>
          </DialogContent>
        )}
      </Dialog>
      <AlertDialog
        open={confirmed !== undefined}
        onOpenChange={(open) => {
          if (!open && deleting == null) setConfirming(null);
        }}
      >
        <AlertDialogContent data-email-image-control="delete-confirm" finalFocus={afterConfirm}>
          <AlertDialogHeader>
            <AlertDialogTitle>{W.deleteImageTitle}</AlertDialogTitle>
            <AlertDialogDescription>{W.deleteImageBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting != null} />
            <AlertDialogAction
              destructive
              data-email-image-control="delete-action"
              loading={confirmed !== undefined && deleting === confirmed.imageId}
              onClick={() => {
                if (confirmed !== undefined) void remove(confirmed);
              }}
            >
              {W.deleteImageConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
