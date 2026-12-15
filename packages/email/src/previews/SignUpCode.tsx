import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SignUpCode() {
  return <HudEmail spec={FIXTURES.signUpCode} assets={PREVIEW_ASSETS} />;
}
