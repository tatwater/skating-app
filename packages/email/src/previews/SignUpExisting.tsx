import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SignUpExisting() {
  return <HudEmail spec={FIXTURES.signUpExisting} assets={PREVIEW_ASSETS} />;
}
