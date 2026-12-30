import { ConvexError } from 'convex/values';

/** An idempotency key is a UUID, with a short suffix at most; a longer one isn't a key any client mints. */
export const IDEMPOTENCY_KEY_MAX_CHARS = 200;

export function assertKeyLength(key: string): void {
  if (key.length > IDEMPOTENCY_KEY_MAX_CHARS) throw new ConvexError('Idempotency key too long');
}
