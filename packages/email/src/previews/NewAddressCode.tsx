import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function NewAddressCode() {
  return <HudEmail spec={FIXTURES.newAddressCode} assets={PREVIEW_ASSETS} />;
}
