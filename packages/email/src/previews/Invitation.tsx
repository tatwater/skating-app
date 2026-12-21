import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function Invitation() {
  return <HudEmail spec={FIXTURES.invitation} assets={PREVIEW_ASSETS} />;
}
