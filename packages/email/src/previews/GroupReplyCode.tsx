import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function GroupReplyCode() {
  return <HudEmail spec={FIXTURES.groupReplyCode} assets={PREVIEW_ASSETS} />;
}
