import { useUser } from '@clerk/tanstack-react-start';

import type { CamAskProps } from './camAskWords';
import { OwnerCard } from './OwnerCard';

/**
 * *Is this your camera?* (board 6.2): an owner asks us to take it down. Nothing to prove and one press to
 * send. Their address starts as their account's, and another is kept on the ticket, never on the camera.
 */
export function CamOwnerForm(props: CamAskProps) {
  const { user } = useUser();
  return <OwnerCard {...props} accountAddress={user?.primaryEmailAddress?.emailAddress ?? ''} />;
}
