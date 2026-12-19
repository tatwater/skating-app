/**
 * **A change to the account is judged by the account, not by the call resolving.** clerk-js answers
 * a request it couldn't send while the browser is offline with nothing rather than an error
 * (`_baseFetch` returns `null`), so `destroy()`, `update()`, `create…()` and `reload()` all resolve
 * with the account unchanged. Each Settings flow that changes a way in reads Clerk's live user after
 * its call and a best-effort reload, and says it worked only when the change is there. A reload that
 * throws after a real change doesn't make it a failure: Clerk's live user already carries the answer
 * the call itself brought back.
 */

/** The account is as it was after a call that resolved: the flow's own failure line follows. */
export class NotChanged extends Error {
  constructor() {
    super('The account is unchanged after the call');
    this.name = 'NotChanged';
  }
}

/** A best-effort `reload`: one that throws leaves the live user with the call's own answer. */
export async function settle(reload: () => Promise<unknown> | undefined): Promise<void> {
  try {
    await reload();
  } catch {
    // Best effort: the live user may already hold the call's answer.
  }
}

/**
 * After a call that resolved: a best-effort `reload`, then `holds()` against the live user. Throws
 * {@link NotChanged} when the change isn't there, so a flow's usual failure path says it. A
 * `NotChanged` carries no Clerk code, so every refusal table falls through to its fallback line.
 */
export async function confirmByState(
  reload: () => Promise<unknown> | undefined,
  holds: () => boolean,
): Promise<void> {
  await settle(reload);
  if (!holds()) throw new NotChanged();
}

/**
 * Whether a send to an address or number already on the account really went out: Clerk gives a
 * code's verification a fresh expiry each time it prepares one, and a send answered with nothing
 * leaves the old one. With no expiry before or after, Clerk told us nothing either way, and the send
 * is taken as made (a new address or number answered with nothing has no id, which its flow checks
 * apart).
 */
export function codeWasSent(
  before: Date | null | undefined,
  after: { expireAt?: Date | null } | null | undefined,
): boolean {
  const time = (d: Date | null | undefined) => {
    const t = d?.getTime();
    return t === undefined || Number.isNaN(t) ? null : t;
  };
  const previous = time(before);
  const next = time(after?.expireAt);
  if (next === null) return previous === null;
  return previous === null || next > previous;
}

/**
 * The code's verification on a Clerk address or number, with the expiry {@link codeWasSent} reads.
 * Clerk's resources carry it; core's structural slices of them don't name it.
 */
export function codeOf(
  resource: object | null | undefined,
): { expireAt?: Date | null } | null | undefined {
  return (resource as { verification?: { expireAt?: Date | null } | null } | null | undefined)
    ?.verification;
}
