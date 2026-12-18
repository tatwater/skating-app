import { createFileRoute, useRouter } from '@tanstack/react-router';

import { DeleteAccountView } from '../components/public/PublicPages';
import { PAGE_HEAD } from '../components/public/publicWords';
import { useEntryRoute } from '../lib/entryRouteContext';
import { pageMeta, siteFacts } from '../lib/pageHead';
import { signedInFor } from '../lib/publicPage';

/**
 * `/delete-account` (B07 §7.1): how to delete an account, signed in or not, and what happens, as
 * `PRIVACY.md` says it. The stores and Google ask for a page like this one at a public address.
 */
export const Route = createFileRoute('/delete-account')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.deleteAccount, siteFacts(matches)) }),
  component: DeleteAccountRoute,
});

function DeleteAccountRoute() {
  const route = useEntryRoute();
  const router = useRouter();
  return (
    <DeleteAccountView
      signedIn={signedInFor(route)}
      onNavigate={(href) => router.history.push(href)}
    />
  );
}
