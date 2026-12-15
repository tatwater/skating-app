import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function EmailChanged() {
  return <HudEmail spec={FIXTURES.emailChanged} assets={PREVIEW_ASSETS} />;
}
