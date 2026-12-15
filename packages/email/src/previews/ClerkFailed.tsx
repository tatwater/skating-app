import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function ClerkFailed() {
  return <HudEmail spec={FIXTURES.clerkFailed} assets={PREVIEW_ASSETS} />;
}
