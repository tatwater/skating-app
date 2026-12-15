import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function Imagery() {
  return <HudEmail spec={FIXTURES.imagery} assets={PREVIEW_ASSETS} />;
}
