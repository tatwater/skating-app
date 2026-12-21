import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function NewDeviceSignIn() {
  return <HudEmail spec={FIXTURES.newDeviceSignIn} assets={PREVIEW_ASSETS} />;
}
