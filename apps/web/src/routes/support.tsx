import { createFileRoute, useRouter } from '@tanstack/react-router';

import { SupportBody } from '../components/public/PublicPages';
import { PAGE_HEAD } from '../components/public/publicWords';
import { pageMeta, siteFacts } from '../lib/pageHead';

/** `/support` (B07 §7.1): how to reach a person, for anyone, signed in or not. */
export const Route = createFileRoute('/support')({
  head: ({ matches }) => ({ meta: pageMeta(PAGE_HEAD.support, siteFacts(matches)) }),
  component: SupportRoute,
});

function SupportRoute() {
  const router = useRouter();
  return <SupportBody onNavigate={(href) => router.history.push(href)} />;
}
