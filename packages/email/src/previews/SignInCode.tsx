import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SignInCode() {
  return <HudEmail spec={FIXTURES.signInCode} assets={PREVIEW_ASSETS} />;
}
