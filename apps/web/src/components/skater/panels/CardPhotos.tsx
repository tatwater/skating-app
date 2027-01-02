import { type Ref, useImperativeHandle } from 'react';

import { PhotoGrid, PhotoViewer, type ViewerPhoto } from '../../kit/photo-viewer';
import { usePhotoViewer } from '../usePhotoViewer';
import type { FlagPhoto } from './FlagDialog';
import { CardSection } from './InsetCard';

/** A photo as its card was served it. */
export interface CardPhoto {
  photoId: string;
  /** The full photo; `null` when only its thumbnail is left. */
  url?: string | null;
  thumbUrl: string | null;
  caption?: string;
  /** Where it was taken, by a place with a name: "near Shaker Bridge". */
  place?: string;
  /** Its number on the card's map, where it has a pin and that map is up. */
  pin?: number;
}

/** Opens a photo by its id, from something other than its thumbnail: the focus goes back to `from` after. */
export type OpenCardPhoto = (photoId: string, from: HTMLElement) => void;

/**
 * A card's photos: the thumbnails, and the viewer they open. It holds only what the card was served
 * (a photo taken down is never in it), and what the photo's own file knows of when and where stays
 * out of it: the reads don't send it.
 */
export function CardPhotos({
  photos,
  by,
  label,
  opener,
  onOpened,
  flag,
  'data-attr': attr,
}: {
  photos: readonly CardPhoto[];
  /** Who took them: the card's own author. */
  by?: string | undefined;
  /** A heading over them, on a card that heads its sections. */
  label?: string;
  /** Filled with the way to open one from the card's map. */
  opener?: Ref<OpenCardPhoto> | undefined;
  /** One is being opened: for what only the viewer says of them, which needn't be read before. */
  onOpened?: (() => void) | undefined;
  /** Flags one of them, from the viewer. Left out, they can't be: their own, or nobody's signed in. */
  flag?: FlagPhoto | undefined;
  'data-attr'?: string;
}) {
  const shown = viewerPhotos(photos, by).map((photo) =>
    flag === undefined ? photo : { ...photo, action: flag(photo.id) },
  );
  const { open: openAt, viewer } = usePhotoViewer(shown);
  const open: typeof openAt = (...at) => {
    onOpened?.();
    openAt(...at);
  };
  useImperativeHandle(opener, () => (photoId, from) => {
    const index = shown.findIndex(({ id }) => id === photoId);
    if (index !== -1) open(index, from);
  });
  if (shown.length === 0) return null;
  const grid = (
    <PhotoGrid
      photos={shown}
      onOpen={open}
      {...(attr !== undefined ? { 'data-attr': attr } : {})}
    />
  );
  return (
    <>
      {label === undefined ? grid : <CardSection label={label}>{grid}</CardSection>}
      <PhotoViewer photos={shown} {...viewer} />
    </>
  );
}

/** A photo whose thumbnail file is gone has nothing to press, so it isn't counted either. */
export function viewerPhotos(photos: readonly CardPhoto[], by?: string): ViewerPhoto[] {
  return photos.flatMap((photo) =>
    photo.thumbUrl === null
      ? []
      : [
          {
            id: photo.photoId,
            thumb: photo.thumbUrl,
            src: photo.url ?? photo.thumbUrl,
            caption: photo.caption?.trim() || undefined,
            by,
            ...(photo.place !== undefined ? { place: photo.place } : {}),
            ...(photo.pin !== undefined ? { pin: photo.pin } : {}),
          },
        ],
  );
}
