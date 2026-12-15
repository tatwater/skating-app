import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function BountyAnswered() {
  return <HudEmail spec={FIXTURES.bountyAnswered} assets={PREVIEW_ASSETS} />;
}
