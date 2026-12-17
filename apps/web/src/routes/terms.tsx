import { createFileRoute, useRouter } from '@tanstack/react-router';

import { TermsView } from '../components/public/PublicPages';
import { PAGE_HEAD } from '../components/public/publicWords';
import { TermsPage } from '../components/skater/onboarding/EntryPages';
import { useEntryRoute } from '../lib/entryRouteContext';
import { pageMeta, siteFacts } from '../lib/pageHead';
import { signedInFor } from '../lib/publicPage';
import { takeReturnPath } from '../lib/returnPath';

/**
 * `/terms`, two pages at one address (B07 §7.1).
 *
 * - **On the way in, the Terms step** for an existing account (B03 §9.6, D295): its first sign-in
 *   since the terms became a reading and an acceptance, or since their version changed. The same
 *   Terms step as a new account's, without the step count; the receipt draws here under the hold.
 *   Unchanged, except that the path stays open once the skater is through, so the receipt's button
 *   sends them on itself: to the page they were going to, or the map. (When the questions are due,
 *   the gate takes them there, as before.)
 * - **Anyone else, the terms to read**, signed out or through.
 */
export const Route = createFileRoute('/terms')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.terms, siteFacts(matches)) }),
  component: TermsRoute,
});

function TermsRoute() {
  const route = useEntryRoute();
  const router = useRouter();
  if (route === 'terms' || route === 'receipt') {
    return (
      <TermsPage
        onFinished={(questionsDue) => {
          if (!questionsDue) router.history.push(takeReturnPath() ?? '/');
        }}
      />
    );
  }
  return (
    <TermsView signedIn={signedInFor(route)} onNavigate={(href) => router.history.push(href)} />
  );
}
