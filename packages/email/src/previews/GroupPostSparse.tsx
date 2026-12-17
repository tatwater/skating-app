import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupPostSparse() {
  return <HudEmail spec={FIXTURES.groupPostSparse} assets={PREVIEW_ASSETS} />;
}
