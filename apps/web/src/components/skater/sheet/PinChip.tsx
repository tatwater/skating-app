import { type ComponentProps, useCallback, useEffect } from 'react';
import { useConsoleMode } from './ConsoleMode';
import { SheetChip } from './SheetChip';

/**
 * A chip naming a pin on the instrument (`pinId`, or `null` when it names none yet). While it is
 * hovered or focused the instrument lights that pin; it lets go when the pointer or focus leaves,
 * when it stops being `pointable` (the section folds, the window narrows to a phone, which has no
 * instrument to light), and when it unmounts (its question closes) — and it only ever clears its
 * own pin, never one a neighbor has since taken.
 */
export function PinChip({
  pinId,
  pointable,
  ...chip
}: Omit<ComponentProps<typeof SheetChip>, 'onPoint'> & {
  pinId: string | null;
  pointable: boolean;
}) {
  const { setHighlightPinId } = useConsoleMode();
  const release = useCallback(() => {
    if (pinId !== null) setHighlightPinId((cur) => (cur === pinId ? null : cur));
  }, [pinId, setHighlightPinId]);
  useEffect(() => {
    if (!pointable) release();
    return release;
  }, [pointable, release]);
  return (
    <SheetChip
      {...chip}
      {...(pointable && pinId !== null
        ? { onPoint: (on: boolean) => (on ? setHighlightPinId(pinId) : release()) }
        : {})}
    />
  );
}
