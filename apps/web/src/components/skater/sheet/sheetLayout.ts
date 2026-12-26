import { mediaQueryStore, useMediaQuery } from '@/lib/mediaQuery';

/**
 * When the report sheet lays itself out for a phone: below `md`, as every page does, and also on a
 * **short touch screen** — a phone on its side is wider than `md`, but at some 390 px tall the two
 * panes leave the map a sliver. A short window on a laptop keeps the panes: its pointer isn't a
 * finger.
 *
 * The sheet says so on itself (`data-phone`), and its parts follow with `in-data-phone:` classes
 * rather than `max-md:`, so what the hook draws and what the CSS lays out can't disagree.
 */
export const SHEET_PHONE_QUERY =
  '(max-width: 47.99rem), (pointer: coarse) and (max-height: 31.24rem)';

const sheetPhone = mediaQueryStore(SHEET_PHONE_QUERY);

export function useSheetPhone(): boolean {
  return useMediaQuery(sheetPhone);
}

/**
 * On the older `ui/` inputs still in the questions, whose size isn't one of the kit's type steps, so
 * the kit's own rule for touch (`emitTouch`) doesn't reach them: under 16 px, an iPhone zooms the page
 * into the field and leaves it there.
 */
export const TOUCH_FIELD = 'pointer-coarse:text-base in-data-phone:text-base';
