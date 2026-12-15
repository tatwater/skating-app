import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function BountyReported() {
  return <HudEmail spec={FIXTURES.bountyReported} assets={PREVIEW_ASSETS} />;
}
