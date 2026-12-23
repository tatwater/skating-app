import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPostAccident() {
  return <HudEmail spec={FIXTURES.groupPostAccident} assets={PREVIEW_ASSETS} />;
}
