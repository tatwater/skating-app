import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SupportReplyApp() {
  return <HudEmail spec={FIXTURES.supportReplyApp} assets={PREVIEW_ASSETS} />;
}
