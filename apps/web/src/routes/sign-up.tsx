import { createFileRoute, Link } from '@tanstack/react-router';
import { StageAuth, StageLink } from '../components/public/stage/auth/StageAuth';
import { EarlyPress } from '../components/skater/auth/earlyPress';
import { SignUpFlow } from '../components/skater/auth/SignUpFlow';

/**
 * Sign-up (D26), a custom flow (B03 §1.6, 8.4) standing on the signed-out stage, which draws the
 * picture around it (D537). It creates the Clerk account only; once the session is active the
 * `AuthGate` routes the still unprovisioned user to onboarding.
 */
export const Route = createFileRoute('/sign-up')({ component: SignUpPage });

function SignUpPage() {
  return (
    <>
      <EarlyPress />
      <StageAuth>
        <SignUpFlow otherLink={<StageLink link={<Link to="/sign-in" />}>Sign in</StageLink>} />
      </StageAuth>
    </>
  );
}
