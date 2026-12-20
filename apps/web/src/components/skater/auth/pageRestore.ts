import { useEffect, useRef } from 'react';

/**
 * Runs `onRestore` when the browser brings this page back from its cache as it was left: Back from
 * a provider's page (iOS Safari keeps the page, its spinner included). A trip that leaves keeps its
 * button spinning until the page goes, so this is where it draws ready again. Shared by the cards
 * and Settings' *Sign in with* block.
 */
export function useOnPageRestore(onRestore: () => void): void {
  const latest = useRef(onRestore);
  latest.current = onRestore;
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) latest.current();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
}
