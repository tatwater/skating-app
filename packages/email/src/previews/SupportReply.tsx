import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SupportReply() {
  return <HudEmail spec={FIXTURES.supportReply} assets={PREVIEW_ASSETS} />;
}
