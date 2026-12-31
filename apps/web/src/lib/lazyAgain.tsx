import { type ComponentType, createElement, lazy, type ReactNode } from 'react';

/** A part fetched when it's first drawn, that can be asked for again. */
export interface LazyAgain<P> {
  (props: P): ReactNode;
  /** Fetch it anew if the last fetch failed; one that arrived is left as it is. For *Try again*. */
  refetch: () => void;
}

/**
 * React's `lazy`, for a part with a *Try again* over it. `lazy` keeps a fetch that failed and throws the
 * same error at every later try, so on a connection that dropped for a moment, only a reload got it back.
 */
export function lazyAgain<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
): LazyAgain<P> {
  let failed = false;
  const fetched = (): ComponentType<P> =>
    lazy(() =>
      load().catch((error: unknown) => {
        failed = true;
        throw error;
      }),
    ) as unknown as ComponentType<P>;
  let part = fetched();
  const Part = (props: P) => createElement(part, props);
  return Object.assign(Part, {
    refetch: () => {
      if (!failed) return;
      failed = false;
      part = fetched();
    },
  });
}
