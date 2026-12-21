import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SkateReminder() {
  return <HudEmail spec={FIXTURES.skateReminder} assets={PREVIEW_ASSETS} />;
}
