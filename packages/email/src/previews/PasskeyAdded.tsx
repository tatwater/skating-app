import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function PasskeyAdded() {
  return <HudEmail spec={FIXTURES.passkeyAdded} assets={PREVIEW_ASSETS} />;
}
