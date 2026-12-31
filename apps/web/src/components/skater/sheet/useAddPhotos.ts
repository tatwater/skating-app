import { type SheetReport, updateReport } from '@skating/core';
import { useState } from 'react';
import { toast } from '@/components/kit/toast';
import { useAnalytics } from '@/lib/analytics';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { addSheetPhoto } from '@/lib/sheetPhotos';
import { updateSheet } from '@/lib/sheetStore';
import { addSheetPhotos } from './PhotoSorter';

/** A file with no type is let through: some browsers give an iPhone's photo none. */
const mayBePhoto = (file: File) =>
  file.type.startsWith('image/') || (file.type === '' && !isTrack(file));
const isTrack = (file: File) => /\.(gpx|fit|tcx)$/i.test(file.name);

/** What to say of files left out for not being photos; `null` when all of them were. */
export function notPhotosWords(files: readonly File[], trackGoesOn: boolean): string | null {
  const others = files.filter((file) => !mayBePhoto(file));
  if (others.length === 0) return null;
  if (trackGoesOn && others.every(isTrack))
    return 'That’s a GPS track, not a photo. Drop it on “Add your GPS track” instead.';
  if (others.length < files.length)
    return others.length === 1
      ? 'One of those files isn’t a photo, so it was left out.'
      : `${others.length} of those files aren’t photos, so they were left out.`;
  return others.length === 1
    ? 'That file isn’t a photo, so it wasn’t added.'
    : 'Those files aren’t photos, so they weren’t added.';
}

const unreadWords = (count: number) =>
  count === 1
    ? 'We couldn’t read one of those files, so it wasn’t added.'
    : `We couldn’t read ${count} of those files, so they weren’t added.`;

/**
 * Photos from the author's own files, by every way in: the cards, the strip's *+*, and a drop anywhere on
 * the sheet. What can't be taken is said in a toast, wherever on the sheet they are.
 */
export function useAddPhotos(
  activeReport: Pick<SheetReport, 'id'> | undefined,
  editing: boolean,
): { add: (files: File[], opts?: { trackGoesOn?: boolean }) => Promise<void>; busy: boolean } {
  const outlines = useBodyOutlines();
  const { capture } = useAnalytics();
  const [busy, setBusy] = useState(false);
  const add = async (files: File[], { trackGoesOn = false } = {}) => {
    const words = notPhotosWords(files, trackGoesOn);
    if (words !== null) toast({ title: words, tone: 'warn' });
    const picked = files.filter(mayBePhoto);
    if (picked.length === 0) return;
    setBusy(true);
    try {
      const read = await Promise.allSettled(picked.map(addSheetPhoto));
      const drafts = read.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
      const unread = picked.length - drafts.length;
      if (unread > 0) toast({ title: unreadWords(unread), tone: 'bad' });
      if (drafts.length === 0) return;
      if (editing && activeReport !== undefined) {
        // An edit's new photos go on its one Report and upload with the save.
        updateSheet((p) =>
          updateReport(p, activeReport.id, (r) => ({ ...r, photos: [...r.photos, ...drafts] })),
        );
      } else {
        addSheetPhotos(drafts, outlines);
      }
      capture('report_photos_added', { source: 'device', count: drafts.length });
    } finally {
      setBusy(false);
    }
  };
  return { add, busy };
}
