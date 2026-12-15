import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SupportLane() {
  return <HudEmail spec={FIXTURES.supportLane} assets={PREVIEW_ASSETS} />;
}
