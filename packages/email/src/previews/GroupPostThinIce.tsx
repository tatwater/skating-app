import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPostThinIce() {
  return <HudEmail spec={FIXTURES.groupPostThinIce} assets={PREVIEW_ASSETS} />;
}
