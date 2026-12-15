import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SkateDetected() {
  return <HudEmail spec={FIXTURES.skateDetected} assets={PREVIEW_ASSETS} />;
}
