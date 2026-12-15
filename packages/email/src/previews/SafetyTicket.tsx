import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SafetyTicket() {
  return <HudEmail spec={FIXTURES.safetyTicket} assets={PREVIEW_ASSETS} />;
}
