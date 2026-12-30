import { createFileRoute, Link } from '@tanstack/react-router';
import { StageAuth, StageLink } from '../components/public/stage/auth/StageAuth';
import { EarlyPress } from '../components/skater/auth/earlyPress';
import { SignInFlow } from '../components/skater/auth/SignInFlow';

/**
 * Sign-in (D26), a custom flow (B03 §1.6, 8.1–8.3) standing on the signed-out stage, which draws the
 * picture around it (D527). On success the `AuthGate` takes over: a provisioned user lands in the
 * app, a new one goes to onboarding.
 */
export const Route = createFileRoute('/sign-in')({ component: SignInPage });

function SignInPage() {
  return (
    <>
      <EarlyPress />
      <StageAuth>
        <SignInFlow
          otherLink={<StageLink link={<Link to="/sign-up" />}>Create an account</StageLink>}
        />
      </StageAuth>
    </>
  );
}
