import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function TermsCopy() {
  return <HudEmail spec={FIXTURES.termsCopy} assets={PREVIEW_ASSETS} />;
}
