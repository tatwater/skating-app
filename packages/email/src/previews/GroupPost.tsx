import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPost() {
  return <HudEmail spec={FIXTURES.groupPost} assets={PREVIEW_ASSETS} />;
}
