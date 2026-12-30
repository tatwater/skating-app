import { createFileRoute } from '@tanstack/react-router';

import { PrivacyBody } from '../components/public/PublicPages';
import { PRIVACY_BLOCKS } from '../components/public/privacyNotice';
import { PAGE_HEAD } from '../components/public/publicWords';
import { pageMeta, siteFacts } from '../lib/pageHead';

/**
 * `/privacy` (B07 §7.1): `PRIVACY.md` itself, for anyone, signed in or out and on any step of the
 * way in — the Terms step links it. The gate draws the signed-out stage around it (`AuthGate`). The app's every link to the notice comes here (`lib/links`).
 */
export const Route = createFileRoute('/privacy')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.privacy, siteFacts(matches)) }),
  component: PrivacyRoute,
});

function PrivacyRoute() {
  return <PrivacyBody blocks={PRIVACY_BLOCKS} />;
}
