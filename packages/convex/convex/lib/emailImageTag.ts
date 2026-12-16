/**
 * **The tag a stored emailed image carries, in every lane** (B06-6, plan §3.5): `gli-email-image=<row id>`, a MIME
 * parameter on the file's content type, so it still serves as the image it is. Only a keep run writes
 * it, for the row it holds, so a run that dies leaves nothing its row's window search can't find.
 *
 * Its own module, with no imports from the photo or the image code, because both sides read it: the
 * keep runs of every lane to find their own files (`lib/emailImages`), and the photo paths to refuse
 * an emailed image's file as a skater's (`lib/photoFiles.fileTaken`, so `photos.create` and
 * `photos.removeBlob`).
 */

import { IMAGE_CONTENT_TYPES, type KeptImageType } from '@skating/core';
import type { Id } from '../_generated/dataModel';

/** The content-type parameter's name. */
const IMAGE_TAG = 'gli-email-image';

/** The parameters of a content type, trimmed and lowercased (a `Blob`'s type is lowercased as made). */
function params(contentType: string | undefined): string[] {
  return (contentType ?? '').split(';').map((p) => p.trim().toLowerCase());
}

/** An emailed image's stored content type, in any lane: the type its bytes are, and its row's tag. */
export function imageContentType(type: KeptImageType, imageId: Id<'emailImages'>): string {
  return `${IMAGE_CONTENT_TYPES[type]}; ${IMAGE_TAG}=${imageId}`;
}

/** Whether a stored file's content type carries this row's tag: only this row's runs write it. */
export function isImageFileOf(contentType: string | undefined, imageId: string): boolean {
  return params(contentType).includes(`${IMAGE_TAG}=${imageId}`.toLowerCase());
}

/**
 * Whether a stored file carries **any** row's tag. A client chooses its own upload's content type, so
 * this proves nothing about who stored it: the photo paths refuse such a file (it may be a support
 * image), and the support paths still never delete one a photo names (`lib/photoFiles.photoNamesFile`).
 */
export function isEmailImageFile(contentType: string | undefined): boolean {
  return params(contentType).some((p) => p.startsWith(`${IMAGE_TAG}=`));
}
