import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPostAccidentWho() {
  return <HudEmail spec={FIXTURES.groupPostAccidentWho} assets={PREVIEW_ASSETS} />;
}
