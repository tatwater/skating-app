import { createFileRoute, useRouter } from '@tanstack/react-router';

import { PrivacyView } from '../components/public/PublicPages';
import { PRIVACY_BLOCKS } from '../components/public/privacyNotice';
import { PAGE_HEAD } from '../components/public/publicWords';
import { useEntryRoute } from '../lib/entryRouteContext';
import { pageMeta, siteFacts } from '../lib/pageHead';
import { signedInFor } from '../lib/publicPage';

/**
 * `/privacy` (B07 §7.1): `PRIVACY.md` itself, for anyone, signed in or out and on any step of the
 * way in — the Terms step links it. The app's every link to the notice comes here (`lib/links`).
 */
export const Route = createFileRoute('/privacy')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.privacy, siteFacts(matches)) }),
  component: PrivacyRoute,
});

function PrivacyRoute() {
  const route = useEntryRoute();
  const router = useRouter();
  return (
    <PrivacyView
      blocks={PRIVACY_BLOCKS}
      signedIn={signedInFor(route)}
      onNavigate={(href) => router.history.push(href)}
    />
  );
}
