import { useState } from 'react';

import { CamOwnerForm } from './CamOwnerForm';
import type { CamAskProps } from './camAskWords';
import { FlagCard } from './FlagCard';

/**
 * *What's wrong?* with a camera (board 6.1): one of a few things, with a note if they like, for a
 * moderator. *It's my camera* is no flag: it turns this card into the owner's own form.
 *
 * What they've already told us is said over the reasons, with the way to take it back (D671). Flagging
 * is whole without that read, so one that fails only leaves it out.
 */
export function CamFlagForm(props: CamAskProps) {
  const [mine, setMine] = useState(false);
  if (mine) return <CamOwnerForm {...props} />;
  return <FlagCard {...props} onMine={() => setMine(true)} />;
}
