import { PhotoGrid, PhotoViewer, type ViewerPhoto } from '../../kit/photo-viewer';
import { usePhotoViewer } from '../usePhotoViewer';
import { CardSection } from './InsetCard';

/** A photo as its card was served it. */
export interface CardPhoto {
  photoId: string;
  /** The full photo; `null` when only its thumbnail is left. */
  url?: string | null;
  thumbUrl: string | null;
  caption?: string;
}

/**
 * A card's photos: the thumbnails, and the viewer they open. It holds only what the card was served
 * (a photo taken down is never in it), and what the photo's own file knows of when and where stays
 * out of it: the reads don't send it.
 */
export function CardPhotos({
  photos,
  by,
  label,
  'data-attr': attr,
}: {
  photos: readonly CardPhoto[];
  /** Who took them: the card's own author. */
  by?: string | undefined;
  /** A heading over them, on a card that heads its sections. */
  label?: string;
  'data-attr'?: string;
}) {
  const shown = viewerPhotos(photos, by);
  const { open, viewer } = usePhotoViewer(shown);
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
          },
        ],
  );
}
