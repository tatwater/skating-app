import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SupportReplyOff() {
  return <HudEmail spec={FIXTURES.supportReplyOff} assets={PREVIEW_ASSETS} />;
}
