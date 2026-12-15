import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SignInCodeDev() {
  return <HudEmail spec={FIXTURES.signInCodeDev} assets={PREVIEW_ASSETS} />;
}
