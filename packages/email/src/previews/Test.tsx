import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function Test() {
  return <HudEmail spec={FIXTURES.test} assets={PREVIEW_ASSETS} />;
}
