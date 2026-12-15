import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function FlagReviewed() {
  return <HudEmail spec={FIXTURES.flagReviewed} assets={PREVIEW_ASSETS} />;
}
