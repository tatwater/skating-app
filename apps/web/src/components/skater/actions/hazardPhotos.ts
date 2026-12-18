import type { Id } from '@skating/convex/dataModel';
import { limitRefusalIn } from '@skating/core';
import { useEffect, useMemo } from 'react';

import { processPhoto, uploadToStorage } from '../../photoPipeline';
import type { PhotoPreview } from './HazardFlowView';

/**
 * The hazard flow's photos. The files live in the draft store's memory (a reload can't keep a
 * `File`), so previews are derived from them here and the upload happens once, at Post — nothing is
 * sent for a hazard nobody files.
 *
 * **No location leaves with a photo.** A hazard already has a footprint, and an EXIF coordinate
 * riding along would invite a second, differently derived location to contradict it.
 */

let nextId = 0;
const ids = new WeakMap<File, string>();

/** A stable id per file for the life of the page — what Remove names. */
export function photoIdOf(file: File): string {
  let id = ids.get(file);
  if (id === undefined) {
    nextId += 1;
    id = `photo-${nextId}`;
    ids.set(file, id);
  }
  return id;
}

export function usePhotoPreviews(files: readonly File[]): PhotoPreview[] {
  const previews = useMemo(
    () =>
      files.map((file) => ({
        id: photoIdOf(file),
        url: URL.createObjectURL(file),
        name: file.name,
      })),
    [files],
  );
  useEffect(
    () => () => {
      for (const p of previews) URL.revokeObjectURL(p.url);
    },
    [previews],
  );
  return previews;
}

export interface PhotoUploadDeps {
  generateUploadUrl: () => Promise<string>;
  createPhoto: (args: {
    storageId: Id<'_storage'>;
    thumbStorageId: Id<'_storage'>;
    placeOnMap: boolean;
    /** Made from uploads granted for a hazard (B07-2), so it goes only on one. */
    purpose: 'hazard';
  }) => Promise<Id<'photos'>>;
  deletePhoto: (args: { photoId: Id<'photos'> }) => Promise<unknown>;
  /** Frees a file uploaded for a photo whose other half was refused (a limit, B07-2). */
  removeBlob?: (args: { storageId: Id<'_storage'> }) => Promise<unknown>;
}

/**
 * Process and upload every file, returning the photo ids in order and how many a limit left off.
 * On any other failure the rows already made are deleted (best-effort) before the error is
 * rethrown, so a failed Post strands nothing.
 *
 * **A photo limit never holds the hazard** (B07-2, D3): from the first photo a limit refuses, the
 * rest are left off and the hazard posts with what went, as the phone's queue does.
 */
export async function uploadHazardPhotos(
  files: readonly File[],
  deps: PhotoUploadDeps,
): Promise<{ ids: Id<'photos'>[]; leftOff: number }> {
  const made: Id<'photos'>[] = [];
  try {
    for (const [i, file] of files.entries()) {
      const processed = await processPhoto(file);
      const upload = async (blob: Blob) =>
        (await uploadToStorage(await deps.generateUploadUrl(), blob)) as Id<'_storage'>;
      // One after the other: a thumbnail refused (the hour's photos spent, B07-2) frees the full
      // image already sent, rather than leaving a file no photo row names.
      let storageId: Id<'_storage'>;
      try {
        storageId = await upload(processed.full);
      } catch (error) {
        if (limitRefusalIn(error) !== null) return { ids: made, leftOff: files.length - i };
        throw error;
      }
      let thumbStorageId: Id<'_storage'>;
      try {
        thumbStorageId = await upload(processed.thumb);
      } catch (error) {
        void deps.removeBlob?.({ storageId }).catch(() => {});
        if (limitRefusalIn(error) !== null) return { ids: made, leftOff: files.length - i };
        throw error;
      }
      made.push(
        await deps.createPhoto({
          storageId: storageId as Id<'_storage'>,
          thumbStorageId: thumbStorageId as Id<'_storage'>,
          placeOnMap: false,
          purpose: 'hazard',
        }),
      );
    }
    return { ids: made, leftOff: 0 };
  } catch (error) {
    for (const photoId of made) void deps.deletePhoto({ photoId }).catch(() => {});
    throw error;
  }
}
