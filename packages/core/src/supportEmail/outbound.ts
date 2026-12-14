/**
 * **Mail we send from the support lane** (B06, plan §5.1, §6.1; D431). A staff reply carries the
 * ticket's own reply address, so the person can simply answer it, and the threading headers that file
 * it under their own message; and no email we send — a reply, a staff alert — ever goes **to** the
 * support address, where it would loop back in as a ticket. Pure, total and bounded, as everything
 * in this folder is: every header value comes out of {@link replySubject}, {@link threadHeaders} and
 * {@link replyAddressFor}, never out of a string joined at a call site.
 */

import { emailLocalOf, isOwnDomain, parseEmailAddress } from './address';
import { cleanSubject, replySubject, threadHeaders } from './headers';
import { inboundRoute, isThreadToken, replyAddressFor } from './routing';

/** The part of a local part before its first `+` tag: `support+dev` → `support`. */
function untagged(local: string): string {
  const plus = local.indexOf('+');
  return plus < 0 ? local : local.slice(0, plus);
}

/**
 * Whether `email` is the support address, in any of its forms: the configured address itself, it
 * carrying a reply token (`inboundRoute`'s routing, exactly), or **any** address at our own domain or
 * a subdomain whose local part is the support address's before its tag — so dev's
 * `support+dev@skate.report` still knows production's bare `support@skate.report` and its
 * `support+t-<token>@…` as the support address, though dev routes neither. Compared regardless of
 * case. `false` when either side is not one plausible address. Never throws.
 */
export function isSupportRecipient(email: string, supportAddress: string): boolean {
  if (typeof email !== 'string' || typeof supportAddress !== 'string') return false;
  const theirs = parseEmailAddress(email)?.email;
  const ours = parseEmailAddress(supportAddress)?.email;
  if (theirs === undefined || ours === undefined) return false;
  if (inboundRoute([theirs], ours).kind === 'support') return true;
  if (!isOwnDomain(theirs, ours)) return false;
  const local = emailLocalOf(theirs);
  const own = emailLocalOf(ours);
  return local !== null && own !== null && untagged(local) === untagged(own);
}

/** What a reply carries so it can be answered: where an answer goes, its subject, its headers. */
export type ReplyThreading = {
  /** The ticket's reply address (`replyAddressFor`): the support address carrying its token. */
  replyTo: string;
  /** `Re: <their subject>` for an emailed ticket that had one; else the reply's fixed subject. */
  subject: string;
  /** `In-Reply-To` and `References` (`threadHeaders`); neither when the ticket has seen no id. */
  headers: Record<string, string>;
};

/**
 * **The threading of one staff reply**, from the ticket's facts and the support address — or `null`
 * when the reply can't be answerable: the address is not one plausible address (configuration, so
 * its replies would route nowhere) or the token is not one `mintThreadToken` makes. Then the reply
 * goes as it did before email in.
 *
 * - `replyTo` is `replyAddressFor(supportAddress, token)`.
 * - `subject` is `replySubject(theirSubject)` when they sent one that survives cleaning, else
 *   `fallbackSubject` cleaned — an app ticket has no subject of its own.
 * - `headers` come from `threadHeaders`: `In-Reply-To` names the newest id in the ticket's chain
 *   (the newest email's own id when it carried one, since the chain is stored newest last) and
 *   `References` is the chain. A ticket that has seen no message id carries neither.
 */
export function replyThreading(input: {
  supportAddress: string;
  token: string;
  theirSubject: string | null;
  references: readonly string[];
  fallbackSubject: string;
}): ReplyThreading | null {
  const support = parseEmailAddress(input.supportAddress)?.email;
  if (support === undefined || !isThreadToken(input.token)) return null;
  const references = Array.isArray(input.references)
    ? input.references.filter((r): r is string => typeof r === 'string')
    : [];
  const newest = references.length > 0 ? (references[references.length - 1] as string) : null;
  return {
    replyTo: replyAddressFor(support, input.token),
    subject: replySubject(input.theirSubject) ?? cleanSubject(input.fallbackSubject),
    headers: threadHeaders({ inReplyTo: newest, references }),
  };
}
