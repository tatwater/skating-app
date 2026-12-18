import { createFileRoute } from '@tanstack/react-router';
import { exploreSearchSchema } from '../components/skater/lake/lakeSearch';
import { ExplorePage } from '../lib/skaterChunks';

/**
 * `/` — Explore with nothing chosen: the lakes in view beside the region map (B03 §1.1, 1.1).
 * Explore's code is loaded on demand (`lib/skaterChunks`): this route is also the public home
 * page's, and a signed-out visitor never downloads it.
 */
export const Route = createFileRoute('/_skater/')({
  validateSearch: exploreSearchSchema,
  component: ExploreRoute,
});

function ExploreRoute() {
  return <ExplorePage search={Route.useSearch()} />;
}
