import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function Digest() {
  return <HudEmail spec={FIXTURES.digest} assets={PREVIEW_ASSETS} />;
}
