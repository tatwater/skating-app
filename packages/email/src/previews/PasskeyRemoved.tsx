import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function PasskeyRemoved() {
  return <HudEmail spec={FIXTURES.passkeyRemoved} assets={PREVIEW_ASSETS} />;
}
