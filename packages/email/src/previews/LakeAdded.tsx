import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function LakeAdded() {
  return <HudEmail spec={FIXTURES.lakeAdded} assets={PREVIEW_ASSETS} />;
}
