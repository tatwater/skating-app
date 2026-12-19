import { createFileRoute, useRouter } from '@tanstack/react-router';
import { SsoCallback } from '../components/skater/auth/SsoCallback';
import { SystemStage } from '../components/skater/auth/SystemStage';

/**
 * Where Clerk brings someone back from Google or Apple while the attempt still needs this site (see
 * `SsoCallback`). Signed out, `AuthGate` lets it draw; once the session is active it moves the
 * person on, home or into the way in, as after a code.
 */
export const Route = createFileRoute('/sso-callback')({ component: SsoCallbackPage });

function SsoCallbackPage() {
  const router = useRouter();
  return (
    <SystemStage>
      <SsoCallback navigate={(to) => void router.navigate({ to })} />
    </SystemStage>
  );
}
