import { useAnythingSending } from '@/lib/sends';

import { RegionBackdrop } from './RegionBackdrop';
import { BACKDROP_FILL, CrashView } from './SystemScreens';

/**
 * "Something broke" (board 8.11): the root `errorComponent` and the `Sentry.ErrorBoundary`
 * fallback. Takes the boundary's reset; the error itself was reported by the boundary and is never
 * shown (a message can carry anything). Renders no Convex or Clerk hook, so it works above them.
 *
 * What was waiting goes on being sent under it, and is lost with the page: the browser asks before
 * *Reload the page* (`lib/sends`).
 */
export function CrashScreen({
  onRetry,
  onReload = () => window.location.reload(),
}: {
  onRetry: () => void;
  onReload?: () => void;
}) {
  const unsent = useAnythingSending();
  return (
    <CrashView
      backdrop={<RegionBackdrop className={BACKDROP_FILL} />}
      unsent={unsent}
      onRetry={onRetry}
      onReload={onReload}
    />
  );
}
