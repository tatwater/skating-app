import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function AccountLocked() {
  return <HudEmail spec={FIXTURES.accountLocked} assets={PREVIEW_ASSETS} />;
}
