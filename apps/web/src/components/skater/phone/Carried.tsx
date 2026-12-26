import {
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

/**
 * **What's in a frame, kept while the frame changes.** Turning a phone swaps the sheet a lake or a
 * card is read in for the sidebar column, and two different frames can't hold the same children in
 * React: they were built again, and a half-typed comment, an open photo and the reader's place went
 * with the old ones.
 *
 * So the content belongs here, in one place in the tree that no frame is above, inside one box; and
 * the box itself is moved into whichever frame is up (`to`). React never knows: it only ever adds and
 * removes `home`, which stays put. What a browser drops when an element moves is put back: how far
 * down each scroller was, and the focus.
 *
 * - `to` is the frame's place for it; `undefined` leaves it where it's written (the sidebar's own
 *   column, which the server can draw); `null` is a frame that isn't drawn yet.
 * - The content first draws once its frame is there, so what measures itself on arrival can.
 * - It has the page's context, not the frame's. `onHeard` is told of the presses and touches in it,
 *   for a frame that works by them (the drawer's drag).
 */
export function Carried({
  to,
  onHeard,
  children,
}: {
  to: HTMLElement | null | undefined;
  onHeard?: ((event: SyntheticEvent) => void) | undefined;
  children: ReactNode;
}) {
  const home = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(to !== null);
  if (!drawn && to !== null) setDrawn(true);

  // How far down each scroller is, as a share of its content: the other frame is another width, so
  // the same words are at another height.
  const places = useRef(new Map<HTMLElement, number>());
  // What has the focus in here. A turn hides the old frame by its media query before React hears of
  // it, and the browser lets go of what it can't show: only that isn't the reader leaving it.
  const focused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const node = box.current;
    if (node === null) return;
    const onScroll = (event: Event) => {
      const el = event.target as HTMLElement;
      if (el.scrollTop > 0) places.current.set(el, el.scrollTop / el.scrollHeight);
      // Out of sight it reads as its top, wherever it was.
      else if (seen(el)) places.current.delete(el);
    };
    const onFocus = (event: FocusEvent) => {
      focused.current = event.target as HTMLElement;
    };
    const onBlur = (event: FocusEvent) => {
      const el = event.target as HTMLElement;
      // Asked a moment later: an element on its way to the other frame blurs before it goes.
      setTimeout(() => {
        const left = document.activeElement !== el && seen(el);
        if (left && focused.current === el) focused.current = null;
      });
    };
    node.addEventListener('scroll', onScroll, true);
    node.addEventListener('focusin', onFocus);
    node.addEventListener('focusout', onBlur);
    return () => {
      node.removeEventListener('scroll', onScroll, true);
      node.removeEventListener('focusin', onFocus);
      node.removeEventListener('focusout', onBlur);
    };
  }, []);

  useLayoutEffect(() => {
    const node = box.current;
    const place = to === undefined ? home.current : to;
    if (node === null || place === null || node.parentElement === place) return;
    place.append(node);
    for (const [el, share] of places.current) {
      if (node.contains(el)) el.scrollTop = share * el.scrollHeight;
      else places.current.delete(el);
    }
    const back = focused.current;
    if (back !== null && node.contains(back)) back.focus({ preventScroll: true });
  }, [to]);

  return (
    <div
      ref={home}
      data-slot="carried-home"
      className={to === undefined ? 'contents' : 'hidden'}
      onPointerDown={onHeard}
      onPointerMove={onHeard}
      onPointerUp={onHeard}
      onPointerCancel={onHeard}
      onTouchStart={onHeard}
      onTouchEnd={onHeard}
      onTouchCancel={onHeard}
    >
      <div ref={box} data-slot="carried" className="contents">
        {drawn && children}
      </div>
    </div>
  );
}

/** Whether it's on the page and drawn. */
function seen(el: HTMLElement): boolean {
  return el.isConnected && (el.checkVisibility?.() ?? true);
}
