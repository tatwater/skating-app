import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPostOneLake() {
  return <HudEmail spec={FIXTURES.groupPostOneLake} assets={PREVIEW_ASSETS} />;
}
