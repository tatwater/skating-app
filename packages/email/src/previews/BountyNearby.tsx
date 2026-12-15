import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function BountyNearby() {
  return <HudEmail spec={FIXTURES.bountyNearby} assets={PREVIEW_ASSETS} />;
}
