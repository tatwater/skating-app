import { useAuth } from '@clerk/tanstack-react-start';
import type { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useAuthForConvex } from '../lib/convexSignIn';
import { forgetSending } from '../lib/sends';

/**
 * Convex with Clerk's sign-in, and **nothing one person sent left for the next**. Convex's client keeps
 * what it couldn't send, whoever signs in after, and would send it as them. It has no way to drop one, so
 * when somebody leaves (a sign-out, a session ended elsewhere, a change of hands) with anything unanswered,
 * the client goes with them and a new one takes its place.
 */
export function ConvexForPerson({
  connect,
  children,
}: {
  connect: () => ConvexReactClient;
  children: ReactNode;
}) {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const [held, setHeld] = useState<{ client: ConvexReactClient; person: string | null }>(() => ({
    client: connect(),
    person: null,
  }));
  const person = isSignedIn ? (userId ?? null) : null;
  // Set while rendering, so that the one signing in is never given the last one's client.
  if (isLoaded && person !== held.person) {
    const leaves = held.person !== null && held.client.connectionState().hasInflightRequests;
    setHeld({ client: leaves ? connect() : held.client, person });
  }

  // After the provider's own clean-up, which still speaks to the one it had.
  const { client } = held;
  const last = useRef(client);
  useEffect(() => {
    if (last.current === client) return;
    void last.current.close();
    last.current = client;
    forgetSending();
  }, [client]);

  // Clerk's `useAuth`, made to start Convex afresh for each session (`lib/convexSignIn`).
  return (
    <ConvexProviderWithClerk client={client} useAuth={useAuthForConvex}>
      {children}
    </ConvexProviderWithClerk>
  );
}
