import { type DragEvent, useRef, useState } from 'react';

const holdsFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

/**
 * Files dropped anywhere on what this is spread over, however deep: the map and the words as much as the
 * button. A place inside with a drop of its own (a card of *Quick start*, the GPS track's button) keeps
 * it, and is the one lit. A photo of the page's own dragged across it is nothing new. A dialog over it
 * isn't on it, so nothing is taken there, and nothing is opened by the browser in its place either.
 */
export function usePhotoDrop(onFiles: ((files: File[]) => void) | null) {
  const [over, setOver] = useState(false);
  const fromHere = useRef(false);
  const theirs = (e: DragEvent) => e.defaultPrevented || fromHere.current || !holdsFiles(e);
  const takes = (e: DragEvent) =>
    onFiles !== null && e.currentTarget.contains(e.target as Node) ? onFiles : null;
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
        const taken = takes(e) !== null;
        e.dataTransfer.dropEffect = taken ? 'copy' : 'none';
        setOver(taken);
      },
      // Heard from everything on it as the file crosses: only off all of it is it gone.
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (theirs(e)) return;
        e.preventDefault();
        takes(e)?.(Array.from(e.dataTransfer.files));
      },
    },
  };
}
