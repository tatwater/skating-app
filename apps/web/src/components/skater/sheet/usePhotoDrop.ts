import { type DragEvent, useRef, useState } from 'react';

const holdsFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

/**
 * Files dropped anywhere on what this is spread over, however deep: the map and the words as much as the
 * button. A place inside with a drop of its own (a card of *Quick start*, the GPS track's button) keeps
 * it, and is the one lit. A photo of the page's own dragged across it is nothing new, and a dialog over
 * it isn't on it.
 */
export function usePhotoDrop(onFiles: ((files: File[]) => void) | null) {
  const [over, setOver] = useState(false);
  const fromHere = useRef(false);
  const theirs = (e: DragEvent) =>
    e.defaultPrevented ||
    fromHere.current ||
    !holdsFiles(e) ||
    !e.currentTarget.contains(e.target as Node);
  return {
    over,
    handlers: {
      onDragStart: () => {
        fromHere.current = true;
      },
      onDragEnd: () => {
        fromHere.current = false;
      },
      onDragOver: (e: DragEvent) => {
        if (theirs(e)) return setOver(false);
        // Taken or not, or the browser would leave the page to open the file.
        e.preventDefault();
        e.dataTransfer.dropEffect = onFiles === null ? 'none' : 'copy';
        setOver(onFiles !== null);
      },
      // Heard from everything on it as the file crosses: only off all of it is it gone.
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (theirs(e)) return;
        e.preventDefault();
        onFiles?.(Array.from(e.dataTransfer.files));
      },
    },
  };
}
