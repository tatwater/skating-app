import { createFileRoute, useRouter } from '@tanstack/react-router';
import { SsoCallback } from '../components/skater/auth/SsoCallback';
import { SystemStage } from '../components/skater/auth/SystemStage';
import { type AuthCard, cardFromSearch } from '../components/skater/auth/ssoPaths';

/**
 * Where Clerk brings someone back from Google or Apple while the attempt still needs this site (see
 * `SsoCallback`). Signed out, `AuthGate` lets it draw; once the session is active it moves the
 * person on, home or into the way in, as after a code. `from` names the card the trip started on,
 * nothing else.
 */
export const Route = createFileRoute('/sso-callback')({
  validateSearch: (search: Record<string, unknown>): { from?: AuthCard } =>
    cardFromSearch(search.from) === 'sign-up' ? { from: 'sign-up' } : {},
  component: SsoCallbackPage,
});

function SsoCallbackPage() {
  const router = useRouter();
  const { from } = Route.useSearch();
  return (
    <SystemStage>
      <SsoCallback from={from ?? 'sign-in'} navigate={(to) => void router.navigate({ to })} />
    </SystemStage>
  );
}
