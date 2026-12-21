import { isWatchMaker, type WatchMakerId } from '@skating/core';
import { createFileRoute, notFound, useRouter } from '@tanstack/react-router';
import { WatchCallback } from '../components/skater/auth/WatchCallback';

/**
 * `/<maker>/callback` (B09 §8): where a watch maker's sign-in returns, one route for every maker in
 * core's `WATCH_MAKERS` (Garmin's is `/garmin/callback`, the address registered with Garmin). A
 * segment that isn't a maker is the 404. Outside the skater layout, like Google Photos' callback,
 * so no sheet or shell opens over it; see `WatchCallback`.
 */
export const Route = createFileRoute('/$maker/callback')({
  params: {
    parse: ({ maker }): { maker: WatchMakerId } => {
      if (!isWatchMaker(maker)) throw notFound();
      return { maker };
    },
    stringify: ({ maker }) => ({ maker }),
  },
  component: WatchCallbackRoute,
});

function WatchCallbackRoute() {
  const { maker } = Route.useParams();
  const router = useRouter();
  return <WatchCallback provider={maker} navigate={(href) => router.history.replace(href)} />;
}
