import { useCallback, useRef, useState } from 'react';

/**
 * Which photo is open in the viewer, and where focus goes when it closes. The photo, not its place:
 * one taken down ahead of it in a live list would put another in that place. If it's the open one
 * that's taken down, the next one along has it.
 */
export function usePhotoViewer(photos: readonly { id: string }[]) {
  const [open, setOpen] = useState<{ id: string; at: number } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const onClose = useCallback(() => setOpen(null), []);
  const show = (at: number) => {
    const photo = photos[at];
    setOpen(photo === undefined ? null : { id: photo.id, at });
  };
  let index: number | null = null;
  if (open !== null) {
    const found = photos.findIndex((p) => p.id === open.id);
    const at = found === -1 ? Math.min(open.at, photos.length - 1) : found;
    // Settled now, before anything is drawn, so the next change is measured from here.
    if (found !== open.at) show(at);
    if (at >= 0) index = at;
  }
  return {
    open: (next: number, from: HTMLElement) => {
      opener.current = from;
      show(next);
    },
    viewer: {
      index,
      onIndexChange: show,
      onClose,
      returnFocus: () => (opener.current?.isConnected ? opener.current : null),
    },
  };
}
