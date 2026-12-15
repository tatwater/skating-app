import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function SeasonWinter() {
  return <HudEmail spec={FIXTURES.seasonWinter} assets={PREVIEW_ASSETS} />;
}
