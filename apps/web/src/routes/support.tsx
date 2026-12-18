import { createFileRoute, useRouter } from '@tanstack/react-router';

import { SupportView } from '../components/public/PublicPages';
import { PAGE_HEAD } from '../components/public/publicWords';
import { useEntryRoute } from '../lib/entryRouteContext';
import { pageMeta, siteFacts } from '../lib/pageHead';
import { signedInFor } from '../lib/publicPage';

/** `/support` (B07 §7.1): how to reach a person, for anyone, signed in or not. */
export const Route = createFileRoute('/support')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.support, siteFacts(matches)) }),
  component: SupportRoute,
});

function SupportRoute() {
  const route = useEntryRoute();
  const router = useRouter();
  return (
    <SupportView signedIn={signedInFor(route)} onNavigate={(href) => router.history.push(href)} />
  );
}
