import { useEffect, useRef } from 'react';

/**
 * What is open over the report sheet and takes the whole screen on a phone: the placing map, *Where
 * was it?*, a hazard stacked on the report. The browser's Back means "out of this" to whoever is
 * looking at one, and none of them is a page of its own, so without this Back would leave the
 * report under them. Each registers how it closes; the host's guard asks here first
 * (`ReportSheetHost`), and closes the top one instead of leaving.
 *
 * A module's list, as the instrument's lease is: the layers are drawn from four places in the sheet,
 * and the guard sits above all of them.
 */
interface Layer {
  close: () => void;
}
const layers: Layer[] = [];

/** Put a layer on top; the returned call takes it off, wherever it is by then. */
export function openSheetLayer(close: () => void): () => void {
  const layer: Layer = { close };
  layers.push(layer);
  return () => {
    const at = layers.indexOf(layer);
    if (at !== -1) layers.splice(at, 1);
  };
}

/** Close the top layer. `false` when nothing is open over the sheet. */
export function closeTopSheetLayer(): boolean {
  const top = layers.at(-1);
  if (top === undefined) return false;
  top.close();
  return true;
}

/** This component is a layer for as long as it is mounted. */
export function useSheetLayer(close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => openSheetLayer(() => latest.current()), []);
}
