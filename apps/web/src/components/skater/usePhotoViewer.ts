import { useCallback, useRef, useState } from 'react';

/** Which photo is open in the viewer, and where focus goes when it closes. */
export function usePhotoViewer() {
  const [index, setIndex] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const onClose = useCallback(() => setIndex(null), []);
  return {
    open: (next: number, from: HTMLElement) => {
      opener.current = from;
      setIndex(next);
    },
    viewer: {
      index,
      onIndexChange: setIndex,
      onClose,
      returnFocus: () => (opener.current?.isConnected ? opener.current : null),
    },
  };
}
