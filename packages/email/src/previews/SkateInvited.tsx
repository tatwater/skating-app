import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SkateInvited() {
  return <HudEmail spec={FIXTURES.skateInvited} assets={PREVIEW_ASSETS} />;
}
