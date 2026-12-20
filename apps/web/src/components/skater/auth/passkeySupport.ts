import { isWebAuthnSupported } from '@clerk/shared/webauthn';
import { useSyncExternalStore } from 'react';

const never = () => () => {};

/**
 * Whether this browser can use a passkey (WebAuthn, and not an automated browser — Clerk's own
 * check). `false` on the server and through hydration, so the server's HTML and the first client
 * render agree; the button arrives on the render after.
 */
export function usePasskeySupport(): boolean {
  return useSyncExternalStore(never, isWebAuthnSupported, () => false);
}
