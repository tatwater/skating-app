import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

/**
 * What the skater frame lends the page it draws (`SkaterFrame`): the one scroller, a name for the
 * place the page is at in it, and the box around it, for a sheet that lies over the page and under the
 * bar. `null` outside the frame: a story or a test of a part alone.
 */
export interface PageArea {
  scroller: RefObject<HTMLElement | null>;
  /** The box around the scroller. `null` until it has drawn. */
  box: HTMLElement | null;
  setPlace: (place: string) => void;
}

const PageAreaContext = createContext<PageArea | null>(null);

export const PageAreaProvider = PageAreaContext.Provider;

export function usePageArea(): PageArea | null {
  return useContext(PageAreaContext);
}

/** The frame's half. A place belongs to the page that named it, and goes with it. */
export function usePageAreaState(
  scroller: RefObject<HTMLElement | null>,
  page: string | undefined,
): { area: PageArea; setBox: (box: HTMLElement | null) => void; place: string } {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [named, setNamed] = useState<{ page: string | undefined; place: string } | null>(null);
  const setPlace = useCallback((place: string) => setNamed({ page, place }), [page]);
  const area = useMemo(() => ({ scroller, box, setPlace }), [scroller, box, setPlace]);
  return { area, setBox, place: named !== null && named.page === page ? named.place : '' };
}

/**
 * Names which of a page's lists the scroller is at, so each keeps its own place through Back
 * (`lib/pageScroll`). `''` is the page's own. Moving to the new one's place is the page's to do.
 */
export function usePagePlace(place: string): void {
  const setPlace = usePageArea()?.setPlace;
  useLayoutEffect(() => {
    setPlace?.(place);
    return () => setPlace?.('');
  }, [setPlace, place]);
}
