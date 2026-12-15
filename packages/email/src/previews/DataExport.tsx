import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { HudEmail } from '../hud/HudEmail';

export default function DataExport() {
  return <HudEmail spec={FIXTURES.dataExport} assets={PREVIEW_ASSETS} />;
}
